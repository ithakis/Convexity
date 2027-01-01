"use strict";

/* ===========================================================================
 * Portfolio Optimization overlay — Black-Litterman + mean-CVaR
 * --------------------------------------------------------------------------
 * The Optimize button opens a full-screen workspace that traces the mean-CVaR
 * efficient frontier from the active portfolio (expected returns from
 * Black-Litterman, risk from CVaR on daily scenarios), lets the user pick a
 * point along it with a single risk slider, and apply / save the resulting
 * weights as a named preset. Math lives in mpt.py; this code drives the UI and
 * renders the two-canvas chart. Chart axes: X = CVaR on the displayed 30-day
 * FRTB horizon (`cvar30`; the legacy annualized `cvar` is the fallback for
 * pre-1.9 saved runs — see mptCvar), Y = expected return (BL, annualized).
 * Frontier points carry {ret, cvar, var30, cvar30, vol, mdd, cdar, weights}.
 * --------------------------------------------------------------------------- */
const MPT = {
  result: null,        // latest /api/efficient-frontier response
  selectedIdx: 0,      // index into result.frontier for the slider marker
  hoverIdx: null,      // index of frontier point under cursor
  pulseUntil: 0,       // performance.now() time at which the current pulse ends
  pulseKind: null,     // legend key being pulsed (frontier|equal|cap|current)
  pulseRaf: 0,         // rAF id for the active pulse animation loop
  view: null,          // portfolio name this run is bound to
  bounds: {},          // {symbol: {min?, max?}} per-position weight limits (fractions)
  abort: null,         // AbortController for the in-flight streaming run (Cancel)
  busy: false,
  selSet: null,        // a saved weight set picked on the chart (its name), else the frontier point is selected
  hoverSet: null,      // the saved set under the pointer
  _sets: [],           // the sets' marks as drawn: [{n, a, x, y}] (mptDrawSets), for the hit test
};

async function openMptOverlay() {
  if (!DATA.length) return toast("Build a portfolio first.");
  if (!STATE.activeView || STATE.activeView === AD_HOC_KEY) {
    // Ad-hoc tabs still get to optimize, but the runs sidebar + save flows
    // need a named view to attach to. We surface this with a status line.
    document.getElementById("pf-mpt-sub").textContent =
      "Save the portfolio first to keep runs / presets.";
  } else {
    document.getElementById("pf-mpt-sub").textContent =
      STATE.activeView + " · Black-Litterman returns · mean-CVaR frontier";
  }
  // A run belongs to one portfolio: opening on another must not keep showing
  // (and let Apply use) the last portfolio's frontier when this one has no run.
  if (MPT.view !== STATE.activeView && !MPT.busy) mptResetResult();
  MPT.view = STATE.activeView;
  showOverlay("#pf-mpt-bg");
  MPT.bounds = {};                       // start clean each open (mptRestoreLast may repopulate)
  mptRenderBounds();                     // per-position min/max editor for the active holdings
  // Sequence the two async writers of #pf-mpt-rf so the rate is deterministic:
  // restore first (sets lookback + the saved run's rf, if any), then draw the
  // Auto spark for that lookback — passing keepRf so it never clobbers a
  // restored rf. No saved run ⇒ rf falls through to Auto (the requested default).
  const restored = await mptRestoreLast();  // repaint the last saved run, if any
  await mptFetchRfAuto({silent: true, keepRf: restored});
  mptConsSummary();
}
function closeMptOverlay() {
  if (MPT.abort) { try { MPT.abort.abort(); } catch (_) {} MPT.abort = null; }
  hideOverlay("#pf-mpt-bg");
  mptProgressHide();
}

// Compute-budget labels. The budget is spent on 8-core (prange) work: bootstrap
// frontier-stability replicas + the (CVaR, return) cloud. Wall-time targets are
// approximate — data fetch (~1s) is on top and the real ETA comes from the stream.
const MPT_BUDGET_LABEL = {
  light: "Light — ~5s",
  standard: "Standard — ~15s",
  dense: "Dense — ~60s",
};

// What each budget buys, for the Guide's Compute budget card. The numbers
// mirror frontier.py's _BUDGETS / _BOOT_MIN / _BOOT_CAP; change them together.
const MPT_BUDGET_INFO = [
  {name: "Light",    secs: "~5 s",  nf: 24, cloud: "20k", use: "while iterating on bounds, views or the lookback"},
  {name: "Standard", secs: "~15 s", nf: 40, cloud: "40k", use: "the default: a steady band for most portfolios"},
  {name: "Dense",    secs: "~60 s", nf: 60, cloud: "80k", use: "before acting on a result, with 30+ holdings, a 1Y lookback, or when the band looks wide or jagged"},
];
RICH_TIPS["mpt-budget"] = () => `
  <div class="pf-metric-tip" role="tooltip">
    <div class="mt-name">Compute budget</div>
    <table class="mt-table">
      <thead><tr><th></th><th>Time</th><th>Frontier pts</th><th>Cloud pts</th></tr></thead>
      <tbody>${MPT_BUDGET_INFO.map(b => `<tr><th>${b.name}</th><td>${b.secs}</td><td>${b.nf}</td><td>${b.cloud}</td></tr>`).join("")}</tbody>
    </table>
    <div class="mt-desc">The time left after the frontier and cloud goes to <b>bootstrap replicas</b> (at least 24, up to about 8,000): the daily returns are resampled and each frontier point's CVaR recomputed. The CVaR band is the 10th–90th percentile across them, so more replicas give a steadier band. Portfolios with more holdings fit fewer replicas into the same time.</div>
    <div class="mt-desc">The optimisation itself is the same at every budget: same inputs, constraints and solver. A bigger budget buys a finer frontier, a denser cloud and a more reliable band, not a different answer.</div>
    <ul class="mt-list">${MPT_BUDGET_INFO.map(b => `<li><b>${b.name}</b>: ${b.use}.</li>`).join("")}</ul>
    <div class="mt-range">Fetching prices (~1 s) comes on top of these times.</div>
  </div>`;

/* Formula tips for the Optimize side panel (mptRenderSide). Functions, not
   objects, where the text depends on the run: α, the bootstrap count. */
function mptAlpha() { return MPT.result?.params?.alpha || 0.95; }
const MPT_METRIC_INFO = {
  ret: () => ({
    label: "Return, net of trading cost",
    formula: String.raw`\mu_p^{net} = \sum_i w_i\,\mu_i^{BL} - \text{trading cost a year}`,
    desc: "Annual expected return from the Black-Litterman posterior (market-implied returns tilted by the analysts' relative optimism, as far as the trust setting allows), less this portfolio's own trading cost from the backtest below. The frontier ranks portfolios with a quicker cost estimate, so the chart's height can differ slightly from this figure. Cash, when allowed, earns the risk-free rate.",
    range: "A model estimate, not a forecast to bank on: it moves with the trust setting and the views. Use it to compare points along the frontier.",
  }),
  var: () => {
    const a = mptAlpha(), n = Math.max(1, Math.round(1 / (1 - a)));
    return {
      label: `VaR ${Math.round(a * 100)}% (30-day)`,
      formula: String.raw`\text{VaR}_{${Math.round(a * 100)}\%} = -\,q_{${(1 - a).toFixed(2)}}\!\left(r^{10d}\right)\cdot\sqrt{30/10}`,
      desc: `Value-at-Risk: the loss exceeded in only 1 of every ${n} thirty-day periods. The empirical quantile of overlapping 10-day compounded returns over the lookback, scaled to 30 days (FRTB style).`,
      range: "A threshold, not the size of the loss beyond it; CVaR is the average past it. Ask whether you could sit through this loss in a bad month.",
    };
  },
  cvar: () => {
    const a = mptAlpha(), tail = Math.round((1 - a) * 100);
    return {
      label: `CVaR ${Math.round(a * 100)}% (30-day)`,
      formula: String.raw`\text{CVaR}_{${Math.round(a * 100)}\%} = -\,\mathbb{E}\!\left[\,r^{10d} \mid r^{10d} \le -\text{VaR}\,\right]\cdot\sqrt{30/10}`,
      desc: `Conditional VaR (expected shortfall): the average loss in the worst ${tail}% of thirty-day periods, from the same overlapping 10-day windows as VaR. The optimizer minimises CVaR on daily returns; this 30-day figure is for reading.`,
      range: "Always at least VaR. The frontier shows how much expected return each extra point of CVaR buys; the band row below shows how well the history pins it down.",
    };
  },
  "cvar-legacy": () => ({
    label: "CVaR (annualized, legacy run)",
    formula: String.raw`\text{CVaR}_{ann} = \text{CVaR}_{daily}\cdot\sqrt{252}`,
    desc: "This run was saved before 30-day figures existed, so it shows the daily CVaR scaled to a year.",
    range: "Re-run the optimization to get the 30-day VaR and CVaR.",
  }),
  band: () => {
    const nBoot = MPT.result?.meta?.n_boot || 0;
    return {
      label: "CVaR band (bootstrap)",
      formula: String.raw`\left[\,P_{10},\ P_{90}\,\right] \text{ of CVaR over } ${nBoot || "B"} \text{ replicas}`,
      desc: `Sampling uncertainty of the CVaR at this point. The daily returns were resampled ${nBoot ? nBoot.toLocaleString(NUM_LOCALE) + " times" : "repeatedly"} and CVaR recomputed each time; the band's relative width is applied to the 30-day figure.`,
      range: "Narrow: the history pins the tail risk down. Wide: a handful of bad days drive it, so treat the CVaR (and the ranking of nearby points) as rough. A bigger compute budget steadies the band's edges; it does not narrow it.",
    };
  },
  mdd: () => ({
    label: "Max drawdown",
    formula: String.raw`\text{MDD} = \max_t\left(1 - \dfrac{V_t}{\max_{s \le t} V_s}\right)`,
    desc: "The largest peak-to-trough fall of this portfolio's value over the lookback, compounding daily returns at these weights.",
    range: "One path, one number: it depends on which crashes the window contains, so a lookback that starts after a sell-off looks calmer.",
  }),
  cdar: () => ({
    label: "CDaR (95%)",
    formula: String.raw`\text{CDaR}_{95\%} = \text{mean of the worst } 5\% \text{ of daily drawdowns } \left(1 - \tfrac{V_t}{\max_{s \le t} V_s}\right)`,
    desc: "Conditional Drawdown-at-Risk: how far below its running peak the portfolio sits, averaged over its worst 5% of days.",
    range: "Never above max drawdown. Less driven by a single crash, so it is the better read of how deep underwater a bad stretch usually gets.",
  }),
  vol: () => ({
    label: "Volatility (reference)",
    formula: String.raw`\sigma_p = \sqrt{w^{\top} \Sigma\, w}`,
    desc: "Annualized volatility from the covariance model selected above (sample, Ledoit-Wolf or EWMA). Shown for reference: the optimizer does not use it.",
    range: "Treats gains and losses alike and understates fat tails, which is why the frontier is built on CVaR instead.",
  }),
  cash: () => ({
    label: "Invested / cash",
    formula: String.raw`\text{cash} = 1 - \sum_i w_i`,
    desc: "Fully invested is off, so part of the portfolio can sit in cash earning the risk-free rate.",
    range: "Cash usually grows toward the low-risk end of the frontier, where it is the cheapest way to cut CVaR.",
  }),
  cost: () => ({
    label: "Trading cost a year",
    formula: String.raw`1 - \Big(\prod_t (1 - c\,\textstyle\sum_i |\Delta w_{i,t}|)\Big)^{1/\text{years}}`,
    desc: "What rebalancing this portfolio back to its weights on the chosen calendar cost a year over the lookback: its weights drift with prices, each rebalance buys and sells the difference, and every trade pays the cost per trade set under Constraints.",
    range: "Grows with the calendar's frequency, the cost per trade and how differently the holdings move. The expected return above is already net of it.",
  }),
  turnover: () => ({
    label: "Turnover a year",
    formula: String.raw`\tfrac12 \sum_t \sum_i |\Delta w_{i,t}| \,/\, \text{years}`,
    desc: "Half of everything bought and sold a year to keep the weights, from the same drift backtest over the lookback.",
    range: "Buy and hold trades nothing after the start; daily rebalancing of volatile names can trade several times the portfolio a year.",
  }),
  switch: () => ({
    label: "Cost to switch",
    formula: String.raw`c \sum_i |w_i - w_i^{\text{now}}|`,
    desc: "The one-off cost of moving from the portfolio's current weights to this point, at the cost per trade set under Constraints.",
    range: "Paid once, unlike the yearly trading cost; small next to it unless the move is large or the cost per trade high.",
  }),
  views: () => ({
    label: "Analyst views",
    formula: String.raw`\text{views} = \#\{\,i : \text{analyst price target available}\,\}`,
    desc: "Holdings with an analyst price-target view feeding Black-Litterman, out of all active assets, with the analyst-trust setting. A holding without a view keeps its market-implied prior return.",
    range: "Few views or low trust keeps expected returns near the equilibrium prior; high trust lets the analyst targets dominate.",
  }),
  assets: () => ({
    label: "Active assets",
    formula: String.raw`N = \#\{\,i : \text{daily price history over the lookback}\,\}`,
    desc: "Holdings the optimizer used. Dropped holdings had no usable daily price history for the lookback window.",
    range: "A shorter lookback keeps recently listed names; a longer one gives CVaR more tail observations to work with.",
  }),
};
for (const [k, fn] of Object.entries(MPT_METRIC_INFO)) {
  RICH_TIPS["mpt:" + k] = () => { const i = fn(); return metricTipHtml(i.label, i); };
}

function mptSetBudget(value) {
  const root = document.getElementById("pf-mpt-budget");
  if (!root) return;
  const v = MPT_BUDGET_LABEL[value] ? value : "standard";
  root.dataset.value = v;
  const label = root.querySelector(".pf-mpt-select-label");
  if (label) label.textContent = MPT_BUDGET_LABEL[v];
  root.querySelectorAll(".pf-mpt-select-menu li").forEach(li => {
    li.setAttribute("aria-selected", li.dataset.value === v ? "true" : "false");
  });
}

// Read every optimizer control into the request payload. Percentages in the UI
// are sent as fractions. Per-position limits ride along in `bounds`.
function mptGetParams() {
  const lookback = document.querySelector("#pf-mpt-lookback .active")?.dataset.v || "3Y";
  const alpha = Number(document.querySelector("#pf-mpt-alpha .active")?.dataset.v) || 0.95;
  const rf = (Number(document.getElementById("pf-mpt-rf").value) || 0) / 100;
  const fully_invested = (document.querySelector("#pf-mpt-invest .active")?.dataset.v || "full") === "full";
  const cov_model = document.querySelector("#pf-mpt-cov .active")?.dataset.v || "ledoit";
  const haircut = (Number(document.getElementById("pf-mpt-haircut").value) || 0) / 100;
  const budget = document.getElementById("pf-mpt-budget").dataset.value || "standard";
  return {lookback, alpha, rf, fully_invested, cov_model, haircut, budget, bounds: mptGetBounds(), ...tradingPrefs()};
}

/* Segmented pills (lookback, CVaR, risk model, investment) are radiogroups:
   one roving tab stop, ←/→ move and pick. data-v is compared NUMERICALLY when
   both sides are numbers, because a saved run's alpha 0.9 must find the
   "0.90" pill (a string compare left no pill active and the next run silently
   went back to 95%). */
const MPT_SEGS = ["pf-mpt-lookback", "pf-mpt-alpha", "pf-mpt-cov", "pf-mpt-invest"];
function mptSegSet(id, v) {
  const btns = [...document.querySelectorAll(`#${id} button`)];
  const same = (a, b) => String(a) === String(b)
    || (a !== "" && b !== "" && isFinite(+a) && isFinite(+b) && Math.abs(+a - +b) < 1e-9);
  const hit = btns.find(b => same(b.dataset.v, v));
  if (!hit) return false;               // unknown value: keep the current pick
  btns.forEach(b => {
    const on = b === hit;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  return true;
}
function mptSegInit() {
  MPT_SEGS.forEach(id => {
    document.querySelectorAll(`#${id} button`).forEach(b => {
      b.type = "button";
      b.setAttribute("role", "radio");
    });
    const cur = document.querySelector(`#${id} button.active`) || document.querySelector(`#${id} button`);
    if (cur) mptSegSet(id, cur.dataset.v);
  });
}

// Display names for the run's settings (the stale line and the run history).
const MPT_COV_LABEL = {sample: "Sample", ledoit: "Shrunk", ewma: "Recent"};
const MPT_BUDGET_SHORT = {light: "Light", standard: "Standard", dense: "Dense", exhaustive: "Exhaustive"};
const mptRunTrading = (p) => p?.rebalance ? {rebalance: p.rebalance, tc_bps: +p.tc_bps || 0} : {rebalance: "D", tc_bps: 0};
function mptTradingLabel(p) {
  if (!p || !p.rebalance) return "";
  return `${p.rebalance === "N" ? "Buy and hold" : (REBALANCE_LABEL[p.rebalance] || p.rebalance)} · ${+p.tc_bps || 0} bps`;
}

/* What differs between the shown run and the controls now, as
   [{key, was, now}] (empty = up to date). Numbers are compared at the
   precision their control has (rf in 0.01%, trust and CVaR in whole %), so a
   restored "4.50" against a stored 0.045 or "0.90" against 0.9 is not a
   change. A field the run never recorded (an older saved run) is skipped. */
function mptParamsDiffer() {
  const was = MPT.result?.params;
  if (!was) return [];
  const now = mptGetParams();
  const out = [];
  const num = (x, k) => (x == null || !isFinite(+x)) ? null : Math.round(+x * k);
  const add = (key, a, b) => out.push({key, was: a, now: b});
  if (was.lookback != null && String(was.lookback).toUpperCase() !== String(now.lookback).toUpperCase())
    add("lookback", was.lookback, now.lookback);
  if (was.alpha != null && num(was.alpha, 100) !== num(now.alpha, 100))
    add("alpha", `CVaR ${Math.round(was.alpha * 100)}%`, `CVaR ${Math.round(now.alpha * 100)}%`);
  if (was.cov_model != null && was.cov_model !== now.cov_model)
    add("cov", MPT_COV_LABEL[was.cov_model] || was.cov_model, MPT_COV_LABEL[now.cov_model] || now.cov_model);
  if (was.haircut != null && num(was.haircut, 100) !== num(now.haircut, 100))
    add("trust", `${Math.round(was.haircut * 100)}% trust`, `${Math.round(now.haircut * 100)}% trust`);
  if (was.budget != null && was.budget !== now.budget)
    add("budget", MPT_BUDGET_SHORT[was.budget] || was.budget, MPT_BUDGET_SHORT[now.budget] || now.budget);
  if (was.rf != null && num(was.rf, 1e4) !== num(now.rf, 1e4))
    add("rf", `rf ${(was.rf * 100).toFixed(2)}%`, `rf ${(now.rf * 100).toFixed(2)}%`);
  if (was.fully_invested != null && !!was.fully_invested !== !!now.fully_invested)
    add("invest", was.fully_invested ? "fully invested" : "cash allowed", now.fully_invested ? "fully invested" : "cash allowed");
  if (was.bounds && typeof was.bounds === "object") {
    const norm = (b) => JSON.stringify(Object.keys(b || {}).sort().map(s =>
      [s, num(b[s]?.min, 1e4), num(b[s]?.max, 1e4)]).filter(([, lo, hi]) => lo != null || hi != null));
    if (norm(was.bounds) !== norm(now.bounds)) {
      const n = (b) => Object.keys(b || {}).length;
      const lbl = (k) => k ? `${k} limit${k > 1 ? "s" : ""}` : "no limits";
      const a = n(was.bounds), b = n(now.bounds);
      add("bounds", lbl(a), a === b ? "edited limits" : lbl(b));
    }
  }
  // A run saved before 1.28.1 has no trading fields: it was optimised with no
  // cost (daily at 0 bps), but that was never a choice to offer back.
  const wt = mptRunTrading(was);
  if (wt.rebalance !== now.rebalance || num(wt.tc_bps, 100) !== num(now.tc_bps, 100)) {
    add("trading", was.rebalance ? mptTradingLabel(wt) : "no trading costs", mptTradingLabel(now));
    out[out.length - 1].legacy = !was.rebalance;
  }
  if (was.display_ccy && was.display_ccy !== FX_QUOTE) add("ccy", was.display_ccy, FX_QUOTE);
  return out;
}

/* Mark the shown result stale instead of re-running (owner, 2026-10-19): the
   Run button gets a dot and "Run to update", the chart and side panel dim, and
   a line under the tiles says what changed. When the shared rebalancing/cost
   is the difference (a saved run made under another setting), "Use these"
   sets it back; loading a run never changes the shared setting by itself. */
function mptStaleUpdate() {
  const bg = document.getElementById("pf-mpt-bg");
  const line = document.getElementById("pf-mpt-stale");
  if (!bg || !line) return;
  const diffs = (MPT.busy || !MPT.result) ? [] : mptParamsDiffer();
  const stale = diffs.length > 0;
  bg.classList.toggle("is-stale", stale);
  mptRunLabel();
  if (!stale) { line.hidden = true; line.innerHTML = ""; return; }
  const tr = diffs.find(d => d.key === "trading");
  const others = diffs.filter(d => d.key !== "trading");
  const use = tr && !tr.legacy ? ` <button type="button" class="pf-mpt-link" data-mpt-use-trading data-tip="Set rebalancing and trading cost to ${escapeHtml(tr.was)} (shared with the portfolio chart)">Use these</button>` : "";
  line.innerHTML = (!others.length && tr)
    ? `This run used ${escapeHtml(tr.was)}; now ${escapeHtml(tr.now)}.${use ? use + " or run" : " Run"} to update.`
    : `Run used ${escapeHtml(diffs.map(d => d.was).join(", "))}; now ${escapeHtml(diffs.map(d => d.now).join(", "))}. Run to update.${use}`;
  line.hidden = false;
}
// The Run button's label: progress while running, "Run to update" when stale.
function mptRunLabel(text) {
  const run = document.getElementById("pf-mpt-run");
  const lbl = run?.querySelector(".pf-mpt-run-label");
  if (!run || !lbl) return;
  const stale = !MPT.busy && document.getElementById("pf-mpt-bg")?.classList.contains("is-stale");
  run.classList.toggle("is-stale", !!stale);
  if (text && MPT.busy) MPT._runText = text;   // a side-panel repaint mid-run keeps the %
  lbl.textContent = text || (MPT.busy ? (MPT._runText || "Running…") : stale ? "Run to update" : "Run optimization");
}
// Use / Save need a result to act on, and wait while a run is in flight.
function mptSyncActions() {
  const off = !MPT.result || !mptActiveSel() || MPT.busy;
  for (const id of ["pf-mpt-apply", "pf-mpt-save"]) {
    const b = document.getElementById(id);
    if (b) b.disabled = off;
  }
}
// Forget the shown run (opening the optimizer on another portfolio).
function mptResetResult() {
  MPT.result = null;
  MPT.selSet = null; MPT.hoverSet = null; MPT._sets = [];
  MPT.selectedIdx = 0;
  mptClearChart();
  const status = document.getElementById("pf-mpt-status");
  if (status) status.textContent = "Run the optimization to draw the efficient frontier.";
  const slider = document.getElementById("pf-mpt-slider");
  if (slider) slider.disabled = true;
  const readout = document.getElementById("pf-mpt-slider-readout");
  if (readout) readout.textContent = "—";
  for (const id of ["pf-mpt-tiles", "pf-mpt-wlist"]) { const el = document.getElementById(id); if (el) el.innerHTML = ""; }
  const stats = document.getElementById("pf-mpt-stats");
  if (stats) stats.innerHTML = `<span class="k">Run the optimization to see metrics.</span>`;
  mptStaleUpdate();
  mptSyncActions();
}

/* --- Streaming progress bar (real pct + ETA from the NDJSON stream) --- */
function mptProgressShow() {
  const status = document.getElementById("pf-mpt-status");
  if (!status) return;
  status.innerHTML = `
    <div class="mpt-progress" id="mpt-progress">
      <div class="mpt-progress-track"><div class="mpt-progress-fill" style="width:0%"></div></div>
      <div class="mpt-progress-label">
        <span class="mpt-progress-text">Starting…</span>
        <span class="mpt-progress-timer">0%</span>
      </div>
    </div>`;
}
function mptProgressSet(pct, eta, label) {
  const root = document.getElementById("mpt-progress");
  if (!root) return;
  const fill = root.querySelector(".mpt-progress-fill");
  const text = root.querySelector(".mpt-progress-text");
  const timer = root.querySelector(".mpt-progress-timer");
  if (fill) fill.style.width = `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`;
  if (text && label) text.textContent = label;
  if (timer) timer.textContent = `${Math.round(pct)}%` + (eta != null ? ` · ~${Math.round(eta)}s left` : "");
}
function mptProgressHide(state) {
  const root = document.getElementById("mpt-progress");
  if (!root) return;
  if (state === "done" || state === "fail") {
    root.classList.add(state);
    const fill = root.querySelector(".mpt-progress-fill");
    if (fill) fill.style.width = "100%";
  }
}

function mptSetRunning(on) {
  MPT.busy = on;
  MPT._runText = "";
  const run = document.getElementById("pf-mpt-run");
  const cancel = document.getElementById("pf-mpt-cancel");
  if (run) run.disabled = on;
  if (cancel) cancel.hidden = !on;
  // The side panel keeps showing the previous run while this one computes:
  // dimmed and inert, so nobody applies a half-streamed frontier.
  document.getElementById("pf-mpt-side")?.classList.toggle("is-busy", on);
  mptStaleUpdate();
  mptSyncActions();
}

async function mptRun() {
  if (!DATA.length || MPT.busy) return;
  const status = document.getElementById("pf-mpt-status");
  // The run on screen survives until this one finishes: mptStreamFrontier
  // replaces MPT.result mid-stream, so a Cancel or an error puts it back.
  const prev = MPT.result, prevIdx = MPT.selectedIdx;
  MPT.selSet = null; MPT.hoverSet = null;
  mptClearChart();
  const params = mptGetParams();
  mptProgressShow();
  mptSetRunning(true);
  const ac = new AbortController();
  MPT.abort = ac;
  let done = null;
  MPT._streamProj = null;
  MPT._gotFrontier = false;   // did THIS run establish a streaming frontier + cloud?
  try {
    const r = await fetch("/api/efficient-frontier", {
      method: "POST", headers: {"Content-Type": "application/json"}, signal: ac.signal,
      body: JSON.stringify({rows: DATA, display_ccy: FX_QUOTE, ...params,
                            current_weights: weightsForMode(STATE.mode), weight_sets: wcWeightSets()}),
    });
    if (!r.ok || !r.body) {
      let msg = "HTTP " + r.status;
      try { const j = await r.json(); if (j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    // Read the NDJSON stream line-by-line, driving the real progress bar.
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const {value, done: fin} = await reader.read();
      if (fin) break;
      buf += dec.decode(value, {stream: true});
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.type === "progress") {
          mptProgressSet(msg.pct, msg.eta, msg.label);
          if (msg.pct != null && isFinite(msg.pct)) mptRunLabel(`Running ${Math.round(msg.pct)}%`);
        }
        else if (msg.type === "frontier") mptStreamFrontier(msg);
        else if (msg.type === "cloud") mptStreamCloud(msg.points);
        else if (msg.type === "done") done = msg.result;
        else if (msg.type === "error") throw new Error(msg.error || "optimization failed");
      }
    }
    if (!done) throw new Error("stream ended without a result");
    // Merge the final payload but keep the cloud THIS run accumulated from the
    // chunks (done.cloud is intentionally empty to avoid re-shipping 20-80k
    // points). Gate on _gotFrontier, not on MPT.result: without it, a backend
    // that only sent `done` would splice the PREVIOUS run's scatter under the
    // new frontier, since MPT.result still holds the last successful run.
    const cloud = (MPT._gotFrontier && MPT.result?.cloud?.length)
      ? MPT.result.cloud : (done.cloud || []);
    MPT.result = {...done, cloud};
    // Default selection = best reward-per-CVaR point (max (ret-rf)/cvar).
    MPT.selectedIdx = mptBestRewardIdx(MPT.result, params.rf);
    const slider = document.getElementById("pf-mpt-slider");
    slider.disabled = false;
    slider.max = String(Math.max(0, MPT.result.frontier.length - 1));
    slider.value = String(MPT.selectedIdx);
    mptProgressHide("done");
    if (status) status.innerHTML = "";
    // Always finalize on a domain recomputed from the COMPLETE run. The frame the
    // cloud streamed into is only a guess: mptStreamFrontier fixes it from the
    // frontier's own span before a single cloud point exists, and that guess is
    // wrong in both directions — too small and the scatter is clipped flat against
    // the canvas edge (reads as "zoomed in"), too large and the whole plot sits in
    // the corner of a mostly-empty frame. Neither is worth preserving once the real
    // extent is known, and the alternative (keep the guess, verify it) needs a
    // magic "close enough" threshold to decide. The cloud is complete here, so one
    // honest re-measure is both cheaper to reason about and always right; the only
    // cost is a single axis settle at the end of a multi-second run.
    mptRender();
    mptRenderSide();
    // The legend mptRenderSide() just wrote shortens the chart host; re-lock the
    // canvas height so the x-axis isn't left clipped for the life of the run.
    mptSettleChartHeight();
    mptSaveRun({silent: true}).catch(() => {});  // persist onto this portfolio's run history
  } catch (e) {
    mptProgressHide("fail");
    const cancelled = e.name === "AbortError";
    const why = cancelled ? "Optimization cancelled." : `Optimization failed: ${e.message || String(e)}`;
    MPT.result = prev;
    MPT.selectedIdx = prevIdx;
    if (prev && document.getElementById("pf-mpt-bg")?.classList.contains("show")) {
      // Back to the previous run, exactly as it was (chart, slider, panel).
      if (status) status.innerHTML = "";
      const slider = document.getElementById("pf-mpt-slider");
      slider.disabled = false;
      slider.max = String(Math.max(0, (prev.frontier || []).length - 1));
      slider.value = String(prevIdx);
      MPT.busy = false;              // let mptRender's stale check see the restored run
      mptRender();
      toast(`${why} Showing the previous run.`);
    } else if (status) {
      if (!prev) {                   // no earlier run: drop the half-drawn frontier
        mptClearChart();
        const slider = document.getElementById("pf-mpt-slider");
        if (slider) slider.disabled = true;
      }
      status.innerHTML = cancelled
        ? `<div class="pf-mpt-status">Optimization cancelled.</div>`
        : `<div class="pf-mpt-error">${escapeHtml(why)}</div>`;
    }
  } finally {
    MPT.abort = null;
    MPT._streamProj = null;
    MPT._gotFrontier = false;
    mptSetRunning(false);
  }
}

// Streaming: the `frontier` message arrives once the frontier solves (before the
// cloud). Draw axes + frontier + anchors immediately on a domain fixed from the
// frontier (padded right for the cloud) so the scatter can fill into a stable
// frame. The cloud canvas is cleared here (mptComputeProj re-sizes it).
function mptStreamFrontier(msg) {
  MPT._gotFrontier = true;
  MPT.result = {
    symbols: msg.symbols, missing: msg.missing,
    frontier: msg.frontier, min_cvar: msg.min_cvar, max_ret: msg.max_ret,
    anchors: msg.anchors, bl: msg.bl, params: msg.params, meta: msg.meta || {},
    sets: msg.sets, picks: msg.picks, held_out: msg.held_out, stand_ins: msg.stand_ins,
    cloud: [],
  };
  const host = document.getElementById("pf-mpt-chart");
  MPT._streamProj = mptComputeProj(MPT.result, host, {cloudRoom: true});
  const status = document.getElementById("pf-mpt-status");
  if (status) status.innerHTML = "";     // reveal the chart under the status text
  const slider = document.getElementById("pf-mpt-slider");
  if (slider) { slider.disabled = false; slider.max = String(Math.max(0, msg.frontier.length - 1)); }
  MPT.selectedIdx = Math.min(MPT.selectedIdx || 0, Math.max(0, msg.frontier.length - 1));
  mptRenderChart({fixedProj: MPT._streamProj, skipCloud: true});
}

// Streaming: append a cloud chunk to the accumulator and paint it additively.
function mptStreamCloud(points) {
  if (!points || !points.length) return;
  // Only accept chunks belonging to THIS run's frontier — a chunk arriving before
  // the frontier message would otherwise land in the previous run's accumulator.
  if (!MPT._gotFrontier || !MPT.result) return;
  if (!MPT.result.cloud) MPT.result.cloud = [];
  for (let i = 0; i < points.length; i++) MPT.result.cloud.push(points[i]);
  if (MPT._streamProj) mptPaintCloud(points, MPT._streamProj, {append: true});
}

/* --- Per-position weight limits (min/max box, editable per holding) --- */
function mptGetBounds() {
  // Prune empty {} entries so the payload only carries real constraints.
  const out = {};
  for (const [sym, b] of Object.entries(MPT.bounds || {})) {
    const e = {};
    if (b && b.min != null && isFinite(b.min)) e.min = b.min;
    if (b && b.max != null && isFinite(b.max)) e.max = b.max;
    if (Object.keys(e).length) out[sym] = e;
  }
  return out;
}
function mptBoundsSymbols() {
  return (DATA || []).map(r => r.symbol).filter(Boolean);
}
function mptRenderBounds() {
  const grid = document.getElementById("pf-mpt-bounds-grid");
  if (!grid) return;
  const syms = mptBoundsSymbols();
  // Company names come straight off the rendered rows — no extra fetch. Paired
  // with logoImg()'s company logo (or its initials tile), a row is
  // identifiable at a glance instead of being a bare ticker.
  const nameBySym = {};
  for (const r of (DATA || [])) if (r && r.symbol) nameBySym[r.symbol] = r.name || "";
  const cell = (sym, k) => {
    const v = MPT.bounds?.[sym]?.[k];
    const val = v != null && isFinite(v) ? String(Math.round(v * 100)) : "";
    return `<input class="pf-mpt-bnd" type="number" min="0" max="100" step="1" inputmode="numeric"
              data-sym="${escapeHtml(sym)}" data-k="${k}" value="${val}"
              placeholder="${k === "min" ? "0" : "100"}" aria-label="${escapeHtml(sym)} ${k}"/>`;
  };
  grid.innerHTML =
    `<div class="pf-mpt-bnd-row pf-mpt-bnd-head"><span>Position</span><span>Min %</span><span>Max %</span></div>` +
    `<div class="pf-mpt-bnd-row pf-mpt-bnd-all"><span>All positions</span>` +
      `<input class="pf-mpt-bnd" type="number" min="0" max="100" step="1" data-all="min" placeholder="0" aria-label="min for all"/>` +
      `<input class="pf-mpt-bnd" type="number" min="0" max="100" step="1" data-all="max" placeholder="100" aria-label="max for all"/></div>` +
    syms.map(s => {
      const nm = nameBySym[s] || "";
      // Deliberately NO data-mpt-sym here, so mptWireAssetTips is not wired to
      // this grid. Its tooltip fires on every `mousemove`, and each one rebuilds
      // the tip's innerHTML and calls placeTip() (a forced synchronous layout) —
      // with the pointer resting over the list that is one full parse + reflow
      // per frame while scrolling, which is exactly why the grid felt sluggish.
      // The stats it showed also belong to the chart, not to a constraint editor.
      return `<div class="pf-mpt-bnd-row">` +
        `<span class="pf-mpt-bnd-sym">` +
          `${logoImg(s)}<b>${escapeHtml(s)}</b><i>${escapeHtml(nm)}</i>` +
        `</span>${cell(s, "min")}${cell(s, "max")}</div>`;
    }).join("");
}
function mptSetBound(sym, k, pctStr) {
  const b = (MPT.bounds[sym] = MPT.bounds[sym] || {});
  const n = Number(pctStr);
  if (pctStr === "" || !isFinite(n)) delete b[k];
  else b[k] = Math.max(0, Math.min(100, n)) / 100;
  if (!Object.keys(b).length) delete MPT.bounds[sym];
}
function mptResetBounds() {
  MPT.bounds = {};
  mptRenderBounds();
}

function mptClearChart() {
  for (const id of ["pf-mpt-cloud", "pf-mpt-base", "pf-mpt-overlay"]) {
    const cv = document.getElementById(id);
    if (cv) { const ctx = cv.getContext("2d"); ctx && ctx.clearRect(0, 0, cv.width, cv.height); }
  }
  const leg = document.getElementById("pf-mpt-legend"); if (leg) leg.innerHTML = "";
}

/* One settle pass, run after anything that paints the side panel.

   mptRenderSide() populates the legend BELOW the chart, so the chart host ends
   up ~22px shorter than when mptRenderChart() measured and locked it — leaving
   the canvas hanging past its container with the x-axis label (drawn at
   cssH − 6) clipped off the bottom. Re-measure and redraw once when that
   happened. mptRender() calls it directly; the streaming `done` handler gets it
   for free by going through mptRender() too, and the extra pass is a no-op
   re-measure whenever the legend did not actually change the host's height.

   A ResizeObserver would be the reflexive choice and is the wrong one here: its
   delivery is tied to the frame lifecycle, so it is throttled or dropped
   entirely in a backgrounded window (verified — zero callbacks for a real
   1185→735px change), making the correction unreliable exactly when the user
   tabs away and back. This is synchronous and deterministic instead.

   The redraw is a FULL mptRenderChart() with no fixedProj: the cloud is complete
   by now and gets repainted from MPT.result.cloud against the same recomputed
   projection, so chart and scatter cannot disagree. _settling bounds this to a
   single extra pass. */
function mptSettleChartHeight() {
  if (MPT._settling || !MPT.result) return;
  const host = document.getElementById("pf-mpt-chart");
  if (!host) return;
  const h = Math.max(280, Math.floor(host.getBoundingClientRect().height));
  if (MPT._chartH == null || Math.abs(h - MPT._chartH) <= 1) return;
  MPT._settling = true;
  try { mptRenderChart(); } finally { MPT._settling = false; }
}

function mptRender() {
  const d = MPT.result; if (!d) return;
  mptRenderChart();
  mptRenderSide();
  mptSettleChartHeight();
}

// MPT._proj is the shared projection used by every chart draw call and the
// hit-test. Single source of truth — both canvases agree on every coord by
// construction, eliminating the SVG/canvas drift the old 3-layer chart had.

// Display risk accessors. The chart x-axis + all panels show the 30-day
// (10d→30d, FRTB liquidity-horizon) VaR/CVaR loss. `cvar30`/`var30` come from the
// backend; fall back to the legacy annualized `cvar` for pre-1.9 saved runs that
// predate the 30-day fields (they render — a touch high — until the run is redone).
function mptCvar(p)   { return p && p.cvar30 != null ? p.cvar30 : (p ? p.cvar : undefined); }
function mptVar(p)    { return p ? p.var30 : undefined; }
function mptCvarLo(p) { return p && p.cvar30_lo != null ? p.cvar30_lo : (p ? p.cvar_lo : undefined); }
function mptCvarHi(p) { return p && p.cvar30_hi != null ? p.cvar30_hi : (p ? p.cvar_hi : undefined); }
// Format a loss fraction (e.g. 0.12) as "12.0%"; null/NaN → "—".
function mptFmtLoss(v, dp = 1) { return (v == null || !isFinite(v)) ? "—" : (v * 100).toFixed(dp) + "%"; }

// Resize the three canvases identically through one helper so their backing
// stores cannot drift apart. CSS controls the *display* size (width:100% +
// height:var(--mpt-chart-h)); we touch ONLY the backing store. Setting inline
// width/height previously left the canvas stuck at its first measurement
// even when the modal reflowed, causing axis labels to render below the
// chart's visual box.
function mptSizeCanvases(host) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = host.getBoundingClientRect();
  const cssW = Math.max(360, Math.floor(rect.width));
  const cssH = Math.max(280, Math.floor(rect.height));
  MPT._chartH = cssH;
  // Publish the drawn height to CSS so the canvas elements keep it even after the
  // parent shrinks. Without this the CSS box would follow the parent and rescale.
  host.style.setProperty("--mpt-chart-h", cssH + "px");
  const W = Math.floor(cssW * dpr), H = Math.floor(cssH * dpr);
  // NB: setting width/height CLEARS the canvas. The cloud canvas is sized here
  // only when we (re)build the projection — never during a streaming run, so its
  // additively-drawn chunks survive between messages.
  for (const id of ["pf-mpt-cloud", "pf-mpt-base", "pf-mpt-overlay"]) {
    const cv = document.getElementById(id);
    if (!cv) continue;
    cv.width = W; cv.height = H;
  }
  return {cssW, cssH, dpr};
}

// Tick generation — nice rounding by powers of 10.
function mptTicks(lo, hi, n) {
  const span = hi - lo; if (span <= 0) return [lo];
  const step0 = Math.pow(10, Math.floor(Math.log10(span / n)));
  const norm = span / (n * step0);
  const step = step0 * (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1);
  const start = Math.ceil(lo / step) * step;
  const out = []; for (let v = start; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

// Build the chart projection. X = 30-day CVaR, Y = expected return. Normally the
// domain spans cloud + frontier + anchors; during a streaming run we pass
// {cloudRoom:true} to fix the domain from the frontier alone (padded right for the
// incoming cloud) so the axis stays put while the scatter fills in.
function mptComputeProj(d, host, opts = {}) {
  const {cssW, cssH, dpr} = mptSizeCanvases(host);
  const pad = {l: 56, r: 18, t: 18, b: 38};
  let xMax = 0, xMin = Infinity, yMax = -Infinity, yMin = Infinity;
  const consume = (v, r) => {
    if (v == null || !isFinite(v)) return;
    if (v < xMin) xMin = v; if (v > xMax) xMax = v; if (r < yMin) yMin = r; if (r > yMax) yMax = r;
  };
  if (!opts.cloudRoom) (d.cloud || []).forEach(p => consume(p[0], p[1]));
  (d.frontier || []).forEach(p => { consume(mptCvar(p), p.ret); consume(mptCvarLo(p), p.ret); consume(mptCvarHi(p), p.ret); });
  Object.values(d.anchors || {}).forEach(a => a && consume(mptCvar(a), a.ret));
  Object.values(d.sets || {}).forEach(a => a && !a.error && consume(mptCvar(a), a.ret));
  if (!isFinite(xMin)) { xMin = 0; xMax = 0.3; yMin = 0; yMax = 0.2; }
  // Floor the y-domain at the rf that actually produced this frontier (from the
  // run payload), not the live control — the two can differ after a restore.
  //
  // Bounded, though: rf is a reference line, not data, and it must not be
  // allowed to own the frame. A tightly-constrained book (the reported case
  // pinned 80% of the weight, leaving every feasible portfolio between 25% and
  // 29% return) against a 4.5% rf spent ~85% of the height on empty space and
  // squeezed the whole frontier into a sliver at the top. Let rf pull the floor
  // down by at most half the data's own span; past that it just isn't drawn —
  // drawAxes already skips the line when it falls outside the domain. Wide
  // unconstrained runs are unaffected: their span is large enough that rf still
  // sits inside the allowance, exactly as before.
  const rf = Number(d.params?.rf) || 0;
  const ySpanData = (yMax - yMin) || 0.01;
  yMin = Math.max(Math.min(yMin, rf), yMin - ySpanData * 0.5);
  // Streaming: reserve a little x-space to the right for the cloud. Dominated
  // corners (high CVaR, unremarkable return) can sit past the frontier's own
  // max-CVaR point, so some headroom keeps the scatter from painting into the
  // edge while it fills. It stays modest because the cloud is now sampled inside
  // the same box the frontier was solved in, so the two spans are close; the
  // `done` handler re-measures against the finished cloud regardless, making this
  // purely a transient frame rather than the run's final geometry.
  if (opts.cloudRoom) { const span = (xMax - xMin) || 0.01; xMax = xMin + span * 1.25; }
  const dx = (xMax - xMin) * 0.06 || 0.01;
  const dy = (yMax - yMin) * 0.08 || 0.01;
  xMin = Math.max(0, xMin - dx); xMax += dx; yMin -= dy; yMax += dy;
  const xToPx = v => pad.l + (v - xMin) / (xMax - xMin) * (cssW - pad.l - pad.r);
  const yToPx = r => cssH - pad.b - (r - yMin) / (yMax - yMin) * (cssH - pad.t - pad.b);
  return {xMin, xMax, yMin, yMax, pad, cssW, cssH, dpr,
          X: xToPx, Y: yToPx, toPx: (v, r) => [xToPx(v), yToPx(r)]};
}

// Return-gradient color factory (viridis-like) over the projection's y-domain —
// stable across streaming chunks (doesn't shift as new cloud points arrive).
function mptRetColor(proj) {
  const rLo = proj.yMin, rHi = proj.yMax;
  return function (ret) {
    const t = Math.max(0, Math.min(1, (ret - rLo) / Math.max(1e-9, rHi - rLo)));
    const stops = [[68,1,84],[33,144,141],[253,231,37]];
    const i = t * 2, j = Math.floor(i), f = i - j;
    const a = stops[j], b = stops[Math.min(2, j + 1)];
    return `rgb(${Math.round(a[0]+(b[0]-a[0])*f)},${Math.round(a[1]+(b[1]-a[1])*f)},${Math.round(a[2]+(b[2]-a[2])*f)})`;
  };
}

// Paint the cloud onto its own (bottom) canvas. append=false clears first (full
// redraw); append=true adds a streamed chunk without wiping the accumulated dots.
function mptPaintCloud(points, proj, {append} = {append: false}) {
  const cv = document.getElementById("pf-mpt-cloud");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  ctx.setTransform(proj.dpr, 0, 0, proj.dpr, 0, 0);
  if (!append) ctx.clearRect(0, 0, proj.cssW, proj.cssH);
  if (points && points.length) drawCloud(ctx, points, proj, mptRetColor(proj));
}

function mptRenderChart(opts = {}) {
  const d = MPT.result; if (!d) return;
  const host = document.getElementById("pf-mpt-chart");
  // A fixed projection (streaming) keeps the axis stable while the cloud fills;
  // otherwise recompute the domain from the current data (cloud + frontier).
  const proj = opts.fixedProj || mptComputeProj(d, host);
  MPT._proj = proj;
  const {cssW, cssH, dpr} = proj;
  const xToPx = proj.X, yToPx = proj.Y;

  // --- Base canvas: axes + frontier + anchors (cloud lives on its own layer) ---
  const baseCv = document.getElementById("pf-mpt-base");
  const ctx = baseCv.getContext("2d");
  // Reset transform to identity, then scale so every subsequent call is in
  // CSS pixels — the same units as the projection.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  drawAxes(ctx, proj, d);
  drawFrontierAndAnchors(ctx, d, proj);

  // --- Cloud canvas: full redraw unless a streaming run is managing it ---
  if (!opts.skipCloud) mptPaintCloud(d.cloud || [], proj, {append: false});

  // --- Wire interaction on the overlay canvas (top of stack) ---
  const ov = document.getElementById("pf-mpt-overlay");
  // Replace listeners by cloning so we never stack handlers on re-render.
  // NB: cloneNode copies attributes, NOT the bitmap — so the overlay must be
  // painted AFTER this swap, else the selection ring is wiped and only reappears
  // on the next mousemove/slider input.
  const fresh = ov.cloneNode(false);
  ov.parentNode.replaceChild(fresh, ov);
  drawOverlay();   // paint the selection ring onto the *new* overlay canvas
  // Hit-test against the single mean-CVaR frontier. Returns the nearest index.
  function _hitPoint(ev) {
    const r = fresh.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = (ev.clientX - r.left) * (cssW / r.width);
    const py = (ev.clientY - r.top) * (cssH / r.height);
    let best = 0, bestD = Infinity;
    (d.frontier || []).forEach((p, i) => {
      const dxp = xToPx(mptCvar(p)) - px, dyp = yToPx(p.ret) - py;
      const dd = dxp * dxp + dyp * dyp;
      if (dd < bestD) { bestD = dd; best = i; }
    });
    return best;
  }
  const _px = (ev) => {
    const r = fresh.getBoundingClientRect();
    return r.width && r.height ? [(ev.clientX - r.left) * (cssW / r.width), (ev.clientY - r.top) * (cssH / r.height)] : null;
  };
  fresh.addEventListener("click", (ev) => {
    const at = _px(ev), hitSet = at && mptHitSet(at[0], at[1]);
    if (hitSet) { mptSelectSet(hitSet); return; }
    MPT.selSet = null;
    const idx = _hitPoint(ev);
    if (idx == null) return;
    MPT.selectedIdx = idx;
    document.getElementById("pf-mpt-slider").value = String(idx);
    MPT.hoverIdx = null;
    mptHideFrontierTip();
    mptUpdateSelection();
    mptRenderSide();
    // Flash the Apply button so the user knows the point is selected and ready.
    const applyBtn = document.getElementById("pf-mpt-apply");
    if (applyBtn) {
      applyBtn.classList.add("pf-mpt-apply-flash");
      setTimeout(() => applyBtn.classList.remove("pf-mpt-apply-flash"), 600);
    }
  });
  fresh.addEventListener("mousemove", (ev) => {
    const at = _px(ev), hitSet = at && mptHitSet(at[0], at[1]);
    if (hitSet) {
      MPT.hoverIdx = null;
      if (MPT.hoverSet !== hitSet) { MPT.hoverSet = hitSet; mptUpdateSelection(); }
      mptShowSetTip(ev, hitSet);
      return;
    }
    if (MPT.hoverSet) { MPT.hoverSet = null; }
    const idx = _hitPoint(ev);
    if (idx == null) {
      MPT.hoverIdx = null;
      mptUpdateSelection();
      mptHideFrontierTip();
      return;
    }
    MPT.hoverIdx = idx;
    mptUpdateSelection();
    mptShowFrontierTip(ev, idx);
  });
  fresh.addEventListener("mouseleave", () => {
    MPT.hoverIdx = null;
    MPT.hoverSet = null;
    mptUpdateSelection();
    mptHideFrontierTip();
  });

  // --- Legend with marker-shaped swatches. Anchor entries are clickable and
  //     snap the risk slider to the nearest frontier point. ---
  const legend = document.getElementById("pf-mpt-legend");
  const nViewed = d.meta?.n_viewed, nAssets = d.meta?.n_assets;
  const blNote = (nViewed != null && nAssets != null)
    ? `BL: ${nViewed}/${nAssets} assets with analyst views` : "";
  legend.innerHTML = `
    <span data-legend="frontier" data-tip="Highlight the mean-CVaR efficient frontier">${legendSwatch("frontier")}Mean-CVaR frontier</span>
    <span data-legend="equal" data-tip="Jump to the point nearest the equal-weight portfolio">${legendSwatch("equal")}Equal-weight</span>
    <span data-legend="cap" data-tip="Jump to the point nearest the cap-weight portfolio">${legendSwatch("cap")}Cap-weight</span>
    <span data-legend="current" data-tip="Jump to the point nearest the current portfolio">${legendSwatch("current")}Current</span>
    <span class="no-click">${legendSwatch("selected")}Selected</span>
    ${mptSetLegend(d)}
    <span class="no-click" style="margin-left:auto">${(d.cloud || []).length.toLocaleString(NUM_LOCALE)} portfolios · ${d.meta?.n_obs || "?"} daily obs · ${blNote} · ${d.meta?.total_ms || "?"}ms</span>
  `;
  legend.querySelectorAll("span[data-legend]").forEach(el => {
    el.addEventListener("click", () => mptLegendClick(el.dataset.legend));
  });
}

// Default marker: the frontier point with the best reward-per-CVaR,
// argmax (ret - rf)/cvar — the mean-CVaR analogue of the max-Sharpe anchor.
function mptBestRewardIdx(d, rf) {
  const fr = d.frontier || [];
  if (!fr.length) return 0;
  let best = 0, bestR = -Infinity;
  fr.forEach((p, i) => {
    const c = mptCvar(p);
    const r = c > 1e-9 ? (p.ret - rf) / c : -Infinity;
    if (r > bestR) { bestR = r; best = i; }
  });
  return best;
}

// Snap the risk slider to the index nearest (cvar, ret) — used by the legend's
// anchor entries so clicking "Equal-weight" jumps the marker to the closest
// point on the frontier.
function _nearestFrontierIdx(cvar, ret) {
  const d = MPT.result; if (!d || !(d.frontier || []).length) return 0;
  let best = 0, bestD = Infinity;
  d.frontier.forEach((p, i) => {
    const dvx = (mptCvar(p) - cvar), dvy = (p.ret - ret);
    const dd = dvx * dvx + dvy * dvy;
    if (dd < bestD) { bestD = dd; best = i; }
  });
  return best;
}

// Legend click handler — kind → (select point + pulse). Anchor markers snap the
// risk slider to the closest point on the frontier; "frontier" just pulses it.
function mptLegendClick(kind) {
  const d = MPT.result; if (!d) return;
  MPT.selSet = null;
  switch (kind) {
    case "frontier":
      break;
    case "equal":
    case "cap":
    case "current": {
      const a = (d.anchors || {})[kind];
      if (a) {
        MPT.selectedIdx = _nearestFrontierIdx(mptCvar(a), a.ret);
        document.getElementById("pf-mpt-slider").value = String(MPT.selectedIdx);
      }
      break;
    }
  }
  mptPulse(kind);
  mptUpdateSelection();
  mptRenderSide();
}

function mptSetLegend(d) {
  const all = Object.entries(d.sets || {});
  if (!all.length) return "";
  const shown = all.filter(([, a]) => a && !a.error), gone = all.filter(([, a]) => !a || a.error);
  return (shown.length ? `<span class="no-click">${legendSwatch("set")}Saved sets (${shown.length}) · hover for figures, click to select${shown.some(([, a]) => a.partial) ? " · * partly outside this run" : ""}</span>` : "")
    + (gone.length ? `<span class="no-click" data-tip="${escapeHtml(gone.map(([n, a]) => `${n}: ${a?.error || "no figures"}`).join("; "))}">Not on the chart: ${escapeHtml(gone.map(([n]) => n).join(", "))}</span>` : "");
}
function legendSwatch(kind) {
  const c = 'class="lg-swatch"';
  switch (kind) {
    case "frontier":
      return `<svg ${c} viewBox="0 0 14 12"><path d="M1 9 Q7 1 13 4" fill="none" stroke="var(--accent)" stroke-width="2.2"/></svg>`;
    case "equal":
      return `<svg ${c} viewBox="0 0 14 12"><polygon points="7,1 12,6 7,11 2,6" fill="#8b5cf6"/></svg>`;
    case "cap":
      return `<svg ${c} viewBox="0 0 14 12"><polygon points="7,1 12,11 2,11" fill="#06b6d4"/></svg>`;
    case "current":
      return `<svg ${c} viewBox="0 0 14 12"><path d="M2 2 L12 10 M12 2 L2 10" stroke="var(--mpt-current)" stroke-width="2.2"/></svg>`;
    case "set":
      return `<svg ${c} viewBox="0 0 14 12"><circle cx="7" cy="6" r="4.2" fill="var(--text)" stroke="var(--surface-raised)" stroke-width="1.6"/></svg>`;
    case "selected":
      return `<svg ${c} viewBox="0 0 14 12"><circle cx="7" cy="6" r="4.5" fill="none" stroke="var(--accent)" stroke-width="1.8"/><circle cx="7" cy="6" r="1.6" fill="var(--accent)"/></svg>`;
    default:
      return `<span class="lg-dot" style="background:var(--muted)"></span>`;
  }
}

// CSS-variable color resolver: canvas can't read `var(--accent)` directly,
// so look it up against :root once and cache for the current render.
function _mptCssColor(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch (_e) { return fallback; }
}

function drawAxes(ctx, proj, d) {
  const {pad, cssW, cssH, xMin, xMax, yMin, yMax, X, Y} = proj;
  const border = _mptCssColor("--border", "#d0d7de");
  const muted  = _mptCssColor("--muted",  "#6e7781");
  const bgCv   = _mptCssColor("--bg-canvas", "#ffffff");

  // Plot box background (subtle) + border.
  ctx.fillStyle = bgCv;
  ctx.globalAlpha = 0.04;
  ctx.fillRect(pad.l, pad.t, cssW - pad.l - pad.r, cssH - pad.t - pad.b);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = border; ctx.lineWidth = 1;
  ctx.strokeRect(pad.l + 0.5, pad.t + 0.5, cssW - pad.l - pad.r - 1, cssH - pad.t - pad.b - 1);

  const xt = mptTicks(xMin, xMax, 5);
  const yt = mptTicks(yMin, yMax, 5);
  const fmtPct = v => (v * 100).toFixed(v < 0.1 ? 1 : 0) + "%";

  ctx.save();
  ctx.strokeStyle = border; ctx.globalAlpha = 0.45;
  ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
  for (const v of xt) {
    const x = Math.round(X(v)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, cssH - pad.b); ctx.stroke();
  }
  for (const v of yt) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(cssW - pad.r, y); ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = muted;
  ctx.font = "10px ui-sans-serif, -apple-system, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (const v of xt) ctx.fillText(fmtPct(v), X(v), cssH - pad.b + 14);
  ctx.textAlign = "end";
  for (const v of yt) ctx.fillText(fmtPct(v), pad.l - 6, Y(v));

  // Axis titles.
  const aConf = Math.round((d.params?.alpha || 0.95) * 100);
  ctx.font = "11px ui-sans-serif, -apple-system, system-ui, sans-serif";
  ctx.textAlign = "center";
  // Label the axis for what is actually plotted: 30-day loss for current runs,
  // "annualized" for a restored pre-1.9 run whose points predate the cvar30
  // fields (mptCvar falls back to the old annualized value for those).
  const has30 = (d.frontier || []).some(p => p && p.cvar30 != null);
  ctx.fillText(has30 ? `CVaR ${aConf}% · 30-day loss` : `CVaR ${aConf}% (annualized · legacy run)`,
               (cssW - pad.r + pad.l) / 2, cssH - 6);
  ctx.save();
  ctx.translate(14, (cssH - pad.b + pad.t) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText("Expected return — Black-Litterman", 0, 0);
  ctx.restore();

  // rf reference line (horizontal) — the cash return / BL excess baseline. Use
  // the rf that produced this frontier (d.params), coherent with the y-domain.
  const rf = Number(d.params?.rf) || 0;
  const rfY = Math.round(Y(rf)) + 0.5;
  if (rfY > pad.t && rfY < cssH - pad.b) {
    ctx.save();
    ctx.strokeStyle = muted; ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(pad.l, rfY); ctx.lineTo(cssW - pad.r, rfY); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = muted;
    ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    ctx.font = "10px ui-sans-serif, -apple-system, system-ui, sans-serif";
    ctx.fillText(`rf ${(rf * 100).toFixed(2)}%`, pad.l + 6, rfY - 4);
  }
}

// Cloud paint on the base canvas — single fillRect per point. Rows are
// [cvar, ret]; colored by return via the supplied gradient. The caller already
// set ctx transform so we're in CSS pixels; no manual dpr math.
function drawCloud(ctx, cloud, proj, retColor) {
  if (!cloud || !cloud.length) return;
  const {X, Y, pad, cssW, cssH, dpr} = proj;
  ctx.save();
  // Clip to the plot box so cloud dots never escape onto the axes.
  ctx.beginPath();
  ctx.rect(pad.l, pad.t, cssW - pad.l - pad.r, cssH - pad.t - pad.b);
  ctx.clip();
  ctx.globalAlpha = 0.8;
  // Dot side ~1.8 CSS px; bumped slightly on hi-dpi so dots stay visible.
  const r = Math.max(1.2, 1.8 * Math.min(dpr, 1.5));
  for (let i = 0; i < cloud.length; i++) {
    const p = cloud[i];
    const x = X(p[0]), y = Y(p[1]);
    ctx.fillStyle = retColor(p[1]);
    ctx.fillRect(x - r * 0.5, y - r * 0.5, r, r);
  }
  ctx.restore();
}

function drawFrontierAndAnchors(ctx, d, proj) {
  const {X, Y} = proj;
  const accent = _mptCssColor("--accent", "#187aba");
  const fr = d.frontier || [];
  // Bootstrap stability band: at each return level the CVaR ranges [cvar_lo,
  // cvar_hi] across resampled scenario sets. Shade it so the frontier's sampling
  // uncertainty is visible (wider band = noisier estimate at that point).
  const hasBand = fr.length > 1 && mptCvarLo(fr[0]) != null && mptCvarHi(fr[0]) != null;
  if (hasBand) {
    ctx.save();
    ctx.fillStyle = accent; ctx.globalAlpha = 0.14;
    ctx.beginPath();
    fr.forEach((p, i) => { const x = X(mptCvarHi(p)), y = Y(p.ret); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    for (let i = fr.length - 1; i >= 0; i--) ctx.lineTo(X(mptCvarLo(fr[i])), Y(fr[i].ret));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  if (fr.length) {
    ctx.save();
    ctx.strokeStyle = accent; ctx.lineWidth = 2.4;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath();
    fr.forEach((p, i) => {
      const x = X(mptCvar(p)), y = Y(p.ret);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  }
  // Frontier endpoints: min-CVaR (left, conservative) and max-return (right).
  if (d.min_cvar) drawMarker(ctx, "endpoint", X(mptCvar(d.min_cvar)), Y(d.min_cvar.ret));
  if (d.max_ret)  drawMarker(ctx, "endpoint", X(mptCvar(d.max_ret)),  Y(d.max_ret.ret));
  const an = d.anchors || {};
  if (an.equal)   drawMarker(ctx, "equal",   X(mptCvar(an.equal)),   Y(an.equal.ret));
  if (an.cap)     drawMarker(ctx, "cap",     X(mptCvar(an.cap)),     Y(an.cap.ret));
  if (an.current) drawMarker(ctx, "current", X(mptCvar(an.current)), Y(an.current.ret));
  mptDrawSets(ctx, d, proj);
}

/* Phase 4: every saved weight set of the portfolio as a mark (frontier.py
   `sets`, plotted at its own CVaR 30d and return), labelled, the active one
   ringed as "current". A partial set (names outside this run, renormalised)
   gets a dashed ring; a set with no weight inside the run is listed in the
   legend instead. Hover and selection are drawn on the overlay (drawOverlay). */
function mptSetEntries(d, proj) {
  const out = [];
  for (const [n, a] of Object.entries(d.sets || {})) {
    if (!a || a.error || mptCvar(a) == null || a.ret == null) continue;
    out.push({ n, a, x: proj.X(mptCvar(a)), y: proj.Y(a.ret) });
  }
  return out;
}
function mptDrawSets(ctx, d, proj) {
  const E = mptSetEntries(d, proj);
  MPT._sets = E;
  if (!E.length) return;
  const text = _mptCssColor("--text", "#111"), halo = _mptCssColor("--surface-raised", "#fff");
  const muted = _mptCssColor("--muted", "#888"), cur = _mptCssColor("--mpt-current", "#f59e0b");
  const current = MPT.view === STATE.activeView ? activePresetName() : null;
  ctx.save();
  ctx.font = "600 11.5px ui-sans-serif, -apple-system, system-ui, sans-serif";
  // Labels: greedy, top to bottom, the first spot that hits no label and no mark.
  const placed = [], W = proj.cssW;
  for (const e of E.slice().sort((p, q) => p.y - q.y)) {
    e.label = e.n + (e.n === current ? " · current" : "") + (e.a.partial ? " *" : "");
    const tw = ctx.measureText(e.label).width + 4;
    const cands = [[12, 4], [12, -9], [12, 17], [-12 - tw, 4], [-12 - tw, -9], [-12 - tw, 17]];
    let best = cands[0];
    for (const c of cands) {
      const bx = e.x + c[0], by = e.y + c[1] - 10;
      if (bx < proj.pad.l + 2 || bx + tw > W - 4) continue;
      const hitL = placed.some(r => bx < r.x + r.w && bx + tw > r.x && by < r.y + 14 && by + 14 > r.y);
      const hitM = E.some(o => o !== e && o.x > bx - 6 && o.x < bx + tw + 6 && o.y > by - 4 && o.y < by + 18);
      if (!hitL && !hitM) { best = c; break; }
    }
    placed.push({ x: e.x + best[0], y: e.y + best[1] - 10, w: tw });
    e.lx = e.x + best[0]; e.ly = e.y + best[1];
  }
  for (const e of E) {
    if (e.n === current) {
      ctx.strokeStyle = cur; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(e.x, e.y, 10.5, 0, Math.PI * 2); ctx.stroke();
    }
    if (e.a.partial) {
      ctx.save(); ctx.setLineDash([2, 2]); ctx.strokeStyle = muted; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(e.x, e.y, 9, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    ctx.fillStyle = text; ctx.strokeStyle = halo; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(e.x, e.y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "start"; ctx.lineJoin = "round";
  for (const e of E) {
    ctx.strokeStyle = halo; ctx.lineWidth = 3.5; ctx.strokeText(e.label, e.lx, e.ly);
    ctx.fillStyle = text; ctx.fillText(e.label, e.lx, e.ly);
  }
  ctx.restore();
}
/* The saved set under the pointer: within 12 px of its mark. */
function mptHitSet(px, py) {
  let best = null, bestD = 144;
  for (const e of MPT._sets || []) {
    const dd = (e.x - px) ** 2 + (e.y - py) ** 2;
    if (dd < bestD) { bestD = dd; best = e.n; }
  }
  return best;
}
function mptShowSetTip(ev, n) {
  const d = MPT.result, a = d?.sets?.[n];
  if (!a) return;
  const aConf = Math.round((d.params?.alpha || 0.95) * 100), src = presetByName(n)?.source;
  let tip = document.getElementById("pf-mpt-frontier-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "pf-mpt-frontier-tip";
    tip.className = "pf-mpt-frontier-tip";
    document.body.appendChild(tip);
  }
  tip.innerHTML = `<div class="tip-title">${escapeHtml(n)} <span style="font-weight:400;color:var(--muted);font-size:10px">· saved set</span></div>
    <div class="tip-row"><span class="k">Return, net</span><span class="v">${mptFmtLoss(a.ret_net ?? a.ret)}</span></div>
    <div class="tip-row"><span class="k">CVaR ${aConf}% · 30d</span><span class="v neg">${mptFmtLoss(mptCvar(a))}</span></div>
    <div class="tip-row"><span class="k">Volatility</span><span class="v">${mptFmtLoss(a.vol)}</span></div>
    <div class="tip-row"><span class="k">Max drawdown</span><span class="v neg">${mptFmtLoss(a.mdd)}</span></div>
    ${a.partial ? `<div class="tip-sub">${escapeHtml((a.dropped || []).join(", "))} not in this run: the rest renormalised (${Math.round((a.coverage || 0) * 100)}% of the set).</div>` : ""}
    ${src?.kind === "optimizer" && src.rule === "same_risk" ? `<div class="tip-sub">${escapeHtml(SAME_RISK_NOTE)}</div>` : ""}
    <div class="tip-sub">Click to select it</div>`;
  tip.classList.add("show");
  placeTip(tip, {left: ev.clientX, top: ev.clientY, right: ev.clientX, bottom: ev.clientY, width: 0, height: 0},
           {preferred: "above", offset: 14, gap: 8});
}
/* A saved set picked on the chart: the side panel shows its own figures, and
   "Use this set" makes it the active weights (nothing new is saved). */
function mptSelectSet(n) {
  MPT.selSet = n;
  MPT.hoverSet = null;
  mptHideFrontierTip();
  drawOverlay();
  mptRenderSide();
}

function drawMarker(ctx, kind, x, y) {
  ctx.save();
  switch (kind) {
    case "endpoint":
      ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
      break;
    case "equal":
      ctx.fillStyle = "#8b5cf6"; ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.closePath();
      ctx.fill();
      break;
    case "cap":
      ctx.fillStyle = "#06b6d4"; ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x - 6, y + 5); ctx.closePath();
      ctx.fill();
      break;
    case "current":
      // A token, not orange: in Bloomberg the accent (the selected ring) is orange.
      ctx.strokeStyle = _mptCssColor("--mpt-current", "#f59e0b"); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5);
      ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); ctx.stroke();
      break;
  }
  ctx.restore();
}

// Paint just the overlay canvas (selection ring + hover ghost + pulse).
// Cheap — called on slider input, mousemove, and the pulse animation loop;
// the base canvas is untouched.
function drawOverlay() {
  const d = MPT.result; if (!d) return;
  const proj = MPT._proj; if (!proj) return;
  const cv = document.getElementById("pf-mpt-overlay");
  if (!cv) return;
  const {cssW, cssH, dpr, X, Y} = proj;
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const accent = _mptCssColor("--accent", "#187aba");

  // Hover ghost (only when it isn't the same point as the selection).
  if (MPT.hoverIdx != null && MPT.hoverIdx !== MPT.selectedIdx) {
    const hp = d.frontier[MPT.hoverIdx];
    if (hp) {
      const hx = X(mptCvar(hp)), hy = Y(hp.ret);
      ctx.save();
      ctx.strokeStyle = accent; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.6;
      ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = accent; ctx.globalAlpha = 0.8;
      ctx.beginPath(); ctx.arc(hx, hy, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  // A saved set under the pointer grows; a selected one gets the accent ring
  // (and the frontier's own ring steps aside).
  const setAt = (n) => (MPT._sets || []).find(e => e.n === n);
  const hs = MPT.hoverSet && setAt(MPT.hoverSet), ss = MPT.selSet && setAt(MPT.selSet);
  const text = _mptCssColor("--text", "#111"), halo = _mptCssColor("--surface-raised", "#fff");
  for (const e of [hs, ss].filter(Boolean)) {
    ctx.save();
    if (e === ss) { ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(e.x, e.y, 14, 0, Math.PI * 2); ctx.stroke(); }
    ctx.fillStyle = text; ctx.strokeStyle = halo; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(e.x, e.y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  // Active selection ring on the frontier.
  const sel = ss ? null : (d.frontier || [])[MPT.selectedIdx];
  if (sel) {
    const x = X(mptCvar(sel)), y = Y(sel.ret);
    ctx.save();
    ctx.strokeStyle = accent; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // Pulse layer: fades over the pulse window.
  drawPulse(ctx, d, proj, accent);
}

// Pulse animation — fades a highlight ring (or thicker line stroke for the
// frontier/cvar entries) over a 700 ms window. Uses MPT.pulseUntil + MPT.pulseKind.
function drawPulse(ctx, d, proj, accent) {
  const now = performance.now();
  if (!MPT.pulseKind || now >= MPT.pulseUntil) return;
  const PULSE_MS = 700;
  const t = Math.max(0, Math.min(1, (MPT.pulseUntil - now) / PULSE_MS));
  // Ease-out: alpha fades 0.85 → 0; radius grows 6 → 22.
  const alpha = 0.85 * t;
  const radius = 6 + (1 - t) * 16;
  const {X, Y} = proj;
  const kind = MPT.pulseKind;

  const ringAt = (cvar, ret, color) => {
    if (cvar == null || ret == null) return;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.arc(X(cvar), Y(ret), radius, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  };

  switch (kind) {
    case "frontier":
      if (d.frontier && d.frontier.length) {
        ctx.save();
        ctx.strokeStyle = accent; ctx.lineWidth = 5; ctx.globalAlpha = alpha;
        ctx.lineJoin = "round"; ctx.lineCap = "round";
        ctx.beginPath();
        d.frontier.forEach((p, i) => { const x = X(mptCvar(p)), y = Y(p.ret); if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); });
        ctx.stroke();
        ctx.restore();
      }
      break;
    case "equal":
      if (d.anchors?.equal) ringAt(mptCvar(d.anchors.equal), d.anchors.equal.ret, "#8b5cf6");
      break;
    case "cap":
      if (d.anchors?.cap) ringAt(mptCvar(d.anchors.cap), d.anchors.cap.ret, "#06b6d4");
      break;
    case "current":
      if (d.anchors?.current) ringAt(mptCvar(d.anchors.current), d.anchors.current.ret, _mptCssColor("--mpt-current", "#f59e0b"));
      break;
  }

  // Keep the animation running while the pulse hasn't expired.
  if (MPT.pulseRaf) cancelAnimationFrame(MPT.pulseRaf);
  MPT.pulseRaf = requestAnimationFrame(() => { MPT.pulseRaf = 0; drawOverlay(); });
}

// Trigger a pulse on the named legend entry. Called by the legend click
// handler (and by chart clicks if we want visual reinforcement).
function mptPulse(kind) {
  MPT.pulseKind = kind;
  MPT.pulseUntil = performance.now() + 700;
  drawOverlay();
}

// Public name preserved so existing slider/click handlers keep working.
function mptUpdateSelection() { drawOverlay(); }

// Floating tooltip anchored to the cursor while hovering the chart. Shows
// (vol, ret, sharpe) of the nearest frontier point plus its top-3 weights.
// Positioning routes through the unified placeTip() so it never clips off
// the viewport.
function mptShowFrontierTip(ev, idx) {
  const d = MPT.result; if (!d) return;
  const p = d.frontier[idx]; if (!p) return;
  const aConf = Math.round((d.params?.alpha || 0.95) * 100);
  const top = Object.entries(p.weights || {})
    .filter(([_, w]) => w > 1e-4)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  let tip = document.getElementById("pf-mpt-frontier-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "pf-mpt-frontier-tip";
    tip.className = "pf-mpt-frontier-tip";
    document.body.appendChild(tip);
  }
  tip.innerHTML = `
    <div class="tip-title">Frontier point #${idx + 1} / ${d.frontier.length} <span style="font-weight:400;color:var(--muted);font-size:10px">· click to select</span></div>
    <div class="tip-row"><span class="k">Expected return</span><span class="v">${(p.ret * 100).toFixed(2)}%</span></div>
    <div class="tip-row"><span class="k">VaR ${aConf}% (30d)</span><span class="v neg">${mptFmtLoss(mptVar(p))}</span></div>
    <div class="tip-row"><span class="k">CVaR ${aConf}% (30d)</span><span class="v neg">${mptFmtLoss(mptCvar(p))}</span></div>
    <div class="tip-row"><span class="k">Max drawdown</span><span class="v neg">${(p.mdd * 100).toFixed(1)}%</span></div>
    ${top.length ? `<div class="tip-sub">Top weights</div>` + top.map(([s, w]) =>
      `<div class="tip-row"><span class="k">${escapeHtml(s)}</span><span class="v">${(w * 100).toFixed(1)}%</span></div>`
    ).join("") : ""}
  `;
  tip.classList.add("show");
  // Anchor on the cursor and let placeTip pick a side / clamp to viewport.
  placeTip(tip, {left: ev.clientX, top: ev.clientY, right: ev.clientX, bottom: ev.clientY,
                 width: 0, height: 0}, {preferred: "above", offset: 14, gap: 8});
}
function mptHideFrontierTip() {
  const tip = document.getElementById("pf-mpt-frontier-tip");
  if (tip) tip.classList.remove("show");
}

// Pull the currently-selected frontier point — single source of truth for the
// sidebar, apply button, and save flow.
function mptActiveSel() {
  const d = MPT.result; if (!d) return null;
  const set = MPT.selSet && d.sets?.[MPT.selSet];
  if (set && !set.error) return set;
  return (d.frontier || [])[MPT.selectedIdx] || null;
}

function mptRenderSide() {
  const d = MPT.result; if (!d) return;
  const sel = mptActiveSel(); if (!sel) return;
  const bl = d.bl || {};
  const aConf = Math.round((d.params?.alpha || 0.95) * 100);
  const stats = document.getElementById("pf-mpt-stats");
  // Slider readout: expected return / CVaR at the current point.
  const sliderReadout = document.getElementById("pf-mpt-slider-readout");
  if (sliderReadout) {
    sliderReadout.textContent = `${MPT.selSet ? MPT.selSet + ": " : ""}${(sel.ret * 100).toFixed(1)}% ret / ${mptFmtLoss(mptCvar(sel))} CVaR (30d)`;
  }
  const sh = document.getElementById("pf-mpt-sethead"), isSet = !!(MPT.selSet && d.sets?.[MPT.selSet]);
  if (sh) {
    sh.hidden = !isSet;
    const src = isSet ? presetByName(MPT.selSet)?.source : null;
    sh.innerHTML = isSet ? `<b>${escapeHtml(MPT.selSet)}</b><span>Saved weight set${sel.partial ? ` · ${escapeHtml((sel.dropped || []).join(", "))} not in this run, the rest renormalised` : ""}</span>`
      + (src?.kind === "optimizer" && src.rule === "same_risk" ? `<span class="pf-mpt-setnote">${escapeHtml(SAME_RISK_NOTE)}</span>` : "") : "";
  }
  const ap = document.getElementById("pf-mpt-apply"), sv = document.getElementById("pf-mpt-save");
  if (ap) ap.textContent = isSet ? "Use this set" : "Use these weights";
  if (sv) sv.textContent = isSet ? "Open in Weight Center" : "Save as preset…";
  const cash = d.params?.fully_invested === false;
  const invested = Object.values(sel.weights || {}).reduce((a, b) => a + b, 0);
  const lo = mptCvarLo(sel), hi = mptCvarHi(sel);
  const pc = (v, dp = 1) => (v == null || !isFinite(v) ? "—" : (v * 100).toFixed(dp) + "%");
  const costed = sel.cost_ann != null;
  const tile = (k, label, v, cls) => `<div class="pf-mpt-tile" tabindex="0" data-rich-tip="mpt:${k}"><span>${label}</span><b class="${cls || ""}">${v}</b></div>`;
  const row = (k, label, v, cls) => `<span class="k" tabindex="0" data-rich-tip="mpt:${k}">${label}</span><span class="v ${cls || ""}">${v}</span>`;
  const sub = (t) => ` <span class="pf-mpt-subv">${t}</span>`;
  document.getElementById("pf-mpt-tiles").innerHTML =
    // The tile uses this portfolio's own backtested cost (ret_net); the chart
    // keeps `ret`, the figure the frontier was ranked on.
    tile("ret", costed ? "Return, net" : "Expected return", pc(sel.ret_net ?? sel.ret), (sel.ret_net ?? sel.ret) >= 0 ? "pos" : "neg") +
    tile(sel.cvar30 != null ? "cvar" : "cvar-legacy", `CVaR ${aConf}% · 30d`, mptFmtLoss(mptCvar(sel)), "neg") +
    tile("mdd", "Max drawdown", mptFmtLoss(sel.mdd), "neg") +
    tile("cost", "Trading cost", costed ? pc(sel.cost_ann, 2) + "/yr" : "—");
  stats.innerHTML =
    (sel.var30 != null ? row("var", `VaR ${aConf}% (30-day)`, mptFmtLoss(sel.var30, 2), "neg") : "") +
    (lo != null && hi != null ? row("band", "CVaR band (bootstrap)", `${mptFmtLoss(lo)}–${mptFmtLoss(hi)}`) : "") +
    row("cdar", "CDaR (95%)", mptFmtLoss(sel.cdar), "neg") +
    row("vol", "Volatility", pc(sel.vol, 2)) +
    (costed ? row("turnover", "Turnover", `${pc(sel.turnover_ann, 0)}/yr` + sub(d.params?.rebalance ? escapeHtml(REBALANCE_LABEL[d.params.rebalance]) : "")) : "") +
    (costed ? row("switch", "Cost to switch", pc(sel.switch_cost, 2) + sub("from current")) : "") +
    (cash ? row("cash", "Invested / cash", `${(invested * 100).toFixed(0)}% / ${((1 - invested) * 100).toFixed(0)}%`) : "") +
    row("views", "Analyst views", `${(bl.viewed || []).length}/${(d.symbols || []).length}` + (bl.haircut != null ? sub(`@ ${Math.round(bl.haircut * 100)}% trust`) : "")
      + (bl.view_ref && bl.view_ref.ic != null ? sub(`IC ${fmtSig(bl.view_ref.ic, 2)} ${bl.view_ref.ic_source === "measured" ? "measured" : "prior"}`) : "")) +
    row("assets", "Active assets", `${(d.symbols || []).length}` + ((d.missing || []).length ? sub(`(${d.missing.length} dropped)`) : ""));
  // Weights bars (sorted descending; zero-weight rows hidden). Each row's symbol
  // carries a rich hover (mptAssetTip) with the asset's risk/return/analyst stats.
  const wlist = document.getElementById("pf-mpt-wlist");
  const ws = Object.entries(sel.weights || {})
    .filter(([_, w]) => w > 1e-4)
    .sort((a, b) => b[1] - a[1]);
  if (!ws.length) {
    wlist.innerHTML = `<span class="pf-mpt-status">No weights at this point (all cash).</span>`;
  } else {
    const maxW = ws[0][1];
    wlist.innerHTML = ws.map(([sym, w]) => `
      <div class="pf-mpt-wrow">
        <span class="pf-mpt-wsym" data-mpt-sym="${escapeHtml(sym)}">${escapeHtml(sym)}</span>
        <div class="pf-mpt-track"><div class="pf-mpt-fill" style="width:${(w/maxW*100).toFixed(1)}%"></div></div>
        <span class="pf-mpt-val">${(w * 100).toFixed(2)}%</span>
      </div>`).join("");
    mptWireAssetTips(wlist);
  }
  mptStaleUpdate();
  mptSyncActions();
}

// ---- Per-company hover tooltip (Weights list + bounds editor) ---------------
// Rich per-asset context for the Optimize tab: the weight at the selected point,
// realized return (annualized + total over the lookback), 30-day VaR/CVaR, the BL
// posterior return, and the analyst target (mean / upside / range / dispersion).
// Risk/return rows come from the run payload (asset_stats/analyst_detail/bl); when
// there's no run yet (bounds editor before Run) it degrades to the DATA row.
function mptAssetTip(sym) {
  const d = MPT.result;
  const st = d?.asset_stats?.[sym];
  const an = d?.analyst_detail?.[sym];
  const mu = d?.bl?.mu?.[sym];
  const sel = mptActiveSel();
  const w = sel?.weights?.[sym];
  const row = (k, v, cls) => `<div class="tip-row"><span class="k">${k}</span><span class="v${cls ? " " + cls : ""}">${v}</span></div>`;
  const pct = (x, dp = 1) => (x == null || !isFinite(x)) ? "—" : (x * 100).toFixed(dp) + "%";
  const signed = (x, dp = 1) => (x == null || !isFinite(x)) ? "—" : (x >= 0 ? "+" : "") + (x * 100).toFixed(dp) + "%";
  let rows = "";
  if (w != null) rows += row("Weight (selected)", pct(w, 2));
  if (st) {
    rows += row("Return — annualized", signed(st.ret_ann), st.ret_ann >= 0 ? "pos" : "neg");
    rows += row("Return — total (window)", signed(st.ret_total), st.ret_total >= 0 ? "pos" : "neg");
    rows += row("VaR (30-day)", pct(st.var30), "neg");
    rows += row("CVaR (30-day)", pct(st.cvar30), "neg");
  } else {
    // No run yet — fall back to what the holdings row already knows.
    const r = (DATA || []).find(x => x.symbol === sym);
    if (r) {
      if (r.pct_1y != null) rows += row("Return — 1Y", signed(r.pct_1y / 100), r.pct_1y >= 0 ? "pos" : "neg");
      if (r.sector) rows += row("Sector", escapeHtml(r.sector));
    }
    rows += `<div class="tip-sub">Run the optimization for risk stats.</div>`;
  }
  if (mu != null) rows += row("BL posterior return", signed(mu));
  if (an) {
    rows += `<div class="tip-sub">Analyst target</div>`;
    if (an.target_mean != null) rows += row("Mean target", fmtMoney(an.target_mean, an.currency));
    if (an.upside_pct != null) rows += row("Implied upside", signed(an.upside_pct / 100), an.upside_pct >= 0 ? "pos" : "neg");
    if (an.target_low != null && an.target_high != null) {
      rows += row("Range (low–high)", `${fmtMoney(an.target_low, an.currency)}–${fmtMoney(an.target_high, an.currency)}`);
    }
    if (an.disp != null) rows += row("Target dispersion", pct(an.disp) + (an.n_analysts ? ` · ${an.n_analysts} an.` : ""));
    // The view the optimizer actually uses: equilibrium + a small relative tilt
    // (analyst_targets.relative_alpha), not the implied upside above.
    if (an.view_alpha != null) rows += row("View tilt vs equilibrium", signed(an.view_alpha), an.view_alpha >= 0 ? "pos" : "neg");
  }
  return `<div class="tip-title">${escapeHtml(sym)}</div>${rows}`;
}
function mptAssetTipEl() {
  let tip = document.getElementById("pf-mpt-asset-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "pf-mpt-asset-tip";
    tip.className = "pf-mpt-asset-tip";
    document.body.appendChild(tip);
  }
  return tip;
}
function mptShowAssetTip(ev, sym) {
  const tip = mptAssetTipEl();
  tip.innerHTML = mptAssetTip(sym);
  tip.classList.add("show");
  placeTip(tip, {left: ev.clientX, top: ev.clientY, right: ev.clientX, bottom: ev.clientY,
                 width: 0, height: 0}, {preferred: "left", offset: 14, gap: 8});
}
function mptHideAssetTip() {
  const tip = document.getElementById("pf-mpt-asset-tip");
  if (tip) tip.classList.remove("show");
}
// Delegate hover on any element carrying data-mpt-sym within `root`.
function mptWireAssetTips(root) {
  if (!root || root._mptTipsWired) return;
  root._mptTipsWired = true;
  root.addEventListener("mouseover", (ev) => {
    const el = ev.target.closest("[data-mpt-sym]");
    if (el) mptShowAssetTip(ev, el.getAttribute("data-mpt-sym"));
  });
  root.addEventListener("mousemove", (ev) => {
    const el = ev.target.closest("[data-mpt-sym]");
    if (el) mptShowAssetTip(ev, el.getAttribute("data-mpt-sym"));
  });
  root.addEventListener("mouseout", (ev) => {
    const el = ev.target.closest("[data-mpt-sym]");
    if (el && !el.contains(ev.relatedTarget)) mptHideAssetTip();
  });
}

function mptApplyToPortfolio() {
  const d = MPT.result; if (!d) return;
  if (viewIsBook(STATE.activeView)) return toast(booksMany() ? "This portfolio's weights come from what you hold." : "Your real book's weights come from what you hold.");
  if (MPT.selSet && presetByName(MPT.selSet)) {   // a saved set: make it the active one, nothing new
    const n = MPT.selSet;
    closeMptOverlay();
    selectMode(modeId(n));
    toast(`Using “${n}”.`);
    return;
  }
  const sel = mptActiveSel(); if (!sel) return;
  const w = sel.weights || {};
  if (!Object.keys(w).length) { toast("No weights at this point."); return; }
  // Invalidate any stale custom-mode analytics cache before switching.
  const tabMap = currentAnalyticsMap();
  for (const k of Object.keys(tabMap)) {
    if (k.startsWith("custom|")) delete tabMap[k];
  }
  STATE.customWeights = {...w};
  STATE.mode = "custom";
  closeMptOverlay();
  renderModeBar();
  persistActivePreset();
  requestAnalytics({force: true});
  const pt = MPT.selectedIdx + 1;
  const total = (d.frontier || []).length;
  toast(`Applied frontier point ${pt}/${total} — ${(sel.ret * 100).toFixed(1)}% ret, ${mptFmtLoss(mptCvar(sel))} CVaR (30d).`);
}

function mptSaveAsPreset() {
  const d = MPT.result; if (!d) return;
  if (viewIsBook(STATE.activeView)) return toast(booksMany() ? "This portfolio's weights come from what you hold." : "Your real book's weights come from what you hold.");
  if (MPT.selSet && presetByName(MPT.selSet)) {   // "Open in Weight Center", editing that set
    const n = MPT.selSet;
    closeMptOverlay();
    openWeightsPopup({ presetName: n });
    return;
  }
  const sel = mptActiveSel(); if (!sel) return;
  if (!STATE.activeView || STATE.activeView === AD_HOC_KEY) {
    return toast("Save the portfolio first to keep custom weights.");
  }
  const existing = (STATE.weightPresets || []).map(p => p.name);
  const aConf = Math.round((d.params?.alpha || 0.95) * 100);
  const suggested = `Mean-CVaR${aConf} ${d.params.lookback}`;
  showInlinePrompt({
    title: "Save as preset",
    description:
      "Saves the currently selected portfolio (the point on the mean-CVaR frontier under the slider) as a named Custom-Weights configuration under this portfolio. " +
      "Switch between custom configurations from the mode bar to compare strategies side-by-side against Equal-weight and Cap-weight.",
    initial: suggested,
    placeholder: "e.g. Mean-CVaR95 3Y",
    validate(name) {
      if (!name) return "Name required.";
      if (existing.includes(name)) return `"${name}" already exists.`;
      return null;
    },
    onOk: async (name) => {
      try {
        await savePresetServer(name, sel.weights, {setActive: true});
        STATE.mode = modeId(name);
        STATE.customWeights = null;
        closeMptOverlay();
        renderModeBar();
        persistActivePreset();
        requestAnalytics({force: true});
        toast(`Custom weights "${name}" saved.`);
      } catch (e) { toast("Save failed: " + (e.message || e)); }
    },
  });
}

async function mptSaveRun({silent} = {silent: false}) {
  const d = MPT.result; if (!d) return;
  if (viewIsBook(STATE.activeView)) return;  // runs on the book are not kept
  if (!STATE.activeView || STATE.activeView === AD_HOC_KEY) {
    if (!silent) toast("Save the portfolio first.");
    return;
  }
  try {
    const compact = mptCompactRun(d);
    const r = await fetch("/api/mpt-runs", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({view: STATE.activeView, run: compact}),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "save failed");
    if (MPT.result && j.run?.id) MPT.result.id = j.run.id;  // so the new run highlights
    if (!silent) toast("Run saved.");
    mptRefreshRunHistory().catch(() => {});   // reflect the new run in the list
  } catch (e) { if (!silent) toast("Save failed: " + (e.message || e)); }
}

// What a saved run keeps: everything, plus a DOWNSAMPLED cloud (~2.5k of the
// 20-80k points) so a restored run shows a representative scatter without
// bloating the JSON. Phase 4: the saved sets' marks, the picks, the names held
// out and the stand-ins too; the Weight Center's plug reads them from the saved
// run (POST /api/weight-presets/optimized never trusts the request's point).
function mptCompactRun(d) {
  return {
    params: d.params, symbols: d.symbols, missing: d.missing,
    frontier: d.frontier, min_cvar: d.min_cvar, max_ret: d.max_ret,
    anchors: d.anchors, bl: d.bl, meta: d.meta,
    asset_stats: d.asset_stats, analyst_detail: d.analyst_detail,
    sets: d.sets, picks: d.picks, held_out: d.held_out, stand_ins: d.stand_ins,
    cloud: mptDownsampleCloud(d.cloud, 2500),
  };
}
// Evenly subsample the cloud to at most `cap` points (deterministic stride) so
// the persisted run stays small but the restored scatter keeps its shape.
function mptDownsampleCloud(cloud, cap) {
  if (!Array.isArray(cloud) || cloud.length <= cap) return cloud || [];
  const step = cloud.length / cap;
  const out = [];
  for (let i = 0; i < cap; i++) out.push(cloud[Math.floor(i * step)]);
  return out;
}

// ---- Run history (last 3) ---------------------------------------------------
// Compact relative time ("just now", "5m ago", "3h ago", "2d ago", else date).
function mptFmtWhen(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!isFinite(t)) return "";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return Math.round(s / 3600) + "h ago";
  if (s < 7 * 86400) return Math.round(s / 86400) + "d ago";
  return new Date(t).toLocaleDateString();
}
function mptRunParamsLabel(p) {
  if (!p) return "run";
  const parts = [];
  if (p.lookback) parts.push(p.lookback);
  if (p.alpha != null) parts.push(`CVaR ${Math.round(p.alpha * 100)}%`);
  if (p.cov_model) parts.push(MPT_COV_LABEL[p.cov_model] || p.cov_model);
  if (p.budget) parts.push(MPT_BUDGET_SHORT[p.budget] || p.budget);
  if (p.rebalance) parts.push(mptTradingLabel(p));
  return parts.join(" · ");
}
function mptRunHeadline(run) {
  // Headline = the max reward-per-CVaR point's return / 30-day CVaR.
  const rf = Number(run.params?.rf) || 0;
  const idx = mptBestRewardIdx(run, rf);
  const p = (run.frontier || [])[idx];
  if (!p) return "";
  return `${(p.ret * 100).toFixed(1)}% / ${mptFmtLoss(mptCvar(p))}`;
}
function mptRenderRunHistory(runs) {
  const host = document.getElementById("pf-mpt-runs");
  if (!host) return;
  const list = Array.isArray(runs) ? runs.filter(r => r && Array.isArray(r.frontier) && r.frontier.length) : [];
  if (!list.length) { host.innerHTML = ""; return; }
  const curId = MPT.result?.id;
  host.innerHTML = `<div class="pf-mpt-runs-head pf-mpt-kicker">Recent runs</div>` + list.map((run, i) => {
    const active = (run.id && run.id === curId) ? " active" : "";
    const when = mptFmtWhen(run.saved_at);
    return `<button type="button" class="pf-mpt-hist${active}" data-run-idx="${i}">
        <span class="pf-mpt-run-main">
          <span class="pf-mpt-run-params">${escapeHtml(mptRunParamsLabel(run.params))}</span>
          <span class="pf-mpt-run-when">${escapeHtml(when)}</span>
        </span>
        <span class="pf-mpt-run-head">${escapeHtml(mptRunHeadline(run))}</span>
      </button>`;
  }).join("");
  host.querySelectorAll(".pf-mpt-hist").forEach(btn => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.runIdx);
      if (MPT._runs && MPT._runs[idx]) mptLoadRun(MPT._runs[idx]);
    });
  });
}
async function mptRefreshRunHistory() {
  if (!STATE.activeView || STATE.activeView === AD_HOC_KEY) { MPT._runs = []; mptRenderRunHistory([]); return; }
  try {
    const r = await fetch(`/api/mpt-runs?view=${encodeURIComponent(STATE.activeView)}`);
    const j = await r.json();
    MPT._runs = Array.isArray(j.runs) ? j.runs : [];
  } catch (_) { MPT._runs = []; }
  mptRenderRunHistory(MPT._runs);
}
// Load a specific saved run into the chart (reflect its params, repaint).
function mptLoadRun(run) {
  if (!run || !Array.isArray(run.frontier) || !run.frontier.length) return;
  MPT.selSet = null; MPT.hoverSet = null;
  MPT.result = {...run, cloud: run.cloud || []};
  const p = run.params || {};
  // mptSegSet compares numerically (alpha 0.9 finds the "0.90" pill). The
  // shared rebalancing/cost is NOT set from the run: mptStaleUpdate flags the
  // difference and offers "Use these" instead.
  if (p.lookback) mptSegSet("pf-mpt-lookback", p.lookback);
  if (p.alpha != null) mptSegSet("pf-mpt-alpha", p.alpha);
  if (p.fully_invested != null) mptSegSet("pf-mpt-invest", p.fully_invested ? "full" : "cash");
  if (p.cov_model) mptSegSet("pf-mpt-cov", p.cov_model);
  if (p.rf != null) document.getElementById("pf-mpt-rf").value = (p.rf * 100).toFixed(2);
  if (p.haircut != null) mptSetHaircut(Math.round(p.haircut * 100));
  if (p.budget) mptSetBudget(p.budget);
  if (p.bounds && typeof p.bounds === "object") { MPT.bounds = {...p.bounds}; mptRenderBounds(); }
  MPT.selectedIdx = mptBestRewardIdx(MPT.result, p.rf != null ? p.rf : 0.04);
  const slider = document.getElementById("pf-mpt-slider");
  slider.max = String(Math.max(0, (MPT.result.frontier || []).length - 1));
  slider.value = String(MPT.selectedIdx);
  slider.disabled = false;
  const status = document.getElementById("pf-mpt-status");
  if (status) status.innerHTML = "";
  mptRender();
  mptRenderRunHistory(MPT._runs);          // refresh the active-row highlight
  mptConsSummary();
}

// On overlay open: fetch this portfolio's run history (last 3), render the list,
// and restore the most recent run (params + chart). Returns whether a run was
// restored (so the caller can decide whether to keep a restored rf).
async function mptRestoreLast() {
  MPT._runs = [];
  if (!STATE.activeView || STATE.activeView === AD_HOC_KEY) { mptRenderRunHistory([]); return false; }
  try {
    const r = await fetch(`/api/mpt-runs?view=${encodeURIComponent(STATE.activeView)}`);
    const j = await r.json();
    MPT._runs = Array.isArray(j.runs) ? j.runs : (j.last ? [j.last] : []);
  } catch (_) { mptRenderRunHistory([]); return false; }
  const run = MPT._runs[0] || null;
  if (!run || !Array.isArray(run.frontier) || !run.frontier.length) { mptRenderRunHistory(MPT._runs); return false; }
  mptLoadRun(run);                         // reflects params + repaints + renders history
  return true;
}

/* --- MPT overlay wiring --- */
$("#optimize").addEventListener("click", openMptOverlay);
$("#pf-mpt-close").addEventListener("click", closeMptOverlay);
$("#pf-mpt-bg").addEventListener("click", (e) => { if (e.target.id === "pf-mpt-bg") closeMptOverlay(); });
$("#pf-mpt-run").addEventListener("click", mptRun);
$("#pf-mpt-apply").addEventListener("click", mptApplyToPortfolio);
$("#pf-mpt-save").addEventListener("click", mptSaveAsPreset);
$("#pf-mpt-info")?.addEventListener("click", openMptInfo);
$("#pf-mpt-info-close")?.addEventListener("click", closeMptInfo);
$("#pf-mpt-info-bg")?.addEventListener("click", (e) => { if (e.target.id === "pf-mpt-info-bg") closeMptInfo(); });

// Slider — coalesce rapid input events through requestAnimationFrame so we
// repaint the dynamic marker + sidebar at display rate, never more. The
// static cloud/frontier layers are NOT touched here, so this stays fast
// even with 1M cloud points.
let _mptSliderFrame = 0;
$("#pf-mpt-slider").addEventListener("input", (e) => {
  MPT.selectedIdx = Number(e.target.value) || 0;
  MPT.selSet = null;
  MPT.hoverIdx = null;
  if (_mptSliderFrame) return;
  _mptSliderFrame = requestAnimationFrame(() => {
    _mptSliderFrame = 0;
    mptUpdateSelection();
    mptRenderSide();
  });
});

// Segmented single-select controls (radiogroups): a click picks; ←/→ (and
// ↑/↓) move the pick and the focus. No control re-runs by itself, not even the
// CVaR level (owner, 2026-10-19): a change marks the result stale
// (mptStaleUpdate, via the delegated listeners below) and Run updates it.
mptSegInit();
MPT_SEGS.forEach(id => {
  const group = document.getElementById(id);
  if (!group) return;
  group.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (b && group.contains(b)) mptSegSet(id, b.dataset.v);
  });
  group.addEventListener("keydown", (e) => {
    const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    if (!step) return;
    e.preventDefault();
    const btns = [...group.querySelectorAll("button[data-v]")];
    const i = Math.max(0, btns.findIndex(b => b.classList.contains("active")));
    const next = btns[(i + step + btns.length) % btns.length];
    next.click();                       // same path as a pointer pick
    next.focus();
  });
});

// Cancel the in-flight streaming run (aborts fetch ⇒ server stops the 8-core work).
document.getElementById("pf-mpt-cancel")?.addEventListener("click", () => {
  if (MPT.abort) { try { MPT.abort.abort(); } catch (_) {} }
});

/* Constraints sheet (over the optimizer): cash, the shared rebalancing and
   cost, the risk-free rate and the per-position limits. It floats over the
   workspace, so the chart never changes size when it opens. */
function mptConsSummary() {
  const el = document.getElementById("pf-mpt-cons-sum");
  if (!el) return;
  const n = Object.keys(mptGetBounds() || {}).length;
  const cash = (document.querySelector("#pf-mpt-invest .active")?.dataset.v || "full") === "cash";
  el.textContent = [tradingLabel(), n ? `${n} limit${n > 1 ? "s" : ""}` : "", cash ? "cash" : ""].filter(Boolean).join(" · ");
  // tradingSet calls this on every change of the shared rebalancing/cost, so it
  // is also the optimizer's hook for flagging the shown run as stale.
  mptStaleUpdate();
}
// Focus moves into the sheet on open, Tab cycles inside it, and closing
// returns focus to the Constraints chip.
const MPT_FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
function openMptCons() {
  mptRenderBounds();
  tradingControlsRender(document.getElementById("pf-mpt-trading"));
  if (!showOverlay("#pf-mpt-cons-bg")) return;
  const first = document.querySelector("#pf-mpt-invest button.active") || document.querySelector("#pf-mpt-cons-bg " + "button");
  first?.focus();
}
function closeMptCons() {
  if (!hideOverlay("#pf-mpt-cons-bg")) return;
  mptConsSummary();
  document.getElementById("pf-mpt-cons-btn")?.focus();
}
document.getElementById("pf-mpt-cons-bg")?.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const items = [...document.querySelectorAll(`#pf-mpt-cons-bg .pf-mpt-cons :is(${MPT_FOCUSABLE})`)]
    .filter(el => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !items.includes(document.activeElement))) { e.preventDefault(); first.focus(); }
});
document.getElementById("pf-mpt-cons-btn")?.addEventListener("click", openMptCons);
document.getElementById("pf-mpt-cons-close")?.addEventListener("click", closeMptCons);
document.getElementById("pf-mpt-cons-done")?.addEventListener("click", closeMptCons);
document.getElementById("pf-mpt-cons-bg")?.addEventListener("click", (e) => { if (e.target.id === "pf-mpt-cons-bg") closeMptCons(); });
document.getElementById("pf-mpt-bounds-reset")?.addEventListener("click", mptResetBounds);
const _mptBoundsGrid = document.getElementById("pf-mpt-bounds-grid");
_mptBoundsGrid?.addEventListener("input", (e) => {
  const t = e.target;
  if (t.classList?.contains("pf-mpt-bnd") && t.dataset.sym) mptSetBound(t.dataset.sym, t.dataset.k, t.value);
});
/* Click a cell → the number is immediately selected, so typing replaces it
   instead of appending to it. Spreadsheet behaviour: the common action on a
   limit that already reads 25 is "make it 40", not "make it 254".

   `focusin` (not `click`) is the right hook: it fires once per gaining focus,
   so it covers keyboard Tab as well, and it does NOT re-fire when clicking
   again inside an already-focused cell — which would otherwise wipe out a
   deliberate caret placement or drag-selection mid-edit. The rAF defer is
   needed because the browser sets the caret from the click position *after*
   focus, and would undo a select() called synchronously here. */
_mptBoundsGrid?.addEventListener("focusin", (e) => {
  const t = e.target;
  if (!t.classList?.contains("pf-mpt-bnd")) return;
  requestAnimationFrame(() => { if (document.activeElement === t) t.select(); });
});
_mptBoundsGrid?.addEventListener("change", (e) => {
  const t = e.target;
  if (t.classList?.contains("pf-mpt-bnd") && t.dataset.all) {   // "All positions" → broadcast
    const k = t.dataset.all;
    mptBoundsSymbols().forEach(s => mptSetBound(s, k, t.value));
    mptRenderBounds();
  }
});

// Analyst-trust dial: live percentage label.
function mptSetHaircut(pct) {
  const slider = document.getElementById("pf-mpt-haircut");
  const label = document.getElementById("pf-mpt-haircut-val");
  if (slider) slider.value = String(pct);
  if (label) label.textContent = `${pct}%`;
}
document.getElementById("pf-mpt-haircut")?.addEventListener("input", (e) => {
  const label = document.getElementById("pf-mpt-haircut-val");
  if (label) label.textContent = `${Number(e.target.value) || 0}%`;
});

// --- Custom Compute Budget dropdown ---
(function wireMptBudget() {
  const root = document.getElementById("pf-mpt-budget");
  if (!root) return;
  const menu = root.querySelector(".pf-mpt-select-menu");
  const open = () => { menu.hidden = false; root.classList.add("open"); root.setAttribute("aria-expanded", "true"); };
  const close = () => { menu.hidden = true; root.classList.remove("open"); root.setAttribute("aria-expanded", "false"); };
  root.addEventListener("click", (e) => {
    if (e.target.tagName === "LI") {
      mptSetBudget(e.target.dataset.value);
      close();
      return;
    }
    menu.hidden ? open() : close();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); menu.hidden ? open() : close(); }
    // An open menu eats Esc: without stopPropagation the document handler
    // below closed the whole optimizer along with it.
    else if (e.key === "Escape" && !menu.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
  });
  document.addEventListener("click", (e) => {
    if (!root.contains(e.target)) close();
  });
})();

// --- Risk-free "Auto" pill + inline sparkline ---
// Holds the most-recent fetched series so the hover crosshair can re-derive
// per-pixel data without refetching.
const _RF_SPARK = { series: null, meta: null, lookback: null };
async function mptFetchRfAuto({silent, keepRf} = {silent: false, keepRf: false}) {
  const btn = document.getElementById("pf-mpt-rf-auto");
  const input = document.getElementById("pf-mpt-rf");
  const spark = document.getElementById("pf-mpt-rf-spark");
  if (!btn || !input || !spark) return;
  const lookback = document.querySelector("#pf-mpt-lookback .active")?.dataset.v || "3Y";
  btn.classList.add("busy");
  try {
    const r = await fetch(`/api/risk-free-history?ccy=${encodeURIComponent(FX_QUOTE)}&lookback=${encodeURIComponent(lookback)}`);
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || ("HTTP " + r.status));
    // keepRf: draw the spark for the current lookback but leave the rf field as
    // a restored saved run set it (don't overwrite with the Auto mean).
    if (!keepRf && j.mean_pct != null && isFinite(j.mean_pct)) {
      input.value = Number(j.mean_pct).toFixed(2);
    }
    const series = (j.series || []).filter(p => isFinite(p[1]));
    if (series.length >= 2) {
      _RF_SPARK.series = series; _RF_SPARK.meta = j; _RF_SPARK.lookback = lookback;
      mptDrawRfSpark();
      // Tooltip content is rendered live by the hover handler from _RF_SPARK.
    } else {
      _RF_SPARK.series = null; _RF_SPARK.meta = null;
      spark.classList.remove("show");
      spark.innerHTML = "";
    }
    if (!silent && j.mean_pct == null) toast("No risk-free data available for " + FX_QUOTE + ".");
  } catch (e) {
    if (!silent) toast("Risk-free fetch failed: " + (e.message || e));
  } finally {
    btn.classList.remove("busy");
  }
}

// Draws the polished sparkline: filled area + line + dashed mean baseline +
// latest-value dot. The numeric label lives in the input + hover tooltip.
function mptDrawRfSpark() {
  const spark = document.getElementById("pf-mpt-rf-spark");
  if (!spark || !_RF_SPARK.series) return;
  const series = _RF_SPARK.series;
  const meta = _RF_SPARK.meta || {};
  const vals = series.map(p => p[1]);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = Math.max(1e-9, hi - lo);
  // viewBox = 200 x 36, with 3px top/bottom padding and a tiny right margin
  // for the latest-value dot — no in-SVG percent label anymore.
  const W = 200, H = 36, padY = 3, padR = 4;
  const usableW = W - padR - 2;
  const usableH = H - 2 * padY;
  const xs = series.map((_, i) => 2 + (i / (series.length - 1)) * usableW);
  const ys = series.map(p => H - padY - ((p[1] - lo) / span) * usableH);
  const linePts = xs.map((x, i) => `${x.toFixed(2)},${ys[i].toFixed(2)}`).join(" ");
  const areaPts = `${xs[0].toFixed(2)},${(H - padY).toFixed(2)} ${linePts} ${xs[xs.length-1].toFixed(2)},${(H - padY).toFixed(2)}`;
  const mean = meta.mean_pct != null ? meta.mean_pct : (vals.reduce((a, b) => a + b, 0) / vals.length);
  const meanY = H - padY - ((mean - lo) / span) * usableH;
  const lastX = xs[xs.length - 1], lastY = ys[ys.length - 1];
  spark.innerHTML = `
    <polygon class="rfs-area" points="${areaPts}"/>
    <line class="rfs-base" x1="2" y1="${meanY.toFixed(2)}" x2="${(W - padR).toFixed(2)}" y2="${meanY.toFixed(2)}"/>
    <polyline class="rfs-line" points="${linePts}"/>
    <line class="rfs-cross" id="rfs-cross-line" x1="0" y1="${padY}" x2="0" y2="${H - padY}"/>
    <circle class="rfs-dot" cx="${lastX.toFixed(2)}" cy="${lastY.toFixed(2)}" r="2.4"/>
  `;
  spark.classList.add("show");
}

function _rfLookbackLabel(lb) {
  if (!lb) return "lookback";
  const m = String(lb).match(/^(\d+)\s*Y/i);
  return m ? `${m[1]} Y` : String(lb);
}

// Hover crosshair + rich card. The card matches the data-tip aesthetic but
// supports multi-line content and follows the cursor.
(function wireRfSparkHover() {
  const wrap = document.getElementById("pf-mpt-rf-spark-wrap");
  const spark = document.getElementById("pf-mpt-rf-spark");
  const tip = document.getElementById("pf-mpt-rf-spark-tip");
  if (!wrap || !spark || !tip) return;
  wrap.addEventListener("mousemove", (e) => {
    if (!_RF_SPARK.series || _RF_SPARK.series.length < 2) return;
    const series = _RF_SPARK.series;
    const meta = _RF_SPARK.meta || {};
    const rect = wrap.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const frac = Math.max(0, Math.min(1, px / rect.width));
    const idx = Math.round(frac * (series.length - 1));
    const pt = series[idx];
    const date = (pt[0] || "").slice(0, 10);
    const val = Number(pt[1]);
    const vals = series.map(p => p[1]);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const mean = meta.mean_pct != null ? meta.mean_pct : (vals.reduce((a, b) => a + b, 0) / vals.length);
    const cur = meta.current_pct != null ? meta.current_pct : vals[vals.length - 1];
    const ticker = meta.ticker || "rf";
    const lbLabel = _rfLookbackLabel(_RF_SPARK.lookback);
    const note = meta.source_note ? `<div class="tip-note">${escapeHtml(meta.source_note)}</div>` : "";
    tip.innerHTML = `
      <div class="tip-title">${escapeHtml(ticker)} · risk-free proxy</div>
      <div class="tip-sub">Annualized yield used as the Sharpe / tangency baseline.</div>
      <div class="tip-row"><span class="k">Hover ${escapeHtml(date)}</span><span class="v">${val.toFixed(2)}%</span></div>
      <div class="tip-row"><span class="k">Current</span><span class="v">${cur != null ? cur.toFixed(2) + "%" : "—"}</span></div>
      <div class="tip-row"><span class="k">Mean (${escapeHtml(lbLabel)})</span><span class="v">${mean != null ? mean.toFixed(2) + "%" : "—"}</span></div>
      <div class="tip-row"><span class="k">Range</span><span class="v">${lo.toFixed(2)} – ${hi.toFixed(2)}%</span></div>
      ${note}
    `;
    tip.style.left = px + "px";
    tip.style.top = wrap.clientHeight + "px";
    tip.classList.add("show");
    // Move crosshair on the SVG (viewBox coords)
    const line = document.getElementById("rfs-cross-line");
    if (line) {
      const W = 200, padR = 4;
      const x = 2 + frac * (W - padR - 2);
      line.setAttribute("x1", x.toFixed(2));
      line.setAttribute("x2", x.toFixed(2));
      line.classList.add("show");
    }
  });
  wrap.addEventListener("mouseleave", () => {
    tip.classList.remove("show");
    const line = document.getElementById("rfs-cross-line");
    if (line) line.classList.remove("show");
  });
})();

document.getElementById("pf-mpt-rf-auto")?.addEventListener("click", () => mptFetchRfAuto({silent: false}).then(mptStaleUpdate));

// Any edit in the toolbar or the Constraints sheet re-checks the shown run
// against the controls. Bubble phase, so each control's own handler ran first.
for (const sel of ["#pf-mpt-bg", "#pf-mpt-cons-bg"]) {
  const host = document.querySelector(sel);
  for (const ev of ["click", "input", "change"]) host?.addEventListener(ev, () => mptStaleUpdate());
}
// "Use these": set the shared rebalancing/cost to what the shown run used.
// Only this click changes the shared setting; loading a run never does.
document.getElementById("pf-mpt-stale")?.addEventListener("click", (e) => {
  if (!e.target.closest("[data-mpt-use-trading]")) return;
  if (MPT.result?.params) tradingSet(mptRunTrading(MPT.result.params));
});
// The Guide's Compute budget card shows the same table the chip used to show
// on hover (one source: RICH_TIPS["mpt-budget"] over MPT_BUDGET_INFO).
(function mptFillBudgetGuide() {
  const host = document.getElementById("pf-mpt-info-budget");
  if (!host) return;
  host.innerHTML = RICH_TIPS["mpt-budget"]();
  host.querySelector("[role=tooltip]")?.removeAttribute("role");
})();
// ⌘/Ctrl+Enter runs while the optimizer is the top layer (the Constraints
// sheet closes first); not over the guide, a prompt or an open budget menu.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
  if (!document.getElementById("pf-mpt-bg")?.classList.contains("show")) return;
  if (document.getElementById("pf-mpt-info-bg")?.classList.contains("show")) return;
  if (document.getElementById("pf-mpt-budget")?.classList.contains("open")) return;
  if (document.getElementById("pf-name-prompt")?.classList.contains("show")) return;
  if (MPT.busy) return;
  e.preventDefault();
  if (document.getElementById("pf-mpt-cons-bg")?.classList.contains("show")) closeMptCons();
  mptRun();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  // About-MPT modal takes precedence (it sits on top of the MPT overlay)
  const infoBg = document.getElementById("pf-mpt-info-bg");
  if (infoBg && infoBg.classList.contains("show")) { closeMptInfo(); return; }
  if (document.getElementById("pf-mpt-cons-bg")?.classList.contains("show")) { closeMptCons(); return; }
  if (document.getElementById("pf-mpt-bg").classList.contains("show")) closeMptOverlay();
});
// Re-draw chart on window resize while overlay is open.
window.addEventListener("resize", () => {
  if (document.getElementById("pf-mpt-bg").classList.contains("show") && MPT.result) mptRender();
});
