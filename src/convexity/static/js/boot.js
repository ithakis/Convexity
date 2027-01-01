"use strict";

/* ===========================================================================
 * Boot: everything that starts work when the page opens. The last file, so a
 * reply can never call a function whose file has not loaded yet.
 * --------------------------------------------------------------------------- */
setupRefreshControl();          // #refresh is a state machine now — see REFRESH
renderModeBar();
setInterval(notifyPoll, 60000);
notifyPoll();
setTimeout(invBadgeLoad, 1500);  // the badge, from the page the server computed at startup

setTheme(readTheme());
(async () => {
  // A local request; the cap only guards a server busy importing at launch.
  const late = {};
  APP_PREFS = await Promise.race([BOOT_PREFS, new Promise(r => setTimeout(() => r(late), 1500))]);
  // Missed the cap: fill them in when they come (anything set since wins).
  if (APP_PREFS === late) BOOT_PREFS.then(p => { APP_PREFS = {...p, ...APP_PREFS}; });
  fxInit();
  syncChipsFold();
  renderHeader();
  setupSettings();
  setupTapeFullscreen();
  loadAllAtStartup();
  loadAppVersion();
  try { if (localStorage.getItem("page") === "investments") $("#inv-btn").click(); } catch (e) {}
})();
