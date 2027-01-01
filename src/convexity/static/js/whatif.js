"use strict";

/* ===========================================================================
 * Phase 4: what-ifs, the weights row, the Weight Center's comparisons and
 * optimizer plug, the rebalance panel. Server side: whatif.py, rebalance.py,
 * frontier.py (docs/architecture/backend.md "What-if portfolios").
 *
 * A what-if is a normal portfolio whose view carries a `whatif` block
 * {book_id, copied_at, rev, ccy, origin}. Three rules hold everywhere below:
 * - It shows (tab, pills, strip) only while its own My Investments portfolio
 *   shows (wiActive / wiHidden): a what-if of another portfolio is invisible.
 * - `origin` is frozen at the copy: it only draws the jade --origin marks
 *   (chip outlines, the 4px row bar). Everything that compares (the line, the
 *   figures, the differences, the trades) reads the LIVE book, and is asked
 *   again when the book's `rev` moves (wiRevCheck).
 * - The page never writes the block; the server does (create, rename, detach).
 * --------------------------------------------------------------------------- */
const WI = {
  bk: null,          // {key, d}: GET /api/whatif/book for the open portfolio
  bkAsk: null,       // {key, p}: that request in flight (one at a time per key)
  cmp: {},           // compare answers by wiCmpKey(): the green line, Risk & Return, the 2nd total row
  cmpErr: {},        // a failed compare's message by key (asked again on the next analytics paint)
  cmpAsk: null,      // the key in flight
  rev: null,         // the book's rev the answers above belong to
  changesOpen: false,
};
const wiShowing = () => (BOOKS.enabled && BOOKS.active) || "main";
const wiBlock = (name) => (name && VIEWS[name]?.whatif) || null;
/* A what-if of a My Investments portfolio that isn't showing: hidden. */
const wiHidden = (name) => { const b = wiBlock(name); return !!b && b.book_id !== wiShowing(); };
const wiActive = () => (wiHidden(STATE.activeView) ? null : wiBlock(STATE.activeView));
const wiPct = (v, dp = 1) => (v == null || !isFinite(v) ? "—" : (v * 100).toFixed(dp) + "%");
/* A weight difference in points: neutral text, never green or red (a weight is not a return). */
const wiPts = (d, dp = 1) => {
  if (d == null || !isFinite(d)) return "—";
  const r = +(d * 100).toFixed(dp);
  return r === 0 ? (0).toFixed(dp) : (r > 0 ? "+" : "−") + Math.abs(r).toFixed(dp);
};
const wiMoney = (v) => (v == null || !isFinite(v) ? "—" : (v < 0 ? "−" : "") + invSym() + Math.round(Math.abs(v)).toLocaleString(NUM_LOCALE));
function wiCopiedLabel(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

/* The frozen origin and what this what-if has taken out of it: a name of the
   copy at 0% in the active weights is "removed" (it stays at 0%, faded and
   struck through; dragging its slider up in the Weight Center brings it back). */
function wiOrigin() {
  const b = wiActive();
  if (!b) return null;
  const origin = new Set(Object.keys(b.origin || {}).map(s => s.toUpperCase()));
  const w = DATA.length ? weightsForMode(STATE.mode) : {};
  const removed = new Set();
  for (const r of DATA) {
    const S = String(r.symbol || "").toUpperCase();
    if (origin.has(S) && !((w[r.symbol] || 0) > 5e-5)) removed.add(S);
  }
  return { block: b, origin, removed };
}

/* ---- The book's weights for the open portfolio (any portfolio, not only a
   what-if): the Weight Center's "My Investments" column and red ticks, the
   weights row's "differs by", the strip's "changed since" note. ---- */
function wiBookKey(view) { return `${view}|${FX_QUOTE}|${DATA.map(r => r.symbol).join(",")}`; }
function wiLoadBook(force) {
  const view = STATE.activeView;
  if (!view || viewIsBook(view) || !BOOK.symbols.length || wiHidden(view)) { WI.bk = null; return Promise.resolve(null); }
  const key = wiBookKey(view);
  if (!force && WI.bk?.key === key) return Promise.resolve(WI.bk.d);
  if (!force && WI.bkAsk?.key === key) return WI.bkAsk.p;
  const syms = DATA.map(r => r.symbol).filter(Boolean);
  const qs = `ccy=${encodeURIComponent(FX_QUOTE)}&view=${encodeURIComponent(view === AD_HOC_KEY ? "" : view)}`
    + (syms.length ? "&symbols=" + encodeURIComponent(syms.join(",")) : "");
  const p = (async () => {
    try {
      const r = await fetch("/api/whatif/book?" + qs);
      const d = await r.json();
      if (!r.ok) { if (d.error === "BookMoved") booksLoad(); return null; }
      if (d.rev != null && WI.rev == null) WI.rev = d.rev;
      WI.bk = { key, d };
      return d;
    } catch (e) { return null; }
    finally { if (WI.bkAsk?.key === key) WI.bkAsk = null; }
  })();
  WI.bkAsk = { key, p };
  return p;
}
/* The answer for the open portfolio as it is now, or null. */
function wiBookD() {
  const v = STATE.activeView;
  return v && WI.bk?.key === wiBookKey(v) ? WI.bk.d : null;
}
/* {symbol: the book's weight} keyed by THIS portfolio's symbols (a book line of
   the same company counts: "as APC.DE"), or null while unknown. */
function wiBookW() {
  const d = wiBookD();
  if (!d || d.status !== "ok" || !d.match) return null;
  return Object.fromEntries(Object.entries(d.match).map(([s, m]) => [s, m.weight || 0]));
}
/* "differs from My Investments by X% of value": half the sum of absolute gaps,
   the names only the book holds counting in full. */
function wiDiffers(w) {
  const d = wiBookD();
  if (!d || d.status !== "ok") return null;
  let s = 0;
  for (const [sym, m] of Object.entries(d.match || {})) s += Math.abs((w[sym] || 0) - (m.weight || 0));
  for (const x of d.book_only || []) s += x.weight || 0;
  return s / 2;
}
function wiRenderMeta() {
  const el = $("#pf-wmeta");
  if (!el) return;
  const x = wiActive() && DATA.length ? wiDiffers(weightsForMode(STATE.mode)) : null;
  el.innerHTML = x == null ? "" : `${escapeHtml(labelForMode(STATE.mode))} differs from <b class="wi-book">My Investments</b> by <b>${wiPct(x)}</b> of value`;
  el.dataset.tip = x == null ? "" : "Half the sum of the gaps between the two sets of weights, names only one side holds counting in full: how much of the value would have to change hands to go from one to the other.";
}

/* ---- The strip under the tabs: where this copy came from, what changed in
   the book since, and the way to the trades. ---- */
function wiChangesText(ch) {
  const added = ch.added || [], n = ch.n_added || 0;
  const trades = added.length && added.every(e => e.type === "buy" || e.type === "sell");
  const days = [...new Set(added.map(e => e.date).filter(Boolean))].sort();
  let t = n ? `${n} ${trades ? (n === 1 ? "trade" : "trades") : (n === 1 ? "new entry" : "new entries")}` : "";
  if (n && days.length === 1) t += ` on ${fmtDateMD(days[0] + "T12:00")}`;
  else if (n && days.length) t += ` since ${fmtDateMD(days[0] + "T12:00")}`;
  if (ch.n_removed) t += `${t ? ", and " : ""}${ch.n_removed} ${ch.n_removed === 1 ? "entry" : "entries"} of the copy deleted`;
  return t || "its prices or entries moved";
}
function wiStripRender() {
  const el = $("#wi-strip");
  if (!el) return;
  const b = wiActive();
  if (!b) { el.hidden = true; el.innerHTML = ""; return; }
  const d = wiBookD(), w = d?.whatif, ch = w?.changed ? w.changes || {} : null;
  const when = fmtDateMD(b.copied_at);
  const list = ch && WI.changesOpen && (ch.added || []).length
    ? `<div class="wi-chg-list">${ch.added.map(e => `<span>${escapeHtml(fmtDateMD((e.date || "") + "T12:00"))}</span><span>${escapeHtml(e.type || "")}</span><span><b>${escapeHtml(e.symbol || "")}</b> ${escapeHtml(shortName(e.name || ""))}</span><span>${e.qty != null ? escapeHtml(Number(e.qty).toLocaleString(NUM_LOCALE)) : ""}</span>`).join("")}${ch.n_added > ch.added.length ? `<span class="wi-chg-more">and ${ch.n_added - ch.added.length} more</span>` : ""}</div>` : "";
  el.hidden = false;
  el.innerHTML = `<span class="wi-ring" aria-hidden="true"></span>
    <span class="wi-strip-t">What-if of <b class="wi-book">My Investments</b>, copied ${escapeHtml(wiCopiedLabel(b.copied_at))}. Changes here never touch My Investments itself.</span>
    <span class="wi-sp"></span>
    <button type="button" class="wi-strip-btn" id="wi-strip-wc"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h6.5M12.5 4.5H14M2 11.5h2.5M8.5 11.5H14"/><circle cx="10.5" cy="4.5" r="1.8"/><circle cx="6.5" cy="11.5" r="1.8"/></svg>Weight Center</button>
    <button type="button" class="wi-rb-btn" id="wi-strip-rb"${DATA.length ? "" : " disabled"}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5h9l-2.5-2.5M13 11H4l2.5 2.5"/></svg>Rebalance to this portfolio</button>
    ${ch ? `<div class="wi-chg"><span class="wi-dot" aria-hidden="true"></span><span>My Investments has changed since this copy: <b>${escapeHtml(wiChangesText(ch))}</b>. The green line, its figures and the differences use it as it is now; the green outlines still show what it held on ${escapeHtml(when)}.</span>${(ch.added || []).length ? `<button type="button" class="wi-link" id="wi-chg-see">${WI.changesOpen ? "Hide" : "See what changed"}</button>` : ""}</div>${list}` : ""}`;
  $("#wi-strip-wc").onclick = () => openWeightsPopup();
  $("#wi-strip-rb").onclick = () => rbOpen();
  const see = $("#wi-chg-see");
  if (see) see.onclick = () => { WI.changesOpen = !WI.changesOpen; wiStripRender(); };
}
/* After a book answer: everything that reads it repaints. */
function wiPaintBook() {
  wiStripRender();
  wiRenderMeta();
  if ($("#pf-weights-bg").classList.contains("show")) { wcRenderBars(); renderWeightsRows(); }
}

/* ---- "New My Investments": the showing book copied at once, no dialog, a
   toast with Undo (the ordinary delete removes everything it made). ---- */
let _wiCreating = false;
async function wiCreate() {
  if (_wiCreating) return;
  _wiCreating = true;
  $$(".pf-tab-newbook").forEach(b => { b.disabled = true; });
  try {
    const r = await fetch("/api/whatif", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ book_id: wiShowing(), ccy: FX_QUOTE }),
    });
    let d = {};
    try { d = await r.json(); } catch (e) { /* non-JSON error */ }
    if (!r.ok) {
      if (d.error === "BookMoved") booksLoad();
      throw new Error(d.message || d.error || "Couldn't copy My Investments. Try again in a moment.");
    }
    await Promise.all([loadWatchlists(), loadViews()]);
    await activateTab(d.name);
    // Names the red tab had no saved row for: build them now, not a red Refresh.
    if (!d.rows_complete && STATE.activeView === d.name) build({ keepPanelOpen: true });
    toast(`${d.name} made: a copy of My Investments, ${d.n_holdings} holdings at today's weights.`,
          { label: "Undo", fn: () => wiUndo(d.name) });
  } catch (e) {
    toast(e.message || "Couldn't copy My Investments.");
  } finally {
    _wiCreating = false;
    renderTabs();
  }
}
async function wiUndo(name) {
  try {
    const r = await fetch(`/api/watchlists?name=${encodeURIComponent(name)}`, { method: "DELETE" });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Couldn't remove it.");
    WATCHLISTS = d.watchlists || {};
    delete VIEWS[name];
    delete STATE.analyticsByTab[name];
    if (STATE.activeView === name) {
      if (BOOK.symbols.length) await activateTab(BOOK_KEY);
      else { STATE.activeView = null; DATA = []; render(); }
    }
    renderTabs(); renderEditorMeta();
    toast(`Removed ${name}.`);
  } catch (e) { toast(e.message || "Couldn't remove it."); }
}

/* A switch of My Investments portfolio, or a deleted one: the what-ifs follow
   (another book's are hidden; a deleted book's came back from the server as
   plain portfolios), and nothing computed for the old book is kept. */
async function wiFollowBooks() {
  WI.bk = null; WI.cmp = {}; WI.cmpErr = {}; WI.rev = null;
  if ($("#rb-bg")?.classList.contains("show")) rbClose();
  await loadViews();
  if (wiHidden(STATE.activeView)) {
    if ($("#pf-weights-bg").classList.contains("show")) closeWeightsPopup();
    if (BOOK.symbols.length) activateTab(BOOK_KEY, { silent: true });
    else { STATE.activeView = null; DATA = []; render(); renderAnalyticsBody(); }
  }
  renderTabs(); renderEditorMeta();
}

/* The book moved (an entry, an undo, new prices): the comparison, weights and
   trades shown were for the old one, so they are asked again. */
function wiRevCheck() {
  const rev = INV.book?.rev;
  if (rev == null) return;
  if (WI.rev == null) { WI.rev = rev; return; }
  if (rev === WI.rev) return;
  WI.rev = rev; WI.bk = null; WI.cmp = {}; WI.cmpErr = {};
  const open = (id) => $(id)?.classList.contains("show");
  if (wiActive()) { wiLoadBook().then(wiPaintBook); wiCompare(); }
  else if (open("#pf-weights-bg")) wiLoadBook().then(wiPaintBook);
  if (open("#rb-bg")) { RB.counts = {}; rbAsk(); }
}

/* ✕ on a name the copy held: 0% in the active weights, the rest scaled up.
   A saved set is saved again (its optimizer provenance goes, as with any hand
   edit); Equal, Cap or applied weights become applied weights ("Custom"),
   since Equal and Cap can't hold a zero. Undo puts the weights back. */
async function wiZeroOrigin(entry) {
  const row = DATA.find(r => String(r.symbol).toUpperCase() === String(entry).toUpperCase());
  if (!row) return;
  const sym = row.symbol, before = weightsForMode(STATE.mode), w = { ...before };
  const gone = w[sym] || 0, rest = 1 - gone;
  if (rest <= 1e-9) return toast("It is the only name with weight: give another one weight first.");
  for (const k of Object.keys(w)) w[k] = k === sym ? 0 : w[k] / rest;
  const name = activePresetName(), p = name && presetByName(name);
  let undo;
  try {
    if (p) {
      const old = p.weights;
      await savePresetServer(name, w, { setActive: true });
      _invalidateModeCache(modeId(name));
      undo = async () => {
        try { await savePresetServer(name, old, { setActive: true }); } catch (e) { return toast(e.message || "Couldn't undo."); }
        _invalidateModeCache(modeId(name)); renderModeBar(); requestAnalytics({ force: true });
      };
    } else {
      const prevMode = STATE.mode, prevCustom = STATE.customWeights;
      STATE.customWeights = w; STATE.mode = "custom"; _invalidateModeCache("custom");
      undo = () => {
        STATE.mode = prevMode; STATE.customWeights = prevCustom; _invalidateModeCache("custom");
        renderModeBar(); persistActivePreset(); requestAnalytics({ force: true });
      };
    }
  } catch (e) { return toast(e.message || "Couldn't change the weights."); }
  renderModeBar(); persistActivePreset(); requestAnalytics({ force: true });
  toast(`${sym} is at 0% in ${p ? `“${name}”` : "these weights"}. It stays in the list, struck through; the Weight Center brings it back.`,
        { label: "Undo", fn: undo });
}

/* ---- The comparison (POST /api/whatif/compare), asked after the what-if's
   own analytics with the same rows, weights, period, currency and trading. ---- */
/* Keyed on the weights themselves, not only the mode's name: a saved set edited
   in place (or a name taken to 0%) keeps its name and must be compared again. */
function wiCmpKey() {
  const w = weightsForMode(STATE.mode);
  const fp = Object.keys(w).sort().map(k => `${k}:${(w[k] || 0).toFixed(5)}`).join(",");
  return `${STATE.activeView}|${analyticsCacheKey(STATE.mode, STATE.period)}|${fp}`;
}
function wiCmpFor() { return wiActive() ? WI.cmp[wiCmpKey()] || null : null; }
async function wiCompare() {
  if (!wiActive() || !DATA.length) return;
  const key = wiCmpKey(), view = STATE.activeView;
  if (WI.cmp[key] || WI.cmpAsk === key) return;
  WI.cmpAsk = key; delete WI.cmpErr[key];
  try {
    const r = await fetch("/api/whatif/compare", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ book_id: wiShowing(), rows: DATA, weights: weightsForMode(STATE.mode),
                             period: STATE.period, display_ccy: FX_QUOTE, ...tradingPrefs() }),
    });
    let d = {};
    try { d = await r.json(); } catch (e) { /* non-JSON error */ }
    if (!r.ok) {
      if (d.error === "BookMoved") booksLoad();
      WI.cmpErr[key] = d.message || d.error || "The comparison failed.";
    } else {
      WI.cmp[key] = d;
      if (d.rev != null && WI.rev == null) WI.rev = d.rev;
    }
  } catch (e) {
    WI.cmpErr[key] = e.message || "The comparison failed.";
  } finally {
    if (WI.cmpAsk === key) WI.cmpAsk = null;
  }
  if (STATE.activeView === view && wiCmpKey() === key) paintAnalytics();
}
/* After the analytics of a what-if painted: its book answer, then the comparison. */
function wiAfterAnalytics() {
  if (!wiActive()) return;
  wiLoadBook().then(wiPaintBook);
  wiCompare();
}

/* Risk & Return on a what-if: three columns on one calendar and one risk-free
   rate (whatif.compare), the hindsight note under them. The book's MWR, profit,
   cash and turnover are not comparable with a backtest and are not shown. */
const WI_RR_ROWS = [
  ["Period return", "total_return", "ps"], ["Ann. return", "ann_return", "ps"], ["Ann. vol", "ann_vol", "pp"],
  ["Sharpe", "sharpe", "n"], ["Sortino", "sortino", "n"], ["Max drawdown", "max_dd", "ps"], ["Calmar", "calmar", "n"],
];
function wiRrTable(blk, sub) {
  const t = tradingPrefs(), freq = t.rebalance === "N" ? "never rebalanced" : `rebalanced ${(REBALANCE_LABEL[t.rebalance] || "").toLowerCase()}`;
  const F = { ps: (v) => fmtPctSigned(v), pp: (v) => fmtPctPlain(v), n: (v) => fmtNumOr(v, 2) };
  const cls = (k, v) => (v == null || !["total_return", "ann_return", "max_dd"].includes(k) ? "" : v >= 0 ? "pos" : "neg");
  const cell = (side, k, f, c) => {
    const x = blk[side];
    if (!x) return `<td class="${c} na">—</td>`;
    return `<td class="${c} ${c === "bm" ? "" : cls(k, x[k])}">${F[f](x[k])}</td>`;
  };
  const rel = (side, k) => blk[side]?.rel?.[k];
  const body = WI_RR_ROWS.map(([l, k, f]) => `<tr><td>${l}</td>${cell("whatif", k, f, "wi")}${cell("book", k, f, "bk")}${cell("spy", k, f, "bm")}</tr>`).join("")
    + `<tr><td>Beta · vs S&amp;P 500</td><td class="wi">${fmtNumOr(rel("whatif", "beta"), 2)}</td><td class="bk${blk.book ? "" : " na"}">${fmtNumOr(rel("book", "beta"), 2)}</td><td class="bm"></td></tr>`
    + `<tr><td>Tracking err · Info ratio</td><td class="wi">${fmtPctPlain(rel("whatif", "te"))} · ${fmtNumOr(rel("whatif", "ir"), 2)}</td><td class="bk${blk.book ? "" : " na"}">${blk.book ? `${fmtPctPlain(rel("book", "te"))} · ${fmtNumOr(rel("book", "ir"), 2)}` : "—"}</td><td class="bm"></td></tr>`;
  return `<table class="wi-rr">${sub ? `<caption>${sub}</caption>` : ""}<tr><th></th><th><span class="sw wi"></span>What-if<small>${freq}</small></th><th><span class="sw bk"></span>My Investments<small>actual</small></th><th>S&amp;P 500<small>index</small></th></tr>${body}</table>`;
}
/* The comparison's one risk-free rate (analytics._daily_rf: ^IRX in US dollars, 0 otherwise). */
function wiRfWords(src) {
  const t = String(src || "");
  if (/IRX/i.test(t)) return "the 13-week US Treasury bill (^IRX)";
  if (!t || /^0\b/.test(t)) return "zero, as there is no short-rate series in this currency";
  return escapeHtml(t);
}
function wiStatsHtml(a) {
  const c = wiCmpFor(), err = WI.cmpErr[wiCmpKey()];
  if (!c || c.status !== "ok" || !c.columns) {
    const why = err ? `My Investments can't be compared right now: ${escapeHtml(err)}`
      : !c ? lcHtml("comparing with My Investments", { bar: true })
      : c.status === "waiting" ? "My Investments is waiting for a holding's split history: the comparison follows in a minute."
      : c.status === "broken" ? "My Investments can't be computed right now, so there is nothing to compare with."
      : c.status === "empty" ? "My Investments holds nothing yet." : "My Investments has no history in this window yet.";
    return renderStatsHtmlBase(a) + `<div class="wi-note">${why}</div>`;
  }
  const t = c.trading || tradingPrefs();
  const freq = t.rebalance === "N" ? "never rebalanced" : `rebalanced ${(REBALANCE_LABEL[t.rebalance] || "monthly").toLowerCase()}`;
  const sh = c.shared;
  const since = sh ? fmtDateMDY(sh.since) : "";
  let html = wiRrTable(c.columns);
  if (sh) {
    html += `<div class="wi-note">My Investments starts ${escapeHtml(since)}, after this window does, so its column is empty above. Over the dates both have:</div>`
      + wiRrTable(sh, `Since ${escapeHtml(since)}`);
    if (sh.between?.te != null) html += `<div class="wi-note">The two lines moved apart by <b>${fmtPctPlain(sh.between.te)}</b> a year (tracking error between them).</div>`;
  } else if (c.columns.between?.te != null) {
    html += `<div class="wi-note">The two lines moved apart by <b>${fmtPctPlain(c.columns.between.te)}</b> a year (tracking error between them).</div>`;
  }
  html += `<div class="wi-note wi-note-main"><span class="sw wi"></span><b>What-if</b>: today's plan held for the whole period, ${freq}, ${+(t.tc_bps ?? 0)} bps a trade. <span class="sw bk"></span><b>My Investments</b>: what your account really did, with your own trades and timing (time-weighted, deposits left out).`
    + ` Sharpe and Sortino use one risk-free rate for all three columns: ${wiRfWords(c.rf_source)}.</div>`;
  return html;
}

/* ===========================================================================
 * The weights row (option A) and the Weight Center
 * --------------------------------------------------------------------------- */
const WROW_MAX = 5;        // saved sets shown as pills; the active one is always among them
const OPT_RULE = { same_risk: "Same risk as now", min_cvar: "Lowest risk", selected: "Selected point" };
const SAME_RISK_NOTE = "“Same risk” uses the risk the optimizer minimises, the average loss on the worst days measured day by day, so the 30-day CVaR on the Optimize chart can differ.";
function presetKind(p) {
  if (p?.source?.kind === "optimizer") return "optimizer";
  return p?.saved_at ? `saved ${fmtDateMD(p.saved_at)}` : "saved";
}
function presetTip(p) {
  const s = p?.source;
  if (!s || s.kind !== "optimizer") return "";
  const pt = s.point || {}, cur = s.current || {};
  let t = `Made by the optimizer${s.computed_at ? ` on ${fmtDateMD(s.computed_at)}` : ""}: ${OPT_RULE[s.rule] || s.rule}`
    + `${s.params?.lookback ? `, ${s.params.lookback}` : ""}. Return ${wiPct(pt.ret_net ?? pt.ret)}, CVaR 30d ${wiPct(pt.cvar30)}`;
  if (cur.ret != null) t += ` (the weights then active: ${wiPct(cur.ret)}, ${wiPct(cur.cvar30)})`;
  t += ".";
  if ((s.held_out || []).length) t += ` Kept at their weight, not in the run: ${s.held_out.map(x => x.symbol).join(", ")}.`;
  if (s.rule === "same_risk") t += " " + SAME_RISK_NOTE;
  return t;
}
const WC_CARET = '<svg class="bench-caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/* A dropdown in the app's one menu style (benchMenuHtml's markup, wired by
   wireBenchSelect): options are [key, label, aside]. */
function wcMenuHtml(id, trigCls, trigHtml, opts, cur, tail) {
  return `<span class="bench-dd" id="${id}"><button type="button" class="bench-trigger ${trigCls}" aria-haspopup="listbox" aria-expanded="false">${trigHtml}${WC_CARET}</button>
    <span class="bench-menu" role="listbox">${opts.map(([k, label, aside]) => `<button type="button" role="option" class="bench-opt${k === cur ? " on" : ""}" data-bench="${escapeHtml(k)}" aria-selected="${k === cur}"><span class="bench-opt-label">${escapeHtml(label)}</span><span class="bench-opt-key">${escapeHtml(aside || "")}</span></button>`).join("")}${tail || ""}</span></span>`;
}

function renderModeBar() {
  // The weights row: Book (red tab), Equal, Cap, a hairline, as many saved sets
  // as fit (the active one always among them), the rest under "+N more".
  // Creating, editing, renaming and deleting sets live in the Weight Center.
  const host = document.getElementById("pf-mode-toggle");
  if (!host) return;
  const active = STATE.mode, book = viewIsBook(STATE.activeView);
  // A long name is cut with an ellipsis; the whole name is in its tip.
  const pill = (mode, label, cls, tip) => `<span class="pf-mode-pill${active === mode ? " active" : ""}${cls ? " " + cls : ""}" role="tab" aria-selected="${active === mode}" data-mode="${escapeHtml(mode)}" tabindex="0"${tip ? ` data-tip="${escapeHtml(tip)}"` : ` title="${escapeHtml(label)}"`}><span class="pf-pill-t">${escapeHtml(label)}</span></span>`;
  const presets = (STATE.weightPresets || []).filter(p => p && p.name);
  const base = [];
  if (book) base.push(pill("book", "Book"));
  base.push(pill("equal", "Equal"), pill("cap", "Cap"));
  if (active === "custom") base.push(pill("custom", "Custom", "", "Weights applied from the Weight Center without a name"));
  if (presets.length) base.push('<span class="pf-wsep" aria-hidden="true"></span>');
  const presetPill = (p) => { const t = presetTip(p); return pill(modeId(p.name), p.name, "preset", t ? `${p.name}. ${t}` : ""); };
  const draw = (shown, hidden) => {
    host.innerHTML = base.join("") + shown.map(presetPill).join("") + (hidden.length ? wcMenuHtml("pf-wmore", "pf-mode-pill more", `+${hidden.length} more`,
      hidden.map(p => [modeId(p.name), p.name, presetKind(p)]), active,
      `<span class="wc-menu-sep"></span><button type="button" role="option" class="bench-opt wc-menu-all" data-bench="__wc__"><span class="bench-opt-label">All weight sets in the Weight Center</span><span></span></button>`) : "");
  };
  const wc = document.getElementById("pf-wc-open");
  if (wc) wc.hidden = !STATE.activeView || book || !DATA.length;
  wiRenderMeta();
  const shown = wrowFit(presets, active, draw);
  draw(shown, presets.filter(p => !shown.includes(p)));
  host.querySelectorAll(".pf-mode-pill[data-mode]").forEach(el => {
    el.addEventListener("click", () => selectMode(el.dataset.mode));
    el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectMode(el.dataset.mode); } });
  });
  wireBenchSelect(host.querySelector("#pf-wmore"), (k) => (k === "__wc__" ? openWeightsPopup() : selectMode(k)));
  if (wiActive()) renderConstituents();   // a removed name's pill follows the weights at once
}
/* Which saved sets get a pill: measured, not a fixed count. Every pill is drawn
   once at its natural (capped) width, then sets are kept in order while they
   fit beside Equal/Cap, the label, the "differs by" line and the Weight Center
   button, the active one always kept. Before any set is hidden the "differs
   by" line drops to its own line (.meta-below), so nothing ever overlaps and
   the button is never pushed out. Hidden (width 0: another page shows), the
   old fixed five; the ResizeObserver below redraws once it has a width. */
function wrowFit(presets, active, draw) {
  const row = $("#pf-wrow"), host = $("#pf-mode-toggle");
  row.classList.remove("meta-below");
  const act = presets.find(p => modeId(p.name) === active);
  const W = row.clientWidth;
  if (!W || !presets.length) {
    if (presets.length <= WROW_MAX) return presets;
    const shown = presets.slice(0, WROW_MAX);
    return act && !shown.includes(act) ? [...presets.slice(0, WROW_MAX - 1), act] : shown;
  }
  draw(presets, []);
  const hostL = host.getBoundingClientRect().left;
  const pills = [...host.querySelectorAll(".pf-mode-pill.preset")];
  const width = new Map(pills.map(el => [el.dataset.mode, el.getBoundingClientRect().width]));
  const sep = host.querySelector(".pf-wsep");
  const GAP = 6, MORE = 108, SLACK = 8;
  const baseW = sep ? sep.getBoundingClientRect().right - hostL + 4 + GAP : 0;
  const cs = getComputedStyle(row), gap = parseFloat(cs.columnGap) || 12;
  const kids = [...row.children].filter(el => getComputedStyle(el).display !== "none");
  const meta = $("#pf-wmeta"), metaW = meta?.textContent ? meta.scrollWidth : 0;
  const others = kids.filter(el => el !== host && el !== meta).reduce((a, el) => a + el.getBoundingClientRect().width, 0);
  const fixed = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + others + gap * (kids.length - 1) + baseW + SLACK;
  const fit = (avail) => {
    const all = presets.reduce((a, p) => a + width.get(modeId(p.name)) + GAP, 0);
    if (all <= avail) return presets;
    let budget = avail - MORE - (act ? width.get(modeId(act.name)) + GAP : 0);
    const out = [];
    for (const p of presets) {
      if (p === act) { out.push(p); continue; }
      const w = width.get(modeId(p.name)) + GAP;
      if (w > budget) break;
      out.push(p); budget -= w;
    }
    if (act && !out.includes(act)) out.push(act);
    return out;
  };
  let shown = fit(W - fixed - metaW);
  if (shown.length < presets.length && metaW) {
    row.classList.add("meta-below");
    shown = fit(W - fixed + gap);
  }
  return shown;
}
let _wrowW = 0;
new ResizeObserver((ents) => {
  const w = Math.round(ents[0].contentRect.width);
  if (w && w !== _wrowW) { _wrowW = w; renderModeBar(); }
}).observe($("#pf-wrow"));

/* The Weight Center's own state. The draft rows are WEIGHTS_DRAFT (the old
   editor's, same rebalancing); WC says what is edited and compared. */
const WC = {
  edit: null,              // the saved set being edited, or null for a new one
  cmp: null,               // Set of compared ids: "__book__", "equal", "cap", or a set's name
  dvs: "edit",             // differences against: "edit" (the edited set) or "book"
  bookOpen: false,         // the "in My Investments, not here" group unfolded
  W: {},                   // compared sets' weights, fixed while the window is open
  opt: { state: "idle", rule: "same_risk", plug: null, msg: "", res: null, pct: 0, label: "", abort: null, view: null },
};
const wcCanBook = () => !!BOOK.symbols.length && !viewIsBook(STATE.activeView);
function wcSetLabel(id) { return id === "__book__" ? "My Investments" : id === "equal" ? "Equal" : id === "cap" ? "Cap" : id; }
function wcSetWeights(id) {
  if (id === "__book__") return wiBookW();
  if (id === "equal" || id === "cap") return weightsForMode(id);
  return presetByName(id) ? weightsForMode(modeId(id)) : {};
}
function wcCmpIds() {
  const ids = [];
  if (wcCanBook()) ids.push("__book__");
  ids.push("equal", "cap");
  for (const p of STATE.weightPresets || []) if (p?.name && p.name !== WC.edit) ids.push(p.name);
  return ids;
}
const wcCompared = () => wcCmpIds().filter(id => WC.cmp.has(id));
const wcDvsBook = () => WC.dvs === "book" && wcCanBook();

function openWeightsPopup(opts) {
  if (!DATA.length) return toast("Build a portfolio first.");
  opts = opts || {};
  if (viewIsBook(STATE.activeView)) return toast("My Investments is weighted by what you hold.");
  if (!WC.cmp) WC.cmp = new Set(wcCanBook() ? ["__book__"] : []);
  const rows = DATA.filter(r => r && r.symbol);
  // What is edited: the named set, else the active one, else a new set seeded
  // from what the page shows (Equal, Cap or applied weights).
  const name = opts.presetName !== undefined ? opts.presetName
    : opts.intent === "new" || opts.intent === "adhoc" ? null : activePresetName();
  const p = name ? presetByName(name) : null;
  WC.edit = p ? p.name : null;
  WEIGHTS_INTENT = p ? "edit" : opts.intent === "adhoc" ? "adhoc" : "new";
  WEIGHTS_EDITING_NAME = WC.edit;
  const init = p ? p.weights : (STATE.customWeights || weightsForMode(STATE.mode));
  const bw = wiBookW() || {};
  WEIGHTS_DRAFT = rows.map(r => ({ symbol: r.symbol, name: r.name || r.symbol, weight: Number(init[r.symbol] || 0), locked: false }))
    .sort((a, b) => b.weight - a.weight || (bw[b.symbol] || 0) - (bw[a.symbol] || 0));
  WC.cmp.delete(WC.edit);
  for (const id of [...WC.cmp]) if (!wcCmpIds().includes(id)) WC.cmp.delete(id);
  const saved = STATE.activeView && STATE.activeView !== AD_HOC_KEY;
  $("#wc-sub").textContent = `${viewLabel(STATE.activeView)} · ${rows.length} holding${rows.length === 1 ? "" : "s"}`;
  const nameEl = $("#pf-weights-name");
  nameEl.value = WC.edit || "";
  $("#pf-weights-delete").style.display = WC.edit ? "" : "none";
  $("#pf-weights-status").textContent = saved ? "" : "Save the portfolio to keep named weight sets.";
  ["pf-weights-save", "pf-weights-saveas"].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !saved; });
  $("#wc-rebal").hidden = !wiActive();
  if (WC.opt.view !== STATE.activeView && WC.opt.state !== "run") Object.assign(WC.opt, { state: "idle", msg: "", res: null, plug: null, view: STATE.activeView });
  wcRenderBars();
  wcRenderOpt();
  renderWeightsRows();
  showOverlay("#pf-weights-bg");
  wiLoadBook().then(() => { if ($("#pf-weights-bg").classList.contains("show")) { wcRenderBars(); renderWeightsRows(); } });
  if (!WC.opt.plug) wcLoadPlug();
}
function closeWeightsPopup() {
  hideOverlay("#pf-weights-bg");
  hideInlinePrompt();
}

function wcRenderBars() {
  const bar = $("#wc-bar"), dbar = $("#wc-dbar");
  const presets = (STATE.weightPresets || []).filter(p => p?.name);
  const saved = STATE.activeView && STATE.activeView !== AD_HOC_KEY;
  const editOpts = [...presets.map(p => [p.name, p.name, presetKind(p)]), ["__new__", "New set", "from the weights now"]];
  const editLabel = WC.edit || "New set";
  const chip = (id) => `<button type="button" class="wc-chip${WC.cmp.has(id) ? " on" : ""}${id === "__book__" ? " book" : ""}" data-cmp="${escapeHtml(id)}" aria-pressed="${WC.cmp.has(id)}"><span class="bx" aria-hidden="true"></span>${escapeHtml(wcSetLabel(id))}</button>`;
  bar.innerHTML = `<span class="wc-k">Editing</span>${saved ? wcMenuHtml("wc-edit-dd", "wc-edsel", `<span>${escapeHtml(editLabel)}</span>`, editOpts, WC.edit || "__new__") : `<span class="wc-edsel static">${escapeHtml(editLabel)}</span>`}
    <span class="wc-k wc-k-cmp">Compare</span>${wcCmpIds().map(chip).join("")}`;
  wireBenchSelect(bar.querySelector("#wc-edit-dd"), (k) => openWeightsPopup({ presetName: k === "__new__" ? null : k, intent: k === "__new__" ? "new" : undefined }));
  bar.querySelectorAll(".wc-chip").forEach(b => b.onclick = () => {
    const id = b.dataset.cmp;
    WC.cmp.has(id) ? WC.cmp.delete(id) : WC.cmp.add(id);
    wcRenderBars(); renderWeightsRows();
  });
  const ref = WC.edit || "this set";
  const wi = wiActive();
  dbar.innerHTML = wcCanBook()
    ? `<span class="wc-k">Differences against</span><span class="wc-dseg" role="group"><button type="button" data-dvs="edit" class="${WC.dvs === "edit" ? "on" : ""}">${escapeHtml(WC.edit || "This set")}</button><button type="button" data-dvs="book" class="${WC.dvs === "book" ? "on" : ""}">My Investments</button></span>
       <span class="wc-k wc-k-help">Under each weight: that set minus ${wcDvsBook() ? "My Investments" : escapeHtml(ref)}, in points.${wi ? '<span class="wc-tick-key" aria-hidden="true"></span>on a track: My Investments' : ""}</span>`
    : `<span class="wc-k wc-k-help">Under each weight: that set minus ${escapeHtml(ref)}, in points.</span>`;
  dbar.querySelectorAll("[data-dvs]").forEach(b => b.onclick = () => { WC.dvs = b.dataset.dvs; wcRenderBars(); renderWeightsRows(); });
}

function wcCols(k, dvb) {
  return `minmax(120px, 190px) minmax(130px, 1fr) 70px 28px${dvb ? " 70px" : ""}${" 98px".repeat(k)}`;
}
function renderWeightsRows() {
  const body = $("#pf-weights-body"); body.innerHTML = "";
  const cmps = wcCompared(), dvb = wcDvsBook(), o = wiOrigin();
  const bw = wiBookW(), bd = wiBookD();
  WC.W = Object.fromEntries(cmps.map(id => [id, wcSetWeights(id)]));
  body.style.setProperty("--wc-cols", wcCols(cmps.length, dvb));
  const th = document.createElement("div");
  th.className = "wc-th";
  th.innerHTML = `<span>Holding</span><span class="wc-th-ed">Editing <b>${escapeHtml(WC.edit || "New set")}</b></span><span></span>`
    + (dvb ? `<span class="r" title="This set minus My Investments">Δ vs<br>My Inv.</span>` : "")
    + cmps.map(id => `<span class="r cmp${id === "__book__" ? " book" : ""}">${escapeHtml(wcSetLabel(id))}</span>`).join("");
  body.appendChild(th);
  WEIGHTS_DRAFT.forEach((row, i) => {
    const r = document.createElement("div");
    const S = row.symbol.toUpperCase(), orig = o && o.origin.has(S);
    r.className = "pf-w-row" + (row.locked ? " locked" : "") + (orig ? " wi-o" : "");
    const showName = row.name && row.name !== row.symbol;
    const tick = o && bw && (bw[row.symbol] || 0) > 0.0005
      ? `<span class="wc-tick" style="left:calc(7px + (100% - 14px) * ${Math.min(1, bw[row.symbol]).toFixed(4)})" title="My Investments: ${wiPct(bw[row.symbol])}"></span>` : "";
    r.innerHTML = `
      <span class="pf-w-id"><span class="pf-w-sym">${escapeHtml(row.symbol)}</span>${showName ? `<span class="pf-w-name">${escapeHtml(row.name)}</span>` : ""}</span>
      <span class="wc-slwrap"><input class="pf-w-slider" type="range" min="0" max="1" step="0.001" value="${row.weight.toFixed(3)}" aria-label="${escapeHtml(row.symbol)} weight" ${row.locked ? "disabled" : ""}/>${tick}</span>
      <input class="pf-w-num" type="text" inputmode="decimal" value="${(row.weight*100).toFixed(2)}" aria-label="${escapeHtml(row.symbol)} weight, percent" ${row.locked ? "readonly" : ""}/>
      <button type="button" class="pf-w-lock${row.locked ? " on" : ""}" aria-pressed="${row.locked}" data-tip="${row.locked ? "Locked — click to unlock" : "Lock this weight; the others rebalance"}">${row.locked ? W_LOCK_SVG.on : W_LOCK_SVG.off}</button>
      ${dvb ? '<span class="wc-c r wc-dvb"></span>' : ""}${cmps.map(() => '<span class="wc-c cmp"></span>').join("")}`;
    const slider = r.querySelector(".pf-w-slider");
    const num = r.querySelector(".pf-w-num");
    const lock = r.querySelector(".pf-w-lock");
    slider.addEventListener("input", () => onWeightInput(i, Number(slider.value)));
    num.addEventListener("input", () => onWeightInput(i, Math.max(0, Math.min(100, parseWeightPct(num.value))) / 100));
    // Select the value on focus so typing replaces it. Keyboard focus selects
    // at once; for a click the browser places the caret on MOUSEUP (after focus
    // and after any rAF), which would undo the selection and make "20" typed
    // over 9.28 read "209.28" — so a click-focus selects on its own mouseup.
    let clickFocus = false;
    num.addEventListener("mousedown", () => { clickFocus = document.activeElement !== num; });
    num.addEventListener("mouseup", (e) => { if (clickFocus) { e.preventDefault(); num.select(); clickFocus = false; } });
    num.addEventListener("focus", () => { if (!clickFocus) num.select(); });
    num.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); num.blur(); } });
    num.addEventListener("blur", () => { num.value = (WEIGHTS_DRAFT[i].weight * 100).toFixed(2); });
    lock.addEventListener("click", () => { row.locked = !row.locked; renderWeightsRows(); updateWeightsSum(); });
    body.appendChild(r);
  });
  // The book's names this portfolio doesn't hold: folded, one line.
  const only = bd?.status === "ok" && (WC.cmp.has("__book__") || dvb) ? bd.book_only || [] : [];
  if (only.length) {
    const tot = only.reduce((a, x) => a + (x.weight || 0), 0);
    const sep = document.createElement("div");
    sep.className = "wc-sep";
    sep.innerHTML = `<span>In My Investments, not in ${escapeHtml(viewLabel(STATE.activeView))}: <b>${only.length} holding${only.length === 1 ? "" : "s"}</b>, ${wiPct(tot, 0)} of its value</span><span class="wc-sp"></span><button type="button" class="wc-btn ghost sm">${WC.bookOpen ? "Hide" : "Show"}</button>`;
    sep.querySelector("button").onclick = () => { WC.bookOpen = !WC.bookOpen; renderWeightsRows(); };
    body.appendChild(sep);
    if (WC.bookOpen) for (const x of only) {
      const r = document.createElement("div");
      r.className = "wc-row wc-ghost";
      const cells = cmps.map(id => {
        if (id !== "__book__") return '<span class="wc-c cmp"><span class="v zero">–</span></span>';
        return `<span class="wc-c cmp"><span class="v">${wiPct(x.weight)}</span>${dvb ? "" : `<span class="d${x.weight >= 0.05 ? " big" : ""}">${wiPts(x.weight)}</span>`}</span>`;
      }).join("");
      r.innerHTML = `<span class="pf-w-id"><span class="pf-w-sym">${escapeHtml(x.symbol)}</span>${x.name ? `<span class="pf-w-name">${escapeHtml(x.name)}</span>` : ""}</span>
        <span class="wc-notin"><span>Not in this portfolio</span><span class="ln"></span><button type="button" class="wc-btn sm" data-add="${escapeHtml(x.symbol)}">Add</button></span>
        ${dvb ? `<span class="wc-c r wc-dvb"><span class="v">${wiPts(-x.weight)}</span></span>` : ""}${cells}`;
      r.querySelector("[data-add]").onclick = (e) => wcAddName(e.currentTarget.dataset.add, e.currentTarget);
      body.appendChild(r);
    }
  }
  syncWeightsInputs();
  updateWeightsSum();
}
/* A book name added from the Weight Center: into the constituents at once;
   its row (and so its slider) comes with the next Refresh. */
async function wcAddName(sym, btn) {
  if (entriesArr(ENTRIES).some(e => e.toUpperCase() === sym.toUpperCase())) return;
  if (btn) btn.disabled = true;
  if (await commitEntries(entriesArr(ENTRIES).concat(sym).join(", "))) {
    if (btn) btn.textContent = "Added";
    toast(`Added ${sym}. Refresh to build its row, then give it a weight here.`);
  } else if (btn) btn.disabled = false;
}
/* One row's comparison cells, from the draft as it is now. */
function wcFillRow(el, i) {
  const row = WEIGHTS_DRAFT[i];
  if (!row) return;
  const s = row.symbol, dvb = wcDvsBook(), bw = wiBookW(), bd = wiBookD();
  const ref = dvb ? (bw ? bw[s] || 0 : null) : row.weight;
  const dv = el.querySelector(".wc-dvb");
  if (dv) dv.innerHTML = bw ? `<span class="v${Math.abs(row.weight - (bw[s] || 0)) >= 0.05 ? " big" : ""}">${wiPts(row.weight - (bw[s] || 0))}</span>` : '<span class="v zero">…</span>';
  const cells = el.querySelectorAll(".wc-c.cmp");
  wcCompared().forEach((id, k) => {
    const c = cells[k];
    if (!c) return;
    const W = WC.W[id];
    if (!W) { c.innerHTML = '<span class="v zero">…</span>'; return; }
    const v = W[s] || 0, via = id === "__book__" ? bd?.match?.[s]?.via : null;
    const showD = !(id === "__book__" && dvb) && ref != null;
    const d = showD ? v - ref : 0;
    if (v < 5e-5 && Math.abs(d) < 5e-5 && !via) { c.innerHTML = '<span class="v zero">–</span>'; return; }
    c.innerHTML = `<span class="v${v < 5e-5 ? " zero" : ""}">${v < 5e-5 ? "0" : wiPct(v)}</span>`
      + (via ? `<span class="alt" title="The same company on another listing">as ${escapeHtml(via)}</span>`
        : showD ? `<span class="d${Math.abs(d) >= 0.05 ? " big" : ""}">${wiPts(d)}</span>` : "");
  });
  // A name of the copy taken down to 0% reads as removed; dragging it up restores it.
  if (el.classList.contains("wi-o") || el.classList.contains("wi-gone")) el.classList.toggle("wi-gone", row.weight < 5e-5);
}

/* ---- The optimizer plug: run the frontier with this portfolio's newest run
   settings (light budget), save the run, save the picked point as a set.
   Nothing is saved when any step fails. ---- */
async function wcLoadPlug() {
  const view = STATE.activeView;
  if (!view || view === AD_HOC_KEY || viewIsBook(view)) { WC.opt.plug = null; wcRenderOpt(); return; }
  try {
    const j = await (await fetch(`/api/mpt-runs?view=${encodeURIComponent(view)}`)).json();
    if (STATE.activeView === view) WC.opt.plug = j.plug || null;
  } catch (e) { WC.opt.plug = null; }
  wcRenderOpt();
}
function wcPlugLine(p) {
  if (!p) return "";
  return [p.lookback, `CVaR ${Math.round((p.alpha || 0.95) * 100)}%`, MPT_COV_LABEL[p.cov_model] || p.cov_model,
          tradingLabel(), `trust ${Math.round((p.haircut ?? 0.25) * 100)}%`, "Light"].filter(Boolean).join(" · ");
}
const wcHasSelected = () => !!(MPT.result && MPT.view === STATE.activeView && (MPT.result.frontier || []).length);
function wcRenderOpt() {
  const el = $("#wc-opt");
  if (!el) return;
  const view = STATE.activeView, o = WC.opt;
  if (!view || view === AD_HOC_KEY || viewIsBook(view)) { el.hidden = true; return; }
  el.hidden = false;
  if (o.rule === "selected" && !wcHasSelected()) o.rule = "same_risk";
  const rules = ["same_risk", "min_cvar", ...(wcHasSelected() ? ["selected"] : [])];
  const seg = `<span class="wc-dseg" role="group" aria-label="Which point">${rules.map(k => `<button type="button" data-rule="${k}" class="${o.rule === k ? "on" : ""}"${o.state === "run" ? " disabled" : ""}>${OPT_RULE[k]}</button>`).join("")}</span>`;
  const why = o.rule === "same_risk" ? SAME_RISK_NOTE
    : o.rule === "min_cvar" ? "The frontier's least risky point."
    : `Point ${MPT.selectedIdx + 1} of ${(MPT.result?.frontier || []).length} on the Optimize tab, as it is selected now.`;
  let html = `<div class="wc-opt-row"><span class="wc-opt-t">Optimizer</span><span class="wc-opt-s">${escapeHtml(wcPlugLine(o.plug))}</span><span class="wc-sp"></span>${seg}`;
  if (o.state === "run") {
    html += `</div><div class="wc-opt-row"><div class="wc-prog"><div class="tr"><div class="fl" style="width:${Math.max(2, Math.min(100, o.pct || 0)).toFixed(1)}%"></div></div><span class="pc">${escapeHtml(o.label || "Starting…")} · ${Math.round(o.pct || 0)}%</span></div><button type="button" class="wc-btn sm" id="wc-opt-cancel">Cancel</button></div>`;
  } else {
    html += `<button type="button" class="wc-btn primary" id="wc-opt-go">Optimize and save as a set</button></div><div class="wc-opt-note">${escapeHtml(why)}</div>`;
  }
  if (o.state === "done" && o.res) {
    const s = presetByName(o.res.name)?.source || {}, pt = s.point || {}, cur = s.current || {};
    const held = o.res.held_out || [];
    html += `<div class="wc-opt-res"><span>Saved as <b>“${escapeHtml(o.res.name)}”</b> and in use: return ${wiPct(pt.ret_net ?? pt.ret)}${cur.ret != null ? ` (now ${wiPct(cur.ret)})` : ""} · CVaR 30d ${wiPct(pt.cvar30)}${cur.cvar30 != null ? ` (now ${wiPct(cur.cvar30)})` : ""}.</span>`
      + (o.res.name !== WC.edit ? `<button type="button" class="wc-btn ghost sm" id="wc-opt-edit">Edit it</button>` : "") + `</div>`
      + (held.length ? `<div class="wc-opt-note">Kept at their weight, not in the run (too little history): ${held.map(x => `${escapeHtml(x.symbol)} ${wiPct(x.weight)}`).join(", ")}.</div>` : "")
      + (o.res.warnings || []).map(w => `<div class="wc-opt-warn">${escapeHtml(w)}</div>`).join("");
  } else if (o.state === "error") {
    html += `<div class="wc-opt-err">${escapeHtml(o.msg)}</div>`;
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-rule]").forEach(b => b.onclick = () => { o.rule = b.dataset.rule; if (o.state !== "run") { o.state = "idle"; o.res = null; } wcRenderOpt(); });
  const go = $("#wc-opt-go"); if (go) go.onclick = wcOptimize;
  const cancel = $("#wc-opt-cancel"); if (cancel) cancel.onclick = () => o.abort?.abort();
  const ed = $("#wc-opt-edit"); if (ed) ed.onclick = () => openWeightsPopup({ presetName: o.res.name });
}
/* The saved weight sets, for the optimizer's markers (frontier.py, max 40). */
function wcWeightSets() {
  if (viewIsBook(STATE.activeView)) return undefined;
  return Object.fromEntries((STATE.weightPresets || []).filter(p => p?.name && p.weights).slice(0, 40).map(p => [p.name, p.weights]));
}
/* Read an NDJSON response line by line. */
async function ndjsonRead(r, onMsg) {
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onMsg(JSON.parse(line));
    }
  }
}
async function wcOptimize() {
  const view = STATE.activeView, o = WC.opt, rule = o.rule;
  if (o.state === "run" || !view || view === AD_HOC_KEY) return;
  Object.assign(o, { state: "run", pct: 0, label: "Starting…", msg: "", res: null, view });
  wcRenderOpt();
  const paint = () => { if (STATE.activeView === view) wcRenderOpt(); };
  try {
    let runId, index;
    if (rule === "selected") {
      // The point on screen in the Optimize tab: its run must be saved first.
      if (!MPT.result?.id) await mptSaveRun({ silent: true });
      runId = MPT.result?.id; index = MPT.selectedIdx;
      if (!runId) throw new Error("The run on the Optimize tab couldn't be saved.");
    } else {
      if (!o.plug) await wcLoadPlug();
      const ac = new AbortController();
      o.abort = ac;
      const r = await fetch("/api/efficient-frontier", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ac.signal,
        body: JSON.stringify({ rows: DATA, display_ccy: FX_QUOTE, ...(o.plug || {}), budget: "light", ...tradingPrefs(),
                               current_weights: weightsForMode(STATE.mode), weight_sets: wcWeightSets() }),
      });
      if (!r.ok || !r.body) {
        let m = "HTTP " + r.status;
        try { const j = await r.json(); if (j.error) m = j.error; } catch (e) { /* keep the status */ }
        throw new Error(m);
      }
      let done = null;
      const cloud = [];   // `done` ships no cloud: the chunks are the run's scatter, saved with it
      await ndjsonRead(r, (msg) => {
        if (msg.type === "progress") { o.pct = msg.pct ?? o.pct; o.label = msg.label || o.label; paint(); }
        else if (msg.type === "cloud") { for (const pt of msg.points || []) cloud.push(pt); }
        else if (msg.type === "done") done = msg.result;
        else if (msg.type === "error") throw new Error(msg.error || "optimization failed");
      });
      if (!done) throw new Error("the optimizer stopped without a result");
      if (!(done.cloud || []).length) done.cloud = cloud;
      o.label = "Saving"; paint();
      const sr = await fetch("/api/mpt-runs", { method: "POST", headers: { "Content-Type": "application/json" },
                                               body: JSON.stringify({ view, run: mptCompactRun(done) }) });
      const sj = await sr.json();
      if (!sr.ok || !sj.run?.id) throw new Error(sj.error || "the run couldn't be saved");
      runId = sj.run.id;
    }
    const pr = await fetch("/api/weight-presets/optimized", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ view, run_id: runId, rule, ...(rule === "selected" ? { index } : {}) }) });
    let d = {};
    try { d = await pr.json(); } catch (e) { /* non-JSON error */ }
    if (!pr.ok) throw new Error(d.message || d.error || "HTTP " + pr.status);
    if (STATE.activeView === view) {
      STATE.weightPresets = Array.isArray(d.presets) ? d.presets : STATE.weightPresets;
      _invalidateModeCache(modeId(d.name));
      STATE.mode = modeId(d.name);
      STATE.customWeights = null;
      renderModeBar();
      requestAnalytics({ force: true });
      if (WC.cmp) WC.cmp.add(d.name);
    }
    Object.assign(o, { state: "done", res: d });
    if (STATE.activeView === view && $("#pf-weights-bg").classList.contains("show")) { wcRenderBars(); renderWeightsRows(); }
  } catch (e) {
    const m = e.name === "AbortError" ? "Cancelled." : (e.message || String(e));
    Object.assign(o, { state: "error", msg: /Nothing was saved/.test(m) ? m : `Nothing was saved. ${m}` });
  } finally {
    o.abort = null;
    paint();
  }
}
