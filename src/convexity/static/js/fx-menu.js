"use strict";

/* ===========================================================================
 * FX selector wiring (topbar dropdown + hover currency-index chart)
 * --------------------------------------------------------------------------- */
function fxLabelFor(ccy) {
  const sym = FX_SYMBOL[ccy];
  return sym ? `${ccy} ${sym}` : ccy;
}
function fxRenderDropdown() {
  const dd = $("#fx-dropdown");
  if (!dd) return;
  dd.innerHTML = FX_SUPPORTED.map(ccy => `
    <div class="fx-opt ${ccy === FX_QUOTE ? 'selected' : ''}" data-ccy="${ccy}" role="option">
      <span class="fx-opt-code">${ccy} ${FX_SYMBOL[ccy] || ''}</span>
      <span class="fx-opt-name">${FX_NAMES[ccy] || ''}</span>
    </div>
  `).join("");
}
function fxUpdateButton() {
  const lbl = $("#fx-btn-label");
  if (lbl) lbl.textContent = fxLabelFor(FX_QUOTE);
}
function fxOpen() {
  fxRenderDropdown();
  $("#fx-dropdown").classList.add("show");
  $("#fx-btn").classList.add("open");
}
function fxClose() {
  $("#fx-dropdown").classList.remove("show");
  $("#fx-btn").classList.remove("open");
  fxHoverHide();
}
function fxToggle() {
  $("#fx-dropdown").classList.contains("show") ? fxClose() : fxOpen();
}
function fxSelect(ccy) {
  if (!ccy || FX_SUPPORTED.indexOf(ccy) < 0) return;
  const prev = FX_QUOTE;
  FX_QUOTE = ccy;
  try { sessionStorage.setItem("fx_quote", ccy); } catch (e) {}
  fxUpdateButton();
  fxRenderDropdown();
  // My Investments is computed in the display currency, day by day at each
  // day's rate, so a switch asks the server again rather than rescaling.
  if (document.body.dataset.page === "investments" && prev !== ccy) invLoad(); else invRender();
  if (DATA && DATA.length) {
    if (prev !== ccy) {
      // Invalidate every tab's analytics — returns must be recomputed in the new currency.
      STATE.analyticsByTab = {};
      STATE.analytics = null;
    }
    render();
    if (prev !== ccy && DATA.length) requestAnalytics();
  }
  if (DETAIL && DETAIL.data) {
    const det = $("#modal");
    if (det && det.classList && document.getElementById("modal-bg").classList.contains("show")) {
      try { renderSections(); } catch (e) {}
    }
  }
}

/* --- hover currency-index chart ---
 *
 * Cache discipline: ONLY cache non-empty results. An empty array means the
 * upstream call failed (likely yfinance rate-limit on the basket pairs).
 * Caching `[]` made the "no data" message stick on every subsequent hover
 * even after the rate-limit window passed — so we now keep failures
 * uncached and retry on the next hover. Inflight-dedup still prevents
 * burst-fetching when the user wiggles the cursor. */
async function fxFetchIndex(ccy) {
  if (FX_INDEX_CACHE[ccy] && FX_INDEX_CACHE[ccy].length >= 2) {
    return FX_INDEX_CACHE[ccy];
  }
  if (FX_INDEX_INFLIGHT[ccy]) return FX_INDEX_INFLIGHT[ccy];
  const p = (async () => {
    try {
      let pts = [];
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await fetch(`/api/fx-index?ccy=${encodeURIComponent(ccy)}`);
        if (!r.ok) continue;
        const j = await r.json();
        pts = Array.isArray(j.index) ? j.index : [];
        if (pts.length >= 2) break;
      }
      // Cache only real data; transient failures (empty) stay uncached so
      // the next hover re-attempts the fetch.
      if (pts.length >= 2) FX_INDEX_CACHE[ccy] = pts;
      return pts;
    } catch (e) { return []; }
    finally { delete FX_INDEX_INFLIGHT[ccy]; }
  })();
  FX_INDEX_INFLIGHT[ccy] = p;
  return p;
}
function fxDrawHoverChart(pts) {
  const svg = $("#fx-hover-svg");
  if (!svg) return;
  if (!pts || pts.length < 2) {
    svg.innerHTML = `<text x="110" y="44" text-anchor="middle" fill="var(--muted)" font-size="11">no data</text>`;
    return;
  }
  const w = 220, h = 80, padL = 4, padR = 4, padT = 6, padB = 12;
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const ymin = Math.min(...ys), ymax = Math.max(...ys);
  const xrng = (xmax - xmin) || 1;
  const yrng = (ymax - ymin) || 1;
  const sx = t => padL + ((t - xmin) / xrng) * (w - padL - padR);
  const sy = v => padT + (1 - (v - ymin) / yrng) * (h - padT - padB);
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const x = sx(pts[i][0]).toFixed(1);
    const y = sy(pts[i][1]).toFixed(1);
    d += (i === 0 ? "M" : "L") + x + "," + y + " ";
  }
  const last = ys[ys.length - 1];
  const first = ys[0];
  const up = last >= first;
  const stroke = up
    ? getComputedStyle(document.documentElement).getPropertyValue("--pos").trim() || "#1f883d"
    : getComputedStyle(document.documentElement).getPropertyValue("--neg").trim() || "#cf222e";
  const baseY = sy(100).toFixed(1);
  svg.innerHTML = `
    <line x1="${padL}" x2="${w-padR}" y1="${baseY}" y2="${baseY}" stroke="var(--border)" stroke-dasharray="2 3" stroke-width="1"/>
    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.4"/>
  `;
}
async function fxHoverShow(ccy, anchorEl) {
  const box = $("#fx-hover");
  if (!box) return;
  if (FX_HOVER_CCY === ccy && box.classList.contains("show")) return;
  const reqId = ++FX_HOVER_REQ_ID;
  FX_HOVER_CCY = ccy;
  $("#fx-hover-title").textContent = `${ccy} basket index (1Y)`;
  $("#fx-hover-foot").innerHTML = lcHtml("fetching index", {bar: true});
  const svg = $("#fx-hover-svg");
  if (svg) svg.innerHTML = "";
  box.classList.add("show");
  // position next to dropdown (anchored to the right side of the topbar);
  // CSS already places it with right:180px,top:36px.
  const pts = await fxFetchIndex(ccy);
  if (!box.classList.contains("show") || reqId !== FX_HOVER_REQ_ID || FX_HOVER_CCY !== ccy) return;
  fxDrawHoverChart(pts);
  if (pts && pts.length >= 2) {
    const ret = (pts[pts.length-1][1] / pts[0][1] - 1) * 100;
    const cls = ret >= 0 ? "pos" : "neg";
    const sign = ret >= 0 ? "+" : "";
    $("#fx-hover-foot").innerHTML = `vs 6-major basket · 1Y <span class="${cls}">${sign}${ret.toFixed(2)}%</span>`;
  } else {
    $("#fx-hover-foot").textContent = "no data";
  }
}
function fxHoverHide() {
  const box = $("#fx-hover");
  FX_HOVER_REQ_ID += 1;
  FX_HOVER_CCY = null;
  if (box) box.classList.remove("show");
}

function fxInit() {
  fxLoadPref();
  fxUpdateButton();
  fxRenderDropdown();
  fxLoadRates().then(() => { if (DATA && DATA.length) render(); invRender(); });
  const btn = $("#fx-btn");
  if (btn) btn.addEventListener("click", (e) => { e.stopPropagation(); fxToggle(); });
  const dd = $("#fx-dropdown");
  if (dd) {
    dd.addEventListener("click", (e) => {
      const opt = e.target.closest(".fx-opt");
      if (!opt) return;
      fxSelect(opt.dataset.ccy);
      fxClose();
    });
    dd.addEventListener("mouseover", (e) => {
      const opt = e.target.closest(".fx-opt");
      if (!opt) return;
      fxHoverShow(opt.dataset.ccy, opt);
    });
    dd.addEventListener("mouseleave", fxHoverHide);
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#fx-menu")) fxClose();
  });
}

// Loaded once at startup, then read by renderAnalystDashboard()'s coverage-foot
// row (the version tag lives there now — see .an-version — instead of the old
// fixed-position overlay). Any `.an-version` element already in the DOM when
// this resolves is patched directly so a slow /api/health response still lands.
let APP_VERSION = null; // {version, date, dataDir} — date is a raw ISO "yyyy-mm-dd"

function versionLabel() {
  return APP_VERSION ? `v${APP_VERSION.version} (${fmtDateDMY(APP_VERSION.date)})` : "";
}

function loadAppVersion() {
  fetch("/api/health").then(r => r.json()).then(d => {
    if (!d) return;
    syncKeysBanner(d);
    // env_ok is the cheap find_spec-only self-check from src/convexity/
    // envcheck.py. It rides on /api/health precisely so a stale environment
    // announces itself on page load rather than waiting for the user to open
    // the one panel that would have explained it.
    if (d.env_ok === false) showEnvBanner();
    syncLlmBanner(d);
    if (!d.version) return;
    APP_VERSION = { version: d.version, date: d.version_date, dataDir: d.data_dir || "" };
    document.querySelectorAll(".an-version").forEach(el => { el.textContent = versionLabel(); });
  }).catch(() => {});
}

/* A missing runtime package used to be invisible: the app just quietly ran
   degraded (the statistical model dead for weeks) and the only clue was one
   line in a log pane nobody opens. This is the loud version. Dismissal is
   session-scoped on purpose — a broken environment should keep asking. */
function showEnvBanner() {
  if (document.getElementById("env-banner")) return;
  const bar = document.createElement("div");
  bar.id = "env-banner";
  bar.className = "env-banner";
  bar.innerHTML = `<span>A required package is missing, so part of the app is running
    degraded (the Market read is off). Re-run the installer and
    relaunch.</span>
    <button class="env-banner-link" id="env-banner-open">Details</button>
    <button class="env-banner-x" id="env-banner-x" aria-label="Dismiss">&times;</button>`;
  const topbar = document.getElementById("topbar");
  if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(bar, topbar.nextSibling);
  else document.body.insertBefore(bar, document.body.firstChild);
  document.getElementById("env-banner-x").onclick = () => bar.remove();
  document.getElementById("env-banner-open").onclick = () => {
    bar.remove();
    selectSettingsSection("models");
    openSettings();
  };
}

/* The News read once died silently: NVIDIA retired its model, every call
   returned 410, and refreshes kept serving August's reads for a month. The
   server now records the last LLM outcome (news_sentiment.llm_status) and
   /api/health carries it; this turns it into the same loud banner a missing
   package gets. It clears itself on the next health check that reads ok. */
function syncLlmBanner(health) {
  const old = document.getElementById("llm-banner");
  // A missing NVIDIA key is the keys banner's job (syncKeysBanner): one cause,
  // one banner, and that one leads to the place the key is entered.
  const keyMissing = health && health.nvidia_key_set === false;
  if (!health || health.llm_ok !== false || keyMissing) { if (old) old.remove(); return; }
  if (old) {
    old.querySelector(".llm-banner-reason").textContent = health.llm_error || "unknown reason";
    return;
  }
  const bar = document.createElement("div");
  bar.id = "llm-banner";
  bar.className = "env-banner";
  bar.innerHTML = `<span>News read unavailable: <b class="llm-banner-reason"></b>. The Market
    read and cached reads still work; News reads are marked stale until this clears.</span>
    <button class="env-banner-link" id="llm-banner-open">Details</button>
    <button class="env-banner-x" id="llm-banner-x" aria-label="Dismiss">&times;</button>`;
  bar.querySelector(".llm-banner-reason").textContent = health.llm_error || "unknown reason";
  const topbar = document.getElementById("topbar");
  if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(bar, topbar.nextSibling);
  else document.body.insertBefore(bar, document.body.firstChild);
  document.getElementById("llm-banner-x").onclick = () => bar.remove();
  document.getElementById("llm-banner-open").onclick = () => {
    bar.remove();
    selectSettingsSection("models");
    openSettings();
  };
}
/* First run: no keys, so no News read and no Finnhub news. Same shape as the
   other banners; Details opens Settings -> API keys. It disappears as soon as
   /api/health reports both keys set (Settings re-runs the health check after a
   save, so no reload). Dismissal is remembered in this browser until both keys
   are set — someone who does not want News should not be asked every launch. */
const KEYS_BANNER_DISMISSED = "keys_banner_dismissed";
function syncKeysBanner(health) {
  const old = document.getElementById("keys-banner");
  const bothSet = !!(health && health.finnhub_key_set && health.nvidia_key_set);
  if (!health || bothSet) {
    if (bothSet) { try { localStorage.removeItem(KEYS_BANNER_DISMISSED); } catch (e) {} }
    if (old) old.remove();
    return;
  }
  let dismissed = false;
  try { dismissed = localStorage.getItem(KEYS_BANNER_DISMISSED) === "1"; } catch (e) {}
  if (dismissed || old) return;
  const bar = document.createElement("div");
  bar.id = "keys-banner";
  bar.className = "env-banner";
  bar.innerHTML = `<span>Add your free API keys to enable News — Finnhub for headlines and
    NVIDIA NIM for the News read. Everything else works without them.</span>
    <button class="env-banner-link" id="keys-banner-open">Add keys</button>
    <button class="env-banner-x" id="keys-banner-x" aria-label="Dismiss">&times;</button>`;
  const topbar = document.getElementById("topbar");
  if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(bar, topbar.nextSibling);
  else document.body.insertBefore(bar, document.body.firstChild);
  document.getElementById("keys-banner-x").onclick = () => {
    try { localStorage.setItem(KEYS_BANNER_DISMISSED, "1"); } catch (e) {}
    bar.remove();
  };
  document.getElementById("keys-banner-open").onclick = () => {
    selectSettingsSection("keys");
    openSettings();
  };
}

/* Re-run the health-driven banners after something that changes them (a key
   saved or cleared in Settings). */
function refreshHealthBanners() {
  fetch("/api/health").then(r => r.json()).then(d => { syncKeysBanner(d); syncLlmBanner(d); })
    .catch(() => {});
}

function checkLlmHealth() {
  fetch("/api/health").then(r => r.json()).then(syncLlmBanner).catch(() => {});
}
