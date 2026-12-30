/*
 * Daybook install helper, used by the landing page and the app.
 * "Download for PC" installs Daybook from the browser as a real app: its own window,
 * desktop and Start menu icon, works offline, updates itself. No installer file.
 * Chrome and Edge show their install box straight away; elsewhere we show the steps.
 */
(function () {
  "use strict";
  var deferred = null, subs = [];
  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var android = /Android/.test(ua);
  var mac = /Macintosh/.test(ua) && !ios;
  var edge = /Edg\//.test(ua), chrome = /Chrome\//.test(ua) && !edge && !/OPR\//.test(ua);
  var firefox = /Firefox\/|FxiOS/.test(ua), safari = /Safari\//.test(ua) && !/Chrome\/|CriOS|FxiOS|Edg/.test(ua);

  function installed() {
    return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  }
  function notify() { subs.forEach(function (f) { try { f(); } catch (_) {} }); }

  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; notify(); });
  window.addEventListener("appinstalled", function () {
    deferred = null;
    if (window.DaybookTrack) window.DaybookTrack("installed");
    close();
    notify();
  });

  // The landing page needs the service worker too, so Daybook can be installed from there.
  try {
    var me = document.currentScript && document.currentScript.src;
    if (me && "serviceWorker" in navigator && /^https?:/.test(location.protocol)) {
      navigator.serviceWorker.register(new URL("../sw.js", me).href).catch(function () {});
    }
  } catch (_) {}

  function label() {
    if (ios || android) return "Add to your phone";
    return mac ? "Download for Mac" : "Download for PC";
  }

  function steps() {
    var b = function (t) { return "<b>" + t + "</b>"; };
    if (ios) return {
      title: "Add Daybook to your " + (/iPad/.test(ua) ? "iPad" : "iPhone"),
      list: [
        "Open this page in " + b("Safari") + (safari ? "" : " (or keep going in this browser if it has a Share button)") + ".",
        "Tap the " + b("Share") + " button " + shareIcon() + " at the bottom of the screen.",
        "Scroll down and tap " + b("Add to Home Screen") + ", then " + b("Add") + "."
      ],
      after: "Daybook now opens from your Home Screen like any app."
    };
    if (android) return {
      title: "Add Daybook to your phone",
      list: [
        "Open this page in " + b("Chrome") + ".",
        "Tap the menu " + b("⋮") + " at the top right.",
        "Tap " + b("Install app") + " (or " + b("Add to Home screen") + "), then " + b("Install") + "."
      ],
      after: "Daybook now opens from your Home screen like any app."
    };
    if (firefox) return {
      title: "Install Daybook on your computer",
      list: [
        "Firefox can't install web apps yet. Open this page in " + b("Chrome") + " or " + b("Edge") + " (Edge is already on every Windows PC).",
        "Click " + b("Download for PC") + " there.",
        "Click " + b("Install") + " in the box that opens."
      ],
      after: "Your data stays in the browser you use it in. Create a free account in Settings to bring it with you."
    };
    if (safari && mac) return {
      title: "Add Daybook to your Mac",
      list: [
        "In the Safari menu bar, choose " + b("File") + ".",
        "Choose " + b("Add to Dock") + ".",
        "Click " + b("Add") + ". Daybook appears in your Dock and Launchpad."
      ],
      after: "Needs macOS Sonoma or newer. On older Macs, use Chrome or Edge."
    };
    return {
      title: "Install Daybook on your " + (mac ? "Mac" : "PC"),
      list: [
        "Look at the right end of the address bar for the " + b("install icon") + " " + installIcon() + ". Click it.",
        "No icon? Open the browser menu " + b(edge ? "…" : "⋮") + " and choose " + b(edge ? "Apps, then Install this site as an app" : "Cast, save and share, then Install page as app") + ".",
        "Click " + b("Install") + ". Daybook opens in its own window, with an icon on your " + (mac ? "Dock" : "desktop and in the Start menu") + "."
      ],
      after: "It works offline and updates itself. To remove it, open Daybook, then the menu at the top, then Uninstall."
    };
  }

  function shareIcon() { return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>'; }
  function installIcon() { return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 7v6M9 10l3 3 3-3M8 21h8"/></svg>'; }

  var dlg = null;
  function close() { if (dlg && dlg.open) dlg.close(); }

  function guide() {
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.className = "inst";
      dlg.setAttribute("aria-labelledby", "instTitle");
      document.body.appendChild(dlg);
      dlg.addEventListener("click", function (e) {
        if (e.target === dlg || e.target.closest("[data-inst-close]")) close();
      });
      var st = document.createElement("style");
      st.textContent =
        "dialog.inst{border:0;border-radius:18px;padding:0;width:min(480px,calc(100vw - 32px));background:var(--card,var(--bg));color:var(--ink);box-shadow:0 20px 60px rgba(0,0,0,.25)}" +
        "dialog.inst::backdrop{background:rgba(20,20,24,.4)}" +
        ".inst-in{padding:24px 26px 22px;display:flex;flex-direction:column;gap:14px;font-size:16px;line-height:1.45}" +
        ".inst-in h2{margin:0;font-size:21px;letter-spacing:-.01em}" +
        ".inst-in ol{margin:0;padding:0;list-style:none;counter-reset:s;display:flex;flex-direction:column;gap:12px}" +
        ".inst-in li{counter-increment:s;display:flex;gap:12px;align-items:flex-start}" +
        ".inst-in li::before{content:counter(s);flex:none;width:28px;height:28px;border-radius:50%;background:var(--accent);color:var(--accent-ink);display:grid;place-items:center;font-weight:600;font-size:14px}" +
        ".inst-in .after{margin:0;color:var(--ink2);font-size:14px}" +
        ".inst-in .row{display:flex;justify-content:flex-end}" +
        ".inst-in button{font:inherit;font-weight:600;min-height:44px;padding:0 20px;border-radius:999px;border:1px solid var(--line2);background:transparent;color:var(--ink);cursor:pointer}";
      document.head.appendChild(st);
    }
    var s = steps();
    dlg.innerHTML = '<div class="inst-in"><h2 id="instTitle">' + (installed() ? "Daybook is installed" : s.title) + "</h2>" +
      (installed()
        ? "<p style=\"margin:0\">You're already using the installed app. Nice.</p>"
        : "<ol>" + s.list.map(function (x) { return "<li><span>" + x + "</span></li>"; }).join("") + '</ol><p class="after">' + s.after + "</p>") +
      '<div class="row"><button type="button" data-inst-close>Close</button></div></div>';
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }

  async function open() {
    if (deferred) {
      var d = deferred;
      try {
        d.prompt();
        var r = await d.userChoice;
        if (r && r.outcome === "accepted") { deferred = null; notify(); return; }
      } catch (_) {}
      return;
    }
    guide();
  }

  // any element with data-install opens the installer (used on the landing page)
  document.addEventListener("click", function (e) {
    var el = e.target.closest && e.target.closest("[data-install]");
    if (!el) return;
    e.preventDefault();
    open();
  });
  function paintLabels() {
    var l = label();
    Array.prototype.forEach.call(document.querySelectorAll("[data-install-label]"), function (n) { n.textContent = l; });
    Array.prototype.forEach.call(document.querySelectorAll("[data-install-hide-when-installed]"), function (n) { n.hidden = installed(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paintLabels); else paintLabels();
  subs.push(paintLabels);

  window.DaybookInstall = {
    open: open,
    label: label,
    installed: installed,
    canPrompt: function () { return !!deferred; },
    onChange: function (f) { subs.push(f); }
  };
})();
