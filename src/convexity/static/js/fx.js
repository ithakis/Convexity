"use strict";

/* ===========================================================================
 * FX (denomination) module
 * --------------------------------------------------------------------------- */
const FX_SUPPORTED = ["USD","EUR","GBP","JPY","CHF","CAD","AUD","NZD","CNY","ZAR","MXN","SGD","HKD","INR"];
const FX_NAMES = {
  USD: "US Dollar",       EUR: "Euro",
  GBP: "British Pound",   JPY: "Japanese Yen",
  CHF: "Swiss Franc",     CAD: "Canadian Dollar",
  AUD: "Australian Dollar", NZD: "New Zealand Dollar",
  CNY: "Chinese Yuan",    ZAR: "South African Rand",
  MXN: "Mexican Peso",    SGD: "Singapore Dollar",
  HKD: "Hong Kong Dollar", INR: "Indian Rupee",
};
/* Every number in the app groups thousands with commas and uses a dot for
 * decimals, whatever the Mac's region (owner, 2026-10-11: "$238.488" read
 * as $238). Dates keep their own formatters. Inputs that echo a number
 * (the import review) are read back with the commas stripped. */
const NUM_LOCALE = "en-US";
const FX_SYMBOL = {
  USD: "$",   EUR: "€",   GBP: "£",   JPY: "¥",   CHF: "Fr",
  CAD: "C$",  AUD: "A$",  NZD: "NZ$", CNY: "CN¥", ZAR: "R",
  MXN: "Mex$", SGD: "S$", HKD: "HK$", INR: "₹",
};
/* Number of decimals to show for the displayed currency. JPY/HKD/CNY trade
   in much larger nominal units, so .00 looks silly. */
const FX_DECIMALS = { JPY: 0, HKD: 1, CNY: 2 };
/* USD-based: rates[ccy] = how many `ccy` per 1 USD. Populated on load. */
let FX_RATES = { USD: 1.0 };
let FX_QUOTE = "USD";       // user-selected display currency
let FX_INDEX_CACHE = {};    // { ccy: [[ts,val],...] }
let FX_INDEX_INFLIGHT = {}; // { ccy: Promise }
let FX_HOVER_REQ_ID = 0;
let FX_HOVER_CCY = null;

/* Settings that must outlive the page (state/prefs.json, GET /api/prefs):
   fetched first thing, and the boot below waits for them, briefly. */
let APP_PREFS = {};
const BOOT_PREFS = fetch("/api/prefs").then(r => r.ok ? r.json() : {}).catch(() => ({}));
/* The portfolio chart's (and the optimizer's) trading assumption, prefs.json:
   how often the weights are reset and the cost per unit traded. Defaults
   mirror persistence.TRADING_DEFAULTS. */
const REBALANCE_LABEL = {D: "Daily", W: "Weekly", M: "Monthly", Q: "Quarterly", S: "Semi-annual", Y: "Yearly", N: "Never"};
const tradingPrefs = () => ({rebalance: APP_PREFS.rebalance || "M", tc_bps: APP_PREFS.tc_bps ?? 10});
const tradingLabel = () => { const t = tradingPrefs(); return `${t.rebalance === "N" ? "Buy and hold" : REBALANCE_LABEL[t.rebalance]} · ${+t.tc_bps} bps`; };
/* One save at a time, in order: two quick clicks used to race (the server
   could apply them out of order, and an older answer overwrote APP_PREFS). */
let _prefsChain = Promise.resolve();
const _prefsQueued = [];
function savePrefs(changes) {
  APP_PREFS = {...APP_PREFS, ...changes};
  _prefsQueued.push(changes);
  return _prefsChain = _prefsChain.then(async () => {
    let saved = null;
    try {
      const r = await fetch("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes) });
      if (r.ok) saved = await r.json();
    } catch (e) {}
    _prefsQueued.shift();
    // The server's cleaned copy, with the changes still queued behind it on top.
    if (saved) APP_PREFS = Object.assign(saved, ..._prefsQueued);
    return APP_PREFS;
  });
}
/* The app opens in the default currency (Settings -> General); the topbar
   switch lasts until the app is closed (owner, 2026-10-11), so it is kept
   per session, not per browser. */
function fxLoadPref() {
  let c = null;
  try { c = sessionStorage.getItem("fx_quote"); localStorage.removeItem("fx_quote"); } catch (e) {}
  if (FX_SUPPORTED.indexOf(c) < 0) c = APP_PREFS.default_ccy;
  if (FX_SUPPORTED.indexOf(c) >= 0) FX_QUOTE = c;
}

async function fxLoadRates() {
  try {
    const r = await fetch("/api/fx-rates?base=USD");
    if (!r.ok) return;
    const j = await r.json();
    if (j && j.rates) FX_RATES = j.rates;
  } catch (e) {}
}

/* Convert `amount` from `fromCcy` to the active display currency.
   Handles Yahoo's pence/cents subunits (LSE → GBp, JSE → ZAc). */
function fxConvert(amount, fromCcy) {
  if (amount == null || !isFinite(amount)) return amount;
  let from = fromCcy || "USD";
  let scale = 1;
  if (from === "GBp" || from === "GBX") { from = "GBP"; scale = 0.01; }
  else if (from === "ZAc") { from = "ZAR"; scale = 0.01; }
  else if (from === "ILA") { from = "ILS"; scale = 0.01; }
  from = String(from).toUpperCase();
  const base = amount * scale;
  const to = FX_QUOTE;
  if (from === to) return base;
  const rFrom = FX_RATES[from];   // from per USD
  const rTo = FX_RATES[to];       // to per USD
  if (!rFrom || !rTo) return base;  // graceful: no conversion data
  return base * (rTo / rFrom);
}

/* Yahoo quotes LSE / JSE / TASE prices in pence / cents / agorot, but market
   caps, dividend rates and statement figures in the major unit (a London
   line: price 3654.5 GBp, market cap 208e9 GBP). Amounts of the second kind are
   formatted with majorCcy(), or they would be shown 100x too small. */
const MINOR_CCY = { GBp: "GBP", GBX: "GBP", ZAc: "ZAR", ILA: "ILS" };
function majorCcy(ccy) { return MINOR_CCY[ccy] || String(ccy || "USD").toUpperCase(); }
/* An amount in `ccy` expressed in USD, or null without a rate. */
function toUsd(amount, ccy) {
  if (amount == null || !isFinite(amount)) return null;
  const c = majorCcy(ccy);
  if (c === "USD") return Number(amount);
  const r = FX_RATES[c];  // units of c per USD
  return r ? Number(amount) / r : null;
}

function fxDecimals(ccy) {
  const d = FX_DECIMALS[ccy || FX_QUOTE];
  return d == null ? 2 : d;
}

function fmtMoney(v, ccy) {
  if (v == null || !isFinite(v)) return na();
  const converted = fxConvert(v, ccy);
  const sym = FX_SYMBOL[FX_QUOTE] || (FX_QUOTE + " ");
  const dec = fxDecimals(FX_QUOTE);
  return sym + Number(converted).toLocaleString(NUM_LOCALE, {minimumFractionDigits: dec, maximumFractionDigits: dec});
}
/* A price as a threshold in a label ("Pr[S_12M > €35]"): the display
   currency like fmtMoney, but whole units from 10 up and two significant
   figures below, so a penny stock reads €0.85, never €1 (owner, 2026-10-18). */
function fmtMoneyThreshold(v, ccy) {
  const c = v == null || !isFinite(v) ? null : fxConvert(v, ccy);
  if (c == null || !isFinite(c)) return na();
  const sym = FX_SYMBOL[FX_QUOTE] || (FX_QUOTE + " ");
  const n = Math.abs(c) >= 10 ? Math.round(c) : Number(c.toPrecision(2));
  return sym + n.toLocaleString(NUM_LOCALE, { maximumFractionDigits: Math.abs(c) >= 10 ? 0 : 6 });
}
function fmtCompactMoney(v, ccy) {
  if (v == null || !isFinite(v) || v === 0) return na();
  const converted = fxConvert(v, ccy);
  const sym = FX_SYMBOL[FX_QUOTE] || (FX_QUOTE + " ");
  const a = Math.abs(converted);
  let unit, scaled;
  if (a >= 1e12) { unit = "T"; scaled = converted/1e12; }
  else if (a >= 1e9) { unit = "B"; scaled = converted/1e9; }
  else if (a >= 1e6) { unit = "M"; scaled = converted/1e6; }
  else if (a >= 1e3) { unit = "K"; scaled = converted/1e3; }
  else { return sym + converted.toFixed(2); }
  return sym + scaled.toFixed(1) + unit;
}
function fmt2(v) { return (v == null || !isFinite(v)) ? na() : Number(v).toFixed(2); }
/* A value that is already in percent (Yahoo's debtToEquity: 78.4 = 78.4%). */
function fmtPctNum(v) { return (v == null || !isFinite(v)) ? na() : Number(v).toFixed(1) + "%"; }

/* What a mean target rests on (analyst_targets.summarise): how many firms,
   how old their targets are, which way they moved lately, how far apart they
   sit, and what a target is. Shared by the stock window and the consensus
   table's hover so both say the same thing. */
function targetFacts(x) {
  const out = [];
  if (x.n_firms) out.push(`${x.n_firms} firms`);
  if (x.age_days != null) out.push(`median age ${x.age_days} d`);
  if (x.n_stale) out.push(`${x.n_stale} older than 6 months`);
  if (x.raised_90d != null || x.lowered_90d != null)
    out.push(`last 90 d: ${x.raised_90d || 0} raised, ${x.lowered_90d || 0} lowered`);
  if (x.target_low != null && x.target_high != null && x.target_mean)
    out.push(`spread ${Math.round((x.target_high - x.target_low) / x.target_mean * 100)}% of the mean`);
  return out;
}
const TARGET_NOTE = "A target is the Street's expectation, not a forecast: in point-in-time tests targets did not reliably rank 12-month returns, and their average upside runs above what is realized.";
function targetContextHtml(d) {
  const facts = targetFacts({
    n_firms: d.target_n_firms, age_days: d.target_age_days, n_stale: d.target_n_stale,
    raised_90d: d.target_raised_90d, lowered_90d: d.target_lowered_90d,
    target_low: d.target_low, target_high: d.target_high, target_mean: d.target_mean,
  }).filter(f => !/ firms$/.test(f));  // the count already sits beside the mean
  return `<div class="m-target-context">${facts.length ? escapeHtml(facts.join(" · ")) + "<br>" : ""}<span>${TARGET_NOTE}</span></div>`;
}

/* A Date, epoch ms or ISO string as a Date; bare YYYY-MM-DD is a local-calendar day. */
function parseLocalDay(d) {
  if (d instanceof Date) return d;
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const [y, m, dd] = d.split("-").map(Number);
    return new Date(y, m - 1, dd);
  }
  return new Date(d);
}
/* Canonical user-visible date format across the app: "Jul 7, 2026".
   Accepts a Date, epoch ms, or ISO string; bare YYYY-MM-DD strings are
   parsed as local-calendar dates (not UTC) so they never shift a day. */
function fmtDateMDY(d) {
  const dt = parseLocalDay(d);
  if (isNaN(dt)) return d == null ? "—" : String(d);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
/* Same, without the year — for compact stamps like the flash tape. */
function fmtDateMD(d) {
  const dt = (d instanceof Date) ? d : new Date(d);
  if (isNaN(dt)) return "—";
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
/* Day-Month-Year, e.g. "09 Jul 2026" — used for the app version tag only
   (conventional release-note date format, distinct from fmtDateMDY above). */
function fmtDateDMY(d) {
  const dt = parseLocalDay(d);
  if (isNaN(dt)) return d == null ? "—" : String(d);
  const day = String(dt.getDate()).padStart(2, "0");
  const month = dt.toLocaleDateString("en-US", { month: "short" });
  return `${day} ${month} ${dt.getFullYear()}`;
}
function fmtPctDirect(v) {
  if (v == null || !isFinite(v)) return na();
  return (Number(v) * 100).toFixed(2) + "%";
}
function na() { return '<span class="na">n/a</span>'; }
