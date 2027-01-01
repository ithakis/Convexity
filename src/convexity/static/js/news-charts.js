"use strict";

/* ===== Shared inline-SVG chart helpers (Track record + Methodology) =====
 * Self-contained (no chart lib — house rule), theme-aware (colors via CSS vars
 * in style=), interactive via native <title> hover + CSS :hover highlight. */
const SVG_POS = "var(--pos)", SVG_NEG = "var(--neg)", SVG_ACC = "var(--accent)", SVG_MUT = "var(--muted)", SVG_BRD = "var(--border)";

/* Signed single-series bar chart. data: [{label, value, color?, tip?, lo?, hi?}]
 * — lo/hi draw a whisker (confidence interval) over the bar. */
function svgBars(data, opts) {
  opts = opts || {};
  const W = opts.w || 460, H = opts.h || 190, padL = 32, padR = 8, padT = 10, padB = 30;
  const iw = W - padL - padR, ih = H - padT - padB;
  const vals = data.flatMap(d => [d.value, d.lo, d.hi]).filter(v => v != null && isFinite(v));
  let vmax = Math.max(0, ...vals, opts.vmax != null ? opts.vmax : -Infinity);
  let vmin = Math.min(0, ...vals, opts.vmin != null ? opts.vmin : Infinity);
  if (!isFinite(vmax)) vmax = 1; if (!isFinite(vmin)) vmin = 0;
  if (vmax === vmin) vmax = vmin + 1;
  const span = vmax - vmin;
  const yOf = v => padT + ((vmax - v) / span) * ih;
  const base = opts.base != null ? opts.base : 0;
  const y0 = yOf(base), gap = iw / data.length, bw = Math.min(38, gap * 0.6);
  let bars = "", labels = "";
  data.forEach((d, i) => {
    const cx = padL + gap * i + gap / 2;
    const v = (d.value != null && isFinite(d.value)) ? d.value : base;
    const yv = yOf(v), top = Math.min(yv, y0), hgt = Math.max(0.6, Math.abs(yv - y0));
    const col = d.color || (v >= base ? SVG_POS : SVG_NEG);
    bars += `<rect class="svg-bar" x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${hgt.toFixed(1)}" rx="1.5" style="fill:${col}"><title>${escapeHtml(d.tip || (d.label + ": " + (opts.fmt ? opts.fmt(v) : v)))}</title></rect>`;
    if (d.lo != null && d.hi != null) {
      bars += `<line x1="${cx.toFixed(1)}" y1="${yOf(d.lo).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yOf(d.hi).toFixed(1)}" style="stroke:var(--text)" stroke-width="1.2"/>`
        + `<line x1="${(cx - 4).toFixed(1)}" y1="${yOf(d.lo).toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y2="${yOf(d.lo).toFixed(1)}" style="stroke:var(--text)" stroke-width="1.2"/>`
        + `<line x1="${(cx - 4).toFixed(1)}" y1="${yOf(d.hi).toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y2="${yOf(d.hi).toFixed(1)}" style="stroke:var(--text)" stroke-width="1.2"/>`;
    }
    labels += `<text x="${cx.toFixed(1)}" y="${(H - padB + 12).toFixed(1)}" text-anchor="middle" style="fill:var(--muted)" font-size="9">${escapeHtml(d.label)}</text>`;
  });
  const zero = `<line x1="${padL}" y1="${y0.toFixed(1)}" x2="${W - padR}" y2="${y0.toFixed(1)}" style="stroke:${SVG_BRD}" stroke-width="1"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="svg-chart" preserveAspectRatio="xMidYMid meet" role="img">${zero}${bars}${labels}</svg>`;
}

/* Multi-line chart. series: [{name,color,points:[{x,y,tip?}]}]. x numeric.
 * opts: {w,h,xLabels?,fmt?,y0?} — set y0:true to draw a zero baseline. */
function svgLine(series, opts) {
  opts = opts || {};
  const W = opts.w || 460, H = opts.h || 190, padL = 36, padR = 10, padT = 12, padB = 30;
  const iw = W - padL - padR, ih = H - padT - padB;
  let xs = [], ys = [];
  series.forEach(s => s.points.forEach(p => { if (isFinite(p.x)) xs.push(p.x); if (isFinite(p.y)) ys.push(p.y); }));
  if (!xs.length) return `<svg viewBox="0 0 ${W} ${H}" class="svg-chart"></svg>`;
  let xmin = Math.min(...xs), xmax = Math.max(...xs);
  if (xmin === xmax) { xmin -= 0.5; xmax += 0.5; }
  let ymax = Math.max(...ys), ymin = Math.min(...ys);
  if (opts.y0) { ymax = Math.max(ymax, 0); ymin = Math.min(ymin, 0); }
  if (ymax === ymin) { ymax += 0.01; ymin -= 0.01; }
  const pad = (ymax - ymin) * 0.1; ymax += pad; ymin -= pad;
  const xOf = x => padL + ((x - xmin) / (xmax - xmin)) * iw;
  const yOf = y => padT + ((ymax - y) / (ymax - ymin)) * ih;
  let out = "";
  if (opts.y0) out += `<line x1="${padL}" y1="${yOf(0).toFixed(1)}" x2="${W - padR}" y2="${yOf(0).toFixed(1)}" style="stroke:${SVG_BRD}" stroke-dasharray="3 3" stroke-width="1"/>`;
  const yt = opts.y0 ? [ymin, 0, ymax] : [ymin, (ymin + ymax) / 2, ymax];
  yt.forEach(v => { out += `<text x="2" y="${(yOf(v) + 3).toFixed(1)}" style="fill:var(--muted)" font-size="8">${(opts.fmt ? opts.fmt(v) : v.toFixed(2))}</text>`; });
  series.forEach(s => {
    const pts = s.points.filter(p => isFinite(p.x) && isFinite(p.y));
    if (!pts.length) return;
    const dpath = pts.map((p, i) => `${i ? "L" : "M"}${xOf(p.x).toFixed(1)} ${yOf(p.y).toFixed(1)}`).join(" ");
    out += `<path d="${dpath}" fill="none" style="stroke:${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
    pts.forEach(p => { out += `<circle class="svg-dot" cx="${xOf(p.x).toFixed(1)}" cy="${yOf(p.y).toFixed(1)}" r="2.6" style="fill:${s.color}"><title>${escapeHtml(p.tip || (s.name + ": " + p.y))}</title></circle>`; });
  });
  if (opts.xLabels) {
    opts.xLabels.forEach(l => { out += `<text x="${xOf(l.x).toFixed(1)}" y="${(H - padB + 12).toFixed(1)}" text-anchor="middle" style="fill:var(--muted)" font-size="8">${escapeHtml(l.label)}</text>`; });
  }
  const leg = series.map((s, j) =>
    `<g transform="translate(${padL + j * 120},${padT})"><rect width="9" height="9" rx="2" style="fill:${s.color}"/><text x="13" y="8" style="fill:var(--text)" font-size="9">${escapeHtml(s.name)}</text></g>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="svg-chart" preserveAspectRatio="xMidYMid meet" role="img">${out}${leg}</svg>`;
}

/* Portfolio signal: the two engines side by side, never blended.
 * News read  — a weighted portfolio strip: per lens, the weighted mean over the
 *              holdings that have news on that lens, and how many do.
 * Market read — the weighted mean z and the tier counts. */
function renderNsSignal(symbols) {
  const body = $("#ns-gauge-body");
  if (!body) return;
  const weights = weightsForMode(STATE.mode) || {};
  const w = sym => (weights[sym] != null ? weights[sym] : 1 / Math.max(1, symbols.length));
  const reads = symbols.map(sym => [sym, NS.sentiment[sym]]).filter(([, s]) => s);
  if (!reads.length) {
    body.innerHTML = `<div class="ns-panel-empty">No reads for these holdings yet. ${escapeHtml(nsKeyDiagnostic(NS.status))}</div>`;
    return;
  }
  const wmean = (pairs) => {
    const W = pairs.reduce((a, [wi]) => a + wi, 0);
    return W > 0 ? pairs.reduce((a, [wi, v]) => a + wi * v, 0) / W : null;
  };
  const lensRows = NS_LENSES.map(([k, label]) => {
    const pairs = reads.map(([sym, s]) => [w(sym), (((s.news || {}).lenses || {})[k] || {}).score])
      .filter(([, v]) => v != null && isFinite(v));
    const v = wmean(pairs);
    return `<div class="ns-sig-lens"><span class="ns-sig-ll">${label}</span>${nsScale(v)}
      <span class="ns-sig-v">${v != null ? fmtSig(v, 1) : "—"}</span>
      <span class="ns-sig-n">${pairs.length} of ${symbols.length}</span></div>`;
  }).join("");
  const newsPairs = reads.map(([sym, s]) => [w(sym), (s.news || {}).score])
    .filter(([, v]) => v != null && isFinite(v));
  const newsAll = wmean(newsPairs);
  const mkt = reads.map(([sym, s]) => [sym, s.market]).filter(([, m]) => m);
  const zAll = wmean(mkt.map(([sym, m]) => [w(sym), m.z]).filter(([, v]) => v != null && isFinite(v)));
  const count = (tiers) => mkt.filter(([, m]) => tiers.includes(m.tier)).length;
  const nBull = count(["bullish", "very_bullish"]), nBear = count(["bearish", "very_bearish"]);
  const nNone = count(["no_edge"]);
  const tot = Math.max(1, nBull + nBear + nNone);
  const seg = (n, tier, lbl) => n
    ? `<span class="ns-sig-seg" style="flex:${n};background:${NS_COLORS[tier]}" data-tip="${n} ${lbl}"></span>` : "";
  const days = (reads.find(([, s]) => s.news && s.news.lookback_days) || [, {news: {}}])[1].news.lookback_days || NS.lookbackDays;
  body.innerHTML = `
    <div class="ns-sig">
      <div class="ns-sig-half">
        <div class="ns-sig-head"><span class="ns-sig-title">News read</span>${nsPill(nsNewsTier(newsAll))}
          <span class="ns-sig-meta">${newsAll != null ? fmtSig(newsAll, 2) + " on −2…+2" : ""}</span></div>
        ${lensRows}
        <div class="ns-sig-foot">Weighted by the active portfolio weights · ${newsPairs.length} of ${symbols.length} holdings read · ${days}d window</div>
      </div>
      <div class="ns-sig-half">
        <div class="ns-sig-head"><span class="ns-sig-title">Market read</span>
          <span class="ns-sig-meta">${mkt.length} of ${symbols.length} holdings</span></div>
        <div class="ns-sig-z"><b>${zAll != null ? fmtSig(zAll, 2) + "σ" : "—"}</b><span>weighted mean z ${nsMarketAnchor(mkt.length ? mkt[0][1] : null)}</span></div>
        <div class="ns-sig-bar">${seg(nBear, "bearish", "bearish or very bearish")}${seg(nNone, "no_edge", "no edge")}${seg(nBull, "bullish", "bullish or very bullish")}</div>
        <div class="ns-sig-counts">
          <span><i style="background:${NS_COLORS.bearish}"></i>${nBear} bearish</span>
          <span><i style="background:${NS_COLORS.no_edge}"></i>${nNone} no edge</span>
          <span><i style="background:${NS_COLORS.bullish}"></i>${nBull} bullish</span>
        </div>
        <div class="ns-sig-foot">By design ~70% of reads land in "No edge" — the model only speaks in its tails (${Math.round(100 * (nBull + nBear) / tot)}% called here).</div>
      </div>
    </div>`;
}

/* The market-wide News read (same engine, market-risk scale). */
function renderMarketSentiment() {
  const body = $("#ns-market-body");
  const s = NS.market;
  const n = s && s.news;
  if (!n) {
    body.innerHTML = `<div class="ns-panel-empty">No market read yet. ${escapeHtml(nsKeyDiagnostic(NS.status))}</div>`;
    return;
  }
  let tape = "";
  if (Array.isArray(s.tape_items) && s.tape_items.length) {
    const items = s.tape_items.map(it =>
      `<span class="ns-mkt-item"><span class="ns-mkt-lbl">${escapeHtml(it.label)}</span> ` +
      `<span class="ns-mkt-val" style="color:${returnColor(it.pct, 2.5)}">${fmtPctSigned(it.pct)} 1d</span></span>`
    ).join('<span class="ns-mkt-sep">·</span>');
    tape = `<div class="ns-mkt-tape">${items}</div>`;
  }
  const agree = n.agreement != null ? ` · 2-pass agreement ${Math.round(n.agreement * 100)}%` : "";
  const stale = n.stale ? `<div class="ns-stale-note">Could not refresh (${escapeHtml(n.stale_reason || "unknown")}) — showing the previous read.</div>` : "";
  body.innerHTML = `
    <div class="ns-market-summary${nsNewsStale(n) ? " ns-faded" : ""}">${escapeHtml(n.brief || "")}</div>
    ${tape}${stale}
    <div class="ns-market-foot">${nsPill(n.tier)}
      <span class="ns-score">${n.score != null ? fmtSig(n.score, 2) + " on −2…+2" : "no market-relevant headlines"} · ${s.article_count || 0} headlines${agree} · ${nsAge(n.assessed_at) || ""}</span></div>
  `;
}

function nsBestArticle(sym) {
  /* Attribution pick for Movers: the read headline with the largest |score|
   * that is actually about the ticker, else the most recent one. */
  const arts = NS.articles.filter(a => a.symbol === sym);
  if (!arts.length) return null;
  const scored = arts.filter(a => nsArticleScore(a) != null);
  if (scored.length) {
    scored.sort((a, b) => Math.abs(nsArticleScore(b)) - Math.abs(nsArticleScore(a)));
    return scored[0];
  }
  return arts[0];
}

function renderNsMovers() {
  const body = $("#ns-movers-body");
  const movers = DATA.filter(r => r.symbol && r.pct_1d != null)
    .sort((a, b) => Math.abs(b.pct_1d) - Math.abs(a.pct_1d))
    .slice(0, 5);
  if (!movers.length) {
    body.innerHTML = '<div class="ns-panel-empty">Refresh the portfolio to see movers.</div>';
    return;
  }
  body.innerHTML = movers.map(r => {
    const art = nsBestArticle(r.symbol);
    const head = art
      ? `${nsArticleDot(art)}${nsLensTag(art)}<a href="${escapeHtml(art.url || "#")}" target="_blank" rel="noopener">${escapeHtml(art.headline || "")}</a>` +
        (art.source ? ` <span class="ns-src">${escapeHtml(art.source)}</span>` : "")
      : '<span class="ns-src">no recent coverage</span>';
    return `<div class="ns-mover-row">
      <span class="ns-tape-sym">${r.symbol}</span>
      <span class="ns-mover-pct" style="color:${returnColor(r.pct_1d, 6)}">${fmtPctSigned(r.pct_1d)}</span>
      <span class="ns-mover-head">${head}</span>
    </div>`;
  }).join("");
}

/* What to watch: divergences first (the two engines disagree, or the stock
 * sold off on good news), then very bullish / very bearish lens calls with
 * their fact, then upcoming earnings. */
function renderNsWatch(symbols) {
  const body = $("#ns-watch-body");
  const divs = [], calls = [], dates = [];
  for (const sym of symbols) {
    const s = NS.sentiment[sym];
    if (!s) continue;
    if (s.divergence) {
      divs.push(`<div class="ns-watch-row ns-watch-div"><span class="ns-div-icon" aria-hidden="true">⇄</span> <b>${sym}</b> — ${escapeHtml(NS_DIV_LABEL[s.divergence.kind] || "Divergence")}: ${escapeHtml(s.divergence.text)}</div>`);
    }
    for (const [k, label] of NS_LENSES) {
      const L = ((s.news || {}).lenses || {})[k];
      if (L && (L.tier === "very_bullish" || L.tier === "very_bearish")) {
        calls.push(`<div class="ns-watch-row">${nsTierDot(L.tier)} <b>${sym}</b> — ${label} ${NS_LABELS[L.tier].toLowerCase()}: ${escapeHtml(L.fact || "")}</div>`);
      }
    }
  }
  const dataBySymbol = new Map(DATA.map(d => [d.symbol, d]));
  for (const sym of symbols) {
    const ne = (dataBySymbol.get(sym) || {}).next_earnings;
    if (ne) dates.push(`<div class="ns-watch-row"><span class="ns-watch-cal" aria-hidden="true">◷</span> <b>${sym}</b> — earnings ${escapeHtml(fmtDateMDY(ne))}</div>`);
  }
  const items = [...divs, ...calls, ...dates];
  body.innerHTML = items.length ? items.slice(0, 12).join("")
    : '<div class="ns-panel-empty">Nothing flagged — no divergences, strong lens calls, or imminent earnings.</div>';
}

/* The tape renders into either the inline card or the 99%-viewport overlay.
 * One function, one filter chain, one set of wired controls — the two views
 * differ only in row cap and per-row detail, and both re-render each other so
 * a filter change made in one is reflected in the other when it reopens.
 * Each headline carries ONE dot — its News read score — and its lens tag. */
const NS_TAPE_CAP_INLINE = 120;
const NS_TAPE_CAP_FULL = 1000;
const NS_LENS_CHIPS = [...NS_LENSES.map(([k]) => k), "other", "none"];
/* The timeline and the tape show what the News read read and found to be
 * about a holding. Unread headlines (outside the 15 read per ticker) and the
 * ones it tagged "not about it" are half the feed on a mega-cap and would
 * drown the rest; the tape's "Not about it" chip still shows the latter. */
function nsReadAbout(a) { return !!a.lens && a.lens !== "none"; }

function renderNsTape(opts) {
  const full = !!(opts && opts.fullscreen);
  const filtBody = $(full ? "#ns-tape-fs-filters" : "#ns-tape-filters");
  const body = $(full ? "#ns-tape-fs-body" : "#ns-tape-body");
  if (!filtBody || !body) return;
  const countEl = full ? $("#ns-tape-fs-count") : null;
  const rerender = () => {
    renderNsTape({ fullscreen: full });
    if (full) { if ($("#ns-tape-body")) renderNsTape(); }
    else if ($("#ns-tape-fs-bg").classList.contains("show")) renderNsTape({ fullscreen: true });
  };
  if (!NS.articles.length) {
    filtBody.innerHTML = "";
    if (countEl) countEl.textContent = "";
    body.innerHTML = '<div class="ns-panel-empty">No cached headlines yet — refresh to fill the tape.</div>';
    return;
  }
  const syms = [...new Set(NS.articles.map(a => a.symbol))].sort();
  const symOpts = ['<option value="">All tickers</option>']
    .concat(syms.map(s => `<option value="${s}" ${NS.filterSym === s ? "selected" : ""}>${s}</option>`)).join("");
  const lensChips = NS_LENS_CHIPS.map(k =>
    `<button class="ns-lens-chip ${NS.filterLens === k ? "on" : ""}" data-lens="${k}">${NS_LENS_TAG[k]}</button>`).join("");
  const selId = full ? "ns-tape-fs-sym-filter" : "ns-tape-sym-filter";
  filtBody.innerHTML =
    `<select id="${selId}" class="ns-tape-select">${symOpts}</select>` +
    `<span class="ns-tape-sep"></span><span class="ns-tape-grp">${nsTierChips(NS.tapeTiers)}</span>` +
    `<span class="ns-tape-sep"></span><span class="ns-tape-grp">${lensChips}</span>`;
  const sel = $("#" + selId);
  if (sel) sel.onchange = () => { NS.filterSym = sel.value; rerender(); };
  nsWireTierChips(filtBody, NS.tapeTiers, rerender);
  filtBody.querySelectorAll(".ns-lens-chip").forEach(btn => {
    btn.onclick = () => {
      NS.filterLens = NS.filterLens === btn.dataset.lens ? "" : btn.dataset.lens;
      rerender();
    };
  });

  let arts = NS.articles;
  if (NS.filterSym) arts = arts.filter(a => a.symbol === NS.filterSym);
  arts = NS.filterLens ? arts.filter(a => a.lens === NS.filterLens) : arts.filter(nsReadAbout);
  if (NS.tapeTiers.size) arts = arts.filter(a => {
    const t = nsNewsTier(nsArticleScore(a));
    return t != null && NS.tapeTiers.has(t);
  });
  const total = arts.length;
  arts = arts.slice(0, full ? NS_TAPE_CAP_FULL : NS_TAPE_CAP_INLINE);
  if (countEl) {
    countEl.textContent = total > arts.length
      ? `${arts.length} of ${total} headlines` : `${total} headline${total === 1 ? "" : "s"}`;
  }
  if (!arts.length) {
    body.innerHTML = '<div class="ns-panel-empty">No read headlines match the filter.</div>';
    return;
  }
  body.innerHTML = arts.map(a => {
    const dt = a.datetime ? new Date(a.datetime * 1000) : null;
    const stamp = dt ? `${fmtDateMD(dt)} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}` : "—";
    const dup = a.n_duplicates ? `<span class="ns-dup" data-tip="${a.n_duplicates} syndicated copies collapsed">×${a.n_duplicates + 1}</span>` : "";
    const link = `<a href="${escapeHtml(a.url || "#")}" target="_blank" rel="noopener">${escapeHtml(a.headline || "")}</a>`;
    if (!full) {
      return `<div class="ns-tape-row">
        <span class="ns-tape-time">${stamp}</span>
        <span class="ns-tape-sym">${escapeHtml(a.symbol || "")}</span>
        ${nsArticleDot(a)}${nsLensTag(a)}
        <span class="ns-tape-head">${link}</span>
        ${dup}<span class="ns-src">${escapeHtml(a.source || "")}</span>
      </div>`;
    }
    // Full-screen row: the News score becomes a real column and the model's
    // one-line fact rides under the headline (the summary when unread).
    const sc = nsArticleScore(a);
    const sub = a.fact ? `<span class="ns-tape-sum">${escapeHtml(a.fact)}</span>`
      : (a.summary ? `<span class="ns-tape-sum">${escapeHtml(a.summary)}</span>` : "");
    return `<div class="ns-tape-row">
      <span class="ns-tape-time">${stamp}</span>
      <span class="ns-tape-sym">${escapeHtml(a.symbol || "")}</span>
      ${nsArticleDot(a)}
      <span class="ns-tape-score" data-tip="News read score for this headline, −2…+2">${sc != null ? fmtSig(sc, 1) : "—"}</span>
      ${nsLensTag(a)}
      <span class="ns-tape-main"><span class="ns-tape-head">${link}</span>${sub}</span>
      ${dup}<span class="ns-src">${escapeHtml(a.source || "")}</span>
    </div>`;
  }).join("");
}

/* Full-screen tape. Clicking the card body opens it — links, the ticker
 * select and the filter chips are excluded so the panel stays usable while
 * collapsed (same guard idiom as the constituent row handler). */
function openTapeFullscreen() {
  const bg = $("#ns-tape-fs-bg");
  if (!bg) return;
  showOverlay(bg);
  renderNsTape({ fullscreen: true });
}

function closeTapeFullscreen() { hideOverlay("#ns-tape-fs-bg"); }

function setupTapeFullscreen() {
  const card = $("#ns-tape-card");
  if (card) {
    card.addEventListener("click", (e) => {
      if (e.target.closest("a, select, button, input, label")) return;
      openTapeFullscreen();
    });
  }
  const closeBtn = $("#ns-tape-fs-close");
  if (closeBtn) closeBtn.onclick = closeTapeFullscreen;
  const bg = $("#ns-tape-fs-bg");
  if (bg) bg.addEventListener("click", (e) => { if (e.target === bg) closeTapeFullscreen(); });
}

/* --- News Timeline --------------------------------------------------------
 * x = time, one bar per cached headline. Bar height = the News score's
 * magnitude (|2| tall, |1| medium, 0 short), color = its direction; headlines
 * the News read judged not about the ticker are a thin grey tick. Pure
 * HTML/CSS bars so the shared [data-tip] tooltip works per bar. */
const NS_TL_PERIODS = [["1D", 1], ["3D", 3], ["1W", 7], ["2W", 14], ["1M", 30]];

function nsTlLevel(a) {
  const sc = nsArticleScore(a);
  if (sc == null) return { h: 18, color: NS_COLORS.neutral, lbl: "unscored" };
  const tier = nsNewsTier(sc);
  const h = Math.abs(sc) >= 1.25 ? 92 : Math.abs(sc) >= 0.4 ? 58 : 24;
  return { h, color: NS_COLORS[tier], lbl: NS_LABELS[tier].toLowerCase() };
}

function renderNsTimeline() {
  const ctl = $("#ns-tl-controls");
  const body = $("#ns-tl-body");
  if (!ctl || !body) return;
  if (!NS.articles.length) {
    ctl.innerHTML = "";
    body.innerHTML = '<div class="ns-panel-empty">No cached headlines yet — refresh to fill the timeline.</div>';
    return;
  }
  const syms = [...new Set(NS.articles.map(a => a.symbol))].sort();
  const symOpts = ['<option value="">All tickers</option>']
    .concat(syms.map(s => `<option value="${s}" ${NS.tlSym === s ? "selected" : ""}>${s}</option>`)).join("");
  const periodBtns = NS_TL_PERIODS.map(([p]) =>
    `<button class="ns-tl-p ${NS.tlPeriod === p ? "active" : ""}" data-p="${p}" type="button">${p}</button>`).join("");
  ctl.innerHTML =
    `<select id="ns-tl-sym" class="ns-tape-select">${symOpts}</select>` +
    `<span class="ns-tl-periods">${periodBtns}</span>` +
    `<span class="ns-tape-grp ns-tl-tiers">${nsTierChips(NS.tlTiers)}</span>` +
    `<span class="ns-tl-legend">` +
    `<span class="ns-tl-lg"><i style="background:${NS_COLORS.very_bullish};height:10px"></i>strong</span>` +
    `<span class="ns-tl-lg"><i style="background:${NS_COLORS.bullish};height:7px"></i>moderate</span>` +
    `<span class="ns-tl-lg"><i style="background:${NS_COLORS.neutral};height:4px"></i>mixed</span>` +
    `<span class="ns-tl-lg">green bullish · red bearish</span></span>`;
  $("#ns-tl-sym").onchange = (e) => { NS.tlSym = e.target.value; renderNsTimeline(); };
  ctl.querySelectorAll(".ns-tl-p").forEach(b => {
    b.onclick = () => { NS.tlPeriod = b.dataset.p; renderNsTimeline(); };
  });
  nsWireTierChips(ctl.querySelector(".ns-tl-tiers"), NS.tlTiers, renderNsTimeline);

  const days = (NS_TL_PERIODS.find(([p]) => p === NS.tlPeriod) || ["1W", 7])[1];
  const now = Date.now();
  const t0 = now - days * 86400e3;
  let arts = NS.articles.filter(a => a.datetime && a.datetime * 1000 >= t0 && nsReadAbout(a));
  if (NS.tlSym) arts = arts.filter(a => a.symbol === NS.tlSym);
  if (NS.tlTiers.size) arts = arts.filter(a => {
    const t = nsNewsTier(nsArticleScore(a));
    return t != null && NS.tlTiers.has(t);
  });
  if (!arts.length) {
    body.innerHTML = '<div class="ns-panel-empty">No read headlines in this window — widen the period, then refresh.</div>';
    return;
  }
  arts = arts.slice().sort((a, b) => a.datetime - b.datetime);
  const bars = arts.map(a => {
    const x = ((a.datetime * 1000 - t0) / (now - t0)) * 100;
    const lv = nsTlLevel(a);
    const dt = new Date(a.datetime * 1000);
    const stamp = `${fmtDateMD(dt)} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
    const sc = nsArticleScore(a);
    const tip = `${stamp} · ${a.symbol || ""} — ${NS_LENS_TAG[a.lens]}`
      + `${sc != null ? " " + fmtSig(sc, 1) : ""} (${lv.lbl}) — ${(a.headline || "").slice(0, 110)}`;
    return `<a class="ns-tl-bar" href="${escapeHtml(a.url || "#")}" target="_blank" rel="noopener"
      style="left:${x.toFixed(3)}%;height:${lv.h}%;background:${lv.color}" data-tip="${escapeHtml(tip)}"></a>`;
  }).join("");
  const nTicks = 5;
  let ticks = "";
  for (let i = 0; i <= nTicks; i++) {
    const frac = i / nTicks;
    const d = new Date(t0 + frac * (now - t0));
    const lbl = days <= 3 ? `${fmtDateMD(d)} ${String(d.getHours()).padStart(2, "0")}:00` : fmtDateMD(d);
    ticks += `<span class="ns-tl-tick" style="left:${(frac * 100).toFixed(2)}%"><i></i>${lbl}</span>`;
  }
  body.innerHTML = `<div class="ns-tl-plot">${ticks}${bars}<div class="ns-tl-baseline"></div></div>`;
}

/* --- Resizable news quad (item 1) ----------------------------------------
 * The vertical gutter re-splits the two columns (fr units — intrinsically
 * zero-sum), the horizontal gutter re-splits the two rows (pixel heights,
 * frozen from the live layout on first drag so total height is conserved).
 * Cards reflow/auto-scale live during the drag because only grid tracks
 * change. Double-click a gutter to reset; splits persist per user. */
(() => {
  const quad = $("#ns-quad");
  const gv = $("#ns-qgut-v"), gh = $("#ns-qgut-h");
  if (!quad || !gv || !gh) return;
  const KEY = "ns_quad_split";
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { saved = {}; }
  const apply = (s) => {
    if (s.c1 != null) {
      quad.style.setProperty("--nsq-c1", `${s.c1}fr`);
      quad.style.setProperty("--nsq-c2", `${1 - s.c1}fr`);
    }
    if (s.r1 != null && s.r2 != null) {
      quad.style.setProperty("--nsq-r1", `${s.r1}px`);
      quad.style.setProperty("--nsq-r2", `${s.r2}px`);
      quad.classList.add("rows-fixed");
    }
  };
  apply(saved);
  const persist = () => localStorage.setItem(KEY, JSON.stringify(saved));

  gv.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    try { gv.setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
    const rect = quad.getBoundingClientRect();
    const gut = gv.getBoundingClientRect().width;
    const move = (ev) => {
      const frac = Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / (rect.width - gut)));
      saved.c1 = Math.round(frac * 1000) / 1000;
      apply(saved);
    };
    const up = () => {
      gv.removeEventListener("pointermove", move);
      gv.removeEventListener("pointerup", up);
      persist();
    };
    gv.addEventListener("pointermove", move);
    gv.addEventListener("pointerup", up);
  });

  gh.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    try { gh.setPointerCapture(e.pointerId); } catch { /* capture is best-effort */ }
    // Freeze the current auto row heights so the drag is zero-sum in px.
    const h1 = $("#ns-gauge-card").getBoundingClientRect().height;
    const h2 = $("#ns-movers-card").getBoundingClientRect().height;
    const total = h1 + h2;
    const y0 = e.clientY;
    const move = (ev) => {
      if (total < 130) return; // too small to split meaningfully
      const dy = ev.clientY - y0;
      const min = Math.min(60, total / 2); // keep clamp bounds ordered even for short cards
      const r1 = Math.min(total - min, Math.max(min, h1 + dy));
      saved.r1 = Math.round(r1);
      saved.r2 = Math.round(total - r1);
      apply(saved);
    };
    const up = () => {
      gh.removeEventListener("pointermove", move);
      gh.removeEventListener("pointerup", up);
      persist();
    };
    gh.addEventListener("pointermove", move);
    gh.addEventListener("pointerup", up);
  });

  const reset = (which) => {
    if (which === "v") { delete saved.c1; quad.style.removeProperty("--nsq-c1"); quad.style.removeProperty("--nsq-c2"); }
    else {
      delete saved.r1; delete saved.r2;
      quad.style.removeProperty("--nsq-r1"); quad.style.removeProperty("--nsq-r2");
      quad.classList.remove("rows-fixed");
    }
    persist();
  };
  gv.addEventListener("dblclick", () => reset("v"));
  gh.addEventListener("dblclick", () => reset("h"));
})();

/* Five mini lens cells + the overall pill — the News read at table density. */
function nsLensCells(news) {
  const cells = NS_LENSES.map(([k, label]) => {
    const L = ((news || {}).lenses || {})[k];
    if (!L) return `<i class="ns-lc ns-lc-empty" data-tip="${label}: no news"></i>`;
    return `<i class="ns-lc" style="background:${NS_COLORS[L.tier]}" data-tip="${escapeHtml(`${label} ${fmtSig(L.score, 1)} — ${L.fact || ""}`)}"></i>`;
  }).join("");
  return `<span class="ns-lcs">${cells}</span>`;
}

function renderPortfolioSentiment(symbols) {
  const pBody = $("#ns-portfolio-body");
  symbols = symbols || nsSymbols();
  if (!symbols.length) {
    pBody.innerHTML = '<div class="ns-panel-empty">Refresh the portfolio first to see per-stock reads.</div>';
    return;
  }
  const dataBySymbol = new Map(DATA.map(d => [d.symbol, d]));
  // Sortable column registry: `sv(row, sentiment)` is the sort value.
  const nsCols = [
    { key: "ticker",  label: "Ticker",  cls: "",  sv: (r) => (r.symbol || "").toLowerCase() },
    { key: "company", label: "Company", cls: "",  sv: (r) => (r.name || "").toLowerCase() },
    { key: "price",   label: "Price",   cls: "r", sv: (r) => r.price },
    { key: "pct_1d",  label: "% 1D",    cls: "r", sv: (r) => r.pct_1d },
    { key: "pct_1w",  label: "% 1W",    cls: "r", tip: "Return over the last 7 calendar days", sv: (r) => r.pct_1w },
    { key: "news",    label: "News read", cls: "c", tip: "What the news says: one cell per lens (Financials, Outlook, Competition, Regulation, Street view) and the overall read. Hollow = no news on that lens. Sorts by the overall −2…+2 score.", sv: (r, s) => s && s.news ? s.news.score : null },
    { key: "market",  label: "Market read", cls: "c", tip: "How prices have reacted to news like this: tier and z vs the app's recent reads (the 2023 backtest until it has enough). Sorts by z.", sv: (r, s) => s && s.market ? s.market.z : null },
    { key: "div",     label: "⇄",      cls: "c", tip: "Divergence: the two reads disagree, or the stock sold off on good news. Hover the icon for the facts.", sv: (r, s) => (s && s.divergence) ? 1 : 0 },
    { key: "age",     label: "Age",     cls: "r", tip: "Time since the News read was assessed. Faded past the lookback window.", sv: (r, s) => s && s.news && s.news.assessed_at ? -new Date(s.news.assessed_at).getTime() : null },
  ];
  const colByKey = Object.fromEntries(nsCols.map(c => [c.key, c]));
  const sortCol = colByKey[NS.sortKey] || colByKey.news;
  const dir = NS.sortDir;
  // Missing values always sink to the bottom, whatever the direction.
  const orderedSyms = symbols.slice().sort((sa, sb) => {
    const va = sortCol.sv(dataBySymbol.get(sa) || {}, NS.sentiment[sa]);
    const vb = sortCol.sv(dataBySymbol.get(sb) || {}, NS.sentiment[sb]);
    const na = va == null || (typeof va === "number" && !isFinite(va));
    const nb = vb == null || (typeof vb === "number" && !isFinite(vb));
    if (na && nb) return 0;
    if (na) return 1;
    if (nb) return -1;
    return va < vb ? -dir : va > vb ? dir : 0;
  });
  const th = (c) => {
    const arrow = NS.sortKey === c.key ? `<span class="ns-sort-arr">${NS.sortDir < 0 ? "▾" : "▴"}</span>` : "";
    const tip = c.tip ? ` data-tip="${escapeHtml(c.tip)}"` : "";
    return `<th class="${[c.cls, "ns-sortable"].filter(Boolean).join(" ")}"${tip} data-sortkey="${c.key}">${c.label}${arrow}</th>`;
  };
  // Same heat helpers as the main table, so a return reads the same color in both.
  const theme = getTheme();
  const heatStyle = (value, anchor) => cellStyleHeat({ heat: { kind: "div", anchor } }, value, theme);

  let html = `<table class="ns-table"><thead><tr><th></th>${nsCols.map(th).join("")}</tr></thead><tbody>`;
  for (const sym of orderedSyms) {
    const r = dataBySymbol.get(sym) || {};
    const s = NS.sentiment[sym];
    const n = s && s.news, m = s && s.market;
    const nStale = nsNewsStale(n);
    const isOpen = NS.expanded === sym;
    const div = s && s.divergence
      ? `<span class="ns-div-icon" data-tip="${escapeHtml((NS_DIV_LABEL[s.divergence.kind] || "Divergence") + " — " + s.divergence.text)}">⇄</span>` : "";
    const mkt = m
      ? `${nsTierDot(m.tier, nsMarketStale(m) ? "ns-stale" : "")}<span class="ns-mkt-t">${escapeHtml(NS_LABELS[m.tier] || "—")}</span> <span class="ns-mkt-z">${fmtSig(m.z, 1)}σ</span>`
      : `<span class="ns-muted">—</span>`;
    html += `<tr class="ns-row${nStale ? " ns-row-stale" : ""}" data-sym="${sym}">
      <td class="c ns-expander">${s ? (isOpen ? "▾" : "▸") : ""}</td>
      <td class="sym ns-hover" data-ns-sym="${sym}">${sym}</td>
      <td class="name">${escapeHtml(r.name || "")}</td>
      <td class="r">${r.price != null ? fmtMoney(r.price, r.currency) : "—"}</td>
      <td class="r" style="${heatStyle(r.pct_1d, 5)}">${r.pct_1d != null ? fmtPctSigned(r.pct_1d) : "—"}</td>
      <td class="r" style="${heatStyle(r.pct_1w, 20)}">${r.pct_1w != null ? fmtPctSigned(r.pct_1w) : "—"}</td>
      <td class="c">${n ? nsLensCells(n) + nsPill(n.tier, n.stale ? " ⟲" : "") : "—"}</td>
      <td class="c ns-mkt-cell">${mkt}</td>
      <td class="c">${div}</td>
      <td class="r ns-age">${n && n.assessed_at ? nsAge(n.assessed_at) : "—"}</td>
    </tr>`;
    if (isOpen && s) {
      const arts = NS.articles.filter(a => a.symbol === sym);
      const byAid = new Map(arts.map(a => [a.aid, a]));
      const lensBlocks = n ? NS_LENSES.map(([k, label]) => {
        const L = (n.lenses || {})[k];
        if (!L) return "";
        const listed = (L.ids || []).map(id => byAid.get(id)).filter(Boolean).slice(0, 4);
        const heads = listed.map(a =>
          `<div class="ns-brief-art">${nsArticleDot(a)}<a href="${escapeHtml(a.url || "#")}" target="_blank" rel="noopener">${escapeHtml(a.headline || "")}</a> <span class="ns-src">${escapeHtml(a.source || "")}</span></div>`).join("");
        // The model sometimes returns the headline itself as the fact (no
        // summary to condense); it is listed right below, so don't say it twice.
        const norm = t => (t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const fact = L.fact && !listed.some(a => norm(a.headline) === norm(L.fact))
          ? ` · ${escapeHtml(L.fact)}` : "";
        return `<div class="ns-brief-lens"><div class="ns-brief-lens-h">${nsScale(L.score)}<b>${label}</b> ${fmtSig(L.score, 1)}${fact}</div>${heads}</div>`;
      }).join("") : "";
      const meta = n ? [
        `${n.n_items || 0} headlines read`,
        n.n_none ? `${n.n_none} not about ${sym}` : "",
        n.other_n ? `${n.other_n} corporate` : "",
        n.agreement != null ? `2-pass agreement ${Math.round(n.agreement * 100)}%` : "single pass",
        n.brief_stale ? `brief written for the ${n.brief_window || "?"}D window` : "",
      ].filter(Boolean).join(" · ") : "";
      const staleNote = n && n.stale
        ? `<div class="ns-stale-note">News read could not refresh (${escapeHtml(n.stale_reason || "unknown")}) — showing the previous read.</div>` : "";
      html += `<tr class="ns-brief-row"><td colspan="${nsCols.length + 1}">
        <div class="ns-brief">${escapeHtml((n && n.brief) || "No News read yet.")}</div>
        <div class="ns-brief-meta">${meta}</div>${staleNote}
        <div class="ns-brief-lenses">${lensBlocks || '<span class="ns-muted">No lens has news in this window.</span>'}</div>
      </td></tr>`;
    }
  }
  html += "</tbody></table>";
  pBody.innerHTML = html;
  pBody.querySelectorAll("th.ns-sortable").forEach(thEl => {
    thEl.onclick = () => {
      const key = thEl.dataset.sortkey;
      if (NS.sortKey === key) NS.sortDir = -NS.sortDir;
      else {
        NS.sortKey = key;
        NS.sortDir = (key === "ticker" || key === "company") ? 1 : -1;
      }
      renderPortfolioSentiment(symbols);
    };
  });
  pBody.querySelectorAll("tr.ns-row").forEach(tr => {
    tr.onclick = (e) => {
      if (e.target.closest("a")) return;
      const sym = tr.dataset.sym;
      NS.expanded = NS.expanded === sym ? null : sym;
      renderPortfolioSentiment(symbols);
    };
  });
}

/* ===== Track record ======================================================
 * Has either engine predicted anything? Date-clustered statistics only
 * (src/convexity/news_diagnostics.py): one date is one observation, and
 * no verdict is given before ~40 trading days exist. */
async function toggleTrackRecord() {
  const body = $("#ns-diag-body");
  const arrow = $("#ns-diag-arrow");
  const willOpen = body.classList.contains("hidden");
  body.classList.toggle("hidden");
  arrow.innerHTML = willOpen ? "&#9662;" : "&#9656;";
  if (!willOpen) return;
  loadTrackRecord();
}

/* Which history the Track record scores: "holdings" (this app's own reads)
   or "reference" (the S&P 500 reference pack, Market read only). Remembered
   per browser; the storage accessors can throw (private mode), hence try. */
function trackRecordSource() {
  try { const v = localStorage.getItem("tr_source"); return v === "reference" || v === "targets" ? v : "holdings"; }
  catch { return "holdings"; }
}

let _trLoadSeq = 0;  // only the newest loadTrackRecord() call may render
async function loadTrackRecord() {
  const body = $("#ns-diag-body");
  const src = trackRecordSource();
  const seq = ++_trLoadSeq;
  body.innerHTML = trackSourceSwitch(src)
    + lcHtml(src === "reference" ? "scoring 500 names against realized returns"
                                 : src === "targets" ? "scoring analyst targets against realized returns"
                                 : "scoring the history against realized returns", { bar: true });
  wireTrackSourceSwitch(body);
  try {
    const url = src === "reference" ? "/api/news-diagnostics?source=reference"
      : src === "targets" ? "/api/target-track-record" : "/api/news-diagnostics";
    const d = await fetch(url).then(r => r.json());
    if (seq !== _trLoadSeq) return;  // switched or reopened while loading
    if (src === "targets") renderTargetTrackRecord(d, body);
    else renderTrackRecord(d);
  } catch {
    if (seq !== _trLoadSeq) return;
    body.innerHTML = trackSourceSwitch(src) + '<div class="ns-panel-empty">Track record unavailable.</div>';
    wireTrackSourceSwitch(body);
  }
}

/* Settings → Model price links here: the News page's Track record, on its
   Analyst targets history (the record that may raise the model's IC). */
function openTargetsTrackRecord() {
  try { localStorage.setItem("tr_source", "targets"); } catch { /* per-view only */ }
  if (DETAIL.data) closeModal();
  showPage("news"); loadNewsSentiment();
  if ($("#ns-diag-body").classList.contains("hidden")) toggleTrackRecord(); else loadTrackRecord();
  $("#ns-diag-toggle")?.scrollIntoView({ block: "start" });
}

function trackSourceSwitch(src) {
  const b = (v, label, tip) => `<button type="button" data-tr-src="${v}" class="${src === v ? "active" : ""}" data-tip="${tip}">${label}</button>`;
  return `<div class="ns-tr-src" role="group" aria-label="Track record history">
    ${b("holdings", "Your holdings", "Both engines, scored on the reads this app has made of your holdings.")}
    ${b("reference", "Model (500 names)", "The Market read alone, scored on the S&amp;P 500 every weekday by the daily reference build — a far larger sample than one portfolio.")}
    ${b("targets", "Analyst targets", "Whether analysts' relative optimism has ranked the next 12 months, on this app's own dated record of every target it has computed.")}
  </div>`;
}

function wireTrackSourceSwitch(root) {
  root.querySelectorAll("[data-tr-src]").forEach(btn => {
    btn.onclick = () => {
      const v = btn.dataset.trSrc;
      if (v === trackRecordSource()) return;
      try { localStorage.setItem("tr_source", v); } catch { /* per-view only */ }
      loadTrackRecord();
    };
  });
}

/* Track record → Analyst targets (analyst_targets.track_record). The record
   starts the day this version first computes a target, so for a year the
   card can only say when the first outcome arrives; the optimizer uses the
   studies' prior IC until this shows evidence. */
function renderTargetTrackRecord(d, body) {
  const parts = [trackSourceSwitch("targets")];
  if (!d || d.error) {
    body.innerHTML = parts[0] + '<div class="ns-panel-empty">Track record unavailable.</div>';
    wireTrackSourceSwitch(body);
    return;
  }
  const key = d.verdict === "Evidence of an edge" ? "edge" : d.verdict === "Weak evidence" ? "weak"
    : (d.n_weeks || 0) < 52 ? "too_early" : "none";
  const first = d.first_outcome ? fmtDateDMY(d.first_outcome) : "—";
  parts.push(`<div class="ns-tr-card ns-tr-${key}">
    <div class="ns-tr-title">Analyst targets — relative upside vs the next 12 months</div>
    <div class="ns-tr-verdict">${escapeHtml(d.verdict || "Too early")}</div>
    <div class="ns-tr-days"><span style="width:${Math.min(100, (d.n_weeks || 0) / 52 * 100).toFixed(0)}%"></span></div>
    <div class="ns-tr-kv"><span>Weeks with a 12-month outcome</span><b>${d.n_weeks || 0}</b></div>
    <div class="ns-tr-kv"><span>Weekly IC (12M)</span><b>${d.ic != null ? fmtSig(d.ic, 3) : "—"}${d.t != null ? ` <span class="ns-muted">t ${d.t.toFixed(1)}</span>` : ""}</b></div>
    <div class="ns-tr-kv"><span>Recorded</span><b>${(d.n_records || 0).toLocaleString(NUM_LOCALE)} targets · ${d.n_symbols || 0} names${d.since ? ` <span class="ns-muted">since ${fmtDateDMY(d.since)}</span>` : ""}</b></div>
    <div class="ns-tr-kv"><span>First 12-month outcome</span><b>${first}</b></div>
    <div class="ns-tr-explain">Each week: the Spearman correlation between how much more optimistic analysts were about a name than about the others that day, and its price return over the next 12 months. t is Newey-West (lag 51) for the overlapping years. Until this shows evidence (a year of weeks, t ≥ 2), the optimizer sizes analyst views with IC ${fmtSig(d.ic_prior ?? 0.02, 2)} from two point-in-time studies.</div>
  </div>`);
  parts.push(`<div class="ns-diag-sec"><h5>What the studies found</h5>
    <div class="ns-diag-note">On 80 US large caps (2021–25) the plain mean target ranked 12-month returns with IC 0.023 (t 0.5). On the S&amp;P 500 (2015–25) the best analyst signal, return-preserving upside, reached IC 0.035 (t 1.6), but most of that was a tilt to volatile names; without it, IC 0.013 (t 0.9). Average upside runs near 11% a year, above what is realized. Targets describe what the Street expects; they are not a forecast. Both backtests use today's index members, so they flatter volatile names; this record has no such bias.</div></div>`);
  body.innerHTML = parts.join("");
  wireTrackSourceSwitch(body);
}

function nsPct(x, digits = 0) { return x == null ? "—" : `${(x * 100).toFixed(digits)}%`; }

function trackVerdictCard(title, eng, explain, portfolioCov) {
  const v = (eng && eng.verdict) || { key: "too_early", text: "Too early" };
  const ic = (eng && eng.ic && eng.ic[`${eng.horizon_days}d`]) || {};
  const days = ic.n_days || 0;
  const hr = (eng && eng.hit_rate && eng.hit_rate.all) || {};
  const hrTxt = hr.n ? `${nsPct(hr.rate)} <span class="ns-muted" title="95% Wilson interval on the date-clustered effective sample${hr.n_eff != null ? ` (≈${hr.n_eff} independent calls)` : ""}">(${hr.k}/${hr.n}; 95% CI ${nsPct(hr.lo)}–${nsPct(hr.hi)})</span>` : `<span class="ns-muted">no matured calls yet</span>`;
  const cov = (eng && eng.coverage) || {};
  return `<div class="ns-tr-card ns-tr-${v.key}">
    <div class="ns-tr-title">${title}</div>
    <div class="ns-tr-verdict">${escapeHtml(v.text)}</div>
    <div class="ns-tr-days"><span style="width:${Math.min(100, days / 60 * 100).toFixed(0)}%"></span></div>
    <div class="ns-tr-kv"><span>Trading days scored</span><b>${days}</b></div>
    <div class="ns-tr-kv"><span>Daily IC (${eng ? eng.horizon_days : 1}d)</span><b>${ic.mean != null ? fmtSig(ic.mean, 3) : "—"}${ic.t != null ? ` <span class="ns-muted">t ${ic.t.toFixed(1)}</span>` : ""}</b></div>
    <div class="ns-tr-kv"><span>Hit rate (5d)</span><b>${hrTxt}</b></div>
    <div class="ns-tr-kv"><span>Coverage</span><b>${portfolioCov}<span class="ns-muted"> · ${(cov.n_records || 0).toLocaleString(NUM_LOCALE)} records</span></b></div>
    <div class="ns-tr-explain">${explain}</div>
  </div>`;
}

function renderTrackRecord(d) {
  const body = $("#ns-diag-body");
  const src = d && d.source === "reference" ? "reference" : "holdings";
  if (!d || d.error) {
    body.innerHTML = trackSourceSwitch(src) + '<div class="ns-panel-empty">Track record unavailable.</div>';
    wireTrackSourceSwitch(body);
    return;
  }
  if (src === "reference") {
    renderReferenceTrackRecord(d, body);
    return;
  }
  const parts = [trackSourceSwitch(src)];
  const mr = d.market_runtime, nr = d.news_runtime;
  if (mr && !mr.available) {
    parts.push(`<div class="ns-ml-banner"><b>Market read is not running.</b>
      Reason: <code>${escapeHtml(mr.reason || "the model did not load")}</code><br>${mlRuntimeHint(mr)}</div>`);
  }
  if (nr && nr.ok === false) {
    parts.push(`<div class="ns-ml-banner"><b>News read is unavailable.</b>
      Reason: <code>${escapeHtml(nr.error || "unknown")}</code></div>`);
  }
  // Portfolio-level coverage + age from what is on screen now.
  const syms = nsSymbols();
  const covOf = (pick) => {
    const got = syms.filter(s => pick(NS.sentiment[s]));
    return `${got.length}/${syms.length} holdings`;
  };
  parts.push(`<div class="ns-tr-cards">
    ${trackVerdictCard("News read", d.news,
      "Daily rank correlation between the News read and each stock's next-day move net of the market. One day = one observation.",
      covOf(s => s && s.news && s.news.score != null))}
    ${trackVerdictCard("Market read", d.market,
      `Same test on the Market read${(d.market_horizon_days || 1) > 1 ? `, over its ${d.market_horizon_days}-day horizon (Newey-West t for the overlapping days)` : ""}. Its backtest showed no out-of-sample edge, so this card is the test of whether it has one.`,
      covOf(s => s && s.market))}
  </div>`);

  // Long-short: bullish-or-better minus bearish-or-worse, next-day idio return.
  const ls = (eng) => ((d[eng] || {}).long_short || []);
  const lsN = ls("news"), lsM = ls("market");
  if (lsN.length || lsM.length) {
    const dates = [...new Set([...lsN, ...lsM].map(p => p.date))].sort();
    const ix = new Map(dates.map((dt, i) => [dt, i]));
    const pts = (arr, name) => arr.map(p => ({ x: ix.get(p.date), y: p.cum_pct,
      tip: `${p.date} · ${name}: ${fmtSig(p.cum_pct, 2)}% cumulative (${p.n_long} long / ${p.n_short} short)` }));
    const step = Math.max(1, Math.floor(dates.length / 5));
    const xLabels = dates.filter((_, i) => i % step === 0).map(dt => ({ x: ix.get(dt), label: dt.slice(5) }));
    parts.push(`<div class="ns-diag-sec"><h5>Long-short, cumulative</h5>
      ${svgLine([{ name: "News read", color: SVG_ACC, points: pts(lsN, "News read") },
                 { name: "Market read", color: "var(--ns-vbull)", points: pts(lsM, "Market read") }],
                { y0: true, xLabels, fmt: v => v.toFixed(1) + "%" })}
      <div class="ns-diag-note">Each day: the average next-day market-neutral return of names rated bullish or better, minus names rated bearish or worse. A line that climbs is an edge; a flat or falling one is not.</div></div>`);
  } else {
    parts.push(`<div class="ns-diag-sec"><h5>Long-short, cumulative</h5><div class="ns-panel-empty">Needs days with both a bullish and a bearish call and a realized next-day return.</div></div>`);
  }

  // Per-lens hit rates for the News read.
  const lh = (d.news || {}).lens_hit_rate || {};
  const lensBars = NS_LENSES.map(([k, label]) => {
    const a = (lh[k] || {}).all || {};
    return { label, value: a.rate != null ? a.rate * 100 : null, lo: a.lo != null ? a.lo * 100 : null,
             hi: a.hi != null ? a.hi * 100 : null, color: SVG_ACC,
             tip: a.n ? `${label}: ${nsPct(a.rate)} of ${a.n} calls right (95% CI ${nsPct(a.lo)}–${nsPct(a.hi)})` : `${label}: no matured calls` };
  });
  parts.push(`<div class="ns-diag-sec"><h5>News read hit rate by lens (5-day)</h5>
    ${lensBars.some(b => b.value != null) ? svgBars(lensBars, { h: 170, vmin: 0, vmax: 100, base: 50, fmt: v => v.toFixed(0) + "%" })
      : '<div class="ns-panel-empty">No lens call has a matured 5-day return yet.</div>'}
    <div class="ns-diag-note">Share of bullish lens calls followed by a positive 5-day market-neutral return (and bearish by a negative one), with 95% Wilson intervals on the date-clustered effective sample (same-day calls are not independent). The baseline is 50%.</div></div>`);

  const cons = (d.news || {}).consistency || {};
  parts.push(`<div class="ns-diag-sec"><h5>Consistency</h5>
    <div class="ns-diag-note">Mean two-pass agreement of the News read: <b>${cons.mean != null ? nsPct(cons.mean) : "—"}</b> over ${cons.n || 0} reads — how often the model's two independent readings of the same headlines land on the same lens within one point.</div></div>`);

  // For quants: the raw daily IC series, t-stats, tier table, calibration.
  const icSeries = ((d.quants || {}).daily_ic || {});
  const icPts = (eng) => ((icSeries[eng] || {})["1d"] || []);
  const allDates = [...new Set([...icPts("news"), ...icPts("market")].map(p => p.date))].sort();
  const ixd = new Map(allDates.map((dt, i) => [dt, i]));
  const icChart = allDates.length ? svgLine([
    { name: "News read", color: SVG_ACC, points: icPts("news").map(p => ({ x: ixd.get(p.date), y: p.ic, tip: `${p.date}: IC ${fmtSig(p.ic, 3)} (n=${p.n})` })) },
    { name: "Market read", color: "var(--ns-vbull)", points: icPts("market").map(p => ({ x: ixd.get(p.date), y: p.ic, tip: `${p.date}: IC ${fmtSig(p.ic, 3)} (n=${p.n})` })) },
  ], { y0: true, fmt: v => v.toFixed(2) }) : '<div class="ns-panel-empty">No dated IC yet.</div>';
  const icRow = (name, eng) => ["1d", "5d"].map(h => {
    const o = ((d[eng] || {}).ic || {})[h] || {};
    return `<td class="r">${o.mean != null ? fmtSig(o.mean, 3) : "—"}</td><td class="r">${o.t != null ? o.t.toFixed(2) : "—"}</td><td class="r">${o.n_days || 0}</td>`;
  }).join("");
  const tierTable = (eng) => {
    const t = ((d.quants || {}).tier_table || {})[eng] || {};
    const order = ["very_bearish", "bearish", "neutral", "no_edge", "bullish", "very_bullish"].filter(k => t[k]);
    if (!order.length) return '<div class="ns-panel-empty">No tiered records yet.</div>';
    return `<table class="ns-table ns-diag-table"><thead><tr><th>Tier</th><th class="r">n</th><th class="r">days</th><th class="r">fwd 1d</th><th class="r">fwd 5d</th></tr></thead><tbody>${
      order.map(k => `<tr><td>${nsTierDot(k)} ${NS_LABELS[k]}</td><td class="r">${t[k].n}</td><td class="r">${t[k].n_days}</td><td class="r">${t[k].fwd_1d_pct != null ? fmtSig(t[k].fwd_1d_pct, 2) + "%" : "—"}</td><td class="r">${t[k].fwd_5d_pct != null ? fmtSig(t[k].fwd_5d_pct, 2) + "%" : "—"}</td></tr>`).join("")}</tbody></table>`;
  };
  const cal = (d.quants || {}).market_calibration || [];
  const calChart = cal.length >= 2
    ? svgLine([{ name: "Realized", color: SVG_ACC, points: cal.map(b => ({ x: b.z_mean, y: b.realized_pct, tip: `z ${fmtSig(b.z_mean, 2)} → ${fmtSig(b.realized_pct, 2)}% (n=${b.n})` })) }], { y0: true, fmt: v => v.toFixed(2) })
    : '<div class="ns-panel-empty">Needs 25+ Market reads with a realized return.</div>';
  parts.push(`<details class="ns-quants"><summary>For quants</summary>
    <div class="ns-diag-sec"><h5>Daily cross-sectional IC (1d)</h5>${icChart}</div>
    <div class="ns-diag-sec"><h5>Date-clustered IC</h5>
      <table class="ns-table ns-diag-table"><thead><tr><th>Engine</th><th class="r">IC 1d</th><th class="r">t</th><th class="r">days</th><th class="r">IC 5d</th><th class="r">t (NW)</th><th class="r">days</th></tr></thead>
      <tbody><tr><td>News read</td>${icRow("News read", "news")}</tr><tr><td>Market read</td>${icRow("Market read", "market")}</tr></tbody></table>
      <div class="ns-diag-note">Mean of each day's Spearman correlation across holdings; t from the daily series (Newey-West, lag 4, for the overlapping 5-day returns). Pre-v1.12 history is included through a two-field compatibility map.</div></div>
    <div class="ns-diag-sec"><h5>Forward return by tier — News read</h5>${tierTable("news")}</div>
    <div class="ns-diag-sec"><h5>Forward return by tier — Market read</h5>${tierTable("market")}</div>
    <div class="ns-diag-sec"><h5>Market read calibration (z quintiles vs realized ${d.market_horizon_days || 1}d)</h5>${calChart}</div>
  </details>`);
  body.innerHTML = parts.join("");
  wireTrackSourceSwitch(body);
}

/* Track record -> "Model (500 names)": the same date-clustered statistics
   (news_diagnostics.compute) over the reference pack's S&P 500 history. The
   pack holds the Market read only — the News read is an LLM run on the
   user's own keys, never in CI — so there is one engine to show. */
function renderReferenceTrackRecord(d, body) {
  const parts = [trackSourceSwitch("reference")];
  if (d.unavailable) {
    parts.push(`<div class="ns-panel-empty">${escapeHtml(d.unavailable)}
      <a href="#" id="ns-tr-ref-settings">Settings → Models &amp; Data</a></div>`);
    body.innerHTML = parts.join("");
    wireTrackSourceSwitch(body);
    const a = $("#ns-tr-ref-settings");
    if (a) a.onclick = (e) => { e.preventDefault(); openSettings(); selectSettingsSection("models"); };
    return;
  }
  const ref = d.reference || {};
  const h = d.market_horizon_days || 1;
  const cov = `${ref.n_names || "—"} names · data from ${escapeHtml(ref.date || "—")} (${referenceAgeText(ref.age_days)})`;
  parts.push(`<div class="ns-tr-cards">
    <div class="ns-tr-card ns-tr-too_early">
      <div class="ns-tr-title">News read</div>
      <div class="ns-tr-verdict">Not in the reference data</div>
      <div class="ns-tr-explain">The News read runs an LLM on your own keys, so it is only scored on your holdings (“Your holdings”).</div>
    </div>
    ${trackVerdictCard("Market read", d.market,
      `The Market read's daily rank correlation with the next ${h > 1 ? `${h}-day` : "day's"} market-neutral move, across the S&amp;P 500 — the same test as “Your holdings”, on a far larger sample. Each day's tiers were set using earlier days only.`,
      cov)}
  </div>`);
  const lsM = (d.market || {}).long_short || [];
  if (lsM.length) {
    const step = Math.max(1, Math.floor(lsM.length / 5));
    const xLabels = lsM.filter((_, i) => i % step === 0).map(p => ({ x: lsM.indexOf(p), label: p.date.slice(5) }));
    parts.push(`<div class="ns-diag-sec"><h5>Long-short, cumulative</h5>
      ${svgLine([{ name: "Market read", color: "var(--ns-vbull)", points: lsM.map((p, i) => ({ x: i, y: p.cum_pct,
        tip: `${p.date}: ${fmtSig(p.cum_pct, 2)}% cumulative (${p.n_long} long / ${p.n_short} short)` })) }],
        { y0: true, xLabels, fmt: v => v.toFixed(1) + "%" })}
      <div class="ns-diag-note">Each day: the average next-day market-neutral return of the names rated bullish or better, minus those rated bearish or worse.</div></div>`);
  } else {
    parts.push(`<div class="ns-diag-sec"><h5>Long-short, cumulative</h5><div class="ns-panel-empty">Needs days with a realized next-day return.</div></div>`);
  }
  const ic = ((d.quants || {}).daily_ic || {}).market || {};
  const pts = ic["1d"] || [];
  const icRow = ["1d", "5d"].map(k => {
    const o = ((d.market || {}).ic || {})[k] || {};
    return `<td class="r">${o.mean != null ? fmtSig(o.mean, 3) : "—"}</td><td class="r">${o.t != null ? o.t.toFixed(2) : "—"}</td><td class="r">${o.n_days || 0}</td>`;
  }).join("");
  const t = ((d.quants || {}).tier_table || {}).market || {};
  const order = ["very_bearish", "bearish", "no_edge", "bullish", "very_bullish"].filter(k => t[k]);
  const tierTbl = order.length
    ? `<table class="ns-table ns-diag-table"><thead><tr><th>Tier</th><th class="r">n</th><th class="r">days</th><th class="r">fwd 1d</th><th class="r">fwd 5d</th></tr></thead><tbody>${
        order.map(k => `<tr><td>${nsTierDot(k)} ${NS_LABELS[k]}</td><td class="r">${t[k].n}</td><td class="r">${t[k].n_days}</td><td class="r">${t[k].fwd_1d_pct != null ? fmtSig(t[k].fwd_1d_pct, 2) + "%" : "—"}</td><td class="r">${t[k].fwd_5d_pct != null ? fmtSig(t[k].fwd_5d_pct, 2) + "%" : "—"}</td></tr>`).join("")}</tbody></table>`
    : '<div class="ns-panel-empty">No tiered records yet.</div>';
  parts.push(`<details class="ns-quants"><summary>For quants</summary>
    <div class="ns-diag-sec"><h5>Daily cross-sectional IC (1d)</h5>${pts.length
      ? svgLine([{ name: "Market read", color: "var(--ns-vbull)", points: pts.map((p, i) => ({ x: i, y: p.ic, tip: `${p.date}: IC ${fmtSig(p.ic, 3)} (n=${p.n})` })) }], { y0: true, fmt: v => v.toFixed(2) })
      : '<div class="ns-panel-empty">No dated IC yet.</div>'}</div>
    <div class="ns-diag-sec"><h5>Date-clustered IC</h5>
      <table class="ns-table ns-diag-table"><thead><tr><th>Engine</th><th class="r">IC 1d</th><th class="r">t</th><th class="r">days</th><th class="r">IC 5d</th><th class="r">t (NW)</th><th class="r">days</th></tr></thead>
      <tbody><tr><td>Market read</td>${icRow}</tr></tbody></table>
      <div class="ns-diag-note">Mean of each day's Spearman correlation across the S&amp;P 500 names scored that day; forward returns are net of beta × SPY, beta estimated from a year of daily closes.</div></div>
    <div class="ns-diag-sec"><h5>Forward return by tier — Market read</h5>${tierTbl}</div>
  </details>`);
  body.innerHTML = parts.join("");
  wireTrackSourceSwitch(body);
}

/* ===== Methodology modal (90% viewport) ==================================
 * Two one-page explainers side by side — how the News read and the Market
 * read work, what each is good at, where each is blind, and the validation
 * numbers behind each. Numbers are frozen: the News read's from the gold-set
 * benchmark (scripts/benchmark_news_read.py), the Market read's from the
 * mlsent-v1.1 calibration and the v2 retrain (docs/ml_sentiment_design.md).
 * Live performance is the Track record's job, not this page's. */
let _methodologyBuilt = false;
function openMethodology() {
  const bg = $("#methodology-bg"), modal = $("#methodology-modal");
  if (!bg || !modal) return;
  if (!_methodologyBuilt) {
    modal.innerHTML = methodologyHtml();
    _methodologyBuilt = true;
    const cb = $("#methodology-close");
    if (cb) cb.onclick = closeMethodology;
    if (window.renderMathInElement) {
      try {
        renderMathInElement(modal, { delimiters: [{ left: "$$", right: "$$", display: true }], throwOnError: false });
      } catch { /* formula falls back to raw text */ }
    }
  }
  showOverlay(bg);
}
function closeMethodology() { hideOverlay("#methodology-bg"); }

function mthPipelineSvg(stages) {
  const W = 560, H = 78, bw = 100, bh = 50, gap = (W - bw * stages.length) / (stages.length - 1);
  let out = "";
  stages.forEach((s, i) => {
    const x = i * (bw + gap), y = (H - bh) / 2;
    out += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" style="fill:var(--bg-subtle);stroke:${SVG_ACC}" stroke-width="1.2"/>`;
    out += `<text x="${x + bw / 2}" y="${y + 21}" text-anchor="middle" style="fill:var(--text)" font-size="12.5" font-weight="700">${escapeHtml(s[0])}</text>`;
    out += `<text x="${x + bw / 2}" y="${y + 37}" text-anchor="middle" style="fill:var(--muted)" font-size="9">${escapeHtml(s[1])}</text>`;
    if (i < stages.length - 1) {
      const a2 = x + bw + gap;
      out += `<line x1="${x + bw + 2}" y1="${H / 2}" x2="${a2 - 6}" y2="${H / 2}" style="stroke:${SVG_MUT}" stroke-width="1.4"/>`;
      out += `<path d="M${a2 - 6},${H / 2 - 3.5} L${a2 - 1},${H / 2} L${a2 - 6},${H / 2 + 3.5} z" style="fill:${SVG_MUT}"/>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="svg-chart" preserveAspectRatio="xMidYMid meet" role="img">${out}</svg>`;
}

function methodologyHtml() {
  const stat = (v, l) => `<div class="mth-stat"><b>${v}</b><span>${l}</span></div>`;
  // mlsent-v1 encoder, per-headline walk-forward rank IC (frozen v1 validation).
  const wf = [["2015", 0.0236], ["2016", 0.0383], ["2017", 0.0384], ["2018", 0.0309], ["2019", 0.0205],
              ["2020", 0.0639], ["2021", 0.0117], ["2022", 0.0159], ["2023", 0.042]];
  const chartWF = svgBars(wf.map(([y, v]) => ({ label: y, value: v, color: SVG_ACC, tip: `${y}: IC ${v.toFixed(4)}` })),
    { h: 170, w: 520, fmt: v => v.toFixed(3) });
  // mlsent-v1.1 tiers on Oct–Dec 2023 (tier_cuts.json holdout_verification).
  const tiers = [["very_bearish", "V.Bear", 0.0365, 12.7, 5], ["bearish", "Bear", -0.0315, 10.7, 10],
                 ["no_edge", "No edge", 0.0189, 65.7, 70], ["bullish", "Bull", -0.0285, 7.0, 10],
                 ["very_bullish", "V.Bull", 0.0668, 4.0, 5]];
  const chartTiers = svgBars(tiers.map(([k, l, v, m, d]) => ({ label: l, value: v, color: NS_COLORS[k],
    tip: `${NS_LABELS[k]}: realized next-day SAR ${fmtSig(v, 3)}σ · ${m}% of reads (design ${d}%)` })),
    { h: 170, w: 520, fmt: v => v.toFixed(3) });

  return `
  <div class="mth-head">
    <div>
      <h2>How the two reads work</h2>
      <div class="mth-sub">Two independent engines read the same headlines. They answer different questions, so they are shown side by side and never blended.</div>
    </div>
    <button class="x-close" type="button" id="methodology-close" aria-label="Close" data-tip="Close (Esc)">${X_SVG}</button>
  </div>
  <div class="mth-body">
   <div class="mth-cols">
    <article class="mth-col">
      <h3 class="mth-col-title">How the News read works</h3>
      <p class="mth-lead"><b>What the news says.</b> A large language model reads each of the holding's recent headlines and says what it is about and whether it is good or bad for the company.</p>
      ${mthPipelineSvg([["Headlines", "Finnhub + Yahoo"], ["Dedupe", "syndicated copies"],
                        ["Read ×2", "lens · score · fact"], ["Lenses", "weighted means"], ["Tier", "fixed cuts"]])}
      <div class="mth-stats">
        ${stat("86%", "right lens (149 hand-labelled headlines)")}
        ${stat("88%", "right direction")}
        ${stat("96%", "two-pass agreement")}
      </div>
      <section class="mth-sec">
        <h4>How it reads</h4>
        <ul>
          <li>Each headline gets one lens (<b>Financials, Outlook, Competition, Regulation, Street view</b>), a score from −2 to +2, and a one-line fact.</li>
          <li>M&amp;A, buybacks, dividends, financing and insider news is tagged <i>other</i>: it counts toward the overall read but has no lens row. Headlines that are not about the company (listicles, "X vs. Y", market wraps) are tagged <i>none</i> and carry no weight.</li>
          <li>The batch is read <b>twice</b>, independently. The two passes are averaged, a headline counts only if both passes say it is about the company, and the share of headlines on which they agree is shown on every card.</li>
          <li>Lens and overall scores are weighted means: newer, better-sourced and less recycled headlines count more.</li>
          <li>Tiers are <b>fixed</b> on the −2…+2 scale, so "Bullish" means the same thing every day and for every stock: ≥ 1.25 very bullish, ≥ 0.4 bullish, between ±0.4 mixed, ≤ −0.4 bearish, ≤ −1.25 very bearish.</li>
        </ul>
      </section>
      <section class="mth-sec">
        <h4>Worked example: Datadog</h4>
        <p>The quarter Datadog beat and raised and the stock still fell 19%: the read put <b>Financials at +2</b> (the results) and <b>Outlook at −1</b> (what it said about the quarters ahead), the same on both passes. A single number would have averaged that into "mildly bullish" and hidden the story; the lenses keep both halves visible.</p>
      </section>
      <section class="mth-sec">
        <h4>Good at</h4>
        <ul>
          <li>Explaining a move: every lens score links to the headlines behind it.</li>
          <li>Separating a beat from a guide-down, and a lawsuit from an analyst downgrade.</li>
          <li>Spotting that a headline is not about the company at all (96% recall on the gold set).</li>
        </ul>
        <h4>Blind spots</h4>
        <ul>
          <li>It only knows what was published, not what the market expected: a beat that missed the whisper number still reads as good news.</li>
          <li>It can misattribute. A rival's news can land in Competition (a Samsung memory chip filed under Nvidia is on the gold set's miss list).</li>
          <li>It does not see the price. That is what the Market read and the ⇄ divergence flag are for.</li>
        </ul>
      </section>
      <section class="mth-sec">
        <h4>Validation</h4>
        <p class="mth-small">Gold set of 149 headlines across 51 tickers, labelled by hand: lens 79.8% (85.7% on the 111 unambiguous ones), "not about the company" precision 96.3% / recall 57.8%, direction 88.5% of 96 directional headlines. JSON valid 100%, p95 latency 15.7 s per ticker. Model <code>nvidia/nemotron-3.5-lightning-30b-a3b</code> on NVIDIA NIM (2026-10-22; NIM retired the previous model, and a retired model now falls back to the next one automatically). Its weak spot: it counts some headlines about other companies as news for the holding.</p>
      </section>
      <details class="mth-formula"><summary>Formulas</summary>
        <p>Weight of headline <i>i</i> (age in days, τ scaled with the window; 3 days on 7D):</p>
        $$w_i = e^{-\\text{age}_i/\\tau}\\;\\cdot\\;q_{\\text{source}(i)}\\;\\cdot\\;\\frac{1}{1 + \\tfrac12\\ln(1+\\text{dup}_i)}$$
        <p>Score of lens <i>k</i> (and the overall read, over every headline not tagged <i>none</i>), with <i>s</i> the mean of the two passes:</p>
        $$L_k = \\frac{\\sum_{i \\in k} w_i\\, s_i}{\\sum_{i \\in k} w_i}, \\qquad s_i = \\tfrac12\\left(s_i^{(1)} + s_i^{(2)}\\right)$$
        <p>Agreement is the share of headlines given the same lens by both passes with scores at most 1 apart.</p>
      </details>
    </article>

    <article class="mth-col">
      <h3 class="mth-col-title">How the Market read works</h3>
      <p class="mth-lead"><b>How prices have reacted to news like this.</b> A statistical model trained on 4.3 million historical headlines against what the stocks did next, turned into an expected move and a percentile.</p>
      ${mthPipelineSvg([["Headlines", "last 7 days"], ["Encoder", "LightGBM, text"],
                        ["Per headline", "predicted SAR"], ["Weighted", "ticker score"], ["Percentile", "tails only"]])}
      <div class="mth-stats">
        ${stat("4.3M", "headlines trained on (FNSPID 2009–2023)")}
        ${stat("0.026", "per-headline rank IC, 2023 holdout")}
        ${stat("None", "out-of-sample edge shown per ticker")}
      </div>
      <section class="mth-sec">
        <h4>How it reads</h4>
        <ul>
          <li>Ground truth is each stock's own next-day move after the news, net of the market and divided by its normal volatility (the standardized abnormal return, SAR).</li>
          <li>An encoder (gradient-boosted trees on word and phrase counts, a finance dictionary and ~16 event flags) predicts each headline's SAR. The ticker's score is the recency × source × novelty × relevance weighted mean over its last 7 days.</li>
          <li>The score is placed as a <b>percentile</b>: against the app's own last 90 days of Market reads once it has 200 of them; until then against the same model's last 90 days over the S&amp;P 500 (the reference data, refreshed daily); and only without either, against the Jul–Sep 2023 backtest. Every card says which.</li>
          <li>Only the tails speak: ≤ 5th percentile very bearish, ≤ 15th bearish, ≥ 85th bullish, ≥ 95th very bullish. The middle 70% is <b>No edge</b>.</li>
        </ul>
      </section>
      <section class="mth-sec">
        <h4>Good at</h4>
        <ul>
          <li>A base rate from history that does not depend on a language model's judgement, and is the same every time for the same headlines.</li>
          <li>A second opinion to hold against the News read: the ⇄ flag marks where they disagree.</li>
        </ul>
        <h4>Blind spots</h4>
        <ul>
          <li><b>Weak on average.</b> Per headline, rank IC 0.026 on the 2023 holdout. Per ticker per day, the score's IC was 0.016 on Oct–Dec 2023 (t 2.2, 59 days), but both extreme tiers realized the <i>wrong</i> sign. No out-of-sample edge has been shown; the Track record is the live test.</li>
          <li>Blind to nuance: it counts words, so "beat but guided down" and "beat and raised" look alike.</li>
          <li>Its output level drifts with the news mix. That is why the percentile is anchored to recent live reads rather than fixed cut-points: your own last 90 days once there are 200 reads, before that the same model's last 90 days over the S&amp;P 500 (the reference data, refreshed daily), and only without either the 2023 backtest.</li>
        </ul>
      </section>
      <section class="mth-sec">
        <h4>Validation</h4>
        <div class="mth-chart"><h4>Encoder, per headline: walk-forward rank IC</h4>${chartWF}
          <p class="mth-cap">Positive in all 9 years. This is the per-headline encoder that ships.</p></div>
        <div class="mth-chart"><h4>Ticker tiers, Oct–Dec 2023: realized next-day SAR</h4>${chartTiers}
          <p class="mth-cap">Calibrated on Jul–Sep 2023, verified on the next quarter. The tails did not hold their sign, and the tier shares drifted (12.7% landed in very bearish against 5% by design) — the reason for live anchoring.</p></div>
        <table class="mth-table">
          <thead><tr><th>Ticker-day score</th><th>Window</th><th>Daily IC</th><th>t</th><th>Gate</th></tr></thead>
          <tbody>
            <tr><td>v2 retrain, 1 day</td><td>Jul–Dec 2023</td><td>0.0095</td><td>1.4</td><td>fail (needs ≥ 0.03, t ≥ 3)</td></tr>
            <tr><td>v2 retrain, 5 days</td><td>Jul–Dec 2023</td><td>0.0065</td><td>0.7</td><td>fail</td></tr>
            <tr><td>v1.1, 1 day</td><td>Jul–Dec 2023</td><td>0.0072</td><td>—</td><td>baseline</td></tr>
            <tr><td>v1.1, 1 day (shipped)</td><td>Oct–Dec 2023</td><td>0.0157</td><td>2.2</td><td>tier shares &amp; tail signs fail</td></tr>
          </tbody>
        </table>
        <p class="mth-small">The v2 retrain learned a second model over 17 ticker-day features (the encoder's scores plus attention and price context). Its best candidate was a plain ridge regression (the boosted trees never beat it), positive in all 9 walk-forward years at 1 day, but far below the gate, so v2 was not shipped. Leakage spot-check: 0 of 40 mismatches.</p>
      </section>
      <details class="mth-formula"><summary>Formulas</summary>
        <p>Label: next-day return net of β × market, over trailing volatility (winsorized at ±5):</p>
        $$\\text{SAR} = \\frac{r_{t+1} - \\beta\\, m_{t+1}}{\\sigma_{t}}$$
        <p>Ticker score over the 7-day window, with <i>ŝ<sub>i</sub></i> the encoder's prediction and <i>ρ<sub>i</sub></i> relevance:</p>
        $$S = \\frac{\\sum_i w_i\\, \\rho_i\\, \\hat s_i}{\\sum_i w_i\\, \\rho_i}$$
        <p>Percentile against the reference set <i>H</i> (live reads, or the 2023 backtest):</p>
        $$p = 100 \\cdot \\frac{\\#\\{h \\in H : h < S\\} + \\tfrac12 \\#\\{h \\in H : h = S\\}}{|H|}$$
      </details>
    </article>
   </div>
   <div class="mth-foot">News read: <code>nvidia/nemotron-3.5-lightning-30b-a3b</code>. Market read: <code>mlsent-v1.1</code> (encoder trained on FNSPID 2009–2023). Numbers here are frozen validation results; live performance is in the Track record.</div>
  </div>`;
}

function patchRowSentiment(sentiment) {
  for (const row of DATA) {
    const s = sentiment[row.symbol];
    if (s) row.news_sentiment = s;
  }
  render();
}
