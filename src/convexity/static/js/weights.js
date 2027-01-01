"use strict";

/* ===========================================================================
 * Rebalance to a what-if (option A, a side panel). Read-only arithmetic: the
 * trades that would take My Investments to this portfolio's weights, at the
 * book's own prices (whatif.rebalance_payload). Words describe arithmetic,
 * never advice; nothing is saved, nothing is sent to a broker.
 * --------------------------------------------------------------------------- */
const RB = { mode: "shares", cash: "keep", reserve: 0, nTrades: null, seq: 0, res: null, err: null,
             counts: {}, gains: false, target: null, label: "", view: null, busy: false, timer: 0 };
function rbModes() {
  const s = invSym();
  return [
    ["shares", "Whole shares", "Rounds each trade to whole shares, as close to the target as it can get."],
    ["exact", "Exact", "Fractional shares. Lands exactly on your target."],
    ["step", `${s}100 steps`, `Trades in ${s}100 steps, for a broker that sells fractions.`],
    ["fewest", "Fewest trades", "The fewest trades that stay within 0.5% a year of tracking error to the target. Names added are still bought, names taken out still sold."],
  ];
}
function rbOpen(weights, label) {
  if (!wiActive() || !DATA.length) return;
  RB.view = STATE.activeView;
  RB.target = weights || weightsForMode(STATE.mode);
  RB.label = label || labelForMode(STATE.mode);
  Object.assign(RB, { res: null, err: null, counts: {}, nTrades: null });
  rbRender();
  showOverlay("#rb-bg");
  rbAsk();
}
function rbClose() {
  RB.seq++;
  clearTimeout(RB.timer);
  hideOverlay("#rb-bg");
}
function rbBody(extra) {
  return { book_id: wiShowing(), view: RB.view, ccy: FX_QUOTE, weights: RB.target, mode: RB.mode,
           step: 100, min_trade: 100, cash: RB.cash, reserve: RB.reserve, te_tol: 0.005,
           n_trades: RB.mode === "fewest" ? RB.nTrades : null, ...extra };
}
async function rbPost(body) {
  const r = await fetch("/api/whatif/rebalance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch (e) { /* non-JSON error */ }
  if (!r.ok) { const e = new Error(d.message || d.error || "HTTP " + r.status); e.code = d.error; throw e; }
  return d;
}
async function rbAsk() {
  const seq = ++RB.seq;
  RB.busy = true; rbRender();
  try {
    const d = await rbPost(rbBody());
    if (seq !== RB.seq) return;
    Object.assign(RB, { res: d, err: null });
    if (d.rev != null) WI.rev = d.rev;
    if (RB.nTrades == null) RB.counts[RB.mode] = d.summary?.n_trades;
  } catch (e) {
    if (seq !== RB.seq) return;
    RB.err = e;
    if (e.code === "BookMoved") booksLoad();
  } finally {
    if (seq === RB.seq) { RB.busy = false; rbRender(); rbCountOthers(seq); }
  }
}
/* The other modes' trade counts, one after the other in the background. */
async function rbCountOthers(seq) {
  for (const [m] of rbModes()) {
    if (seq !== RB.seq || RB.err) return;
    if (RB.counts[m] != null) continue;
    try {
      const d = await rbPost(rbBody({ mode: m, n_trades: null }));
      if (seq !== RB.seq) return;
      RB.counts[m] = d.summary?.n_trades;
      const el = document.querySelector(`#rb-body [data-rb-count="${m}"]`);
      if (el) el.textContent = `${RB.counts[m]} trade${RB.counts[m] === 1 ? "" : "s"}`;
    } catch (e) { return; }
  }
}
function rbShares(t) {
  const n = Number(t.shares) || 0;
  const s = Number.isInteger(n) ? n.toLocaleString(NUM_LOCALE) : n.toLocaleString(NUM_LOCALE, { maximumFractionDigits: 3 });
  return t.all ? `all ${s}` : s;
}
function rbRender() {
  const body = $("#rb-body");
  if (!body) return;
  const d = RB.res, s = d?.summary || {};
  const nHold = Object.keys(wiBookD()?.weights || {}).length || (INV.book?.positions || []).length;
  $("#rb-title").textContent = `Rebalance to ${viewLabel(RB.view)}`;
  $("#rb-sub").innerHTML = `From <b class="wi-book">My Investments</b> as it is now${s.value != null ? ` (${wiMoney(s.value)}${nHold ? `, ${nHold} holdings` : ""})` : ""} to <b>${escapeHtml(viewLabel(RB.view))} · ${escapeHtml(RB.label)}</b>.`;
  const modes = rbModes().map(([k, n, e]) => {
    const c = RB.counts[k];
    return `<button type="button" class="rb-mode${k === RB.mode ? " on" : ""}" data-rb-mode="${k}" role="radio" aria-checked="${k === RB.mode}"><span class="rd" aria-hidden="true"></span><span class="n">${escapeHtml(n)}<small data-rb-count="${k}">${c != null ? `${c} trade${c === 1 ? "" : "s"}` : ""}</small></span><span class="e">${escapeHtml(e)}</span></button>`;
  }).join("");
  const cashNow = s.cash_before;
  const noCash = cashNow != null && cashNow <= 0.5;
  const cash = `<div class="rb-toggle${noCash ? " off" : ""}"><button type="button" class="rb-sw${RB.cash === "invest" ? " on" : ""}" id="rb-cash" role="switch" aria-checked="${RB.cash === "invest"}"${noCash ? " disabled" : ""} aria-label="Invest my cash too"></button>
    <span>Invest my cash too<br><span class="s">${noCash ? "My Investments holds no cash now, so there is none to invest."
      : RB.cash === "invest" ? `Down to a reserve of <input type="text" inputmode="decimal" id="rb-reserve" value="${RB.reserve ? Math.round(RB.reserve) : 0}" aria-label="Cash to keep"> ${escapeHtml(FX_QUOTE)}.`
      : `Off: the ${cashNow != null ? wiMoney(cashNow) + " of " : ""}cash stays as it is.`}</span></span></div>`;
  let slider = "";
  if (RB.mode === "fewest" && d?.path?.length > 1) {
    const path = d.path.slice().sort((a, b) => a.trades - b.trades);
    const cur = Math.max(0, path.findIndex(p => p.trades >= (s.n_trades ?? 0)));
    slider = `<div class="rb-path"><div class="rb-path-l"><span>Fewer trades</span><span id="rb-path-v">${path[cur].trades} trades · tracking error ${(path[cur].te * 100).toFixed(2)}%</span><span>Closer to target</span></div>
      <input type="range" id="rb-path" min="0" max="${path.length - 1}" step="1" value="${cur}" aria-label="Number of trades"></div>`;
    RB._path = path;
  }
  const stat = (l, v, sub, tip) => `<div${tip ? ` data-tip="${escapeHtml(tip)}"` : ""}><div class="l">${l}</div><div class="v">${v}${sub ? ` <small>${sub}</small>` : ""}</div></div>`;
  const stats = d ? `<div class="rb-stats">
      ${stat("Trades", s.n_trades ?? "—", `${s.n_sells || 0} sells, ${s.n_buys || 0} buys`)}
      ${stat("Traded", wiMoney((s.buys || 0) + (s.sells || 0)), s.turnover != null ? `${(s.turnover * 100).toFixed(1)}% turnover` : "")}
      ${stat("Cost, about", wiMoney(s.cost), `${+(d.options?.tc_bps ?? 0)} bps`, "Your trading cost from Settings, on the value traded. No fixed fee per trade.")}
      ${stat("Tracking error", s.te != null ? `${(s.te * 100).toFixed(2)}%` : "—", s.te_before != null ? `a year · was ${(s.te_before * 100).toFixed(2)}%` : "a year", "How far the result would still move apart from the target in a year, from the last year of daily returns. Before: My Investments as it is now against the target.")}
      ${stat("Cash left", wiMoney(s.cash_after), s.cash_before != null ? `was ${wiMoney(s.cash_before)}` : "")}
      ${stat("Estimated gain", s.gain_est != null ? wiMoney(s.gain_est) : "—", "on sells", "Estimated gain at average cost, before tax rules: what the sells would realise over what those shares cost on average.")}
    </div>` : "";
  const warns = d ? [...(d.warnings || [])] : [];
  if (s.shortfall > 0) warns.push(`The target can't be funded in full: ${wiMoney(s.shortfall)} short, so the buys were scaled down.`);
  const warnHtml = warns.map(w => `<div class="rb-warn">${escapeHtml(w)}</div>`).join("");
  const trades = d?.trades || [];
  const nS = trades.filter(t => t.side === "sell").length, nB = trades.length - nS;
  const gains = RB.gains;
  const rows = trades.map(t => `<tr><td><span class="side ${t.side}">${t.side === "sell" ? "Sell" : "Buy"}</span></td>
      <td><span class="tk">${escapeHtml(t.symbol)}</span>${t.new ? ' <span class="rb-new">new</span>' : ""}<span class="nm">${escapeHtml(shortName(t.name || ""))}</span></td>
      <td title="${escapeHtml(`at ${t.price != null ? t.price : "—"} ${t.quote_ccy || ""}${t.price_date ? `, close of ${fmtDateMDY(t.price_date)}` : ""}`)}">${escapeHtml(rbShares(t))}</td>
      <td>${wiMoney(t.value)}</td>
      <td class="w" title="Target ${(t.weight_target * 100).toFixed(1)}%">${(t.weight_now * 100).toFixed(1)} → <b>${(t.weight_after * 100).toFixed(1)}</b> <span class="tgt">(${(t.weight_target * 100).toFixed(1)})</span></td>
      ${gains ? `<td class="g">${t.gain_est != null ? wiMoney(t.gain_est) : ""}</td>` : ""}</tr>`).join("");
  const table = trades.length ? `<table class="rb-tl${gains ? " gains" : ""}"><thead><tr><th>Side</th><th>Holding</th><th>Shares</th><th>Value</th><th>Weight now → after${gains ? "" : " (target)"}</th>${gains ? '<th data-tip="Estimated gain at average cost, before tax rules">Gain, est.</th>' : ""}</tr></thead><tbody>${rows}</tbody></table>`
    : d ? `<div class="rb-none">No trades: My Investments is already as close to the target as these rules allow.</div>` : "";
  const err = RB.err ? `<div class="rb-err">${escapeHtml(RB.err.message)}</div>` : "";
  const wait = !d && !RB.err ? `<div class="rb-wait">${lcHtml("working out the trades", { bar: true })}</div>` : "";
  body.classList.toggle("busy", RB.busy && !!d);
  body.innerHTML = `<div class="rb-sec">How to trade</div><div class="rb-modes" role="radiogroup" aria-label="How to trade">${modes}</div>${cash}${slider}
    ${err}${wait}${d ? `<div class="rb-sec">Result</div>${stats}${warnHtml}` : ""}
    ${trades.length ? `<div class="rb-lead"><span>To reach your target: ${nS} sell${nS === 1 ? "" : "s"}, ${nB} buy${nB === 1 ? "" : "s"}</span><span class="wc-sp"></span><button type="button" class="wc-btn ghost sm" id="rb-gains">${gains ? "Hide" : "Show"} estimated gains</button></div>` : ""}
    ${table}${d?.prices_as_of ? `<div class="rb-asof">Prices as of ${escapeHtml(fmtDateMDY(d.prices_as_of))}, the same closes for both sides. Minimum trade ${invSym()}100, full exits excepted.</div>` : ""}`;
  body.querySelectorAll("[data-rb-mode]").forEach(b => b.onclick = () => {
    if (RB.mode === b.dataset.rbMode) return;
    RB.mode = b.dataset.rbMode; RB.nTrades = null; rbAsk();
  });
  const cs = $("#rb-cash");
  if (cs) cs.onclick = () => { RB.cash = RB.cash === "invest" ? "keep" : "invest"; RB.counts = {}; RB.nTrades = null; rbAsk(); };
  const rv = $("#rb-reserve");
  if (rv) rv.onchange = () => { RB.reserve = Math.max(0, parseWeightPct(rv.value)); RB.counts = {}; RB.nTrades = null; rbAsk(); };
  const g = $("#rb-gains");
  if (g) g.onclick = () => { RB.gains = !RB.gains; rbRender(); };
  const sl = $("#rb-path");
  if (sl) sl.oninput = () => {
    // Each answer recomputes the path (about 0.8 s on a large book): the label
    // follows the slider at once, the request waits for it to settle.
    const p = RB._path[+sl.value];
    $("#rb-path-v").textContent = `${p.trades} trades · tracking error ${(p.te * 100).toFixed(2)}%`;
    clearTimeout(RB.timer);
    RB.timer = setTimeout(() => { RB.nTrades = p.trades; rbAsk(); }, 350);
  };
}
function rbCopy() {
  const d = RB.res;
  if (!d?.trades?.length) return toast("No trades to copy.");
  const lines = d.trades.map(t => `${t.side === "sell" ? "SELL" : "BUY"}\t${t.symbol}\t${rbShares(t)}\t${t.name || ""}\t≈ ${FX_QUOTE} ${Math.round(t.value)}`);
  navigator.clipboard?.writeText(lines.join("\n")).then(() => toast(`Copied ${lines.length} trades.`), () => toast("Couldn't copy."));
}

/* ===========================================================================
 * Custom weights popup
 * --------------------------------------------------------------------------- */
let WEIGHTS_DRAFT = null;  // [{symbol, name, weight (0-1), locked}]

/* Cap weights on USD market caps. Raw caps are in each listing's currency, so
   a yen-quoted cap (~150x its dollar value) would dominate the book. Rows
   cached before `market_cap_usd` existed are converted with the FX rates
   the page already holds; a cap with no rate at all counts as missing. */
function capWeightsOf(rows) {
  const caps = rows.map(r => {
    const usd = (r.market_cap_usd != null && isFinite(r.market_cap_usd)) ? Number(r.market_cap_usd)
      : toUsd(r.market_cap, r.currency);
    return Math.max(0, Number(usd) || 0);
  });
  const total = caps.reduce((a, b) => a + b, 0);
  if (total > 0) return Object.fromEntries(rows.map((r, i) => [r.symbol, caps[i] / total]));
  return Object.fromEntries(rows.map(r => [r.symbol, 1 / Math.max(1, rows.length)]));
}
function equalWeightsOf(rows) {
  if (!rows.length) return {};
  const w = 1 / rows.length;
  return Object.fromEntries(rows.map(r => [r.symbol, w]));
}

// Tracks what the modal is currently editing: "adhoc" (ad-hoc custom, no save),
// "new" (saving a brand-new preset), or "edit" (editing an existing one).
// `editingName` is the original name of the preset under edit so we can rename.
let WEIGHTS_INTENT = "adhoc";
let WEIGHTS_EDITING_NAME = null;



// Lock glyphs for the weights rows: inline SVG (no emoji, whose size and
// colour vary by system font). Stroke follows currentColor, so the muted/accent
// states are pure CSS.
const W_LOCK_SVG = {
  on: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
  off: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/></svg>',
};

// Weights are typed with either decimal separator: the user's locale writes
// "29,66", and a type="number" field silently drops that as invalid.
function parseWeightPct(v) {
  const n = Number(String(v).replace(",", ".").replace("%", "").trim());
  return Number.isFinite(n) ? n : 0;
}


function onWeightInput(i, newVal) {
  const row = WEIGHTS_DRAFT[i];
  if (row.locked) return;
  // Distribute the delta proportionally over the other unlocked rows so total stays at 1.
  const lockedTotal = WEIGHTS_DRAFT.filter(r => r.locked).reduce((a, r) => a + r.weight, 0);
  // Capped at what the locks leave free, or one row could push the total past 100%.
  newVal = Math.max(0, Math.min(1 - lockedTotal, newVal));
  const otherUnlocked = WEIGHTS_DRAFT.filter((r, j) => !r.locked && j !== i);
  const otherCurrent = otherUnlocked.reduce((a, r) => a + r.weight, 0);
  const remaining = Math.max(0, 1 - lockedTotal - newVal);
  if (otherUnlocked.length === 0) {
    row.weight = newVal;
  } else if (otherCurrent <= 0) {
    const share = remaining / otherUnlocked.length;
    for (const r of otherUnlocked) r.weight = share;
    row.weight = newVal;
  } else {
    const factor = remaining / otherCurrent;
    for (const r of otherUnlocked) r.weight = r.weight * factor;
    row.weight = newVal;
  }
  // Sync sliders without rebuilding the DOM (preserve focus).
  syncWeightsInputs();
  updateWeightsSum();
}

function syncWeightsInputs() {
  const rows = $$(".pf-w-row");
  rows.forEach((el, i) => {
    const w = WEIGHTS_DRAFT[i];
    if (!w) return;
    const s = el.querySelector(".pf-w-slider"); const n = el.querySelector(".pf-w-num");
    if (document.activeElement !== s) s.value = w.weight.toFixed(3);
    if (document.activeElement !== n) n.value = (w.weight*100).toFixed(2);
    // Accent fill up to the thumb (the track is a two-layer background).
    s.style.setProperty("--p", (Math.max(0, Math.min(1, w.weight)) * 100).toFixed(2) + "%");
    el.classList.toggle("locked", w.locked);
    wcFillRow(el, i);
  });
}

function updateWeightsSum() {
  const total = WEIGHTS_DRAFT.reduce((a, r) => a + r.weight, 0);
  const el = $("#pf-weights-sum");
  const pct = total * 100;
  el.textContent = pct.toFixed(2) + "%";
  el.className = "pf-weights-sum" + (Math.abs(pct - 100) < 0.5 ? " good" : " bad");
}

function resetDraftToEqual() {
  if (!WEIGHTS_DRAFT || !WEIGHTS_DRAFT.length) return;
  const w = 1 / WEIGHTS_DRAFT.length;
  WEIGHTS_DRAFT.forEach((row) => { row.weight = w; row.locked = false; });
  renderWeightsRows();
}

function resetDraftToCap() {
  // Cap weights on USD caps (capWeightsOf), by symbol: the draft is sorted by weight, not in DATA's order.
  const w = capWeightsOf(DATA.filter(r => r && r.symbol));
  WEIGHTS_DRAFT.forEach((row) => { row.weight = w[row.symbol] || 0; row.locked = false; });
  renderWeightsRows();
}

function _normalizedDraft() {
  const total = WEIGHTS_DRAFT.reduce((a, r) => a + r.weight, 0);
  if (total <= 0) return null;
  const out = {};
  for (const r of WEIGHTS_DRAFT) out[r.symbol] = r.weight / total;
  return out;
}

function applyWeightsDraft() {
  // Apply alone (no Save) = legacy ad-hoc "custom" path. Updates STATE.mode to
  // "custom" and stores the normalized vector. Saved presets use savePresetClick
  // / saveAsPresetClick instead, which also call selectMode("preset:<name>").
  const w = _normalizedDraft();
  if (!w) { toast("Weights must sum to a positive value."); return; }
  // The edited set, untouched: Apply simply makes it the active one.
  if (WC.edit && presetByName(WC.edit)) {
    const pw = weightsForMode(modeId(WC.edit));
    if (Object.keys(w).every(k => Math.abs((pw[k] || 0) - w[k]) < 1e-6)) { closeWeightsPopup(); selectMode(modeId(WC.edit)); return; }
  }
  STATE.customWeights = w;
  STATE.mode = "custom";
  const tabMap = currentAnalyticsMap();
  for (const k of Object.keys(tabMap)) {
    if (k.startsWith("custom|")) delete tabMap[k];
  }
  closeWeightsPopup();
  renderModeBar();
  persistActivePreset();
  requestAnalytics({force: true});
}

function _invalidateModeCache(mode) {
  // Drop any cached analytics for a specific mode across all periods so the
  // next request hits the backend with the updated weights.
  const tabMap = currentAnalyticsMap();
  for (const k of Object.keys(tabMap)) {
    if (k.startsWith(mode + "|")) delete tabMap[k];
  }
}

async function savePresetClick() {
  // "Save" — if intent=edit, update in place (rename if name field changed);
  // otherwise treat as Save-as so the user is forced to name it.
  const nameInput = document.getElementById("pf-weights-name");
  const name = (nameInput && nameInput.value || "").trim();
  if (!name) { saveAsPresetClick(); return; }
  const w = _normalizedDraft();
  if (!w) return toast("Weights must sum to a positive value.");
  try {
    const renameFrom = WEIGHTS_INTENT === "edit" && WEIGHTS_EDITING_NAME && WEIGHTS_EDITING_NAME !== name
                        ? WEIGHTS_EDITING_NAME : null;
    await savePresetServer(name, w, {renameFrom, setActive: true});
    _invalidateModeCache(modeId(name));
    if (renameFrom) _invalidateModeCache(modeId(renameFrom));
    STATE.mode = modeId(name);
    STATE.customWeights = null;
    closeWeightsPopup();
    renderModeBar();
    persistActivePreset();
    requestAnalytics({force: true});
    toast(`Preset "${name}" saved.`);
  } catch (e) {
    toast("Save failed: " + (e.message || e));
  }
}

function saveAsPresetClick() {
  const existing = (STATE.weightPresets || []).map(p => p.name);
  showInlinePrompt({
    title: "Save preset as…",
    initial: "",
    placeholder: "e.g. Growth Tilt",
    validate(name) {
      if (!name) return "Name required.";
      if (existing.includes(name)) return `"${name}" already exists. Pick a different name.`;
      return null;
    },
    onOk: async (name) => {
      const w = _normalizedDraft();
      if (!w) return toast("Weights must sum to a positive value.");
      try {
        await savePresetServer(name, w, {setActive: true});
        STATE.mode = modeId(name);
        STATE.customWeights = null;
        _invalidateModeCache(modeId(name));
        closeWeightsPopup();
        renderModeBar();
        persistActivePreset();
        requestAnalytics({force: true});
        toast(`Preset "${name}" saved.`);
      } catch (e) {
        toast("Save failed: " + (e.message || e));
      }
    },
  });
}

async function deletePresetClick() {
  if (WEIGHTS_INTENT !== "edit" || !WEIGHTS_EDITING_NAME) return;
  const name = WEIGHTS_EDITING_NAME;
  try {
    await deletePresetServer(name);
    if (STATE.mode === modeId(name)) STATE.mode = "cap";
    _invalidateModeCache(modeId(name));
    closeWeightsPopup();
    renderModeBar();
    persistActivePreset();
    requestAnalytics({force: true});
    toast(`Preset "${name}" deleted.`);
  } catch (e) {
    toast("Delete failed: " + (e.message || e));
  }
}

/* Inline name prompt — used by Save-as (and by MPT "Save as preset"). Keeps
   us off the native prompt() so the UI stays consistent. */
let _ipState = null;
function showInlinePrompt(opts) {
  _ipState = opts || {};
  const host = document.getElementById("pf-name-prompt");
  const titleEl = document.getElementById("pf-name-prompt-title");
  const descEl = document.getElementById("pf-name-prompt-desc");
  const input = document.getElementById("pf-name-prompt-input");
  const err = document.getElementById("pf-name-prompt-err");
  if (!host || !input) return;
  if (titleEl) titleEl.textContent = _ipState.title || "Name";
  if (descEl) {
    const desc = _ipState.description || "";
    if (desc) { descEl.textContent = desc; descEl.style.display = ""; }
    else { descEl.textContent = ""; descEl.style.display = "none"; }
  }
  input.placeholder = _ipState.placeholder || "";
  input.value = _ipState.initial || "";
  if (err) err.textContent = "";
  host.classList.add("show");
  setTimeout(() => { input.focus(); input.select(); }, 30);
}
function hideInlinePrompt() {
  const host = document.getElementById("pf-name-prompt");
  if (host) host.classList.remove("show");
  _ipState = null;
}
function _ipSubmit() {
  if (!_ipState) return;
  const input = document.getElementById("pf-name-prompt-input");
  const err = document.getElementById("pf-name-prompt-err");
  const v = (input.value || "").trim();
  const msg = _ipState.validate ? _ipState.validate(v) : null;
  if (msg) { if (err) err.textContent = msg; return; }
  const onOk = _ipState.onOk;
  hideInlinePrompt();
  if (onOk) onOk(v);
}


function selectMode(mode) {
  if (!mode || mode === STATE.mode) return;
  // Equal and Cap weight every constituent: names this what-if took to 0% are
  // held again under them, said once rather than silently.
  const back = (mode === "equal" || mode === "cap") ? [...(wiOrigin()?.removed || [])] : [];
  STATE.mode = mode;
  // Drop ad-hoc custom weights when switching away from "custom" — preset modes
  // resolve through STATE.weightPresets, not customWeights.
  if (mode !== "custom") STATE.customWeights = null;
  renderModeBar();
  persistActivePreset();
  requestAnalytics();
  if (back.length) toast(`${WEIGHT_NAMES[mode]} weights every name, so ${back.length === 1 ? back[0] : `the ${back.length} names taken out (${back.slice(0, 4).join(", ")}${back.length > 4 ? "…" : ""})`} ${back.length === 1 ? "is" : "are"} held again under it. The set that took ${back.length === 1 ? "it" : "them"} out still has ${back.length === 1 ? "it" : "them"} at 0%.`);
}
function updatePeriodButtons() {
  $$("#pf-period-tabs button").forEach(b => b.classList.toggle("active", b.dataset.p === STATE.period));
}

/* action = {label, fn}: a button in the toast (My Investments' Undo); the
 * toast then stays a little longer so there is time to reach it. */
/* The desktop window has no browser chrome to show its zoom, so Cmd + / − / 0
 * (desktop._apply_zoom) ask for this bubble, where a browser puts its own. It
 * stays one size whatever the zoom. Browser mode has the browser's own. */
let _zoomHudT = 0;
window.cxZoomLevel = (pct) => {
  let el = $("#zoom-hud");
  if (!el) {
    el = document.createElement("div");
    el.id = "zoom-hud";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.innerHTML = `<b>${pct}%</b>${pct === 100 ? "" : `<span>${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl+"}0 resets</span>`}`;
  el.style.zoom = String(100 / pct);
  el.classList.add("show");
  clearTimeout(_zoomHudT);
  _zoomHudT = setTimeout(() => el.classList.remove("show"), 1400);
};
function toast(msg, action) {
  const t = $("#toast"); t.textContent = msg;
  if (action) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "toast-act"; b.textContent = action.label;
    b.onclick = () => { t.classList.remove("show"); action.fn(); };
    t.append(b);
  }
  t.classList.add("show");
  clearTimeout(window._toastT); window._toastT = setTimeout(() => t.classList.remove("show"), action ? 6000 : 2400);
}

// About-MPT modal — layered on top of the MPT overlay (z-index 95 vs 90).
// KaTeX renders its math once, like Settings → Guide.
let _mptKatexRendered = false;
function openMptInfo() {
  const bg = document.getElementById("pf-mpt-info-bg");
  if (!showOverlay(bg)) return;
  if (!_mptKatexRendered && window.renderMathInElement) {
    renderMathInElement(bg, {
      delimiters: [{ left: "$$", right: "$$", display: true }],
      throwOnError: false,
    });
    _mptKatexRendered = true;
  }
}
function closeMptInfo() { hideOverlay("#pf-mpt-info-bg"); }
