"use strict";

/* ===========================================================================
 * Heat-map scales
 * --------------------------------------------------------------------------- */
function colorBlue(t, theme) {
  /* background → blue.  Consistent mix ratio for readability across ramps. */
  t = clamp(t, 0, 1);
  const C = THEME_COLORS[theme];
  return rgbMix(C.bg, C.blue, t * 0.92);
}
function colorDiverging(t, theme) {
  /* t in [-1, 1]; 0 → background (white in light, near-black in dark). */
  t = clamp(t, -1, 1);
  const C = THEME_COLORS[theme];
  const tgt = t >= 0 ? C.pos : C.neg;
  return rgbMix(C.bg, tgt, Math.abs(t) * 0.9);
}
function colorOrangeBlue(t, theme) {
  /* Two-color quantile ramp: t in [-1, 1]; negative → orange (worst quantiles),
     0 → background (mid quantile), positive → blue (best quantiles). */
  t = clamp(t, -1, 1);
  const C = THEME_COLORS[theme];
  const tgt = t >= 0 ? C.blue : C.warn;
  return rgbMix(C.bg, tgt, Math.abs(t) * 0.9);
}
/* Relative luminance (WCAG 2.x) of an [r,g,b] triple. */
function relLuminance(c) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function contrastRatio(a, b) {
  const l1 = relLuminance(a), l2 = relLuminance(b);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}
function textOnHeat(t, theme) {
  /* Foreground for a cell painted with colorDiverging(t, theme).

     This used to switch to white above a fixed |t| (0.55 light / 0.65 dark), and
     that threshold was simply wrong. Measured against the actual ramp: on the
     LIGHT theme's positive (green) ramp, --text beats white at every saturation
     — 4.14:1 vs 3.82:1 even at full tint — so the old rule flipped to white
     exactly where dark text was still winning 6-8:1, and mid-range cells
     (a +20% upside) rendered white-on-light-green at 2.2:1. Unreadable at 11.5px.

     So pick by MEASUREMENT, not by threshold: reproduce the background this t
     will produce and keep whichever foreground actually has more contrast. Costs
     ~10 float ops per cell, self-corrects if THEME_COLORS is retuned or a fourth
     theme lands, and cannot drift out of sync with colorDiverging the way a
     hand-tuned constant did. The 0.9 factor must match colorDiverging's.

     Near-black is a candidate because on the DARK and BLOOMBERG themes a
     saturated tint is a *bright* green/red where white and the near-white --text
     both fail (2.2:1 in Bloomberg). That is the same problem --on-accent solves
     by going #050505 on Bloomberg's orange (§8), so it gets the same answer here.
     --text wins ties by a 1.15× margin so the theme token stays in charge unless
     switching away from it is a real, measurable improvement. */
  const C = THEME_COLORS[theme] || THEME_COLORS.light;
  const tgt = t >= 0 ? C.pos : C.neg;
  const m = clamp(Math.abs(t), 0, 1) * 0.9;
  const bg = [lerp(C.bg[0], tgt[0], m), lerp(C.bg[1], tgt[1], m), lerp(C.bg[2], tgt[2], m)];
  const base = contrastRatio(bg, C.text) * 1.15;
  const white = contrastRatio(bg, [255, 255, 255]);
  const black = contrastRatio(bg, [5, 5, 5]);
  if (white <= base && black <= base) return "var(--text)";
  return white >= black ? "#ffffff" : "#050505";
}
function returnColor(pct, anchor = 6) {
  /* Magnitude-scaled TEXT color for a signed return: muted near 0, deepening
     to full green/red as |pct| approaches `anchor`. Sibling of colorDiverging
     (which tints a background); this returns a readable foreground color.
     Reused by the News Movers list and the Market·Systematic tape. */
  if (pct == null || !isFinite(pct)) return "";
  const theme = getTheme();
  const C = THEME_COLORS[theme];
  const neutral = isDarkTheme(theme) ? [125, 133, 144] : [110, 118, 129]; /* --muted */
  const t = clamp(pct / anchor, -1, 1);
  return rgbMix(neutral, pct >= 0 ? C.pos : C.neg, Math.abs(t));
}

/* ===========================================================================
 * Visual primitives
 * --------------------------------------------------------------------------- */
/* Analysts borrowed from the company's research line (fetcher._apply_research):
   the value is unchanged, the hover says where it came from (owner's choice,
   2026-10-18: tooltips only, no marker). */
function viaTipTxt(sym, via, n, scaled) {
  if (!via) return "";
  return `${n ? `${Math.round(n)} analysts` : "Analysts"} via ${via}${scaled ? `, targets scaled to ${sym}’s price` : ""}: ${sym} itself has no coverage on Yahoo.`;
}
function viaTip(r, html, scaled) {
  if (!r || !r.research_analysts || !r.research_symbol) return html;
  return `<span data-tip="${escapeHtml(viaTipTxt(r.symbol, r.research_symbol, r.research_n, scaled))}">${html}</span>`;
}

/* A logo is the company's, not the ticker's: the hosts key on the exact ticker,
   and a cut-off suffix asks about whoever owns the short one (AI.PA is
   Air Liquide, AI is C3.ai; AIR.DE is Airbus, AIR is AAR Corp.). So the
   tickers come from the symbol pack (symbol_db.logo_tickers) and everything
   goes through logoImg with the row's full symbol. An <img> rendered before
   the answer has no src yet; logoLinesFetch fills it. */
const LOGO_TICKERS = {};
const LOGO_WAITING = new Set();
const LOGO_HOSTS = [
  (t) => `https://financialmodelingprep.com/image-stock/${encodeURIComponent(t)}.png`,
  (t) => `https://assets.parqet.com/logos/symbol/${encodeURIComponent(t)}?format=png`,
];
function logoUrl(symbol, step) {
  const t = LOGO_TICKERS[symbol][Math.floor(step / LOGO_HOSTS.length)];
  return t ? LOGO_HOSTS[step % LOGO_HOSTS.length](t) : "";
}
async function logoLinesFetch() {
  const asked = [...LOGO_WAITING];
  LOGO_WAITING.clear();
  for (let i = 0; i < asked.length; i += 100) {
    const batch = asked.slice(i, i + 100);
    let found = {};
    try {
      const r = await fetch(`/api/logo-tickers?s=${encodeURIComponent(batch.join(","))}`);
      if (r.ok) found = (await r.json()).tickers || {};
    } catch (e) { /* the listing's own ticker is still the right company */ }
    for (const s of batch) LOGO_TICKERS[s] = found[s] && found[s].length ? found[s] : [s];
    document.querySelectorAll("img.logo[data-logo-sym]:not([src])").forEach(img => {
      if (LOGO_TICKERS[img.dataset.logoSym]) img.src = logoUrl(img.dataset.logoSym, 0);
    });
  }
}
function logoImg(symbol) {
  const known = !!LOGO_TICKERS[symbol];
  if (!known) {
    if (!LOGO_WAITING.size) setTimeout(logoLinesFetch, 0);
    LOGO_WAITING.add(symbol);
  }
  return `<img class="logo" loading="lazy" alt="" data-logo-sym="${escapeHtml(symbol)}"
    ${known ? `src="${logoUrl(symbol, 0)}"` : ""} onerror="logoFallback(this)">`;
}
window.logoFallback = function(img) {
  const symbol = img.dataset.logoSym, step = Number(img.dataset.logoStep || 0) + 1;
  const next = logoUrl(symbol, step);
  if (next) {
    img.dataset.logoStep = step;
    img.src = next;
    return;
  }
  img.onerror = null;
  const span = document.createElement("span");
  span.className = "logo-fallback";
  span.textContent = String(symbol).replace(/^\^/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?";
  img.replaceWith(span);
};

function triangle(v) {
  if (v === null || v === undefined) return '<span class="na">—</span>';
  return v ? '<span class="tri-up">▲</span>' : '<span class="tri-down">▼</span>';
}

function sparkSvg(pts, pct1y) {
  if (!pts || pts.length < 2) return na();
  const w = 96, h = 22, pad = 1;
  const lo = Math.min(...pts), hi = Math.max(...pts);
  const rng = (hi - lo) || 1;
  const step = (w - 2 * pad) / (pts.length - 1);
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const x = pad + i * step;
    const y = h - pad - ((pts[i] - lo) / rng) * (h - 2 * pad);
    d += (i === 0 ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1) + " ";
  }
  const up = (pct1y != null ? pct1y : (pts[pts.length-1] - pts[0])) >= 0;
  const stroke = up
    ? getComputedStyle(document.documentElement).getPropertyValue("--pos").trim() || "#1f883d"
    : getComputedStyle(document.documentElement).getPropertyValue("--neg").trim() || "#cf222e";
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.2"/>
  </svg>`;
}
function sparkBg(pct1y) {
  /* light tint for the chart cell so positive/negative reads at a glance. */
  if (pct1y == null || !isFinite(pct1y)) return "";
  const theme = getTheme();
  const C = THEME_COLORS[theme];
  const tgt = pct1y >= 0 ? C.pos : C.neg;
  return `background:${rgbMix(C.bg, tgt, 0.18)};`;
}

function rsBars(arr) {
  if (!arr || !arr.length) return na();
  const w = 86, h = 22, n = arr.length, gap = 1;
  const bw = (w - (n - 1) * gap) / n;
  const theme = getTheme();
  const C = THEME_COLORS[theme];
  /* Index of the strongest month — that bar gets a darker, fully-saturated
     green so the peak stands out from the ramp at a glance. First max wins
     on ties; guarded for empty/NaN via the length check above. */
  let peak = 0, peakV = -Infinity;
  for (let i = 0; i < n; i++) { const vi = arr[i] || 0; if (vi > peakV) { peakV = vi; peak = i; } }
  const peakStroke = rgbMix(C.pos, [0, 0, 0], 0.4); // deep green outline for the peak
  let svg = "";
  for (let i = 0; i < n; i++) {
    const v = clamp(arr[i] || 0, 0, 1);
    const bh = Math.max(1, v * (h - 2));
    const x = i * (bw + gap);
    const y = h - bh;
    /* Brighter green for higher rank — tint pos endpoint into bg. The peak
       month gets full-saturation fill plus a darker-green outline so it reads
       as a highlight in every theme (a darker fill alone recedes on dark bg). */
    const isPeak = i === peak;
    const c = isPeak ? rgbMix(C.bg, C.pos, 1) : rgbMix(C.bg, C.pos, 0.35 + v * 0.6);
    const stroke = isPeak ? ` stroke="${peakStroke}" stroke-width="0.8"` : "";
    svg += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${c}"${stroke} rx="0.5"/>`;
  }
  return `<svg class="rs" viewBox="0 0 ${w} ${h}">${svg}</svg>`;
}

function deltaBar(v) {
  if (v == null || !isFinite(v)) return na();
  /* v ≤ 0 normally (% below ATH). 0 = at high (good), large neg = bad. */
  const mag = Math.abs(v);
  const MAX = 50;  // anchor: 50% drawdown = full bar
  const width = clamp(mag / MAX, 0, 1) * 100;
  const theme = getTheme();
  const C = THEME_COLORS[theme];
  /* Bar tint: at high → green, getting darker red as drawdown grows. */
  let intensity;
  let tgt;
  if (mag < 3) { tgt = C.pos; intensity = 0.30; }
  else if (mag < 15) { tgt = C.warn; intensity = 0.55; }
  else { tgt = C.neg; intensity = clamp(0.55 + (mag - 15) / 50, 0.55, 0.95); }
  const bg = rgbMix(C.bg, tgt, intensity);
  const label = (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  // White only where the bar sits under the whole label: on a short bar it ran onto the light track.
  const txt = intensity > 0.6 && width >= 55 ? "#fff" : "var(--text)";
  return `<div class="bar-cell">
    <div class="bar" style="width:${width.toFixed(1)}%; background:${bg}"></div>
    <span class="bar-label" style="color:${txt}">${label}</span>
  </div>`;
}

/* ===========================================================================
 * Finnhub-powered cells (EPS surprise, recommendation trend, insider MSPR).
 * All three degrade to na() when the row field is null (no FINNHUB_API_KEY
 * or non-US ticker with empty data).
 * --------------------------------------------------------------------------- */

/* "YYYY-MM-DD" → "Q3 2024" for the EPS-surprise tooltip. */
function fhQuarter(period) {
  if (!period) return "?";
  const parts = String(period).split("-");
  const y = parts[0] || "?";
  const m = parseInt(parts[1], 10);
  const q = isFinite(m) ? Math.ceil(m / 3) : "?";
  return "Q" + q + " " + y;
}

/* 8 diverging bars anchored at a midline: beats grow up (green), misses
   grow down (red). arr is most-recent first; we render oldest→newest L→R
   and pad missing quarters on the left. */
function epsSurpriseBars(arr) {
  if (!arr || !arr.length) return na();
  if (arr.every(e => !e || e.surprise_pct == null)) return na();
  const W = 80, H = 18, mid = 9, gap = 1, n = 8;
  const bw = (W - (n - 1) * gap) / n;
  const slots = arr.slice(0, n).reverse();          // oldest..newest
  while (slots.length < n) slots.unshift(null);      // left-pad to 8
  let svg = "";
  for (let i = 0; i < n; i++) {
    const e = slots[i];
    const x = (i * (bw + gap)).toFixed(2);
    if (!e) {
      svg += `<rect x="${x}" y="${(mid - 0.5).toFixed(2)}" width="${bw.toFixed(2)}" height="1" fill="var(--muted)" opacity="0.45"/>`;
      continue;
    }
    const p = e.surprise_pct;
    if (p == null || p === 0) {
      svg += `<rect x="${x}" y="${(mid - 1).toFixed(2)}" width="${bw.toFixed(2)}" height="2" fill="var(--muted)"/>`;
      continue;
    }
    const bh = Math.max(2, Math.min(Math.abs(p), 10) / 10 * 14);
    const y = p > 0 ? mid - bh : mid;                // beat up, miss down
    const color = p > 0 ? "var(--pos)" : "var(--neg)";
    svg += `<rect x="${x}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="${color}" rx="0.5"/>`;
  }
  const tip = arr.slice(0, n).map(e => {
    const v = e.surprise_pct == null ? "n/a" : (e.surprise_pct > 0 ? "+" : "") + e.surprise_pct.toFixed(1) + "%";
    return `${fhQuarter(e.period)}: ${v}`;
  }).join("  ");
  return `<span data-tip="${tip}"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="vertical-align:middle">${svg}</svg></span>`;
}

/* The company's US line when Finnhub was asked for it instead of the row's
   own listing (SNY for SAN.PA: the free plan covers US lines only), else
   null. `row.us_line` is in Finnhub's spelling (BRK.B for BRK-B). */
function fhVia(row) {
  const u = row && row.us_line;
  return u && u.replace(".", "-") !== row.symbol ? u : null;
}

/* Insider Monthly Share Purchase Ratio badge. MSPR is built from SEC Form 4,
   which only US companies file: an n/a on a European company says so. */
function msprBadge(o, row) {
  if (!o || o.mspr == null) {
    if (!row || row.us_line === undefined) return na();
    if (row.quote_type && row.quote_type !== "EQUITY") return na();  // funds have no insiders
    const who = escapeHtml(row.name || row.symbol || "This company");
    const why = row.us_line == null
      ? `No MSPR: ${who} has no US listing, and MSPR comes from SEC Form 4 filings.`
      : fhVia(row)
        ? `No MSPR: ${who} is not a US filer. Its insiders report their trades under their home market's rules, not SEC Form 4 (checked via ${escapeHtml(row.us_line)}).`
        : "No insider filings in the last five years.";
    return `<span class="na" data-tip="${why}">n/a</span>`;
  }
  const v = o.mspr;
  const color = v > 5 ? "var(--pos)" : (v < -5 ? "var(--neg)" : "var(--muted)");
  const label = (v >= 0 ? "+" : "") + v.toFixed(1);
  const via = o.via ? ` From ${escapeHtml(o.via)}, the company's US listing.` : "";
  const tip = `MSPR ${label} — Monthly Share Purchase Ratio. +100 = all insiders buying, −100 = all selling. ${o.month}/${o.year}.${via}`;
  return `<span style="color:${color}" data-tip="${tip}">${label}</span>`;
}

/* ===== News read / Market read — the shared display vocabulary ===========
 * Two engines, presented as PEERS: there is no blended score, no "primary".
 *   News read   (LLM)          what the news says — five lenses on a −2…+2
 *                              scale, fixed semantic tiers (news_sentiment.tier_for).
 *   Market read (statistical)  how prices have reacted to news like this — a
 *                              percentile vs the app's recent reads (the 2023
 *                              backtest until it has enough); the middle 70% is
 *                              "No edge" because only the tails speak.
 * Colors are theme variables (--ns-*), set for light / dark / bloomberg. */
const NS_COLORS = {
  very_bullish: "var(--ns-vbull)", bullish: "var(--ns-bull)",
  neutral: "var(--ns-flat)", no_edge: "var(--ns-flat)",
  bearish: "var(--ns-bear)", very_bearish: "var(--ns-vbear)",
};
const NS_LABELS = {
  very_bullish: "Very bullish", bullish: "Bullish", neutral: "Mixed",
  no_edge: "No edge", bearish: "Bearish", very_bearish: "Very bearish",
};
const NS_LENSES = [
  ["financials", "Financials"], ["outlook", "Outlook"], ["competition", "Competition"],
  ["regulation", "Regulation"], ["street", "Street view"],
];
const NS_LENS_TAG = {
  financials: "Financials", outlook: "Outlook", competition: "Competition",
  regulation: "Regulation", street: "Street", other: "Other", none: "Not about it",
};

/* Mirrors news_sentiment.tier_for — fixed cuts on the −2…+2 scale. */
function nsNewsTier(score) {
  if (score == null || !isFinite(score)) return null;
  if (score <= -1.25) return "very_bearish";
  if (score <= -0.4) return "bearish";
  if (score < 0.4) return "neutral";
  if (score < 1.25) return "bullish";
  return "very_bullish";
}
function fmtSig(v, digits = 2) {
  if (v == null || !isFinite(v)) return "—";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
}
function nsAge(iso) {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (!isFinite(ms)) return null;
  const h = ms / 3600e3;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60e3))}m ago`;
  if (h < 48) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
/* Past its own lookback window, or flagged by the server because the last
 * refresh could not produce a fresh read. Stale values fade in the UI. */
function nsNewsStale(news) {
  if (!news) return false;
  if (news.stale) return true;
  const days = news.lookback_days || 7;
  return !!news.assessed_at
    && (Date.now() - new Date(news.assessed_at).getTime()) > days * 86400e3;
}
function nsMarketStale(market) {
  if (!market) return false;
  return !!market.stale || (!!market.assessed_at
    && (Date.now() - new Date(market.assessed_at).getTime()) > 7 * 86400e3);
}
function nsTierDot(tier, cls = "") {
  if (!tier) return `<span class="ns-dot ns-empty ${cls}"></span>`;
  return `<span class="ns-dot ${cls}" style="background:${NS_COLORS[tier]}"></span>`;
}
function nsPill(tier, extra = "") {
  if (!tier) return `<span class="ns-pill ns-pill-none">No read</span>`;
  return `<span class="ns-pill" style="--pill:${NS_COLORS[tier]}">${escapeHtml(NS_LABELS[tier])}${extra}</span>`;
}

/* Main-table NS cell: Market dot, then News dot. The cell hover opens the
 * full card (nsHoverCardHtml) — the dots carry no tooltip of their own. */
function nsDot(s, sym) {
  const m = s && s.market, n = s && s.news;
  const mCls = nsMarketStale(m) ? "ns-stale" : "", nCls = nsNewsStale(n) ? "ns-stale" : "";
  return `<span class="ns-dots ns-hover" data-ns-sym="${escapeHtml(sym || "")}"
      aria-label="Market read ${m ? NS_LABELS[m.tier] : "none"}, News read ${n && n.tier ? NS_LABELS[n.tier] : "none"}">`
    + nsTierDot(m && m.tier, mCls) + nsTierDot(n && n.tier, nCls) + `</span>`;
}

/* 5-cell −2…+2 scale; the cell nearest the score is filled. Hollow = no news. */
function nsScale(score, cls = "") {
  if (score == null || !isFinite(score)) {
    return `<span class="ns-scale ns-scale-empty ${cls}">${"<i></i>".repeat(5)}</span>`;
  }
  const at = Math.max(-2, Math.min(2, Math.round(score)));
  const tier = nsNewsTier(score);
  const cells = [-2, -1, 0, 1, 2].map(v =>
    v === at ? `<i class="on" style="background:${NS_COLORS[tier]}"></i>` : "<i></i>").join("");
  return `<span class="ns-scale ${cls}" data-v="${fmtSig(score, 1)}">${cells}</span>`;
}
function nsMarketMove(m) {
  if (!m || m.sar == null) return "—";
  return `${fmtSig(m.sar, 2)}σ`;
}
/* What the Market read's percentile is ranked against (ml_sentiment.calibrate):
   the app's own reads once there are 200, until then the S&P 500 reference
   pack (reference_pack.py), and without one the 2023 backtest knots. */
function nsMarketAnchor(m) {
  if (m && m.anchor === "live") return `vs the app's last ${m.n_history} reads`;
  if (m && m.anchor === "reference") {
    let age = "";
    const t = m.reference_date ? Date.parse(m.reference_date + "T00:00:00Z") : NaN;
    if (isFinite(t)) {
      const days = Math.max(0, Math.floor((Date.now() - t) / 86400000));
      age = `, ${referenceAgeText(days)}`;
    }
    return `vs 500 S&P names, last 90 days (reference data${age})`;
  }
  return "vs the 2023 backtest";
}
function nsOrdinal(p) {
  const n = Math.round(p);
  const s = (n % 100 >= 11 && n % 100 <= 13) ? "th" : ({1: "st", 2: "nd", 3: "rd"}[n % 10] || "th");
  return `${n}${s}`;
}
const NS_DIV_LABEL = {
  good_news_weak_reaction: "Good news, weak expected reaction",
  weak_news_strong_reaction: "Weak news, strong expected reaction",
  sold_the_news: "Sold the news",
};

function nsHoverCardHtml(sym, s, row) {
  row = row || {};
  const n = (s && s.news) || null, m = (s && s.market) || null;
  const move = row.pct_1d != null
    ? `<span class="ns-hc-move" style="color:${returnColor(row.pct_1d, 5)}">${fmtPctSigned(row.pct_1d)} 1D</span>` : "";
  const nRead = n ? (n.n_items || 0) : 0;
  const sub = n
    ? `${n.lookback_days || 7}d · ${nRead} headline${nRead === 1 ? "" : "s"} read`
      + (n.n_none ? ` · ${n.n_none} not about ${escapeHtml(sym)}` : "")
    : "No news read yet";
  let newsHtml;
  if (n) {
    const rows = NS_LENSES.map(([k, label]) => {
      const L = (n.lenses || {})[k];
      if (!L) return `<div class="ns-hc-lens ns-hc-lens-empty"><span class="ns-hc-ll">${label}</span>${nsScale(null)}<span class="ns-hc-fact">No news</span></div>`;
      return `<div class="ns-hc-lens"><span class="ns-hc-ll">${label}</span>${nsScale(L.score)}`
        + `<span class="ns-hc-fact">${escapeHtml(L.fact || "")}<span class="ns-hc-n"> · ${L.n} headline${L.n === 1 ? "" : "s"}</span></span></div>`;
    }).join("");
    const agree = n.agreement != null ? `2-pass agreement ${Math.round(n.agreement * 100)}%` : "single pass";
    const other = n.other_n ? `<div class="ns-hc-note">+ ${n.other_n} corporate item${n.other_n === 1 ? "" : "s"} (M&amp;A, financing, insiders) in the overall read</div>` : "";
    newsHtml = `<div class="ns-hc-sec"><span class="ns-hc-title">News read</span>${nsPill(n.tier)}<span class="ns-hc-meta">${agree}</span></div>${rows}${other}`;
  } else {
    newsHtml = `<div class="ns-hc-sec"><span class="ns-hc-title">News read</span>${nsPill(null)}</div>`;
  }
  const mHtml = m
    ? `<div class="ns-hc-sec"><span class="ns-hc-title">Market read</span><span class="ns-hc-meta">${(m.horizon_days || 1) === 1 ? "next trading day" : `${m.horizon_days}-day horizon`}</span></div>
       <div class="ns-hc-tiles">
         <div class="ns-hc-tile"><b>${nsMarketMove(m)}</b><span>expected move</span></div>
         <div class="ns-hc-tile"><b>${m.pct != null ? nsOrdinal(m.pct) : "—"}</b><span>percentile ${nsMarketAnchor(m)}</span></div>
         <div class="ns-hc-tile"><b style="color:${NS_COLORS[m.tier] || "var(--muted)"}">${escapeHtml(NS_LABELS[m.tier] || "—")}</b><span>tier</span></div>
       </div>`
    : `<div class="ns-hc-sec"><span class="ns-hc-title">Market read</span><span class="ns-hc-meta">not available</span></div>`;
  const div = s && s.divergence
    ? `<div class="ns-hc-div"><b>${escapeHtml(NS_DIV_LABEL[s.divergence.kind] || "Divergence")}</b> — ${escapeHtml(s.divergence.text)}</div>` : "";
  const stale = n && n.stale
    ? `<div class="ns-hc-stale">News read could not refresh: ${escapeHtml(n.stale_reason || "unknown")}. Showing the previous read.</div>` : "";
  const age = n && n.assessed_at ? `News read ${nsAge(n.assessed_at)}` : "";
  const mAge = m && m.assessed_at ? `Market read ${nsAge(m.assessed_at)}` : "";
  const staleCls = (nsNewsStale(n) ? " ns-hc-news-stale" : "") + (nsMarketStale(m) ? " ns-hc-market-stale" : "");
  return `<div class="ns-hc${staleCls}">
    <div class="ns-hc-head"><span class="ns-hc-sym">${escapeHtml(sym)}</span><span class="ns-hc-name">${escapeHtml(row.name || "")}</span>${move}</div>
    <div class="ns-hc-sub">${sub}</div>
    <div class="ns-hc-news">${newsHtml}</div>
    <div class="ns-hc-market">${mHtml}</div>
    ${div}${stale}
    <div class="ns-hc-foot">${[age, mAge, nsSourceNote(row)].filter(Boolean).join(" · ")}</div>
  </div>`;
}

/* Where a non-US row's headlines come from: Finnhub's free plan covers US
   listings only, so it is asked for the company's US line (SNY for SAN.PA). */
function nsSourceNote(row) {
  if (!row || row.us_line === undefined || !/[.]/.test(row.symbol || "")) return "";
  return row.us_line
    ? `Finnhub headlines via ${escapeHtml(row.us_line)}`
    : "No US listing: Yahoo headlines only";
}

/* One floating card for the whole page, positioned by placeTip (viewport-
 * clamped). Delegated so re-rendered table cells need no re-wiring. */
(() => {
  let tip = null, anchor = null;
  const hide = () => { if (tip) tip.classList.remove("show"); anchor = null; };
  document.addEventListener("mouseover", (e) => {
    const host = e.target.closest && e.target.closest(".ns-hover[data-ns-sym]");
    if (!host) { if (anchor && !(tip && tip.contains(e.target))) hide(); return; }
    if (host === anchor) return;
    anchor = host;
    const sym = host.dataset.nsSym;
    const row = DATA.find(r => r.symbol === sym) || {};
    const s = NS.sentiment[sym] || row.news_sentiment;
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "ns-hc-tip";
      tip.setAttribute("role", "tooltip");
      document.body.appendChild(tip);
    }
    tip.innerHTML = nsHoverCardHtml(sym, s, row);
    tip.classList.add("show");
    placeTip(tip, host.getBoundingClientRect(), { preferred: "below", offset: 6 });
  });
  window.addEventListener("scroll", hide, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
})();

/* Per-month analyst consensus score; null if no votes that month. */
function fhConsensus(m) {
  if (!m) return null;
  const total = (m.strongBuy || 0) + (m.buy || 0) + (m.hold || 0) + (m.sell || 0) + (m.strongSell || 0);
  if (!total) return null;
  return (2 * (m.strongBuy || 0) + (m.buy || 0) - (m.sell || 0) - 2 * (m.strongSell || 0)) / total;
}

/* Δ between newest and oldest monthly consensus score; number or null. */
function recTrendScore(arr) {
  if (!arr || arr.length < 2) return null;
  const newest = fhConsensus(arr[0]);
  const oldest = fhConsensus(arr[arr.length - 1]);
  if (newest == null || oldest == null) return null;
  return newest - oldest;
}

function recTrendMark(delta) {
  let glyph, color;
  if (delta > 0.02) { glyph = "▲"; color = "var(--pos)"; }
  else if (delta < -0.02) { glyph = "▼"; color = "var(--neg)"; }
  else { glyph = "—"; color = "var(--muted)"; }
  const sign = delta > 0 ? "+" : (delta < 0 ? "−" : "");
  return { color, label: `${glyph} ${sign}${Math.abs(delta).toFixed(2)}` };
}
function recTrendHtml(delta) {
  const { color, label } = recTrendMark(delta);
  return `<span style="color:${color}">${label}</span>`;
}

function recTrendCell(arr, row) {
  if (!arr || arr.length < 2) return na();
  const newest = fhConsensus(arr[0]);
  const oldest = fhConsensus(arr[arr.length - 1]);
  if (newest == null || oldest == null) return na();
  const delta = newest - oldest;
  const n = arr.length;
  const { color, label } = recTrendMark(delta);
  const src = row && row.rec_src;
  const from = !src ? ""
    : src.source === "Yahoo" ? " Source: Yahoo (no US listing for Finnhub to cover)."
    : fhVia(row) ? ` Source: Finnhub, via ${escapeHtml(row.us_line)} (the company's US listing; Finnhub's free plan covers US listings only).`
    : " Source: Finnhub.";
  const tip = `Analyst consensus trend over ${n} months. Score = (2×SB+B−S−2×SS)/total. Current: ${newest.toFixed(2)}, ${n - 1}M ago: ${oldest.toFixed(2)}, Δ = ${delta.toFixed(2)}.${from}`;
  return `<span style="color:${color}" data-tip="${tip}">${label}</span>`;
}

/* ===========================================================================
 * Heat-map cell styles
 * --------------------------------------------------------------------------- */
function cellStyleHeat(col, value, theme, ctx) {
  const h = col.heat;
  if (!h) return "";
  if (h.kind === "yo_dyn") {
    /* Dynamic per-column, per-render ramp keyed on where each value sits among
       the rows currently on screen (per h.favor: the most business-favorable
       value reads blue). n/a always renders neutral. ctx carries the active
       mode, computed once per render:
         - "minmax":   percentile-clipped 10th/90th, continuous blue ramp
                       (robust to a single outlier the way raw min/max isn't).
         - "quantile": quintile bucket, single-color blue by bucket.
         - "2c":       quintile bucket, two-color orange↔blue diverging. */
    if (value == null || !isFinite(value)) return "";
    if (!ctx) return "";
    if (ctx.mode === "minmax") {
      const { lo, hi } = ctx;
      if (lo == null || hi == null) return "";
      let t = (hi === lo) ? 0 : clamp((value - lo) / (hi - lo), 0, 1);
      if (h.favor === "low") t = 1 - t;
      return `background:${colorBlue(t, theme)};`;
    }
    const rank = percentileRankOf(ctx.sorted, value);
    if (rank == null) return "";
    let q = clamp(Math.floor(rank * 5), 0, 4) / 4; // quintile position {0,.25,.5,.75,1}
    if (h.favor === "low") q = 1 - q;
    return ctx.mode === "2c"
      ? `background:${colorOrangeBlue(q * 2 - 1, theme)};`
      : `background:${colorBlue(q, theme)};`;
  }
  if (h.kind === "div") {
    if (value == null || !isFinite(value)) return "";
    const a = h.anchor || 100;
    const t = clamp(value / a, -1, 1);
    return `background:${colorDiverging(t, theme)}; color:${textOnHeat(t, theme)};`;
  }
  return "";
}
