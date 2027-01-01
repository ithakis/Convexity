"use strict";

/* ===========================================================================
 * Column definitions
 * --------------------------------------------------------------------------- */

// Factory for the fundamentals numeric-heat columns — all right-aligned,
// sortable, and painted by the shared yo_dyn dynamic-blue ramp (favor "low" =
// low value reads blue, "high" = high value reads blue). `fmt` defaults to the
// 2-decimal formatter; percent columns pass fmtPctDirect. Collapses ~20
// byte-identical COLS entries. fmt2/fmtPctDirect are function declarations
// (hoisted), so referencing them here — they're defined lower in the file — is
// safe even though COLS is built at module-load time.
function ynum(key, label, w, favor, fmt) {
  return { key, label, w, align: "right", sortable: true,
           heat: { kind: "yo_dyn", favor },
           render: (r) => (fmt || fmt2)(r[key]) };
}

const COLS = [
  { key: "logo",        label: "",          w: 22,  align: "center", sortable: false,
    render: (r) => logoImg(r.symbol) },
  { key: "symbol",      label: "Ticker",    w: 58,  align: "left", sortable: true,
    render: (r) => `<span>${r.symbol}</span>`, td_cls: "sym left" },
  { key: "name",        label: "Company",   w: 148, align: "left", sortable: true,
    render: (r) => escapeHtml(r.name || ""), td_cls: "name left" },
  { key: "price",       label: "Price",     w: 90,  align: "right", sortable: true,
    render: (r) => fmtMoney(r.price, r.currency) },
  { key: "market_cap",  label: "Market Cap",w: 86,  align: "right", sortable: true,
    render: (r) => fmtCompactMoney(r.market_cap, majorCcy(r.currency)) },
  /* P/S: dynamic blue ramp — cheapest P/S currently on screen is most blue,
     priciest is neutral. n/a renders with no background. */
  ynum("ps_ratio", "P/S", 56, "low"),
  /* P/E: dynamic blue ramp — cheapest P/E currently on screen is most blue. */
  ynum("pe_ratio", "P/E", 56, "low"),
  { key: "pct_ytd",     label: "% YTD",     w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 100 },
    render: (r) => fmtPctSigned(r.pct_ytd) },
  { key: "spark",       label: "Chart 1Y",  w: 100, align: "center", sortable: false,
    bg: (r) => sparkBg(r.pct_1y),
    render: (r) => sparkSvg(r.sparkline, r.pct_1y) },
  { key: "pct_1y",      label: "% 1Y",      w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 100 },
    render: (r) => fmtPctSigned(r.pct_1y) },
  /* Δ Highs: percent below the fast-path 2Y high. 0% = at high, -50% = halved.
     Anchor full-red at -50%. */
  { key: "delta_ath",   label: "Δ Highs",   w: 110, align: "right", sortable: true,
    render: (r) => deltaBar(r.delta_ath) },
  { key: "rs_rank",     label: "RS Rank 1M",w: 92,  align: "center", sortable: false,
    render: (r) => rsBars(r.rs_rank) },
  { key: "earnings_surprise", label: "EPS Surp.", w: 80, align: "center", sortable: true,
    sortValue: (r) => {
      const arr = r.earnings_surprise;
      if (!arr || !arr.length) return null;
      const vals = arr.slice(0,8).map(x => x.surprise_pct).filter(x => x != null);
      return vals.length ? vals.reduce((a,b)=>a+b,0)/vals.length : null;
    },
    render: (r) => epsSurpriseBars(r.earnings_surprise) },
  { key: "above_sma_20",  label: "20MA",    w: 38,  align: "center", sortable: true,
    render: (r) => triangle(r.above_sma_20),
    sortValue: (r) => r.above_sma_20 === null ? null : (r.above_sma_20 ? 1 : 0) },
  { key: "above_sma_50",  label: "50MA",    w: 38,  align: "center", sortable: true,
    render: (r) => triangle(r.above_sma_50),
    sortValue: (r) => r.above_sma_50 === null ? null : (r.above_sma_50 ? 1 : 0) },
  { key: "above_sma_200", label: "200MA",   w: 40,  align: "center", sortable: true,
    render: (r) => triangle(r.above_sma_200),
    sortValue: (r) => r.above_sma_200 === null ? null : (r.above_sma_200 ? 1 : 0) },

  /* Pass D — optional columns (not in Default preset; surfaced via Fundamentals,
     Momentum, or the custom-column picker). */
  /* Short-horizon returns. Deliberately NOT in any built-in preset — they exist
     for the custom-column picker and to give the News tab's Constituent
     Breakdown a shared definition (and matching heat anchors) with this table.
     Anchors shrink with the horizon so a 3% day reads as loudly as a 12% week. */
  { key: "pct_1d",        label: "% 1D",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 5 },
    render: (r) => fmtPctSigned(r.pct_1d) },
  { key: "pct_2d",        label: "% 2D",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 7 },
    render: (r) => fmtPctSigned(r.pct_2d) },
  { key: "pct_1w",        label: "% 1W",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 20 },
    render: (r) => fmtPctSigned(r.pct_1w) },
  { key: "pct_1m",        label: "% 1M",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 30 },
    render: (r) => fmtPctSigned(r.pct_1m) },
  { key: "pct_3m",        label: "% 3M",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 50 },
    render: (r) => fmtPctSigned(r.pct_3m) },
  { key: "pct_6m",        label: "% 6M",    w: 78,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 75 },
    render: (r) => fmtPctSigned(r.pct_6m) },
  { key: "rsi_14",        label: "RSI 14",  w: 64,  align: "right", sortable: true,
    render: (r) => fmt2(r.rsi_14) },
  { key: "macd_hist_pct", label: "MACD %",  w: 72,  align: "right", sortable: true,
    heat: { kind: "div", anchor: 2 },
    render: (r) => fmtPctSigned(r.macd_hist_pct) },
  { key: "bb_pct_b",      label: "%B",      w: 54,  align: "right", sortable: true,
    render: (r) => fmt2(r.bb_pct_b) },
  { key: "beta",          label: "Beta",    w: 58,  align: "right", sortable: true,
    render: (r) => r.beta == null ? fmt2(null)
      : `<span title="${escapeHtml(betaTitle(r.beta_meta))}">${fmt2(r.beta)}${r.beta_meta && r.beta_meta.method === "prior" ? ' <span class="muted-tag">prior</span>' : ""}</span>` },
  { key: "model_price",   label: "Model 12M", w: 88, align: "right", sortable: true,
    render: (r) => r.model_price == null ? fmt2(null) : fmtMoney(r.model_price, r.currency) },
  { key: "model_mu",      label: "Model μ", w: 66,  align: "right", sortable: true,
    render: (r) => r.model_mu == null ? fmt2(null) : `${(r.model_mu * 100).toFixed(1)}%` },
  { key: "sector",        label: "Sector",  w: 130, align: "left",  sortable: true,
    render: (r) => escapeHtml(r.sector || ""), td_cls: "left" },
  { key: "industry",      label: "Industry",w: 160, align: "left",  sortable: true,
    render: (r) => escapeHtml(r.industry || ""), td_cls: "left" },
  /* Fwd P/E, PEG, EV/Rev, EV/EBITDA, D/E: dynamic blue ramp, favor low (cheaper /
     less levered currently on screen = most blue). Op Mgn, Curr Ratio, Div Yield:
     favor high (more profitable / more liquid / more income = most blue). n/a
     always renders with no background. */
  ynum("forward_pe", "Fwd P/E", 64, "low"),
  ynum("peg", "PEG", 58, "low"),
  ynum("ev_revenue", "EV/Rev", 68, "low"),
  ynum("ev_ebitda", "EV/EBITDA", 78, "low"),
  ynum("operating_margin", "Op Mgn", 68, "high", fmtPctDirect),
  ynum("debt_equity", "D/E", 64, "low", fmtPctNum),
  ynum("current_ratio", "Curr Ratio", 78, "high"),
  ynum("dividend_yield", "Div Yield", 78, "high", fmtPctDirect),
  /* Extended fundamentals — same yo_dyn ramp family as the block above, so
     the per-view Off / 2C-Quantile / Quantile / Min-Max background modes apply. Favor
     "low" for price multiples and payout (cheaper / more sustainable = blue),
     "high" for returns, margins, growth, yield and liquidity. */
  ynum("price_book", "P/B", 56, "low"),
  ynum("roe", "ROE", 64, "high", fmtPctDirect),
  ynum("roa", "ROA", 64, "high", fmtPctDirect),
  ynum("gross_margin", "Gross Mgn", 74, "high", fmtPctDirect),
  ynum("profit_margin", "Net Mgn", 68, "high", fmtPctDirect),
  ynum("fcf_yield", "FCF Yield", 74, "high", fmtPctDirect),
  ynum("revenue_growth", "Rev Grw", 68, "high", fmtPctDirect),
  ynum("earnings_growth", "EPS Grw", 68, "high", fmtPctDirect),
  ynum("quick_ratio", "Quick Ratio", 82, "high"),
  ynum("payout_ratio", "Payout %", 72, "low", fmtPctDirect),
  /* Analyst recommendation mean: 1 = Strong Buy → 5 = Sell. Lower is more
     bullish, so it colors like any other fundamentals column with favor:"low"
     — the favorable (low) end reads blue, the sell side (high) reads orange. */
  { key: "analyst_rating",label: "Rating",  w: 64,  align: "right", sortable: true,
    heat: { kind: "yo_dyn", favor: "low" },
    render: (r) => viaTip(r, fmt2(r.recommendation_mean), false),
    sortValue: (r) => r.recommendation_mean },
  { key: "rec_trend_fh", label: "Rec Δ6M", w: 72, align: "center", sortable: true,
    sortValue: (r) => recTrendScore(r.rec_trend_fh),
    render: (r) => recTrendCell(r.rec_trend_fh, r) },
  { key: "insider_mspr", label: "MSPR", w: 62, align: "center", sortable: true,
    sortValue: (r) => r.insider_mspr?.mspr ?? null,
    render: (r) => msprBadge(r.insider_mspr, r) },
  /* Target upside derived client-side from analyst mean target and last price. */
  { key: "target_upside_pct", label: "Target Δ", w: 86, align: "right", sortable: true,
    heat: { kind: "div", anchor: 30 },
    render: (r) => {
      const t = r.target_mean_price, p = r.price;
      if (t == null || p == null || !isFinite(t) || !isFinite(p) || p <= 0) return fmtPctSigned(null);
      return viaTip(r, fmtPctSigned((t / p - 1) * 100), true);
    },
    sortValue: (r) => {
      const t = r.target_mean_price, p = r.price;
      if (t == null || p == null || !isFinite(t) || !isFinite(p) || p <= 0) return null;
      return (t / p - 1) * 100;
    }
  },
  { key: "w52_high",      label: "52W High",w: 90,  align: "right", sortable: true,
    render: (r) => fmtMoney(r.w52_high, r.currency) },
  { key: "w52_low",       label: "52W Low", w: 90,  align: "right", sortable: true,
    render: (r) => fmtMoney(r.w52_low, r.currency) },
  { key: "news_sentiment", label: "NS", w: 48, align: "center", sortable: true,
    sortValue: (r) => r.news_sentiment?.news?.score ?? null,
    render: (r) => nsDot(r.news_sentiment, r.symbol) },
  /* Weight follows the active weighting at once; the rest arrive with analytics. */
  { key: "weight", label: "Weight", w: 64, align: "right", sortable: true,
    sortValue: (r) => TBL.w[r.symbol] ?? null,
    render: (r) => invBarCell((TBL.w[r.symbol] || 0) * 100, "w", TBL,
      STATE.mode === "cap" && !TBL.w[r.symbol] && r.quote_type && r.quote_type !== "EQUITY"
        ? ' data-tip="Funds have no market cap, so Cap leaves them out."' : "", TBL.w[r.symbol] > 0 ? null : "0%") },
  { key: "risk", label: "Risk", w: 60, align: "right", sortable: true,
    sortValue: (r) => TBL.risk[r.symbol]?.share ?? null,
    render: (r) => tblRisk(r, (x, w) => invBarCell(x.share * 100, "r", TBL, "", w > 0 ? riskShareText(x.share * 100, w, true) : "0%")) },
  { key: "risk_w", label: "Risk/Wt", w: 60, align: "right", sortable: true,
    sortValue: (r) => (TBL.w[r.symbol] > 0 ? TBL.risk[r.symbol]?.ratio ?? null : null),
    render: (r) => tblRisk(r, (x, w) => !(w > 0) ? TBL_DASH : x.ratio < 0.25 ? '<span class="na">≈0</span>' : `${x.ratio.toFixed(1)}×`) },
  { get label() { return `Contrib ${STATE.period}`; }, key: "contrib", w: 76, align: "right", sortable: true,
    sortValue: (r) => TBL.contrib[r.symbol] ?? null,
    render: (r) => TBL.contrib[r.symbol] != null ? `<span class="${invPtsCls(TBL.contrib[r.symbol])}">${invPts(TBL.contrib[r.symbol])}</span>` : TBL.wait ? TBL_WAIT : TBL_DASH },
  { key: "vol", label: "Vol", w: 50, align: "right", sortable: true,
    sortValue: (r) => TBL.risk[r.symbol]?.vol ?? null,
    render: (r) => tblRisk(r, (x) => `${Math.round(x.vol * 100)}%`) },
  { key: "corr", label: "Corr", w: 50, align: "right", sortable: true,
    sortValue: (r) => TBL.risk[r.symbol]?.corr ?? null,
    render: (r) => tblRisk(r, (x) => (Math.abs(x.corr) < 0.005 ? "0.00" : x.corr.toFixed(2).replace("-", "−"))) },
  { key: "next_earnings", label: "Earnings", w: 64, align: "right", sortable: true,
    sortValue: (r) => (r.next_earnings >= TBL.today ? r.next_earnings : null),
    render: (r) => (r.next_earnings >= TBL.today ? fmtDateMD(`${r.next_earnings}T12:00`) : TBL_DASH) },
];

/* Short hover descriptions for the column-header info icons.
   Long-form versions with formulas live in the About / Column Guide modal. */
const COL_INFO = {
  symbol:        "Exchange ticker symbol (e.g. AAPL, NVDA, XLK).",
  logo:          "Brand logo for the company or fund, found through the company's US line when it has one. Initials when no logo is found. Purely visual — no data column behind it.",
  name:          "Full company or fund name from Yahoo Finance.",
  price:         "Last available closing price, converted to the selected display currency (see FX selector in the top bar).",
  market_cap:    "Total market value of all outstanding shares (Price × Shares Outstanding), converted to the display currency.",
  ps_ratio:      "Price-to-Sales: market cap ÷ trailing-12-month revenue. Lower is generally cheaper.",
  pe_ratio:      "Price-to-Earnings: price ÷ trailing-12-month EPS. n/a when earnings are negative (not meaningful). Lower is generally cheaper; above 50 implies heavy growth pricing.",
  pct_ytd:       "Total return since the last close of the previous year (dividend-adjusted closes).",
  spark:         "Sparkline of the last 252 trading days. Green if 1Y return is positive, red otherwise.",
  pct_1y:        "Total return over the last 365 calendar days, from the last close on or before that date (dividend-adjusted closes, so dividends count).",
  delta_ath:     "Distance from the highest close in the table row's 2-year history window. 0% = at that high; full bar = 50% below it.",
  rs_rank:       "Relative Strength: 12 monthly bars showing where each month's close ranked within its trailing-12-month price range.",
  earnings_surprise: "EPS Surprise history: up to 8 quarters, most-recent right. Green bar = beat, red = miss. Height = magnitude (capped ±10%). Source: Yahoo Finance.",
  rec_trend_fh:      "Recommendation Trend Δ6M: change in the analyst consensus score between the oldest and newest of Finnhub's monthly snapshots (up to 6). Score = (2×Strong Buy + Buy − Sell − 2×Strong Sell) / total, from −2 to +2. Requires a Finnhub key.",
  insider_mspr:      "MSPR — Monthly Share Purchase Ratio. Finnhub aggregates Form 4 filings into a single score: +100 = all insiders buying, −100 = all selling. Positive = net insider buying signal. Requires a Finnhub key.",
  above_sma_20:  "20-day Simple Moving Average flag. ▲ price above SMA (bullish), ▼ below (bearish). ~1 month of trading days.",
  above_sma_50:  "50-day Simple Moving Average flag. ▲ price above SMA (bullish), ▼ below (bearish). ~1 quarter of trading days.",
  above_sma_200: "200-day Simple Moving Average flag. ▲ price above SMA (bullish), ▼ below (bearish). ~1 year of trading days.",
  pct_1d:        "Price return over the last trading session (latest close vs. the prior close).",
  pct_2d:        "Price return over the last two trading sessions. Trading bars, not calendar days, so weekends and holidays don't shorten the window.",
  pct_1w:        "Total return over the last 7 calendar days (dividend-adjusted closes).",
  pct_1m:        "Total return over the last 30 calendar days (dividend-adjusted closes).",
  pct_3m:        "Total return over the last 91 calendar days (dividend-adjusted closes).",
  pct_6m:        "Total return over the last 182 calendar days (dividend-adjusted closes).",
  rsi_14:        "14-day Relative Strength Index. Below 30 is oversold, above 70 is overbought.",
  macd_hist_pct: "MACD histogram as a percent of price. Positive means MACD is above its signal line; negative means momentum is fading.",
  bb_pct_b:      "Bollinger %B. 0 = lower band, 0.5 = middle band, 1 = upper band. Above 1 or below 0 means price is outside the bands.",
  beta:          "The app's beta: 3 years of daily returns against the listing's home index in its own currency (S&P 500, DAX, FTSE All-Share, TOPIX…), slope-winsorised and age-weighted (Welch's BSWA), shrunk 10% toward 1. A secondary listing uses the company's home line (via …); a fund the index it tracks best. Under a year of history a 1-year OLS; under 151 days the prior, 1. Around 1 moves with its market; above 1 amplifies it. Hover a cell for its own; Settings → Model price.",
  model_price:   "The model price in 12 months: today's price × e^μ, μ = the local short rate + β × the equity premium + the analysts' small α (capm.py). The same number as the stock window's and the export's. A model, not a forecast with an edge.",
  model_mu:      "The model's expected return a year: r_f (local) + β × ERP + α. α is the analysts' relative optimism × IC × 0.42, at most ~±2.5%.",
  sector:        "GICS sector (e.g. Technology, Energy) reported by Yahoo Finance.",
  industry:      "GICS sub-industry — narrower than sector.",
  forward_pe:    "Forward Price/Earnings: price ÷ the consensus EPS estimate for the next fiscal year. n/a when that estimate is negative. Lower is generally cheaper.",
  peg:           "PEG ratio: P/E ÷ expected annual EPS growth in percent (Yahoo's 5-year estimate). Around 1 is the classic 'fair' mark; n/a when growth is negative. Very low values can also reflect weak forecasts.",
  ev_revenue:    "Enterprise Value ÷ trailing-12-month revenue, EV = market cap + total debt − cash. Useful when earnings are noisy or negative; lower usually means cheaper on sales.",
  ev_ebitda:     "Enterprise Value ÷ trailing-12-month EBITDA, EV = market cap + total debt − cash. Capital-structure-neutral; n/a when EBITDA is negative.",
  operating_margin: "Operating income ÷ revenue, trailing 12 months. Higher means more profit retained after core operating costs.",
  debt_equity:   "Debt-to-equity, in percent: total debt ÷ shareholders' equity × 100, most recent quarter. 100% means debt equals equity (1.0×); higher means more leverage. n/a when equity is negative.",
  current_ratio: "Current assets divided by current liabilities. Above 1 usually signals better short-term liquidity.",
  dividend_yield: "Annual cash dividend divided by price. Higher yields can support total return but may also reflect risk.",
  price_book:    "Price-to-Book: market cap ÷ book value of equity. Below 1 can signal value (or distressed assets); less meaningful for asset-light businesses.",
  roe:           "Return on Equity: trailing net income ÷ shareholder equity. Higher means more profit per dollar of equity; can be inflated by leverage.",
  roa:           "Return on Assets: trailing net income ÷ total assets. Leverage-neutral profitability — useful to cross-check a high ROE.",
  gross_margin:  "Gross margin: (revenue − cost of goods) ÷ revenue. Higher means more pricing power and production efficiency.",
  profit_margin: "Net profit margin: trailing net income ÷ revenue. The bottom-line margin after all costs, interest, and tax.",
  fcf_yield:     "Free-cash-flow yield: trailing free cash flow ÷ market cap, both in the currency of the financial statements (converted at spot for ADRs). A cash-based valuation check — higher means more cash generated per dollar of price.",
  revenue_growth: "Year-over-year revenue growth (most recent quarter vs the same quarter last year).",
  earnings_growth: "Year-over-year earnings growth (most recent quarter vs the same quarter last year). Very large values usually reflect a small base-year number.",
  quick_ratio:   "Quick ratio: (current assets − inventory) ÷ current liabilities. Stricter liquidity test than the current ratio; above 1 covers near-term obligations without selling inventory.",
  payout_ratio:  "Dividend payout ratio: dividends ÷ net income. Lower is more sustainable and leaves room to grow the dividend; above 100% means paying out more than earned.",
  analyst_rating:"Mean analyst recommendation on Yahoo's scale: 1 Strong Buy, 2 Buy, 3 Hold, 4 Underperform, 5 Sell. Lower is more bullish.",
  target_upside_pct: "Mean analyst price target ÷ current price − 1, signed (positive = upside). A price return: dividends are not included.",
  w52_high:      "Highest daily close over the trailing 52 weeks (dividend-adjusted closes; Yahoo's quoted 52-week high uses intraday prices, so it can sit slightly above).",
  w52_low:       "Lowest daily close over the trailing 52 weeks (dividend-adjusted closes; Yahoo's quoted 52-week low uses intraday prices).",
  weight: "This holding's share of the portfolio under the active weighting: Equal, Cap, a saved set, or Book on the red tab.",
  risk: "This holding's share of the portfolio's risk (variance): last 1 year of daily returns, in the display currency. It does not change with the chart's period. Adds up to 100%. Under a quarter of its weight reads ≈0%.",
  risk_w: "Risk ÷ Weight. Above 1× the holding adds more risk than its size; below 1× it steadies the portfolio. ≈0 means it barely adds any, or lowers it.",
  contrib: "Points of the portfolio's return over the chart's period that came from this holding. Adds up to the chart's return.",
  vol: "How much this holding moves: annualised volatility of its daily returns, last 1 year, in the display currency.",
  corr: "How closely this holding moves with the portfolio: correlation of its daily returns with the portfolio's, last 1 year. Vol × Corr ÷ the portfolio's Vol is exactly Risk ÷ Weight.",
  next_earnings: "Next earnings date, from Yahoo's calendar for the company's primary line. A dash for funds, or when no date is published.",
  news_sentiment: "Two dots, two independent reads of the same headlines. Left: the Market read — how prices have historically reacted to news like this, as a percentile of its own history (only the tails are called; the middle is \"No edge\"). Right: the News read — what the news says, lens by lens (Financials, Outlook, Competition, Regulation, Street view). Green = bullish, grey = mixed / no edge, red = bearish, hollow = no read. Hover for the full card. Sorts by the News read.",
};

/* Short (~40-55 char) inline descriptions for the Customize Columns modal —
   distinct from COL_INFO's full hover-tooltip text used elsewhere. */
const COL_INFO_SHORT = {
  symbol: "Exchange ticker symbol",
  weight: "Share of the portfolio",
  risk: "Share of the portfolio's risk, last 1Y",
  risk_w: "Risk ÷ Weight",
  contrib: "Points of the chart's return from it",
  vol: "Annualised volatility, last 1Y",
  corr: "Correlation with the portfolio, last 1Y",
  next_earnings: "Next earnings date",
  logo: "Company/fund logo",
  name: "Full company or fund name",
  price: "Last price, in display currency",
  market_cap: "Price × shares outstanding",
  ps_ratio: "Price ÷ trailing sales",
  pe_ratio: "Price ÷ trailing EPS",
  pct_ytd: "Return since last year's close",
  spark: "252-day price sparkline",
  pct_1y: "Total return, last 365 days",
  delta_ath: "% below 2Y high",
  rs_rank: "12-month relative strength",
  earnings_surprise: "EPS beat/miss, last 8 quarters",
  rec_trend_fh: "Analyst consensus Δ, 6 months",
  insider_mspr: "Insider buy/sell ratio (Form 4)",
  above_sma_20: "Price vs. 20-day average",
  above_sma_50: "Price vs. 50-day average",
  above_sma_200: "Price vs. 200-day average",
  pct_1d: "Return, last session",
  pct_2d: "Return, last 2 sessions",
  pct_1w: "Return, last 7 days",
  pct_1m: "Return, last 30 days",
  pct_3m: "Return, last 91 days",
  pct_6m: "Return, last 182 days",
  rsi_14: "14-day Relative Strength Index",
  macd_hist_pct: "MACD histogram, % of price",
  bb_pct_b: "Position within Bollinger Bands",
  beta: "Beta vs the home index (3Y daily)",
  model_price: "Model price, 12 months",
  model_mu: "Model expected return",
  sector: "GICS sector",
  industry: "GICS sub-industry",
  forward_pe: "Price ÷ next-FY EPS estimate",
  peg: "P/E ÷ expected earnings growth",
  ev_revenue: "Enterprise value ÷ revenue",
  ev_ebitda: "Enterprise value ÷ EBITDA",
  operating_margin: "Operating profit ÷ revenue",
  debt_equity: "Total debt ÷ equity, in %",
  current_ratio: "Current assets ÷ liabilities",
  dividend_yield: "Annual dividend ÷ price",
  price_book: "Price ÷ book value of equity",
  roe: "Net income ÷ shareholder equity",
  roa: "Net income ÷ total assets",
  gross_margin: "Gross profit ÷ revenue",
  profit_margin: "Net income ÷ revenue",
  fcf_yield: "Free cash flow ÷ market cap",
  revenue_growth: "Revenue growth, YoY",
  earnings_growth: "Earnings growth, YoY",
  quick_ratio: "Liquid assets ÷ liabilities",
  payout_ratio: "Dividends ÷ net income",
  analyst_rating: "Mean analyst rating, 1–5",
  target_upside_pct: "Upside to mean price target",
  w52_high: "Highest close, trailing 52 weeks",
  w52_low: "Lowest close, trailing 52 weeks",
  news_sentiment: "Market read and News read, side by side",
};

/* Category grouping for the Customize Columns modal — purely a display
   grouping, has no effect on rendering order in the actual table. */
const COL_GROUP = {
  weight: "Portfolio", risk: "Portfolio", risk_w: "Portfolio", contrib: "Portfolio",
  vol: "Portfolio", corr: "Portfolio", next_earnings: "Portfolio",
  logo: "Core", symbol: "Core", name: "Core", price: "Core", market_cap: "Core",
  sector: "Core", industry: "Core",
  ps_ratio: "Valuation", pe_ratio: "Valuation", forward_pe: "Valuation",
  peg: "Valuation", ev_revenue: "Valuation", ev_ebitda: "Valuation",
  price_book: "Valuation", fcf_yield: "Valuation",
  operating_margin: "Profitability & Leverage", debt_equity: "Profitability & Leverage",
  current_ratio: "Profitability & Leverage", dividend_yield: "Profitability & Leverage",
  roe: "Profitability & Leverage", roa: "Profitability & Leverage",
  gross_margin: "Profitability & Leverage", profit_margin: "Profitability & Leverage",
  quick_ratio: "Profitability & Leverage", payout_ratio: "Profitability & Leverage",
  revenue_growth: "Profitability & Leverage", earnings_growth: "Profitability & Leverage",
  pct_ytd: "Returns", pct_1y: "Returns", pct_1d: "Returns", pct_2d: "Returns",
  pct_1w: "Returns", pct_1m: "Returns",
  pct_3m: "Returns", pct_6m: "Returns", target_upside_pct: "Returns",
  spark: "Technical & Momentum", delta_ath: "Technical & Momentum", rs_rank: "Technical & Momentum",
  above_sma_20: "Technical & Momentum", above_sma_50: "Technical & Momentum", above_sma_200: "Technical & Momentum",
  rsi_14: "Technical & Momentum", macd_hist_pct: "Technical & Momentum", bb_pct_b: "Technical & Momentum",
  beta: "Technical & Momentum", model_price: "Valuation", model_mu: "Valuation", w52_high: "Technical & Momentum", w52_low: "Technical & Momentum",
  analyst_rating: "Analyst & Sentiment", earnings_surprise: "Analyst & Sentiment",
  rec_trend_fh: "Analyst & Sentiment", insider_mspr: "Analyst & Sentiment", news_sentiment: "Analyst & Sentiment",
};
const COL_GROUP_ORDER = ["Core", "Portfolio", "Valuation", "Profitability & Leverage", "Returns", "Technical & Momentum", "Analyst & Sentiment"];

let DATA = [];
let SORT = { key: "pct_ytd", dir: -1 };

/* ===========================================================================
 * Column views (Pass D)
 * ---------------------------------------------------------------------------
 * COLS is the registry of every available column. BUILTIN_VIEWS holds the
 * three preset column lists and BUILTIN_VIEW_HEAT their factory color modes.
 * Built-in views are editable in place: STATE.builtinOverrides layers per-view
 * column/color deltas on top of the factory definition (custom views carry
 * their own columns + color map). All rendering goes through getActiveColumns()
 * / getViewHeat() so consumers never need to know whether the active view is
 * built-in-with-override or custom.
 *
 * To add a new column: append a registry entry to COLS above (with key,
 * label, render, optional heat/align/sortable/sortValue), add a COL_INFO
 * tooltip, and — if it belongs in a preset — add its key to BUILTIN_VIEWS
 * here. The registry is the single source of truth; no other code path
 * should hardcode column keys outside that table.
 * --------------------------------------------------------------------------- */
const BUILTIN_VIEWS = {
  "Default":      ["logo","symbol","name","weight","risk","price","market_cap","pe_ratio","pct_ytd","spark","pct_1y","delta_ath","rs_rank","above_sma_20","above_sma_50","above_sma_200","earnings_surprise","rec_trend_fh","insider_mspr","news_sentiment"],
  "Fundamentals": ["symbol","price","market_cap","sector","industry","ps_ratio","pe_ratio","forward_pe","peg","ev_revenue","ev_ebitda","operating_margin","debt_equity","current_ratio","dividend_yield","beta","model_price","model_mu","earnings_surprise","rec_trend_fh","insider_mspr"],
  "Momentum":     ["symbol","price","pct_1w","pct_1m","pct_3m","pct_6m","pct_ytd","rsi_14","macd_hist_pct","bb_pct_b","beta","spark","pct_1y","delta_ath","rs_rank","earnings_surprise","rec_trend_fh","insider_mspr","above_sma_20","above_sma_50","above_sma_200","news_sentiment"],
  "Manager":      ["logo","symbol","name","weight","risk","risk_w","contrib","pct_1d","beta","vol","corr","model_mu","target_upside_pct","delta_ath","next_earnings","news_sentiment"],
};
const BUILTIN_ORDER = ["Default", "Fundamentals", "Momentum", "Manager"];
const BUILTIN_SORT = { "Manager": "weight" };
/* Factory per-view color-coding ("heat") defaults. Only columns whose default
 * mode should DEVIATE from the column's intrinsic default (minmax for yo_dyn,
 * on for div) need an entry here — everything else falls back automatically.
 * This is what makes the color type a property of the view: EV/EBITDA is
 * quantile-shaded in Fundamentals but min-max wherever else it appears. */
const BUILTIN_VIEW_HEAT = {
  "Fundamentals": { ev_ebitda: "quantile" },
};
const COLS_BY_KEY = Object.fromEntries(COLS.map(c => [c.key, c]));

/* What the holdings table reads for the rows on screen, set at the top of
 * render(). The payload comes from this tab's map under this weighting and
 * period, never STATE.analytics: a switch can't pair new rows with an old total.
 * `wait` (the moving bar) ends when this payload's request has answered, either way. */
const TBL = { w: {}, max: 1, a: null, risk: {}, contrib: {}, wait: false, today: "", rows: [] };
const TBL_DASH = '<span class="na">—</span>', TBL_WAIT = '<span class="tbl-wait"></span>';
const tblRisk = (r, draw) => {
  const x = TBL.risk[r.symbol];
  return x ? draw(x, (TBL.w[r.symbol] || 0) * 100) : TBL.wait ? TBL_WAIT : TBL_DASH;
};
let _analyticsSettled = null, _analyticsAsking = false, _tblWaitTimer = 0;
const analyticsSettleKey = () => `${STATE.activeView}|${analyticsCacheKey(STATE.mode, STATE.period)}`;
function tblPrepare() {
  const a = currentAnalyticsMap()[analyticsCacheKey(STATE.mode, STATE.period)];
  const t = new Date();
  TBL.a = a && !a.error ? a : null;
  TBL.w = weightsForMode(STATE.mode);
  TBL.risk = TBL.a?.risk?.holdings || {};
  TBL.contrib = Object.fromEntries((TBL.a?.contribution || []).map(x => [x.symbol, x.contribution]));
  TBL.today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  TBL.max = Math.max(1, ...Object.values(TBL.w).map(x => x * 100), ...Object.values(TBL.risk).map(x => x.share * 100));
  TBL.wait = !TBL.a?.risk && _analyticsSettled !== analyticsSettleKey();
  clearTimeout(_tblWaitTimer);
  if (TBL.wait && DATA.length) {  // nothing asked for it (a build that failed): don't leave the bar running
    _tblWaitTimer = setTimeout(() => {
      if (!_analyticsAsking) { _analyticsSettled = analyticsSettleKey(); render(); }
    }, 4000);
  }
}

/* ---- The foot: one <tr> per entry of totalRows(). The rules are all in
 * analytics._holdings_totals (shared with the panels and the export); this only
 * draws them. Two figures are the client's, because they can't wait for analytics:
 * Weight follows the active weighting at once, and Earnings fills in the
 * background after the analytics answered. */
const TOTAL_BLANK = new Set(["logo", "symbol", "price", "model_price", "w52_high", "w52_low"]);
const TOTAL_GRAPHIC = new Set(["spark", "rs_rank", "earnings_surprise", "news_sentiment"]);
const TOTAL_TAGLESS = new Set([...TOTAL_GRAPHIC, "delta_ath", "sector", "industry"]);
const TOTAL_QUIET = 95;  // in shown percent
const covPct = (e) => Math.floor(e.cov * 100 + 1e-9), covAll = (e) => e.cov >= 1 - 1e-9;
const TOTAL_NAMES = { risk_w: "Risk ÷ Weight", contrib: "Contribution", vol: "Volatility", corr: "Correlation", news_sentiment: "News read" };
const WEIGHT_NAMES = { cap: "Cap", equal: "Equal", book: "Book", custom: "Custom" };
const totalPct = (e) => `${Math.round(e.v * 100)}%`;
const totalTop = (e) => `<span class="tbl-total-text">${escapeHtml(e.v)} ${Math.round(e.top[0][1] * 100)}%</span>`;
const noTip = (html) => html.replace(/ data-tip="[^"]*"/, "");
const TOTAL_CELL = {
  weight: totalPct, risk: totalPct, vol: totalPct,
  above_sma_20: totalPct, above_sma_50: totalPct, above_sma_200: totalPct,
  risk_w: (e) => `<span class="tbl-total-dim">${e.v.toFixed(1)}×</span>`,
  contrib: (e) => `<span class="${invPtsCls(e.v)}">${invPts(e.v)}</span>`,
  corr: (e) => e.v.toFixed(2),
  market_cap: (e) => fmtCompactMoney(e.v, TBL.a?.display_ccy),
  analyst_rating: (e) => fmt2(e.v),
  target_upside_pct: (e) => fmtPctSigned(e.v),
  spark: (e, T) => sparkSvg(e.v, T.pct_1y?.v),
  earnings_surprise: (e) => noTip(epsSurpriseBars(e.v)),
  rec_trend_fh: (e) => recTrendHtml(e.v),
  insider_mspr: (e) => noTip(msprBadge({ mspr: e.v })),
  news_sentiment: (e) => `<span class="ns-dots">${nsTierDot(null)}${nsTierDot(nsNewsTier(e.v))}</span>`,
  sector: totalTop, industry: totalTop,
  next_earnings: (e) => fmtDateMD(`${e.v}T12:00`),
};
function totalRows() {
  const held = DATA.filter(r => TBL.w[r.symbol] > 0).length, n = DATA.length;
  const soon = DATA.filter(r => TBL.w[r.symbol] > 0 && r.next_earnings >= TBL.today)
    .sort((a, b) => a.next_earnings.localeCompare(b.next_earnings)).slice(0, 4).map(r => [r.symbol, r.next_earnings]);
  const sum = Object.values(TBL.w).reduce((a, b) => a + b, 0);
  const named = WEIGHT_NAMES[STATE.mode] || String(STATE.mode).slice(7);
  const wi = !!wiActive();
  const out = [{ label: "Total", sub: `${held === n ? `${n} holdings` : `${held} of ${n} held`} · ${wi ? "What-if, " : ""}${named}`, wait: TBL.wait,
    totals: { ...TBL.a?.totals, weight: { rule: "sum", v: sum }, next_earnings: { rule: "next", v: soon[0]?.[1] ?? null, list: soon } } }];
  // A what-if: the second row is My Investments as held today, the red tab's
  // Book-mode total (whatif._book_total: live weights, as traded, same rules).
  const bt = wi ? wiCmpFor()?.book_total : null;
  if (bt?.totals) {
    out.push({ label: "My Investments", sub: `${bt.n_holdings} holdings · as held today`, wait: false, book: true,
               totals: { ...bt.totals, weight: { rule: "sum", v: 1 } } });
  }
  return out;
}
function totalCellHtml(c, e, row) {
  if (!e) return row.wait ? TBL_WAIT : TBL_DASH;
  if (e.v == null) return TBL_DASH;
  const T = row.totals, flat = row.flat;
  let html = (TOTAL_CELL[c.key] || (() => c.render(flat)))(e, T);
  if (c.heat?.kind === "div") html = `<span class="${invCls(e.v)}">${html}</span>`;
  if (e.cov == null || covPct(e) >= TOTAL_QUIET || TOTAL_TAGLESS.has(c.key)) return html;
  return `<span class="tbl-cov">${html}<small>${covPct(e)}%</small></span>`;
}
function renderTotalRows(cols) {
  const foot = $("#tfoot"); foot.innerHTML = "";
  if (!DATA.length) { TBL.rows = []; return; }
  TBL.rows = totalRows();
  const labelAt = cols[0]?.key === "logo" ? 1 : 0;
  TBL.rows.forEach((row, i) => {
    const tr = document.createElement("tr"); tr.className = "tbl-total";
    const T = row.totals;
    row.flat = Object.fromEntries(Object.entries(T).map(([k, x]) => [k, x.v]));
    cols.forEach((c, k) => {
      const td = document.createElement("td");
      if (c.align !== "right") td.className = c.align;
      if (k === labelAt) td.textContent = row.label;
      else if (c.key === "name") td.innerHTML = `<span class="tbl-total-sub">${escapeHtml(row.sub)}</span>`;
      else if (!TOTAL_BLANK.has(c.key)) {
        const e = T[c.key];
        td.innerHTML = totalCellHtml(c, e, row);
        if (TOTAL_GRAPHIC.has(c.key)) td.classList.add("tbl-total-graphic");
        if (c.bg && e?.v != null) td.style.cssText = c.bg(row.flat);
        if (e) { td.dataset.richTip = "total"; td.dataset.row = i; td.dataset.col = c.key; td.tabIndex = 0; }
      }
      tr.appendChild(td);
    });
    tr.classList.toggle("has-cov", !!tr.querySelector(".tbl-cov"));
    if (row.book) tr.classList.add("tbl-total-book");
    foot.appendChild(tr);
  });
  // Two rows in the sticky foot: the first sits on top of the second (a hidden
  // table measures 0, so a usual height stands in until the next render).
  if (TBL.rows.length > 1) {
    const h = foot.lastChild.offsetHeight || 34;
    foot.firstChild.querySelectorAll("td").forEach(td => { td.style.bottom = h + "px"; });
  }
}
const totalMult = (c) => (/P\/E/.test(c.label) ? "earnings yields, which add up" : "the inverse of each multiple, which adds up");
const TOTAL_TIP = {
  sum: () => "The holdings' weights added up.",
  risk: () => "Each holding's share of the portfolio's risk, added up. Always 100% of what could be measured.",
  ratio: () => "Risk ÷ Weight over the whole portfolio is 1× by definition: 100% of the risk on 100% of the weight.",
  contrib: () => `Adds up exactly to the chart's return for this period, in ${TBL.a.display_ccy}, with its rebalancing and costs.${viewIsBook(STATE.activeView) ? " It assumes today's weights for the whole period, so it is not your real result: My Investments has that." : ""}`,
  vol: (e) => `The portfolio's own volatility over 1 year, not an average. The holdings' weighted average is ${Math.round(e.avg * 100)}%; the ${Math.round(e.avg * 100) - Math.round(e.v * 100)} points between them are what diversification removes.`,
  corr: () => "Weighted average of each holding's correlation with the portfolio. Near 1, the portfolio moves as one; near 0, its holdings go their own way.",
  next: () => "The soonest report among the holdings.",
  harm: (e, c) => `Weighted harmonic mean${["pe_ratio", "ps_ratio", "ev_ebitda"].includes(c.key) ? ", the same as the Valuation panel" : ""}. It averages ${totalMult(c)}, then turns the result back into a multiple. Losses are left out.`,
  ret: (e, c) => `Weighted average of the holdings' own ${c.label.slice(2)} returns, each in its own currency, at today's weights.`,
  mean: () => "Weighted average of the holdings that have a figure.",
  loose: () => "Weighted average of the holdings' readings. It says how stretched the holdings are, not what the portfolio's own reading would be.",
  mcap: () => `Weighted average company size in ${TBL.a.display_ccy}, the same as the Valuation panel.`,
  beta: () => "Weights × betas, added up: the same as “Beta · holdings” in Risk & return.",
  mu: () => "Weighted average of the holdings' model returns. Each one uses its own market's rate.",
  upside: () => "Weighted average upside to the analysts' mean target, the same as the consensus card.",
  peak: () => "Weighted average of how far each holding is below its own 2-year high. The portfolio as a whole may sit closer to its own high.",
  spark: () => "Today's weights, each holding's last 12 months in its own currency, held without rebalancing. It ends on the % 1Y beside it.",
  rs: () => "Each month, the weighted average of the holdings' RS rank.",
  sma: (e, c) => `Share of the weight trading above its ${c.label.replace("MA", "")}-day average.`,
  eps: (e) => `Each quarter, the weighted average surprise, capped at ±10% like the bars.${e.beat != null ? ` Last quarter ${Math.round(e.beat * 100)}% of the covered weight beat.` : ""}`,
  news: (e) => `News read: the weighted average score${e.v != null ? `, ${fmtSig(e.v, 2)}` : ""}, read with the usual tiers. Market read stays empty: it is a rank for one share, and an average of ranks is not a rank.`,
  text: () => "The biggest groups, as a share of all the weight.",
};
function totalLadder(e, c) {
  if (e.rule !== "ret" || !TBL.a) return "";
  const ccy = TBL.a.display_ccy, span = c.label.slice(2);
  if (span !== TBL.a.period) return `<div class="tbl-tip-sec">The chart can differ: it counts in ${ccy}, rebalances and pays costs.</div>`;
  const held = (TBL.a.contribution || []).reduce((s, x) => s + x.weight * x.period_return, 0);
  const pct = (x) => (x == null ? "—" : `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`);
  return `<div class="tbl-tip-sec tbl-tip-grid"><span>This total, own currencies</span><b>${pct(e.v)}</b><span>The same holdings in ${ccy}</span><b>${pct(held)}</b><span>The chart, rebalanced, after costs</span><b>${pct(TBL.a.stats?.total_return)}</b></div>`;
}
const DESC_DEFAULT_KEYS = new Set(["weight","risk","risk_w","contrib","vol","corr","pct_ytd","pct_1y","pct_1w","pct_1m","pct_3m","pct_6m","delta_ath","market_cap","price","target_upside_pct"]);

/* ---- Effective view resolution ----------------------------------------
 * A view (built-in or custom) resolves to an effective {columns, heat}.
 * Built-in views layer a persisted override (STATE.builtinOverrides) on top
 * of the factory definition; custom views carry their own columns + heat.
 * All rendering + the customize modal read through these so no consumer needs
 * to know which flavour of view is active. */
function factoryColumnsFor(name) {
  return (BUILTIN_VIEWS[name] || BUILTIN_VIEWS["Default"]).slice();
}
function factoryHeatFor(name) {
  return Object.assign({}, BUILTIN_VIEW_HEAT[name] || {});
}
function getViewColumns(name) {
  const S = STATE;
  if (BUILTIN_VIEWS[name]) {
    const ov = (S.builtinOverrides || {})[name];
    if (ov && Array.isArray(ov.columns) && ov.columns.length) return ov.columns.slice();
    return factoryColumnsFor(name);
  }
  const cv = (S.customViews || {})[name];
  return cv && Array.isArray(cv.columns) ? cv.columns.slice() : factoryColumnsFor("Default");
}
/* Effective per-view color-mode map. For built-ins the factory map is the
 * base and the persisted override wins on a per-column basis; for customs the
 * stored map is authoritative. The override stores only explicit user deltas
 * (never the factory values) so a future factory change still reaches views
 * the user hasn't overridden for that column. */
function getViewHeat(name) {
  const S = STATE;
  if (BUILTIN_VIEWS[name]) {
    const ov = (S.builtinOverrides || {})[name];
    return Object.assign(factoryHeatFor(name), (ov && ov.heat) || {});
  }
  const cv = (S.customViews || {})[name];
  return Object.assign({}, (cv && cv.heat) || {});
}
function getActiveViewKeys() {
  return getViewColumns(STATE.activeViewName || "Default");
}
function getActiveColumns() {
  return getActiveViewKeys().map(k => COLS_BY_KEY[k]).filter(Boolean);
}
function defaultSortDirFor(key) {
  return DESC_DEFAULT_KEYS.has(key) ? -1 : 1;
}
function ensureSortKey() {
  /* If active view doesn't include the current sort column, fall back to
     a sensible default (pct_ytd if visible, else first sortable). */
  const active = getActiveColumns();
  const stillThere = active.find(c => c.key === SORT.key && c.sortable);
  if (stillThere) return;
  const ytd = active.find(c => c.key === "pct_ytd" && c.sortable);
  if (ytd) { SORT.key = "pct_ytd"; SORT.dir = -1; return; }
  const firstSortable = active.find(c => c.key === "weight") || active.find(c => c.sortable);
  SORT.key = firstSortable ? firstSortable.key : null;
  SORT.dir = SORT.key ? defaultSortDirFor(SORT.key) : -1;
}
