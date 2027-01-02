"use strict";

/* ===========================================================================
 * Build / fetch (NDJSON streaming with progress)
 * --------------------------------------------------------------------------- */
function showProgress(pct) {
  $("#progress-wrap").classList.add("show");
  $("#progress-bar").style.width = clamp(pct, 0, 100) + "%";
}
function hideProgress() {
  setTimeout(() => {
    $("#progress-wrap").classList.remove("show");
    $("#progress-bar").style.width = "0%";
  }, 400);
}

/* ===========================================================================
 * Portfolio state — per-portfolio views, tabs, and analytics
 * --------------------------------------------------------------------------- */
const AD_HOC_KEY = "__current__";
/* The real book (My Investments) as a pinned, read-only portfolio: its
   constituents and value weights come from the book, and trades are entered
   only on the My Investments page. The server refuses the name for every
   portfolio write except the cached rows (docs/architecture/frontend.md). */
const BOOK_KEY = "__book__";
/* Multiple portfolios (books.py). The name shows only in the pill, its menu,
   Settings' list and the delete confirmation; everything else stays "My Investments". */
const BOOKS = { enabled: false, active: null, books: [], unreadable: false, edit: null };
const booksMany = () => BOOKS.enabled && BOOKS.books.length > 1;
const yourBook = (cap) => booksMany() ? (cap ? "This portfolio" : "this portfolio") : (cap ? "Your book" : "your book");
const theBooks = () => booksMany() ? "this portfolio's" : "the book's";
/* An answer for a portfolio that isn't the one this page shows. */
const booksOther = (d) => BOOKS.active && d?.book_id && d.book_id !== BOOKS.active;
const BOOK = { symbols: [], weights: null };
const viewIsBook = (name) => name === BOOK_KEY;
const bookEntries = () => BOOK.symbols.join(", ");
function readBench() {
  try { return localStorage.getItem("pf_bench") || "SPY"; } catch { return "SPY"; }
}
let STATE = {
  activeView: null,        // current view name (or AD_HOC_KEY for ad-hoc input, or null = none yet)
  mode: "cap",             // "equal" | "cap" | "custom" | "preset:<name>"
  customWeights: null,     // {symbol: fraction}, set after user applies the popup
  period: "1Y",
  // Portfolio-chart overlays. `bench` is the benchmark Risk & Return compares
  // against and the chart's main comparison line (a key of a.benchmarks).
  bench: readBench(),
  showBench: true,
  showNdx: false,
  showSec: false,
  showDd: true,
  showVol: true,          // the portfolio chart's volume strip (traded value of the holdings)
  pfSma: CHART_SMA,     // same object as DETAIL.sma — see CHART_SMA
  analytics: null,
  analyticsLoading: false,
  // {tabName: {"<mode>|<period>|<ccy>": result}} — persisted per tab so
  // switching back to a previously-visited tab paints from memory.
  analyticsByTab: {},
  // Named weight presets for the active portfolio. Loaded from the server
  // each time the active tab changes; saved/edited via the weights popup.
  weightPresets: [],       // [{name, weights, saved_at}]
  // Pass D — column views. activeViewName is global (one selection
  // across all portfolios). customViews and builtinOverrides both mirror
  // the server's state/column_views.json — built-in views are
  // editable in place, their per-view deltas (columns + color modes) living
  // in builtinOverrides and persisting immediately (no transient state).
  activeViewName: "Default",
  customViews: {},
  builtinOverrides: {},   // per-view overrides for built-in views (mirrors server)
  fitColumns: readFitColumnsPreference(),
  // Legacy global color-mode map — now only a fallback default under any
  // per-view color setting (see getHeatMode); new toggles write to the view.
};

/* ===========================================================================
 * Weight-mode helpers (Equal / Cap / named presets / ad-hoc custom)
 * --------------------------------------------------------------------------- */
function presetByName(name) {
  if (!name || !STATE.weightPresets) return null;
  return STATE.weightPresets.find(p => p && p.name === name) || null;
}
function activePresetName() {
  if (typeof STATE.mode !== "string") return null;
  return STATE.mode.startsWith("preset:") ? STATE.mode.slice(7) : null;
}
function modeId(name) { return "preset:" + name; }
function weightsForMode(mode) {
  // Returns a {symbol: fraction} dict appropriate for `mode`, normalised over
  // the currently-loaded DATA symbols. Falls back to cap-weight on unknown modes.
  const rows = DATA.filter(r => r && r.symbol);
  if (mode === "equal") return equalWeightsOf(rows);
  if (mode === "cap")   return capWeightsOf(rows);
  if (mode === "custom") return STATE.customWeights || capWeightsOf(rows);
  if (mode === "book") {
    // Today's market values from the book, renormalised over the loaded rows.
    // Before the book has answered: those of its last saved analytics.
    const held = BOOK.weights || currentAnalyticsMap()[analyticsCacheKey("book", STATE.period)]?.weights_applied;
    const out = {}; let total = 0;
    for (const r of rows) { const w = Math.max(0, Number(held?.[r.symbol] || 0)); out[r.symbol] = w; total += w; }
    if (total <= 0) return capWeightsOf(rows);
    for (const k of Object.keys(out)) out[k] /= total;
    return out;
  }
  if (typeof mode === "string" && mode.startsWith("preset:")) {
    const p = presetByName(mode.slice(7));
    if (!p) return capWeightsOf(rows);
    // Project preset weights onto current symbols and renormalise. Missing
    // symbols silently default to 0.
    const out = {}; let total = 0;
    for (const r of rows) { const w = Math.max(0, Number(p.weights[r.symbol] || 0)); out[r.symbol] = w; total += w; }
    if (total <= 0) return capWeightsOf(rows);
    for (const k of Object.keys(out)) out[k] /= total;
    return out;
  }
  return capWeightsOf(rows);
}
async function loadPresetsForView(name, opts) {
  // `opts.restoreMode` (set only on a tab switch) makes this tab's weight mode
  // deterministic from its OWN saved state instead of whatever leaked in from
  // the previously-active tab. The build() caller omits it so a rebuild keeps
  // the mode the user currently has selected.
  opts = opts || {};
  if (viewIsBook(name)) {  // the book's weights are its values; no presets
    STATE.weightPresets = [];
    if (opts.restoreMode) STATE.mode = "book";
    return;
  }
  // Anonymous / unsaved tabs don't have presets — keep the list empty.
  if (!name || name === AD_HOC_KEY) {
    STATE.weightPresets = [];
    if (opts.restoreMode) STATE.mode = "cap";  // ad-hoc has no presets → safe default
    return;
  }
  try {
    const r = await fetch(`/api/weight-presets?view=${encodeURIComponent(name)}`);
    const d = await r.json();
    STATE.weightPresets = Array.isArray(d.presets) ? d.presets : [];
    // Honor the server-side active selection so the user's last choice is
    // restored across sessions. Set the mode from THIS view's own active preset
    // if it still exists, else the safe "cap" default — never inherit a leaked
    // equal/preset mode from another tab (which used to fall through to
    // cap-weight with no active pill highlighted).
    if (opts.restoreMode) {
      STATE.mode = (d.active && presetByName(d.active)) ? modeId(d.active) : "cap";
    }
  } catch (_) {
    STATE.weightPresets = [];
    if (opts.restoreMode) STATE.mode = "cap";
  }
}
async function persistActivePreset() {
  // Tell the server which preset (or none) is currently active for the
  // active view so it can be restored next launch.
  const view = STATE.activeView;
  if (!view || view === AD_HOC_KEY || viewIsBook(view)) return;
  const name = activePresetName();
  try {
    await fetch("/api/weight-presets/active", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({view, name}),
    });
  } catch (_) {}
}
async function savePresetServer(name, weights, opts) {
  opts = opts || {};
  const view = STATE.activeView;
  if (!view || view === AD_HOC_KEY) throw new Error("Save the portfolio first.");
  if (viewIsBook(view)) throw new Error("My Investments is weighted by what you hold.");
  const body = {view, name, weights, set_active: opts.setActive !== false};
  if (opts.renameFrom) body.rename_from = opts.renameFrom;
  const r = await fetch("/api/weight-presets", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "save failed");
  STATE.weightPresets = Array.isArray(d.presets) ? d.presets : STATE.weightPresets;
  return d;
}
async function deletePresetServer(name) {
  const view = STATE.activeView;
  if (!view || view === AD_HOC_KEY) return;
  const url = `/api/weight-presets?view=${encodeURIComponent(view)}&name=${encodeURIComponent(name)}`;
  const r = await fetch(url, {method: "DELETE"});
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "delete failed");
  STATE.weightPresets = Array.isArray(d.presets) ? d.presets : [];
}

function analyticsMapForTab(name) {
  const key = name || AD_HOC_KEY;
  let m = STATE.analyticsByTab[key];
  if (!m) { m = {}; STATE.analyticsByTab[key] = m; }
  return m;
}
function currentAnalyticsMap() { return analyticsMapForTab(STATE.activeView); }
function invalidateAnalyticsForTab(name) {
  delete STATE.analyticsByTab[name || AD_HOC_KEY];
  // Cascade to the disk cache so the analyst panel doesn't paint stale
  // numbers after a quotes refresh. Fire-and-forget — a network blip here
  // only means we keep showing the old cached payload, which is fine.
  if (name && name !== AD_HOC_KEY) {
    return fetch(`/api/analytics-cache?view=${encodeURIComponent(name)}`, {method: "DELETE"}).catch(() => {});
  }
}

// Pull persisted analytics off disk and seed the in-memory map for this tab.
// Called once on tab activation (same place we load the weight presets), so
// reopening a saved portfolio paints the Rating Distribution from cache —
// no spinner, no yfinance round-trip.
async function loadAnalyticsCacheForView(name) {
  if (!name || name === AD_HOC_KEY) return;
  try {
    const r = await fetch(`/api/analytics-cache?view=${encodeURIComponent(name)}`);
    const d = await r.json();
    const cache = d && d.cache;
    if (!cache || typeof cache !== "object") return;
    const tabMap = analyticsMapForTab(name);
    for (const k of Object.keys(cache)) {
      const rec = cache[k];
      if (rec && rec.payload && !tabMap[k]) tabMap[k] = rec.payload;
    }
  } catch (_) { /* ignore — fall back to in-memory + fresh fetch */ }
}

// Slim a full analytics payload to the fields worth persisting. `series` and
// `benchmarks` (the chart lines) are the largest fields, but keeping them is
// what lets a reopened portfolio paint its chart before any re-fetch.
function _slimAnalyticsForCache(a) {
  if (!a || typeof a !== "object" || a.error) return null;
  const out = {};
  const keep = ["period", "display_ccy", "weights_applied", "active_symbols",
                "missing_symbols", "stats", "benchmarks",
                "weighted", "contribution", "analyst", "exposure",
                "concentration", "warnings", "series", "trading"];
  for (const k of keep) if (k in a) out[k] = a[k];
  return out;
}

function persistAnalyticsToCache(viewName, key, payload) {
  if (!viewName || viewName === AD_HOC_KEY || !key) return;
  const slim = _slimAnalyticsForCache(payload);
  if (!slim) return;
  fetch("/api/analytics-cache", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({view: viewName, key, payload: slim}),
  }).catch(() => {});
}
let WATCHLISTS = {};        // name -> entries-string (saved watchlists)
let VIEWS = {};             // name -> {entries, saved_at, row_count, stale}
let LAST_VIEW = null;

function viewIsAdhoc(name) { return !name || name === AD_HOC_KEY; }
function entriesArr(raw) { return String(raw || "").split(/[\n,]+/).map(s => s.trim()).filter(Boolean); }

/* The open portfolio's constituents, as the entries string the server
   stores. Shown as chips (renderConstituents); never edited as text. */
let ENTRIES = "";
const ENTRY_NAMES = {};     // ticker -> company name, from search cards added this session
const ENTRY_EXCH = {};      // ticker -> Yahoo exchange code, from the symbol pack (badge suffix)
function setEntries(s) { ENTRIES = String(s || "").trim(); renderEditorMeta(); }

/* Only the newest build() may write DATA. build() has five call sites, and
   a tab switch can start one while another streams, so two
   builds can overlap — and a refresh job's row frames can land mid-build too.
   All of them wrote the same DATA array and the build appended with push(), so
   an overlap left symbols in DATA twice; persistView then saved the repeats,
   and /api/portfolio-analytics-multi 500'd for that portfolio on every load
   after ("Data Center Builders": 20 rows, 16 names). BUILD_STREAMING tells the
   refresh-job handler to keep its rows out while a build repopulates DATA. */
let BUILD_GEN = 0;
let BUILD_STREAMING = false;
let BUILD_VIEW = null;

/* Replace-by-symbol, else append — the one way a row enters DATA outside a
   full reload. Shared by the build stream and the refresh job's live patch. */
/* The model's columns (requestModelPrices) are merged into DATA after the
 * rows land, so a row swapped in by a refresh carries the previous numbers
 * over until the next batch re-prices it: no flash of "—" in the grid. */
function upsertDataRow(row) {
  const i = row && row.symbol ? DATA.findIndex(r => r.symbol === row.symbol) : -1;
  if (i >= 0) {
    const prev = DATA[i];
    if (row.error && !prev.error) return;   // a failed fetch never erases a row
    if (prev && row.model_price == null && prev.model_price != null) {
      row.model_price = prev.model_price; row.model_mu = prev.model_mu;
      if (!row.beta_meta) { row.beta_meta = prev.beta_meta; row.beta = prev.beta; }
    }
    DATA[i] = row;
  } else DATA.push(row);
}

/* Prices from one download, ahead of the rows themselves: onto the rows on
   screen, or as a row with only its price until the whole one lands. */
function patchPrices(rows) {
  for (const p of rows || []) {
    const i = DATA.findIndex(r => r.symbol === p.symbol);
    if (i >= 0 && !DATA[i].error) DATA[i] = { ...DATA[i], ...p };
    else upsertDataRow({ ...p, partial: true });
  }
}

/* One callback per line of a streamed answer (NDJSON). */
async function eachLine(resp, onMsg) {
  const reader = resp.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line && onMsg(JSON.parse(line)) === false) { reader.cancel().catch(() => {}); return; }
    }
  }
}

async function build(opts) {
  opts = opts || {};
  const raw = ENTRIES;
  if (!raw) { toast("Add companies with the search box first."); return; }
  const entries = entriesArr(raw);
  const gen = ++BUILD_GEN;
  BUILD_STREAMING = true;
  BUILD_VIEW = STATE.activeView || AD_HOC_KEY;
  const targetName = BUILD_VIEW;
  $("#refresh").disabled = true;
  $("#status").innerHTML = lcHtml("resolving symbols", {bar: true, meta: `0·${entries.length}`});
  showProgress(2);
  // The rows on screen stay until their new ones land: an empty table while
  // Yahoo is slow reads as lost data. Another tab's rows never do.
  if (opts.clear) { DATA = []; render(); }

  let total = entries.length;
  let done = 0;
  // The stream can deliver ~150 rows and a full render() per row is wasteful
  // (each is a complete table rebuild). Coalesce to at most one render per
  // animation frame while streaming; flushRender() forces the final sorted
  // render on "done" (or once when the stream ends without one — sawDone
  // guards against a redundant second full render on the happy path).
  let _renderRAF = 0, sawDone = false;
  const scheduleRender = () => {
    if (_renderRAF) return;
    _renderRAF = requestAnimationFrame(() => { _renderRAF = 0; render(); });
  };
  const flushRender = () => {
    if (_renderRAF) { cancelAnimationFrame(_renderRAF); _renderRAF = 0; }
    render();
  };
  try {
    const r = await fetch("/api/quotes-stream", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({entries}),
    });
    if (!r.ok || !r.body) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || ("HTTP " + r.status));
    }
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done: rDone, value } = await reader.read();
      // Superseded by a newer build(): stop reading, and leave DATA, the save
      // and the analytics request to it (see BUILD_GEN).
      if (gen !== BUILD_GEN) { reader.cancel().catch(() => {}); return; }
      if (rDone) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type === "start") {
          total = msg.total || total;
          showProgress(3);
          const now = new Set(msg.symbols || []);
          DATA = DATA.filter(r => now.has(r.symbol));
          scheduleRender();
        } else if (msg.type === "prices") {
          patchPrices(msg.rows);
          scheduleRender();
        } else if (msg.type === "row") {
          done = msg.done || (done + 1);
          upsertDataRow(msg.row);
          scheduleRender();
          showProgress((done / Math.max(1, total)) * 100);
          $("#status").innerHTML = lcHtml("streaming quotes", {bar: true, meta: `${done}·${total}`});
        } else if (msg.type === "done") {
          sawDone = true;
          flushRender();
          showProgress(100);
        }
      }
    }
    if (!sawDone) flushRender();  // final sorted render if the stream ended without a "done" line
    toastNotAnswered();
    // Persist this build as a view under the tab it was built for (or ad-hoc).
    await persistView(targetName, raw, DATA);
    if (gen !== BUILD_GEN) return;
    $("#status").innerHTML = statusHtml(targetName, new Date());
    STATE.customWeights = null;  // new build — drop stale custom weights
    if (STATE.mode === "custom") STATE.mode = "cap";
    // Refresh per-portfolio presets — a brand-new build may have just
    // promoted the ad-hoc tab into a real named view.
    await loadPresetsForView(targetName);
    invalidateAnalyticsForTab(targetName);  // rebuild invalidates this tab only
    renderModeBar();
    requestAnalytics();
    // Background sentiment warm-up — fills NS dots ~10-15s after build.
    setTimeout(() => warmNewsSentiment(), 2000);
  } catch (e) {
    toast("Error: " + e.message);
    $("#status").textContent = "Error.";
  } finally {
    // A superseded build must not end the newer one's progress/disabled state.
    if (gen === BUILD_GEN) {
      BUILD_STREAMING = false;
      hideProgress();
      $("#refresh").disabled = false;
    }
  }
}

async function persistView(name, entries, rows) {
  const targetName = name || AD_HOC_KEY;
  try {
    const r = await fetch(`/api/views/${encodeURIComponent(targetName)}`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({entries, rows, set_last: true}),
    });
    if (r.ok) {
      const d = await r.json();
      VIEWS[targetName] = {
        entries: d.view.entries,
        saved_at: d.view.saved_at,
        row_count: (d.view.rows || []).length,
        stale: false,
        whatif: d.view.whatif || VIEWS[targetName]?.whatif,  // the server keeps the block; so does the page
      };
      LAST_VIEW = targetName;
      STATE.activeView ||= targetName;
      renderTabs();
      renderEditorMeta();
    }
  } catch (e) { /* best-effort */ }
}

async function loadAllAtStartup() {
  $("#status").innerHTML = lcHtml("indexing portfolios", {bar: true});
  await Promise.all([loadWatchlists(), loadViews(), loadColumnViews(), loadBookSymbols(), booksLoad()]);
  $("#status").textContent = "Idle";
  wireColumnViewBar();
  renderTabs();
  // Restore the last open view if any.
  if (LAST_VIEW && wiHidden(LAST_VIEW)) LAST_VIEW = BOOK.symbols.length ? BOOK_KEY : null;  // its book isn't showing
  if (LAST_VIEW && (viewIsBook(LAST_VIEW) ? BOOK.symbols.length : (VIEWS[LAST_VIEW] || WATCHLISTS[LAST_VIEW]))) {
    await activateTab(LAST_VIEW, {silent: true});
    // The warm-ups below ask Yahoo too: after the open portfolio has its
    // prices and figures, not beside them.
    await STATE.opening;
  } else {
    // No prior view — show the editor in ad-hoc mode but keep the panel closed.
    STATE.activeView = null;
    renderEditorMeta();
  }
  // Background warm-up — sequenced so we don't saturate yfinance with parallel
  // requests. Portfolio warm-up first (one bulk download per tab is heavier
  // and benefits more from being warm), then FX hover charts.
  setTimeout(() => {
    warmRecentTabs().then(() => {
      setTimeout(() => preloadFxIndexes(), 1500);
    });
  }, 1200);
}

async function warmNewsSentiment() {
  const symbols = DATA.map(r => r.symbol).filter(Boolean);
  if (!symbols.length) return;
  try {
    const resp = await fetch(`/api/news-sentiment?symbols=${encodeURIComponent(symbols.join(","))}`);
    if (!resp.ok) return;
    const data = await resp.json();
    patchRowSentiment(data.sentiment || {});
  } catch {}
}

async function preloadFxIndexes() {
  // Bias toward the most common reserve / display currencies so the first
  // hover lands on a warm cache. The remaining ones are still loaded
  // lazily on demand by fxFetchIndex().
  const priority = ["USD","EUR","GBP","JPY","CHF","CAD","AUD"].filter(c => FX_SUPPORTED.indexOf(c) >= 0);
  const rest = (FX_SUPPORTED || []).filter(c => priority.indexOf(c) < 0);
  for (const batch of [priority, rest]) {
    if (!batch.length) continue;
    try {
      const r = await fetch(`/api/fx-indexes-bulk?ccys=${encodeURIComponent(batch.join(","))}`);
      if (!r.ok) continue;
      const d = await r.json();
      const indexes = d.indexes || {};
      for (const c of Object.keys(indexes)) {
        if (Array.isArray(indexes[c]) && indexes[c].length) FX_INDEX_CACHE[c] = indexes[c];
      }
    } catch (e) { /* best-effort */ }
    // Brief gap before the second batch.
    await new Promise(r => setTimeout(r, 800));
  }
}

async function warmRecentTabs(maxN) {
  const limit = (typeof maxN === "number" && maxN > 0) ? maxN : 3;
  // Skip the currently active view (it's been rendered) and pick the most-recent others.
  const others = Object.entries(VIEWS)
    .filter(([n, v]) => n !== STATE.activeView && v && v.row_count > 0 && n !== AD_HOC_KEY)
    .sort((a, b) => String(b[1].saved_at || "").localeCompare(String(a[1].saved_at || "")))
    .slice(0, limit);
  // Sequential — back-to-back analytics POSTs would compete for the same
  // yfinance session and Yahoo would start returning empty close-price frames.
  for (const [name, _meta] of others) {
    try {
      const r = await fetch(`/api/views/${encodeURIComponent(name)}`);
      if (!r.ok) continue;
      const d = await r.json();
      const rows = (d.view && Array.isArray(d.view.rows)) ? d.view.rows : [];
      if (!rows.length) continue;
      const eq = equalWeightsOf(rows);
      const cap = capWeightsOf(rows);
      const wsets = {equal: eq, cap: cap};
      // The cache keys carry the period, currency and trading assumption: a
      // change while this request is out (Constraints in the first seconds
      // after launch) would file old-assumption numbers under the new key.
      const asked = analyticsCacheKey("", STATE.period);
      const res = await fetch("/api/portfolio-analytics-multi", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({rows, weight_sets: wsets, period: STATE.period, display_ccy: FX_QUOTE, as_traded: viewIsBook(name), ...tradingPrefs()}),
      });
      if (!res.ok || analyticsCacheKey("", STATE.period) !== asked) continue;
      const dr = await res.json();
      const results = dr.results || {};
      const tabMap = analyticsMapForTab(name);
      for (const k of Object.keys(results)) {
        tabMap[analyticsCacheKey(k, STATE.period)] = results[k];
      }
      if (results.cap && !tabMap[analyticsCacheKey("custom", STATE.period)]) {
        tabMap[analyticsCacheKey("custom", STATE.period)] = results.cap;
      }
      // Brief pause so we don't saturate Yahoo's rate limiter.
      await new Promise(r => setTimeout(r, 500));
    } catch (e) { /* skip this tab silently */ }
  }
}

async function loadBookSymbols() {
  try { BOOK.symbols = (await (await fetch("/api/investments/symbols")).json()).symbols || []; }
  catch (e) { BOOK.symbols = []; }
}
/* The book's weights as of its last saved page, at once; today's follow
   (bookLoadWeights). Yesterday's weights belong beside yesterday's prices. */
async function bookSavedWeights() {
  if (!INV.book) {
    if (!INV.loading) invLoad();
    // No saved page (a book that can't be totalled is never saved): the rows
    // don't wait for a new one.
    await Promise.race([INV.first, new Promise(r => setTimeout(r, 700))]);
  }
  // No answer isn't an empty book: its symbols stay as they were.
  if (INV.book && !INV.book.error) bookTabSync({quiet: true});
}
async function bookLoadWeights() {
  // Share My Investments' own load (one request at launch, not two racing:
  // the second used to discard the first's answer). A saved page is not
  // enough for the analytics: they wait for today's prices.
  if (!INV.book || INV.book.empty == null || INV.book.stale) {
    try { await (INV.loading || invLoad()); } catch (e) { return; }
  }
  if (INV.book && !INV.book.error) bookTabSync({quiet: true});
}
/* Keep the book pill in step with My Investments after any change there. */
function bookTabSync(opts) {
  wiRevCheck();   // a what-if's comparison, weights and trades follow the book's rev
  // A book that can't be totalled, or one waiting for a holding's split
  // history, keeps its pill as it was.
  if (INV.book?.broken || INV.book?.waiting || INV.book?.splits_pending?.length) return;
  const pos = INV.book?.positions || [];
  const before = bookEntries();
  BOOK.symbols = pos.map(p => p.symbol).sort();
  const total = pos.reduce((a, p) => a + (p.value > 0 ? p.value : 0), 0);
  BOOK.weights = total > 0 ? Object.fromEntries(pos.map(p => [p.symbol, Math.max(0, p.value) / total])) : null;
  if (opts?.quiet) return;
  if (viewIsBook(STATE.activeView)) {
    if (!BOOK.symbols.length) { STATE.activeView = null; DATA = []; render(); renderEditorMeta(); }
    else {
      setEntries(bookEntries());
      if (STATE.mode === "book") { invalidateAnalyticsForTab(BOOK_KEY); }
    }
  }
  if (before !== bookEntries() || opts?.render) renderTabs();
}

async function loadViews() {
  try {
    const r = await fetch("/api/views");
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = await r.json();
    VIEWS = d.views || {};
    LAST_VIEW = d.last_view || null;
  } catch (e) {
    VIEWS = {}; LAST_VIEW = null;
  }
}

let _activateGen = 0;  // only the newest activation may paint: a slower older one lands late
async function activateTab(name, opts) {
  opts = opts || {};
  const gen = ++_activateGen, stale = () => gen !== _activateGen;
  // A build still streaming belongs to the tab it started on: left running, its
  // rows would land in this tab's DATA and be saved under this tab's name.
  if (BUILD_STREAMING && BUILD_VIEW !== name) {
    BUILD_GEN++; BUILD_STREAMING = false;
    hideProgress(); $("#refresh").disabled = false;
  }
  STATE.activeView = name;
  STATE.opening = null;
  STATE.customWeights = null;
  WI.changesOpen = false;
  // Keep STATE.analyticsByTab[*] across switches — re-visiting paints from memory.
  // Neutralize any weight mode leaked from the previous tab up front; the
  // restoreMode load below then sets THIS tab's deterministic mode (its own
  // saved active preset, or "cap"). Without this reset a leaked equal/preset
  // mode could survive into a tab that has no such preset.
  STATE.mode = "cap";
  // Everything here is read from this computer, so the saved table is on
  // screen at once; Yahoo is asked after it (openedTab).
  if (viewIsBook(name)) await bookSavedWeights();
  if (stale()) return;
  // Switching tabs swaps the per-portfolio preset list, and loadPresetsForView
  // (restoreMode) restores this tab's own active preset so the user's last
  // selection persists across sessions. The analytics saved on disk seed the
  // in-memory map, so the panel paints without waiting for new ones.
  await Promise.all([loadPresetsForView(name, {restoreMode: true}), loadAnalyticsCacheForView(name)]);
  if (stale()) return;
  renderModeBar();
  renderTabs();
  renderEditorMeta();
  // The watchlist's entries (or the stored view's, for the unsaved tab).
  const view = VIEWS[name];
  const wlEntries = viewIsBook(name) ? bookEntries() : WATCHLISTS[name];
  setEntries(wlEntries != null ? wlEntries : (view ? view.entries : ""));
  // Try to load cached rows for the view (not another portfolio's, kept in the book's mirror).
  if (view && view.row_count > 0 && !(BOOKS.books.length > 1 && viewIsBook(name) && refreshNeeded())) {
    try {
      const r = await fetch(`/api/views/${encodeURIComponent(name)}`);
      const d = await r.json();
      if (stale()) return;
      const rows = (d.view && Array.isArray(d.view.rows)) ? d.view.rows : [];
      if (rows.length) {
        DATA = rows;
        render();
        // DATA just landed — refresh the weights row so the Weight Center button appears
        // and the active preset paints with the correct active state.
        renderModeBar();
        $("#status").innerHTML = statusHtml(name, view.prices_at || view.saved_at, view.stale);
        // Changed constituents wait for Refresh (it is red); only rows saved
        // before a new column existed rebuild by themselves.
        renderEditorMeta();
        const needsColumnRefresh = DATA.some(r => r && !r.error && !r.partial && r.rating_dist === undefined);
        if (viewIsBook(name) && refreshNeeded()) {
          await build({keepPanelOpen: true});  // the book changed: follow it, no red Refresh
        } else if (needsColumnRefresh && !refreshNeeded()) {
          if (!opts.silent) toast(`Refreshing ${viewLabel(name)} — new data columns available…`);
          await build({keepPanelOpen: true});
        } else {
          // Saved rows do not carry forward every transient news field, but the
          // backend news cache now survives restarts. Rehydrate NS dots from the
          // cache as soon as a portfolio tab is reopened so the user does not
          // need to manually refresh or open the News panel first.
          warmNewsSentiment();
          STATE.opening = openedTab(name, stale);
        }
        await fetch("/api/last-view", {method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({name})});
        return;
      }
    } catch (e) { /* fall through */ }
  }
  if (viewIsBook(name) && ENTRIES) { await build({keepPanelOpen: true, clear: true}); return; }
  // No cached rows yet — clear the table, prompt user.
  DATA = []; render();
  $("#pf-analytics-body").innerHTML = `<div class="pf-empty">Press <b>Refresh</b> to load this portfolio.</div>`;
  $("#status").innerHTML = `<span class="status-name">${escapeHtml(viewLabel(name))}</span>`;
  await fetch("/api/last-view", {method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({name})});
}

/* A portfolio just painted from its saved rows: bring its prices up to date
   when they are older than the server's half-hour cache, then its analytics.
   The saved figures stay on screen until the new ones replace them. */
const PRICES_OLD_MS = 30 * 60000;
async function openedTab(name, stale) {
  const at = Date.parse(VIEWS[name]?.prices_at || VIEWS[name]?.saved_at || 0);
  const old = !(Date.now() - at < PRICES_OLD_MS);
  const isBook = viewIsBook(name);
  if (!old && !isBook) return requestAnalytics();
  STATE.analytics = currentAnalyticsMap()[analyticsCacheKey(STATE.mode, STATE.period)] || null;
  STATE.analyticsLoading = true;
  paintAnalytics();
  let healed = null;
  const prices = old ? updatePrices(name, stale) : null;
  if (isBook) await bookLoadWeights();
  if (prices) healed = await prices;
  if (stale() || BUILD_STREAMING) return;
  await requestAnalytics({ replace: !!healed });
}

/* Today's prices on the saved rows, then the rows that needed a whole fetch
   (/api/view-prices). True when Yahoo answered; otherwise the saved rows stay,
   and the status says they couldn't be updated. */
async function updatePrices(name, stale) {
  const st = $("#status"), view = VIEWS[name];
  st.innerHTML = statusHtml(name, view.prices_at || view.saved_at) + `<span class="status-stale">updating prices…</span>`;
  const over = () => stale() || BUILD_STREAMING;   // another tab, or a Refresh: its rows are newer
  let at = null;
  try {
    const r = await fetch("/api/view-prices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    await eachLine(r, msg => {
      if (over()) return false;
      (msg.rows || (msg.row ? [msg.row] : [])).forEach(upsertDataRow);
      if (msg.type === "done") at = msg.prices_at;
      else if (msg.rows?.length || msg.row) { render(); requestModelPrices(); }
    });
  } catch (e) { /* the saved rows stay */ }
  if (over()) return false;
  if (at && VIEWS[name]) VIEWS[name].prices_at = at;
  st.innerHTML = statusHtml(name, at || view.prices_at || view.saved_at, view.stale)
    + (at ? "" : `<span class="status-stale" title="Yahoo didn't answer. Press Refresh to try again.">prices not updated</span>`);
  return !!at;
}

function viewLabel(name) {
  if (!name || name === AD_HOC_KEY) return untitledName();
  if (viewIsBook(name)) return "My Investments";
  return name;
}

/* The unsaved tab is "Untitled N" (lowest free N); its first edit saves it
   under that name (commitEntries) — the server keeps no empty portfolios. */
function untitledName() {
  if (STATE.adhocName && !(STATE.adhocName in WATCHLISTS)) return STATE.adhocName;
  let n = 1;
  while (`Untitled ${n}` in WATCHLISTS) n++;
  return `Untitled ${n}`;
}

let TAB_RENAME = null;   // {pending} while a label is being edited: a redraw then would destroy it mid-edit
function renderTabs() {
  if (TAB_RENAME) { TAB_RENAME.pending = true; return; }
  const wrap = $("#pf-tabs"); wrap.innerHTML = "";
  // Tab order: the red book tab, its what-ifs, saved watchlists alphabetically,
  // then ad-hoc (if present), then "+ New". A what-if of another My Investments
  // portfolio is not shown at all (wiHidden).
  const wlNames = Object.keys(WATCHLISTS).filter(n => !wiHidden(n)).sort((a, b) => a.localeCompare(b));
  const wiNames = wlNames.filter(n => wiBlock(n));
  const hasAdhoc = !!VIEWS[AD_HOC_KEY] || STATE.activeView === AD_HOC_KEY;
  const tabNames = [...wiNames, ...wlNames.filter(n => !wiBlock(n))];
  if (hasAdhoc) tabNames.push(AD_HOC_KEY);

  if (BOOK.symbols.length) {
    const tab = document.createElement("div");
    tab.className = "pf-tab pf-tab-book" + (viewIsBook(STATE.activeView) ? " active" : "");
    tab.setAttribute("role", "tab");
    tab.setAttribute("data-name", BOOK_KEY);
    tab.setAttribute("data-tip", "Your real investments, kept in step with My Investments. Read-only here: add or change trades on the My Investments page.");
    tab.innerHTML = `<span class="pf-tab-label">My Investments</span>`;
    tab.addEventListener("click", () => activateTab(BOOK_KEY));
    wrap.appendChild(tab);
  }

  for (const name of tabNames) {
    const tab = document.createElement("div");
    const wi = !!wiBlock(name);
    tab.className = "pf-tab" + (STATE.activeView === name ? " active" : "") + (wi ? " pf-tab-wi" : "");
    tab.setAttribute("role", "tab");
    tab.setAttribute("data-name", name);

    const view = VIEWS[name];
    const staleDot = view && view.stale ? `<span class="pf-tab-stale" title="Constituents changed — refresh to update"></span>` : "";
    const closeBtn = `<span class="pf-tab-close" title="Delete"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></span>`;
    // The full name in a (slow) native title for a cut-off label; the rename
    // hint only on the open tab, not popping up on every tab you pass over.
    const tip = STATE.activeView === name ? ' data-tip="Double-click or right-click to rename"' : "";
    const ring = wi ? `<span class="wi-ring" aria-hidden="true" data-tip="A what-if: a copy of My Investments"></span>` : "";
    tab.innerHTML = `${staleDot}${ring}<span class="pf-tab-label" title="${escapeHtml(viewLabel(name))}"${tip}>${escapeHtml(viewLabel(name))}</span>${closeBtn}`;
    tab.addEventListener("click", (e) => {
      // Re-activating the open tab would redraw the row between the two clicks of a double-click.
      if (e.target.closest(".pf-tab-close") || TAB_RENAME || STATE.activeView === name) return;
      activateTab(name);
    });
    tab.addEventListener("contextmenu", (e) => { e.preventDefault(); tabMenuOpen(e, tab, name); });
    tab.querySelector(".pf-tab-close").addEventListener("click", async (e) => {
      e.stopPropagation();
      await deletePortfolio(name);
    });
    tab.querySelector(".pf-tab-label").addEventListener("dblclick", (e) => {
      e.stopPropagation();
      e.preventDefault();
      beginTabRename(tab, name);
    });
    wrap.appendChild(tab);
  }

  // "+ New" tab — always present.
  const add = document.createElement("button");
  add.className = "pf-tab-add";
  add.innerHTML = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New portfolio`;
  add.addEventListener("click", () => createNewTab());
  wrap.appendChild(add);
  // "New My Investments": a what-if copy of the book showing, made at once.
  if (BOOK.symbols.length) {
    const nb = document.createElement("button");
    nb.type = "button";
    nb.className = "pf-tab-add pf-tab-newbook";
    nb.disabled = _wiCreating;
    nb.innerHTML = `<span class="wi-ring" aria-hidden="true"></span>New My Investments`;
    nb.dataset.tip = "Copy My Investments as it is now into a what-if portfolio you can change freely";
    nb.addEventListener("click", wiCreate);
    wrap.appendChild(nb);
  }
}

function tabMenuOpen(e, tab, name) {
  const el = invMenuOpen(tab, "pf-tab-menu", (ev) => {
    if (!ev.target.closest("[data-act=rename]")) return;
    invMenuClose();
    beginTabRename(tab, name);
  });
  if (!el) return;
  el.innerHTML = `<div class="inv-menu-list"><button type="button" class="inv-menu-it" data-act="rename" role="menuitem">Rename</button></div>`;
  el.style.left = Math.min(e.clientX, window.innerWidth - el.offsetWidth - 8) + "px";
  el.style.top = Math.min(e.clientY, window.innerHeight - el.offsetHeight - 8) + "px";
  el.querySelector("button").focus();
}

/* The label itself becomes editable (no input box): Enter or a click away
   commits, Esc restores. renderTabs() holds off until it is done. */
function beginTabRename(tab, name) {
  const label = tab.querySelector(".pf-tab-label");
  if (!label || TAB_RENAME || viewIsBook(name)) return;
  const old = label.textContent;
  TAB_RENAME = {pending: false};
  tab.classList.add("renaming");
  label.contentEditable = "plaintext-only";
  label.spellcheck = false;
  label.focus();
  getSelection().selectAllChildren(label);
  // A click elsewhere ends the edit on mousedown; redrawing the row right
  // then would swap the tab under the pointer and lose that click.
  let down = false;
  const onDown = () => { down = true; }, onUp = () => { down = false; };
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("pointerup", onUp, true);
  const render = () => {
    if (!down) return renderTabs();
    document.addEventListener("pointerup", () => setTimeout(renderTabs), {once: true, capture: true});
  };
  const finish = async (commit) => {
    if (!TAB_RENAME) return;
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("pointerup", onUp, true);
    const next = label.textContent.replace(/\s+/g, " ").trim().slice(0, 60);
    label.removeEventListener("keydown", onKey);
    label.removeEventListener("blur", onBlur);
    label.contentEditable = "false";
    tab.classList.remove("renaming");
    label.textContent = old;
    const pending = TAB_RENAME.pending;
    TAB_RENAME = null;
    if (commit && next && next !== old) {
      // Case-blind ("growth" vs "Growth" read as one tab), and the book's label is taken too.
      const low = next.toLowerCase();
      const clash = [...Object.keys(WATCHLISTS), BOOK_KEY, AD_HOC_KEY, "My Investments"]
        .some(n => n !== name && n.toLowerCase() === low);
      if (clash) { toast(`"${next}" is already taken.`); tab.classList.add("shake"); setTimeout(() => tab.classList.remove("shake"), 400); }
      else if (name === AD_HOC_KEY) await renameAdhoc(next);
      else await renamePortfolio(name, next);
      render();   // also after a clash or a failed save, which redraw nothing themselves
      return;
    }
    if (pending) render();
  };
  const onKey = (e) => {
    // Enter commits by itself: through blur it waited on window focus.
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); finish(true); }   // not mid-IME
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
  };
  const onBlur = () => {
    // Switching apps (⌘-Tab) blurs too: keep editing, and pick up on return.
    if (!document.hasFocus()) { window.addEventListener("focus", () => label.focus(), {once: true}); return; }
    finish(true);
  };
  label.addEventListener("keydown", onKey);
  label.addEventListener("blur", onBlur);
}

/* The unsaved tab has no server record: its name is the one the first edit
   will save it under, or, if it already has companies, saved now. */
async function renameAdhoc(next) {
  STATE.adhocName = next;
  // ENTRIES are the open tab's: save now only if that is the unsaved tab,
  // else the name waits for its first edit (it used to re-save the open one).
  if (STATE.activeView === AD_HOC_KEY && entriesArr(ENTRIES).length) await commitEntries(ENTRIES);
  else renderTabs();
}

async function renamePortfolio(oldName, newName) {
  try {
    const r = await fetch("/api/portfolio/rename", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({old: oldName, new: newName}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Rename failed.");
    // Update local maps so the UI reflects the new key without a full reload.
    WATCHLISTS = d.watchlists || WATCHLISTS;
    if (VIEWS[oldName]) { VIEWS[newName] = VIEWS[oldName]; delete VIEWS[oldName]; }
    if (STATE.analyticsByTab && STATE.analyticsByTab[oldName]) {
      STATE.analyticsByTab[newName] = STATE.analyticsByTab[oldName];
      delete STATE.analyticsByTab[oldName];
    }
    if (STATE.activeView === oldName) STATE.activeView = newName;
    renderTabs(); renderEditorMeta();
    toast(`Renamed to "${newName}".`);
  } catch (err) {
    toast(err.message || "Rename failed.");
  }
}

function renderEditorMeta() {
  $("#input-panel").classList.toggle("pf-book-ro", viewIsBook(STATE.activeView));
  renderConstituents(); syncRefreshNeeded();
  wiStripRender();
}

/* Refresh is red while the open portfolio's rows were not built from its
   current constituents: an edit since (the server marks the view stale), or
   never built at all. */
function refreshNeeded() {
  const view = VIEWS[STATE.activeView];
  if (!ENTRIES) return false;
  return !view || !view.row_count || view.stale || (view.entries || "").trim() !== ENTRIES;
}
function syncRefreshNeeded() { $("#refresh").classList.toggle("needs-refresh", refreshNeeded()); }

/* "Genmab A/S" -> "Genmab": legal forms only cost chip width. */
function shortName(n) {
  return String(n || "").replace(/[,.]?\s+(inc|corp|corporation|co|company|ltd|limited|plc|ag|sa|s\.a|nv|n\.v|se|a\/s|asa|ab|spa|s\.p\.a|holdings?|group)\.?$/i, "").trim() || n;
}

/* The badge names the exchange (owner, 2026-10-28): Yahoo's suffix as it is
   (IE15.L, AIR.PA), and the exchange's own name for a US line, which Yahoo
   leaves bare (.NASDAQ, .NYSE). A ticker with neither (not in the pack, not
   built yet) stays bare. */
const EXCH_NAMES = { NMS: "NASDAQ", NGM: "NASDAQ", NCM: "NASDAQ", NYQ: "NYSE", PCX: "ARCA", BTS: "BATS", ASE: "AMEX" };
function tickerBadge(sym, exch) {
  const s = String(sym || ""), i = s.lastIndexOf(".");
  const [base, ext] = i > 0 ? [s.slice(0, i), s.slice(i)] : [s, EXCH_NAMES[exch] ? "." + EXCH_NAMES[exch] : ""];
  return `<span class="pf-chip-tk">${escapeHtml(base)}${ext ? `<span class="pf-chip-ex">${escapeHtml(ext)}</span>` : ""}</span>`;
}

function renderConstituents() {
  const bySym = new Map(DATA.map(r => [String(r.symbol || "").toUpperCase(), r]));
  const wo = wiOrigin();
  const list = entriesArr(ENTRIES);
  $("#pf-count").textContent = list.length ? String(list.length) : "";
  const missing = [];
  $("#pf-chips").innerHTML = list.map(e => {
    const row = bySym.get(e.toUpperCase());
    const name = row && row.name && row.name !== row.symbol ? shortName(row.name) : ENTRY_NAMES[e.toUpperCase()];
    const E = e.toUpperCase();
    if ((!name && !(E in ENTRY_NAMES)) || (!row && !(E in ENTRY_EXCH))) missing.push(E);
    // The ticker always gets its badge (owner, 2026-10-28); a name not known
    // yet leaves the badge alone until fillEntryNames() finds one.
    const tk = tickerBadge(row ? row.symbol : e, (row && row.exchange) || ENTRY_EXCH[e.toUpperCase()]);
    const nm = name ? `<span class="pf-chip-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>` : "";
    const S = (row ? row.symbol : e).toUpperCase();
    // A what-if: the copy's names outlined; a name taken to 0% stays, faded and
    // struck through, with no ✕ (the Weight Center brings it back).
    if (wo?.removed.has(S)) {
      const bw = wo.block.origin?.[row ? row.symbol : e];
      return `<span class="pf-chip wi-gone"${bw != null ? ` data-tip="Removed in this what-if. My Investments held ${wiPct(bw)} at the copy."` : ""}>${nm}${tk}</span>`;
    }
    return `<span class="pf-chip${name ? "" : " pf-chip-bare"}${wo?.origin.has(S) ? " wi-o" : ""}">${nm}${tk}` +
      `<button type="button" class="pf-chip-x" data-entry="${escapeHtml(e)}" title="${wo?.origin.has(S) ? "Take to 0% in this what-if" : "Remove"}" aria-label="${wo?.origin.has(S) ? "Take to 0%" : "Remove"} ${escapeHtml(name || e)}">✕</button></span>`;
  }).join("");
  if (missing.length) fillEntryNames(missing);
  const shown = 7, tks = list.map(e => { const r = bySym.get(e.toUpperCase()); return r ? r.symbol : e; });
  $("#pf-chips-sum").textContent = tks.slice(0, shown).join(" · ") + (tks.length > shown ? `  +${tks.length - shown}` : "");
  const key = $("#pf-origin-key");
  if (key) {
    key.hidden = !wo;
    key.innerHTML = wo ? `<i class="o"></i>In My Investments on ${escapeHtml(fmtDateMD(wo.block.copied_at))}${wo.removed.size ? '<i class="g"></i>Removed here' : ""}` : "";
  }
  syncChipsFold();
}

/* Names for pills whose rows aren't built yet (constituents edited since the
   last Refresh): one local symbol-pack request per batch. A ticker the pack
   doesn't know is remembered as "" so it is never asked for again. */
let _entryNamesBusy = false;
async function fillEntryNames(tickers) {
  if (_entryNamesBusy) return;
  _entryNamesBusy = true;
  try {
    const r = await fetch(`/api/symbol-names?s=${encodeURIComponent(tickers.join(","))}`);
    const j = r.ok ? await r.json() : {}, names = j.names || {};
    for (const t of tickers) {
      if (!ENTRY_NAMES[t]) ENTRY_NAMES[t] = names[t] ? shortName(names[t]) : "";
      ENTRY_EXCH[t] = (j.exchanges || {})[t] || "";
    }
  } catch {
    for (const t of tickers) { ENTRY_NAMES[t] = ENTRY_NAMES[t] || ""; ENTRY_EXCH[t] = ""; }
  } finally {
    _entryNamesBusy = false;
  }
  renderConstituents();
}

/* The constituents fold (owner, 2026-10-18): one global choice in prefs.json,
   so the desktop app keeps it. An empty list never folds: the "add companies"
   hint is the only thing there is to see. */
function syncChipsFold() {
  const empty = !entriesArr(ENTRIES).length;
  const folded = !!APP_PREFS.pf_chips_collapsed && !empty;
  $(".pf-editor").classList.toggle("collapsed", folded);
  $("#pf-chips-sum").hidden = !folded;
  $("#pf-chips-toggle").setAttribute("aria-expanded", folded ? "false" : "true");
}
$("#pf-chips-toggle").addEventListener("click", () => {
  APP_PREFS = { ...APP_PREFS, pf_chips_collapsed: !APP_PREFS.pf_chips_collapsed };
  syncChipsFold();
  savePrefs({ pf_chips_collapsed: APP_PREFS.pf_chips_collapsed });
});

/* Save a new constituents list at once; the rows wait for Refresh. The
   unsaved tab becomes a saved portfolio on its first edit. */
async function commitEntries(next) {
  if (viewIsBook(STATE.activeView)) { toast("Add or sell holdings on the My Investments page."); return false; }
  const adhoc = viewIsAdhoc(STATE.activeView);
  const name = adhoc ? untitledName() : STATE.activeView;
  try {
    const r = await fetch("/api/watchlists", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name, entries: next}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Save failed.");
    WATCHLISTS = d.watchlists || WATCHLISTS;
    if (adhoc) {
      if (VIEWS[AD_HOC_KEY]) {
        try { await fetch(`/api/views/${encodeURIComponent(AD_HOC_KEY)}`, {method: "DELETE"}); } catch (e) { /* best effort */ }
        delete VIEWS[AD_HOC_KEY];
      }
      STATE.activeView = name;
      STATE.adhocName = null;
      // The first edit names the tab: make it the one a reload reopens.
      LAST_VIEW = name;
      fetch("/api/last-view", {method: "POST", headers: {"Content-Type": "application/json"},
                               body: JSON.stringify({name})}).catch(() => {});
    }
    if (VIEWS[name]) VIEWS[name].stale = true;
    setEntries(next);
    renderTabs();
    return true;
  } catch (err) {
    toast(err.message || "Save failed.");
    return false;
  }
}

function removeEntry(entry) {
  // A what-if: ✕ on a name of the copy takes it to 0% in the active weights and
  // keeps it in the list (faded, struck through); other names leave as before.
  const E = String(entry).toUpperCase();
  if (wiOrigin()?.origin.has(E) && DATA.some(r => String(r.symbol).toUpperCase() === E)) return wiZeroOrigin(entry);
  const next = entriesArr(ENTRIES).filter(e => e !== entry);
  if (!next.length) { toast("A portfolio needs at least one company. Delete the tab instead."); return; }
  commitEntries(next.join(", "));
}
$("#pf-chips").addEventListener("click", (e) => {
  const x = e.target.closest(".pf-chip-x");
  if (x) removeEntry(x.dataset.entry);
});

async function createNewTab() {
  // Open the panel in fresh ad-hoc state.
  STATE.activeView = AD_HOC_KEY;
  STATE.adhocName = null;
  STATE.customWeights = null;
  DATA = []; render();
  setEntries("");
  // This open-path bypasses the #edit-btn handler, so it goes through
  // showPage() itself to keep the topbar's active tab in sync.
  showPage("portfolio");
  $("#pf-analytics-body").innerHTML = `<div class="pf-empty">Add companies with the search box above.</div>`;
  renderTabs(); renderEditorMeta();
  $("#co-q").focus();
}

/* ``safe``: for what can't be undone, Cancel has the focus and Enter follows the focus. */
function showConfirm({title, body, okLabel, safe}) {
  return new Promise((resolve) => {
    const bg = $("#confirm-bg");
    $("#confirm-title").textContent = title || "Are you sure?";
    $("#confirm-body").innerHTML = body || "";
    $("#confirm-ok").textContent = okLabel || "Delete";
    showOverlay(bg);
    const cleanup = (val) => {
      hideOverlay(bg);
      $("#confirm-ok").onclick = null;
      $("#confirm-cancel").onclick = null;
      bg.onclick = null;
      document.removeEventListener("keydown", onKey, true);
      resolve(val);
    };
    const onKey = (e) => {
      // Capture: the global Escape pass would close what this opened over.
      if (e.key === "Escape") { e.stopPropagation(); cleanup(false); }
      else if (e.key === "Enter" && !safe) cleanup(true);
    };
    $("#confirm-ok").onclick = () => cleanup(true);
    $("#confirm-cancel").onclick = () => cleanup(false);
    bg.onclick = (e) => { if (e.target.id === "confirm-bg") cleanup(false); };
    document.addEventListener("keydown", onKey, true);
    setTimeout(() => $(safe ? "#confirm-cancel" : "#confirm-ok").focus(), 30);
  });
}

async function deletePortfolio(name) {
  if (!name) return;
  if (name === AD_HOC_KEY) {
    const ok = await showConfirm({
      title: "Discard unsaved portfolio?",
      body: "This unsaved portfolio will be removed.",
      okLabel: "Discard",
    });
    if (!ok) return;
    try { await fetch(`/api/views/${encodeURIComponent(name)}`, {method: "DELETE"}); } catch(e) {}
    delete VIEWS[name];
    if (STATE.activeView === name) STATE.activeView = null;
    renderTabs(); renderEditorMeta();
    return;
  }
  const ok = await showConfirm({
    title: "Delete portfolio?",
    body: `<b>${escapeHtml(name)}</b> and its cached results will be removed. This can't be undone.`,
    okLabel: "Delete",
  });
  if (!ok) return;
  try {
    const r = await fetch(`/api/watchlists?name=${encodeURIComponent(name)}`, {method: "DELETE"});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Delete failed.");
    WATCHLISTS = d.watchlists || {};
    delete VIEWS[name];
    if (STATE.activeView === name) {
      STATE.activeView = null;
      DATA = []; render();
    }
    renderTabs(); renderEditorMeta();
    toast(`Deleted "${name}".`);
  } catch (err) {
    toast(err.message || "Delete failed.");
  }
}

async function loadWatchlists() {
  try {
    const res = await fetch("/api/watchlists");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to load watchlists.");
    WATCHLISTS = data.watchlists || {};
  } catch (err) {
    WATCHLISTS = {};
    toast(err.message || "Failed to load watchlists.");
  }
}

/**
 * Export every saved portfolio (and the book) to one .xlsx, built on the
 * server: see xlsx_export.py for the sheets. Cold, Yahoo's price download
 * is most of the wait (about a minute for ~150 tickers), so the chip shows
 * the step the server reports (/api/export-progress) instead of a bare
 * "exporting" that looks stuck; a run past five minutes is given up.
 */
async function exportXlsx() {
  const btn = $("#export");
  if (!btn) return;
  const origHtml = btn.innerHTML;
  const origDisabled = btn.disabled;
  btn.disabled = true;
  btn.innerHTML = lcHtml("exporting", {bar: true});
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5 * 60 * 1000);
  const poll = setInterval(async () => {
    try {
      const p = await (await fetch("/api/export-progress")).json();
      if (p.step && btn.disabled) btn.innerHTML = lcHtml(p.step, {bar: true, meta: p.step === "analysing" ? `${p.done + 1}/${p.total}` : null});
    } catch {}
  }, 1000);
  try {
    const r = await fetch("/api/export-xlsx?ccy=" + encodeURIComponent(FX_QUOTE), {signal: ctl.signal});  // in the display currency
    if (!r.ok) {
      let msg = "Export failed (HTTP " + r.status + ").";
      try { const j = await r.json(); if (j && j.error) msg = j.error; } catch {}
      throw new Error(msg);
    }
    const blob = await r.blob();
    // Pull the filename out of Content-Disposition (server picks the timestamp).
    let fname = "convexity_export.xlsx";
    const cd = r.headers.get("content-disposition") || "";
    const m = cd.match(/filename="?([^";]+)"?/i);
    if (m) fname = m[1];
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Keep the blob URL alive so the popup's filename can re-download it;
    // it's revoked when the popup closes (openExportPopup).
    openExportPopup(fname, url);
  } catch (err) {
    toast(err.name === "AbortError"
      ? "The export took over five minutes and was stopped (Yahoo is slow). Try again: the prices it downloaded are kept."
      : err.message || "Export failed.");
  } finally {
    clearTimeout(timer);
    clearInterval(poll);
    btn.innerHTML = origHtml;
    btn.disabled = origDisabled;
  }
}

/* Pretty export-success popup. `url` is a live blob URL; the filename link
   re-saves the file on click, and the URL is revoked once the popup closes so
   we don't leak object URLs across repeated exports. */
function closeExportPopup() {
  const bg = document.getElementById("export-bg");
  if (!hideOverlay(bg)) return;
  if (bg._blobUrl) { URL.revokeObjectURL(bg._blobUrl); bg._blobUrl = null; }
}
function openExportPopup(fname, url) {
  const bg = document.getElementById("export-bg");
  if (!bg) { toast(`Exported ${fname}`); URL.revokeObjectURL(url); return; }
  if (bg._blobUrl) URL.revokeObjectURL(bg._blobUrl); // clear a prior export's URL
  bg._blobUrl = url;
  const link = document.getElementById("export-file-link");
  if (link) { link.textContent = fname; link.href = url; link.download = fname; }
  showOverlay(bg);
  const done = document.getElementById("export-done");
  if (done) done.onclick = closeExportPopup;
  bg.onclick = (e) => { if (e.target === bg) closeExportPopup(); };
}
