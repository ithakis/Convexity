"use strict";

/* ---- Information sections ---- */
function pctCell(v) {
  if (v == null || !isFinite(v)) return `<td class="na">—</td>`;
  const cls = v >= 0 ? "pos" : "neg";
  return `<td class="${cls}">${(v>=0?"+":"")+v.toFixed(2)}%</td>`;
}
const DETAIL_METRIC_INFO = {
  "Volume": {
    formula: String.raw`\text{shares traded today}`,
    desc: "Total shares traded in the latest session. It is a liquidity read, not a valuation signal.",
    range: "Compare it with Avg Volume. A large spike often means news, earnings, rebalancing, or stress."
  },
  "Avg Volume": {
    formula: String.raw`\overline{V} = \dfrac{1}{30}\sum_{t=1}^{30} V_t`,
    desc: "Average daily trading volume over the last 30 sessions, used as the baseline liquidity reference.",
    range: "If current volume is far above this level, participation is unusual and the move may be more informative."
  },
  "52W High": {
    formula: String.raw`\max_{t \,\in\, \text{last 52 weeks}} P_t`,
    desc: "Highest daily close in the trailing 52 weeks, on dividend-adjusted closes. Yahoo's quoted 52-week high uses intraday prices, so it can sit slightly above.",
    range: "Names near the high are often in strong trends; deep gaps below it indicate a prior drawdown."
  },
  "52W Low": {
    formula: String.raw`\min_{t \,\in\, \text{last 52 weeks}} P_t`,
    desc: "Lowest daily close in the trailing 52 weeks, on dividend-adjusted closes.",
    range: "Useful for judging whether a stock is still washed out or already recovering from its low."
  },
  "ATH": {
    formula: String.raw`\max_{t} P_t,\; t \in \text{full history}`,
    desc: "Highest daily close in the full available history (dividend-adjusted), not just the trailing year.",
    range: "The gap between spot and ATH is a quick read on how much prior optimism has been unwound."
  },
  "Market Cap": {
    formula: String.raw`MC = P \times \text{Shares Outstanding}`,
    desc: "Total equity value of the company at the current price, converted to the display currency.",
    range: "Useful for sizing the business and understanding whether you are buying a mega-cap, mid-cap, or micro-cap risk profile."
  },
  "Shares Out": {
    formula: String.raw`\text{issued shares currently outstanding}`,
    desc: "Number of shares currently outstanding. It moves with buybacks, issuance, stock-based comp, and corporate actions.",
    range: "Shrinking share counts support per-share growth; rising counts can dilute existing holders."
  },
  "Beta": {
    formula: String.raw`\beta = \dfrac{\mathrm{Cov}(r_i, r_m)}{\mathrm{Var}(r_m)}`,
    desc: "The app's beta: 3 years of daily returns against the listing's home index in local currency, slope-winsorised and age-weighted (Welch's BSWA), shrunk 10% toward 1 (Settings → Model price). A secondary listing is measured on the company's home line, a fund against the index that explains it best. The β(SPY) in the Performance header is a plain regression on SPY over the last year of daily returns (two years of weekly returns outside US trading hours), so the two can differ.",
    range: "Around 1 behaves like the market. Below 1 is more defensive; above 1.3 is usually high-beta growth or cyclicality. Beta is market sensitivity, not total volatility."
  },
  "Revenue (TTM)": {
    formula: String.raw`\text{sales over the trailing 12 months}`,
    desc: "Trailing-12-month revenue. This is the current annualised top-line scale of the business.",
    range: "Best used with growth and margin metrics. Sales alone say nothing about quality or profitability."
  },
  "Revenue Growth": {
    formula: String.raw`g = \dfrac{\text{Revenue}_{q}}{\text{Revenue}_{q-4}} - 1`,
    desc: "Year-over-year growth of the most recent quarter's revenue against the same quarter a year earlier.",
    range: "Mid-single digits is mature; teens are healthy; 30%+ usually implies high-growth expectations and tougher comps ahead."
  },
  "Free Cash Flow": {
    formula: String.raw`FCF = CFO - CapEx`,
    desc: "Cash left after operating cash flow covers capital expenditures. It is the cleanest internal funding source for buybacks, dividends, and debt paydown.",
    range: "Positive and rising is a quality signal. Negative FCF can be fine in investment-heavy businesses, but it raises the financing burden."
  },
  "FCF Yield": {
    formula: String.raw`FCF\ Yield = \dfrac{FCF}{\text{Market Cap}}`,
    desc: "Free cash flow scaled by equity value — the cash-flow analogue of an earnings yield. Both in the statement currency (an ADR's market cap is converted at spot).",
    range: "Low single digits is common for quality growth. High single digits can mean cheap cash generation or market skepticism."
  },
  "Fwd P/E": {
    formula: String.raw`\text{Fwd P/E} = \dfrac{P}{\widehat{\text{EPS}}_{\text{next FY}}}`,
    desc: "Price divided by the consensus EPS estimate for the next fiscal year. n/a when that estimate is negative.",
    range: "Lower than trailing P/E can indicate expected earnings growth; higher can mean analysts see an earnings dip ahead."
  },
  "P/E (TTM)": {
    formula: String.raw`P/E = \dfrac{P}{\text{EPS}_{TTM}}`,
    desc: "Trailing price-to-earnings multiple using the last 12 months of earnings. n/a for loss-makers (not meaningful).",
    range: "Broad-market quality names often live in the high teens to mid-20s. Very high multiples imply strong growth expectations."
  },
  "EV/EBITDA": {
    formula: String.raw`\dfrac{EV}{\text{EBITDA}_{TTM}},\quad EV = MC + \text{Debt} - \text{Cash}`,
    desc: "Enterprise value divided by trailing EBITDA. It compares the total business value to an operating cash-earnings proxy. n/a when EBITDA is negative.",
    range: "Useful across peers with different debt loads. Higher values usually mean better growth, higher quality, or richer pricing."
  },
  "EV/Revenue": {
    formula: String.raw`\dfrac{EV}{\text{Revenue}_{TTM}},\quad EV = MC + \text{Debt} - \text{Cash}`,
    desc: "Enterprise value divided by revenue. Often more informative than earnings multiples when margins are still immature.",
    range: "Best used for software, platforms, and cyclical turnarounds where earnings are temporarily noisy."
  },
  "Operating Mgn": {
    formula: String.raw`\text{Operating Margin} = \dfrac{\text{Operating Income}}{Revenue}`,
    desc: "Share of revenue left after core operating costs, before interest and taxes.",
    range: "Higher usually means stronger business quality, pricing power, or scale. Compare within the same industry, not across all sectors."
  },
  "Gross Margin": {
    formula: String.raw`\text{Gross Margin} = \dfrac{Revenue - COGS}{Revenue}`,
    desc: "Share of revenue left after direct production or delivery costs.",
    range: "High gross margins often signal pricing power or software-like economics, but they need operating discipline to turn into profits."
  },
  "Profit Margin": {
    formula: String.raw`\text{Profit Margin} = \dfrac{\text{Net Income}}{Revenue}`,
    desc: "Net income as a share of revenue after all expenses.",
    range: "A compact measure of business efficiency, but it can swing with tax effects, interest costs, and one-off items."
  },
  "ROE": {
    formula: String.raw`ROE = \dfrac{\text{Net Income}_{TTM}}{\text{Shareholders' Equity}}`,
    desc: "Return on equity measures how efficiently management converts book equity into earnings.",
    range: "Higher is usually better, but leverage can inflate ROE, so read it together with D/E."
  },
  "D/E": {
    formula: String.raw`D/E = \dfrac{\text{Total Debt}}{\text{Shareholders' Equity}} \times 100\%`,
    desc: "Debt-to-equity in percent, most recent quarter. 100% means debt equals equity (a 1.0× ratio); total debt includes lease liabilities. n/a when equity is negative.",
    range: "Below ~50% is conservative for most industries; above ~200% is heavily levered. Banks, utilities and REITs run structurally higher. High values amplify returns in good times and pain in bad times."
  },
  "Earnings Growth": {
    formula: String.raw`g_E = \dfrac{\text{EPS}_{q}}{\text{EPS}_{q-4}} - 1`,
    desc: "Year-over-year growth of the most recent quarter's earnings per share against the same quarter a year earlier (net income growth when Yahoo has no EPS figure).",
    range: "Noisier than revenue growth: one-offs, tax items and a small base can swing it by hundreds of percent. Read it next to Revenue Growth; earnings outgrowing revenue means margins are expanding."
  },
  "ROA": {
    formula: String.raw`ROA = \dfrac{\text{Net Income}_{TTM}}{\text{Total Assets}}`,
    desc: "Return on assets: earnings generated per unit of everything the company owns, however it is financed. Unlike ROE it is not inflated by leverage.",
    range: "Above ~5% is solid for most industries, 10%+ strong. Banks and insurers run near 1% by construction; asset-light software can exceed 15%."
  },
  "Current Ratio": {
    formula: String.raw`\text{Current Ratio} = \dfrac{\text{Current Assets}}{\text{Current Liabilities}}`,
    desc: "Short-term liquidity, most recent quarter: whether assets turning into cash within a year cover obligations due within a year.",
    range: "Below 1 can signal a funding squeeze, though retailers and subscription businesses run below 1 comfortably. 1.5–3 is typical; very high can mean idle cash."
  },
  "Yield": {
    formula: String.raw`\text{Yield} = \dfrac{\text{Annual dividend per share}}{\text{Price}}`,
    desc: "Forward annual dividend as a percentage of today's price (trailing when no forward rate is published).",
    range: "2–4% is typical for mature payers. A yield far above the sector's often prices in a cut; check Payout alongside it."
  },
  "Rate": {
    formula: String.raw`\text{Rate} = \text{forward annual dividend per share}`,
    desc: "The dividend per share paid over the next twelve months at the current declared rate, in the listing currency.",
    range: "Look for a record of steady increases; a cut is usually a bigger price event than a missed raise."
  },
  "Payout": {
    formula: String.raw`\text{Payout} = \dfrac{\text{Dividends}_{TTM}}{\text{Net Income}_{TTM}}`,
    desc: "Share of trailing earnings paid out as dividends.",
    range: "Below ~60% leaves room to keep raising it. Above 100% means the dividend is paid from more than earnings and is at risk unless cash flow is much higher than earnings (REITs, MLPs)."
  },
  "Ex-Div Date": {
    formula: String.raw`\text{own the share before this date}`,
    desc: "The first trading day on which a buyer no longer receives the upcoming dividend. The price typically drops by about the dividend on that morning.",
    range: "A date in the past means the last payment; the next is usually a quarter later."
  },
};
function metricTipHtml(label, info) {
  if (!info) return "";
  return `
    <div class="pf-metric-tip" role="tooltip">
      <div class="mt-name">${escapeHtml(label)}</div>
      <div class="mt-formula">$$${info.formula}$$</div>
      <div class="mt-desc">${escapeHtml(info.desc)}</div>
      <div class="mt-range">${escapeHtml(info.range)}</div>
    </div>`;
}
function detailMetricCellHtml(item, idx) {
  const label = Array.isArray(item) ? item[0] : item.label;
  const value = Array.isArray(item) ? item[1] : item.value;
  const info = (Array.isArray(item) ? null : item.info) || DETAIL_METRIC_INFO[label];
  const dataAttr = info ? ` data-info="1" data-metric="${escapeHtml(label)}"` : "";
  const sideCls = idx % 2 ? " tip-right" : "";
  return `<div class="metric-tip-host${sideCls}"${dataAttr}><div class="k">${label}</div><div class="v">${value}</div>${metricTipHtml(label, info)}</div>`;
}
function renderDetailMetricGrid(items) {
  return `<div class="m-kv">${items.map((item, idx) => detailMetricCellHtml(item, idx)).join("")}</div>`;
}
function renderSections() {
  const d = DETAIL.data;
  const sec = $("#m-sections");
  // Statement figures (revenue, FCF) are in the reporting currency, which for
  // an ADR is not the trading one (TSM: TWD); market cap and dividend rate are
  // in the listing currency's major unit (GBP for a GBp quote).
  const finCcy = d.financial_currency || majorCcy(d.currency);
  const capCcy = majorCcy(d.currency);
  const fcfYield = d.fcf_yield !== undefined ? d.fcf_yield
    : ((finCcy === capCcy && d.free_cashflow != null && d.market_cap && isFinite(d.free_cashflow))
        ? d.free_cashflow / d.market_cap : null);

  // ---- Snapshot
  const snap = [
    ["Volume", fmtCompactNum(d.day_volume)],
    ["Avg Volume", fmtCompactNum(d.avg_volume)],
    ["52W High", fmtMoney(d.w52_high, d.currency)],
    ["52W Low", fmtMoney(d.w52_low, d.currency)],
    ["ATH", fmtMoney(d.ath, d.currency)],
    ["Market Cap", fmtCompactMoney(d.market_cap, capCcy)],
    ["Shares Out", fmtCompactNum(d.shares)],
    ["Beta", fmt2(d.beta)],
  ];

  // ---- Valuation
  const val = [
    ["Revenue (TTM)", fmtCompactMoney(d.total_revenue, finCcy)],
    ["Revenue Growth", fmtPctFrac(d.revenue_growth)],
    ["Free Cash Flow", fmtCompactMoney(d.free_cashflow, finCcy)],
    ["FCF Yield", fmtPctFrac(fcfYield)],
    ["Fwd P/E", fmt2(d.forward_pe)],
    ["P/E (TTM)", fmt2(d.pe)],
    ["EV/EBITDA", fmt2(d.ev_ebitda)],
    ["EV/Revenue", fmt2(d.ev_revenue)],
    ["Operating Mgn", fmtPctFrac(d.operating_margin)],
    ["Gross Margin", fmtPctFrac(d.gross_margin)],
    ["Profit Margin", fmtPctFrac(d.profit_margin)],
    ["ROE", fmtPctFrac(d.roe)],
    ["D/E", fmtPctNum(d.debt_equity)],
  ];

  // ---- Performance table
  const perf = d.performance || {};
  const labels = [["1d","1 Day"],["1w","1 Week"],["1m","1 Month"],["3m","3 Months"],["6m","6 Months"],["ytd","YTD"],["1y","1 Year"],["5y","5 Years"]];
  const sectorETF = d.sector_etf || "Sector";
  const perfRows = labels.map(([k,lbl]) => {
    const row = perf[k] || {};
    const s = row.stock, b = row.spy, c = row.sector;
    const dvs = (s != null && b != null) ? (s - b) : null;  // percentage points
    return `<tr>
      <td>${lbl}</td>
      ${pctCell(s)}${pctCell(b)}${pctCell(c)}
      ${dvs == null ? `<td class="na">—</td>` : `<td class="${dvs>=0?'pos':'neg'}">${(dvs>=0?'+':'')+dvs.toFixed(2)} pp</td>`}
    </tr>`;
  }).join("");

  const betaC = d.beta_computed, corrC = d.correlation_spy;
  const betaSec = d.beta_sector;

  // ---- Analyst
  let analystHtml = "";
  if (d.recommendation_mean != null || d.target_mean != null || (d.recommendations_trend && d.recommendations_trend.length)) {
    const recMean = d.recommendation_mean; // 1=Strong Buy ... 5=Strong Sell
    const recKey = (d.recommendation_key || "").replace("_", " ");
    const keyCls = recKey.includes("buy") ? "buy" : recKey.includes("sell") ? "sell" : "hold";
    // Needle position: 1 → left, 5 → right
    const needlePct = recMean != null ? Math.max(0, Math.min(100, ((recMean - 1) / 4) * 100)) : null;
    // Target bar: position current price between low and high
    let tbHtml = "";
    if (d.target_low != null && d.target_high != null && d.price != null) {
      const lo = Math.min(d.target_low, d.price), hi = Math.max(d.target_high, d.price);
      const pct = v => 6 + ((v - lo) / Math.max(0.0001, (hi - lo))) * 88;
      const upside = d.target_mean != null ? ((d.target_mean / d.price - 1) * 100) : null;
      tbHtml = `
        <div class="m-target-bar">
          <div class="tb-track"></div>
          <span class="tb-low">${fmtMoney(d.target_low, d.currency)}</span>
          <div class="tb-mark current" style="left:${pct(d.price).toFixed(1)}%" title="Current"></div>
          ${d.target_mean != null ? `<div class="tb-mark target" style="left:${pct(d.target_mean).toFixed(1)}%" title="Mean target"></div>` : ""}
          <span class="tb-high">${fmtMoney(d.target_high, d.currency)}</span>
        </div>
        <div class="m-target-labels">
          <span>Current <b>${fmtMoney(d.price, d.currency)}</b></span>
          <span>Mean target <b>${fmtMoney(d.target_mean, d.currency)}</b>
            ${upside != null ? `<span class="upside ${upside>=0?'pos':'neg'}">(${(upside>=0?'+':'')+upside.toFixed(1)}%)</span>` : ""}
            ${d.target_n_firms ? `<span style="color:var(--muted);font-weight:400"> · ${d.target_n_firms} firms</span>` : ""}
          </span>
        </div>
        ${targetContextHtml(d)}
      `;
    }
    // Latest recommendation distribution
    let recBars = "";
    if (d.recommendations_trend && d.recommendations_trend.length) {
      const r = d.recommendations_trend[0];
      const tot = (r.strongBuy||0) + (r.buy||0) + (r.hold||0) + (r.sell||0) + (r.strongSell||0);
      if (tot > 0) {
        recBars = `
          <div class="m-rec-bars">
            <div class="sb" style="flex:${r.strongBuy||0}" title="Strong Buy: ${r.strongBuy}">${r.strongBuy||""}</div>
            <div class="b"  style="flex:${r.buy||0}" title="Buy: ${r.buy}">${r.buy||""}</div>
            <div class="h"  style="flex:${r.hold||0}" title="Hold: ${r.hold}">${r.hold||""}</div>
            <div class="s"  style="flex:${r.sell||0}" title="Sell: ${r.sell}">${r.sell||""}</div>
            <div class="ss" style="flex:${r.strongSell||0}" title="Strong Sell: ${r.strongSell}">${r.strongSell||""}</div>
          </div>
          <div class="m-rec-legend">
            <span><i style="background:#15803d"></i>Strong Buy</span>
            <span><i style="background:#22c55e"></i>Buy</span>
            <span><i style="background:#eab308"></i>Hold</span>
            <span><i style="background:#f97316"></i>Sell</span>
            <span><i style="background:#dc2626"></i>Strong Sell</span>
          </div>`;
      }
    }
    analystHtml = `
      <div class="m-sec full">
        <h3>Analyst Coverage</h3>
        <div class="m-analyst-grid">
          <div>
            <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
              ${recKey ? `<span class="m-rec-key ${keyCls}">${escapeHtml(recKey)}</span>` : ""}
              ${recMean != null ? `<span style="font-size:12px;color:var(--muted);">Mean rating <b style="color:var(--text)">${recMean.toFixed(2)}</b> / 5</span>` : ""}
              ${d.num_analysts ? `<span style="font-size:12px;color:var(--muted);"${d.research_analysts ? ` data-tip="${escapeHtml(viaTipTxt(d.symbol, d.research_symbol, d.num_analysts, true))}"` : ""}>from <b style="color:var(--text)">${d.num_analysts}</b> analysts</span>` : ""}
            </div>
            ${needlePct != null ? `
              <div class="m-gauge"><div class="needle" style="left:${needlePct.toFixed(1)}%"></div></div>
              <div class="m-gauge-labels"><span>Strong Buy</span><span>Buy</span><span>Hold</span><span>Sell</span><span>Strong Sell</span></div>
            ` : ""}
            ${recBars}
          </div>
          <div>
            ${tbHtml || `<div class="m-summary">No price targets available.</div>`}
          </div>
        </div>
      </div>`;
  }

  // ---- Fundamentals
  const funda = [
    ["Revenue (TTM)", fmtCompactMoney(d.total_revenue, finCcy)],
    ["Revenue Growth", fmtPctFrac(d.revenue_growth)],
    ["Earnings Growth", fmtPctFrac(d.earnings_growth)],
    ["Free Cash Flow", fmtCompactMoney(d.free_cashflow, finCcy)],
    ["ROA", fmtPctFrac(d.roa)],
    ["Current Ratio", fmt2(d.current_ratio)],
  ];

  // ---- Dividend (only if any data)
  let divHtml = "";
  if (d.dividend_yield != null || d.dividend_rate != null || d.ex_div_date) {
    const divItems = [
      ["Yield", fmtPctDirect(d.dividend_yield)],
      ["Rate", fmtMoney(d.dividend_rate, capCcy)],
      ["Payout", fmtPctFrac(d.payout_ratio)],
      ["Ex-Div Date", d.ex_div_date || "—"],
    ];
    divHtml = `
      <div class="m-sec">
        <h3>Dividend</h3>
        ${renderDetailMetricGrid(divItems)}
      </div>`;
  }

  // ---- News
  let newsHtml = "";
  if (d.news && d.news.length) {
    newsHtml = `
      <div class="m-sec full">
        <h3>Latest News</h3>
        <ul class="m-news-list">
          ${d.news.map(n => `
            <li>
              ${n.link ? `<a href="${escapeHtml(n.link)}" target="_blank" rel="noopener">${escapeHtml(n.title)}</a>` : `<span>${escapeHtml(n.title)}</span>`}
              <div class="src">${escapeHtml(n.publisher || "")}${n.time ? " · " + relTime(n.time) : ""}</div>
            </li>`).join("")}
        </ul>
      </div>`;
  }

  // ---- About (its heading row carries the Earnings history button, C1)
  let aboutHtml = "";
  const ehFund = ["ETF", "MUTUALFUND", "INDEX"].includes(d.quote_type);
  const ehSlot = ehFund ? "" : `<span class="eh-slot" id="m-eh-slot"></span>`;
  if (d.summary) {
    aboutHtml = `
      <div class="m-sec full m-about">
        <h3>About${d.next_earnings ? ` · Next earnings: <b style="color:var(--text); font-weight:700">${fmtDateMDY(d.next_earnings)}</b>` : ""}</h3>${ehSlot}
        <div class="m-summary collapsed" id="m-summary">${escapeHtml(d.summary)}</div>
        <button class="m-summary-toggle" onclick="this.previousElementSibling.classList.toggle('collapsed'); this.textContent = this.previousElementSibling.classList.contains('collapsed') ? 'Show more' : 'Show less';">Show more</button>
      </div>`;
  } else if (d.next_earnings) {
    aboutHtml = `<div class="m-sec full m-about"><h3>Upcoming</h3>${ehSlot}<div class="m-summary">Next earnings: <b style="color:var(--text)">${fmtDateMDY(d.next_earnings)}</b></div></div>`;
  } else if (!ehFund) {
    // No profile and no date: a heading of its own, shown once Yahoo's
    // calendar has reports (ehButtonSync).
    aboutHtml = `<div class="m-sec full m-about" id="m-eh-sec" hidden><h3>Earnings</h3>${ehSlot}</div>`;
  }

  sec.innerHTML = `
    <div class="m-sec">
      <h3>Snapshot</h3>
      ${renderDetailMetricGrid(snap)}
    </div>
    <div class="m-sec">
      <h3>Valuation &amp; Profitability</h3>
      ${renderDetailMetricGrid(val)}
    </div>
    <div class="m-sec full">
      <h3>Performance vs Benchmarks
        ${betaC != null ? ` · <span class="sym-case">β(SPY)</span> <b style="color:var(--text); font-weight:700">${betaC.toFixed(2)}</b>` : ""}
        ${corrC != null ? ` · <span class="sym-case">ρ(SPY)</span> <b style="color:var(--text); font-weight:700">${corrC.toFixed(2)}</b>` : ""}
        ${betaSec != null ? ` · <span class="sym-case">β(${sectorETF})</span> <b style="color:var(--text); font-weight:700">${betaSec.toFixed(2)}</b>` : ""}
      </h3>
      <table class="m-perf">
        <thead><tr>
          <th>Window</th>
          <th><span class="legend" style="background:${getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()}"></span>${d.symbol}</th>
          <th><span class="legend" style="background:#8b5cf6"></span>S&amp;P 500</th>
          <th><span class="legend" style="background:#f59e0b"></span>${sectorETF}</th>
          <th title="The holding's return minus the S&amp;P 500's, in percentage points">vs SPY</th>
        </tr></thead>
        <tbody>${perfRows}</tbody>
      </table>
      ${d.stand_in ? `<div class="m-standin-foot">${escapeHtml(d.symbol)}'s returns reaching before ${fmtDateMDY(d.stand_in.since)} are ${escapeHtml(d.stand_in.symbol)}'s, in ${escapeHtml(d.currency)}.</div>` : ""}
    </div>
    ${analystHtml}
    <div class="m-sec">
      <h3>Fundamentals</h3>
      ${renderDetailMetricGrid(funda)}
    </div>
    ${divHtml || `<div class="m-sec"><h3>Profile</h3><div class="m-kv">
      <div><div class="k">Country</div><div class="v">${escapeHtml(d.country || "—")}</div></div>
      <div><div class="k">Employees</div><div class="v">${fmtCompactNum(d.employees)}</div></div>
      <div><div class="k">Exchange</div><div class="v">${escapeHtml(d.exchange || "—")}</div></div>
      <div><div class="k">Currency</div><div class="v">${escapeHtml(d.currency || "—")}</div></div>
    </div></div>`}
    ${newsHtml}
    ${aboutHtml}
  `;
  ehButtonSync();
  renderStatTipsKatex("#m-sections");
}

function fmtCompactNum(v) {
  if (v == null || !isFinite(v)) return "—";
  v = Number(v);
  const abs = Math.abs(v);
  if (abs >= 1e12) return (v/1e12).toFixed(2) + "T";
  if (abs >= 1e9)  return (v/1e9).toFixed(2) + "B";
  if (abs >= 1e6)  return (v/1e6).toFixed(2) + "M";
  if (abs >= 1e3)  return (v/1e3).toFixed(2) + "K";
  return v.toFixed(0);
}
function fmtPctFrac(v) {
  return (v == null || !isFinite(v)) ? "—" : fmtPctDirect(v);
}
function relTime(iso) {
  try {
    const t = new Date(iso).getTime();
    const diff = (Date.now() - t) / 1000;
    if (diff < 3600) return Math.max(1, Math.floor(diff/60)) + "m ago";
    if (diff < 86400) return Math.floor(diff/3600) + "h ago";
    if (diff < 86400*30) return Math.floor(diff/86400) + "d ago";
    return fmtDateMDY(iso);
  } catch { return ""; }
}

/* The topbar's "name · when" status (owner, 2026-10-28): a freshness pill,
   green when the portfolio was built today, amber when it is older. The
   stamp drops seconds and says "Yesterday" or "Oct 26" only when the day
   isn't today, so the topbar never shows a bare time from another day. */
function stampLabel(when) {
  const d = new Date(when);
  if (isNaN(d)) return "";
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 86400000);
  if (ago === 0) return hm;
  if (ago === 1) return `Yesterday ${hm}`;
  return `${fmtDateMD(d)} ${hm}`;
}
/* Rows Yahoo refused on their last fetch: an older row or a bare price stands
   in for them (fetcher._keep_last_good), or nothing at all. */
const notAnswered = () => DATA.filter(r => r && (r.error || r.kept_from || r.partial)).map(r => r.symbol);
function toastNotAnswered() {
  const n = notAnswered();
  if (n.length) toast(`Yahoo didn't answer for ${n.length > 4 ? `${n.length} of ${DATA.length} companies` : n.join(", ")}. Their last data stays on screen.`);
}
function statusHtml(name, when, stale) {
  const label = stampLabel(when);
  const d = new Date(when);
  const today = !isNaN(d) && d.toDateString() === new Date().toDateString();
  // Prices are brought up to date on opening a portfolio; the company data
  // (fundamentals, analysts) is from the last whole fetch.
  const view = VIEWS[name], whole = view?.prices_at ? new Date(view.saved_at) : null;
  const notes = [`Last updated ${d.toLocaleString()}`];
  if (whole && !isNaN(whole)) notes.push(`Company data from ${whole.toLocaleString()}`);
  const held = notAnswered();
  if (held.length) notes.push(`Yahoo didn't answer for ${held.join(", ")}: showing the last data it gave`);
  const pill = label
    ? `<span class="status-when${today && !stale ? "" : " old"}" title="${escapeHtml(notes.join("\n"))}"><span class="status-dot"></span>${escapeHtml(label)}</span>`
    : "";
  return `<span class="status-name">${escapeHtml(viewLabel(name))}</span>${pill}${stale ? `<span class="status-stale">stale</span>` : ""}`;
}
