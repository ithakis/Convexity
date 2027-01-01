"use strict";

/* ===========================================================================
 * Pages. showPage() is the only thing that switches them, so the topbar's
 * active tab and the panels can never disagree: "investments" (#inv-page),
 * "portfolio" / "news" (a research panel over the main table) or "table".
 * body[data-page] hides the .research-only blocks on My Investments.
 * --------------------------------------------------------------------------- */
function showPage(name) {
  document.body.dataset.page = name === "investments" ? "investments" : "research";
  $("#inv-page").classList.toggle("hidden", name !== "investments");
  $("#input-panel").classList.toggle("hidden", name !== "portfolio");
  $("#news-panel").classList.toggle("hidden", name !== "news");
  for (const [id, n] of [["#inv-btn", "investments"], ["#edit-btn", "portfolio"], ["#news-btn", "news"]]) {
    $(id).classList.toggle("active", name === n);
  }
  const rf = $("#refresh");
  if (rf) {
    rf.dataset.researchTip ??= rf.dataset.tip || "";
    rf.dataset.tip = name === "investments" ? "Refresh your investments' prices and exchange rates. Runs in the background; cancel from the status chip." : rf.dataset.researchTip;
  }
  try { localStorage.setItem("page", name); } catch (e) {}
  // Leaving My Investments: what wasn't read there (folded, behind Activity) badges again.
  if (name !== "investments") invBadge(INV.book?.attention);
  if (name !== "investments" && BOOK.follow) {
    BOOK.follow = false;
    if (viewIsBook(STATE.activeView)) activateTab(BOOK_KEY, { silent: true });
  }
  if (name !== "investments" && _fitDeferred) {
    _fitDeferred = false;
    requestAnimationFrame(() => render());
  }
}

/* ===========================================================================
 * My Investments (docs/architecture/backend.md, "My Investments"). Renders
 * GET /api/investments into INV.book; the owner's UI rules for this page
 * are in docs/architecture/frontend.md ("Pages and My Investments").
 * Amounts arrive in INV.book.ccy and are converted to FX_QUOTE for display.
 * --------------------------------------------------------------------------- */
/* seq: every load and change takes a number, and only the newest may set
   INV.book, so a slow GET (an FX switch, a save in between) can't land last. */
const INV = { book: null, period: "1Y", mode: "value", rail: "attention", editing: null, seq: 0 };
const INV_PERIODS = ["1M", "3M", "YTD", "1Y", "3Y", "ALL"];
const INV_PERIOD_WORDS = { "1M": "the last month", "3M": "the last 3 months", "YTD": "this year so far",
  "1Y": "the last year", "3Y": "the last 3 years", "ALL": "since you started" };
const invOk = (v) => v != null && isFinite(v);
const invSign = (v) => v > 0 ? "+" : v < 0 ? "−" : "";
const invCls = (v) => v > 0 ? "pos" : v < 0 ? "neg" : "";
const invSym = () => FX_SYMBOL[FX_QUOTE] || FX_QUOTE + " ";
/* Whole units of the display currency; signed adds "+" for gains. */
function invMoney(v, signed) {
  if (!invOk(v)) return na();
  const x = fxConvert(v, INV.book?.ccy || "USD");
  return (signed ? invSign(x) : x < 0 ? "−" : "") + invSym() + Math.round(Math.abs(x)).toLocaleString(NUM_LOCALE);
}
function invPct(v, d = 1, unit = "%") {
  if (!invOk(v)) return na();
  const r = Number(v.toFixed(d));  // a tiny move rounds to 0.0, never "−0.0"
  return invSign(r) + Math.abs(r).toFixed(d) + unit;
}
/* A price in the share's own quote unit (pence for LSE), never converted. */
function invQuotePrice(v, qccy) {
  if (!invOk(v)) return na();
  if (qccy === "GBp") return Math.round(v).toLocaleString(NUM_LOCALE) + "p";
  return escapeHtml(FX_SYMBOL[qccy] || qccy + " ") + Number(v).toLocaleString(NUM_LOCALE, {minimumFractionDigits: 2, maximumFractionDigits: 2});
}
const invDate = (d) => escapeHtml(fmtDateMDY(d));

async function invLoad() {
  // Opening fast (owner, 2026-10-12): the server keeps the last page it
  // computed for this book (same rev, currency and benchmark), so a first
  // load paints that at once, marked "Updated hh:mm · refreshing", and the
  // fresh page replaces it when it lands. Without one, a calm line.
  // Every caller shares one request (INV.loading): the Portfolios book tab
  // used to fire a second, identical one at launch.
  const host = $("#inv-page");
  const seq = ++INV.seq, q = "/api/investments?ccy=" + encodeURIComponent(FX_QUOTE);
  const visible = host && !host.classList.contains("hidden");
  let first;
  INV.first = new Promise(r => { first = r; });   // a page, saved or fresh, is there
  const run = (async () => {
    const fresh = fetch(q).then(r => r.ok ? r.json() : { empty: true, error: true }).catch(() => ({ empty: true, error: true }));
    if (!INV.book) {
      try {
        const c = await (await fetch(q + "&cached=1")).json();
        if (c && !c.nocache && !booksOther(c) && seq === INV.seq && !INV.book) { INV.book = c; first(); invRender(); }
      } catch (e) { /* no saved page: wait for the fresh one */ }
      if (!INV.book && visible) host.innerHTML = `<div class="inv-loading">Reading your prices…</div>`;
    }
    const d = await fresh;
    if (seq !== INV.seq) return;
    // Another window switched: take its state; a move loads the page by itself.
    if (booksOther(d)) { await booksLoad(); if (seq === INV.seq) invLoad(); return; }
    if (d.error && INV.book?.stale) {
      // Keep the saved page, but say it couldn't be brought up to date.
      INV.book = { ...INV.book, refresh_failed: true };
      invRender();
      return;
    }
    INV.book = d;
    invRender();
    if (!INV.book.error) bookTabSync();
    invAttSeen();
    invRecapLoad();
  })();
  INV.loading = run;
  try { await run; } finally { first(); if (INV.loading === run) INV.loading = null; }
}

/* A holding whose split history Yahoo hasn't sent yet is left out of the
 * totals (splits_pending); the page asks again every minute until it loads.
 * Hidden, it waits: opening My Investments reloads anyway. */
let _invRetry = null;
function invRetrySchedule() {
  const waiting = !!INV.book?.splits_pending?.length;
  if (!waiting) { clearTimeout(_invRetry); _invRetry = null; return; }
  if (_invRetry) return;
  _invRetry = setTimeout(() => {
    _invRetry = null;
    if (document.body.dataset.page === "investments") invLoad();
  }, 60000);
}

function invRender() {
  const b = INV.book, host = $("#inv-page");
  invRetrySchedule();
  invFullPaint();
  if (!b || host.classList.contains("hidden")) return;
  // A background redraw (the import check) waits while a review menu is
  // open, or the picker would vanish under the owner's cursor.
  if (_invMenu && INV.imp?.prop && _invMenu.anchor.isConnected) { _invMenu.pending = true; return; }
  invMenuClose();  // its anchor is about to be redrawn
  // The review of an import takes the page until it is applied or cancelled.
  if (INV.imp?.prop) { host.innerHTML = invReviewHtml(); return; }
  if (b.empty) {
    const err = typeof b.error === "string" ? b.error : b.error ? "Couldn't load your investments. Try again in a moment." : "";
    host.innerHTML = invWelcomeHtml(b, err);
    host.querySelectorAll("[data-inv-comp-text]").forEach(invCompFit);
    return;
  }
  const y = window.scrollY;
  host.innerHTML = `
    <div class="inv-grid">
      <div class="inv-main">
        ${b.broken ? `<div class="inv-broken">Your investments can't be totalled: ${escapeHtml(b.broken)} Fix or delete that entry in Activity.</div>`
          : b.waiting ? `<div class="inv-waiting">${escapeHtml(b.waiting)}</div>` : invHeroHtml(b)}
        <div class="inv-hold-head">${b.broken || b.waiting ? `<span class="inv-htab on">Holdings <small>${b.positions.length}</small></span><span class="sp"></span>` : `<span class="inv-htabs" role="group" aria-label="Show"><button type="button" class="inv-htab${INV.drivers ? "" : " on"}" data-inv-view="table" aria-pressed="${!INV.drivers}">Holdings <small>${b.positions.length}</small></button><button type="button" class="inv-htab${INV.drivers ? " on" : ""}" data-inv-view="drivers" aria-pressed="${!!INV.drivers}" data-tip="What drove your return, and the risk taken to get it.">Drivers</button></span><span class="sp"></span><button type="button" class="inv-htool" data-inv-cols aria-haspopup="menu"${INV.drivers ? " disabled" : ""}>Columns</button>`}<button type="button" class="inv-add inv-add-go" data-inv-add>+ Add</button></div>
        <div id="inv-hold">${invHoldRegion(b)}</div>
      </div>
      <aside class="inv-rail" aria-label="Attention">${invRailHtml(b)}</aside>
    </div>`;
  drawInvChart();
  invDriversPaint();
  wireBenchSelect($("#inv-bench"), invPickBench);
  // Drawing the chart forces a layout while the page is still short, which
  // would pull the scroll up.
  if (window.scrollY !== y) window.scrollTo({ top: y, behavior: "instant" });
}
const invHoldRegion = (b) => b.broken || b.waiting ? "" : INV.drivers ? '<div id="inv-drv"></div>' : invHoldingsHtml(b);
/* Table to chart, or one tab to another: only that block changes. The page
 * stays where it is, even when the new block is shorter than the old one and
 * the page would otherwise have to shrink past the scroll position. */
function invHoldStill(fn) {
  const el = $("#inv-hold"), y = window.scrollY;
  if (el) el.style.minHeight = "";
  fn();
  // scrollHeight never reads under the window, so a page shorter than that
  // takes more than one pass to measure.
  for (let i = 0; el && i < 4; i++) {
    const short = y + window.innerHeight - document.documentElement.scrollHeight;
    if (short <= 0) break;
    el.style.minHeight = `${el.offsetHeight + short}px`;
  }
  window.scrollTo({ top: y, behavior: "instant" });
}

/* The holdings' own 1-in-20 month, rounded to what the estimate supports. */
const invBadMonth = (m) => `about −${invMoney(m.value >= 1e4 ? Math.round(m.value / 1e3) * 1e3 : Math.round(m.value / 100) * 100)}`;
/* The benchmark's name, as the server priced it (S&P 500 unless picked). */
const invBench = () => escapeHtml(INV.book?.benchmark?.label || "S&P 500");
/* The chart's comparison (owner, 2026-10-11, as on Portfolios): saved on
   the server (state/prefs.json), so the desktop app keeps it too. */
async function invPickBench(key) {
  if (key === INV.book?.benchmark?.key) return;
  try {
    await fetch("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inv_benchmark: key }) });
  } catch (e) {}
  invLoad();
}

/* When a saved page was computed: the time today, else the date. */
function invStaleWhen(iso) {
  const t = iso ? new Date(iso) : null;
  if (!t || isNaN(t)) return "earlier";
  const same = t.toDateString() === new Date().toDateString();
  return same ? t.toLocaleTimeString(NUM_LOCALE, { hour: "2-digit", minute: "2-digit" }) : fmtDateMDY(t.toISOString().slice(0, 10));
}
function invHeroHtml(b) {
  const h = b.headline, p = INV.period, twr = h.twr[p], spx = h.bench_twr[p];
  // A figure Phase 3 hasn't computed yet is a quiet dash, never a made-up number.
  const kpi = (tip, label, v, html, sub = "", cls = invCls(v)) => `<div class="inv-kpi" data-rich-tip="inv:${tip}" tabindex="0"><div class="inv-kpi-k">${label}</div><div class="inv-kpi-v ${cls}">${invOk(v) ? html : '<span class="inv-gap">—</span>'}</div>${sub ? `<div class="inv-kpi-s">${sub}</div>` : ""}</div>`;
  const pills = (attr, keys, cur, labels = keys) => keys.map((k, i) => `<button type="button" data-inv-${attr}="${k}" class="${k === cur ? "active" : ""}" aria-pressed="${k === cur}">${labels[i]}</button>`).join("");
  // Layout A1 (owner, 2026-10-11): last month under the value; the KPIs are
  // lifetime profit, the period's return beside the benchmark's, the change
  // in value with the money put in, and risk.
  const chg = h.value_change?.[p], netIn = h.net_in?.[p], vol = h.vol?.[p];
  const ratio = (v) => invOk(v) ? (v < 0 ? "−" : "") + Math.abs(v).toFixed(2) : "—";
  const arrow = invOk(h.month_abs) ? (h.month_abs > 0 ? "▲ " : h.month_abs < 0 ? "▼ " : "") : "";
  return `
    <div class="inv-sheet">
      <div class="inv-hero">
        <span class="inv-value">${invMoney(h.value)}</span>
        ${b.stale ? `<span class="inv-stale${b.refresh_failed ? " failed" : ""}" data-tip="${b.refresh_failed ? "Yahoo didn't answer, so these are the figures from your last visit. Try ↻ Refresh." : "The figures from your last visit, while today's prices load."}">Updated ${escapeHtml(invStaleWhen(b.computed_at))} · ${b.refresh_failed ? "couldn't refresh" : "refreshing…"}</span>` : ""}
        ${b.demo ? `<span class="inv-demo" data-tip="Made-up figures from the demo book, used while the page is being designed.">Demo data</span>` : ""}
        ${b.positions?.length ? `<button type="button" class="inv-analysis-btn" data-inv-analysis><span class="inv-glyph" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Analysis</button>` : ""}
      </div>
      ${invOk(h.month_abs) ? `<div class="inv-month"><span class="${invCls(h.month_abs)}">${arrow}${invMoney(Math.abs(h.month_abs))}${invOk(h.month_pct) ? ` (${invPct(h.month_pct)})` : ""}</span> <span class="inv-month-w">past month</span></div>` : ""}
      <div class="inv-kpis">
        ${kpi("profit", "Total profit", h.profit_total, invMoney(h.profit_total, true), "not counting money you put in")}
        ${kpi("twr", `Return · ${p}`, twr, invPct(twr), invOk(spx) ? `${invBench()} ${invPct(spx)}` : "")}
        ${kpi("change", `Change in portfolio value · ${p}`, chg, invMoney(chg, true), invOk(netIn) ? (Math.abs(netIn) < 0.5 ? "no money put in or taken out" : netIn > 0 ? `${invMoney(netIn)} of it put in by you` : `after ${invMoney(-netIn)} taken out by you`) : "")}
        ${kpi("risk", `Volatility · ${p}`, vol, invOk(vol) ? vol.toFixed(1) + "%" : "", invOk(vol) ? (b.bad_month ? `A 1-in-20 month: ${invBadMonth(b.bad_month)} · Sharpe ${ratio(h.sharpe?.[p])}` : `Sharpe ${ratio(h.sharpe?.[p])} · Sortino ${ratio(h.sortino?.[p])}`) : "", "")}
      </div>
      <div class="pf-chart-card inv-chart-card">
        ${b.series ? `<div class="inv-chart-bar">
          <span class="pf-contrib-toggle" role="group" aria-label="Chart">${pills("mode", ["value", "return"], INV.mode, ["Value", "Return %"])}</span>
          ${b.benchmarks?.length ? `<span class="inv-vs">vs ${benchMenuHtml(Object.fromEntries(b.benchmarks.map(x => [x.key, x])), b.benchmark?.key, "inv-bench", "What to compare your investments with")}</span>` : ""}
          ${invSmaPillsHtml()}
          <div class="pf-period-tabs inv-periods" role="group" aria-label="Period">${pills("period", INV_PERIODS, p)}</div>
        </div>` : ""}
        ${b.series ? `<svg id="inv-svg" class="inv-svg" aria-label="Value chart"></svg>
        <div class="chart-measure" id="inv-measure"></div>
        <div class="inv-readout" id="inv-readout"></div>` : `<div class="inv-chart-soon">Prices are unavailable right now. Try ↻ Refresh.</div>`}
      </div>
    </div>`;
}

/* The holdings' columns (Phase 4): header, sort value, the direction a
 * first click sorts (biggest first, names A to Z), on by default or not
 * (owner, 2026-10-11: today's eight plus Contribution and Risk), the
 * Columns menu's wording, and the cell. */
const invContrib = (x, p = INV.period) => INV.book?.headline?.contrib?.[p]?.[x.symbol];
const invPts = (v) => invOk(v) ? invPct(v, 1, " pts") : na();
const invPtsCls = (v) => invOk(v) ? invCls(Number(v.toFixed(1))) : "";  // a tiny cost rounds to 0.0, never red
const INV_COLS = [
  { k: "name", label: "Holding", get: x => (x.name || x.symbol || "").toLowerCase(), dir: 1, fixed: true },
  { k: "shares", label: "Shares", get: x => x.shares, dir: -1, on: true,
    cell: x => invOk(x.shares) ? Number(x.shares).toLocaleString(NUM_LOCALE) : na() },
  { k: "avg", label: "Avg price", get: x => x.avg_price, dir: -1, on: true, cell: x => invQuotePrice(x.avg_price, x.quote_ccy) },
  { k: "price", label: "Price", get: x => x.price, dir: -1, on: true, cell: x => invPriceCell(x) },
  { k: "value", label: "Value", get: x => x.value, dir: -1, on: true, cell: x => invMoney(x.value) },
  { k: "weight", label: "Weight", get: x => x.weight, dir: -1, on: true, cell: (x, c) => invBarCell(x.weight, "w", c) },
  { k: "risk", label: "Risk", get: x => x.risk_share, dir: -1, on: true, menu: "Risk share",
    cell: (x, c) => invBarCell(invOk(x.risk_share) ? x.risk_share * 100 : null, "r", c, ` data-rich-tip="inv:risk_share" data-sym="${escapeHtml(x.symbol)}" tabindex="0"`, invShareText(x, true)) },
  { k: "month", label: "Month", get: x => x.month_pct, dir: -1, on: true,
    cell: x => `<span class="${invOk(x.month_pct) ? invCls(Number(x.month_pct.toFixed(1))) : ""}">${invPct(x.month_pct)}</span>` },
  { k: "profit", label: "Profit", get: x => x.profit, dir: -1, on: true,
    cell: x => `<span class="${invCls(x.profit)}">${invTipped("posprofit", x.symbol, invMoney(x.profit, true))}</span>` },
  { k: "ret", label: "Return", get: x => x.return_pct, dir: -1, on: true,
    cell: x => `<span class="${invCls(x.return_pct)}">${invPct(x.return_pct, 0)}</span>` },
  { k: "contrib", label: "Contribution", get: x => invContrib(x), dir: -1, on: true, tip: "contrib",
    cell: x => `<span class="${invPtsCls(invContrib(x))}">${invTipped("contrib", x.symbol, invPts(invContrib(x)))}</span>` },
  { k: "news", label: "News", get: x => x.news_sentiment?.news?.score, dir: -1, menu: "News read",
    cell: x => invNsCell(x, "news") },
  { k: "market", label: "Market", get: x => x.news_sentiment?.market?.score ?? x.news_sentiment?.market?.sar, dir: -1, menu: "Market read",
    cell: x => invNsCell(x, "market") },
  { k: "divs", label: "Dividends", get: x => (x.dividends || 0) + (x.dividends_est || 0), dir: -1,
    cell: x => invTipped("posprofit", x.symbol, invMoney((x.dividends || 0) + (x.dividends_est || 0))) },
  { k: "yoc", label: "Yield on cost", get: x => x.yoc, dir: -1, tip: "yoc",
    cell: x => invTipped("yoc", x.symbol, invPct(x.yoc, 1).replace("+", "")) },
  { k: "upside", label: "Analyst Δ", get: x => x.upside_pct, dir: -1, menu: "Analyst upside",
    cell: x => `<span class="${invCls(x.upside_pct)}">${invPct(x.upside_pct, 0)}</span>` },
];
const invCol = (k) => INV_COLS.find(c => c.k === k);
function invColsOn() {
  if (!INV.cols) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("inv_cols") || "{}") || {}; } catch (e) {}
    INV.cols = Object.fromEntries(INV_COLS.map(c => [c.k, c.fixed || (typeof saved[c.k] === "boolean" ? saved[c.k] : !!c.on)]));
  }
  return INV.cols;
}
const invTipped = (key, sym, html) => `<span class="inv-tipped" data-rich-tip="inv:${key}" data-sym="${escapeHtml(sym)}" tabindex="0">${html}</span>`;
/* Weight and risk share: the number over a bar filling its cell (weight gray,
 * risk blue), both scaled to the biggest of either in the table. A holding
 * that lowers the book's risk has a negative share and no bar. */
function invBarCell(v, cls, ctx, attrs = "", text = null) {
  const w = invOk(v) && v > 0 ? Math.max(1, v / ctx.max * 100).toFixed(1) : 0;
  return `<span class="inv-bar ${cls}"${attrs}><i style="width:${w}%"></i>${text ?? invPct(v, 1).replace("+", "")}</span>`;
}
/* How a holding's share of the risk may be read (risk study, 2026-11-02): its
 * 90% range is about 2 points wide at 2-5% of the holdings and 5.5 above 10%,
 * and no holding sits reliably below zero, so whole percents, "about 0" for a
 * negative or under a quarter of its size, and never a minus sign. The share is
 * of the holdings, cash excluded, so its size is measured the same way. */
const invHeldWeight = (x) => { const t = INV.book.positions.reduce((s, p) => s + (p.pending ? 0 : p.value || 0), 0); return t > 0 ? x.value / t * 100 : x.weight; };
const riskShareText = (r, w, narrow = false) => r < w / 4 ? (narrow ? "≈0%" : "about 0%") : r < 0.5 ? "<1%" : `${Math.round(r)}%`;
function invShareText(x, narrow = false) {
  return invOk(x.risk_share) ? riskShareText(x.risk_share * 100, invHeldWeight(x), narrow) : null;
}
function invRiskVerdict(x) {
  const r = x.risk_share * 100, w = invHeldWeight(x);
  return r < w / 4 ? ["low", "Steadied your holdings"] : r > w * 1.3 ? ["hi", "More risk than its size"] : r < w * 0.75 ? ["low", "Less risk than its size"] : ["mid", "Risk in line with its size"];
}
function invNsCell(x, which) {
  const s = x.news_sentiment, r = s?.[which], tier = r?.tier;
  return `<span class="ns-dots ns-hover" data-ns-sym="${escapeHtml(x.symbol)}" aria-label="${which === "news" ? "News" : "Market"} read ${tier ? NS_LABELS[tier] : "none"}">${nsTierDot(tier)}</span>`;
}
/* Sorting (owner, 2026-10-11): a header click sorts, a second flips it, a
 * third goes back to "your order", which rows can be dragged into. Both are
 * kept per browser; a holding not in the saved order goes to the end, in
 * the server's order (by value). */
function invSortState() {
  if (INV.sort === undefined) {
    try {
      INV.sort = JSON.parse(localStorage.getItem("inv_sort") || "null");
      INV.order = JSON.parse(localStorage.getItem("inv_order") || "null");
    } catch (e) { INV.sort = null; }
    if (!INV_COLS.some(c => c.k === INV.sort?.key)) INV.sort = null;
    if (!Array.isArray(INV.order)) INV.order = null;
  }
  return INV.sort;
}
function invOrdered(positions) {
  const sort = invSortActive();
  if (sort) {
    // Weight switched off and risk on: that column shows (and sorts by) risk.
    const get = sort.key === "weight" && !invColsOn().weight ? (x => x.risk_share) : invCol(sort.key).get;
    // A missing figure sorts last whichever way.
    return [...positions].sort((a, b) => {
      const x = get(a), y = get(b), nx = x == null || (typeof x === "number" && !isFinite(x)), ny = y == null || (typeof y === "number" && !isFinite(y));
      if (nx || ny) return nx - ny;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
    });
  }
  const at = new Map((INV.order || []).map((s, i) => [s, i]));
  return positions.map((x, i) => [x, at.has(x.symbol) ? at.get(x.symbol) : 1e6 + i]).sort((a, b) => a[1] - b[1]).map(r => r[0]);
}
/* A sort by a column since switched off is set aside (drag order shows),
 * so the table is never sorted by something it doesn't show. */
function invSortActive() {
  const sort = invSortState();
  return sort && invColsOn()[sort.key] ? sort : null;
}
function invSortClick(key) {
  const cur = invSortState(), first = invCol(key).dir;
  INV.sort = cur?.key !== key ? { key, dir: first } : cur.dir === first ? { key, dir: -first } : null;
  try { localStorage.setItem("inv_sort", JSON.stringify(INV.sort)); } catch (e) {}
  invRender();
}
function invMoveRow(sym, beforeSym) {
  const syms = invOrdered(INV.book?.positions || []).map(x => x.symbol).filter(s => s !== sym);
  const at = beforeSym ? syms.indexOf(beforeSym) : -1;
  syms.splice(at < 0 ? syms.length : at, 0, sym);
  INV.order = syms;
  try { localStorage.setItem("inv_order", JSON.stringify(syms)); } catch (e) {}
  invRender();
}

function invHoldingsHtml(b) {
  const sort = invSortActive(), drag = !sort, on = invColsOn(), h = b.headline, p = INV.period;
  const cols = INV_COLS.filter(c => on[c.k]);
  const live = b.positions.filter(x => !x.pending);
  const ctx = { max: Math.max(1e-9, ...live.map(x => Math.max(x.weight || 0, (x.risk_share || 0) * 100)), h.cash_weight || 0) };
  const grip = drag ? '<span class="inv-grip" aria-hidden="true" title="Drag to reorder">⋮⋮</span>' : "";
  const td = (c, html) => `<td data-k="${c.k}"${c.k === "name" ? ' class="left"' : ""}>${html ?? ""}</td>`;
  const rows = invOrdered(b.positions).map(x => x.pending ? `
    <tr data-inv-sym="${escapeHtml(x.symbol)}" class="inv-pending"${drag ? ' draggable="true"' : ""}>
      <td class="left">${grip}<span class="inv-tipped">${logoImg(x.symbol)}<span>${escapeHtml(x.name)}</span></span></td>
      <td colspan="${cols.length - 1}" class="left inv-pending-note">Left out of the totals: waiting for Yahoo's split history</td>
    </tr>` : `
    <tr data-inv-sym="${escapeHtml(x.symbol)}"${drag ? ' draggable="true"' : ""}>
      ${cols.map(c => c.k === "name"
        ? td(c, grip + invTipped("pos", x.symbol, `${logoImg(x.symbol)}<span>${escapeHtml(x.name)}</span>`))
        : td(c, c.cell(x, ctx))).join("")}
    </tr>`).join("");
  const head = cols.map(c => {
    const k = c.k, act = sort?.key === k, label = c.label;
    return `<th data-k="${k}" class="${k === "name" ? "left " : ""}inv-th${act ? " sorted" : ""}" aria-sort="${act ? (sort.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" data-inv-sort="${k}" title="${act && sort.dir !== c.dir ? "Back to your order" : "Sort by " + label.toLowerCase()}">${label}${act ? `<span class="arrow">${sort.dir > 0 ? "▲" : "▼"}</span>` : ""}</button></th>`;
  }).join("");
  // The foot: cash, the total, then sold-out holdings (owner's pick).
  const foot = (cls, cells, attrs = "") => `<tr class="${cls}"${attrs}>${cols.map(c => td(c, cells[c.k])).join("")}</tr>`;
  const cb = h.contrib?.[p]?.[INV_CASH_BUCKET];
  const cash = foot("inv-cash", {
    name: `<span class="inv-tipped"><span class="logo-fallback">${escapeHtml(invSym().trim())}</span><span>Cash</span></span>`,
    value: invMoney(h.cash), weight: invBarCell(h.cash_weight, "w", ctx),
    contrib: `<span class="${invPtsCls(cb)}">${invTipped("contrib", INV_CASH_BUCKET, invPts(cb))}</span>`,
  });
  const divAll = b.positions.reduce((a, x) => a + (x.dividends || 0) + (x.dividends_est || 0), 0);
  const total = foot("inv-total", {
    name: "<span>Total</span>", value: invMoney(h.value), weight: "100%", risk: live.some(x => invOk(x.risk_share)) ? "100%" : "",
    month: `<span class="${invCls(h.month_pct)}">${invPct(h.month_pct)}</span>`,
    profit: `<span class="${invCls(h.profit_total)}">${invMoney(h.profit_total, true)}</span>`,
    contrib: `<span class="${invCls(h.twr?.[p])}">${invTipped("contrib", "_total", invPts(h.twr?.[p]))}</span>`,
    divs: invMoney(divAll),
  });
  const closed = b.closed || [];
  let closedRows = "";
  if (closed.length) {
    const sum = (f) => closed.reduce((a, x) => a + (f(x) || 0), 0);
    const open = !!INV.showClosed, cp = sum(x => x.profit), cc = sum(x => invContrib(x));
    closedRows = foot("inv-closed-head", {
      name: `<button type="button" class="inv-closed-btn" data-inv-closed aria-expanded="${open}"><span class="inv-caret">${open ? "▾" : "▸"}</span>Closed (${closed.length})</button>`,
      profit: `<span class="${invCls(cp)}">${invMoney(cp, true)}</span>`,
      contrib: `<span class="${invPtsCls(cc)}">${invPts(cc)}</span>`,
    }) + (open ? closed.map(x => foot("inv-closed", {
      name: `<span class="inv-tipped">${logoImg(x.symbol)}<span>${escapeHtml(x.name)}</span></span>`,
      profit: `<span class="${invCls(x.profit)}">${invMoney(x.profit, true)}</span>`,
      contrib: `<span class="${invPtsCls(invContrib(x))}">${invPts(invContrib(x))}</span>`,
      divs: invMoney((x.dividends || 0) + (x.dividends_est || 0)),
    })).join("") : "");
  }
  return `
    <div class="inv-tbl-wrap"><table class="inv-tbl${drag ? " inv-tbl-drag" : ""}" id="inv-tbl">
      <thead><tr>${head}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>${cash}${total}${closedRows}</tfoot>
    </table></div>`;
}
const INV_CASH_BUCKET = "_cash";  // investments.CASH_BUCKET

/* Drivers (owner's picks from mockups, 2026-11-02): the Holdings section's other
 * view, what drove the period's return and the risk taken to get it, as four
 * tabs. Contributions and risk share come with the page; the rest is ten
 * years of closes per holding, so GET /api/investments/risk is asked only here
 * and those figures fill in when it answers. */
const INV_DRV_TABS = { waterfall: "Waterfall", value: "Value for risk", map: "Map", dist: "Distribution" };
const invYears = (d) => d >= 252 ? (d / 252).toFixed(1) + " y" : Math.max(1, Math.round(d / 21)) + " mo";
// A T-bill fund's bad month is still a small gain (var_pct above 0).
const invLoss = (v, dp = 0) => (v < 0 ? "+" : "−") + Math.abs(v).toFixed(dp) + "%";
const INV_RISKS = {
  share: { label: "Risk share", note: "its share of the book's ups and downs, at today's weights, over the last year",
    get: (x) => invOk(x.risk_share) ? x.risk_share * 100 : null, fmt: (v, x) => x ? invShareText(x, true) : `${Math.round(v)}%`, ticks: [1, 2, 5, 10, 15, 20, 30, 40, 60] },
  var: { label: "Bad month", note: "on its own, a 1-in-20 month (21 trading days), from the last 3 years",
    get: (x, r) => invOk(r?.var_pct) ? -r.var_pct : null, fmt: (v) => invLoss(v, 1) },
  fall: { label: "Worst fall", note: "its biggest drop from a high, over the last 10 years",
    get: (x, r) => invOk(r?.mdd_pct) ? -r.mdd_pct : null, fmt: (v) => invLoss(v) },
  below: { label: "Below 10y high", note: "where it stands today against its 10-year high",
    get: (x, r) => invOk(r?.now_pct) ? -r.now_pct : null, fmt: (v) => v < 0.5 ? "At its high" : invLoss(v) },
  rec: { label: "Recovery", note: "the longest it took to get back to a high, over the last 10 years, still counting if it hasn't",
    get: (x, r) => Math.max(r?.recmax || 0, r?.open_days || 0) || null, fmt: invYears, ticks: [63, 126, 252, 504, 756, 1260, 1890, 2520] },
};
const invDrvRisk = () => INV_RISKS[INV.drvRisk] || INV_RISKS.var;
/* What a Drivers column means and how it is worked out: a small sketch of the
 * idea, one sentence, one line of how. Each sketch is the same 84 x 46 box: a
 * price path in grey, the part the figure measures in colour. */
const invColSketch = (body) => `<svg class="inv-col-sk" viewBox="0 0 84 46" aria-hidden="true">${body}</svg>`;
const INV_COL_PATH = "M2 30 L12 22 L20 25 L30 8 L40 20 L48 32 L56 38 L64 28 L72 22 L82 16";
const invColPath = `<path d="${INV_COL_PATH}" class="p"></path>`;
const INV_COL_TIPS = {
  contrib: () => ({ name: `Contribution to ${INV.period} return, running total`,
    sk: `<line x1="2" x2="2" y1="1" y2="45" class="z"></line><rect x="2" y="3" width="30" height="8" class="pos"></rect><rect x="32" y="14" width="22" height="8" class="pos"></rect><rect x="44" y="25" width="10" height="8" class="neg"></rect><rect x="44" y="36" width="36" height="8" class="pos"></rect>`,
    say: `How many points of your ${INV.period} return came from this holding. Each bar starts where the one above it ended, so the last one lands on your total.`,
    how: "Each day: its gain or loss ÷ the book's value that morning. Days are linked, so the rows add up to your return exactly." }),
  share: () => ({ name: "Risk share",
    sk: `<rect x="2" y="17" width="44" height="12" class="rk"></rect><rect x="47" y="17" width="20" height="12" class="rk2"></rect><rect x="68" y="17" width="14" height="12" class="rk3"></rect>`,
    say: "How much of your holdings' ups and downs comes from this one. A small holding that swings a lot can take more than its weight.",
    how: "Its share of the holdings' variance: today's weights, daily returns over the last year. Cash is left out." }),
  var: () => ({ name: "Bad month",
    sk: `<path d="M2 42 C14 42 18 30 28 16 C34 6 40 4 46 8 C56 16 66 36 82 42 Z" class="d"></path><path d="M2 42 C8 42 12 39 17 33 L17 42 Z" class="neg"></path><line x1="17" x2="17" y1="26" y2="44" class="m"></line>`,
    say: "If this holding had a bad month on its own, about what you would lose. 1 month in 20 goes this badly or worse.",
    how: "Where the worst 5% of its 10-day moves begin, over the last 3 years, scaled up to 21 trading days." }),
  fall: () => ({ name: "Worst fall",
    sk: `${invColPath}<line x1="30" x2="56" y1="8" y2="8" class="h"></line><line x1="56" x2="56" y1="9" y2="37" class="m"></line>`,
    say: "The biggest drop it has had from a high to the low that came after.",
    how: "Lowest point ÷ the high before it − 1, on daily closes over the last 10 years, dividends included." }),
  below: () => ({ name: "Below 10y high",
    sk: `${invColPath}<line x1="30" x2="82" y1="8" y2="8" class="h"></line><line x1="82" x2="82" y1="9" y2="15" class="m"></line><circle cx="82" cy="16" r="2" class="dot"></circle>`,
    say: "How far it is today under the highest point of the last 10 years. At its high means it is there now.",
    how: "Today ÷ its highest close in 10 years − 1, dividends included." }),
  rec: () => ({ name: "Recovery",
    sk: `<path d="M2 30 L12 22 L20 25 L30 8 L40 20 L48 32 L56 38 L64 24 L72 12 L78 8 L82 4" class="p"></path><line x1="30" x2="78" y1="8" y2="8" class="h"></line><line x1="30" x2="78" y1="43" y2="43" class="m"></line><line x1="30" x2="30" y1="40" y2="46" class="m"></line><line x1="78" x2="78" y1="40" y2="46" class="m"></line>`,
    say: "The longest it has taken to get back to a high after a fall of 10% or more. A fall still running counts for as long as it has lasted.",
    how: "Trading days from the high until it is back there, over the last 10 years. 252 days is a year." }),
};
for (const k of Object.keys(INV_COL_TIPS)) RICH_TIPS["inv:col:" + k] = () => {
  const t = INV_COL_TIPS[k]();
  return `<div class="pf-metric-tip inv-tip inv-col-tip" role="tooltip"><div class="mt-name">${escapeHtml(t.name)}</div>
    <div class="inv-col-body">${invColSketch(t.sk)}<div>${escapeHtml(t.say)}</div></div><div class="inv-tip-tech">${escapeHtml(t.how)}</div></div>`;
};
const invColHead = (k, label) => `<span class="inv-col-h" data-rich-tip="inv:col:${k}" tabindex="0">${label}</span>`;
const invRiskOf = (x) => INV.risk?.data?.[x.symbol];
function invDrvRows(b) {
  return b.positions.filter(x => !x.pending).map(x => ({ x, c: invContrib(x) || 0, noC: !invOk(invContrib(x)), r: invRiskOf(x) })).sort((p, q) => q.c - p.c);
}
const invDrvName = (x) => `<span class="inv-drv-name">${logoImg(x.symbol)}<span>${escapeHtml(x.name)}</span></span>`;
const invDrvAttrs = (x) => `data-rich-tip="inv:drv" data-sym="${escapeHtml(x.symbol)}" tabindex="0"`;
const invDrvBar = (left, width, cls) => `<span class="b ${cls}" style="left:${left.toFixed(2)}%;width:${Math.max(0.3, width).toFixed(2)}%"></span>`;
const invDrvPts = (v) => `<span class="inv-drv-v ${invPtsCls(v)}">${invPts(v)}</span>`;
const invPills = (attr, items, cur, tip) => `<span class="pf-contrib-toggle" role="group">${items.map(([k, l]) => `<button type="button" data-${attr}="${k}"${tip ? ` data-rich-tip="${tip}${k}"` : ""} class="${k === cur ? "active" : ""}" aria-pressed="${k === cur}">${l}</button>`).join("")}</span>`;

function invRiskLoad() {
  const b = INV.book, key = `${FX_QUOTE}|${b.positions.map(x => x.symbol).join()}`;
  if (INV.risk?.key === key) return;
  INV.risk = { key, loading: true };
  fetch("/api/investments/risk?ccy=" + encodeURIComponent(FX_QUOTE)).then(r => r.ok ? r.json() : Promise.reject())
    .then(d => { if (INV.risk?.key === key) INV.risk = { key, data: d.risk || {}, missing: d.missing || [] }; })
    .catch(() => { if (INV.risk?.key === key) INV.risk = { key, failed: true }; })
    .finally(() => { if (INV.risk?.key === key) { invDriversPaint(); invFullPaint(); } });
}
function invDriversPaint() {
  const el = $("#inv-drv"), b = INV.book;
  if (!el || !b) return;
  invRiskLoad();
  const tab = INV_DRV_TABS[INV.drvTab] ? INV.drvTab : "waterfall";
  const miss = INV.risk?.missing || [], heldN = b.positions.filter(x => !x.pending).length;
  const missed = miss.slice(0, 3).map(escapeHtml).join(", ") + (miss.length > 3 ? ` and ${miss.length - 3} more` : "");
  const status = INV.risk?.loading ? lcHtml("Reading 10 years of prices") : INV.risk?.failed || miss.length
    ? `${INV.risk?.failed || miss.length >= heldN ? "Couldn't read the price history." : `Couldn't read ${missed}.`} <button type="button" class="inv-link" data-inv-risk-retry>Try again</button>` : "";
  const picker = tab === "waterfall" || tab === "map"
    ? `<span>Risk as</span>${invPills("inv-risk", Object.entries(INV_RISKS).map(([k, m]) => [k, m.label]), INV_RISKS[INV.drvRisk] ? INV.drvRisk : "var", "inv:col:")}` : "";
  el.innerHTML = `<div class="inv-drv-bar">${invPills("inv-drv", Object.entries(INV_DRV_TABS), tab)}<span class="sp"></span>${status}${picker}</div>
    <div class="inv-drv">${{ waterfall: invDrvWaterfall, value: invDrvValue, map: () => '<div id="inv-drv-map"></div>', dist: invDrvDist }[tab](b)}</div>`;
  drawInvDrvMap();
}

/* The Portfolio tab's waterfall: each holding's contribution from the running
 * total, what isn't a holding next, and the period's return, beside one risk
 * figure per holding. */
function invDrvWaterfall(b) {
  const h = b.headline, p = INV.period, M = invDrvRisk(), rows = invDrvRows(b);
  const closed = (b.closed || []).reduce((t, x) => t + (invContrib(x) || 0), 0), cash = h.contrib?.[p]?.[INV_CASH_BUCKET] || 0;
  const steps = [...rows.map(r => ({ ...r, label: invDrvName(r.x) })),
    // Shown down to what rounds away, or the steps stop adding up to the total.
    ...(Math.abs(closed) >= 0.005 ? [{ c: closed, label: `Closed (${b.closed.length})`, minor: true }] : []),
    ...(Math.abs(cash) >= 0.005 ? [{ c: cash, label: "Cash and fees", minor: true }] : [])];
  let cum = 0;
  for (const s of steps) { s.from = cum; cum += s.c; s.to = cum; }
  const total = invOk(h.twr?.[p]) ? h.twr[p] : cum;
  const lo = Math.min(0, total, ...steps.map(s => s.to)), hi = Math.max(0, total, ...steps.map(s => s.to)), span = Math.max(1e-9, hi - lo);
  const P = (v) => (v - lo) / span * 100, zero = `<span class="z" style="left:${P(0).toFixed(2)}%"></span>`;
  const mx = Math.max(1e-9, ...rows.map(r => M.get(r.x, r.r) || 0));
  const row = (s) => {
    const v = s.x ? M.get(s.x, s.r) : null;
    return `<div class="inv-drv-row${s.minor ? " minor" : ""}" ${s.x ? invDrvAttrs(s.x) : ""}>${s.label}
      <span class="inv-drv-tr">${zero}${s.noC ? "" : invDrvBar(P(Math.min(s.from, s.to)), Math.abs(s.c) / span * 100, invPtsCls(s.c) || "pos")}</span>${invDrvPts(s.noC ? null : s.c)}
      <span class="inv-drv-tr">${v > 0 ? invDrvBar(0, v / mx * 100, "rk") : ""}</span>
      <span class="inv-drv-v">${s.x ? (v == null ? na() : M.fmt(v, s.x)) : ""}</span></div>`;
  };
  return `<div style="--drv-cols:minmax(150px,1.2fr) minmax(180px,2.2fr) 62px minmax(90px,.8fr) 66px">
    <div class="inv-drv-hd"><span>Holding</span><span>${invColHead("contrib", `Contribution to ${escapeHtml(p)} return, running total`)}</span><span></span><span>${invColHead(INV_RISKS[INV.drvRisk] ? INV.drvRisk : "var", M.label)}</span><span></span></div>
    ${steps.map(row).join("")}
    <div class="inv-drv-row tot"><span>Total</span><span class="inv-drv-tr">${zero}${invDrvBar(P(Math.min(0, total)), Math.abs(total) / span * 100, "tot")}</span>${invDrvPts(total)}<span></span><span></span></div>
    <div class="inv-drv-note">${M.label}: ${M.note}. ${rows.some(r => r.noC) ? "A holding with no contribution figure is left out of the running total." : `Contributions add up to your ${escapeHtml(p)} return exactly.`}</div></div>`;
}

/* Who pays for their risk: each holding's share of all the period's gains and
 * losses over its share of the book's risk, best value first. Shares of the
 * gross, never of the net: the net return can be near zero or negative, and a
 * share of that flips or explodes. */
function invDrvValue(b) {
  const gross = invDrvRows(b).reduce((t, r) => t + Math.abs(r.c), 0) || 1;
  const rows = invDrvRows(b).map(r => {
    const ret = r.c / gross * 100, risk = invOk(r.x.risk_share) ? r.x.risk_share * 100 : null;
    return { ...r, ret, risk, gap: risk == null ? -Infinity : ret - risk };
  }).sort((p, q) => q.gap - p.gap);
  // Only a holding with both figures can be judged for its risk.
  const judged = rows.filter(r => r.risk != null && !r.noC);
  const hi = Math.max(1e-9, ...rows.map(r => Math.max(r.ret, r.risk))), lo = Math.min(0, ...rows.map(r => r.ret)), span = hi - lo;
  const P = (v) => (v - lo) / span * 100, zero = `<span class="z" style="left:${P(0).toFixed(2)}%"></span>`;
  const sum = (a, f) => a.reduce((t, r) => t + f(r), 0), n = Math.min(5, Math.floor(judged.length / 2));
  const best = judged.slice(0, n), worst = judged.slice(-n), pt = (v) => invPct(v, 1, " pts");
  const say = (a) => `<b class="${invPtsCls(sum(a, r => r.c))}">${pt(sum(a, r => r.c))}</b> on <b>${Math.max(0, sum(a, r => r.risk)).toFixed(0)}%</b> of the risk`;
  return `<div style="--drv-cols:minmax(150px,1.3fr) minmax(240px,2.6fr) 62px 54px">
    ${n ? `<p class="inv-drv-sent">Your best ${n} for their risk made ${say(best)}. Your worst ${n} made ${say(worst)}.${INV.period === "1Y" ? "" : " Their risk is last year's, whatever the period above."}</p>` : ""}
    <div class="inv-drv-hd"><span>Holding</span><span><i class="inv-wr-key" style="background:var(--pos)"></i>Share of gains and losses<i class="inv-wr-key r" style="margin-left:14px"></i>Share of risk</span><span class="r">${escapeHtml(INV.period)}</span><span class="r">Risk</span></div>
    ${rows.map(r => `<div class="inv-drv-row" ${invDrvAttrs(r.x)}>${invDrvName(r.x)}
      <span class="inv-drv-two"><span class="inv-drv-tr thin">${zero}${r.noC ? "" : invDrvBar(P(Math.min(0, r.ret)), Math.abs(r.ret) / span * 100, r.c < 0 ? "neg" : "pos")}</span><span class="inv-drv-tr thin">${zero}${r.risk > 0 ? invDrvBar(P(0), r.risk / span * 100, "rk") : ""}</span></span>
      ${invDrvPts(r.noC ? null : r.c)}<span class="inv-drv-v">${invShareText(r.x, true) ?? na()}</span></div>`).join("")}</div>`;
}

/* The whole book at once: risk across, contribution up, bubble by weight. Both
 * axes are square-root scaled so one extreme holding can't flatten the rest. */
function drawInvDrvMap() {
  const host = $("#inv-drv-map");
  if (!host) return;
  const M = invDrvRisk(), all = invDrvRows(INV.book), rows = all.filter(r => !r.noC && M.get(r.x, r.r) != null);
  if (!rows.length) { host.innerHTML = `<div class="inv-calm">No figures yet.</div>`; return; }
  const W = host.clientWidth, H = 560, L = 56, R = 18, T = 16, B = 40;
  const val = (r) => Math.max(0, M.get(r.x, r.r)), root = (v) => Math.sign(v) * Math.sqrt(Math.abs(v));
  const xs = rows.map(val), xMin = Math.min(...xs) * 0.85, xMax = Math.max(...xs) * 1.06 || 1;
  const yMin = Math.min(0, ...rows.map(r => r.c)) * 1.15, yMax = Math.max(0.5, ...rows.map(r => r.c)) * 1.2;
  const X = (v) => L + (root(v) - root(xMin)) / Math.max(1e-9, root(xMax) - root(xMin)) * (W - L - R);
  const Y = (v) => T + (root(yMax) - root(v)) / (root(yMax) - root(yMin)) * (H - T - B);
  const spaced = (ticks, at, gap) => { let last = -1e9; return ticks.filter(t => { const ok = Math.abs(at(t) - last) >= gap; if (ok) last = at(t); return ok; }); };
  const xT = spaced((M.ticks || [5, 10, 15, 20, 30, 40, 50, 60, 70, 80, 90]).filter(v => v > xMin && v < xMax), X, 56);
  const yAll = [0.25, 1, 2, 3, 5, 8, 12, 20, 30, 50, 80, 120, 200];
  const yT = spaced([...yAll.slice().reverse().map(v => v), 0, ...yAll.map(v => -v)].filter(v => v > yMin && v < yMax), Y, 24);
  const med = xs.slice().sort((a, b) => a - b)[xs.length >> 1];
  const top = (f, n) => rows.slice().sort((p, q) => f(q) - f(p)).slice(0, n).map(r => r.x.symbol);
  const named = new Set([...top(r => Math.abs(r.c), 9), ...top(val, 3), ...top(r => r.x.weight, 4)]);
  const placed = [], order = rows.slice().sort((p, q) => q.x.weight - p.x.weight);
  const dots = order.map(r => {
    const rad = 3.5 + Math.sqrt(Math.max(0, r.x.weight)) * 3.2, cx = X(val(r)), cy = Y(r.c);
    let label = "";
    if (named.has(r.x.symbol)) {
      const t = r.x.name.replace(/ (Inc\.?|Corporation|Corp\.?|S\.A\.|S\.E\.|plc|PLC|AG|SE|N\.V\.|Société anonyme|Holdings?|Co\.).*$/i, "").slice(0, 18), tw = t.length * 6.3;
      const box = ([x, y, a]) => { const x0 = a === "start" ? x : a === "end" ? x - tw : x - tw / 2; return [x0, y - 10, x0 + tw, y + 3]; };
      const free = (p) => { const q = box(p); return q[2] < W - 2 && q[0] > L && !placed.some(o => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]); };
      const at = [[cx + rad + 4, cy + 4, "start"], [cx - rad - 4, cy + 4, "end"], [cx, cy - rad - 5, "middle"], [cx, cy + rad + 13, "middle"]].find(free);
      if (at) { placed.push(box(at)); label = `<text class="nm" x="${at[0]}" y="${at[1]}" text-anchor="${at[2]}">${escapeHtml(t)}</text>`; }
    }
    return `<g class="${r.c < 0 ? "neg" : "pos"}" ${invDrvAttrs(r.x)}><circle cx="${cx}" cy="${cy}" r="${rad}"/>${label}</g>`;
  }).join("");
  const missing = all.length - rows.length;
  host.innerHTML = `<svg class="inv-drv-map" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution against ${M.label}">
    ${xT.map(v => `<line class="gl" x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${H - B}"/><text x="${X(v)}" y="${H - B + 16}" text-anchor="middle">${M.fmt(v)}</text>`).join("")}
    ${yT.map(v => `<line class="${v === 0 ? "ax" : "gl"}" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${invSign(v)}${Math.abs(v)}</text>`).join("")}
    <line class="md" x1="${X(med)}" x2="${X(med)}" y1="${T}" y2="${H - B}"/><text x="${X(med) + 6}" y="${H - B - 8}">Median holding</text>
    <text x="${L + 8}" y="${T + 12}">Less risk, more return</text><text x="${W - R}" y="${T + 12}" text-anchor="end">More risk, more return</text>
    <text x="${W - R}" y="${Y(0) + 16}" text-anchor="end">More risk, cost you</text>
    <text x="${L + 8}" y="${H - 8}">${M.label} →</text><text transform="translate(14 ${T + 170}) rotate(-90)">Contribution to ${escapeHtml(INV.period)}, pts →</text>
    ${dots}</svg><div class="inv-drv-note">${M.label}: ${M.note}. Bubble size is the holding's weight.${missing ? ` ${missing} not shown: no figure.` : ""}</div>`;
}

/* The distributions behind the single figures: how far below its high a holding
 * usually sits, and how long each fall took to recover. */
function invDrvDist(b) {
  const rows = invDrvRows(b), recMax = Math.max(252, ...rows.map(r => Math.max(r.r?.recmax || 0, r.r?.open_days || 0)));
  const cLo = Math.min(0, ...rows.map(r => r.c)), cHi = Math.max(1e-9, ...rows.map(r => r.c)), P = (v) => (v - cLo) / (cHi - cLo) * 100;
  const pc = (v) => Math.min(100, Math.abs(v));
  const depth = (d) => `<span class="inv-drv-tr inv-ds"><span class="line" style="left:${pc(d.dd50_pct)}%;width:${pc(d.mdd_pct) - pc(d.dd50_pct)}%"></span><span class="box" style="left:${pc(d.dd50_pct)}%;width:${pc(d.dd95_pct) - pc(d.dd50_pct)}%"></span>${d.now_pct < -0.5 ? `<span class="now" style="left:${pc(d.now_pct)}%"></span>` : ""}</span>`;
  const T = (v) => Math.min(100, v / recMax * 100);
  const back = (d) => `<span class="inv-drv-tr inv-ds">${d.recmax ? `<span class="line" style="left:0;width:${T(d.recmax)}%"></span><span class="box" style="left:${T(d.rec50)}%;width:${Math.max(1, T(d.rec90) - T(d.rec50))}%"></span>` : ""}${d.open_days ? `<span class="open" style="left:${T(d.open_days)}%"></span>` : ""}</span>`;
  const ax = (ticks) => `<span class="inv-drv-axis">${ticks.map(t => `<span>${t}</span>`).join("")}</span>`;
  const proxied = rows.filter(r => r.r?.proxy).length;
  return `<div class="inv-drv-bar"><span class="inv-ds-lg"><span class="inv-ds" style="width:30px;position:relative"><span class="box" style="left:0;width:100%"></span></span>Usual to bad (median to 95th percentile)</span><span class="inv-ds-lg"><span class="inv-ds" style="width:30px;position:relative"><span class="line" style="left:0;width:100%"></span></span>Out to the worst</span><span class="inv-ds-lg"><span class="inv-ds" style="width:12px;position:relative"><span class="now" style="left:50%"></span></span>Today</span><span class="inv-ds-lg"><span class="inv-ds" style="width:12px;position:relative"><span class="open" style="left:50%"></span></span>Still recovering</span></div>
    <div class="inv-drv-dist" style="--drv-cols:minmax(140px,1.15fr) 96px 54px minmax(170px,1.5fr) minmax(170px,1.5fr)">
    <div class="inv-drv-hd"><span>Holding</span><span>${escapeHtml(INV.period)} return</span><span></span><span>How far below its high${ax(["0%", "−50%", "−100%"])}</span><span>Time to recover${ax(["0", invYears(recMax / 2), invYears(recMax)])}</span></div>
    ${rows.map(r => `<div class="inv-drv-row" ${invDrvAttrs(r.x)}>${invDrvName(r.x)}
      <span class="inv-drv-tr"><span class="z" style="left:${P(0).toFixed(2)}%"></span>${r.noC ? "" : invDrvBar(P(Math.min(0, r.c)), Math.abs(r.c) / (cHi - cLo) * 100, r.c < 0 ? "neg" : "pos")}</span>${invDrvPts(r.noC ? null : r.c)}
      ${r.r ? depth(r.r) : "<span></span>"}${r.r ? back(r.r) : "<span></span>"}</div>`).join("")}
    <div class="inv-drv-note">Total return in ${escapeHtml(INV.book.ccy)} over the last 10 years; recovery counts falls of 10% or more.${proxied ? ` ${proxied} short ${proxied === 1 ? "listing is" : "listings are"} extended by the same company on another exchange.` : ""}</div></div>`;
}

/* The Columns menu: every column but the holding's name, ticked when on.
 * Kept per browser (a view preference, like the sort). */
function invColsMenu(anchor) {
  const on = invColsOn();
  const el = invMenuOpen(anchor, "inv-menu-list inv-cols-menu", (e) => {
    const it = e.target.closest("[data-v]");
    if (!it) return;
    on[it.dataset.v] = !on[it.dataset.v];
    try { localStorage.setItem("inv_cols", JSON.stringify(on)); } catch (e2) {}
    invRender();
    const again = $("#inv-page [data-inv-cols]");
    if (again) invColsMenu(again);
  });
  if (!el) return;
  el.innerHTML = INV_COLS.filter(c => !c.fixed).map(c =>
    `<button type="button" role="menuitemcheckbox" aria-checked="${!!on[c.k]}" class="inv-menu-it${on[c.k] ? " on" : ""}" data-v="${c.k}"><i>${on[c.k] ? "✓" : ""}</i><b>${escapeHtml(c.menu || c.label)}</b></button>`).join("");
  invMenuPlace(el, anchor);
}

/* The rail toggles between Attention and Activity (the ledger), the same
 * pill as the Portfolios tab's Table | Chart. */
function invRailHtml(b) {
  const tabs = [["attention", "Attention"], ["activity", "Activity"]].map(([k, l]) =>
    `<button type="button" data-inv-rail="${k}" class="${INV.rail === k ? "active" : ""}" aria-pressed="${INV.rail === k}">${l}</button>`).join("");
  const head = `<div class="inv-rail-head"><span class="pf-contrib-toggle" role="group" aria-label="Rail">${tabs}</span></div>`;
  if (INV.rail === "activity") return head + invActivityHtml(b);
  return head + invAttentionHtml(b);
}

/* The Attention rail (Phase 7; attention.py computes it). Owner's
 * picks, 2026-10-13: grouped by severity ("Needs a look" always shown, "For
 * your information" collapsed after INV_ATT_FOLD), a ✕ per item that holds
 * until the item gets worse, thresholds in Settings → Attention (the gear,
 * and "Change limit" on an item's hover). No boxes: kicker, hairlines. */
const INV_ATT_FOLD = 3;
function invAttentionHtml(b) {
  const a = b.attention || {};
  let html0 = "";
  const kicker = (t, extra = "") => `<div class="section-anchor inv-anchor inv-rail-anchor"><span class="sa-kicker">${t}</span>${extra}</div>`;
  const gear = `<button type="button" class="inv-att-btn" data-inv-att-rules aria-label="Attention settings" data-tip="Change what the rail watches for, and the limits">${GEAR_SVG}</button>`;
  // One joined control (owner's pick from mockups, 2026-11-02); Upcoming has only the second part.
  const tools = (...b) => `<span class="inv-att-tools">${b.join("")}</span>`;
  const full = `<button type="button" class="inv-att-btn blue" data-inv-att-full aria-label="Open Attention full screen" data-tip="Open full screen">${CORNERS_SVG}</button>`;
  // A plan item's ✕ is a menu (Phase 8): dismiss, snooze, or edit the plan.
  const x = (it) => it.plan
    ? `<button type="button" class="x-close inv-att-x" data-inv-att-menu="${escapeHtml(it.key)}" aria-haspopup="menu" aria-label="Dismiss or snooze: ${escapeHtml(it.text)}" data-tip="Dismiss or snooze">${X_SVG}</button>`
    : `<button type="button" class="x-close inv-att-x" data-inv-dismiss="${escapeHtml(it.key)}" data-level="${it.level}" aria-label="Dismiss: ${escapeHtml(it.text)}" data-tip="Dismiss. It comes back if it gets worse.">${X_SVG}</button>`;
  const link = (it) => it.plan
    ? ` <button type="button" class="inv-link inv-att-limit" data-inv-plan-open="${escapeHtml(it.symbols[0])}">Your plan</button>`
    : it.rule ? ` <button type="button" class="inv-link inv-att-limit" data-inv-att-rules="${it.rule}">Change limit</button>` : "";
  const item = (it) => `<div class="inv-rail-item inv-att" data-sev="${it.severity}" data-att-key="${escapeHtml(it.key)}">
      <div class="inv-att-main"><span>${it.ai ? '<span class="inv-att-ai" aria-label="AI">✦</span> ' : ""}${escapeHtml(it.text)}</span>${x(it)}</div>
      <div class="inv-rail-sub">${escapeHtml(it.sub)}${link(it)}</div></div>`;
  if (a.plans_error) html0 = `<div class="inv-rail-item">${escapeHtml(a.plans_error)}. Your plans are paused until it is fixed or removed.</div>`;
  const high = a.high || [], info = a.info || [];
  const warn = (b.warnings || []).map(t => `<div class="inv-rail-item">${escapeHtml(t)}</div>`);
  const divs = invDivsHtml(b);
  const fyi = [...info.map(item), ...warn];
  const more = fyi.length - INV_ATT_FOLD;
  let html = kicker("Attention", tools(gear, full)) + invRecapLineHtml() + html0;
  if (!high.length && !fyi.length && !divs) html += `<div class="inv-calm">Nothing needs you today.</div>`;
  if (high.length) html += `<div class="inv-att-group high">Needs a look</div>` + high.map(item).join("");
  if (fyi.length || divs) {
    html += `<div class="inv-att-group">For your information</div>`
      + (INV.attMore || more <= 0 ? fyi : fyi.slice(0, INV_ATT_FOLD)).join("") + divs;
    if (more > 0) html += `<button type="button" class="inv-link inv-att-more" data-inv-att-more aria-expanded="${!!INV.attMore}">${INV.attMore ? "Show fewer ▴" : `${more} more ▾`}</button>`;
  }
  const days = (a.rules || []).find(r => r.key === "events");
  const up = a.upcoming || [];
  // P6: Upcoming's ⤢ opens the Events view, like Recent events' below it (Attention's keeps Desk).
  const evFull = `<button type="button" class="inv-att-btn blue" data-inv-ev-full aria-label="Open Events full screen" data-tip="Open full screen">${CORNERS_SVG}</button>`;
  html += kicker("Upcoming", tools(evFull));
  if (days && !days.on) html += `<div class="inv-calm">Event dates are switched off.</div>`;
  else if (!up.length) html += `<div class="inv-calm">No earnings or ex-dividend dates in the next ${days ? days.value : 14} days.</div>`;
  else html += up.map(u => `<div class="inv-rail-item inv-att"><div class="inv-att-main"><span>${escapeHtml(`${u.name} ${u.what}`)}</span>${x({ ...u, text: `${u.name} ${u.what}` })}</div><div class="inv-rail-sub">${invDate(u.date)}</div></div>`).join("");
  html += invRecentHtml(b, kicker, tools);
  return html;
}

/* The rail's preferences (dismiss, seen, rules) answer the rail as it now
 * reads. Not invPost: these never touch the book or its load sequence. */
async function invAttPost(path, body) {
  return invSend("attention/" + path, { ccy: FX_QUOTE, ...body });
}
function invAttApply(att) {
  if (booksOther(att)) return;
  // An answer with no page behind it (page: false) carries the rules only:
  // keep the items the rail shows, never blank it.
  if (att && att.page === false && INV.book?.attention) att = { ...INV.book.attention, rules: att.rules };
  if (INV.book && att && att.rules) INV.book = { ...INV.book, attention: att };
  invBadge(att);
  const aside = $("#inv-page .inv-rail");
  if (aside && INV.book && INV.rail === "attention") aside.innerHTML = invRailHtml(INV.book);
  invFullPaint();
}
/* The unread badge on the topbar button (owner, 2026-10-13): a count, red
 * when an unread item is "Needs a look", gray otherwise; opening the page
 * reads them. */
function invBadge(att) {
  const btn = $("#inv-btn");
  if (!btn) return;
  let el = btn.querySelector(".inv-badge");
  // Looking at the page is reading it: no badge there.
  const n = document.body.dataset.page === "investments" ? 0 : att?.unread || 0;
  if (!n) { el?.remove(); return; }
  if (!el) { el = document.createElement("span"); el.className = "inv-badge"; btn.appendChild(el); }
  el.textContent = n > 9 ? "9+" : String(n);
  el.classList.toggle("high", !!att.unread_high);
  el.setAttribute("aria-label", `${n} new in Attention`);
}
/* On the page, what shows is read: mark it seen, then clear the badge.
 * Only what is on screen: not while Activity shows, and not the folded
 * "n more" until it is opened. */
async function invAttSeen() {
  const a = INV.book?.attention;
  if (!a || !a.unread || document.body.dataset.page !== "investments" || INV.book.stale || INV.rail !== "attention") { invBadge(a); return; }
  const info = INV.attMore ? (a.info || []) : (a.info || []).slice(0, INV_ATT_FOLD);
  const items = [...(a.high || []), ...info].map(it => [it.key, it.level]);
  try { invAttApply(await invAttPost("seen", { items })); } catch (e) { /* the badge just stays */ }
}
/* At launch the page may still be computing (a cold start, or the saved
 * page is in another currency): the server says `pending`, and the badge
 * asks again every 10 s for up to two minutes. */
async function invBadgeLoad(tries = 12) {
  let a = null;
  try { a = await (await fetch("/api/investments/attention?ccy=" + encodeURIComponent(FX_QUOTE))).json(); }
  catch (e) { /* no badge */ }
  if (booksOther(a)) return;
  if (INV.book?.attention) return;  // a page load got there first and owns the badge
  invBadge(a);
  if (a?.pending && tries > 1) setTimeout(() => invBadgeLoad(tries - 1), 10000);
}

/* Notifications (Phase 9). The server's scheduler decides what is
 * sent (notify.py, the rail's own rules); the page polls its outbox once a
 * minute while visible, refreshes the badge and the rail when something
 * new went out, and in browser mode only (no native sink) shows a quiet
 * toast. A click on a desktop notification calls invFocusItem. */
const NOTIFY = { seq: null, native: false };
async function notifyPoll() {
  // Hidden, it waits (one call on return), but the cursor is always taken
  // at load: what arrives while the tab is away shows when it comes back.
  if (document.hidden && NOTIFY.seq !== null) return;
  let d;
  try { d = await (await fetch("/api/notifications?since=" + (NOTIFY.seq ?? 0))).json(); } catch (e) { return; }
  NOTIFY.native = !!d.native;
  autoSeen(d.auto);
  const first = NOTIFY.seq === null;
  NOTIFY.seq = d.seq;
  if (first || !d.items?.length) return;  // no backlog of toasts on opening the page
  if (d.items.some(m => m.kind !== "test")) {
    if (document.body.dataset.page === "investments") invLoad();
    else {
      try { invAttApply(await (await fetch("/api/investments/attention?ccy=" + encodeURIComponent(FX_QUOTE))).json()); } catch (e) { /* badge stays */ }
    }
    if (d.items.some(m => m.kind === "recap")) invRecapLoad();
  }
  if (!NOTIFY.native) d.items.slice(-3).forEach(notifyToast);
}
function notifyToast(m) {
  let box = $("#notify-toasts");
  if (!box) { box = document.createElement("div"); box.id = "notify-toasts"; box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
  const t = document.createElement("div");
  t.className = "notify-toast";
  t.dataset.kind = m.kind;
  t.innerHTML = `<div class="notify-kicker">${escapeHtml(m.subtitle || "Convexity")}</div>
    <div class="notify-title">${escapeHtml(m.title)}</div>
    ${m.body ? `<div class="notify-body">${escapeHtml(m.body)}</div>` : ""}
    <div class="notify-actions"><button type="button" class="inv-link" data-open>Open</button></div>
    <button type="button" class="notify-x" aria-label="Close">✕</button>`;
  const close = () => t.remove();
  t.querySelector(".notify-x").onclick = close;
  t.querySelector("[data-open]").onclick = () => { close(); invFocusItem(m.key); };
  box.appendChild(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(close, 20000);
}
/* Land on an item: My Investments, the Attention rail, unfold "n more" when
 * it is folded there, scroll it into view and flash it once. "__rail__"
 * is the rail's top, "__recap__" the weekly recap. */
async function invFocusItem(key) {
  if (document.body.dataset.page !== "investments") $("#inv-btn").click();
  if (INV.loading) { try { await INV.loading; } catch (e) { /* the page shows its own error */ } }
  // The recap is fetched first: a click before the next poll found none yet
  // ("No recap yet") or last week's.
  if (key === "__recap__") { await invRecapLoad(); invRecapOpen(); return; }
  const a = INV.book?.attention;
  if (!a) return;
  INV.rail = "attention";
  const info = a.info || [];
  if (info.findIndex(it => it.key === key) >= INV_ATT_FOLD) INV.attMore = true;
  const aside = $("#inv-page .inv-rail");
  if (!aside) return;
  aside.innerHTML = invRailHtml(INV.book);
  const el = key && key !== "__rail__" ? aside.querySelector(`[data-att-key="${CSS.escape(key)}"]`) : null;
  (el || aside).scrollIntoView({ block: el ? "center" : "start", behavior: "smooth" });
  if (el) { el.classList.add("inv-att-flash"); setTimeout(() => el.classList.remove("inv-att-flash"), 1800); }
  invAttSeen();
}

/* The weekly recap (owner's pick, 2026-10-15: the compact card), from the
 * server's computed page only (notify.build_recap): a dash wherever the
 * page can't say. A line at the top of the rail until it is opened (that
 * part is this viewer's, in localStorage) or the next one replaces it. */
async function invRecapLoad() {
  try {
    const d = await (await fetch("/api/investments/recap")).json();
    if (booksOther(d)) return;
    INV.recap = d.recap || null;
  } catch (e) { return; }
  const aside = $("#inv-page .inv-rail");
  if (aside && INV.book && INV.rail === "attention") aside.innerHTML = invRailHtml(INV.book);
}
function invRecapLineHtml() {
  const r = INV.recap;
  if (!r) return "";
  let seen = null;
  try { seen = localStorage.getItem("recapSeen"); } catch (e) { /* show it */ }
  const age = (Date.now() - new Date(r.week_end + "T12:00:00").getTime()) / 864e5;
  if (seen === r.week_end || age > 7) return "";
  const ret = invOk(r.return_pct) ? ` · <span class="${invCls(r.return_pct)}">${invPct(r.return_pct)}</span>` : "";
  return `<div class="inv-rail-item inv-recap-line"><span>Your week to ${escapeHtml(invDay(r.week_end))}${ret}</span>
    <button type="button" class="inv-link" data-inv-recap>Open</button></div>`;
}
const invDay = (iso) => { const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); };
function invRecapHtml(r) {
  const dash = '<span class="na">—</span>';
  const row = (k, v, sub = "") => `<div class="inv-recap-k">${k}</div><div class="inv-recap-v">${v}${sub ? `<span class="inv-recap-sub">${sub}</span>` : ""}</div>`;
  const pct = (v) => invOk(v) ? `<span class="${invCls(v)}">${invPct(v)}</span>` : dash;
  const pp = invOk(r.return_pct) && invOk(r.bench_pct) ? r.return_pct - r.bench_pct : null;
  const money = (v, ccy) => invOk(v) ? (invSign(v) + (FX_SYMBOL[ccy] || ccy + " ") + Math.round(Math.abs(v)).toLocaleString(NUM_LOCALE)) : dash;
  const mover = (m) => m ? `${escapeHtml(m.name)} ${pct(m.pct)}` : dash;
  const nl = r.needs_look == null ? dash : r.needs_look === 0 ? "Nothing" : `${r.needs_look} item${r.needs_look === 1 ? "" : "s"}`;
  const nxt = (r.next_week || []).length ? r.next_week.slice(0, 4).map(e => `${escapeHtml(e.name)} ${e.what} ${escapeHtml(invDay(e.date))}`).join("<br>")
    + (r.next_week.length > 4 ? `<br><span class="inv-recap-sub">and ${r.next_week.length - 4} more</span>` : "") : "No earnings or ex-dividend dates";
  const dv = r.dividends || {};
  return `<div class="inv-recap-head"><div><div class="sa-kicker">Weekly recap</div>
      <div class="inv-recap-title">Your week to ${escapeHtml(invDay(r.week_end))}</div>
      <div class="inv-recap-sub">${r.partial ? `Since you started, ${escapeHtml(invDay(r.from))}` : `${escapeHtml(invDay(r.from))} close to ${escapeHtml(invDay(r.to))} close`}${r.demo ? " · demo book" : ""}</div></div>
      <button type="button" class="x-close" data-inv-recap-close aria-label="Close">${X_SVG}</button></div>
    <div class="inv-recap-grid">
      ${row("Return", pct(r.return_pct), invOk(r.bench_pct) ? `${escapeHtml(r.bench_label || "Benchmark")} ${invPct(r.bench_pct)}${pp != null ? ` · ${invPct(pp, 1, " pp")}` : ""}` : "")}
      ${row("Gain", invOk(r.gain) ? `<span class="${invCls(r.gain)}">${money(r.gain, r.ccy)}</span>` : dash, "money in and out left out")}
      ${row("Best", mover(r.best))}
      ${row("Worst", mover(r.worst))}
      ${row("Dividends", dv.count ? money(dv.amount, dv.ccy).replace(/^\+/, "") : "None", dv.count ? `${dv.count} received` : "")}
      ${row("Needs a look", nl)}
      ${row("Next week", nxt)}
    </div>
    <div class="inv-recap-foot">From ${yourBook()}'s prices as last computed. A dash means the figure wasn't available for that Friday.</div>`;
}
function invRecapOpen() {
  const r = INV.recap;
  let bg = $("#inv-recap-bg");
  if (!bg) {
    bg = document.createElement("div");
    bg.className = "modal-bg"; bg.id = "inv-recap-bg"; bg.hidden = true;
    bg.innerHTML = `<div class="modal inv-recap" role="dialog" aria-modal="true" aria-label="Your week"></div>`;
    bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-inv-recap-close]")) invRecapClose(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && bg.classList.contains("show")) invRecapClose(); });
    document.body.appendChild(bg);
  }
  bg.querySelector(".inv-recap").innerHTML = r ? invRecapHtml(r)
    : `<div class="inv-recap-head"><div class="inv-recap-title">No recap yet</div><button type="button" class="x-close" data-inv-recap-close aria-label="Close">${X_SVG}</button></div><div class="inv-recap-foot">The first one comes after this Friday's US close.</div>`;
  showOverlay(bg);
  if (r) { try { localStorage.setItem("recapSeen", r.week_end); } catch (e) { /* the line stays */ } }
}
function invRecapClose() {
  if (hideOverlay("#inv-recap-bg")) {
    const aside = $("#inv-page .inv-rail");
    if (aside && INV.book && INV.rail === "attention") aside.innerHTML = invRailHtml(INV.book);
  }
}
window.invFocusItem = invFocusItem;
document.addEventListener("click", (e) => { if (e.target.closest("[data-inv-recap]")) invRecapOpen(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) notifyPoll(); });
