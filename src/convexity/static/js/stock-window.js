"use strict";

/* ===========================================================================
 * Modal detail view
 * --------------------------------------------------------------------------- */
function readChartSma() {
  try {
    const raw = JSON.parse(localStorage.getItem("chart_sma") || "{}");
    return {20: !!raw[20], 50: !!raw[50], 200: !!raw[200]};
  } catch { return {20: false, 50: false, 200: false}; }
}
/* ONE object, shared by both charts: DETAIL.sma and STATE.pfSma are the same
   reference, persisted to localStorage.chart_sma. A shared KEY was not enough
   — two copies read at different times clobbered each other (enable SMA 200 in
   the modal, then click a portfolio pill, and the pill's stale page-load copy
   was written back over it). Declared above DETAIL so the invariant holds from
   load, not only from the first modal open. */
const CHART_SMA = readChartSma();
function writeChartSma(sma) {
  try { localStorage.setItem("chart_sma", JSON.stringify(sma || CHART_SMA)); }
  catch { /* private mode */ }
}
/* Repaint the portfolio chart's SMA pills after the modal's toggles change the
   shared object, so the two surfaces never LOOK like they disagree either. */
const SMA_PILL_SYNCS = [];
function syncSmaPills() { for (const f of SMA_PILL_SYNCS) f(); }

/* ----- Detail modal state ----- */
const DETAIL = {
  data: null,           // detail payload from /api/detail
  row: null,            // original row data (fallback while loading)
  range: "1Y",          // active range tab
  showSP: false,        // overlay S&P 500
  showSector: false,    // overlay sector ETF
  showVol: true,        // volume bars
  // σ/μ (the real-world price distribution). μ adds the analysts' small α to
  // the model price (capm.py, 1.29); off is pure CAPM. On by default, and the
  // owner's choice persists (prefs.json dist_mu): fcMuDefault().
  showSigma: true, showMu: true,
  fcH: 365,             // horizon in days: 365 (12M, the default) or 91 (3M)
  fc: {}, fcPending: {}, // /api/density payloads by horizon, and in-flight fetches
  fcSim: null, fcAnimKey: null, fcT: 2, fcHov: null, fcRaf: 0,
  // Sub-daily payloads from /api/history, keyed by range. Fetched lazily the
  // first time an intraday range is picked, so opening the modal stays instant.
  intraday: {},
  intraPending: {},     // range -> in-flight benchmark set, for de-duping fetches
  // SMA overlays, off by default. THE shared CHART_SMA object — never replace
  // it with a fresh copy, or the portfolio chart stops seeing modal toggles.
  sma: CHART_SMA,
  // chart geometry — rebuilt every render
  geom: null,
};

const RANGES = ["1M","3M","6M","YTD","1Y","5Y","MAX"];

// The one close mark (.x-close). An SVG, not a × glyph: a glyph's size and baseline vary by font.
const X_SVG = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
const GEAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 4.3c.4-1.8 3-1.8 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8.4 1.8 3 0 3.4a1.7 1.7 0 0 0-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 0 0-2.6 1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 0 0-2.5-1c-1.6.9-3.3-.9-2.4-2.4a1.7 1.7 0 0 0-1.1-2.6c-1.8-.4-1.8-3 0-3.4a1.7 1.7 0 0 0 1.1-2.5c-.9-1.6.8-3.3 2.4-2.4a1.7 1.7 0 0 0 2.5-1.1z"/><circle cx="12" cy="12" r="3"/></svg>';
const CORNERS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/></svg>';

function openModal(r) {
  if (r.error) return;
  DETAIL.data = null; DETAIL.row = r;
  DETAIL.range = "1Y"; DETAIL.showSP = false; DETAIL.showSector = false; DETAIL.showVol = true;
  DETAIL.showSigma = true; DETAIL.showMu = fcMuDefault(); DETAIL.fcH = 365; DETAIL.fcAuto = true;
  DETAIL.fc = {}; DETAIL.fcPending = {}; DETAIL.fcSim = null; DETAIL.fcAnimKey = null; DETAIL.fcHov = null;
  DETAIL.events = null; DETAIL.evOpen = null; DETAIL.fcBand = null;
  if (DETAIL.yTw) cancelAnimationFrame(DETAIL.yTw.raf);
  DETAIL.yDom = null; DETAIL.yTw = null;
  DETAIL.intraday = {}; DETAIL.intraPending = {};  // per-symbol; server caches the fetches
  DETAIL.sma = CHART_SMA;       // shared reference — see CHART_SMA
  const seq = DETAIL.seq = (DETAIL.seq || 0) + 1;
  renderModalSkeleton();
  showOverlay("#modal-bg");
  // The detail and the options are fetched together and drawn once, behind one
  // loading chip; options slower than ~8 s from opening arrive later on their own.
  const cap = new Promise(res => setTimeout(res, 8000));
  const options = ensureDensity();
  fetch("/api/detail?symbol=" + encodeURIComponent(r.symbol))
    .then(res => res.json())
    .then(async d => {
      if (DETAIL.seq !== seq) return;
      if (d && !d.error) {
        await Promise.race([options, cap]);
        if (DETAIL.seq !== seq) return;
        DETAIL.data = d;
        renderModalFull();
        // The user can pick 1M/3M/6M while this fetch is still in flight;
        // ensureIntraday bails on !DETAIL.data, and the range-tab handler's
        // same-range guard means re-clicking that tab does nothing — so the
        // chart would stay on ~22 daily points with no way back. Kick the
        // intraday fetch once the payload lands.
        ensureIntraday(DETAIL.range);
      } else {
        $("#m-loading").textContent = "Failed to load detail: " + (d.error || "unknown");
      }
    })
    .catch(e => { $("#m-loading").textContent = "Network error: " + e.message; });
  // Earnings and dividends for the chart's E/D flags and the dividend yield:
  // a layer drawn over the finished chart, so it never restarts the paths.
  fetch("/api/events?symbol=" + encodeURIComponent(r.symbol))
    .then(res => res.json())
    .then(ev => {
      if (DETAIL.row !== r || !ev || ev.error) return;
      DETAIL.events = ev;
      if (DETAIL.geom) { renderEventMarkers(); renderFcReadouts(); }
      ehButtonSync();
    })
    .catch(() => {});
}
function closeModal() {
  // A new seq drops answers still on their way (detail, options) for the
  // closed window, which would otherwise render into it while hidden.
  ehClose();
  if (hideOverlay("#modal-bg")) { DETAIL.data = null; DETAIL.seq = (DETAIL.seq || 0) + 1; }
}
$("#modal-bg").addEventListener("click", (e) => { if (e.target.id === "modal-bg") closeModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeModal(); closeNsProgress(); closeMethodology();
    closeExportPopup(); closeSettings(); closeTapeFullscreen(); closeCoFull();
    return;
  }
  // ⌘/Ctrl+1-4: the topbar's tabs, left to right. A key never toggles a tab
  // shut; Optimize is the one overlay these leave, others keep the keyboard.
  const tab = /^Digit([1-4])$/.exec(e.code)?.[1];
  if (tab && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    // Text being typed in the Add box stays: a page change loses it there.
    // Other boxes keep their text across pages, so they don't hold the key.
    const typed = e.target?.closest?.("#inv-pop input, #inv-pop textarea, [data-inv-comp-text]");
    if (typed && (typed.value ?? "").trim()) return;
    const mpt = $("#pf-mpt-bg").classList.contains("show");
    if (SCROLL_LOCK.depth > (mpt ? 1 : 0)) return;
    if (tab === "4") {
      if (mpt) return;
      if (document.body.dataset.page === "investments") $("#edit-btn").click();
      openMptOverlay();
      return;
    }
    if (mpt) closeMptOverlay();
    const btn = $(["#inv-btn", "#edit-btn", "#news-btn"][tab - 1]);
    if (!btn.classList.contains("active")) btn.click();
    return;
  }
  // R / Shift+R mirror a click / long-press on Refresh. Added to the EXISTING
  // global handler rather than a sixth document-level listener. Guards: never
  // while typing, never with a modifier that means something else, and never
  // while an overlay is up (Esc is the only key those should answer to).
  if (e.key !== "r" && e.key !== "R") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target && e.target.closest("input, textarea, select, [contenteditable]")) return;
  if (SCROLL_LOCK.depth > 0) return;
  e.preventDefault();
  rfStart(e.shiftKey ? "all" : "current");
});

/* Price + return for the modal header.
 *
 * The return shown is the ACTIVE RANGE's, not the 1-day figure this used to
 * hardcode — with seven range tabs right below it, a number that never moved
 * was actively misleading. `sel` (a drag in progress) wins over the range, so
 * the header always states the period the chart is showing.
 *
 * It also renders from DETAIL.data when the detail payload has arrived and
 * falls back to DETAIL.row before then. The old code read only the table row
 * and the skeleton was never re-rendered after the fetch resolved, so the
 * header kept the row's cached price for the modal's whole lifetime. */
function modalPriceBlockHtml(sel) {
  const r = DETAIL.row || {};
  const d = DETAIL.data;
  const ccy = (d && d.currency) || r.currency;
  const price = (d && d.price != null) ? d.price : r.price;

  let pct = null, abs = null, label = DETAIL.range;
  // Must be the series the CHART is drawing, not always the daily one — on an
  // intraday range the two disagree about where the window starts (a 30m
  // series' first bar of the month is not the daily bar's close), and a header
  // that contradicts the summary line right beneath it is worse than no header.
  const hist = d && d.history ? activeChartSeries().full : null;
  if (hist && hist.length >= 2) {
    const pts = sel ? hist.filter(p => p[0] >= sel.t0 && p[0] <= sel.t1) : sliceHistory(hist, DETAIL.range);
    if (sel) label = "selection";
    if (pts && pts.length >= 2) {
      const a = pts[0][1], b = pts[pts.length - 1][1];
      if (a) { pct = (b / a - 1) * 100; abs = b - a; }
    }
  }
  if (pct == null) {              // pre-fetch, or a range with too few points
    pct = r.pct_1d;
    abs = r.change_abs_1d;
    label = "1D";
  }

  const cls = (pct != null && pct >= 0) ? "pos" : "neg";
  const sign = (pct != null && pct >= 0) ? "▲" : "▼";
  const change = (abs != null)
    ? (abs >= 0 ? "+" : "−") + fmtMoney(Math.abs(abs), ccy)
    : "—";
  return `
    <div class="p-now">${fmtMoney(price, ccy)}</div>
    <div class="p-chg ${cls}">${sign} ${fmtPctSigned(pct)} <span style="opacity:0.7">(${change})</span>`
    + ` <span class="p-range">${escapeHtml(label)}</span></div>`;
}

function renderModalPriceBlock(sel) {
  const el = $("#m-price-block");
  if (el) el.innerHTML = modalPriceBlockHtml(sel);
}

/* Where a listing trades, by Yahoo's exchange code: [city, exchange]. The
 * header reads "Banks - Diversified · Amsterdam (Euronext Amsterdam) · EUR";
 * an unknown code is shown as it is. */
const EXCHANGE_PLACES = {
  NMS: ["New York", "Nasdaq"], NGM: ["New York", "Nasdaq"], NCM: ["New York", "Nasdaq"], NAS: ["New York", "Nasdaq"],
  NYQ: ["New York", "NYSE"], ASE: ["New York", "NYSE American"], PCX: ["New York", "NYSE Arca"],
  BTS: ["Chicago", "Cboe BZX"], PNK: ["New York", "OTC Markets"],
  AMS: ["Amsterdam", "Euronext Amsterdam"], PAR: ["Paris", "Euronext Paris"], BRU: ["Brussels", "Euronext Brussels"],
  LIS: ["Lisbon", "Euronext Lisbon"], ISE: ["Dublin", "Euronext Dublin"], OSL: ["Oslo", "Oslo Børs"],
  MIL: ["Milan", "Borsa Italiana"], GER: ["Frankfurt", "Xetra"], FRA: ["Frankfurt", "Börse Frankfurt"],
  STU: ["Stuttgart", "Börse Stuttgart"], MUN: ["Munich", "Börse München"], DUS: ["Düsseldorf", "Börse Düsseldorf"],
  BER: ["Berlin", "Börse Berlin"], HAM: ["Hamburg", "Börse Hamburg"], LSE: ["London", "London Stock Exchange"],
  IOB: ["London", "LSE International Order Book"], MCE: ["Madrid", "Bolsa de Madrid"], EBS: ["Zurich", "SIX Swiss Exchange"],
  VIE: ["Vienna", "Wiener Börse"], CPH: ["Copenhagen", "Nasdaq Copenhagen"], STO: ["Stockholm", "Nasdaq Stockholm"],
  HEL: ["Helsinki", "Nasdaq Helsinki"], ICE: ["Reykjavik", "Nasdaq Iceland"], WSE: ["Warsaw", "Warsaw Stock Exchange"],
  PRA: ["Prague", "Prague Stock Exchange"], BUD: ["Budapest", "Budapest Stock Exchange"], ATH: ["Athens", "Athens Exchange"],
  IST: ["Istanbul", "Borsa Istanbul"], TOR: ["Toronto", "Toronto Stock Exchange"], VAN: ["Toronto", "TSX Venture"],
  CNQ: ["Toronto", "Canadian Securities Exchange"], JPX: ["Tokyo", "Tokyo Stock Exchange"], HKG: ["Hong Kong", "HKEX"],
  SHH: ["Shanghai", "Shanghai Stock Exchange"], SHZ: ["Shenzhen", "Shenzhen Stock Exchange"],
  TAI: ["Taipei", "Taiwan Stock Exchange"], TWO: ["Taipei", "Taipei Exchange"], KSC: ["Seoul", "Korea Exchange"],
  KOE: ["Seoul", "KOSDAQ"], NSI: ["Mumbai", "NSE India"], BSE: ["Mumbai", "BSE"], ASX: ["Sydney", "ASX"],
  NZE: ["Wellington", "NZX"], SES: ["Singapore", "SGX"], SAO: ["São Paulo", "B3"], BUE: ["Buenos Aires", "BYMA"],
  MEX: ["Mexico City", "BMV"], JNB: ["Johannesburg", "JSE"], TLV: ["Tel Aviv", "TASE"], SAU: ["Riyadh", "Tadawul"],
  KLS: ["Kuala Lumpur", "Bursa Malaysia"], SET: ["Bangkok", "SET"], JKT: ["Jakarta", "IDX"],
};
function modalMetaHtml(r) {
  const pl = EXCHANGE_PLACES[(r.exchange || "").toUpperCase()];
  const where = pl ? `${pl[0]} (${pl[1]})` : r.exchange;
  // One description: the industry (the narrower of Yahoo's two); the
  // sector is its hover.
  const what = r.industry || r.sector;
  const whatHtml = what ? `<span${r.industry && r.sector ? ` data-tip="Sector: ${escapeHtml(r.sector)}"` : ""}>${escapeHtml(what)}</span>` : "";
  return [whatHtml, where && escapeHtml(where), r.currency && escapeHtml(r.currency)].filter(Boolean).join(" · ");
}

function renderModalSkeleton() {
  const r = DETAIL.row;
  $("#modal").innerHTML = `
    <div class="m-head">
      ${logoImg(r.symbol)}
      <div class="m-title">
        <h2><span class="ticker">${r.symbol}</span> — ${escapeHtml(r.name || "")}</h2>
        <div class="meta">
          ${modalMetaHtml(r)}
          ${r.website ? ` · <a href="${escapeHtml(r.website)}" target="_blank" rel="noopener">website ↗</a>` : ""}
        </div>
      </div>
      <div class="m-price-block" id="m-price-block">${modalPriceBlockHtml()}</div>
      <button class="x-close" type="button" onclick="closeModal()" aria-label="Close" data-tip="Close (Esc)">${X_SVG}</button>
    </div>
    <div class="m-chart-wrap">
      <div class="m-chart-toolbar">
        <div class="m-range-tabs" id="m-range-tabs">
          ${RANGES.map(rg => `<button data-range="${rg}" class="${rg === DETAIL.range ? "active" : ""}">${rg}</button>`).join("")}
        </div>
        ${chartTypeSelectHtml("m-chart-type")}
        <span class="m-toolbar-spacer"></span>
        ${SMA_PERIODS.map(n => `<button class="m-toolbar-btn m-sma-btn" id="m-toggle-sma${n}" data-sma="${n}" title="${n}-period simple moving average, computed on the chart's bar frequency"><span class="dot" style="background:${SMA_COLORS[n]}"></span>${n}</button>`).join("")}
        <span class="m-toolbar-sep"></span>
        <button class="m-toolbar-btn" id="m-toggle-sp" title="Compare to S&P 500"><span class="dot sp"></span>S&amp;P 500</button>
        <button class="m-toolbar-btn" id="m-toggle-sec" title="Compare to sector ETF"><span class="dot sec"></span>Sector</button>
        <button class="m-toolbar-btn active" id="m-toggle-vol" title="Toggle volume bars">Volume</button>
        <span class="m-toolbar-sep"></span>
        <button class="m-toolbar-btn m-greek active" id="m-toggle-sigma" title="σ — the spread of prices in 3 or 12 months, from the listed options">σ</button>
        <button class="m-toolbar-btn m-greek" id="m-toggle-mu" title="μ — the model price with the analysts' small tilt (CAPM + α). Off: pure CAPM">μ</button>
      </div>
      <div class="m-standin" id="m-standin" style="display:none;"></div>
      <div class="m-chart" id="m-chart">
        <div id="m-loading" style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center;">${lcHtml("fetching detail and options", {bar: true})}</div>
      </div>
      <div class="m-range-info" id="m-range-info" style="display:none;"></div>
      <div class="m-fc-ro" id="m-fc-ro" style="display:none;"></div>
    </div>
    <div class="m-sections" id="m-sections"></div>
  `;
  $("#m-range-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.range === DETAIL.range) return;
    DETAIL.range = b.dataset.range;
    renderModalFull();
    ensureIntraday(DETAIL.range);
  });
  $("#m-toggle-sp").onclick = () => { DETAIL.showSP = !DETAIL.showSP; renderModalFull(); ensureIntraday(DETAIL.range); };
  $("#m-toggle-sec").onclick = () => { DETAIL.showSector = !DETAIL.showSector; renderModalFull(); ensureIntraday(DETAIL.range); };
  $("#m-toggle-vol").onclick = () => { DETAIL.showVol = !DETAIL.showVol; renderModalFull(); };
  $("#m-toggle-sigma").onclick = () => { DETAIL.showSigma = !DETAIL.showSigma; ensureDensity(); renderModalFull(); };
  $("#m-toggle-mu").onclick = () => {
    DETAIL.showMu = !DETAIL.showMu; savePrefs({ dist_mu: DETAIL.showMu }); ensureDensity(); renderModalFull();
  };
  const fcBandHover = (e) => {
    const b = e.type === "mouseout" ? null : e.target.closest("[data-fc-band]")?.dataset.fcBand ?? null;
    if (b !== DETAIL.fcBand) { DETAIL.fcBand = b; fcDraw(); }
  };
  $("#m-fc-ro").addEventListener("mouseover", fcBandHover);
  $("#m-fc-ro").addEventListener("mouseout", fcBandHover);
  $("#m-fc-ro").addEventListener("focusin", fcBandHover);
  $("#m-fc-ro").addEventListener("focusout", (e) => fcBandHover({type: "mouseout", target: e.target}));
  $("#m-fc-ro").addEventListener("click", (e) => {
    if (!e.target.closest("[data-fc-settings]")) return;
    e.preventDefault(); openSettings(); selectSettingsSection("model");
  });
  wireChartTypeDd($("#m-chart-type"), () => {
    renderModalFull();
    // The portfolio chart shares the setting; repaint just that chart.
    const host = $("#pf-chart-host");
    if (host && STATE.analytics && !STATE.analytics.error) {
      drawPortfolioChart(STATE.analytics, host, $("#pf-chart-legend"));
      syncChartTypeDd($("#pf-chart-type"));
    }
  });
  for (const btn of document.querySelectorAll("#modal .m-sma-btn")) {
    btn.onclick = () => {
      const n = +btn.dataset.sma;
      DETAIL.sma[n] = !DETAIL.sma[n];
      writeChartSma(DETAIL.sma);
      syncSmaPills();            // same object; keep the portfolio pills honest
      renderModalFull();
    };
  }
}

/* Ranges 1M/3M/6M are drawn from a sub-daily payload; the rest slice the daily
 * one. Fetched lazily on first use (and re-fetched when a benchmark overlay is
 * switched on, since the overlay must be on the same bar frequency as the
 * price line or it renders as a staircase against a smooth curve).
 *
 * `fallback: true` from the server — cap exceeded, no intraday data for this
 * listing, or the fetch failed — leaves DETAIL.intraday[range] unset, so
 * activeChartSeries() quietly uses the daily series and the legend says
 * "daily". Never blank. */
const INTRADAY_RANGES = new Set(["1M", "3M", "6M"]);

async function ensureIntraday(range) {
  if (!INTRADAY_RANGES.has(range) || !DETAIL.data) return;
  const sym = DETAIL.data.symbol;
  const bench = [];
  if (DETAIL.showSP) bench.push("SPY");
  if (DETAIL.showSector && DETAIL.data.sector_etf) bench.push(DETAIL.data.sector_etf);
  const want = bench.slice().sort().join(",");
  const have = DETAIL.intraday[range];
  if (have && have._bench === want) return;         // already have exactly this
  if (DETAIL.intraPending[range] === want) return;  // identical fetch in flight
  DETAIL.intraPending[range] = want;

  const tab = document.querySelector(`#m-range-tabs button[data-range="${range}"]`);
  if (tab) lcShow(tab, "");
  try {
    const url = `/api/history?symbol=${encodeURIComponent(sym)}&range=${range}`
              + (bench.length ? `&bench=${encodeURIComponent(bench.join(","))}` : "");
    const r = await fetch(url);
    const j = await r.json();
    // The user may have tabbed away or closed the modal while this was in
    // flight; dropping a stale payload beats repainting a chart nobody's on.
    if (!DETAIL.data || DETAIL.data.symbol !== sym) return;
    if (j && !j.fallback && j.history && j.history.length >= 2) {
      j._bench = want;
      DETAIL.intraday[range] = j;
      if (DETAIL.range === range) { renderChart(); renderModalPriceBlock(); }
    }
  } catch { /* daily series already on screen; leave it */ }
  finally {
    delete DETAIL.intraPending[range];
    if (tab) lcHide(tab);
  }
}

/* A listing Yahoo has barely any prices for draws on the same company's other
 * listing (analytics.window_stand_in). The window says so above the chart, in
 * the words My Investments uses, and marks the join on the chart. */
function standInPlace(si) {
  const pl = EXCHANGE_PLACES[(si.exchange || "").toUpperCase()];
  return pl ? pl[0] : si.exchange;
}
function renderStandIn() {
  const d = DETAIL.data, el = $("#m-standin"), si = d && d.stand_in;
  if (!el) return;
  el.style.display = si ? "" : "none";
  if (!si) return;
  const place = standInPlace(si);
  el.innerHTML = `<b>Before ${fmtDateMDY(si.since)}, priced from ${escapeHtml(si.symbol)}</b>, `
    + `the same company on another exchange${place ? ` (${escapeHtml(place)})` : ""}: `
    + `converted to ${escapeHtml(d.currency)} and scaled to meet this listing's first close. `
    + `The returns, 52-week range and all-time high read it too; volume is this listing's own.`;
}
/* The join, when it falls inside the window: a dashed rule, the stand-in's
 * ticker to its left. */
function standInJoinSvg(stock, xScale, padT, chartH) {
  const si = DETAIL.data.stand_in;
  if (!si || !stock.length || evDay(stock[0][0]) >= si.since) return "";
  const at = stock[Math.min(evIdx(stock, si.since), stock.length - 1)][0];
  const x = xScale(at).toFixed(1), y = padT + chartH;
  return `<line class="m-standin-join" x1="${x}" x2="${x}" y1="${padT}" y2="${y}"/>`
    + `<text class="m-standin-tag" x="${x - 5}" y="${y - 6}" text-anchor="end">${escapeHtml(si.symbol)}</text>`;
}

function renderModalFull() {
  if (!DETAIL.data) return;
  // Update toolbar active states
  document.querySelectorAll("#m-range-tabs button").forEach(b => {
    b.classList.toggle("active", b.dataset.range === DETAIL.range);
  });
  $("#m-toggle-sp")?.classList.toggle("active", DETAIL.showSP);
  $("#m-toggle-sec")?.classList.toggle("active", DETAIL.showSector);
  $("#m-toggle-vol")?.classList.toggle("active", DETAIL.showVol);
  $("#m-toggle-sigma")?.classList.toggle("active", DETAIL.showSigma);
  $("#m-toggle-mu")?.classList.toggle("active", DETAIL.showMu);
  for (const n of SMA_PERIODS) $(`#m-toggle-sma${n}`)?.classList.toggle("active", !!DETAIL.sma[n]);
  // Hide sector toggle if no sector ETF data
  if (!DETAIL.data.benchmark_sector || !DETAIL.data.benchmark_sector.length) {
    $("#m-toggle-sec").style.display = "none";
    DETAIL.showSector = false;
  } else {
    $("#m-toggle-sec").title = "Compare to " + (DETAIL.data.sector_etf || "sector ETF");
  }
  renderStandIn();
  renderModalPriceBlock();
  renderChart();
  renderSections();
}

/* ---- Chart rendering with crosshair + selection ---- */
function sliceHistory(pts, range) {
  if (!pts || !pts.length) return [];
  if (range === "MAX") return pts;
  const last = pts[pts.length - 1][0];
  const d = new Date(last);
  let cutoff;
  if (range === "YTD") cutoff = new Date(d.getFullYear(), 0, 1).getTime();
  else {
    const months = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "5Y": 60 }[range] || 12;
    const c = new Date(d); c.setMonth(c.getMonth() - months); cutoff = c.getTime();
  }
  return pts.filter(p => p[0] >= cutoff);
}

function normalizedTo(pts, startVal) {
  if (!pts.length) return [];
  const base = pts[0][1];
  return pts.map(p => [p[0], (p[1] / base) * startVal]);
}

/* ───────────────────── Shared chart helpers ─────────────────────────────
 * These were duplicated verbatim between the detail chart and the portfolio
 * chart (their own pxToData / nearestIdx / clientToSvgX / drag state, ~150
 * lines each). One copy now; both charts call it. */

/* Index of the point nearest `t`. Binary search — the series can be 1700+
 * intraday bars and this runs on every mousemove. */
function nearestPointIdx(pts, t) {
  if (!pts || !pts.length) return -1;
  let lo = 0, hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][0] < t) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(pts[lo - 1][0] - t) < Math.abs(pts[lo][0] - t)) return lo - 1;
  return lo;
}

/* Simple moving average over `n` points.
 *
 * Hand it the FULL fetched series and slice the RESULT to the window — an SMA
 * 200 needs 200 bars of warm-up, which is why every chart fetches far wider
 * than it shows. Only at the true start of a series (a MAX range, a young
 * listing) is there nothing earlier to average; there the first n-1 points
 * average what exists so far instead of leaving the line blank. */
function smaSeries(pts, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < (pts || []).length; i++) {
    sum += pts[i][1];
    if (i >= n) sum -= pts[i - n][1];
    out.push([pts[i][0], sum / Math.min(i + 1, n)]);
  }
  return out;
}

/* Last-in-bucket downsample. A 45-year MAX window is ~11.5k daily closes; the
 * SVG path string alone would be ~200KB and every mousemove would binary-search
 * it. Taking the last point of each bucket (rather than averaging) keeps the
 * series a real subset of real closes, so the endpoints — and therefore the
 * period return in the header — stay exact. */
function thinPoints(pts, maxN) {
  if (!pts || pts.length <= maxN) return pts || [];
  const step = pts.length / maxN;
  const out = [];
  for (let i = 0; i < maxN; i++) {
    out.push(pts[Math.min(pts.length - 1, Math.ceil((i + 1) * step) - 1)]);
  }
  // Pin BOTH endpoints. The first bucket's last member is index ceil(step)-1,
  // not 0 — on a 45-year MAX window that silently moved the start date forward
  // ~7 trading days and changed the reported period return by tens of
  // thousands of percent (+339417% -> +316048% on AAPL). The window the header
  // and the chart report must be the window the user asked for.
  out[0] = pts[0];
  out[out.length - 1] = pts[pts.length - 1];
  return out;
}
const MAX_CHART_POINTS = 1500;

/* Edge x-axis labels anchor inward so the first and last dates aren't clipped. */
const tickAnchor = (i, n) => i === 0 ? "start" : i === n - 1 ? "end" : "middle";

/* ───────────── Chart types, TradingView-style (v1.19) ────────────────────
 * One app-wide choice (localStorage.chart_type) shared by the stock modal and
 * the portfolio chart, default "HLC area" — the user's pick. Every type draws
 * from BARS ({t,o,h,l,c,v}); the hover, the drag-measure and every return the
 * app reports still run on the exact close series (`stock` / `port`), so a
 * type change can never change a number. */
const CHART_TYPES = [["hlc", "HLC area"], ["candles", "Candles"], ["hollow", "Hollow candles"],
                     ["bars", "OHLC bars"], ["area", "Area"], ["line", "Line"]];
let CHART_TYPE = (() => {
  try {
    const v = localStorage.getItem("chart_type");
    return CHART_TYPES.some(t => t[0] === v) ? v : "hlc";
  } catch { return "hlc"; }
})();
function setChartType(t) {
  if (!CHART_TYPES.some(x => x[0] === t)) return;
  CHART_TYPE = t;
  try { localStorage.setItem("chart_type", t); } catch { /* private mode */ }
}
/* Types that draw a high-low range, so the y-axis must fit the highs/lows. */
const chartTypeUsesRange = (t) => t === "hlc" || t === "candles" || t === "hollow" || t === "bars";
/* Chart-type picker: a pill button + a rounded menu, because the native
   <select> popup can't be themed (it painted a black bar in light mode). */
function chartTypeSelectHtml(id) {
  const label = (CHART_TYPES.find(t => t[0] === CHART_TYPE) || CHART_TYPES[0])[1];
  return `<span class="ct-dd" id="${id}">
    <button type="button" class="ct-btn" aria-haspopup="listbox" aria-expanded="false" title="Chart type">${label}<svg viewBox="0 0 10 6" width="9" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div class="ct-menu" role="listbox" hidden>${
      CHART_TYPES.map(([k, l]) => `<button type="button" role="option" class="ct-opt${k === CHART_TYPE ? " on" : ""}" data-ct="${k}" aria-selected="${k === CHART_TYPE}">${l}</button>`).join("")
    }</div>
  </span>`;
}
function syncChartTypeDd(dd) {
  if (!dd) return;
  const label = (CHART_TYPES.find(t => t[0] === CHART_TYPE) || CHART_TYPES[0])[1];
  dd.querySelector(".ct-btn").firstChild.textContent = label;
  for (const o of dd.querySelectorAll(".ct-opt")) {
    const on = o.dataset.ct === CHART_TYPE;
    o.classList.toggle("on", on); o.setAttribute("aria-selected", on);
  }
}
function wireChartTypeDd(dd, onPick) {
  const btn = dd.querySelector(".ct-btn"), menu = dd.querySelector(".ct-menu");
  const opts = [...menu.querySelectorAll(".ct-opt")];
  const close = () => {
    menu.hidden = true; btn.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", away, true);
    document.removeEventListener("keydown", key, true);
    dd.removeEventListener("focusout", blur);
  };
  // A re-render (analytics backfill, refresh) can detach the menu while it is
  // open; its document listeners must then drop out, not swallow the next Esc.
  const away = (e) => { if (!dd.isConnected || !dd.contains(e.target)) close(); };
  const blur = (e) => { if (!dd.contains(e.relatedTarget)) close(); };  // Tab out closes it
  const key = (e) => {
    if (!dd.isConnected) return close();
    const i = opts.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.stopPropagation(); e.preventDefault(); close(); btn.focus();  // the menu, not the modal behind it
    } else if (e.key === "ArrowDown") { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
  };
  btn.onclick = () => {
    if (!menu.hidden) return close();
    menu.hidden = false; btn.setAttribute("aria-expanded", "true");
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key, true);
    dd.addEventListener("focusout", blur);
    (opts.find(o => o.classList.contains("on")) || opts[0]).focus();
  };
  menu.onclick = (e) => {
    const o = e.target.closest(".ct-opt"); if (!o) return;
    close(); btn.focus(); setChartType(o.dataset.ct); syncChartTypeDd(dd); onPick();
  };
}

/* Constraints (portfolio chart): the rebalancing calendar and trading cost,
   one prefs.json setting for every portfolio and the optimizer. A body-level
   panel (invMenuOpen), so the analytics redraw each change triggers leaves it
   open: the readout then fills in from the new payload (tradingPopSync). */
let _trLast = null;
function tradingPopOpen(anchor, a) {
  const el = invMenuOpen(anchor, "tr-pop", () => {});
  if (!el) return;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Constraints");
  el.innerHTML = `<div data-tr-host></div><div class="tr-read" id="tr-read"></div>
    <p class="tr-note">The weights apply from the first day of the period and drift with prices; each rebalance resets them and pays the cost on everything it buys and sells. The first purchase is free.</p>`;
  tradingControlsRender(el.querySelector("[data-tr-host]"));
  invMenuPlace(el, anchor, true);
  tradingPopSync(a);
  el.querySelector("button.on")?.focus({preventScroll: true});
}
/* The calendar pills, the cost presets and the custom bps field: one renderer
   for the chart's panel and the optimizer's Constraints sheet ([data-tr-host]). */
function tradingControlsRender(host) {
  if (!host) return;
  const t = tradingPrefs();
  const seg = (k, v, label, tip) => `<button type="button" data-tr="${k}" data-v="${v}" data-tip="${tip}">${label}</button>`;
  host.innerHTML = `
    <div class="tr-row"><span class="tr-k">Rebalance</span><div class="tr-seg">${Object.entries(REBALANCE_LABEL).map(([k, l]) =>
      seg("rebalance", k, k === "S" ? "6M" : l, k === "N" ? "Buy and hold: set once, never reset" : `Reset to the target weights on the first trading day of each ${{D: "day", W: "week", M: "month", Q: "quarter", S: "half-year", Y: "year"}[k]}`)).join("")}</div></div>
    <div class="tr-row"><span class="tr-k">Trading cost</span><div class="tr-seg">${[0, 5, 10, 25].map(v =>
      seg("tc_bps", v, `${v}`, v ? `${v} bps of every amount bought or sold` : "No trading cost")).join("")}</div>
      <label class="tr-num"><input type="number" min="0" max="200" step="1" value="${+t.tc_bps}" aria-label="Trading cost in bps"> bps</label></div>`;
  // The custom field commits as you type (a click outside closes the panel
  // before a `change` would fire); blank or junk goes back to the setting.
  const inp = host.querySelector("input");
  let timer = 0;
  const commit = () => {
    clearTimeout(timer);
    const v = Number(inp.value);
    if (inp.value.trim() === "" || !Number.isFinite(v)) return;
    tradingSet({tc_bps: Math.round(Math.min(200, Math.max(0, v)))});
  };
  inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(commit, 350); });
  inp.addEventListener("blur", () => { commit(); inp.value = +tradingPrefs().tc_bps; });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
  if (!host._trWired) host.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tr]");
    if (b) tradingSet(b.dataset.tr === "rebalance" ? {rebalance: b.dataset.v} : {tc_bps: +b.dataset.v});
  });
  host._trWired = true;
  tradingControlsSync(host);
}
/* Mark the current setting in a host without rebuilding it: a rebuild under
   the pointer swallowed the click that caused it (mousedown blurs the field,
   its commit re-rendered, the click landed on a new button). */
function tradingControlsSync(host) {
  const t = tradingPrefs();
  host.querySelectorAll("[data-tr]").forEach(b => {
    const on = String(t[b.dataset.tr]) === b.dataset.v;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
  });
  const inp = host.querySelector("input");
  if (inp && document.activeElement !== inp) inp.value = +t.tc_bps;
}
let _trTimer = 0;
function tradingSet(change) {
  const cur = tradingPrefs(), next = {...cur, ...change};
  if (next.rebalance === cur.rebalance && +next.tc_bps === +cur.tc_bps) return;
  savePrefs(change);
  document.querySelectorAll("[data-tr-host]").forEach(tradingControlsSync);
  tradingPopSync(null);
  mptConsSummary();
  // A burst of clicks (Daily → Weekly → Monthly) asks for one run, not three.
  clearTimeout(_trTimer);
  _trTimer = setTimeout(() => requestAnalytics(), 250);
}
function tradingPopSync(a) {
  if (a) _trLast = a;
  const read = document.querySelector(".tr-pop #tr-read");
  if (!read) return;
  const t = _trLast?.trading, cur = tradingPrefs();
  const fresh = t && t.rebalance === cur.rebalance && t.tc_bps === +cur.tc_bps && !STATE.analyticsLoading;
  const p = (v, d) => (v * 100).toFixed(d) + "%";
  read.innerHTML = !fresh ? lcHtml("recomputing")
    : t.rebalance === "N" ? `Never rebalanced: the weights drift with prices over ${escapeHtml(STATE.period)}.`
    : !t.rebalances ? `No ${REBALANCE_LABEL[t.rebalance].toLowerCase()} rebalance falls inside ${escapeHtml(STATE.period)}, a longer period shows what rebalancing costs.`
    : `<b>${t.rebalances}</b> rebalance${t.rebalances === 1 ? "" : "s"} over ${escapeHtml(STATE.period)} · turnover <b>${p(t.turnover_ann, 0)}</b>/yr · costs <b>${p(t.cost_drag_ann, 2)}</b>/yr`;
}

/* Join a close series with its [t,o,h,l] and [t,v] arrays on timestamp. A bar
   with no OHLC (old cached payload, a gap in Yahoo's data) opens at the
   previous close, so its candle and volume colour still show the day's move. */
function buildBars(closes, ohlc, vol) {
  const O = new Map((ohlc || []).map(p => [p[0], p]));
  const V = new Map((vol || []).map(p => [p[0], p[1]]));
  const out = [];
  let prev = null;
  for (const [t, c] of closes || []) {
    const r = O.get(t);
    const o = r ? r[1] : (prev ?? c);
    // max/min with o and c: a bad print must never put the close outside its bar.
    const h = Math.max(r ? r[2] : c, o, c), l = Math.min(r ? r[3] : c, o, c);
    out.push({ t, t0: t, n: 1, o, h, l, c, v: V.has(t) ? V.get(t) : null });
    prev = c;
  }
  clipBadWicks(out);
  return out;
}

/* Yahoo has bad high/low prints (VOD.L 2007-10-09: high 357 on a 176 close),
   and the range types fit the y-axis to every high and low, so one bad bar
   flattens the whole chart. Wicks are capped at max(5x the series' median
   daily range, 3%) beyond the bar's body; the body (open→close) is never
   touched, so a real gap day still shows in full. */
function clipBadWicks(bars) {
  const rel = bars.filter(b => b.c > 0 && b.h > b.l).map(b => (b.h - b.l) / b.c).sort((a, b) => a - b);
  if (rel.length < 20) return;
  const k = Math.max(5 * rel[rel.length >> 1], 0.03);
  for (const b of bars) {
    const top = Math.max(b.o, b.c), bot = Math.min(b.o, b.c);
    if (b.h > top * (1 + k)) b.h = top * (1 + k);
    if (b.l < bot * (1 - k)) b.l = bot * (1 - k);
  }
}

/* The (bucketed) bar that contains time t: the first bar whose LAST time is at
   or after t. A nearest-end search hands the first half of a weekly bucket to
   the previous week. */
function barAtTime(bars, t) {
  let lo = 0, hi = bars.length - 1;
  if (hi < 0) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].t < t) lo = mid + 1; else hi = mid;
  }
  return bars[lo];
}

/* Put an overlay on the stock's own bar times: the last value at or before
   each bar. Needed on the ordinal axis, where x is a bar slot — SPY's bars
   after a London close would otherwise all stack on VOD.L's last slot. */
function alignOnto(base, pts) {
  const out = [];
  let j = 0;
  for (const [t] of base) {
    while (j + 1 < pts.length && pts[j + 1][0] <= t) j++;
    out.push([t, pts[j][1]]);
  }
  return out;
}

/* Merge consecutive bars into at most maxN buckets: first open, max high, min
   low, last close, summed volume — what TradingView does when it goes from
   daily to weekly bars. Bucket ends match thinPoints, so the closes agree with
   the thinned close line drawn over them. */
function aggregateBars(bars, maxN) {
  if (!bars || bars.length <= maxN) return bars || [];
  const step = bars.length / maxN, out = [];
  let start = 0;
  for (let i = 0; i < maxN; i++) {
    const end = Math.min(bars.length - 1, Math.ceil((i + 1) * step) - 1);
    if (end < start) continue;
    let h = -Infinity, l = Infinity, v = null;
    for (let j = start; j <= end; j++) {
      const b = bars[j];
      if (b.h > h) h = b.h;
      if (b.l < l) l = b.l;
      if (b.v != null) v = (v || 0) + b.v;
    }
    out.push({ t: bars[end].t, t0: bars[start].t, n: end - start + 1, o: bars[start].o, h, l, c: bars[end].c, v });
    start = end + 1;
  }
  return out;
}

/* Theme colours the chart types use: up/down from --pos/--neg, the HLC high
   line from --hlc-hi (cyan, as on TradingView), the close line from --accent. */
function chartColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (k) => css.getPropertyValue(k).trim();
  return { up: v("--pos"), down: v("--neg"), upRgb: v("--pos-rgb"), downRgb: v("--neg-rgb"),
           hi: v("--hlc-hi") || v("--accent"), close: v("--accent"), bg: v("--bg-canvas") };
}

/* The price layer for every type except Area, whose fill depends on the
   caller (the modal colours it by direction, the portfolio by accent).
   `closes` is the exact close series, drawn as the HLC close line and the
   Line type; `bars` are the (possibly bucketed) bars. */
function priceLayerSvg(type, bars, closes, x, y, plotW, col) {
  const path = (pts, k) => pts.map((p, i) => (i ? "L" : "M") + x(p.t ?? p[0]).toFixed(1) + "," + y(k ? p[k] : p[1]).toFixed(1)).join(" ");
  if (type === "line") return `<path d="${path(closes)}" fill="none" stroke="${col.close}" stroke-width="1.8"/>`;
  if (type === "hlc") {
    // Two bands meeting at the close: high→close tinted with the high colour,
    // close→low with the down colour, then the three lines on top.
    const hiPts = bars.map(b => `${x(b.t).toFixed(1)},${y(b.h).toFixed(1)}`);
    const loPts = bars.map(b => `${x(b.t).toFixed(1)},${y(b.l).toFixed(1)}`);
    const cPts = bars.map(b => `${x(b.t).toFixed(1)},${y(b.c).toFixed(1)}`);
    const rev = (a) => a.slice().reverse().join(" ");
    return `<polygon points="${hiPts.join(" ")} ${rev(cPts)}" fill="${col.hi}" opacity="0.20"/>
      <polygon points="${cPts.join(" ")} ${rev(loPts)}" fill="${col.down}" opacity="0.16"/>
      <path d="${path(bars, "h")}" fill="none" stroke="${col.hi}" stroke-width="1.2"/>
      <path d="${path(bars, "l")}" fill="none" stroke="${col.down}" stroke-width="1.2"/>
      <path d="${path(closes)}" fill="none" stroke="${col.close}" stroke-width="1.8"/>`;
  }
  const bw = Math.max(1, Math.min(14, plotW / Math.max(1, bars.length) * 0.66));
  let s = "";
  for (const b of bars) {
    const up = b.c >= b.o, c = up ? col.up : col.down, cx = x(b.t);
    const yo = y(b.o), yc = y(b.c), yh = y(b.h), yl = y(b.l);
    if (type === "bars") {
      s += `<path d="M${cx.toFixed(1)},${yh.toFixed(1)}V${yl.toFixed(1)}M${(cx - bw / 2).toFixed(1)},${yo.toFixed(1)}H${cx.toFixed(1)}M${cx.toFixed(1)},${yc.toFixed(1)}H${(cx + bw / 2).toFixed(1)}" stroke="${c}" stroke-width="1.2" fill="none"/>`;
      continue;
    }
    const top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yo - yc));
    const hollow = type === "hollow" && up;
    s += `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${yh.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="${c}" stroke-width="1"/>` +
         `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${hollow ? col.bg : c}" stroke="${c}" stroke-width="${hollow ? 1 : 0}"/>`;
  }
  return s;
}

/* Volume pane: one bar per (bucketed) bar, green when that interval closed at
   or above its open and red when below — TradingView's default colouring. */
function volumePaneSvg(bars, x, top, h, plotW, col) {
  const vmax = Math.max(0, ...bars.map(b => b.v || 0));
  if (!(vmax > 0)) return "";
  const bw = Math.max(1, plotW / Math.max(1, bars.length) * 0.7);
  return bars.map(b => {
    if (!b.v) return "";
    const bh = Math.max(0.5, b.v / vmax * h);
    return `<rect x="${(x(b.t) - bw / 2).toFixed(1)}" y="${(top + h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="rgba(${b.c >= b.o ? col.upRgb : col.downRgb},0.5)"/>`;
  }).join("");
}

/* Tooltip rows for the bar under the crosshair: O/H/L/C for the range types,
   then volume. `fmt` formats a price, `fmtV` a volume. */
function barTipRows(bar, type, fmt, fmtV) {
  if (!bar) return "";
  // A bucketed bar (weekly candles on 5Y, volume on long ranges) says which
  // days it covers, since the date above it is just the hovered close.
  let s = bar.n > 1
    ? `<div class="tt-row"><span>Bar</span><b>${fmtDateMDY(bar.t0)} – ${fmtDateMDY(bar.t)}</b></div>` : "";
  if (chartTypeUsesRange(type)) {
    for (const [k, l] of [["o", "Open"], ["h", "High"], ["l", "Low"], ["c", "Close"]]) {
      s += `<div class="tt-row"><span>${l}</span><b>${fmt(bar[k])}</b></div>`;
    }
  }
  if (bar.v != null) s += `<div class="tt-row"><span>Volume</span><b>${fmtV(bar.v)}</b></div>`;
  return s;
}

/* Drag-to-measure, shared by both charts — TradingView-style: while the
 * button is held, a shaded band and a floating badge show the return of every
 * plotted line over the dragged span; both vanish on release.
 *
 * Every listener lives on the chart's own overlay element, which is rebuilt on
 * each render, so there is nothing to tear down. Pointer capture keeps a drag
 * that leaves the plot tracking (it throws for a dead pointer id, hence the try).
 *
 * opts: {svg, overlay, selRect, badge, geom{W,padL,padR,t0,t1,xScale},
 *        lines: [{label, pts}] — lines[0] is the main series, bars snap to it,
 *        onUpdate(sel|null)?} */
function attachRangeBrush({ svg, overlay, selRect, badge, geom: g, lines, onUpdate }) {
  const main = lines[0].pts;
  const host = badge.parentElement;
  const toTime = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = Math.max(g.padL, Math.min(g.W - g.padR, (clientX - r.left) * (g.W / r.width)));
    const t = g.xInv ? g.xInv(px) : g.t0 + (px - g.padL) / (g.W - g.padL - g.padR) * (g.t1 - g.t0);
    return main[nearestPointIdx(main, t)][0];    // snap to a real bar
  };
  let anchor = null;

  overlay.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    anchor = toTime(e.clientX);
    try { overlay.setPointerCapture(e.pointerId); } catch { /* drag still works */ }
    e.preventDefault();
  });
  overlay.addEventListener("pointermove", (e) => {
    if (anchor == null) return;
    const t = toTime(e.clientX);
    if (t === anchor) return;
    const sel = { t0: Math.min(anchor, t), t1: Math.max(anchor, t) };
    const x0 = g.xScale(sel.t0), x1 = g.xScale(sel.t1);
    selRect.setAttribute("x", x0);
    selRect.setAttribute("width", Math.max(1, x1 - x0));
    selRect.style.display = "";
    badge.innerHTML = measureBadgeHtml(sel, lines);
    host.classList.add("measuring");
    // Centre the badge over the band, clamped inside the chart.
    const sr = svg.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const mid = sr.left - hr.left + (x0 + x1) / 2 * (sr.width / g.W);
    const half = badge.offsetWidth / 2;
    badge.style.left = Math.max(half + 4, Math.min(host.clientWidth - half - 4, mid)) + "px";
    badge.style.top = (sr.top - hr.top + 6) + "px";
    onUpdate?.(sel);
  });
  const release = () => {
    if (anchor == null) return;
    anchor = null;
    selRect.style.display = "none";
    host.classList.remove("measuring");
    onUpdate?.(null);
  };
  overlay.addEventListener("pointerup", release);
  overlay.addEventListener("pointercancel", release);
}

/* Badge body: each line's return between the two snapped bars, then the span. */
function measureBadgeHtml(sel, lines) {
  const rows = [];
  for (const { label, pts } of lines) {
    const a = nearestPointIdx(pts, sel.t0), b = nearestPointIdx(pts, sel.t1);
    if (a < 0 || b <= a) continue;
    const p = (pts[b][1] / pts[a][1] - 1) * 100;
    rows.push(`<div class="cm-row"><span>${escapeHtml(label)}</span><b class="${p >= 0 ? "pos" : "neg"}">${fmtPctSigned(p)}</b></div>`);
  }
  const main = lines[0].pts;
  const bars = nearestPointIdx(main, sel.t1) - nearestPointIdx(main, sel.t0);
  return rows.join("") + `<div class="cm-foot">${fmtDateMDY(sel.t0)} → ${fmtDateMDY(sel.t1)} · ${bars} bars</div>`;
}

/* Which series backs the active range.
 *
 * The granularity ladder: 1M/3M/6M come from /api/history at a sub-daily
 * interval (everything was hardcoded interval="1d", so 1M was ~21 points for a
 * chart 800px wide); YTD/1Y/5Y/MAX stay client-side slices of the one daily
 * period="max" payload /api/detail already returns. `full` is deliberately the
 * UNSLICED series — the moving averages are computed on it before slicing. */
function activeChartSeries() {
  const d = DETAIL.data;
  const intra = DETAIL.intraday[DETAIL.range];
  if (intra && intra.history && intra.history.length >= 2) {
    const b = intra.benchmarks || {};
    return {
      full: intra.history, ohlc: intra.ohlc || [], vol: intra.volume || [], interval: intra.interval,
      spy: b.SPY || null, sec: (d.sector_etf && b[d.sector_etf]) || null,
      intraday: true,
    };
  }
  return {
    full: d.history, ohlc: d.ohlc || [], vol: d.volume || [], interval: "1d",
    spy: d.benchmark_spy || null, sec: d.benchmark_sector || null,
    intraday: false,
  };
}

const SMA_PERIODS = [20, 50, 200];
const SMA_COLORS = { 20: "#38bdf8", 50: "#a78bfa", 200: "#fb923c" };

/* Human label for a bar frequency — the MA legend must say what it was
   computed on, since "SMA 50" means something very different on 30m bars. */
function barLabel(interval) {
  return interval === "1d" ? "daily" : interval + " bars";
}

function renderChart() {
  const wrap = $("#m-chart");
  const range = DETAIL.range;
  const src = activeChartSeries();
  const stock = thinPoints(sliceHistory(src.full, range), MAX_CHART_POINTS);
  if (stock.length < 2) {
    wrap.innerHTML = `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--muted);">No data for ${range}.</div>`;
    return;
  }

  // Slice volume + benchmarks aligned to stock's window
  const t0 = stock[0][0], t1 = stock[stock.length - 1][0];
  const type = CHART_TYPE, usesRange = chartTypeUsesRange(type);
  const W = wrap.clientWidth || 800;
  // σ/μ on: the history ends at Today, ~58% across; the future zone and the
  // sideways density take the rest (today's price is a tag on the left axis).
  const FC = fcOn();
  const fcPlotR = W - FC_ZONE.tagW;
  const padL = 48, padT = 12;
  const padR = FC ? Math.round(W - (padL + (fcPlotR - padL) * FC_ZONE.hist)) : 10;
  const plotW = W - padL - padR;
  // Bars for the window. Candles need room to read, so they are bucketed to
  // ~5px each (daily → weekly on 5Y, like TradingView); the HLC band keeps
  // the close line's resolution; volume gets ~4px bars on every type.
  const allBars = buildBars(sliceHistory(src.full, range), src.ohlc, src.vol);
  const candleLike = usesRange && type !== "hlc";
  const drawBars = aggregateBars(allBars, candleLike ? Math.max(20, Math.floor(plotW / 5)) : MAX_CHART_POINTS);
  const volBars = candleLike ? drawBars : aggregateBars(allBars, Math.max(20, Math.floor(plotW / 4)));
  const volOn = DETAIL.showVol && volBars.some(b => b.v);
  let spy = null, sec = null;
  if (DETAIL.showSP && src.spy) {
    const s = src.spy.filter(p => p[0] >= t0 && p[0] <= t1);
    if (s.length >= 2) spy = normalizedTo(thinPoints(s, MAX_CHART_POINTS), stock[0][1]);
  }
  if (DETAIL.showSector && src.sec) {
    const s = src.sec.filter(p => p[0] >= t0 && p[0] <= t1);
    if (s.length >= 2) sec = normalizedTo(thinPoints(s, MAX_CHART_POINTS), stock[0][1]);
  }

  // Moving averages — computed over the FULL series, then sliced to the window
  // (see smaSeries). Doing it the other way round is the classic bug: SMA 200
  // would be empty on every range shorter than 200 bars.
  const smas = [];
  for (const n of SMA_PERIODS) {
    if (!DETAIL.sma[n]) continue;
    const s = smaSeries(src.full, n).filter(p => p[0] >= t0 && p[0] <= t1);
    if (s.length >= 2) smas.push({ n, pts: thinPoints(s, MAX_CHART_POINTS) });
  }

  // Geometry: price pane, then (if on) a separate volume pane, then the dates.
  const chartH = FC ? 380 : 280, volGap = volOn ? 10 : 0, volH = volOn ? 64 : 0, xLabH = 22;
  const H = padT + chartH + volGap + volH + xLabH;
  const padB = H - padT - chartH;
  wrap.style.height = H + "px";
  // Intraday bars exist only during sessions; on a time axis every night and
  // weekend is a blank gap and the candles clump into islands. Like
  // TradingView, intraday ranges use an ORDINAL axis — one slot per bar of the
  // close series — and hand hover/measure the inverse (xInv). Daily ranges keep
  // the time axis, where a weekend is a sliver.
  const ordinal = !!src.intraday;
  const lastI = Math.max(1, stock.length - 1);
  const xScale = ordinal
    ? (t) => padL + (nearestPointIdx(stock, t) / lastI) * plotW
    : (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
  const xInv = ordinal
    ? (px) => stock[clamp(Math.round((px - padL) / plotW * lastI), 0, lastI)][0]
    : null;
  if (ordinal) {
    if (spy) spy = alignOnto(stock, spy);
    if (sec) sec = alignOnto(stock, sec);
  }

  // y range from stock + visible benchmarks
  let lo = Infinity, hi = -Infinity;
  for (const p of stock) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  if (spy) for (const p of spy) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  if (sec) for (const p of sec) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  for (const s of smas) for (const p of s.pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  if (usesRange) for (const b of drawBars) { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; }
  const rng = (hi - lo) || 1;
  const padPct = 0.05;
  // With σ/μ the axis spans the window's history plus the fan's 90% band
  // (fcYRange). It is linear like every other price chart here (the owner's
  // call, 2026-10-20: the log axis it had read as "9 to 900" and looked off).
  // The top FC_LANE px are kept free for the E/D flags, and a change of domain
  // (range tab, horizon, the density landing) eases in (fcTweenDomain).
  if (FC && lo > 0) {
    [lo, hi] = fcYRange(lo, hi);
    const pad = (hi - lo) * padPct;
    lo = Math.max(0, lo - pad); hi += pad;
    hi += (hi - lo) * FC_LANE / (chartH - FC_LANE);
    [lo, hi] = fcTweenDomain(lo, hi);
  } else {
    lo -= rng * padPct; hi += rng * padPct;
  }
  const yScale = (v) => padT + (1 - (v - lo) / (hi - lo)) * chartH;

  // Main path
  const buildPath = (pts) => {
    let s = "";
    for (let i = 0; i < pts.length; i++) {
      const x = xScale(pts[i][0]).toFixed(1);
      const y = yScale(pts[i][1]).toFixed(1);
      s += (i === 0 ? "M" : "L") + x + "," + y + " ";
    }
    return s;
  };
  const stockPath = buildPath(stock);
  const stockUp = stock[stock.length - 1][1] >= stock[0][1];
  const col = chartColors();
  const stroke = stockUp ? col.up : col.down;
  const fillRgb = stockUp ? col.upRgb : col.downRgb;
  const baseY = yScale(lo);
  const area = stockPath + ` L ${xScale(t1).toFixed(1)},${baseY.toFixed(1)} L ${xScale(t0).toFixed(1)},${baseY.toFixed(1)} Z`;
  const priceSvg = type === "area"
    ? `<path d="${area}" fill="url(#g-area)"/><path d="${stockPath}" fill="none" stroke="${stroke}" stroke-width="1.8"/>`
    : priceLayerSvg(type, drawBars, stock, xScale, yScale, plotW, col);
  const volTop = padT + chartH + volGap;

  // Y-axis ticks: 4 even steps; with σ/μ, round values (1/2/5 × 10^k in the
  // display currency, the one the labels are in), like a normal price axis.
  const ticks = [];
  if (FC) {
    const r = fxConvert(1, DETAIL.data.currency) || 1, dlo = lo * r, dhi = hi * r;
    const raw = (dhi - dlo) / 5, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
    const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag;
    for (let t = Math.ceil(dlo / step) * step; t <= dhi + step * 1e-9; t += step) {
      const v = t / r, yy = yScale(v);
      if (yy >= padT + FC_LANE - 4) ticks.push({ v, y: yy });
    }
  } else {
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * (i / 4); ticks.push({ v, y: yScale(v) }); }
  }
  // X-axis ticks (4-6 evenly spaced)
  const xTicks = [];
  const N_XT = 5;
  for (let i = 0; i <= N_XT; i++) {
    const t = ordinal ? stock[Math.round(lastI * i / N_XT)][0] : t0 + (t1 - t0) * (i / N_XT);
    xTicks.push({ t, x: xScale(t) });
  }
  const fmtTickDate = (ts) => {
    const dt = new Date(ts);
    // On a 30m/1h series a 1M window spans a few weeks, so day-level ticks are
    // still the right granularity; the intraday detail lives in the crosshair.
    if (range === "1M" || range === "3M") return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    if (range === "6M" || range === "YTD" || range === "1Y") return dt.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
    return dt.toLocaleDateString(undefined, { year: "numeric" });
  };
  // Plotted in the listing's currency; labelled in the display currency like every other price here.
  const fmtTickVal = (v) => {
    v = fxConvert(v, DETAIL.data.currency);
    if (v >= 1000) return v.toFixed(0);
    if (v >= 100) return v.toFixed(1);
    return v.toFixed(2);
  };

  // σ/μ: today's price as a gauge, a dashed level across the whole plot with
  // its tag on the left axis among the ticks (the tick it would cover hides).
  // The future zone's hover level gets the same tag (fcDraw moves it).
  let gaugeSvg = "";
  if (FC) {
    const fd = DETAIL.fc[DETAIL.fcH];
    const lvl = fd && fd.ok ? fd.s0 : stock[stock.length - 1][1];
    const gy = yScale(lvl);
    for (const t of ticks) if (Math.abs(t.y - gy) < 13) t.hide = true;
    gaugeSvg = `<line x1="${padL}" x2="${fcPlotR}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}" class="m-gauge-line"/>
      ${yTagSvg("m-ytag", gy, fmtTickVal(lvl), padL)}
      <g id="m-ytag-hov" style="display:none"><line class="m-gauge-hov" x1="${padL}" x2="${fcPlotR}" y1="0" y2="0"/>${yTagSvg("", 0, "", padL, true)}</g>`;
  }

  // Volume pane — its own band under the price pane, a hairline above it.
  const volSvg = volOn
    ? `<line x1="${padL}" x2="${W - padR}" y1="${(volTop - volGap / 2).toFixed(1)}" y2="${(volTop - volGap / 2).toFixed(1)}" stroke="var(--border)" stroke-width="0.6"/>
       <text x="${padL - 6}" y="${volTop + 9}" font-size="9.5" fill="var(--muted)" text-anchor="end">Vol</text>
       ${volumePaneSvg(volBars, xScale, volTop, volH, plotW, col)}`
    : "";

  const spyPath = spy ? buildPath(spy) : null;
  const secPath = sec ? buildPath(sec) : null;
  const smaSvg = smas.map(s =>
    `<path d="${buildPath(s.pts)}" fill="none" stroke="${SMA_COLORS[s.n]}" stroke-width="1.3" opacity="0.9"/>`
  ).join("");

  wrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" id="m-svg">
      <defs>
        <linearGradient id="g-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(${fillRgb},0.28)"/>
          <stop offset="100%" stop-color="rgba(${fillRgb},0.02)"/>
        </linearGradient>
      </defs>
      ${ticks.map(t => `<line x1="${padL}" y1="${t.y.toFixed(1)}" x2="${FC ? fcPlotR : W-padR}" y2="${t.y.toFixed(1)}" stroke="var(--border)" stroke-width="0.5" stroke-dasharray="2 3"/>`).join("")}
      ${ticks.filter(t => !t.hide).map(t => `<text x="${padL-6}" y="${t.y+3}" font-size="10" fill="var(--muted)" text-anchor="end">${FC ? String(+fxConvert(t.v, DETAIL.data.currency).toFixed(2)) : fmtTickVal(t.v)}</text>`).join("")}
      ${xTicks.filter((t, i) => !FC || i < xTicks.length - 1).map((t, i) => `<text x="${t.x}" y="${H - 7}" font-size="10" fill="var(--muted)" text-anchor="${tickAnchor(i, xTicks.length)}">${fmtTickDate(t.t)}</text>`).join("")}
      ${volSvg}
      ${gaugeSvg}
      ${standInJoinSvg(stock, xScale, padT, chartH)}
      ${priceSvg}
      ${spyPath ? `<path d="${spyPath}" fill="none" stroke="#8b5cf6" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.85"/>` : ""}
      ${secPath ? `<path d="${secPath}" fill="none" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.85"/>` : ""}
      ${smaSvg}
      <rect class="sel-rect" id="m-sel" x="0" y="${padT}" width="0" height="${chartH}" style="display:none"/>
      <line class="crosshair-line" id="m-cross-v" x1="0" y1="${padT}" x2="0" y2="${padT + chartH + volGap + volH}"/>
      <line class="crosshair-line" id="m-cross-h" x1="${padL}" y1="0" x2="${W-padR}" y2="0"/>
      <circle class="crosshair-dot" id="m-dot" r="4" cx="0" cy="0"/>
      ${spyPath ? `<circle class="crosshair-dot sp" id="m-dot-sp" r="3.5" cx="0" cy="0"/>` : ""}
      ${secPath ? `<circle class="crosshair-dot sec" id="m-dot-sec" r="3.5" cx="0" cy="0"/>` : ""}
      <rect id="m-overlay" x="${padL}" y="${padT}" width="${W-padL-padR}" height="${chartH}" fill="transparent" style="cursor:crosshair"/>
    </svg>
    <div class="m-tooltip" id="m-tt"></div>
    <div class="chart-measure" id="m-measure"></div>
  `;

  // Save geometry + data for interaction
  DETAIL.geom = { W, H, padL, padR, padT, padB, chartH, xScale, xInv, yScale, stock, spy, sec,
                  t0, t1, fillRgb, interval: src.interval, bars: drawBars, volBars, type,
                  fmtTickVal, fc: FC ? { xT: W - padR, xH: padL + (fcPlotR - padL) * FC_ZONE.pdf, xR: fcPlotR, lo, hi, ox: 40 } : null };
  if (FC) mountForecast(wrap, DETAIL.geom);
  renderEventMarkers();

  renderChartInfoDefault();
  attachChartInteraction();
}
