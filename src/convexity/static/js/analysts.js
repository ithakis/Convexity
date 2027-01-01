"use strict";

/* ---------------------------- Analyst sentiment dashboard ---------------------------- */
const _RATING_BUCKETS = [
  { max: 1.5, key: "strong-buy",  label: "Strong Buy" },
  { max: 2.5, key: "buy",         label: "Buy" },
  { max: 3.5, key: "hold",        label: "Hold" },
  { max: 4.5, key: "sell",        label: "Underperform" },
  { max: Infinity, key: "strong-sell", label: "Sell" },
];
function ratingBucket(mr) {
  if (mr == null || !isFinite(mr)) return null;
  for (const b of _RATING_BUCKETS) if (mr <= b.max) return b;
  return _RATING_BUCKETS[_RATING_BUCKETS.length - 1];
}
function recKeyToClass(k) {
  if (!k) return "none";
  k = String(k).toLowerCase().replace(/_/g, "-");
  if (k === "strongbuy") return "strong-buy";
  if (k === "strongsell" || k === "underperform") return "strong-sell";
  return k;
}
function recKeyLabel(k) {
  if (!k) return "—";
  return String(k).replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}
function quickAnalystPreview() {
  const rows = (DATA || []).filter(r => r && r.symbol);
  if (!rows.length) return null;
  const weights = weightsForMode(STATE.mode);
  let ratingNum = 0, ratingW = 0, upsideNum = 0, upsideW = 0;
  let nAnalystsTotal = 0;
  const distSum = {strongBuy: 0, buy: 0, hold: 0, sell: 0, strongSell: 0};
  let distW = 0;
  const holdings = [];
  const notCovered = [];
  for (const row of rows) {
    const symbol = row.symbol;
    const weight = Number(weights[symbol] || 0);
    const meanRating = row.recommendation_mean;
    const price = row.price;
    const targetMean = row.target_mean_price;
    const upside = (targetMean != null && price != null && isFinite(targetMean) && isFinite(price) && price > 0)
      ? ((targetMean / price - 1) * 100)
      : null;
    if (meanRating != null && isFinite(meanRating)) {
      ratingNum += meanRating * weight;
      ratingW += weight;
    }
    if (upside != null && isFinite(upside)) {
      upsideNum += upside * weight;
      upsideW += weight;
    }
    if (row.n_analysts != null && isFinite(row.n_analysts)) nAnalystsTotal += Math.trunc(Number(row.n_analysts));
    const rowDist = row.rating_dist || null;
    if (rowDist && typeof rowDist === "object") {
      const totVotes = (rowDist.strongBuy||0) + (rowDist.buy||0) + (rowDist.hold||0) + (rowDist.sell||0) + (rowDist.strongSell||0);
      if (totVotes > 0) {
        // Each holding's share of votes x its weight (as analytics.py does).
        for (const k of Object.keys(distSum)) distSum[k] += (rowDist[k] || 0) / totVotes * weight;
        distW += weight;
      }
    }
    const hasCoverage = (meanRating != null && isFinite(meanRating)) || (upside != null && isFinite(upside));
    const payload = {
      symbol,
      name: row.name || symbol,
      currency: row.currency || FX_QUOTE,
      weight,
      price,
      target_mean: targetMean,
      // An older cached row has no range: "—" until the analytics land.
      target_median: row.target_median ?? null,
      target_low: row.target_low ?? null,
      target_high: row.target_high ?? null,
      upside_pct: upside,
      mean_rating: meanRating,
      rec_key: row.rec_key || null,
      n_analysts: row.n_analysts != null ? row.n_analysts : null,
      dist: rowDist,
    };
    if (hasCoverage) holdings.push(payload);
    else notCovered.push({symbol, name: row.name || symbol, weight});
  }
  let distributionPct = null;
  if (distW > 0) {
    const distTotalW = Object.values(distSum).reduce((a, b) => a + b, 0);
    if (distTotalW > 0) {
      distributionPct = {};
      for (const k of Object.keys(distSum)) distributionPct[k] = (distSum[k] / distTotalW) * 100;
    }
  }
  holdings.sort((a, b) => (b.weight || 0) - (a.weight || 0) || String(a.symbol).localeCompare(String(b.symbol)));
  return {
    display_ccy: FX_QUOTE,
    analyst: {
      mean_rating: ratingW > 0 ? (ratingNum / ratingW) : null,
      rating_coverage_weight: ratingW,
      weighted_target_upside_pct: upsideW > 0 ? (upsideNum / upsideW) : null,
      target_coverage_weight: upsideW,
      n_analysts_total: nAnalystsTotal || null,
      distribution_pct: distributionPct,
      holdings,
      not_covered: notCovered,
      covered_count: holdings.length,
      active_count: rows.length,
    },
  };
}
let _AN_SORT = { key: "weight", dir: -1 };
function renderAnalystDashboard(a) {
  const host = document.getElementById("analyst-dashboard");
  if (!host) return;
  const an = (a && a.analyst) || {};
  const holdings = Array.isArray(an.holdings) ? an.holdings.slice() : [];
  const notCovered = Array.isArray(an.not_covered) ? an.not_covered : [];
  const active = an.active_count || 0;
  const covered = an.covered_count || 0;
  const dist = an.distribution_pct;  // {strongBuy, buy, hold, sell, strongSell} as %
  const wRating = an.mean_rating;
  const wUpside = an.weighted_target_upside_pct;
  const nAnalysts = an.n_analysts_total || 0;

  if (STATE.analyticsLoading && !holdings.length && !notCovered.length) {
    host.innerHTML = `
      <div class="an-head">
        <span class="an-sub">Portfolio-weighted analyst consensus from yfinance.</span>
      </div>
      <div class="an-grid"><div class="an-card"><div class="lc-block">${lcHtml("loading analyst sentiment", {bar: true})}</div></div></div>
      <div class="an-coverage-foot"><span></span><span class="an-version">${versionLabel()}</span></div>
    `;
    return;
  }

  // Empty-state placeholder
  if (!holdings.length && !notCovered.length) {
    host.innerHTML = `
      <div class="an-head">
        <span class="an-sub">Build a portfolio to see weighted analyst consensus, rating distribution and price-target upside.</span>
      </div>
      <div class="an-grid"><div class="an-card"><div style="color:var(--muted);font-size:12px;padding:6px 0">No analyst data yet.</div></div></div>
      <div class="an-coverage-foot"><span></span><span class="an-version">${versionLabel()}</span></div>
    `;
    return;
  }

  const bucket = ratingBucket(wRating);
  const needlePct = wRating != null ? Math.max(0, Math.min(100, ((wRating - 1) / 4) * 100)) : 50;

  const card1 = `
    <div class="an-card">
      <h4>Weighted rating <span class="an-sub">${escapeHtml(labelForMode(STATE.mode))}</span></h4>
      <div>
        <span class="an-rating-num">${wRating != null ? wRating.toFixed(2) : "—"}</span>
        ${bucket ? `<span class="an-rating-key ${bucket.key}">${bucket.label}</span>` : ""}
        <span style="color:var(--muted);font-size:11px;margin-left:6px;">/ 5</span>
      </div>
      <div class="an-gauge"><div class="needle" style="left:${needlePct.toFixed(1)}%"></div></div>
      <div class="an-gauge-labels"><span>Strong Buy</span><span>Buy</span><span>Hold</span><span>Underperform</span><span>Sell</span></div>
      <div class="an-rating-meta">
        <span>Coverage <b>${covered}/${active}</b> positions${an.rating_coverage_weight != null ? ` · <b>${(an.rating_coverage_weight*100).toFixed(0)}%</b> of weight` : ""}</span>
        <span>Total analyst opinions: <b>${nAnalysts}</b></span>
      </div>
    </div>`;

  const card2 = (() => {
    if (!dist) {
      return `<div class="an-card"><h4>Rating distribution</h4>
        <div style="color:var(--muted);font-size:12px;padding:6px 0">No distribution data — coverage names lack a recent recommendations row.</div></div>`;
    }
    const total = (dist.strongBuy || 0) + (dist.buy || 0) + (dist.hold || 0) + (dist.sell || 0) + (dist.strongSell || 0);
    const norm = total > 0 ? total : 1;
    const seg = (v) => Math.max(0, (v || 0) / norm * 100);
    const lbl = (k) => seg(dist[k]) >= 6 ? Math.round(seg(dist[k])) + "%" : "";
    return `
    <div class="an-card">
      <h4>Rating distribution <span class="an-sub">weighted</span></h4>
      <div class="an-dist-bar">
        <div class="sb" style="flex:${seg(dist.strongBuy).toFixed(2)}" title="Strong Buy ${seg(dist.strongBuy).toFixed(1)}%">${lbl("strongBuy")}</div>
        <div class="b"  style="flex:${seg(dist.buy).toFixed(2)}"        title="Buy ${seg(dist.buy).toFixed(1)}%">${lbl("buy")}</div>
        <div class="h"  style="flex:${seg(dist.hold).toFixed(2)}"       title="Hold ${seg(dist.hold).toFixed(1)}%">${lbl("hold")}</div>
        <div class="s"  style="flex:${seg(dist.sell).toFixed(2)}"       title="Sell ${seg(dist.sell).toFixed(1)}%">${lbl("sell")}</div>
        <div class="ss" style="flex:${seg(dist.strongSell).toFixed(2)}" title="Strong Sell ${seg(dist.strongSell).toFixed(1)}%">${lbl("strongSell")}</div>
      </div>
      <div class="an-dist-legend">
        <span><i style="background:#15803d"></i>Strong Buy ${seg(dist.strongBuy).toFixed(1)}%</span>
        <span><i style="background:#22c55e"></i>Buy ${seg(dist.buy).toFixed(1)}%</span>
        <span><i style="background:#eab308"></i>Hold ${seg(dist.hold).toFixed(1)}%</span>
        <span><i style="background:#f97316"></i>Sell ${seg(dist.sell).toFixed(1)}%</span>
        <span><i style="background:#dc2626"></i>Strong Sell ${seg(dist.strongSell).toFixed(1)}%</span>
      </div>
    </div>`;
  })();

  const card3 = (() => {
    const upCls = wUpside == null ? "" : (wUpside >= 0 ? "pos" : "neg");
    const upSign = wUpside == null ? "" : (wUpside >= 0 ? "+" : "");
    const covPct = an.target_coverage_weight != null ? (an.target_coverage_weight * 100) : 0;
    return `
    <div class="an-card">
      <h4>Consensus price target upside <span class="an-sub">vs current</span></h4>
      <div>
        <span class="an-upside-num ${upCls}">${wUpside == null ? "—" : (upSign + wUpside.toFixed(2) + "%")}</span>
        <span style="color:var(--muted);font-size:11px;margin-left:8px;">12-month consensus</span>
      </div>
      <div class="an-upside-meta">
        <span>Computed in each position's local currency, then weighted by portfolio share.</span>
        <span>Coverage: <b>${covPct.toFixed(0)}%</b> of portfolio weight has price-target data.</span>
      </div>
      <div class="an-coverage-bar" title="Share of portfolio weight with analyst price targets"><div class="fill" style="width:${covPct.toFixed(1)}%"></div></div>
    </div>`;
  })();

  // Per-holding table
  const sortKey = _AN_SORT.key, sortDir = _AN_SORT.dir;
  /* The median and low/high columns report UPSIDE, not the target price. Upside
     is the decision variable — a target of 768 means nothing until you know the
     price it is measured against — and putting all three upside figures side by
     side makes the median-vs-mean skew and the width of the range readable in
     one horizontal scan.

     upFrom() is the same (target/price − 1) the backend uses for upside_pct, so
     the median/low/high columns are on exactly the same footing as the mean
     column beside them. Currency cancels in the ratio, hence no fxConvert. */
  const upFrom = (t, price) => (t != null && price) ? (t / price - 1) * 100 : null;
  // Relative dispersion of the sell-side target range — the sort value behind the
  // "Upside range" column, which has no single scalar of its own. Same quantity
  // the MPT Black-Litterman view-confidence uses (frontier.py's `disp`), so the
  // two surfaces rank dispersion identically.
  const tgtDisp = (h) => (h.target_low != null && h.target_high != null && h.target_mean)
    ? (h.target_high - h.target_low) / h.target_mean : null;
  holdings.sort((x, y) => {
    let av = x[sortKey], bv = y[sortKey];
    if (sortKey === "rec_key") { av = x.mean_rating; bv = y.mean_rating; }
    if (sortKey === "upside_median") { av = upFrom(x.target_median, x.price); bv = upFrom(y.target_median, y.price); }
    if (sortKey === "upside_range") { av = tgtDisp(x); bv = tgtDisp(y); }
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === "number") return (av - bv) * sortDir;
    return String(av).localeCompare(String(bv)) * sortDir;
  });
  const arrow = (k) => sortKey === k ? `<span class="arrow">${sortDir > 0 ? "▲" : "▼"}</span>` : "";
  const fmtUp = (v) => v == null ? "—" : ((v >= 0 ? "+" : "") + v.toFixed(2) + "%");
  // Whole-percent for the compact low·high cell — two decimals on two numbers in
  // one cell is noise, and the exact figures live in the hover title.
  const fmtUp0 = (v) => v == null ? "—" : ((v >= 0 ? "+" : "") + v.toFixed(0) + "%");

  /* Heat encoding for the two columns you actually scan for.

     Weight → the same blue quintile ramp as the main holdings grid, so
     concentration reads identically on both surfaces. Context is built over the
     holdings currently in the table (they sum to ~100% by construction).

     Upside → the diverging pos/neg ramp anchored at 30%, matching the main
     grid's `target_upside_pct` column config, so a given tint means the same
     thing wherever you see it. Both ramps mix from THEME_COLORS[theme].bg and
     are therefore correct in light / dark / bloomberg without branching. */
  const anTheme = getTheme();
  const wSorted = holdings.map(h => h.weight).filter(v => v != null && isFinite(v)).sort((a, b) => a - b);
  const wCtx = wSorted.length >= 2 ? { mode: "quantile", sorted: wSorted } : null;
  const W_HEAT = { heat: { kind: "yo_dyn", favor: "high" } };
  const UP_HEAT = { heat: { kind: "div", anchor: 30 } };

  const rowsHtml = holdings.map(h => {
    const upCls = h.upside_pct == null ? "" : (h.upside_pct >= 0 ? "pos" : "neg");
    const cls = recKeyToClass(h.rec_key || (ratingBucket(h.mean_rating) || {}).key);
    const lbl = h.rec_key ? recKeyLabel(h.rec_key) : ((ratingBucket(h.mean_rating) || {}).label || "—");
    let mini = "";
    if (h.dist) {
      const tot = (h.dist.strongBuy||0)+(h.dist.buy||0)+(h.dist.hold||0)+(h.dist.sell||0)+(h.dist.strongSell||0);
      const s = (v) => tot > 0 ? (v || 0) / tot * 100 : 0;
      mini = `<span class="an-mini-dist" title="SB ${h.dist.strongBuy||0} · B ${h.dist.buy||0} · H ${h.dist.hold||0} · S ${h.dist.sell||0} · SS ${h.dist.strongSell||0}">
        <div class="sb" style="width:${s(h.dist.strongBuy).toFixed(2)}%"></div>
        <div class="b"  style="width:${s(h.dist.buy).toFixed(2)}%"></div>
        <div class="h"  style="width:${s(h.dist.hold).toFixed(2)}%"></div>
        <div class="s"  style="width:${s(h.dist.sell).toFixed(2)}%"></div>
        <div class="ss" style="width:${s(h.dist.strongSell).toFixed(2)}%"></div>
      </span>`;
    } else {
      mini = `<span style="color:var(--muted);font-size:10.5px">—</span>`;
    }
    const wStyle = cellStyleHeat(W_HEAT, h.weight, anTheme, wCtx);
    const upStyle = cellStyleHeat(UP_HEAT, h.upside_pct, anTheme);
    /* Median upside, and the compact low·high band around it. Yahoo publishes
       only the four aggregates (low / mean / median / high) — there is no
       per-analyst target anywhere in the feed, so a true q25/q75 is not
       computable and is deliberately not faked. The hover spells out all four
       levels in price terms, which is the only place the raw targets appear. */
    const upMed = upFrom(h.target_median, h.price);
    const upLo = upFrom(h.target_low, h.price);
    const upHi = upFrom(h.target_high, h.price);
    const medCls = upMed == null ? "" : (upMed >= 0 ? "pos" : "neg");
    // Same ramp and the same 30% anchor as the mean-upside column beside it —
    // they are the same quantity on the same scale, so a given tint has to mean
    // the same thing in both. Reading them as a pair is the entire point of the
    // column: where the median tint is visibly stronger than the mean's, the
    // average is being dragged down by one low outlier (and vice versa).
    const medStyle = cellStyleHeat(UP_HEAT, upMed, anTheme);
    const hasRange = upLo != null && upHi != null;
    const rangeTip = hasRange
      ? `Implied upside at each published target — low ${fmtUp(upLo)} (${fmtMoney(h.target_low, h.currency)}) · `
        + `median ${fmtUp(upMed)} (${fmtMoney(h.target_median, h.currency)}) · `
        + `mean ${fmtUp(h.upside_pct)} (${fmtMoney(h.target_mean, h.currency)}) · `
        + `high ${fmtUp(upHi)} (${fmtMoney(h.target_high, h.currency)})`
        + (h.n_analysts ? ` · ${h.n_analysts} analysts` : "")
        + (targetFacts(h).length ? `\n${targetFacts(h).join(" · ")}` : "")
        + `\n${TARGET_NOTE}`
      : "No published low/high targets";
    return `<tr>
      <td class="sym">${escapeHtml(h.symbol)}<span class="muted">${escapeHtml((h.name || "").length > 22 ? h.name.slice(0, 22) + "…" : (h.name || ""))}</span></td>
      <td style="${wStyle}">${(h.weight*100).toFixed(2)}%</td>
      <td><span class="rk ${cls}">${escapeHtml(lbl)}</span></td>
      <td>${h.mean_rating != null ? h.mean_rating.toFixed(2) : "—"}</td>
      <td${h.via ? ` data-tip="${escapeHtml(viaTipTxt(h.symbol, h.via, h.n_analysts, true))}"` : ""}>${h.n_analysts != null ? h.n_analysts : "—"}</td>
      <td>${h.price != null ? fmtMoney(h.price, h.currency) : "—"}</td>
      <td>${h.target_mean != null ? fmtMoney(h.target_mean, h.currency) : "—"}</td>
      <td class="${upCls}" style="${upStyle}">${fmtUp(h.upside_pct)}</td>
      <td class="${medCls}" style="${medStyle}">${fmtUp(upMed)}</td>
      <td class="an-range" title="${escapeHtml(rangeTip)}">${hasRange
        ? `${fmtUp0(upLo)}<span class="an-range-sep">·</span>${fmtUp0(upHi)}`
        : "—"}</td>
      <td>${mini}</td>
    </tr>`;
  }).join("");

  /* The aggregation-mode dropdown (was a duplicate "Analyst Sentiment" header
     above) now rides on the Per-holding consensus card header, right-aligned. */
  const modeDropdown = `
    <span class="an-mode-note">Aggregated by
      <button type="button" class="an-mode-btn" id="an-mode-btn" aria-haspopup="listbox" aria-expanded="false">
        <span id="an-mode-label">${escapeHtml(labelForMode(STATE.mode))}</span>
        <span class="an-caret">▾</span>
      </button>
      <div class="an-mode-menu" id="an-mode-menu" role="listbox" aria-label="Aggregation method">
        ${viewIsBook(STATE.activeView) ? `<div class="an-mode-opt" data-mode="book" role="option" data-selected="${STATE.mode === 'book' ? '1' : '0'}">Weighted by value</div>` : ""}
        <div class="an-mode-opt" data-mode="equal"  role="option" data-selected="${STATE.mode === 'equal' ? '1' : '0'}">Equal-weight</div>
        <div class="an-mode-opt" data-mode="cap"    role="option" data-selected="${STATE.mode === 'cap' ? '1' : '0'}">Cap-weighted</div>
        ${(STATE.weightPresets || []).map(p => `<div class="an-mode-opt" data-mode="${escapeHtml(modeId(p.name))}" role="option" data-selected="${STATE.mode === modeId(p.name) ? '1' : '0'}">${escapeHtml(p.name)}</div>`).join("")}
        ${STATE.mode === 'custom' ? `<div class="an-mode-opt" data-mode="custom" role="option" data-selected="1">Custom (unsaved)</div>` : ""}
      </div>
    </span>`;
  const tableHtml = holdings.length ? `
    <div class="an-card" style="grid-column: 1 / -1;">
      <h4 class="an-card-head">Per-holding consensus <span class="an-sub">click a column to sort</span>${modeDropdown}</h4>
      <div class="an-table-wrap">
        <table class="an-table" id="an-table">
          <thead><tr>
            <th data-k="symbol">Symbol${arrow("symbol")}</th>
            <th data-k="weight">Weight${arrow("weight")}</th>
            <th data-k="rec_key">Consensus${arrow("rec_key")}</th>
            <th data-k="mean_rating">Rating${arrow("mean_rating")}</th>
            <th data-k="n_analysts"># Analysts${arrow("n_analysts")}</th>
            <th data-k="price">Price${arrow("price")}</th>
            <th data-k="target_mean">Target (mean)${arrow("target_mean")}</th>
            <th data-k="upside_pct">Upside${arrow("upside_pct")}</th>
            <th data-k="upside_median" title="Upside implied by the median analyst target. Above the mean upside means the average is being pulled down by a low outlier, and vice versa.">Upside (median)${arrow("upside_median")}</th>
            <th data-k="upside_range" title="Upside implied by the lowest and highest published targets. Sorts by relative spread, (high − low) / mean.">Upside range${arrow("upside_range")}</th>
            <th>Distribution</th>
          </tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>` : "";

  const notCoveredHtml = notCovered.length ? (() => {
    const totalW = notCovered.reduce((a, n) => a + (n.weight || 0), 0);
    const names = notCovered.slice(0, 6).map(n => `${escapeHtml(n.symbol)}${n.weight ? ` (${(n.weight*100).toFixed(1)}%)` : ""}`).join(", ");
    return `<span class="an-not-covered">${notCovered.length} position${notCovered.length>1?"s":""} without analyst coverage — <b>${(totalW*100).toFixed(1)}%</b> of weight: ${names}${notCovered.length > 6 ? "…" : ""}</span>`;
  })() : "";

  host.innerHTML = `
    <div class="an-grid">${card1}${card2}${card3}${tableHtml}</div>
    <div class="an-coverage-foot">
      <span>${notCoveredHtml}${STATE.analyticsLoading ? ` ${lcHtml("refreshing", {bar: true})}` : ""}</span>
      <span class="an-version">${versionLabel()}</span>
    </div>
  `;

  // Wire up the aggregation-mode dropdown in the header.
  const btn = document.getElementById("an-mode-btn");
  const menu = document.getElementById("an-mode-menu");
  if (btn && menu) {
    const closeMenu = () => {
      menu.classList.remove("show");
      btn.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
      document.removeEventListener("mousedown", onOutside, true);
      document.removeEventListener("keydown", onEsc, true);
    };
    function onOutside(e) {
      if (e.target.closest("#an-mode-btn") || e.target.closest("#an-mode-menu")) return;
      closeMenu();
    }
    function onEsc(e) { if (e.key === "Escape") closeMenu(); }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = menu.classList.contains("show");
      if (isOpen) { closeMenu(); return; }
      menu.classList.add("show");
      btn.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
      document.addEventListener("mousedown", onOutside, true);
      document.addEventListener("keydown", onEsc, true);
    });
    menu.addEventListener("click", (e) => {
      const opt = e.target.closest(".an-mode-opt");
      if (!opt) return;
      const mode = opt.dataset.mode;
      closeMenu();
      if (!mode) return;
      if (mode === "custom" && STATE.mode !== "custom") { openWeightsPopup({intent: "adhoc"}); return; }
      selectMode(mode);
    });
  }

  // Wire up column sorting on the per-holding table.
  const tbl = document.getElementById("an-table");
  if (tbl) {
    tbl.querySelectorAll("th[data-k]").forEach(th => {
      th.addEventListener("click", () => {
        const k = th.dataset.k;
        if (_AN_SORT.key === k) _AN_SORT.dir = -_AN_SORT.dir;
        else { _AN_SORT.key = k; _AN_SORT.dir = (k === "symbol" ? 1 : -1); }
        renderAnalystDashboard(STATE.analytics);
      });
    });
  }
}

function renderStatTipsKatex(rootOrSelector = "#pf-analytics-body") {
  if (!window.renderMathInElement) return;
  const root = typeof rootOrSelector === "string"
    ? document.querySelector(rootOrSelector)
    : rootOrSelector;
  if (!root) return;
  root.querySelectorAll(".pf-metric-tip").forEach(el => {
    if (el.dataset.katex === "1") return;
    try {
      renderMathInElement(el, { delimiters: [{ left: "$$", right: "$$", display: true }], throwOnError: false });
      el.dataset.katex = "1";
    } catch (_) {}
  });
}

function statRowHtml(label, value, valueCls) {
  const info = METRIC_INFO[label];
  const dataAttr = info ? ` data-info="1" data-metric="${escapeHtml(label)}"` : "";
  const tip = metricTipHtml(label, info);
  return `<div class="pf-stat-row"${dataAttr}>
    <span class="l">${label}</span>
    <span class="v ${valueCls || ""}">${value}</span>
    ${tip}
  </div>`;
}

function renderValuationAnalystHtml(a) {
  const w = a.weighted || {};
  const an = a.analyst || {};
  const rows = [
    ["P/E (wtd)", fmtNumOr(w.pe, 2)],
    ["P/S (wtd)", fmtNumOr(w.ps, 2)],
    ["EV/EBITDA (wtd)", fmtNumOr(w.ev_ebitda, 2)],
    ["Div yield (wtd)", w.div_yield == null ? "—" : fmtPctFrac(w.div_yield)],
    ["Market cap (wtd avg)", w.market_cap_ccy ? fmtCompactMoney(w.market_cap, w.market_cap_ccy) : "—"],
    ["Analyst rating (1=SB, 5=SS)", fmtNumOr(an.mean_rating, 2)],
    ["Weighted target upside", fmtPctSigned(an.weighted_target_upside_pct), an.weighted_target_upside_pct == null ? "" : (an.weighted_target_upside_pct >= 0 ? "pos" : "neg")],
    ["Analysts covering (sum)", an.n_analysts_total != null ? an.n_analysts_total : "—"],
  ];
  return `<div class="pf-stats">${rows.map(r => statRowHtml(r[0], r[1], r[2])).join("")}</div>`;
}

function renderConcentrationHtml(a) {
  const c = a.concentration || {};
  const rows = [
    ["Top-5 weight", fmtPctPlain((c.top5 || 0) * 100, 1)],
    ["Herfindahl (HHI)", fmtNumOr(c.herfindahl, 3)],
    ["Effective # of names", fmtNumOr(c.effective_n, 1)],
    ["Active holdings", (a.active_symbols || []).length],
    ["Dropped (no history)", escapeHtml((a.missing_symbols || []).join(", ")) || "—"],
  ];
  return `<div class="pf-stats">${rows.map(r => statRowHtml(r[0], r[1])).join("")}</div>`;
}

function renderBarsHtml(map) {
  if (!map) return `<div class="pf-empty" style="padding:6px 0;">—</div>`;
  const entries = Object.entries(map).filter(([k, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return `<div class="pf-empty" style="padding:6px 0;">No data</div>`;
  const max = entries[0][1];
  return `<div class="pf-bars">${entries.map(([k, v]) => `
    <div class="pf-bar">
      <span class="pf-bar-name" title="${escapeHtml(k)}">${escapeHtml(k)}</span>
      <div class="pf-bar-track"><div class="pf-bar-fill" style="width:${((v/max)*100).toFixed(1)}%"></div></div>
      <span class="pf-bar-val">${(v*100).toFixed(1)}%</span>
    </div>`).join("")}</div>`;
}

/* Contribution to return (#8). Each holding's linked contribution (Carino,
   from analytics._linked_contribution) is split into W×R, the naive
   weight × own-period-return, and Compounding, the rest: what rebalancing,
   trading costs and compounding add or take away. The three columns reconcile
   exactly per row, and the Contribution column sums to the period return.
   Sort is a per-viewer convenience in localStorage; the Table/Chart choice
   is kept in prefs.json (pf_contrib_view, Chart by default). Re-rendering touches only #pf-contrib-body, not the whole analytics grid. */
const CONTRIB_INFO = {
  wxr: {
    label: "W×R",
    formula: String.raw`\text{W×R}_i = w_i \cdot R_i`,
    desc: "The holding's weight times its own return over the period, in percentage points. The contribution you would get if the weights were set once at the start and each holding's return simply scaled by its weight.",
    range: "Summed over holdings it is not the portfolio's return: the portfolio's weights drift and are reset at the rebalancing interval, and that compounds differently.",
  },
  comp: {
    label: "Compounding",
    formula: String.raw`\text{Compounding}_i = \text{Contribution}_i - w_i R_i`,
    desc: "What rebalancing, trading costs and compounding add to or take from the holding's W×R: the gap between the holding compounding on its own and its daily contributions to the portfolio as it is rebalanced under Constraints (then Carino-linked).",
    range: "Small for calm holdings and short periods. It grows with the size of the holding's move, its volatility and the length of the period, and can have either sign.",
  },
  contribution: {
    label: "Contribution",
    formula: String.raw`C_i = \sum_t \dfrac{k_t}{k}\,\big[(1-c_t)\, w_{i,t}\, r_{i,t} - \tau\,|\Delta w_{i,t}|\big],\quad k_t = \dfrac{\ln(1+r_{p,t})}{r_{p,t}},\ k = \dfrac{\ln(1+R_p)}{R_p}`,
    desc: "Percentage points of the portfolio's period return from this holding: its daily contributions w·r at that day's weights (which drift between rebalances), less the cost of its own trades, linked across days with Carino's log scaling so they add up to the period return exactly.",
    range: "The column sums to the period return shown in Risk & return. Negative means the holding cost the portfolio return over the period.",
  },
};
for (const [k, info] of Object.entries(CONTRIB_INFO)) {
  RICH_TIPS["contrib:" + k] = () => metricTipHtml(info.label, info);
}

const CONTRIB_COLS = [
  {k: "symbol", label: "Company", sv: (c) => (c.name || c.symbol || "").toLowerCase()},
  {k: "weight", label: "Weight", sv: (c) => c.weight},
  {k: "period_return", label: "Return", sv: (c) => c.period_return},
  {k: "wxr", label: "W×R", tip: "contrib:wxr", sv: (c) => c.wxr},
  {k: "comp", label: "Compounding", tip: "contrib:comp", sv: (c) => c.comp},
  {k: "contribution", label: "Contribution", tip: "contrib:contribution", sv: (c) => c.contribution},
];
const CONTRIB_UI = (() => {
  // The Table/Chart choice is in prefs.json (it must survive a quick quit of the app); chart by default.
  const ui = {sort: {k: "contribution", dir: -1}, get view() { return APP_PREFS.pf_contrib_view || "chart"; }, last: null};
  try {
    const s = JSON.parse(localStorage.getItem("pf_contrib_sort") || "null");
    if (s && CONTRIB_COLS.some(c => c.k === s.k) && (s.dir === 1 || s.dir === -1)) ui.sort = s;
  } catch { /* private mode / bad JSON: defaults */ }
  return ui;
})();

function contribRows(a) {
  const num = (v) => (v != null && isFinite(v)) ? Number(v) : null;
  return (a.contribution || []).map(c => {
    const w = num(c.weight), r = num(c.period_return), ct = num(c.contribution);
    // A missing return must read n/a in W×R and Compounding too, not a
    // confident 0.00% next to an n/a Return.
    const wxr = (w != null && r != null) ? w * r : null;  // pp, same units as contribution
    return {...c, wxr, comp: (ct != null && wxr != null) ? ct - wxr : null};
  });
}

function contribToggleHtml() {
  const b = (v, label) => `<button type="button" data-contrib-view="${v}" class="${CONTRIB_UI.view === v ? "active" : ""}" aria-pressed="${CONTRIB_UI.view === v}">${label}</button>`;
  return `<span class="pf-contrib-toggle" role="group" aria-label="Contribution view">${b("table", "Table")}${b("chart", "Chart")}</span>`;
}

function renderContribHtml(a) {
  CONTRIB_UI.last = a;
  const rows = contribRows(a || {});
  if (!rows.length) return `<div class="pf-empty" style="padding:6px 0;">No contribution data</div>`;
  return CONTRIB_UI.view === "chart" ? renderContribChartHtml(rows) : renderContribTableHtml(rows);
}

function renderContribTableHtml(rows) {
  const {k: sk, dir} = CONTRIB_UI.sort;
  const col = CONTRIB_COLS.find(c => c.k === sk) || CONTRIB_COLS[CONTRIB_COLS.length - 1];
  const sorted = rows.slice().sort((x, y) => {
    const a = col.sv(x), b = col.sv(y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;   // missing values sink, whatever the direction
    if (b == null) return -1;
    return (a < b ? -1 : a > b ? 1 : 0) * dir;
  });
  const maxAbs = Math.max(1e-9, ...rows.map(c => Math.abs(c.contribution || 0)));
  const sum = (f) => rows.reduce((t, c) => t + (c[f] != null && isFinite(c[f]) ? c[f] : 0), 0);
  const cls = (v) => (v == null || !isFinite(v)) ? "" : v >= 0 ? "pos" : "neg";
  const th = (c) => {
    const arrow = c.k === sk ? `<span class="arrow">${dir > 0 ? "▲" : "▼"}</span>` : "";
    const label = c.tip ? `<span data-rich-tip="${c.tip}" tabindex="0">${c.label}</span>` : c.label;
    const ret = c.k === "period_return" ? `${escapeHtml(STATE.period)} return` : null;
    return `<th data-contrib-sort="${c.k}" tabindex="0" aria-sort="${c.k === sk ? (dir > 0 ? "ascending" : "descending") : "none"}">${ret || label}${arrow}</th>`;
  };
  const bar = (v) => {
    const w = Math.min(50, Math.abs(v) / maxAbs * 50);
    const left = v >= 0 ? 50 : 50 - w;
    return `<span class="pf-cbar" aria-hidden="true"><span class="pf-cbar-fill ${cls(v)}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%"></span></span>`;
  };
  return `<table class="pf-contrib-table">
    <thead><tr>${CONTRIB_COLS.map(th).join("")}</tr></thead>
    <tbody>${sorted.map(c => `<tr>
      <td class="pf-contrib-co" title="${escapeHtml(c.symbol)}${c.name && c.name !== c.symbol ? " · " + escapeHtml(c.name) : ""}"><span class="pf-contrib-name">${escapeHtml(c.name || c.symbol)}</span> <span style="color:var(--muted)">${escapeHtml(c.sector || "")}</span></td>
      <td>${c.weight != null ? (c.weight*100).toFixed(2) + "%" : "—"}</td>
      <td class="${cls(c.period_return)}">${fmtPctSigned(c.period_return)}</td>
      <td class="${cls(c.wxr)}">${fmtPctSigned(c.wxr)}</td>
      <td class="${cls(c.comp)}">${fmtPctSigned(c.comp)}</td>
      <td class="${cls(c.contribution)} pf-contrib-c"><span class="pf-contrib-cwrap">${bar(c.contribution)}<span>${fmtPctSigned(c.contribution)}</span></span></td>
    </tr>`).join("")}</tbody>
    <tfoot><tr>
      <td>Total</td>
      <td>${(sum("weight")*100).toFixed(2)}%</td>
      <td></td>
      <td class="${cls(sum("wxr"))}">${fmtPctSigned(sum("wxr"))}</td>
      <td class="${cls(sum("comp"))}">${fmtPctSigned(sum("comp"))}</td>
      <td class="${cls(sum("contribution"))}">${fmtPctSigned(sum("contribution"))}</td>
    </tr></tfoot>
  </table>`;
}

/* Horizontal waterfall: holdings in contribution order (largest first), each
   bar spanning the running total before → after it, then a Total bar from 0.
   Plain HTML bars so the shared [data-tip] tooltip works per row. */
function renderContribChartHtml(rows) {
  const ordered = rows.slice().sort((x, y) => (y.contribution || 0) - (x.contribution || 0));
  let cum = 0;
  const steps = ordered.map(c => {
    const from = cum; cum += (c.contribution || 0);
    return {c, from, to: cum};
  });
  const total = cum;
  const lo = Math.min(0, ...steps.map(s => Math.min(s.from, s.to)));
  const hi = Math.max(0, ...steps.map(s => Math.max(s.from, s.to)));
  const span = Math.max(1e-9, hi - lo);
  const pos = (v) => ((v - lo) / span * 100);
  const zero = pos(0).toFixed(2);
  const fmt = (v) => fmtPctSigned(v);
  const bar = (from, to, cls, tip, label, value) => `
    <div class="pf-wf-row" data-tip="${escapeHtml(tip)}">
      <span class="pf-wf-name">${label}</span>
      <span class="pf-wf-track"><span class="pf-wf-zero" style="left:${zero}%"></span><span class="pf-wf-bar ${cls}" style="left:${pos(Math.min(from, to)).toFixed(2)}%;width:${Math.max(0.3, Math.abs(to - from) / span * 100).toFixed(2)}%"></span></span>
      <span class="pf-wf-val ${value >= 0 ? "pos" : "neg"}">${fmt(value)}</span>
    </div>`;
  const plain = (v) => (v == null || !isFinite(v)) ? "n/a" : (v >= 0 ? "+" : "") + Number(v).toFixed(2) + "%";
  return `<div class="pf-wf">
    ${steps.map(({c, from, to}) => bar(from, to, (c.contribution || 0) >= 0 ? "pos" : "neg",
      `${c.name && c.name !== c.symbol ? c.name + " (" + c.symbol + ")" : c.symbol}: contribution ${plain(c.contribution)} = W×R ${plain(c.wxr)} + compounding ${plain(c.comp)}. Running total ${plain(to)}.`,
      escapeHtml(c.name || c.symbol), c.contribution)).join("")}
    ${bar(0, total, "total", `Portfolio ${STATE.period} return: ${plain(total)}`, "Total", total)}
  </div>`;
}

function rerenderContrib() {
  const host = document.getElementById("pf-contrib-body");
  if (host && CONTRIB_UI.last) host.innerHTML = renderContribHtml(CONTRIB_UI.last);
  document.querySelectorAll(".pf-contrib-toggle button").forEach(b => {
    const on = b.dataset.contribView === CONTRIB_UI.view;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
}
// Enter / Space on a focused sort header (or its tip label) sorts, like a click.
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const th = ev.target.closest && ev.target.closest("#pf-contrib-body th[data-contrib-sort]");
  if (!th) return;
  ev.preventDefault();
  th.click();
});
document.addEventListener("click", (ev) => {
  const th = ev.target.closest && ev.target.closest("#pf-contrib-body th[data-contrib-sort]");
  if (th) {
    const k = th.dataset.contribSort;
    const s = CONTRIB_UI.sort;
    CONTRIB_UI.sort = s.k === k ? {k, dir: -s.dir} : {k, dir: k === "symbol" ? 1 : -1};
    try { localStorage.setItem("pf_contrib_sort", JSON.stringify(CONTRIB_UI.sort)); } catch { /* private mode */ }
    rerenderContrib();
    return;
  }
  const btn = ev.target.closest && ev.target.closest(".pf-contrib-toggle button[data-contrib-view]");
  if (btn && btn.dataset.contribView !== CONTRIB_UI.view) {
    savePrefs({pf_contrib_view: btn.dataset.contribView});
    rerenderContrib();
  }
});

/* The benchmark key Risk & Return and the chart compare against: the user's
   pick when this payload has it, else SPY. */
function activeBench(a) {
  const B = a.benchmarks || {};
  return B[STATE.bench] ? STATE.bench : "SPY";
}

/* Comparison lines on the portfolio chart: SPY (always — the Risk & Return
   picker deliberately does not move the chart) plus the Nasdaq / Sector-mix
   overlays when switched on, without duplicates. */
const BENCH_LINES = [["SPY", "showBench", "#8b5cf6"], ["QQQ", "showNdx", "#06b6d4"], ["SECTOR", "showSec", "#f59e0b"]];
function pfBenchLines(a) {
  const out = [];
  for (const [k, flag, color] of BENCH_LINES) {
    const b = (a.benchmarks || {})[k];
    if (STATE[flag] && b && (b.series || []).length >= 2 && !out.some(l => l.key === k)) {
      out.push({ key: k, label: b.label, pts: b.series, color, ret: (b.stats || {}).total_return });
    }
  }
  // A what-if: My Investments' actual record on the same scale (whatif.compare),
  // solid jade, never backfilled before the book's first day.
  const c = wiCmpFor(), pts = c?.status === "ok" ? c.line?.points || [] : [];
  if (pts.length >= 2) {
    out.push({ key: "BOOK", label: "My Investments", pts, color: "var(--origin)", solid: true,
               ret: (pts[pts.length - 1][1] / pts[0][1] - 1) * 100, starts: c.line.mid_chart ? c.line.starts : null });
  }
  return out;
}

function drawPortfolioChart(a, hostEl, legendEl) {
  const series = a.series || {};
  const port = series.portfolio || [];
  if (port.length < 2) { hostEl.innerHTML = `<div class="pf-empty">Not enough data to plot.</div>`; return; }
  const benches = pfBenchLines(a);
  // SMAs arrive computed server-side over a wider window than the period, so
  // each one spans the whole chart (see analytics._WARMUP_YF).
  const smas = SMA_PERIODS.filter(n => STATE.pfSma[n] && ((series.sma || {})[n] || []).length >= 2)
                          .map(n => ({ n, pts: series.sma[n] }));
  const dd = STATE.showDd ? (series.drawdown || []) : [];

  const W = 720, H = 220, padL = 36, padR = 12, padT = 8, padB = 22;
  const plotW = W - padL - padR;
  const t0 = port[0][0], t1 = port[port.length - 1][0];
  const xScale = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
  // The portfolio's bars are approximate, built from the holdings' bars by
  // analytics._portfolio_bars (explained in Settings → About, not here). An
  // old cached payload has none, and the range types then fall back to Line.
  const hasBars = (series.ohlc || []).length >= 2;
  const type = !hasBars && chartTypeUsesRange(CHART_TYPE) ? "line" : CHART_TYPE;
  const allBars = buildBars(port, series.ohlc, series.volume);
  const candleLike = chartTypeUsesRange(type) && type !== "hlc";
  const drawBars = aggregateBars(allBars, candleLike ? Math.floor(plotW / 4) : MAX_CHART_POINTS);
  const volBars = candleLike ? drawBars : aggregateBars(allBars, Math.floor(plotW / 3));
  let lo = Infinity, hi = -Infinity;
  for (const pts of [port, ...benches.map(b => b.pts), ...smas.map(s => s.pts)]) {
    for (const p of pts) { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; }
  }
  if (chartTypeUsesRange(type)) for (const b of drawBars) { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; }
  const pad = (hi - lo) * 0.06 || 1;
  lo -= pad; hi += pad;
  const yScale = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const path = (pts, y = yScale) => pts.map((p, i) => (i ? "L" : "M") + xScale(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1)).join(" ");
  const yTicks = [0, 1, 2, 3, 4].map(i => lo + (hi - lo) * i / 4);
  const xTicks = [0, 1, 2, 3, 4, 5].map(i => t0 + (t1 - t0) * i / 5);
  // Six ticks over 3 years fall about seven months apart, so year-only labels
  // repeat ("2025, 2025"): then every tick says its month too.
  const yearOnly = !["3M", "6M", "YTD", "1Y"].includes(STATE.period)
    && new Set(xTicks.map(t => new Date(t).getFullYear())).size === xTicks.length;
  const fmtT = (ts) => {
    const d = new Date(ts);
    if (STATE.period === "3M" || STATE.period === "6M") return d.toLocaleDateString(undefined, {month: "short", day: "numeric"});
    if (!yearOnly) return d.toLocaleDateString(undefined, {month: "short", year: "2-digit"});
    return d.toLocaleDateString(undefined, {year: "numeric"});
  };
  const col = chartColors();
  const svg = `<svg id="pf-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    ${yTicks.map(v => `<line x1="${padL}" y1="${yScale(v).toFixed(1)}" x2="${W-padR}" y2="${yScale(v).toFixed(1)}" stroke="var(--border)" stroke-width="0.5" stroke-dasharray="2 3"/>
      <text x="${padL-6}" y="${(yScale(v)+3).toFixed(1)}" font-size="10" fill="var(--muted)" text-anchor="end">${v.toFixed(0)}</text>`).join("")}
    ${xTicks.map((t, i) => `<text x="${xScale(t).toFixed(1)}" y="${H-padB+12}" font-size="10" fill="var(--muted)" text-anchor="${tickAnchor(i, xTicks.length)}">${fmtT(t)}</text>`).join("")}
    ${benches.map(b => `<path d="${path(b.pts)}" fill="none" stroke="${b.color}" stroke-width="${b.solid ? 2 : 1.4}"${b.solid ? "" : ' stroke-dasharray="4 3"'} opacity="${b.solid ? 1 : 0.85}"/>`).join("")}
    ${benches.filter(b => b.starts).map(b => { const x = xScale(b.pts[0][0]).toFixed(1); return `<line x1="${x}" x2="${x}" y1="${padT}" y2="${H - padB}" stroke="var(--origin)" stroke-width="1" stroke-dasharray="3 3" opacity="0.8"/><text class="wi-start" x="${(+x + 5).toFixed(1)}" y="${padT + 10}" font-size="10" fill="var(--muted)">My Investments starts ${escapeHtml(fmtDateMD(b.starts + "T12:00"))}</text>`; }).join("")}
    ${smas.map(s => `<path d="${path(s.pts)}" fill="none" stroke="${SMA_COLORS[s.n]}" stroke-width="1.2" opacity="0.9"/>`).join("")}
    ${type === "area"
      ? `<path d="${path(port)} L${xScale(t1).toFixed(1)},${yScale(lo).toFixed(1)} L${xScale(t0).toFixed(1)},${yScale(lo).toFixed(1)} Z" fill="rgba(var(--accent-rgb),0.12)"/>
         <path d="${path(port)}" fill="none" stroke="var(--accent)" stroke-width="2"/>`
      : priceLayerSvg(type, drawBars, port, xScale, yScale, plotW, col)}
    <rect class="pf-sel" id="pf-sel" x="0" y="${padT}" width="0" height="${H-padT-padB}" style="display:none"/>
    <line class="pf-cross" id="pf-cv" x1="0" x2="0" y1="${padT}" y2="${H-padB}"/>
    <line class="pf-cross" id="pf-ch" y1="0" y2="0" x1="${padL}" x2="${W-padR}"/>
    <circle class="pf-dot" id="pf-dot" r="4"/>
    ${benches.map((b, i) => `<circle class="pf-dot" id="pf-dot-${i}" r="3.5" style="fill:${b.color}"/>`).join("")}
    <rect id="pf-overlay" x="${padL}" y="${padT}" width="${W-padL-padR}" height="${H-padT-padB}" fill="transparent" style="cursor:crosshair"/>
  </svg>`;
  let ddSvg = "";
  if (dd.length) {
    const H2 = 80, padT2 = 4, padB2 = 12;
    const minDd = Math.min(...dd.map(p => p[1]));
    const y2 = (v) => padT2 + (1 - (v - minDd) / Math.max(1e-9, -minDd)) * (H2 - padT2 - padB2);
    const area = path(dd, y2) + ` L${xScale(t1).toFixed(1)},${y2(0).toFixed(1)} L${xScale(dd[0][0]).toFixed(1)},${y2(0).toFixed(1)} Z`;
    ddSvg = `<svg class="pf-dd-svg" viewBox="0 0 ${W} ${H2}" preserveAspectRatio="none">
      <line x1="${padL}" y1="${y2(0).toFixed(1)}" x2="${W-padR}" y2="${y2(0).toFixed(1)}" stroke="var(--border)" stroke-width="0.5"/>
      <path d="${area}" fill="rgba(${col.downRgb},0.18)" stroke="${col.down}" stroke-width="1.3"/>
      <text x="${padL-6}" y="${(y2(minDd)+3).toFixed(1)}" font-size="10" fill="var(--muted)" text-anchor="end">${minDd.toFixed(0)}%</text>
      <text x="${padL-6}" y="${(y2(0)+3).toFixed(1)}" font-size="10" fill="var(--muted)" text-anchor="end">0</text>
    </svg>`;
  }
  // Volume strip between the price chart and the drawdown, same x-scale.
  let volSvg = "";
  if (STATE.showVol && volBars.some(b => b.v)) {
    const H3 = 56;
    volSvg = `<svg class="pf-vol-svg" viewBox="0 0 ${W} ${H3}" preserveAspectRatio="none">
      <text x="${padL - 6}" y="10" font-size="10" fill="var(--muted)" text-anchor="end">Vol</text>
      ${volumePaneSvg(volBars, xScale, 2, H3 - 4, plotW, col)}
    </svg>`;
  }
  hostEl.innerHTML = svg + volSvg + ddSvg + `<div class="pf-tt" id="pf-tt"></div><div class="chart-measure" id="pf-measure"></div>`;

  // The Nasdaq / Sector-mix entries are listed under Risk & Return instead.
  const bench = benches.find(b => b.key === "SPY"), bookLine = benches.find(b => b.key === "BOOK");
  legendEl.innerHTML = [
    `<span><i style="background:var(--accent)"></i> ${bookLine ? "What-if, rebalanced" : "Portfolio"}</span>`,
    bookLine && `<span class="lg-origin" data-tip="What My Investments really did, with its own trades and timing (time-weighted, deposits left out)"><i style="background:var(--origin)"></i> My Investments, actual</span>`,
    bench && `<span><i style="background:${bench.color}"></i> ${escapeHtml(bench.label)}</span>`,
    dd.length && `<span><i style="background:var(--neg)"></i> Drawdown</span>`,
    ...smas.map(s => `<span><i style="background:${SMA_COLORS[s.n]}"></i> SMA ${s.n} · daily</span>`),
  ].filter(Boolean).join("");

  const lines = [{ label: "Portfolio", pts: port, dot: $("#pf-dot") },
                 ...benches.map((b, i) => ({ label: b.label, pts: b.pts, dot: $(`#pf-dot-${i}`) }))];
  const common = { svg: $("#pf-svg"), overlay: $("#pf-overlay"), geom: { W, padL, padR, t0, t1, xScale, yScale }, lines };
  const tipBars = chartTypeUsesRange(type) ? drawBars : volBars;
  const ccy = a.display_ccy || FX_QUOTE;
  attachChartHover({
    ...common, tt: $("#pf-tt"), cv: $("#pf-cv"), ch: $("#pf-ch"),
    head: (p) => hasBars ? barTipRows(barAtTime(tipBars, p[0]), type,
                                      (v) => v.toFixed(2), (v) => fmtCompactMoney(v, ccy)) : "",
  });
  attachRangeBrush({ ...common, selRect: $("#pf-sel"), badge: $("#pf-measure") });
}
