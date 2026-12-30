/*
 * Daybook optional account and sync.
 *
 * Without an account nothing changes: Daybook keeps everything in this browser.
 * With one, the same data is also saved in Supabase (see supabase/schema.sql and docs/ACCOUNTS.md)
 * so it is safe if the browser is cleared and it syncs between devices.
 *
 * Sign-in: an email link or 6-digit code (no password), or Google.
 * Plain fetch calls to Supabase's REST endpoints, no library, in keeping with the no-build-step app.
 *
 * Sync model: the whole Daybook is one row. Each device remembers which documents it changed
 * or deleted since its last sync. On sync it reads the row, lays its own changes on top
 * (its changes win, everything else comes from the account) and writes the result back.
 * Notion tokens and Obsidian folders are never synced: they stay in this browser.
 */
(function () {
  "use strict";
  var CFG = function () { return window.DAYBOOK_CONFIG || {}; };
  var SKEY = "daybook_session", MKEY = "daybook_sync";
  var DEBOUNCE = 2500, POLL = 60000;

  var A = {
    session: null,       // { access_token, refresh_token, expires_at, user: { id, email } }
    status: "off",       // off | idle | syncing | ok | offline | error
    msg: "",
    stage: "email",      // email | code (signed-out form)
    email: "",
    busy: false,
    confirmDelete: false,
    lastOk: 0
  };
  var H = null;          // hooks from the app: snapshot, apply, hasOwnData, render, toast
  var meta = loadMeta(), muted = false, timer = null, running = null, again = false;

  /* ---------- small helpers ---------- */
  function enabled() { var c = CFG(); return !!(c.supabaseUrl && c.supabaseAnonKey); }
  function base() { return String(CFG().supabaseUrl || "").replace(/\/$/, ""); }
  function appUrl() { return location.origin + location.pathname; }
  function emptyMeta() { return { uid: "", lastSeen: "", writes: {}, dels: {}, ui: false, settings: false }; }
  function loadMeta() { try { return Object.assign(emptyMeta(), JSON.parse(localStorage.getItem(MKEY) || "{}")); } catch (_) { return emptyMeta(); } }
  function saveMeta() { try { localStorage.setItem(MKEY, JSON.stringify(meta)); } catch (_) {} }
  function loadSession() { try { return JSON.parse(localStorage.getItem(SKEY) || "null"); } catch (_) { return null; } }
  function saveSession(s) { A.session = s; try { if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); } catch (_) {} }
  function dirty() { return meta.ui || meta.settings || Object.keys(meta.writes).length > 0 || Object.keys(meta.dels).length > 0; }
  function clone(o) { return JSON.parse(JSON.stringify(o == null ? {} : o)); }
  function render() { if (H && H.render) H.render(); }
  function toast(m) { if (H && H.toast) H.toast(m); }
  function setStatus(st, msg) { A.status = st; A.msg = msg || ""; render(); }
  function device() {
    var u = navigator.userAgent;
    var os = /iPhone|iPad/.test(u) ? "iPhone or iPad" : /Android/.test(u) ? "Android" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : "Computer";
    var br = /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "browser";
    return br + " on " + os;
  }

  function niceError(e) {
    var m = (e && (e.msg || e.message || e.error_description || e.error)) || "";
    if (/rate limit|too many|seconds/i.test(m)) return "Too many tries. Wait a minute and try again.";
    if (/expired|invalid/i.test(m) && /otp|token|code|link/i.test(m)) return "That code or link has expired. Ask for a new one.";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "You seem to be offline. Try again when you're connected.";
    return m || "Something went wrong. Try again.";
  }

  async function call(path, opt, auth) {
    opt = opt || {};
    var headers = Object.assign({ apikey: CFG().supabaseAnonKey, "Content-Type": "application/json" }, opt.headers || {});
    if (auth) { await fresh(); headers.Authorization = "Bearer " + A.session.access_token; }
    var res = await fetch(base() + path, { method: opt.method || "GET", headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
    var txt = await res.text(), data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (_) { data = txt; }
    if (!res.ok) { var err = new Error(niceError(data)); err.status = res.status; throw err; }
    return data;
  }

  /* ---------- session ---------- */
  function fromTokens(t) {
    return {
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: t.expires_at ? Number(t.expires_at) * 1000 : Date.now() + (Number(t.expires_in) || 3600) * 1000,
      user: t.user ? { id: t.user.id, email: t.user.email } : null
    };
  }

  async function fresh() {
    if (!A.session) throw new Error("Not signed in.");
    if (A.session.expires_at - Date.now() > 60000) return;
    try {
      var t = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: A.session.refresh_token } });
      var s = fromTokens(t); if (!s.user) s.user = A.session.user;
      saveSession(s);
    } catch (e) {
      if (e.status === 400 || e.status === 401) { saveSession(null); setStatus("idle", "Your sign-in expired. Sign in again to keep syncing."); }
      throw e;
    }
  }

  async function startSession(s, how) {
    if (!s.user) {
      var u = await fetch(base() + "/auth/v1/user", { headers: { apikey: CFG().supabaseAnonKey, Authorization: "Bearer " + s.access_token } }).then(function (r) { return r.json(); });
      s.user = { id: u.id, email: u.email };
    }
    saveSession(s);
    A.stage = "email"; A.email = "";
    toast("Signed in as " + s.user.email);
    sync({ first: true, how: how });
  }

  // Back from the email link or Google: the tokens are in the address after the #
  async function finishRedirect() {
    var h = location.hash.replace(/^#/, "");
    if (!/access_token=|error_description=/.test(h)) return;
    var p = new URLSearchParams(h);
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error_description")) { setStatus("idle", niceError({ msg: p.get("error_description") })); return; }
    try { await startSession(fromTokens({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_in: p.get("expires_in"), expires_at: p.get("expires_at") }), "link"); }
    catch (e) { setStatus("error", niceError(e)); }
  }

  /* ---------- sign in, sign out ---------- */
  async function sendLink(email) {
    email = String(email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { A.msg = "Type your email address."; render(); return; }
    A.busy = true; A.msg = ""; render();
    try {
      await call("/auth/v1/otp?redirect_to=" + encodeURIComponent(appUrl()), { method: "POST", body: { email: email, create_user: true } });
      A.email = email; A.stage = "code";
    } catch (e) { A.msg = niceError(e); }
    A.busy = false; render();
    var c = document.getElementById("acctCode"); if (c) c.focus();
  }

  async function verifyCode(code) {
    code = String(code || "").replace(/\s/g, "");
    if (!/^\d{6,10}$/.test(code)) { A.msg = "Type the code from the email."; render(); return; }
    A.busy = true; A.msg = ""; render();
    try {
      var t = await call("/auth/v1/verify", { method: "POST", body: { type: "email", email: A.email, token: code } });
      await startSession(fromTokens(t), "code");
    } catch (e) { A.msg = niceError(e); }
    A.busy = false; render();
  }

  function google() {
    location.href = base() + "/auth/v1/authorize?provider=google&redirect_to=" + encodeURIComponent(appUrl());
  }

  async function signOut(wipe) {
    if (A.session && dirty()) { try { await sync({ quiet: true }); } catch (_) {} }
    try { if (A.session) await call("/auth/v1/logout", { method: "POST" }, true); } catch (_) {}
    saveSession(null); meta = emptyMeta(); saveMeta();
    A.confirmDelete = false;
    if (wipe && H && H.wipe) { muted = true; try { H.wipe(); } finally { muted = false; } }
    setStatus("idle", "");
    toast(wipe ? "Signed out. Your data was removed from this device." : "Signed out. Your data stays on this device.");
  }

  async function deleteAccount() {
    if (!A.confirmDelete) { A.confirmDelete = true; render(); setTimeout(function () { if (A.confirmDelete) { A.confirmDelete = false; render(); } }, 6000); return; }
    A.busy = true; render();
    try {
      await call("/rest/v1/rpc/delete_my_account", { method: "POST", body: {} }, true);
      saveSession(null); meta = emptyMeta(); saveMeta();
      A.confirmDelete = false;
      setStatus("idle", "");
      toast("Your account and its saved copy are deleted. This device still has its data.");
    } catch (e) { A.msg = niceError(e); }
    A.busy = false; render();
  }

  /* ---------- tracking local changes ---------- */
  function onWrite(col, id, kind) {
    if (muted || !A.session) return;
    var k = col + "/" + id;
    if (kind === "delete") { delete meta.writes[k]; meta.dels[k] = 1; }
    else if (kind === "all") { /* backup restored or data erased: treat as a fresh copy of every document */ allLocalAsWrites(); }
    else { meta.writes[k] = 1; delete meta.dels[k]; }
    saveMeta(); later();
  }
  function changed(what) {
    if (muted || !A.session) return;
    if (what === "ui") meta.ui = true; else if (what === "settings") meta.settings = true;
    saveMeta(); later();
  }
  function allLocalAsWrites() {
    var snap = H.snapshot(), had = {};
    Object.keys(snap.data).forEach(function (c) { Object.keys(snap.data[c]).forEach(function (i) { had[c + "/" + i] = 1; meta.writes[c + "/" + i] = 1; }); });
    // anything the account has that this device no longer has counts as deleted
    meta.wipeOthers = true; meta.ui = true; meta.settings = true;
    return had;
  }
  function later() { clearTimeout(timer); timer = setTimeout(function () { sync({ quiet: true }); }, DEBOUNCE); }

  /* ---------- merging ---------- */
  function strip(snap) {
    // sample data is never uploaded
    var d = {};
    Object.keys(snap.data || {}).forEach(function (c) {
      Object.keys(snap.data[c] || {}).forEach(function (i) {
        var v = snap.data[c][i]; if (v && v.demo) return;
        (d[c] = d[c] || {})[i] = v;
      });
    });
    var ui = clone(snap.ui); if (Array.isArray(ui.habits)) ui.habits = ui.habits.filter(function (h) { return !h.demo; });
    return { data: d, ui: ui, settings: clone(snap.settings) };
  }

  function merge(remote, local) {
    var out = { data: meta.wipeOthers ? {} : clone(remote.data), ui: meta.ui ? local.ui : (isEmpty(remote.ui) ? local.ui : remote.ui), settings: meta.settings ? local.settings : (isEmpty(remote.settings) ? local.settings : remote.settings) };
    var put = function (k) {
      var i = k.indexOf("/"), c = k.slice(0, i), id = k.slice(i + 1), v = local.data[c] && local.data[c][id];
      if (v) (out.data[c] = out.data[c] || {})[id] = v;
      else if (out.data[c]) delete out.data[c][id];
    };
    Object.keys(meta.writes).forEach(put);
    Object.keys(meta.dels).forEach(function (k) { var i = k.indexOf("/"), c = k.slice(0, i); if (out.data[c]) delete out.data[c][k.slice(i + 1)]; });
    return out;
  }
  function isEmpty(o) { return !o || typeof o !== "object" || Object.keys(o).length === 0; }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /* ---------- sync ---------- */
  async function pull() {
    var rows = await call("/rest/v1/daybook_state?select=data,ui,settings,updated_at&user_id=eq." + encodeURIComponent(A.session.user.id), {}, true);
    return rows && rows[0] ? rows[0] : null;
  }
  async function push(snap) {
    var rows = await call("/rest/v1/daybook_state?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: { user_id: A.session.user.id, data: snap.data, ui: snap.ui, settings: snap.settings, device: device(), updated_at: new Date().toISOString() }
    }, true);
    return rows && rows[0] ? rows[0].updated_at : "";
  }
  function apply(snap) {
    muted = true;
    try { H.apply(snap); } finally { muted = false; }
  }

  async function sync(o) {
    o = o || {};
    if (!enabled() || !A.session || !H) return;
    if (running) { again = true; return running; }
    running = (async function () {
      if (!o.quiet || A.status !== "ok") setStatus("syncing");
      try {
        var local = strip(H.snapshot()), remote = await pull(), uid = A.session.user.id;
        var firstHere = meta.uid !== uid;
        if (firstHere) {
          // first time this account is used on this device
          meta = emptyMeta(); meta.uid = uid;
          if (!remote) {
            meta.lastSeen = await push(local);
            if (window.DaybookTrack) window.DaybookTrack("account_created");
            toast("Your Daybook is now saved to your account.");
          } else if (!H.hasOwnData()) {
            apply(remote); meta.lastSeen = remote.updated_at;
            toast("Welcome back. Your Daybook is loaded.");
          } else {
            // both have data: keep everything, this device's items added to the account's
            Object.keys(local.data).forEach(function (c) { Object.keys(local.data[c]).forEach(function (i) { meta.writes[c + "/" + i] = 1; }); });
            var m = merge(remote, local);
            if (!isEmpty(remote.ui)) m.ui = remote.ui;
            apply(m); meta.lastSeen = await push(m);
            toast("This device's items were added to your account.");
          }
          meta.writes = {}; meta.dels = {}; meta.ui = false; meta.settings = false; meta.wipeOthers = false;
        } else if (!remote) {
          // the account's copy is gone (deleted elsewhere): save this device's copy again
          meta.lastSeen = await push(local);
        } else if (remote.updated_at !== meta.lastSeen) {
          // another device saved since we last looked
          var mm = merge(remote, local);
          var touched = dirty();
          if (!same(mm, local)) apply(mm);
          meta.writes = {}; meta.dels = {}; meta.ui = false; meta.settings = false; meta.wipeOthers = false;
          meta.lastSeen = touched ? await push(mm) : remote.updated_at;
        } else if (dirty()) {
          var mine = merge(remote, local);
          meta.writes = {}; meta.dels = {}; meta.ui = false; meta.settings = false; meta.wipeOthers = false;
          meta.lastSeen = await push(mine);
        }
        saveMeta();
        A.lastOk = Date.now();
        setStatus("ok");
      } catch (e) {
        saveMeta();
        if (!A.session) return;
        if (!navigator.onLine || /offline/i.test(e.message)) setStatus("offline", "Offline. Changes will sync when you're back online.");
        else setStatus("error", e.message || "Couldn't sync.");
      }
    })();
    try { await running; } finally {
      running = null;
      if (again) { again = false; sync({ quiet: true }); }
    }
  }

  /* ---------- settings section ---------- */
  function ago(t) {
    if (!t) return "";
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  function statusLine() {
    if (!A.session) return "";
    return { syncing: "Syncing…", ok: "Synced " + ago(A.lastOk), offline: "Offline. Will sync later", error: "Sync problem", idle: "Not synced yet" }[A.status] || "";
  }

  function settingsHTML(esc) {
    if (!enabled()) return "";
    var msg = A.msg ? '<p class="' + (A.status === "error" ? "warnnote" : "note") + '" role="status" style="margin-top:8px">' + esc(A.msg) + "</p>" : "";
    var dis = A.busy ? " disabled" : "";
    if (A.session) {
      return '<section id="account"><h2>Account</h2>' +
        '<div class="conn"><div class="cm"><b>' + esc(A.session.user.email) + '</b> <span class="tag">Free account</span>' +
        '<p>Your Daybook is saved to your account and syncs to every device where you sign in. Notion and Obsidian connections stay on each device.</p></div>' +
        '<span class="st"><span class="dot ' + (A.status === "ok" ? "ok" : A.status === "error" ? "err" : "") + '"></span>' + esc(statusLine()) + "</span></div>" +
        msg +
        '<div class="btns" style="flex-wrap:wrap;align-items:center;margin-top:10px">' +
        '<button type="button" class="pill sm" data-act="acct:sync"' + dis + ">Sync now</button>" +
        '<button type="button" class="pill sm" data-act="acct:out">Sign out</button>' +
        '<button type="button" class="pill sm" data-act="acct:outwipe">Sign out and remove from this device</button>' +
        '<button type="button" class="pill sm danger" data-act="acct:delete"' + dis + ">" + (A.confirmDelete ? "Click again to delete your account" : "Delete account") + "</button>" +
        "</div></section>";
    }
    var g = CFG().googleSignIn ? '<button type="button" class="pill sm acct-g" data-act="acct:google">' + gIcon() + "Continue with Google</button>" : "";
    var form = A.stage === "code"
      ? '<p class="note" style="margin-bottom:10px">We sent an email to <b>' + esc(A.email) + "</b>. Click the link in it, or type the code from it here.</p>" +
        '<div class="acct-row"><label class="sr" for="acctCode">Code from the email</label><input id="acctCode" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" maxlength="10">' +
        '<button type="button" class="pill sm pri" data-act="acct:verify"' + dis + ">" + (A.busy ? "Checking…" : "Sign in") + "</button></div>" +
        '<p class="note" style="margin-top:8px"><button type="button" class="linkbtn" data-act="acct:back">Use a different email</button> · <button type="button" class="linkbtn" data-act="acct:resend">Send a new code</button></p>'
      : '<div class="acct-row"><label class="sr" for="acctEmail">Email address</label><input id="acctEmail" type="email" autocomplete="email" placeholder="you@example.com" value="' + esc(A.email) + '">' +
        '<button type="button" class="pill sm pri" data-act="acct:send"' + dis + ">" + (A.busy ? "Sending…" : "Email me a sign-in code") + "</button></div>" +
        (g ? '<div class="acct-or"><span>or</span></div>' + g : "") +
        '<p class="note" style="margin-top:10px">No password. New here? The same steps create your free account.</p>';
    return '<section id="account"><h2>Account</h2>' +
      '<p class="note" style="margin-bottom:12px">Optional. A free account keeps a safe copy of your Daybook and syncs it between your computer and phone. Without one, everything stays in this browser only.</p>' +
      form + msg + "</section>";
  }

  function gIcon() {
    return '<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" style="margin-right:8px;vertical-align:-3px"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  }

  function onAction(a) {
    if (a === "send") sendLink((document.getElementById("acctEmail") || {}).value);
    else if (a === "resend") { A.stage = "email"; sendLink(A.email); }
    else if (a === "verify") verifyCode((document.getElementById("acctCode") || {}).value);
    else if (a === "back") { A.stage = "email"; A.msg = ""; render(); }
    else if (a === "google") google();
    else if (a === "sync") sync();
    else if (a === "out") signOut(false);
    else if (a === "outwipe") signOut(true);
    else if (a === "delete") deleteAccount();
  }
  function onKey(e) {
    var id = e.target && e.target.id;
    if (e.key !== "Enter") return false;
    if (id === "acctEmail") { e.preventDefault(); onAction("send"); return true; }
    if (id === "acctCode") { e.preventDefault(); onAction("verify"); return true; }
    return false;
  }

  /* ---------- start ---------- */
  function attach(hooks) {
    H = hooks;
    if (!enabled()) return;
    A.session = loadSession();
    A.status = A.session ? "idle" : "off";
    finishRedirect().then(function () { if (A.session) sync({ quiet: true }); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) sync({ quiet: true }); });
    window.addEventListener("online", function () { sync({ quiet: true }); });
    window.addEventListener("pagehide", function () { if (dirty()) sync({ quiet: true }); });
    setInterval(function () { if (!document.hidden) sync({ quiet: true }); }, POLL);
    // signed in from another tab or the browser while the installed app is open
    window.addEventListener("storage", function (e) {
      if (e.key !== SKEY) return;
      var s = loadSession(), had = !!A.session;
      A.session = s;
      if (s && !had) { meta = loadMeta(); sync({ first: true }); } else render();
    });
  }

  window.DaybookAccount = {
    enabled: enabled,
    attach: attach,
    onWrite: onWrite,
    changed: changed,
    sync: sync,
    settingsHTML: settingsHTML,
    onAction: onAction,
    onKey: onKey,
    signedIn: function () { return !!A.session; },
    email: function () { return A.session && A.session.user ? A.session.user.email : ""; },
    statusLine: statusLine,
    state: function () { return A.status; }
  };
})();
