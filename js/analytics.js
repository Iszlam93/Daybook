/*
 * Daybook visitor counts. Both parts are optional and switch on from js/config.js.
 *
 * 1. Cloudflare Web Analytics (cfAnalyticsToken): page views and visitors. No cookies.
 * 2. Step counts (supabaseUrl + supabaseAnonKey): how many browsers reach each step,
 *    such as "opened the app" or "installed it". Each step is counted once per browser,
 *    with only its name and the day. No id, no email, nothing you typed.
 *
 * Nothing is counted on localhost, or when the browser asks not to be tracked.
 */
(function () {
  "use strict";
  var CFG = function () { return window.DAYBOOK_CONFIG || {}; };
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || location.protocol === "file:";
  var optOut = navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl === true;

  // 1. Cloudflare Web Analytics beacon
  var token = CFG().cfAnalyticsToken;
  if (token && !local && !optOut) {
    var s = document.createElement("script");
    s.defer = true;
    s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.setAttribute("data-cf-beacon", JSON.stringify({ token: token, spa: false }));
    document.head.appendChild(s);
  }

  // 2. Step counts
  var KEY = "daybook_counted";
  var EVENTS = ["app_opened", "layout_picked", "task_added", "installed", "notion_connected", "calendar_connected", "account_created"];
  function seen() { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (_) { return {}; } }

  function track(event) {
    if (EVENTS.indexOf(event) < 0) return;
    var c = CFG(), done = seen();
    if (done[event]) return;
    done[event] = 1;
    try { localStorage.setItem(KEY, JSON.stringify(done)); } catch (_) {}
    if (local || optOut || !c.supabaseUrl || !c.supabaseAnonKey) return;
    try {
      fetch(c.supabaseUrl.replace(/\/$/, "") + "/rest/v1/daybook_events", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", apikey: c.supabaseAnonKey, Authorization: "Bearer " + c.supabaseAnonKey, Prefer: "return=minimal" },
        body: JSON.stringify({ event: event })
      }).catch(function () {});
    } catch (_) {}
  }

  window.DaybookTrack = track;
})();
