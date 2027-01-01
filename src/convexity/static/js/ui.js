"use strict";

/* ===========================================================================
 * Theme
 * --------------------------------------------------------------------------- */
const THEME_NAMES = ["light", "dark", "bloomberg"];
function getTheme() { return document.documentElement.dataset.theme || "light"; }
/* Bloomberg is a dark-canvas theme — heatmap/spark/return-colour math that
   branches on "is this a dark background" must treat it like dark. */
function isDarkTheme(t) { t = t || getTheme(); return t === "dark" || t === "bloomberg"; }
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  localStorage.setItem("theme", name);
  syncThemeControls(name);
  if (DATA.length) render();
  // The analyst table's Weight/Upside heat is baked into inline styles at build
  // time (cellStyleHeat mixes from THEME_COLORS[theme].bg), and render() only
  // rebuilds the main grid — so without this the consensus table keeps the old
  // theme's tints until the next analytics response. Same one-line repaint the
  // column-sort handler uses.
  if (STATE.analytics) {
    renderAnalystDashboard(STATE.analytics);
  }
  // The charts write literal theme colours into their SVG (chartColors), so a
  // theme switch must repaint them or dark mode keeps white candle bodies.
  const pfHost = document.getElementById("pf-chart-host");
  if (pfHost && STATE.analytics && !STATE.analytics.error) {
    drawPortfolioChart(STATE.analytics, pfHost, document.getElementById("pf-chart-legend"));
  }
  if (DETAIL.data && document.getElementById("m-svg")) renderChart();
}

/* Paint every control that DISPLAYS the current theme, from the one place that
   changes it. The theme now has two surfaces — the topbar switch and the
   Settings > General segmented control — and neither may read the other's DOM
   or hold its own copy of the state: setTheme() is the single mutator and this
   is the single painter. That is what keeps the long-press-for-Bloomberg
   gesture and the settings picker in sync in both directions. Every lookup is
   null-guarded so this no-ops when the overlay is closed. */
function syncThemeControls(name) {
  name = name || getTheme();
  const track = document.getElementById("ts-track");
  if (track) track.classList.toggle("on", name !== "light");
  const btn = document.getElementById("theme-switch");
  if (btn) btn.classList.toggle("bbg", name === "bloomberg");
  document.querySelectorAll(".settings-seg-opt[data-theme-opt]").forEach(o => {
    o.classList.toggle("active", o.dataset.themeOpt === name);
  });
}

/* Same contract as syncThemeControls, for the "Fit to screen" preference:
   toggleFitColumns() is the only mutator, this paints the topbar pill and the
   Settings > General checkbox. */
function syncFitControls() {
  const on = !!STATE.fitColumns;
  const btn = document.getElementById("cv-fit-toggle");
  if (btn) {
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const box = document.getElementById("settings-fit");
  if (box) box.checked = on;
}
function readTheme() {
  const saved = localStorage.getItem("theme");
  if (THEME_NAMES.includes(saved)) return saved;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readFitColumnsPreference() {
  // Default ON: the table must fit the viewport out of the box on any monitor.
  // Only an explicit user opt-out ("0") turns it off (restoring horizontal
  // scroll); an unset preference means the user has never toggled it → fit.
  try {
    const v = localStorage.getItem("fit_columns");
    return v === null ? true : v === "1";
  }
  catch (e) { return true; }
}

function persistFitColumnsPreference(on) {
  try { localStorage.setItem("fit_columns", on ? "1" : "0"); }
  catch (e) {}
}

/* Color-coding ("heat") mode is now a property of the active view (see
   getViewHeat) — EV/EBITDA can be quantile in Fundamentals but min-max in
   Default. */
function getHeatMode(key) {
  const col = COLS_BY_KEY[key];
  if (!col || !col.heat) return null;
  const viewHeat = getViewHeat(STATE.activeViewName);
  let mode = viewHeat[key];
  if (col.heat.kind === "yo_dyn") {
    return (mode === "off" || mode === "2c" || mode === "quantile" || mode === "minmax") ? mode : "minmax";
  }
  if (col.heat.kind === "div") return mode === "off" ? "off" : "on";
  return null; // no controllable heat mode
}
function setHeatMode(key, mode) {
  const name = STATE.activeViewName;
  if (isBuiltinView(name)) {
    const ov = STATE.builtinOverrides[name] || {};
    ov.heat = Object.assign({}, ov.heat || {});
    ov.heat[key] = mode;
    STATE.builtinOverrides[name] = ov;
    render();
    persistBuiltinHeat(name, key, mode);
  } else if (STATE.customViews[name]) {
    const cv = STATE.customViews[name];
    cv.heat = Object.assign({}, cv.heat || {});
    cv.heat[key] = mode;
    render();
    debouncedSaveCustom(name, cv.columns, cv.heat);
  } else {
    render();
  }
}

/* Heat-map endpoint colors per theme. `text` mirrors the --text CSS variable and
   exists so textOnHeat can MEASURE contrast rather than guess at a threshold —
   keep it in sync with style.css if a theme's --text ever changes. */
const THEME_COLORS = {
  light: {
    bg:   [255, 255, 255],
    text: [11, 34, 57],      /* --text #0b2239 */
    pos:  [31, 136, 61],     /* --pos  #1f883d  data colours stay classic, not brand */
    neg:  [207, 34, 46],     /* --neg  #cf222e */
    warn: [249, 115, 22],    /* #f97316  vivid orange (Tailwind orange-500) */
    blue: [37, 99, 235],     /* #2563eb  heat blue (P/E, weight), not the accent */
  },
  dark: {
    bg:   [10, 14, 20],      /* --bg #0a0e14 "Ink" */
    text: [230, 237, 243],   /* --text #e6edf3 */
    pos:  [63, 185, 80],     /* --pos #3fb950 */
    neg:  [248, 81, 73],     /* --neg #f85149 */
    warn: [251, 146, 60],    /* #fb923c  orange-400, lighter on dark bg */
    blue: [96, 165, 250],    /* #60a5fa  heat blue, lighter on dark */
  },
  bloomberg: {
    bg:   [0, 0, 0],         /* #000000  pure-black terminal canvas */
    text: [255, 255, 255],   /* --text #ffffff  (data values are WHITE — §8) */
    pos:  [51, 209, 122],    /* #33d17a  up/green */
    neg:  [255, 67, 61],     /* #ff433d  official Bloomberg down/red */
    warn: [245, 179, 1],     /* #f5b301  gold */
    blue: [77, 199, 249],    /* #4dc7f9  Bloomberg cyan */
  },
};

/* ===========================================================================
 * Utility helpers
 * --------------------------------------------------------------------------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
function escapeHtml(s) {
  return String(s).replace(/[&<>'"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;","\"":"&quot;"}[c]));
}
function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
/* sortedArr must be ascending. Linear-interpolation percentile (numpy default). */
function percentileOf(sortedArr, p) {
  if (!sortedArr.length) return null;
  if (sortedArr.length === 1) return sortedArr[0];
  const idx = p * (sortedArr.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  if (lo === hi) return sortedArr[lo];
  return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
}
/* Mid-rank percentile of `value` within sortedArr (ascending), ties averaged. */
function percentileRankOf(sortedArr, value) {
  if (sortedArr.length < 2) return null;
  let below = 0, equal = 0;
  for (const v of sortedArr) { if (v < value) below++; else if (v === value) equal++; }
  return (below + (equal - 1) / 2) / (sortedArr.length - 1);
}

/* ---------------------------------------------------------------------------
 * Unified tooltip positioner — single helper used by every hover-tip in the
 * app. Replaces the per-system CSS pseudo-element pattern that could not be
 * repositioned by JS and routinely clipped off the viewport.
 *
 * placeTip(tipEl, anchorRect, opts)
 *   - anchorRect:  {left, top, right, bottom, width, height} in CSS pixels
 *                  (a DOMRect, or anything quacking like one)
 *   - opts.preferred: "below" (default) | "above"
 *   - opts.offset:    distance from anchor edge to tip edge (default 8)
 *   - opts.gap:       minimum margin to keep from viewport edge (default 8)
 *   - opts.allowFlip: switch to the other side if the preferred overflows (default true)
 * The tip is set to position:fixed with left/top in CSS pixels. The chosen
 * side is written to data-side on the tip so an arrow indicator (if any)
 * can react via CSS.
 * --------------------------------------------------------------------------- */
function placeTip(tipEl, anchorRect, opts = {}) {
  if (!tipEl) return "below";
  const preferred = opts.preferred || "below";
  const offset = opts.offset == null ? 8 : opts.offset;
  const gap = opts.gap == null ? 8 : opts.gap;
  const allowFlip = opts.allowFlip !== false;
  // Make the tip measurable without flashing it in the wrong place — render
  // hidden first, measure, then move + reveal.
  const prevVis = tipEl.style.visibility;
  tipEl.style.visibility = "hidden";
  tipEl.style.left = "0px";
  tipEl.style.top = "0px";
  // Force a clean measurement.
  const rect = tipEl.getBoundingClientRect();
  const tw = rect.width, th = rect.height;
  const vw = window.innerWidth, vh = window.innerHeight;
  // Anchor center for horizontal placement.
  const cx = anchorRect.left + (anchorRect.width || 0) / 2;
  let side = preferred;
  let top;
  if (side === "below") {
    top = anchorRect.bottom + offset;
    if (allowFlip && top + th > vh - gap) {
      const tryAbove = anchorRect.top - offset - th;
      if (tryAbove >= gap) { side = "above"; top = tryAbove; }
    }
  } else {
    top = anchorRect.top - offset - th;
    if (allowFlip && top < gap) {
      const tryBelow = anchorRect.bottom + offset;
      if (tryBelow + th <= vh - gap) { side = "below"; top = tryBelow; }
    }
  }
  // Final vertical clamp (when neither side fits cleanly, prefer the
  // preferred side and clamp into the viewport).
  top = Math.max(gap, Math.min(vh - gap - th, top));
  // Horizontal: center on the anchor, then clamp to viewport.
  let left = cx - tw / 2;
  left = Math.max(gap, Math.min(vw - gap - tw, left));
  tipEl.style.left = left + "px";
  tipEl.style.top = top + "px";
  tipEl.setAttribute("data-side", side);
  // Arrow position (if the tip uses one) — point at the anchor center.
  const arrow = tipEl.querySelector(".app-tip-arrow");
  if (arrow) {
    const ax = Math.max(8, Math.min(tw - 8, cx - left));
    arrow.style.left = (ax - 5) + "px";
  }
  tipEl.style.visibility = prevVis || "";
  return side;
}

/* ---------------------------------------------------------------------------
 * Shared [data-tip] tooltip: one <div> at body level, populated and
 * positioned on hover by the delegated handler below. Works for every
 * [data-tip] in the DOM (topbar, column-view bar, MPT controls, overlay
 * pills, table headers, …).
 * --------------------------------------------------------------------------- */
const _APP_TIP = (() => {
  let el = null, currentTarget = null;
  function ensure() {
    if (el && document.body.contains(el)) return el;
    el = document.createElement("div");
    el.className = "app-tip";
    el.setAttribute("role", "tooltip");
    const arrow = document.createElement("div");
    arrow.className = "app-tip-arrow";
    el.appendChild(arrow);
    const head = document.createElement("div");
    head.className = "app-tip-h";
    el.appendChild(head);
    const body = document.createElement("div");
    body.className = "app-tip-body";
    el.appendChild(body);
    document.body.appendChild(el);
    return el;
  }
  function show(target) {
    const text = target.getAttribute && target.getAttribute("data-tip");
    if (!text) return;
    const tip = ensure();
    currentTarget = target;
    tip.querySelector(".app-tip-body").textContent = text;
    // An optional formula leads the tip (data-tip-tex, TeX source), typeset
    // by KaTeX; without KaTeX (offline) the source shows as plain text.
    const tex = target.getAttribute("data-tip-tex"), head = tip.querySelector(".app-tip-h");
    head.hidden = !tex;
    if (tex) {
      if (window.katex) head.innerHTML = katex.renderToString(tex, { throwOnError: false, strict: false });
      else head.textContent = tex;
    }
    const r = target.getBoundingClientRect();
    // Default to below (matches the legacy CSS placement).
    placeTip(tip, r, {preferred: "below", offset: 8, gap: 8});
    tip.classList.add("show");
  }
  function hide(target) {
    // Only hide if we're hiding from the same element we showed for, so
    // back-to-back hovers don't fight each other.
    if (target && currentTarget && target !== currentTarget) return;
    if (el) el.classList.remove("show");
    currentTarget = null;
  }
  return {show, hide, ensure};
})();

document.addEventListener("mouseover", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-tip]");
  if (!t) return;
  // Skip if the element opted out (e.g. an editor input).
  if (t.getAttribute("data-tip-off") === "1") return;
  _APP_TIP.show(t);
}, true);
document.addEventListener("mouseout", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-tip]");
  if (!t) return;
  // Don't hide if cursor moved into a descendant.
  const next = ev.relatedTarget;
  if (next && t.contains(next)) return;
  _APP_TIP.hide(t);
}, true);
// Keyboard focus shows the same tip (Tab onto a pill, an info cell).
document.addEventListener("focusin", (ev) => {
  const t = ev.target.closest?.("[data-tip]");
  if (t && t.getAttribute("data-tip-off") !== "1" && t.matches(":focus-visible")) _APP_TIP.show(t);
});
document.addEventListener("focusout", (ev) => { const t = ev.target.closest?.("[data-tip]"); if (t) _APP_TIP.hide(t); });
document.addEventListener("scroll", () => _APP_TIP.hide(), true);
window.addEventListener("resize", () => _APP_TIP.hide());
// Dismiss tooltip on any user click — pseudo-element ::after tooltips used
// to disappear naturally because the clicked element lost :hover; with a
// detached shared tip we need to hide it explicitly when the user takes any
// real action (e.g. opening a modal that covers the trigger).
document.addEventListener("mousedown", () => _APP_TIP.hide(), true);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") _APP_TIP.hide();
}, true);

/* ---------------------------------------------------------------------------
 * Floating formula tips: [data-rich-tip="<key>"] shows RICH_TIPS[key]() — the
 * same .pf-metric-tip card (KaTeX formula + meaning + range) the analytics
 * panels use — in one body-level box positioned by placeTip().
 *
 * Why not the in-place .pf-metric-tip: that card is absolutely positioned
 * inside its host, so a scrolling ancestor clips it. The Optimize side panel
 * (overflow-y: auto) and the control row cut it off. Providers run at hover
 * time, so a tip can read live state (α, bootstrap count) without re-rendering
 * the host. KaTeX output is cached per HTML string.
 *
 * A key in STICKY_TIPS opens a card you can move into (owner, 2026-10-28: the
 * model price card is long to read): it stays while the mouse is over the
 * host or the card, its text can be selected, and it closes once the mouse
 * leaves both. A short grace covers the gap between host and card.
 *
 * TIP_MOTION[key] = {open(tip, host), close(tip)} animates a card in and out
 * (the model price's, 2026-10-29). close returns its Animation, and the card
 * is hidden when that finishes; a show() meanwhile cancels it.
 * --------------------------------------------------------------------------- */
const RICH_TIPS = Object.create(null);
RICH_TIPS["total"] = (host) => {
  const row = TBL.rows[+host.dataset.row];
  const c = COLS_BY_KEY[host.dataset.col], e = row?.totals?.[host.dataset.col];
  if (!c || !e || !TOTAL_TIP[e.rule] || (!TBL.a && e.rule !== "sum" && e.rule !== "next")) return "";
  if (row.book) return wiBookTotalTip(e, c);
  const held = DATA.filter(r => TBL.w[r.symbol] > 0).length;
  let body = `<div class="mt-name">${escapeHtml(TOTAL_NAMES[c.key] || c.label)} · total</div><div class="mt-desc">${TOTAL_TIP[e.rule](e, c)}</div>${totalLadder(e, c)}`;
  const list = e.top || (e.list || []).map(([s, d]) => [s, fmtDateMD(`${d}T12:00`)]);
  if (list.length) body += `<div class="tbl-tip-sec tbl-tip-grid">${list.map(([k, v]) => `<span>${escapeHtml(k)}</span><b>${typeof v === "number" ? `${Math.round(v * 100)}%` : v}</b>`).join("")}</div>`;
  if (e.cov != null) {
    const pct = covPct(e);
    body += `<div class="tbl-tip-sec">${covAll(e) ? "Covers all of the weight."
      : e.v == null ? `Only ${pct}% of the weight has this figure, too little for a total, so it stays empty.`
      : `Covers ${pct}% of the weight: ${e.n} of ${held} holdings. The average is taken over those.`}</div>`;
    if (e.out?.length && !covAll(e)) {
      const names = e.out.slice(0, 6).map(([s, w, why]) => `${escapeHtml(s)} ${(w * 100).toFixed(1)}%${why === "loss" ? " (a loss)" : ""}`).join(", ");
      body += `<div class="tbl-tip-out">Left out: ${names}${e.out.length > 6 ? ` and ${e.out.length - 6} more` : ""}.</div>`;
    }
  }
  return `<div class="pf-metric-tip tbl-tip" role="tooltip">${body}</div>`;
};
/* The what-if's second total row: My Investments as held today, by the same
   rules. Its Contrib is a backtest of today's weights; the actual record is the
   green line. */
function wiBookTotalTip(e, c) {
  const cmp = wiCmpFor(), bt = cmp?.book_total || {};
  const actual = cmp?.shared?.book?.total_return ?? cmp?.columns?.book?.total_return;
  let body = `<div class="mt-name">${escapeHtml(TOTAL_NAMES[c.key] || c.label)} · My Investments</div>`
    + `<div class="mt-desc">${e.rule === "contrib"
      ? `Today's My Investments weights held through the whole period, rebalanced like the what-if: a backtest, not your real result.`
      : e.rule === "sum" ? "My Investments' weights added up, cash left out." : TOTAL_TIP[e.rule](e, c)}</div>`
    + `<div class="tbl-tip-sec">My Investments as it is today, weighted by value as on the red tab: its names not in this what-if count, the what-if's own new names don't.</div>`;
  if (e.rule === "contrib" && actual != null) body += `<div class="tbl-tip-sec">What it really did is the green line on the chart: <b>${fmtPctSigned(actual)}</b>${cmp?.shared ? ` since ${escapeHtml(fmtDateMDY(cmp.shared.since))}` : ""}.</div>`;
  if (e.cov != null && !covAll(e)) body += `<div class="tbl-tip-sec">Covers ${covPct(e)}% of the weight.</div>`;
  if ((bt.missing || []).length) body += `<div class="tbl-tip-out">Left out, no row anywhere: ${bt.missing.slice(0, 6).map(escapeHtml).join(", ")}${bt.missing.length > 6 ? ` and ${bt.missing.length - 6} more` : ""}.</div>`;
  return `<div class="pf-metric-tip tbl-tip" role="tooltip">${body}</div>`;
}
const STICKY_TIPS = new Set(["model-price"]);
// Opened by a click and kept until its ✕, Escape or a click elsewhere (the
// owner, 2026-10-30: the model price is a button). Until the first click a
// hover says "Click" (.click-hint, remembered in localStorage.mp_clicked).
const CLICK_TIPS = new Set(["model-price"]);
const clickHinted = () => { try { return !localStorage.getItem("mp_clicked"); } catch (_) { return false; } };
const TIP_MOTION = Object.create(null);
const _RICH_TIP = (() => {
  let el = null, current = null, sticky = false, pinned = false, graceT = 0, closing = null;
  const katexCache = new Map();
  function ensure() {
    if (el && document.body.contains(el)) return el;
    el = document.createElement("div");
    el.className = "rich-tip-float";
    el.id = "rich-tip-float";
    el.setAttribute("role", "tooltip");
    el.addEventListener("mouseenter", () => clearTimeout(graceT));
    el.addEventListener("mouseleave", (ev) => {
      if (!sticky || pinned) return;
      if (current && ev.relatedTarget && current.contains(ev.relatedTarget)) return;
      // A text selection dragged past the edge: close once the button is up.
      if (ev.buttons & 1) {
        document.addEventListener("mouseup", (u) => { if (!el.contains(u.target)) hide(); }, { once: true, capture: true });
        return;
      }
      hide();
    });
    document.body.appendChild(el);
    return el;
  }
  function render(html) {
    if (katexCache.has(html)) return katexCache.get(html);
    if (katexCache.size > 40) katexCache.clear();   // keys can be large (the model card's SVGs)
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    if (!window.renderMathInElement) return html;  // KaTeX not loaded yet: don't cache raw $$
    try {
      renderMathInElement(tmp, { delimiters: [{ left: "$$", right: "$$", display: true }], throwOnError: false });
    } catch (_) {}
    katexCache.set(html, tmp.innerHTML);
    return tmp.innerHTML;
  }
  function show(host) {
    const fn = RICH_TIPS[host.getAttribute("data-rich-tip")];
    const html = fn ? fn(host) : "";
    if (!html) return;
    const tip = ensure();
    clearTimeout(graceT);
    if (current === host && sticky && tip.classList.contains("show")) return;  // keep a selection
    if (closing) { const a = closing; closing = null; a.cancel(); }
    if (current && current !== host) current.removeAttribute("aria-describedby");
    current = host;
    sticky = STICKY_TIPS.has(host.getAttribute("data-rich-tip"));
    pinned = CLICK_TIPS.has(host.getAttribute("data-rich-tip"));
    tip.classList.toggle("sticky", sticky);
    host.setAttribute("aria-describedby", tip.id);
    tip.innerHTML = render(html);
    tip.classList.add("show");
    const place = () => placeTip(tip, host.getBoundingClientRect(), {preferred: "below", offset: 6, gap: fitTip(tip)});
    place();
    TIP_MOTION[host.getAttribute("data-rich-tip")]?.open?.(tip, host);
    // KaTeX's fonts load on the first formula shown; until then the glyphs
    // are blank and narrower, so measure again once they are in.
    if (document.fonts && document.fonts.status !== "loaded") {
      document.fonts.ready.then(() => { if (current === host) place(); });
    }
  }
  function hide(host) {
    if (host && current && host !== current) return;
    clearTimeout(graceT);
    const motion = el?.classList.contains("show") && current ? TIP_MOTION[current.getAttribute("data-rich-tip")] : null;
    if (current) current.removeAttribute("aria-describedby");
    current = null;
    sticky = pinned = false;
    if (!el) return;
    el.classList.remove("sticky");
    const a = closing ? null : motion?.close?.(el);
    if (!a) { if (!closing) el.classList.remove("show"); return; }
    closing = a;
    const done = () => { if (closing === a) { closing = null; el.classList.remove("show"); } };
    a.finished.then(done, () => {});
    // A page that isn't drawing (a minimised window) never finishes an animation.
    setTimeout(done, 400);
  }
  // The host was left: a sticky card waits a moment for the mouse to reach it.
  function leave(host, to) {
    if (pinned && host === current) return;
    if (!sticky || host !== current) return hide(host);
    if (to && el && el.contains(to)) return;
    clearTimeout(graceT);
    graceT = setTimeout(() => hide(host), 120);
  }
  // Typeset a card ahead of its first hover, when the browser is idle, so a
  // heavy one (the model price's) opens as fast as any other tip.
  function warm(key) {
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 50));
    idle(() => { try { const html = RICH_TIPS[key]?.(); if (html) render(html); } catch (_) {} });
  }
  // A sticky card's host counts too: the model price is a button, and
  // clicking it must not close the card it opened.
  const inside = (node) => !!(sticky && el && node && (el.contains(node) || current?.contains(node)));
  // The mouse is on a sticky card or its host (a click in the card blurs the host).
  const held = () => !!(pinned || (sticky && el && (el.matches(":hover") || current?.matches(":hover"))));
  const isOpen = (host) => current === host && !!el?.classList.contains("show");
  // The window changed size (or its zoom): a clicked-open card is fitted and
  // placed again, anything else just closes.
  function relayout() {
    if (!pinned || !current || !el?.classList.contains("show")) return hide();
    placeTip(el, current.getBoundingClientRect(), {preferred: "below", offset: 6, gap: fitTip(el)});
  }
  return {show, hide, leave, inside, held, warm, isOpen, relayout, pinned: () => pinned};
})();
/* The model price card always fits the window, whatever its size or zoom
 * (the owner, 2026-11-01: no scrolling). It is laid out at its full 860px
 * and, when that is too big, scaled down as a whole with CSS zoom, so its
 * two-column layout never reflows. The margin it keeps from the window's
 * edges grows with the window: 3% of its short side, 12-32px. Below half
 * size the text would be unreadable, so there it stops shrinking and
 * scrolls instead. Returns the margin, for placeTip's gap. */
function fitTip(tip) {
  const card = tip.querySelector(".mp-card");
  if (!card) return 8;
  const vw = window.innerWidth, vh = window.innerHeight;
  const m = Math.round(Math.max(12, Math.min(32, Math.min(vw, vh) * 0.03)));
  card.style.zoom = ""; card.style.maxHeight = "";
  tip.style.left = "0px"; tip.style.top = "0px";
  const r = tip.getBoundingClientRect();   // the card at full size
  let z = Math.min(1, (vw - 2 * m) / r.width, (vh - 2 * m) / r.height);
  if (z < 0.5) { z = 0.5; card.style.maxHeight = `${(vh - 2 * m) / z}px`; }
  if (z < 1) card.style.zoom = z.toFixed(4);
  return m;
}
const clickTip = (t) => CLICK_TIPS.has(t.getAttribute("data-rich-tip"));
document.addEventListener("mouseover", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-rich-tip]");
  if (t && !clickTip(t)) _RICH_TIP.show(t);
}, true);
document.addEventListener("click", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-rich-tip]");
  if (!t || !clickTip(t)) return;
  if (_RICH_TIP.isOpen(t)) return _RICH_TIP.hide(t);
  _RICH_TIP.show(t);
  try { localStorage.setItem("mp_clicked", "1"); } catch (_) {}
  document.querySelectorAll(".click-hint").forEach(n => n.classList.remove("click-hint"));
}, true);
document.addEventListener("mouseout", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-rich-tip]");
  if (!t) return;
  if (ev.relatedTarget && t.contains(ev.relatedTarget)) return;
  _RICH_TIP.leave(t, ev.relatedTarget);
}, true);
document.addEventListener("focusin", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-rich-tip]");
  if (t && !clickTip(t)) _RICH_TIP.show(t);
}, true);
document.addEventListener("focusout", (ev) => {
  const t = ev.target.closest && ev.target.closest("[data-rich-tip]");
  if (t && !_RICH_TIP.held()) _RICH_TIP.hide(t);
}, true);
document.addEventListener("scroll", (ev) => { if (!_RICH_TIP.inside(ev.target)) _RICH_TIP.hide(); }, true);
window.addEventListener("resize", () => _RICH_TIP.relayout());
document.addEventListener("mousedown", (ev) => { if (!_RICH_TIP.inside(ev.target)) _RICH_TIP.hide(); }, true);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    // A card opened by a click is the top thing: Esc closes it and stops there
    // (the global pass would take the stock window under it too).
    const top = _RICH_TIP.pinned();
    _RICH_TIP.hide();
    if (top) { ev.stopImmediatePropagation(); return; }
  }
  const t = (ev.key === "Enter" || ev.key === " ") && ev.target.closest?.("[data-rich-tip]");
  if (t && clickTip(t)) { ev.preventDefault(); t.click(); }
}, true);

/* ---------------------------------------------------------------------------
 * .pf-metric-tip is a richer hover popover (LaTeX + description). Keep its
 * existing CSS-driven show/hide but route position through placeTip so it
 * stops clipping near viewport edges.
 * --------------------------------------------------------------------------- */
document.addEventListener("mouseenter", (ev) => {
  const t = ev.target && ev.target.nodeType === 1 && ev.target.closest
    ? ev.target.closest("[data-info]") : null;
  if (!t) return;
  const tip = t.querySelector(":scope > .pf-metric-tip, :scope .pf-metric-tip");
  if (!tip) return;
  // Render into fixed positioning so it can escape clipping ancestors and
  // get clamped by placeTip. Remember the original inline styles so we can
  // restore them on leave (avoids permanent style mutations).
  if (!tip.dataset._origPos) {
    tip.dataset._origPos = tip.style.position || "";
    tip.dataset._origLeft = tip.style.left || "";
    tip.dataset._origTop = tip.style.top || "";
    tip.dataset._origRight = tip.style.right || "";
  }
  tip.style.position = "fixed";
  tip.style.right = "auto";
  // Force display so it can be measured; CSS :hover rule will also keep it shown.
  const prevDisplay = tip.style.display;
  tip.style.display = "block";
  const r = t.getBoundingClientRect();
  placeTip(tip, r, {preferred: "below", offset: 8, gap: 10});
  // Restore inline display so the CSS :hover rule keeps owning visibility.
  tip.style.display = prevDisplay || "";
}, true);
document.addEventListener("mouseleave", (ev) => {
  const t = ev.target && ev.target.nodeType === 1 && ev.target.closest
    ? ev.target.closest("[data-info]") : null;
  if (!t) return;
  const tip = t.querySelector(":scope > .pf-metric-tip, :scope .pf-metric-tip");
  if (!tip) return;
  // Restore original inline styles so the CSS-positioned rule reapplies on
  // the next hover if placeTip isn't reached (e.g. tip rendered after the
  // hover already started).
  if (tip.dataset._origPos != null) {
    tip.style.position = tip.dataset._origPos;
    tip.style.left = tip.dataset._origLeft;
    tip.style.top = tip.dataset._origTop;
    tip.style.right = tip.dataset._origRight;
    delete tip.dataset._origPos; delete tip.dataset._origLeft;
    delete tip.dataset._origTop; delete tip.dataset._origRight;
  }
}, true);

// The wrap's clientWidth INCLUDES its horizontal padding, but the table is
// laid out inside that padding — so the true space available to the table is
// clientWidth minus padding-left/right. Ignoring it (the old bug) left the
// table overflowing by ~padding-left px, clipping the rightmost column.
function tableContentWidth(wrap) {
  const cs = getComputedStyle(wrap);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  return wrap.clientWidth - padX;
}

function fitScaleForColumns(columns = getActiveColumns()) {
  if (!STATE.fitColumns) return 1;
  const wrap = document.querySelector(".table-wrap");
  if (!wrap || !columns.length) return 1;
  const available = Math.max(320, tableContentWidth(wrap) - 4);
  /* Floor at 36px, not 56px: 56 absorbed the narrow SMA-flag columns entirely
     (46/46/50 all floored to 56), so shrinking their labels/widths had no
     effect on the computed scale. 36 matches news_sentiment (the narrowest
     non-SMA/non-logo column), so it only relaxes the floor for the columns
     intentionally narrowed here, not for anything else. */
  const required = columns.reduce((sum, c) => sum + Math.max(36, c.w || 80), 0);
  if (!required) return 1;
  return clamp(available / required, 0.4, 1);
}

// Pass 2 — after the scaled DOM has painted, measure the table's real width
// and, if it still overflows the wrap, zoom it to fit. Zoom, never a transform:
// a transformed table can't hold a sticky row or header, and it kept reserving
// the unscaled height. Sticky needs a wrap that is not a scroll container, so
// with Fit off and a table wider than the window the row is a plain foot.
function applyTableZoom() {
  const wrap = document.querySelector(".table-wrap");
  const table = document.getElementById("tbl");
  if (!wrap || !table) return;
  const have = tableContentWidth(wrap);
  if (have <= 0) return;   // hidden: keep what it had
  table.style.zoom = "";
  table.style.removeProperty("--tbl-zoom");
  const need = table.getBoundingClientRect().width;
  const over = need > have + 0.5;
  if (STATE.fitColumns && over) {
    const zoom = (have / need).toFixed(4);
    table.style.zoom = zoom;
    table.style.setProperty("--tbl-zoom", zoom);
  }
  wrap.classList.toggle("tbl-sticky", !!STATE.fitColumns || !over);
  document.documentElement.style.setProperty("--topbar-h", `${document.querySelector(".topbar")?.offsetHeight || 50}px`);
}

// Renders during a streaming build call render() (and therefore this
// function) once per incoming row, each scheduling its own async
// double-rAF re-measurement below. Without a generation guard, an older
// render's rAF pair can resolve after a newer one and clobber the wrap's
// zoom with a stale measurement. Bumping _fitGen per call and
// having each scheduled pass bail out once superseded makes only the latest
// render's measurement ever take effect.
let _fitGen = 0;
/* A render while the table is hidden (My Investments is showing; a resize
   or a refresh re-renders it) measured a 0px-wide wrap, so the scale fell
   to its 0.4 floor and the table came back tiny (owner, 2026-10-11). Keep
   the last good scale then; showPage() renders again once it shows, and a
   window that was hidden fires resize, which renders too. */
let _fitDeferred = false, _fitLastScale = 1;
function applyTableFitMode(columns = getActiveColumns()) {
  const wrap = document.querySelector(".table-wrap");
  if (!wrap) return 1;
  // clientWidth alone is not enough: a hidden window still counts the padding.
  if (STATE.fitColumns && tableContentWidth(wrap) <= 0) { _fitDeferred = true; return _fitLastScale; }
  const scale = _fitLastScale = fitScaleForColumns(columns);
  wrap.classList.toggle("fit-columns", !!STATE.fitColumns);
  wrap.style.setProperty("--table-scale", scale.toFixed(3));
  // Schedule the post-layout measurement after the browser has applied
  // the new --table-scale variable. rAF is enough; double-rAF guards
  // against fonts/images settling on a second tick.
  const myGen = ++_fitGen;
  requestAnimationFrame(() => {
    if (myGen !== _fitGen) return;
    applyTableZoom();
    requestAnimationFrame(() => {
      if (myGen !== _fitGen) return;
      applyTableZoom();
    });
  });
  return scale;
}

function toggleFitColumns() {
  STATE.fitColumns = !STATE.fitColumns;
  persistFitColumnsPreference(STATE.fitColumns);
  syncFitControls();
  render();
}
function rgb(r, g, b) { return `rgb(${r|0},${g|0},${b|0})`; }
function rgbMix(c1, c2, t) {
  return rgb(lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t));
}

/* ───────────────────────────── Loading chip ─────────────────────────────
 * lcHtml(text, opts)  → returns chip markup (use inside renderers)
 * lcShow(target, text, opts) → mounts/updates a chip inside `target`
 * lcHide(target) → removes the chip
 * opts: { bar: bool, meta: string }
 * --------------------------------------------------------------------- */
function lcHtml(text, opts) {
  opts = opts || {};
  const bar = opts.bar ? `<span class="lc-bar"></span>` : "";
  const meta = (opts.meta || opts.meta === 0) ? `<span class="lc-meta">${escapeHtml(opts.meta)}</span>` : "";
  const txt = text ? `<span class="lc-text">${escapeHtml(text)}</span>` : "";
  return `<span class="lc">${bar}${txt}${meta}</span>`;
}
function _lcTarget(t) { return typeof t === "string" ? document.querySelector(t) : t; }
function lcShow(target, text, opts) {
  const el = _lcTarget(target); if (!el) return;
  let anchor = el.querySelector(":scope > .lc-anchor");
  if (!anchor) {
    anchor = document.createElement("span");
    anchor.className = "lc-anchor";
    el.appendChild(anchor);
  }
  anchor.innerHTML = lcHtml(text, opts);
}
function lcHide(target) {
  const el = _lcTarget(target); if (!el) return;
  const anchor = el.querySelector(":scope > .lc-anchor");
  if (anchor) anchor.remove();
}

/* ─────────────────────── Overlays + body scroll lock ─────────────────────
 * STANDING RULE: every full-screen overlay opens with showOverlay() and closes
 * with hideOverlay(). Never touch document.body.style.overflow directly and
 * never add/remove the "show" class by hand.
 *
 * Why a counter rather than a saved-previous-value per overlay: overlays nest
 * (About-MPT sits on top of the MPT overlay; the inline name prompt on top of
 * the weights popup) and the global Escape handler closes seven of them in one
 * unconditional pass. Each overlay stashing its own "previous overflow" meant
 * the inner one restored "hidden" — or, once its dataset key was deleted, ""
 * — clobbering the outer one's lock. One counter, incremented only on a real
 * open and decremented only on a real close, is the whole fix; that is also
 * why both helpers are no-ops when the overlay is already in the requested
 * state, which makes the seven-closer Escape pass safe by construction.
 *
 * Three overlays used to lock (MPT, settings, tape) and the rest — including
 * the detail modal — did not, so the page scroll-chained behind them once the
 * overlay's own scroller bottomed out. Scroll POSITION needs no saving:
 * overflow:hidden on <body> freezes the viewport where it is. The padding
 * compensation replaces the width the scrollbar was occupying, without which
 * the whole page visibly jumps ~15px wider the instant anything opens. */
const SCROLL_LOCK = { depth: 0, prevOverflow: "", prevPadRight: "" };

function lockBodyScroll() {
  if (SCROLL_LOCK.depth++ > 0) return;
  const b = document.body;
  SCROLL_LOCK.prevOverflow = b.style.overflow || "";
  SCROLL_LOCK.prevPadRight = b.style.paddingRight || "";
  const sbw = window.innerWidth - document.documentElement.clientWidth;
  if (sbw > 0) {
    const cur = parseFloat(getComputedStyle(b).paddingRight) || 0;
    b.style.paddingRight = (cur + sbw) + "px";
  }
  b.style.overflow = "hidden";
}

function unlockBodyScroll() {
  if (SCROLL_LOCK.depth === 0) return;      // unbalanced close — ignore, never go negative
  if (--SCROLL_LOCK.depth > 0) return;      // an outer overlay is still open
  const b = document.body;
  b.style.overflow = SCROLL_LOCK.prevOverflow;
  b.style.paddingRight = SCROLL_LOCK.prevPadRight;
  SCROLL_LOCK.prevOverflow = SCROLL_LOCK.prevPadRight = "";
}

/* Both return whether they actually changed anything, so callers can skip
 * side work (KaTeX render, poller start/stop) on a redundant call. */
function showOverlay(el) {
  const node = typeof el === "string" ? document.querySelector(el) : el;
  if (!node || node.classList.contains("show")) return false;
  node.hidden = false;
  node.classList.add("show");
  lockBodyScroll();
  return true;
}

function hideOverlay(el) {
  const node = typeof el === "string" ? document.querySelector(el) : el;
  if (!node || !node.classList.contains("show")) return false;
  node.classList.remove("show");
  unlockBodyScroll();
  return true;
}
