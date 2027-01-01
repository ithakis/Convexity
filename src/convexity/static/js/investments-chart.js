"use strict";

/* Hover cards: plain words, then a breakdown, then the formula. `tex` is the
 * body of a LaTeX aligned block (owner, 2026-10-11: equations set like the
 * Portfolios tab's, the "=" signs lined up), typeset by _RICH_TIP's KaTeX
 * pass; `tech` is a plain muted line (an exchange, what the symbols mean). */
function invTip(title, body, rows, tech, tex) {
  const table = rows?.length ? `<table class="mt-table inv-tip-table"><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td class="${invCls(v)}">${invMoney(v, true)}</td></tr>`).join("")}</tbody></table>` : "";
  return `<div class="pf-metric-tip inv-tip" role="tooltip"><div class="mt-name">${title}</div>${body ? `<div class="mt-desc">${body}</div>` : ""}${table}${invTex(tex)}${tech ? `<div class="inv-tip-tech">${tech}</div>` : ""}</div>`;
}
const invTex = (tex) => tex ? `<div class="mt-formula">$$\\begin{aligned}${tex}\\end{aligned}$$</div>` : "";
/* Figures inside the formulas: money as text (its symbol and grouping, the
 * sign in math so it is a real minus), percent in math. */
const texEsc = (t) => String(t).replace(/[\\{}$%&#_^~]/g, (c) => c === "\\" ? "\\backslash " : "\\" + c);
function texMoney(v, signed) {
  if (!invOk(v)) return "\\text{—}";
  const x = fxConvert(v, INV.book?.ccy || "USD"), r = Math.round(Math.abs(x));
  return (x < 0 && r ? "-" : signed && r ? "+" : "") + `\\text{${texEsc(invSym() + r.toLocaleString(NUM_LOCALE))}}`;
}
function texPct(v, d = 1) {
  if (!invOk(v)) return "\\text{—}";
  const r = Number(v.toFixed(d));
  return (r < 0 ? "-" : r > 0 ? "+" : "") + Math.abs(r).toFixed(d) + "\\%";
}
const invTipFor = (fn) => (host) => INV.book?.headline ? fn(INV.book.headline, host) : "";
const invPos = (host) => (INV.book?.positions || []).find(x => x.symbol === host.dataset.sym);
const invWords = () => INV_PERIOD_WORDS[INV.period];
/* Your money: per year from a one-year span up, the period's own figure under
 * a year (Phase 3: never annualise a short period). */
const invLong = (h, p = INV.period) => (h.years?.[p] ?? 0) >= 1 - 1e-9;
const invMwr = (h, p = INV.period) => invLong(h, p) ? h.mwr_ann?.[p] : h.mwr?.[p];
const invTwrComparable = (h, p = INV.period) => invLong(h, p) ? h.twr_ann?.[p] : h.twr?.[p];
/* "over the last year", or "since you started (Mar 3, 2025)" when the book is
 * younger than the pill. */
const invSpan = (h) => h.since_start?.[INV.period] && INV.book?.series ? `since you started (${invDate(INV.book.series.dates[1] || INV.book.series.dates[0])})` : `over ${invWords()}`;
const invEstNote = (h) => h.dividends_est > 0 ? " It includes dividends estimated from Yahoo for payouts you haven't added." : "";
RICH_TIPS["inv:profit"] = invTipFor(h => {
  const est = h.dividends_est > 0;
  return invTip("Total profit since you started", "What your investments have earned you, after fees.",
    [["On what you still hold", h.profit_held], ["On what you sold", h.profit_sold], ["Dividends", h.dividends],
     ...(est ? [["Dividends, estimated", h.dividends_est]] : []), ...(h.fees ? [["Fees", -h.fees]] : []),
     ...(Math.abs(h.cash_fx || 0) >= 0.5 ? [["Currency on cash", h.cash_fx]] : [])],
    `V value now · In − Out the money you put in, less what you took out${est ? " · D̂ dividends estimated from Yahoo, gross" : ""}`,
    `\\text{Profit} &= V - (\\text{In} - \\text{Out})${est ? " + \\hat D" : ""} \\\\[3pt]`
    + ` &= ${texMoney(h.value)} - ${texMoney(h.net_deposits)}${est ? ` + ${texMoney(h.dividends_est)}` : ""} \\\\[3pt]`
    + ` &= ${texMoney(h.profit_total, true)}`);
});
/* Return's card also holds "Your money" (MWR) and the timing effect: the
 * owner found the two side by side a duplicate (2026-10-11). */
RICH_TIPS["inv:twr"] = invTipFor((h) => {
  const t = h.twr[INV.period], a = h.twr_ann?.[INV.period], s = h.bench_twr[INV.period];
  const yrs = h.years?.[INV.period] ?? 0, bn = invBench();
  const tech = `V value · D money in · W money out (estimated dividends too) · CF your flows, IRR = your money (MWR) · ${bn}: a fund with its dividends reinvested`;
  if (!invOk(t)) return invTip("How your investments performed", "Needs daily prices from Yahoo. Try ↻ Refresh.", null, tech);
  const ann = invLong(h) && invOk(a) && Math.abs(yrs - 1) > 0.02 ? `, or ${invPct(a)} a year` : "";
  const vs = invOk(s) ? ` The ${bn} returned ${invPct(s)} with its dividends reinvested, in ${escapeHtml(INV.book.ccy)}: you ${t >= s ? "beat" : "trailed"} it by ${Math.abs(t - s).toFixed(1)}%.` : "";
  const m = invMwr(h), tc = invTwrComparable(h), long = invLong(h), gap = invOk(m) && invOk(tc) ? m - tc : null;
  const why = !invOk(gap) ? "" : Math.abs(gap) < 0.3 ? " When you added money made little difference."
    : ` Your money grew ${Math.abs(gap).toFixed(1)} points ${gap > 0 ? "faster, because you added money before prices rose" : "slower, because more of your money went in before prices fell"}.`;
  const rows = invOk(m) ? `<table class="mt-table inv-tip-table"><tbody>
    <tr><th>Return</th><td class="${invCls(tc)}">${invPct(tc)}${long ? " / yr" : ""}</td></tr>
    <tr><th>Your money</th><td class="${invCls(m)}">${invPct(m)}${long ? " / yr" : ""}</td></tr>
    ${invOk(gap) ? `<tr><th>Timing</th><td class="${invCls(gap)}">${invPct(gap, 1, " pts")}</td></tr>` : ""}</tbody></table>` : "";
  const tex = `r_t &= \\frac{V_t + W_t}{V_{t-1} + D_t} - 1 \\\\[4pt]`
    + ` R_{\\text{${INV.period}}} &= \\prod_t \\left(1 + r_t\\right) - 1 = ${texPct(t)}`
    + (invOk(m) ? ` \\\\[4pt] 0 &= \\sum_k \\frac{CF_k}{(1 + \\text{IRR})^{\\tau_k}} \\;\\Rightarrow\\; \\text{IRR} = ${texPct(m)}${long ? "\\,/\\,\\text{yr}" : ""}` : "");
  return `<div class="pf-metric-tip inv-tip" role="tooltip"><div class="mt-name">How your investments performed</div><div class="mt-desc">${invPct(t)} ${invSpan(h)}${ann}. The growth of your holdings, ignoring when you added or took out money: the fair number to compare with the ${bn}, or with a friend.${vs}${why}${invEstNote(h)}</div>${rows}${invTex(tex)}<div class="inv-tip-tech">${tech}</div></div>`;
});
RICH_TIPS["inv:change"] = invTipFor(h => {
  const p = INV.period, c = h.value_change?.[p], i0 = INV.book.series?.period_start?.[p];
  if (!invOk(c)) return invTip("Change in portfolio value", "Needs daily prices from Yahoo. Try ↻ Refresh.", null, "");
  const start = INV.book.series && i0 != null ? INV.book.series.value[i0] : null, inn = h.net_in?.[p];
  const tex = `\\Delta V &= V_{\\text{now}} - V_{\\text{start}} \\\\[3pt]`
    + ` &= ${texMoney(h.value)} - ${texMoney(start)} = ${texMoney(c, true)}`
    + (invOk(inn) ? ` \\\\[3pt] &= \\underbrace{${texMoney(c - inn, true)}}_{\\text{gain}} \\; ${inn < 0 ? "-" : "+"} \\underbrace{${texMoney(Math.abs(inn))}}_{\\text{${inn < 0 ? "taken out" : "put in"}}}` : "");
  return invTip("Change in portfolio value", `How much your portfolio's value moved ${invSpan(h)}, with the money you put in or took out. Total profit leaves that money out.`, null, "", tex);
});
/* Volatility's card (owner, 2026-10-11, mockup C): five named bands with
 * yours lit, the benchmark's volatility beside it, and Sharpe on a red to
 * green line. The bands are fixed so a number always reads the same. */
const INV_VOL_BANDS = [[6, "Very calm"], [12, "Calm"], [20, "Market-like"], [30, "Bumpy"], [Infinity, "Wild"]];
const invVolBand = (v) => INV_VOL_BANDS.findIndex(([hi]) => v < hi);
RICH_TIPS["inv:risk"] = invTipFor(h => {
  const p = INV.period, v = h.vol?.[p];
  if (!invOk(v)) return invTip("How bumpy the ride was", "Needs at least two weeks of daily prices.", null, "");
  const r = (x) => invOk(x) ? x.toFixed(2) : "—", usd = INV.book.ccy === "USD", bn = invBench();
  const dd = h.max_dd?.[p], bv = h.bench_vol?.[p], k = invVolBand(v), sh = h.sharpe?.[p], so = h.sortino?.[p];
  const calmer = invOk(bv) ? (v < bv - 0.5 ? `: calmer than the ${bn}` : v > bv + 0.5 ? `: bumpier than the ${bn}` : `, about as much as the ${bn}`) : "";
  const bands = INV_VOL_BANDS.map((_, i) => `<div class="inv-band b${i}${i === k ? " on" : ""}"></div>`).join("");
  const names = INV_VOL_BANDS.map(([hi, name], i) => `<span class="${i === k ? "on" : ""}">${name}<br>${i === 0 ? "&lt;6%" : i === 4 ? "30%+" : `${INV_VOL_BANDS[i - 1][0]}–${hi}%`}</span>`).join("");
  const shPos = invOk(sh) ? Math.max(0, Math.min(1, sh / 2)) * 100 : null;
  const tex = `\\sigma_{\\text{yr}} &= \\sigma_d\\,\\sqrt{252} && = ${v.toFixed(1)}\\% \\\\[4pt]`
    + ` \\text{Sharpe} &= \\frac{\\bar r_d - r_f}{\\sigma_d}\\,\\sqrt{252} && = ${r(sh)} \\\\[4pt]`
    + ` \\text{Sortino} &= \\frac{\\bar r_d - r_f}{\\sigma_d^{\\downarrow}}\\,\\sqrt{252} && = ${r(so)}`;
  return `<div class="pf-metric-tip inv-tip inv-risk" role="tooltip"><div class="mt-name">How bumpy the ride was</div>
    <div class="mt-desc">Your value swung by about ${v.toFixed(1)}% a year ${invSpan(h)}${calmer}.</div>
    <div class="inv-bands">${bands}</div><div class="inv-band-names">${names}</div>
    ${invOk(shPos) ? `<div class="inv-sh-k">Reward for the risk (Sharpe ${r(sh)})</div>
    <div class="inv-sh"><i style="left:${shPos.toFixed(1)}%"></i></div><div class="inv-sh-l"><span>0 poor</span><span>1 good</span><span>2+ great</span></div>` : ""}
    <table class="mt-table inv-tip-table"><tbody>${invOk(bv) ? `<tr><th>${bn} volatility</th><td>${bv.toFixed(1)}% · ${INV_VOL_BANDS[invVolBand(bv)][1].toLowerCase()}</td></tr>` : ""}${INV.book.bad_month ? `<tr><th>A 1-in-20 month</th><td>${invBadMonth(INV.book.bad_month)} · ${Math.floor(INV.book.bad_month.pct)}–${Math.ceil(INV.book.bad_month.pct)}%</td></tr>` : ""}<tr><th>Sortino</th><td>${r(so)}</td></tr>${invOk(dd) ? `<tr><th>Worst fall, ${escapeHtml(INV.period)}</th><td class="neg">${invPct(dd)}</td></tr>` : ""}</tbody></table>
    ${invTex(tex)}<div class="inv-tip-tech">σ<sub>d</sub> daily standard deviation, trading days only · σ<sub>d</sub><sup>↓</sup> downside deviation · r<sub>f</sub> ${usd ? "the 13-week T-bill (^IRX)" : "0 outside USD"}, as in the Portfolios tab</div></div>`;
});
/* Contribution (Phase 4): each holding's share of the period's Return, in
 * points; with cash and fees they add up to it exactly (Carino linking). */
RICH_TIPS["inv:contrib"] = (host) => {
  const h = INV.book?.headline, p = INV.period, c = h?.contrib?.[p];
  if (!c) return "";
  const sym = host.dataset.sym, x = invPos(host) || (INV.book.closed || []).find(y => y.symbol === sym);
  const t = h.twr?.[p], tech = "r<sub>i,t</sub> a holding's profit that day over the day's starting money · k Carino's link factors";
  const tex = `C_i &= \\sum_t r_{i,t}\\,\\frac{k_t}{k} \\\\[4pt] \\sum_i C_i + C_{\\text{cash}} &= R_{\\text{${p}}} = ${texPct(t)}`;
  if (sym === "_total") return invTip("Contributions add up to your return", `Your holdings, cash and fees together made ${invPct(t)} ${invSpan(h)}: the Return figure above.`, null, tech, tex);
  if (sym === INV_CASH_BUCKET) return invTip("Cash and fees", `What fees${INV.book.ccy !== INV.book.base_ccy ? " and the currency on your cash" : ""} did to your return ${invSpan(h)}: ${invPts(c[sym])}. Uninvested cash earns nothing here.`, null, tech, tex);
  if (!x) return "";
  return invTip(`What ${escapeHtml(x.name)} added`, `${invPts(c[sym])} of your ${invPct(t)} return ${invSpan(h)}: its price moves and dividends, weighted by how much of your money it was each day.`, null, tech, tex);
};
RICH_TIPS["inv:risk_share"] = (host) => {
  const x = invPos(host); if (!x) return "";
  const w = invHeldWeight(x), r = invOk(x.risk_share) ? x.risk_share * 100 : null, r3 = invOk(x.risk_share_3y) ? x.risk_share_3y * 100 : null;
  if (!invOk(r)) return invTip(`${escapeHtml(x.name)}: ${Math.round(w)}% of your money`, "Too little price history yet (a month at least) to measure its share of your risk.", null, "");
  const [tone, verdict] = invRiskVerdict(x), mx = Math.max(w, r, r3 ?? 0, 1e-9) * 1.05;
  // Only when the longer view reads differently: a year can flatter a holding.
  const three = r3 != null && Math.abs(r3 - r) > Math.max(2, w / 2) ? ` Over three years it carried about ${Math.max(0, Math.round(r3))}%${r < w / 4 ? ", so don't count on that" : ""}.` : "";
  const pm = w < 2 ? "under 1 point" : w < 5 ? "about ±1 point" : w < 10 ? "about ±2 points" : "about ±3 points";
  const bar = (l, v, cls, txt) => `<div class="inv-rs-b"><span>${l}</span><span><i class="${cls}" style="width:${Math.max(0, Math.min(100, v / mx * 100)).toFixed(1)}%"></i></span><b>${txt}</b></div>`;
  return `<div class="pf-metric-tip inv-tip" role="tooltip"><div class="mt-name">${escapeHtml(x.name)}</div><span class="inv-rs-chip ${tone}">${verdict}</span>
    <div class="mt-desc">${Math.round(w)}% of your invested money, ${invShareText(x)} of your holdings' ups and downs over the last year.${three}</div>
    ${bar("Your money", w, "", `${Math.round(w)}%`)}${bar("Last year", r, "r", invShareText(x, true))}
    <div class="inv-tip-tech">Its share of the holdings' variance: daily returns, the last year in ${escapeHtml(INV.book.ccy)}, Ledoit-Wolf shrunk, as in Optimize. Good to ${pm}. Weights exclude cash, which carries none.</div></div>`;
};
RICH_TIPS["inv:drv"] = (host) => {
  const x = invPos(host); if (!x) return "";
  const r = invRiskOf(x), vr = invOk(r?.var_pct) ? -r.var_pct : null, fall = INV_RISKS.fall.get(x, r), below = INV_RISKS.below.get(x, r);
  // What is left of every 100 in the display currency: a first-time reader's way into a percentage.
  const left = (loss) => loss == null ? na() : `${invSym()}${Math.round(100 - loss)}`;
  const row = (k, sub, v) => `<div class="inv-e"><span>${k}${sub ? `<small>${sub}</small>` : ""}</span><b>${v}</b></div>`;
  const share = invShareText(x, true), c = invContrib(x), when = invWords().replace(/^the /, "in the ");
  const proxy = r?.rec?.proxy || r?.proxy, ccy = escapeHtml(INV.book.ccy), own = x.quote_ccy === "GBp" ? "GBP" : x.quote_ccy;
  const apart = r?.rec && own && own !== INV.book.ccy;
  const facts = [`${invPct(x.weight, 1).replace("+", "")} of your money`, share && `${share} of your risk`, invOk(c) && `${invPct(c, 1, " points")} to your return ${when}`].filter(Boolean).join(", ");
  return `<div class="pf-metric-tip inv-tip inv-tip-wide" role="tooltip"><div class="mt-name">${escapeHtml(x.name)}</div>
    <div class="inv-e-lede">${facts}.</div>
    <div class="inv-rec-k">Every ${invSym()}100 you have in it</div>
    ${row("After a bad month", `1 month in 20 is this bad or worse.${vr == null ? "" : ` On your holding: ${vr < 0 ? "+" : "−"}${invMoney(x.value * Math.abs(vr) / 100)}`}`, left(vr))}
    ${row("After its biggest drop in 10 years", "From a high to the low after it", left(fall))}
    ${row("Today, compared with its 10-year high", "", left(below))}
    ${invRecCard(r, apart ? null : r?.now_pct, apart ? own : null)}<div class="inv-tip-tech">${r ? "History, not a promise, and companies that never came back aren't in it. " : ""}${apart ? `The ${invSym()}100 figures in ${ccy}, the rest in ${escapeHtml(own)}, dividends included.` : `In ${ccy}, dividends included.`}${proxy ? ` Before its own listing, ${escapeHtml(proxy)} stands in.` : ""}</div></div>`;
};
/* Time to recover in the Drivers card: every stretch below its running all-time
 * high with the curve fitted to them, then the falls of 10% or more, and how long
 * falls of each depth took, which is what decides it. Words for a retail reader:
 * natural frequencies ("out of 10", drawn as dots). The figures by depth are the
 * panel's (and the card says so), Kaplan-Meier medians counting running falls: a table rather than a
 * curve, which held out of time when curves by depth didn't. A running fall has
 * its own estimate (long_run.from_here), because how far the price still has to
 * go decides it (docs/recovery_research.md). */
const INV_REC_DEPTH = [[10, 20, 59], [20, 30, 150], [30, 50, 384], [50, 100, 1223]];
const invRecWords = (d) => d >= 252 ? `${(d / 252).toFixed(d >= 2520 ? 0 : 1).replace(/\.0$/, "")} year${d >= 252 * 1.05 ? "s" : ""}` : d >= 21 ? `${Math.round(d / 21)} month${Math.round(d / 21) > 1 ? "s" : ""}` : `${Math.max(1, Math.round(d))} day${Math.round(d) > 1 ? "s" : ""}`;
function invRecCard(r, today, ccy) {
  if (!r) return "";
  // The monthly record's whole history when it is there, the ten years until then.
  const L = r.rec || {fit: r.rec_fit, dips: r.rec_dips, falls: r.falls, since: r.since, open_days: r.open_days, open_depth: r.open_depth, open_now: r.open_now, from_here: r.from_here};
  const n = (L.falls || 0) + (L.open_days ? 1 : 0), since = escapeHtml(String(L.since).slice(0, 4)), f = L.fit, D = L.dips;
  const head = (t) => `<div class="inv-rec-k">${t}</div>`, big = "When it drops 10% or more, how long until it's back?";
  // The record is up to a month old, and a week's move can change this much.
  const old = L.asof && Date.now() - Date.parse(L.asof) > 7 * 864e5, fh = L.from_here;
  // The ten years stand in until the record is there: their high is only ten years'.
  const high = r.rec ? "record" : "10-year high", many = D && D.n >= 5;
  const dips = !D ? "" : many ? `${D.q50 < 21 ? "Most dips are quick: half" : "Half"} of its ${D.n} since ${since} were over within <b>${invRecWords(D.q50)}</b>.` : D.n === 1 ? `Its one dip since ${since} took ${invRecWords(D.lo)}.` : `Its ${D.n} dips since ${since} took ${invRecWords(D.lo)} to ${invRecWords(D.hi)}.`;
  const running = L.open_days && !old;
  const chart = D ? `${invRecChart(D, running ? D.running : null)}<div class="inv-rec-key">Bars: past dips by how long they lasted. Bright: drops of 10% or more.${running ? " Red box: this one." : ""} White line: the pattern.</div>` : "";
  if (!n) return `<div class="inv-rec">${head("How long until it's back?")}<p>${D ? `${dips} None was a drop of 10% or more.` : `It hasn't dropped 10% or more from its high since ${since}.`}</p>${chart}</div>`;
  const dots = (k) => `<span class="inv-rec-dots">${Array.from({ length: 10 }, (_, i) => `<i class="${i < k ? "on" : ""}"></i>`).join("")}</span>`;
  const out = f ? `<p>It has had ${n === 1 ? "one" : n} since ${since}. Out of 10 like ${n === 1 ? "it" : "them"}:</p><div class="inv-rec-ten">${dots(5)}<span>back within <b>${invRecWords(f.q50)}</b></span>${dots(9)}<span>back within <b>${invRecWords(f.q90)}</b></span></div>` : `<p>It has had ${n === 1 ? "one" : n} since ${since}.</p>`;
  const after = !fh ? "" : fh.q50 == null ? " Few drops this deep have ever come back, so there is no fair estimate of when." : ` From there, half took about ${invRecWords(fh.q50)} more${fh.beyond ? ", the rest longer still" : `, 9 in 10 about ${invRecWords(fh.q90)}`}.`;
  // The record keeps the gap from its last pass; today's is the table's, same closes, same high, when it is the same currency and the high is inside its ten years.
  const gap = Math.abs(!old && invOk(today) && L.open_days < 2520 ? today : L.open_now), away = gap < 1 ? "under 1% away" : `${gap.toFixed(0)}% away${ccy ? ` in ${escapeHtml(ccy)}` : ""}`;
  const open = L.open_days ? `<p class="neg">${old ? `On ${escapeHtml(invDay(L.asof).replace(/^\w+ /, ""))} it was in a drop` : "It is in a drop now"}: ${invRecWords(L.open_days)} under its ${high}, ${away}.${after}</p>` : "";
  const depth = L.open_days ? Math.abs(L.open_depth ?? L.open_now) : null, hit = depth != null && INV_REC_DEPTH.some(([lo, hi]) => depth >= lo && depth < hi);
  const strip = INV_REC_DEPTH.map(([lo, hi, d]) => `<span class="${depth != null && depth >= lo && depth < hi ? "on" : ""}"><b>${invRecWords(d).replace(" months", " mo").replace(" month", " mo").replace(" years", " y").replace(" year", " y")}</b>${lo}${hi === 100 ? "%+" : `–${hi}%`}</span>`).join("");
  return `<div class="inv-rec">${head(big)}${out}${dips ? `<p>${dips}</p>` : ""}${open}${chart}
    <div class="inv-rec-sk">At 40 large companies, half of the drops this big took:${hit ? ` <span class="neg">(red: this one at its deepest, ${depth.toFixed(0)}%)</span>` : ""}</div><div class="inv-rec-depth">${strip}</div></div>`;
}
/* Thirty bars on a log axis, two days to thirty years, every stretch below the
 * running high; the curve is in the bars' own unit (expected dips per bar), so it can
 * be read against them. A lone long fall still shows: nothing under 2 px. */
function invRecChart(d, running) {
  const W = 372, H = 92, B = 16, e = d.bins, n = e.length - 1, bw = W / n, floor = 2;
  const X = (x) => Math.log(x / e[0]) / Math.log(e[n] / e[0]) * W;
  const op = running ? Math.max(0, Math.min(n - 1, Math.floor(X(running) / bw))) : -1;
  const mx = Math.max(1, ...d.counts.map((c, i) => c + (i === op ? 1 : 0)), ...d.curve), Y = (v) => v ? Math.max(floor, v / mx * (H - B - 6)) : 0;
  const rect = (i, h, fill) => `<rect x="${(i * bw + .5).toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}"></rect>`;
  const bars = d.counts.map((c, i) => c ? rect(i, Y(c), "rgba(59,125,221,.5)") + (d.big[i] ? rect(i, Y(d.big[i]), "rgb(59,125,221)") : "") : "").join("");
  const run = op >= 0 ? `<rect x="${(op * bw + 1).toFixed(1)}" y="${(H - B - Y(d.counts[op]) - Math.max(4, Y(1)) + .75).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(Math.max(4, Y(1)) - 1.5).toFixed(1)}" fill="none" stroke="var(--neg)" stroke-width="1.5"></rect>` : "";
  const line = d.curve.map((v, i) => `${i ? "L" : "M"}${(i * bw + bw / 2).toFixed(1)} ${(H - B - v / mx * (H - B - 6)).toFixed(1)}`).join("");
  const ticks = [[2, "2 d"], [5, "1 wk"], [21, "1 mo"], [63, "3 mo"], [252, "1 y"], [756, "3 y"], [2520, "10 y"], [7560, "30 y"]];
  return `<svg class="inv-rec-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="How long each time below its high took to recover"><line x2="${W}" y1="${H - B}" y2="${H - B}" stroke="var(--border)"></line>${bars}${run}<path d="${line}" fill="none" stroke="var(--text)" stroke-width="1.5"></path>
    ${ticks.map(([x, l], i) => `<text x="${X(x).toFixed(1)}" y="${H - 3}" text-anchor="${i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}">${l}</text>`).join("")}</svg>`;
}
RICH_TIPS["inv:yoc"] = (host) => {
  const x = invPos(host); if (!x) return "";
  if (!invOk(x.yoc)) return invTip("Yield on cost", "No dividends from Yahoo for this holding.", null, "");
  return invTip("Yield on cost", `The last twelve months of ${escapeHtml(x.name)}'s dividends, on what you paid for your shares: ${invPct(x.yoc, 1).replace("+", "")} a year. Gross, at today's exchange rate.`, null,
    "D<sub>12m</sub> Yahoo's payouts per share over the last 12 months · q your shares · C what they cost you", `\\text{YoC} &= \\frac{D_{12m}\\,q}{C} = ${x.yoc.toFixed(1)}\\%`);
};
RICH_TIPS["inv:pos"] = (host) => {
  const x = invPos(host); if (!x) return "";
  const ccy = x.quote_ccy === "GBp" ? "GBP" : x.quote_ccy;
  return invTip(`${escapeHtml(x.name)} · ${escapeHtml(x.symbol)}`, `Now ${invQuotePrice(x.price, x.quote_ccy)}`, null,
    [x.exchange, ccy === FX_QUOTE ? ccy : `${ccy}, shown in ${FX_QUOTE}`, x.note].filter(Boolean).map(escapeHtml).join(" · "));
};
RICH_TIPS["inv:posprofit"] = (host) => {
  const x = invPos(host); if (!x) return "";
  const rows = invOk(x.profit_price) && invOk(x.profit_fx)
    ? [["From the price", x.profit_price], ["From the currency", x.profit_fx]] : [["Still holding", x.profit_held]];
  if (x.profit_sold) rows.push(["Sold", x.profit_sold]);
  if (x.dividends) rows.push(["Dividends", x.dividends]);
  if (x.dividends_est) rows.push(["Dividends, estimated", x.dividends_est]);
  return invTip(`Profit on ${escapeHtml(x.name)}`, "", rows, "");
};

/* The chart, drawn at its real pixel width so text and the hover dot are
 * never stretched. Value mode: your value (area), the same deposits in the
 * benchmark (red dashes, owner 2026-10-11), the money you put in (gray
 * dashes). Return mode: your return against the benchmark, both from 0% at
 * the period start. The period's base
 * index comes from the server (series.period_start), the same base as the
 * headline's returns. */
function drawInvChart() {
  const svg = $("#inv-svg"), readout = $("#inv-readout"), b = INV.book;
  if (!svg || !b?.series || !svg.clientWidth) return;
  const s = b.series, i0 = s.period_start?.[INV.period] ?? 0, n = s.dates.length - i0;
  // Room to breathe (owner, 2026-10-12): more air above and below the plot,
  // and a right gutter for the money-in label when the card is wide enough.
  const W = svg.clientWidth, H = 252, L = 56, T = 16, B = 28;
  const R = INV.mode === "value" && W >= 560 ? 84 : 14;
  const rebase = (arr) => arr && arr.slice(i0).map(v => (v / arr[i0] - 1) * 100);
  // A missing benchmark (Yahoo had no prices) drops its line, never the
  // chart. The benchmark's value line is the server's own for this period: it starts
  // with your value on the period's first day (owner, 2026-10-11).
  const benchOff = invBenchHidden();
  const lines = (INV.mode === "value" ? [
    { label: "Your value", vals: s.value.slice(i0), cls: "main", area: true },
    { label: `Same money in the ${invBench()}`, vals: s.bench_value?.[INV.period], cls: "bench", off: benchOff },
    { label: "Money you put in", vals: s.invested.slice(i0), cls: "invested" },
  ] : [
    { label: "Your return", vals: rebase(s.twr_index), cls: "main" },
    { label: invBench(), vals: rebase(s.bench_index), cls: "bench", off: benchOff },
  ]).filter(l => l.vals);
  // Moving averages, as on the Portfolio chart (shared toggles, CHART_SMA).
  // They average the return index over the whole history (so SMA 200 spans
  // the period from its first day); in Value mode the index is scaled back to
  // your value day by day, so money put in never makes the average jump.
  for (const k of SMA_PERIODS) {
    if (!CHART_SMA[k]) continue;
    const avg = smaSeries(s.twr_index.map((v, i) => [i, v]), k).map(p => p[1]);
    const vals = INV.mode === "value"
      ? s.value.slice(i0).map((v, i) => v * avg[i0 + i] / s.twr_index[i0 + i])
      : avg.slice(i0).map(v => (v / s.twr_index[i0] - 1) * 100);
    lines.push({ label: `SMA ${k}`, vals, cls: "sma", color: SMA_COLORS[k] });
  }
  const shown = lines.filter(l => !l.off);
  const all = shown.flatMap(l => l.vals);
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.08 || 1, floor = lo >= 0 && INV.mode === "value";
  lo -= pad; hi += pad;
  if (floor) lo = Math.max(0, lo);  // money never reads below zero on the axis
  const X = (i) => L + i * (W - L - R) / Math.max(1, n - 1);
  const Y = (v) => T + (hi - v) * (H - T - B) / (hi - lo);
  const fmtV = (v) => INV.mode === "value" ? invMoney(v) : invPct(v);
  // Axis money is compact (k / M) with enough decimals that ticks never repeat.
  const step = fxConvert((hi - lo) / 4, b.ccy);
  const fmtAxis = (v) => {
    if (INV.mode !== "value") return invPct(v, 0);
    const x = fxConvert(v, b.ccy), [div, u] = Math.abs(x) >= 1e6 ? [1e6, "M"] : [1e3, "k"];
    return invSym() + (x / div).toFixed(step < div / 10 ? 2 : step < div ? 1 : 0) + u;
  };
  const pts = (vals) => vals.map((v, i) => X(i).toFixed(1) + "," + Y(v).toFixed(1)).join(" ");
  let g = "";
  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4;
    g += `<line class="inv-grid-l" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="inv-axis" x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${fmtAxis(v)}</text>`;
  }
  if (INV.mode === "return" && lo < 0 && hi > 0) g += `<line class="inv-zero" x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}"/>`;
  // Money put in moves only on the days money moves: drawn as steps, solid,
  // labelled at its right end (owner, 2026-10-12; the dashed flat line read
  // as a reference line).
  const steps = (vals) => vals.map((v, i) => (i ? `${X(i).toFixed(1)},${Y(vals[i - 1]).toFixed(1)} ` : "") + `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  for (const l of [...shown].reverse()) {
    if (l.area) g += `<polygon class="inv-area" points="${X(0)},${Y(lo)} ${pts(l.vals)} ${X(n - 1)},${Y(lo)}"/>`;
    g += `<polyline class="inv-l-${l.cls}"${l.color ? ` style="stroke:${l.color}"` : ""} points="${l.cls === "invested" ? steps(l.vals) : pts(l.vals)}"/>`;
    if (l.cls === "invested" && R > 40) g += `<text class="inv-axis inv-in-lbl" x="${X(n - 1) + 8}" y="${Y(l.vals.at(-1)) + 3}">Put in ${fmtAxis(l.vals.at(-1))}</text>`;
  }
  g += `<text class="inv-axis" x="${L}" y="${H - 6}">${invDate(s.dates[i0])}</text><text class="inv-axis" x="${W - R}" y="${H - 6}" text-anchor="end">${invDate(s.dates.at(-1))}</text>`
    + `<line class="inv-cross" x1="0" x2="0" y1="${T}" y2="${H - B}"/><circle class="inv-dot" r="3.5"/>`
    + `<rect class="sel-rect" id="inv-sel" x="0" y="${T}" width="0" height="${H - T - B}" style="display:none"/>`
    + `<rect class="inv-hit" x="${L}" y="0" width="${W - L - R}" height="${H}"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = g;
  // The legend lives in this fixed-height reading, not the toolbar, so the
  // card is the same size in both modes (frontend.md).
  // The benchmark entry is a switch: click it to hide or show its line (owner,
  // 2026-10-11), remembered in this browser.
  const readoutAt = (i) => {
    readout.innerHTML = lines.map(l => l.cls === "bench"
      ? `<button type="button" class="inv-ro inv-ro-sw${l.off ? " off" : ""}" data-inv-bench aria-pressed="${!l.off}" title="${l.off ? "Show" : "Hide"} the ${invBench()}"><i class="inv-sw-${l.cls}"></i><span class="inv-ro-k">${l.label}</span><b>${fmtV(l.vals[i])}</b></button>`
      : `<span class="inv-ro"><i class="inv-sw-${l.cls}"${l.color ? ` style="border-color:${l.color}"` : ""}></i><span class="inv-ro-k">${l.label}</span><b>${fmtV(l.vals[i])}</b></span>`).join("")
      + `<span class="inv-ro-date">${invDate(s.dates[i0 + i])}</span>`;
  };
  readoutAt(n - 1);
  readout.onclick = (e) => {
    if (!e.target.closest("[data-inv-bench]")) return;
    try { localStorage.setItem("inv_bench_off", benchOff ? "0" : "1"); } catch (err) {}
    INV.hideBench = !benchOff;
    drawInvChart();
  };
  const cross = svg.querySelector(".inv-cross"), dot = svg.querySelector(".inv-dot"), hit = svg.querySelector(".inv-hit");
  hit.addEventListener("mousemove", (e) => {
    const px = (e.clientX - svg.getBoundingClientRect().left) * (W / svg.clientWidth);
    const i = Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / Math.max(1, n - 1)))));
    cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i));
    dot.setAttribute("cx", X(i)); dot.setAttribute("cy", Y(lines[0].vals[i]));
    svg.classList.add("hovering");
    readoutAt(i);
  });
  hit.addEventListener("mouseleave", () => { svg.classList.remove("hovering"); readoutAt(n - 1); });
  // Drag to measure the return between two days, in both modes (owner,
  // 2026-10-11), the same brush as the Portfolio charts. It always measures
  // the return indexes, never the value line, so money put in between the
  // two days never reads as a gain.
  // Days are evenly spaced on screen (weekends and holidays take no room),
  // so the brush maps pixels to days through the index, not linear time.
  const t = s.dates.slice(i0).map(d => Date.parse(d + "T00:00:00")), tPts = t.map(v => [v, 0]);
  const toIdx = (px) => Math.max(0, Math.min(n - 1, Math.round((px - L) / ((W - L - R) / Math.max(1, n - 1)))));
  const measured = [["Your return", s.twr_index], [b.benchmark?.label || "S&P 500", benchOff ? null : s.bench_index]].filter(([, a]) => a);
  attachRangeBrush({
    svg, overlay: hit, selRect: svg.querySelector("#inv-sel"), badge: $("#inv-measure"),
    geom: { W, padL: L, padR: R, t0: t[0], t1: t[n - 1], xScale: (tt) => X(nearestPointIdx(tPts, tt)), xInv: (px) => t[toIdx(px)] },
    lines: measured.map(([label, a]) => ({ label, pts: a.slice(i0).map((v, i) => [t[i], v]) })),
  });
}
/* SMA 20/50/200 on the My Investments chart: the Portfolio chart's pills and
 * the same shared toggles (CHART_SMA), so switching one on shows it on both. */
function invSmaPillsHtml() {
  return `<span class="inv-sma" role="group" aria-label="Moving averages">${SMA_PERIODS.map(k => `<span class="pf-overlay-pill" data-inv-sma="${k}" data-on="${CHART_SMA[k] ? 1 : 0}" role="switch" aria-checked="${!!CHART_SMA[k]}" tabindex="0"><span class="swatch sma${k}"></span>SMA ${k}</span>`).join("")}</span>`;
}
function invSmaToggle(k) {
  CHART_SMA[k] = !CHART_SMA[k];
  writeChartSma(CHART_SMA);
  syncSmaPills();
  drawInvChart();
}
SMA_PILL_SYNCS.push(() => {
  for (const el of document.querySelectorAll("#inv-page [data-inv-sma]")) {
    const on = !!CHART_SMA[+el.dataset.invSma];
    el.dataset.on = on ? "1" : "0";
    el.setAttribute("aria-checked", String(on));
  }
});
/* Whether the owner hid the benchmark line (per browser, like the theme). */
function invBenchHidden() {
  if (INV.hideBench == null) {
    try { INV.hideBench = localStorage.getItem("inv_bench_off") === "1"; } catch (e) { INV.hideBench = false; }
  }
  return INV.hideBench;
}
