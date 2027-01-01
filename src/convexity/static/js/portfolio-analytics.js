"use strict";

/* ===========================================================================
 * Portfolio analytics — weights, request, render, chart
 * --------------------------------------------------------------------------- */

function analyticsCacheKey(mode, period) {
  const t = tradingPrefs();
  const book = viewIsBook(STATE.activeView) && BOOKS.active !== "main" ? "|" + BOOKS.active : "";
  return mode + "|" + period + "|" + FX_QUOTE + "|" + t.rebalance + "|" + t.tc_bps + book;
}

let _analyticsReqId = 0;
/* The grid's Beta and Model columns (capm.py via POST /api/model-prices):
 * one batch for the open tab's rows, merged into DATA like the
 * analytics; a settings change forces a re-price. Never on the streaming
 * path: rows arrive without them and fill in a moment later. */
let _mpKey = "";
function betaTitle(bm) {
  if (!bm) return "";
  const how = bm.method === "bswa" ? `${bm.years || 3}Y daily, BSWA` : bm.method === "ols1y" ? "1Y daily OLS"
    : bm.method === "ols" ? `${bm.years || 3}Y daily OLS (a fund no index explains)`
    : bm.method === "weekly" ? `${Math.max(bm.years || 3, 2)}Y weekly${bm.fit_r2 != null ? "" : " in USD (no home index here)"}` : "prior: under 151 days of history";
  return `vs ${bm.proxy_name} · ${how}${bm.fit_r2 != null ? ` · fund, best fit R² ${(+bm.fit_r2).toFixed(2)}` : ""}${bm.via ? ` · via ${bm.via}` : ""}${bm.raw != null ? ` · raw ${(+bm.raw).toFixed(2)}` : ""}`;
}
/* The Earnings column: the dates cached now; the server fills what is due a small
 * background batch at a time (attention.fill_events), so ask again while any are.
 * Never on the streaming path. Funds report no earnings. */
let _earnTimer = 0, _earnPolls = 0;
async function requestEarnings(again) {
  clearTimeout(_earnTimer);
  if (!again) _earnPolls = 0;
  const rows = DATA.filter(r => r && r.symbol && !r.error && (!r.quote_type || r.quote_type === "EQUITY"));
  if (!rows.length) return;
  try {
    const res = await fetch("/api/next-earnings", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols: rows.map(r => r.symbol) }) });
    if (!res.ok) return;
    const { dates = {}, due = 0 } = await res.json();
    let hit = false;
    for (const r of rows) {
      const d = dates[r.symbol.toUpperCase()] ?? null;
      if ((r.next_earnings ?? null) !== d) { r.next_earnings = d; hit = true; }
    }
    if (hit) render();
    if (due > 0 && ++_earnPolls < 30) _earnTimer = setTimeout(() => requestEarnings(true), 20000);
  } catch (e) { /* the column stays a dash; the next open asks again */ }
}
async function requestModelPrices(force) {
  // Every row, keyed on symbols and prices: a saved row's numbers are from the
  // day it was saved, so a new price (a refresh) re-prices them all, once.
  const rows = DATA.filter(r => r && r.symbol && !r.error && r.price != null);
  if (!rows.length) return;
  const key = rows.map(r => `${r.symbol}:${r.price}`).join(",");
  // Skip a repeat only when every row still carries its numbers: a refresh
  // swaps in new row objects at the same prices (upsertDataRow), and a skip
  // keyed on prices alone left the whole book without them (2026-10-23).
  if (!force && key === _mpKey && rows.every(r => r.model_price != null)) return;
  _mpKey = key;
  const priced = new Map(rows.map(r => [(r.symbol || "").toUpperCase(), r.price]));
  try {
    const res = await fetch("/api/model-prices", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows: rows.map(r => ({ symbol: r.symbol, name: r.name, price: r.price, currency: r.currency,
        target_mean_price: r.target_mean_price, dividend_yield: r.dividend_yield })) }) });
    if (!res.ok) return;
    const models = (await res.json()).models || {};
    let hit = false;
    // Requests overlap (tab switches, the background warm-up, a refresh), so
    // no "newest wins": every answer merges into the rows it was priced for,
    // by symbol and by the price it used (a dropped answer left the whole book
    // without its numbers, 2026-10-23), never over a row repriced since.
    for (const r of DATA) {
      const sym = (r && r.symbol || "").toUpperCase(), m = models[sym];
      if (!m || priced.get(sym) !== r.price) continue;
      r.beta = m.beta; r.beta_meta = m.beta_meta; r.model_price = m.model_price; r.model_mu = m.mu;
      hit = true;
    }
    if (hit && TBL.a && !TBL.a.totals?.model_mu?.cov) requestAnalytics();  // a warm-up sent rows without them
    else if (hit) render();
  } catch (e) { /* the columns stay "—"; the next refresh asks again */ }
}

const paintAnalytics = () => { render(); renderAnalyticsBody(); };
async function requestAnalytics(opts) {
  opts = opts || {};
  const models = requestModelPrices();
  requestEarnings();
  if (!DATA.length) {
    STATE.analytics = null;
    renderAnalyticsBody();
    return;
  }
  const period = STATE.period;
  const mode = STATE.mode;
  const key = analyticsCacheKey(mode, period);
  let tabMap = currentAnalyticsMap();
  // `replace`: new prices under figures already on screen (openedTab). They
  // stay until the new ones land, and if those never do.
  if (opts.replace) opts = { ...opts, force: true };

  // Cache hit → instant. A payload cached in an older shape (no `benchmarks`)
  // paints from cache immediately but falls through to a silent live fetch that
  // backfills it — no spinner. Once the new shape is stored the short-circuit
  // below takes over, so a tab never refetches in a loop.
  const cached = tabMap[key];
  // Payloads saved before v1.19 also lack `series.ohlc` (the chart bars); the
  // server always sends the key now (empty when no bars), so this runs once.
  // Payloads from before 1.28.1 have no `trading` block (the Constraints
  // readout waits for it).
  const backfill = !!(cached && !opts.force &&
                      (!cached.benchmarks || !(cached.series && "ohlc" in cached.series) || !cached.trading
                       || !(cached.stats && "beta" in cached.stats)      // 1.29: the holdings' beta
                       || !cached.risk || !cached.totals                  // the holdings table's Risk and total
                       || (!cached.totals.model_mu?.cov && DATA.some(r => r.model_mu != null))));
  if (cached && !opts.force && !backfill) {
    STATE.analytics = cached;
    STATE.analyticsLoading = false;
    paintAnalytics();
    wiAfterAnalytics();
    return;
  }

  const reqId = ++_analyticsReqId;
  if (backfill) STATE.analytics = cached;   // keep the cached panel on screen during the silent backfill
  STATE.analyticsLoading = !backfill;
  const settle = analyticsSettleKey();
  _analyticsSettled = null; _analyticsAsking = true;
  paintAnalytics();

  // Build the weight_sets we'll request. Always include the *active* mode;
  // also opportunistically include any other modes we don't already have
  // cached for this period (the backend shares the slow yfinance + analyst
  // fetches across every weight set in a single call). The set name we send
  // matches the mode id so analyticsCacheKey lines up server↔client.
  const wsets = {};
  function maybeRequest(modeKey) {
    if (opts.replace || !tabMap[analyticsCacheKey(modeKey, period)]) {
      wsets[modeKey] = weightsForMode(modeKey);
    }
  }
  wsets[mode] = weightsForMode(mode);
  maybeRequest("equal");
  maybeRequest("cap");

  try {
    await models;   // the total's Model μ reads the rows sent
    if (reqId !== _analyticsReqId) return;
    const r = await fetch("/api/portfolio-analytics-multi", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({rows: DATA, weight_sets: wsets, period, display_ccy: FX_QUOTE, as_traded: viewIsBook(STATE.activeView), ...tradingPrefs()}),
    });
    const d = await r.json();
    if (reqId !== _analyticsReqId) return;
    if (!r.ok) throw new Error(d.error || ("HTTP " + r.status));
    if (d.error) throw new Error(d.error);
    const results = d.results || {};
    if (opts.replace) {  // the other periods' saved figures are from the old prices too
      await invalidateAnalyticsForTab(STATE.activeView);
      if (reqId !== _analyticsReqId) return;
      tabMap = currentAnalyticsMap();
    }
    for (const k of Object.keys(results)) {
      const cacheK = analyticsCacheKey(k, period);
      tabMap[cacheK] = results[k];
      // Mirror to disk so the next reload hydrates the panel instantly.
      persistAnalyticsToCache(STATE.activeView, cacheK, results[k]);
    }
    STATE.analytics = tabMap[key] || results[mode] || null;
  } catch (e) {
    // On a silent backfill the cached panel is already on screen; a fetch
    // failure (yfinance rate-limit / network blip) must LEAVE it intact rather
    // than wiping it with an error — on every reopen, until a fetch succeeds.
    if (!backfill && !(opts.replace && STATE.analytics)) STATE.analytics = {error: e.message};
  } finally {
    if (reqId === _analyticsReqId) { STATE.analyticsLoading = false; _analyticsAsking = false; _analyticsSettled = settle; }
    paintAnalytics();
    if (reqId === _analyticsReqId && STATE.analytics && !STATE.analytics.error) wiAfterAnalytics();
  }
}

/* Where the chart's prices come from when they aren't simply each
 * holding's own: another listing standing in before a young line's first
 * close, a holding that starts later, glitches left out, no prices at all.
 * Quiet and folded: the chart is still the point. */
function pfNotesHtml(a) {
  const w = a.warnings || [];
  if (!w.length) return "";
  return `<details class="pf-notes"><summary>About these prices · ${w.length} note${w.length > 1 ? "s" : ""}</summary>
    <ul>${w.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></details>`;
}

function renderAnalyticsBody() {
  const body = $("#pf-analytics-body");
  if (!DATA.length) {
    body.innerHTML = `<div class="pf-empty">Refresh to compute portfolio analytics.</div>`;
    renderAnalystDashboard({});
    return;
  }
  if (STATE.analyticsLoading && !STATE.analytics) {
    body.innerHTML = `<div class="pf-empty lc-block">${lcHtml("computing analytics", {bar: true})}</div>`;
    renderAnalystDashboard(quickAnalystPreview() || {});
    return;
  }
  const a = STATE.analytics;
  if (!a) { body.innerHTML = `<div class="pf-empty">No analytics yet.</div>`; renderAnalystDashboard({}); return; }
  if (a.error) { body.innerHTML = `<div class="pf-empty" style="color:var(--neg)">Analytics error: ${escapeHtml(a.error)}</div>`; renderAnalystDashboard({}); return; }

  // Build cards.
  body.innerHTML = `
    <div class="pf-grid">
      <div class="pf-card">
        <h4>Portfolio chart <span class="sub">${escapeHtml(STATE.period)} · ${escapeHtml(labelForMode(STATE.mode))} · ${escapeHtml(a.display_ccy || FX_QUOTE)} · ${escapeHtml(tradingLabel())}${STATE.analyticsLoading ? '<span class="pf-loading"> refreshing…</span>' : ''}</span><button type="button" class="ct-btn tr-btn" id="pf-trading" aria-haspopup="dialog" data-tip="How often the weights are reset, and what trading costs">Constraints</button>${chartTypeSelectHtml("pf-chart-type")}</h4>
        <div class="pf-chart-card">
          <div class="pf-chart-wrap" id="pf-chart-host"></div>
          <div class="pf-chart-legend" id="pf-chart-legend"></div>
          ${pfNotesHtml(a)}
        </div>
      </div>
      <div class="pf-card">
        <h4 class="rr-head">Risk &amp; return <span class="rr-ctl"><span class="rr-vs">vs</span>${wiActive() ? '<span class="rr-static">S&amp;P 500</span>' : benchSelectHtml(a)}<span class="rr-ccy">${escapeHtml(a.display_ccy || FX_QUOTE)}</span></span></h4>
        ${renderStatsHtml(a)}
      </div>
      <div class="pf-card">
        <h4>Valuation &amp; analyst <span class="sub">weighted</span></h4>
        ${renderValuationAnalystHtml(a)}
      </div>
      <div class="pf-card">
        <h4>Concentration</h4>
        ${renderConcentrationHtml(a)}
      </div>
      <div class="pf-card">
        <h4>Sector exposure</h4>
        ${renderBarsHtml(a.exposure && a.exposure.by_sector)}
      </div>
      <div class="pf-card">
        <h4>Market-cap buckets</h4>
        ${renderBarsHtml(a.exposure && a.exposure.by_bucket)}
      </div>
      <div class="pf-card" style="grid-column: 1 / -1;">
        <h4>Contribution to ${escapeHtml(STATE.period)} return <span class="sub">${escapeHtml(a.display_ccy || FX_QUOTE)}</span>${contribToggleHtml()}</h4>
        <div id="pf-contrib-body">${renderContribHtml(a)}</div>
      </div>
    </div>
  `;
  drawPortfolioChart(a, $("#pf-chart-host"), $("#pf-chart-legend"));
  wireChartTypeDd($("#pf-chart-type"), () => drawPortfolioChart(a, $("#pf-chart-host"), $("#pf-chart-legend")));
  $("#pf-trading").onclick = (e) => tradingPopOpen(e.currentTarget, a);
  // The panel outlives this redraw: hand it the new button (its .open state).
  if (_invMenu?.anchor?.id === "pf-trading") {
    _invMenu.anchor = $("#pf-trading"); _invMenu.anchor.classList.add("open");
    invMenuPlace(_invMenu.el, _invMenu.anchor, true);   // the redraw may have moved it
  }
  tradingPopSync(a);
  wireBenchSelect($("#pf-bench"), (k) => {
    if (k === STATE.bench) return;
    STATE.bench = k;
    try { localStorage.setItem("pf_bench", STATE.bench); } catch { /* private mode */ }
    renderAnalyticsBody();
  });
  $("#pf-bench-pill-label").textContent = ((a.benchmarks || {}).SPY || {}).label || "S&P 500";
  renderStatTipsKatex();
  renderAnalystDashboard(a);
}

function labelForMode(m) {
  if (m === "equal") return "Equal-weight";
  if (m === "custom") return "Custom";
  if (m === "cap") return "Cap-weighted";
  if (m === "book") return "Weighted by value";
  if (typeof m === "string" && m.startsWith("preset:")) return m.slice(7);
  return "Cap-weighted";
}

function fmtPctSigned(v, d) {
  // null/non-finite → styled n/a span, matching the sibling cell formatters
  // (fmt2 / fmtPctDirect). Zero carries no "+" sign, same as those siblings.
  if (v == null || !isFinite(v)) return na();
  d = d == null ? 2 : d;
  const sign = v > 0 ? "+" : "";
  return sign + Number(v).toFixed(d) + "%";
}
function fmtPctPlain(v, d) {
  if (v == null || !isFinite(v)) return "—";
  d = d == null ? 2 : d;
  return Number(v).toFixed(d) + "%";
}
function fmtNumOr(v, d, suffix) {
  if (v == null || !isFinite(v)) return "—";
  d = d == null ? 2 : d;
  return Number(v).toFixed(d) + (suffix || "");
}
const METRIC_INFO = {
  "Period return": {
    formula: String.raw`R = \dfrac{V_T}{V_0} - 1 = \prod_{t=1}^{T}\Bigl(1 + \sum_i w_i\, r_{i,t}\Bigr) - 1`,
    desc: "Total return of the portfolio over the chosen period, in the display currency, on dividend-adjusted closes. Weights are set on the first day and reset at the rebalancing interval set under Constraints, net of the trading cost there. V₀ is the last close on or before the period start (for YTD, the previous year's last close).",
    range: "Compare to the benchmark in the same period. A positive read with low volatility is the cleanest win."
  },
  "Ann. return": {
    formula: String.raw`R_{ann} = \left(\dfrac{V_T}{V_0}\right)^{1/y} - 1,\quad y = \dfrac{\text{calendar days}}{365.25}`,
    desc: "Compound annual growth rate (geometric). Normalises returns across periods of different length; on 3M or 6M it extrapolates a short window to a year, so read it with care.",
    range: "Above 10% sustained is strong; above the risk-free rate (~5%) is the bar for active equity."
  },
  "Ann. vol": {
    formula: String.raw`\sigma_{ann} = \sqrt{252}\;\cdot\;\mathrm{sd}(r_t)`,
    desc: "Annualised sample standard deviation of daily returns — the headline risk measure.",
    range: "Equities cluster 15–25%. Below 12% is unusually smooth, above 35% is a high-octane book."
  },
  "Sharpe": {
    formula: String.raw`S = \dfrac{252\cdot\overline{(r_t - r_{f,t})}}{\sqrt{252}\cdot \mathrm{sd}(r_t - r_{f,t})}`,
    desc: "Excess return over the risk-free rate per unit of total volatility, from daily returns (arithmetic mean ×252 over sd ×√252). In USD the risk-free rate is the 13-week T-bill yield (^IRX) day by day; Yahoo has no comparable series for the other display currencies, which use 0.",
    range: "0.5 mediocre · 1.0 good · 2.0 excellent · >3.0 suspect (curve-fit or short sample)."
  },
  "Sortino": {
    formula: String.raw`S_o = \dfrac{252\cdot\overline{x_t}}{\sqrt{252}\cdot\sqrt{\tfrac{1}{T}\sum_t \min(x_t, 0)^2}},\quad x_t = r_t - r_{f,t}`,
    desc: "Like Sharpe but penalises only downside volatility: the denominator is the downside deviation below the risk-free rate, averaged over all days (Sortino & Price), not the sd of the losing days alone.",
    range: "Usually higher than Sharpe. >1.0 is good, >2.0 is excellent. The Sortino/Sharpe gap reveals upside-skew."
  },
  "Max drawdown": {
    formula: String.raw`\text{DD}_{max} = \min_{t}\!\left(\dfrac{V_t}{\max_{s\le t} V_s} - 1\right)`,
    desc: "Worst peak-to-trough loss over the period. Drives the emotional pain of holding the strategy.",
    range: "Equity portfolios routinely see −20 to −35% in bear markets. Above −50% suggests concentrated risk."
  },
  "Calmar": {
    formula: String.raw`C = \dfrac{R_{ann}}{|\text{DD}_{max}|}`,
    desc: "Annualised return divided by max drawdown over the same selected period — return per unit of worst-case pain. The textbook Calmar uses 36 months; on short periods it is noisy.",
    range: ">0.5 acceptable · >1.0 good · >2.0 exceptional. Penalises managers who run wild during crashes."
  },
  "Beta · holdings": {
    formula: String.raw`\beta_p = \sum_i w_i\,\beta_i`,
    desc: "The weighted sum of the holdings' betas: the app's beta (Settings → Model price), each against its own home index over 3 years of daily returns, shrunk 10% toward 1. The same β the grid, the stock window and the model price use.",
    range: "0.6–0.8 defensive · 0.9–1.1 market-like · >1.3 high-beta growth."
  },
  "Beta · vs": {
    formula: String.raw`\beta = \dfrac{\mathrm{Cov}(r_p, r_m)}{\mathrm{Var}(r_m)}`,
    desc: "The regression of this period's daily portfolio returns on the selected benchmark, the one R² and tracking error come from. Sensitivity to the selected benchmark. β=1 means it moves with it; β=1.3 means 30% more responsive. Nikkei and KOSPI close before the US opens, so same-day β and R² against them understate the real co-movement.",
    range: "0.6–0.8 defensive · 0.9–1.1 market-like · >1.3 high-beta growth. Negative is rare and means inverse exposure."
  },
  "R²": {
    formula: String.raw`R^2 = \mathrm{Corr}(r_p, r_m)^2`,
    desc: "Share of portfolio variance explained by the selected benchmark. Tells you whether beta is a meaningful description of behaviour.",
    range: ">0.85 → portfolio is essentially the benchmark plus leverage. <0.4 → diversification/idiosyncratic exposure. <0.1 → unrelated."
  },
  "Tracking err": {
    formula: String.raw`\mathrm{TE} = \sqrt{252}\cdot\mathrm{sd}\!\left(r_{p,t} - r_{b,t}\right)`,
    desc: "Annualised standard deviation of the portfolio’s daily return minus the benchmark’s — how far you wander from the benchmark.",
    range: "Index funds <2%. Active managers 4–8% typical. Concentrated stock picks 10–20%+. Pair with the information ratio."
  },
  "Info ratio": {
    formula: String.raw`IR = \dfrac{252\cdot\overline{(r_{p,t} - r_{b,t})}}{\mathrm{TE}}`,
    desc: "Annualised active return (portfolio minus benchmark, arithmetic) per unit of tracking error — how efficiently the portfolio earns its difference from the benchmark.",
    range: "Above 0.5 is good, above 1.0 exceptional and rarely sustained. Over one year it is noisy: a t-stat is roughly IR × √years."
  },
  /* --- Valuation & analyst (weighted) --- */
  "P/E (wtd)": {
    formula: String.raw`PE_{port} = \dfrac{\sum_{i} w_i}{\sum_{i} w_i / PE_i},\quad PE_i > 0`,
    desc: "Portfolio trailing price-to-earnings as a weighted HARMONIC mean — the look-through multiple: the weighted average earnings yield (E/P, which adds up), inverted. An arithmetic average of P/Es overweights the expensive names. Loss-makers and missing data drop out of both sums.",
    range: "S&P 500 average sits around 20–25. Above 30 is growth-tilt; below 15 is value-tilt. Heavily skewed by megacaps when cap-weighted."
  },
  "P/S (wtd)": {
    formula: String.raw`PS_{port} = \dfrac{\sum_{i} w_i}{\sum_{i} w_i / PS_i}`,
    desc: "Portfolio price-to-sales as a weighted harmonic mean (the look-through multiple). Useful when earnings are noisy or negative — sales are more stable across the cycle.",
    range: "Broad market ~2–3×. Tech / high-margin software often 8–15×. Above 20× is rare outside hyper-growth."
  },
  "EV/EBITDA (wtd)": {
    formula: String.raw`\dfrac{\sum_{i} w_i}{\sum_{i} w_i \,/\, (EV/EBITDA)_i},\quad EBITDA_i > 0`,
    desc: "Weighted harmonic mean of the holdings' EV/EBITDA — the average EBITDA yield, inverted. Names with negative EBITDA (not meaningful) or no figure drop out.",
    range: "Mature businesses 8–14×. Quality compounders 15–25×. Above 25× requires sustained growth to justify."
  },
  "Div yield (wtd)": {
    formula: String.raw`y_{port} = \dfrac{\sum_i w_i \cdot y_i}{\sum_i w_i \;:\; y_i \text{ defined}}`,
    desc: "Forward indicated dividend yield across covered names, weighted by portfolio share. Names without a usable dividend figure drop out of both numerator and denominator. Tax-unadjusted and cash-dividend-only.",
    range: "S&P 500 ~1.3–1.8%. Income-tilted books 3–5%. Above 6% often signals stress or capital return at the expense of growth."
  },
  "Market cap (wtd avg)": {
    formula: String.raw`MC_{port} = \dfrac{\sum_i w_i \cdot MC_i}{\sum_i w_i},\quad MC_i \text{ in one currency}`,
    desc: "Portfolio-weighted average market capitalisation, every cap converted to the display currency first (a yen cap is ~150× its dollar value). Useful as a quick read on how mega-cap-heavy a book really is.",
    range: "Equal-weighted S&P sits in the low tens of billions; cap-weighted is dragged into the hundreds of billions by the top 7 names."
  },
  "Analyst rating (1=SB, 5=SS)": {
    formula: String.raw`R_{port} = \dfrac{\sum_i w_i \cdot R_i}{\sum_i w_i \;:\; R_i \text{ defined}}`,
    desc: "Mean sell-side analyst rating across covered names, weighted by holding. Yahoo's 1–5 scale: 1 Strong Buy, 2 Buy, 3 Hold, 4 Underperform, 5 Sell.",
    range: "Most large caps cluster 1.8–2.4 (Buy). Below 1.5 is unusually bullish; above 3.0 leans bearish."
  },
  "Weighted target upside": {
    formula: String.raw`U_{port} = \dfrac{\sum_i w_i \cdot \left(\dfrac{TP_i}{P_i} - 1\right)}{\sum_i w_i \;:\; TP_i, P_i \text{ defined}}`,
    desc: "Coverage-weighted average of analysts' 12-month price-target upside versus current price — a price return, dividends excluded. Computed in each holding's local currency before weighting; uncovered names drop out of the denominator.",
    range: "Single-digit positive is typical. >20% upside often reflects beaten-down names or aggressive growth assumptions."
  },
  "Analysts covering (sum)": {
    formula: String.raw`N = \sum_i n_i`,
    desc: "Sum of each holding's analyst count. Not unique analysts: one analyst covering two holdings counts twice. A coverage-density gauge — high numbers mean the consensus is well-sampled.",
    range: "Megacap names alone often have 30–50 analysts. A diverse 20-name book commonly clears 300+."
  },
  /* --- Concentration --- */
  "Top-5 weight": {
    formula: String.raw`T_5 = \sum_{i \in \text{top 5}} w_i`,
    desc: "Combined weight of the five largest holdings. Direct gauge of concentration risk — how much of the portfolio rides on a handful of names.",
    range: "Diversified funds 15–25%. Active concentrated books 40–60%. Above 70% means a few names dominate the P&L."
  },
  "Herfindahl (HHI)": {
    formula: String.raw`H = \sum_i w_i^2`,
    desc: "Sum of squared weights. The textbook measure of concentration — small when weight is spread out, approaches 1 when one name dominates.",
    range: "An equal-weighted N-stock book has HHI = 1/N. <0.10 well-spread · 0.10–0.20 moderate · >0.25 concentrated."
  },
  "Effective # of names": {
    formula: String.raw`N_{eff} = \dfrac{1}{H} = \dfrac{1}{\sum_i w_i^2}`,
    desc: "Reciprocal of HHI. Reads as 'this portfolio behaves like N equally-weighted names.' Falls below the raw count whenever weights are uneven.",
    range: "Equal-weight: N_eff equals the holding count. Cap-weighted megacap books often have N_eff of 3–6 even with 20+ holdings."
  },
  "Active holdings": {
    formula: String.raw`|\{i : \text{price history available}\}|`,
    desc: "Number of holdings with usable price history (i.e. that survived the analytics download), whatever their weight.",
    range: "Anything below your input count means some symbols were dropped — see 'Dropped (no history)' for the list."
  },
  "Dropped (no history)": {
    formula: String.raw`\text{symbols}\notin\text{price history}`,
    desc: "Constituents that returned no usable price series for the chosen period (rate-limited fetch, new listings, delisted, or bad ticker).",
    range: "Empty is ideal. If recurring, hit Build again — yfinance's rate-limiter sometimes drops a couple of symbols on the first pass."
  },
};

/* "vs <benchmark>" in the Risk & Return header — a small custom popover
   (the native <select> rendered an OS menu with a blank selected row). Only
   the stats follow the pick; the chart always compares against SPY. */
function benchSelectHtml(a) {
  return benchMenuHtml(a.benchmarks || {}, activeBench(a), "pf-bench", "Benchmark for the risk &amp; return stats");
}
/* The same popover for any {key: {label}} list; My Investments uses it for
   the chart's comparison line. */
function benchMenuHtml(B, cur, id, title) {
  const opts = Object.entries(B).map(([k, b]) =>
    `<button type="button" role="option" class="bench-opt${k === cur ? " on" : ""}" data-bench="${escapeHtml(k)}" aria-selected="${k === cur}">
       <span class="bench-opt-label">${escapeHtml(b.label)}</span><span class="bench-opt-key">${escapeHtml(k)}</span>
       <svg class="bench-opt-check" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
     </button>`).join("");
  return `<span class="bench-dd" id="${id}">
    <button type="button" class="bench-trigger" aria-haspopup="listbox" aria-expanded="false" title="${title}">
      <span>${escapeHtml((B[cur] || {}).label || cur)}</span>
      <svg class="bench-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <span class="bench-menu" role="listbox">${opts}</span>
  </span>`;
}
function wireBenchSelect(root, onPick) {
  if (!root) return;
  const trig = root.querySelector(".bench-trigger");
  const opts = [...root.querySelectorAll(".bench-opt")];
  const close = () => {
    root.classList.remove("open"); trig.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", onKey, true);
  };
  const outside = (e) => { if (!root.contains(e.target)) close(); };
  const onKey = (e) => {
    const i = opts.indexOf(document.activeElement);
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); trig.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
  };
  trig.onclick = () => {
    if (root.classList.contains("open")) return close();
    root.classList.add("open"); trig.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", onKey, true);
    (opts.find(o => o.classList.contains("on")) || opts[0])?.focus();
  };
  opts.forEach(o => o.onclick = () => { close(); onPick(o.dataset.bench); });
}

/* Portfolio vs the selected benchmark ("/ x" is the benchmark's own value).
   Beta, R² and tracking error are relative measures, so they have no "/ x".
   Below: the period return of every extra line switched on in the chart. */
function renderStatsHtml(a) {
  // A what-if: three columns with My Investments' actual record (wiStatsHtml).
  return wiActive() ? wiStatsHtml(a) : renderStatsHtmlBase(a);
}
function renderStatsHtmlBase(a) {
  const s = a.stats || {};
  const b = (a.benchmarks || {})[activeBench(a)] || {};
  const bs = b.stats || {}, rel = b.rel || {};
  const cls = (v) => v == null ? "" : (v >= 0 ? "pos" : "neg");
  const rows = [
    ["Period return", fmtPctSigned(s.total_return), cls(s.total_return), fmtPctSigned(bs.total_return)],
    ["Ann. return", fmtPctSigned(s.ann_return), cls(s.ann_return), fmtPctSigned(bs.ann_return)],
    ["Ann. vol", fmtPctPlain(s.ann_vol), "", fmtPctPlain(bs.ann_vol)],
    ["Sharpe", fmtNumOr(s.sharpe, 2), "", fmtNumOr(bs.sharpe, 2)],
    ["Sortino", fmtNumOr(s.sortino, 2), "", fmtNumOr(bs.sortino, 2)],
    ["Max drawdown", fmtPctSigned(s.max_dd), cls(s.max_dd), fmtPctSigned(bs.max_dd)],
    ["Calmar", fmtNumOr(s.calmar, 2), "", fmtNumOr(bs.calmar, 2)],
    ["Beta · holdings", fmtNumOr(s.beta, 2), ""],
    [`Beta · vs ${escapeHtml(b.label || activeBench(a))}`, fmtNumOr(rel.beta, 2), ""],
    ["R²", fmtNumOr(rel.r2, 2), ""],
    ["Tracking err", fmtPctPlain(rel.te), ""],
    ["Info ratio", fmtNumOr(rel.ir, 2), ""],
  ];
  const html = rows.map(([label, v, c, bv]) => `
    <div class="pf-stat-row" data-info="1" data-metric="${escapeHtml(label)}">
      <span class="l">${label}</span>
      <span class="v ${c}">${v}${bv != null ? ` <span class="bench-v">/ ${bv}</span>` : ""}</span>
      ${metricTipHtml(label, METRIC_INFO[label] || METRIC_INFO[label.startsWith("Beta · vs") ? "Beta · vs" : label])}
    </div>`).join("");
  const extras = pfBenchLines(a).filter(l => l.key !== activeBench(a)).map(l => `
    <div class="pf-stat-row">
      <span class="l"><i class="bench-swatch" style="background:${l.color}"></i>${escapeHtml(l.label)} return</span>
      <span class="v ${cls(l.ret)}">${fmtPctSigned(l.ret)}</span>
    </div>`).join("");
  return `<div class="pf-stats">${html}</div>` + (extras ? `<div class="pf-stats pf-bench-extra">${extras}</div>` : "") + bookTestNote();
}
/* The book tab tests today's holdings at today's weights over the whole
 * period, rebalanced daily: hindsight, since today's winners carry today's
 * larger weights all along. My Investments replays what you actually held.
 * The owner kept the test (2026-10-11) with this line beside it. */
function bookTestNote() {
  if (!viewIsBook(STATE.activeView)) return "";
  const p = STATE.period === "MAX" ? "ALL" : STATE.period, t = INV.book?.headline?.twr?.[p];
  const actual = invOk(t) ? ` Your actual return over ${p === "ALL" ? "all your history" : p}: <b class="${t >= 0 ? "pos" : "neg"}">${invPct(t)}</b>, on My Investments.` : " Your actual return is on My Investments.";
  return `<div class="pf-book-note">Today's holdings at today's weights, held through the whole period.${actual}</div>`;
}
