"use strict";

/* --- Trackpad discipline ---------------------------------------------------
   At 100% zoom a two-finger horizontal swipe has nowhere useful to go — it
   just drifts the page sideways and rubber-bands, which makes a dense
   dashboard feel loose. Suppress it.

   The gates below are all deliberate, in order:
     - ctrlKey    a desktop-Chrome trackpad PINCH arrives as a wheel event with
                  ctrlKey=true. Pinch-to-zoom stays working, so hand it back to
                  the browser untouched.
     - zoomed in  once the user HAS pinch-zoomed, two-finger pan is the only way
                  to reach the rest of the page. Get out of the way entirely.
                  This is why the check is on visualViewport.scale rather than a
                  blanket block.
     - shiftKey   the deliberate escape hatch: Chrome already maps
                  shift+vertical-wheel to horizontal scroll inside the nearest
                  horizontal scroller, so this is how off-screen columns in a
                  wide .table-wrap are reached when "Fit to screen" is off. We
                  just have to not eat it.
     - |dx|<=|dy| vertical intent. Hijacking diagonal-ish scrolls would make
                  ordinary vertical scrolling feel sticky.

   The listener MUST be registered { passive: false }: Chrome defaults
   root-level wheel listeners to passive, where preventDefault() is a silent
   no-op. */
function isPinchZoomed() {
  const vv = window.visualViewport;
  return !!vv && vv.scale > 1.01;
}

window.addEventListener("wheel", (e) => {
  if (e.ctrlKey) return;
  if (isPinchZoomed()) return;
  if (e.shiftKey) return;
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  e.preventDefault();
}, { passive: false });

/* --- News & Sentiment panel --- */
$("#news-btn").onclick = () => {
  const willOpen = $("#news-panel").classList.contains("hidden");
  showPage(willOpen ? "news" : "table");
  if (willOpen) loadNewsSentiment();
};
$("#ns-diag-toggle").onclick = (e) => {
  // The Methodology button lives inside the toggle header — let it handle its
  // own click without also collapsing/expanding the body.
  if (e.target.closest("#ns-methodology-btn")) return;
  toggleTrackRecord();
};
$("#ns-methodology-btn").onclick = (e) => { e.stopPropagation(); openMethodology(); };
$("#methodology-bg").addEventListener("click", (e) => { if (e.target.id === "methodology-bg") closeMethodology(); });

/* Panel-local state. Sentiment dicts are the two-engine backend shape
 * {news, market, divergence, article_count, assessed_at}; articles come from
 * the cache-only tape route and carry lens / llm_score / fact once the News
 * read has scored them. */
const NS = {
  market: null,
  sentiment: {},
  articles: [],
  status: null,
  filterSym: "",
  filterLens: "",
  tapeTiers: new Set(),  // News-score tier filter for the flash tape (empty = all)
  sortKey: "news",       // constituent-table sort column
  sortDir: -1,           // 1 asc, -1 desc
  expanded: null,        // symbol whose brief row is expanded in the table
  // Analysis window: how far back the News read reaches. Persisted per user.
  lookbackDays: (() => {
    const v = parseInt(localStorage.getItem("ns_lookback") || "7", 10);
    return [3, 7, 14, 30].includes(v) ? v : 7;
  })(),
  tlSym: "",         // timeline ticker filter ("" = all)
  tlPeriod: "1W",    // timeline window
  tlTiers: new Set(),  // timeline tier filter (empty = all), independent of the tape
};

/* Lookback control wiring — active pill + persistence + an INSTANT re-score.
 *
 * Changing the window posts to /api/news-rescore, which re-aggregates the
 * already-read headlines into lens scores under the new window's recency tau:
 * no network, no LLM, ~10ms. The Market read is carried unchanged — it is
 * defined on the 7-day window its model was trained on.
 *
 * The honest part: news is cached per window, so widening can only re-weight
 * evidence some earlier fetch actually pulled. Narrowing is exact. The
 * response's `coverage` says which case you're in and #ns-cov-hint reports it. */
(() => {
  const box = $("#ns-lookback");
  if (!box) return;
  const sync = () => box.querySelectorAll("button[data-days]").forEach(b =>
    b.classList.toggle("active", parseInt(b.dataset.days, 10) === NS.lookbackDays));
  box.querySelectorAll("button[data-days]").forEach(b => {
    b.onclick = () => {
      NS.lookbackDays = parseInt(b.dataset.days, 10);
      localStorage.setItem("ns_lookback", String(NS.lookbackDays));
      sync();
      renderNsTimeline();
      nsRescoreWindow();
    };
  });
  sync();
})();

async function nsRescoreWindow() {
  const symbols = nsSymbols();
  const hint = $("#ns-cov-hint");
  if (!symbols.length) { if (hint) hint.hidden = true; return; }
  try {
    const r = await fetch("/api/news-rescore", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({symbols, days: NS.lookbackDays}),
    });
    const j = await r.json();
    if (!r.ok || !j.sentiment) return;
    // Assign nulls too: a ticker with no read headlines inside the NEW window
    // genuinely has no News read for it, and keeping the previous window's
    // would show a 30D read under a 3D pill.
    for (const [sym, s] of Object.entries(j.sentiment)) {
      NS.sentiment[sym] = s || null;
    }
    if (j.market) NS.market = j.market;
    renderNewsPanel(symbols);
    patchRowSentiment(NS.sentiment);
    if (hint) {
      const short = Object.entries(j.coverage || {})
        .filter(([, c]) => c.truncated_by_fetch).map(([s]) => s);
      if (short.length) {
        hint.hidden = false;
        hint.textContent = `${NS.lookbackDays}D read from a narrower cache for `
          + `${short.length} ticker${short.length > 1 ? "s" : ""} — Refresh to fetch the full window`;
        hint.title = short.join(", ");
      } else {
        hint.hidden = true;
      }
    }
  } catch { /* the panel keeps whatever it had */ }
}

function nsSymbols() { return DATA.map(r => r.symbol).filter(Boolean); }

/* Everything here is a cache read — opening the tab never spends NIM quota.
 * Reads are produced by the refresh job only. */
async function loadNewsSentiment() {
  const symbols = nsSymbols();
  const q = encodeURIComponent(symbols.join(","));
  const days = NS.lookbackDays;
  const [mktRes, pfRes, tapeRes] = await Promise.allSettled([
    fetch(`/api/news-market?days=${days}`).then(r => r.json()),
    symbols.length ? fetch(`/api/news-sentiment?symbols=${q}&days=${days}`).then(r => r.json())
                   : Promise.resolve(null),
    symbols.length ? fetch(`/api/news-tape?symbols=${q}`).then(r => r.json())
                   : Promise.resolve(null),
  ]);
  if (mktRes.status === "fulfilled") {
    NS.market = mktRes.value.sentiment || null;
    NS.status = mktRes.value.status || NS.status;
  }
  if (pfRes.status === "fulfilled" && pfRes.value) {
    NS.sentiment = pfRes.value.sentiment || {};
    NS.status = pfRes.value.status || NS.status;
  }
  if (tapeRes.status === "fulfilled" && tapeRes.value) {
    NS.articles = tapeRes.value.articles || [];
  }
  renderNewsPanel(symbols);
  if (Object.keys(NS.sentiment).length) patchRowSentiment(NS.sentiment);
}

function nsRefreshContext(symbols) {
  /* Context shipped to the backend: row numbers feed the brief's QUANT
   * CONTEXT (and today's move the "sold the news" divergence check); betas
   * ride into the history record for the Track record's idio returns;
   * weights drive the staged order, biggest positions first. */
  const weights = weightsForMode(STATE.mode) || {};
  const betas = {}, rows = {};
  for (const r of DATA) {
    if (!r.symbol) continue;
    if (r.beta != null) betas[r.symbol] = r.beta;
    rows[r.symbol] = {
      name: r.name ?? null,
      price: r.price ?? null,
      pct_1d: r.pct_1d ?? null,
      pct_1w: r.pct_1w ?? null,
      pct_ytd: r.pct_ytd ?? null,
      delta_ath: r.delta_ath ?? null,
    };
  }
  return {weights, betas, rows, lookback_days: NS.lookbackDays};
}

/* ---- News refresh progress modal ---------------------------------------
 * One job row per constituent + the market. Each bar fills through the
 * backend stage events (start → fetch → pass1 → pass2 → market → aggregate);
 * two rows animate at once because the refresh runs a 2-worker pool, and each
 * row's two LLM passes run concurrently. */
const NS_PROG_STAGE = {
  queued:    { frac: 0.00, txt: "queued" },
  start:     { frac: 0.05, txt: "starting…" },
  fetch:     { frac: 0.25, txt: "fetched news…" },
  pass1:     { frac: 0.50, txt: "reading (pass 1)…" },
  pass2:     { frac: 0.75, txt: "reading (pass 2)…" },
  market:    { frac: 0.85, txt: "Market read…" },
  aggregate: { frac: 0.95, txt: "aggregating…" },
};

function updateNsProgCount() {
  const c = $("#ns-prog-count");
  if (c && NS.prog) c.textContent = `${NS.prog.done}/${NS.prog.total}`;
}

function openNsProgress(plan) {
  const bg = $("#ns-prog-bg");
  const list = $("#ns-prog-jobs");
  if (!bg || !list) return;
  // Cancel any pending auto-close from a previous refresh — otherwise its
  // 900ms timer could fire and hide the modal this new refresh just opened
  // (the Refresh button re-enables before that timer elapses).
  clearTimeout(NS.progCloseTimer);
  NS.prog = { jobs: new Map(), total: 0, done: 0, error: false };
  list.innerHTML = "";
  const add = (id, label) => {
    const row = document.createElement("div");
    row.className = "ns-prog-job";
    row.innerHTML =
      `<span class="ns-prog-sym"></span>` +
      `<span class="ns-prog-track"><span class="ns-prog-fill"></span></span>` +
      `<span class="ns-prog-status">queued</span>`;
    row.querySelector(".ns-prog-sym").textContent = label;
    list.appendChild(row);
    NS.prog.jobs.set(id, {
      label, frac: 0, done: false, el: row,
      fill: row.querySelector(".ns-prog-fill"),
      status: row.querySelector(".ns-prog-status"),
    });
  };
  if (plan.market) add("__market__", "Market");
  (plan.symbols || []).forEach(s => add(s, s));
  NS.prog.total = NS.prog.jobs.size;
  updateNsProgCount();
  const foot = $("#ns-prog-foot");
  if (foot) {
    // Clear a previous run's error styling — otherwise a failed refresh
    // permanently reddens every subsequent refresh's footer.
    foot.classList.remove("ns-prog-err");
    foot.textContent = `Window ${plan.days || NS.lookbackDays}d · 2 workers in parallel`;
  }
  showOverlay(bg);
  if (!bg.dataset.wired) {  // backdrop-click close, attached once
    bg.addEventListener("click", e => { if (e.target === bg) closeNsProgress(); });
    bg.dataset.wired = "1";
  }
}

function updateNsProgressJob(id, patch) {
  if (!NS.prog) return;
  const job = NS.prog.jobs.get(id);
  if (!job) return;
  if (patch.stage) {
    const st = NS_PROG_STAGE[patch.stage];
    if (st) {
      job.frac = Math.max(job.frac, patch.frac != null ? patch.frac : st.frac);
      job.status.textContent = st.txt;
    }
    if (!job.done) job.el.classList.add("active");
  }
  if (patch.done && !job.done) {
    job.done = true;
    job.frac = 1;
    job.el.classList.remove("active");
    job.el.classList.add("done");
    const n = patch.sentiment && patch.sentiment.news;
    const m = patch.sentiment && patch.sentiment.market;
    if (patch.state === "failed") {
      // The LLM produced nothing: say so, even when a previous read is kept.
      job.el.classList.add("failed");
      job.status.textContent = "News read failed" + (m ? ` · Market ${NS_LABELS[m.tier] || "—"}` : "");
    } else if (n && n.tier) {
      job.fill.style.background = NS_COLORS[n.tier];
      job.status.textContent = `News ${NS_LABELS[n.tier]}`
        + (m ? ` · Market ${NS_LABELS[m.tier] || "—"}` : "");
    } else if (n) {
      job.status.textContent = "nothing about it";
    } else {
      job.el.classList.add("empty");
      job.status.textContent = "no news";
    }
    NS.prog.done += 1;
    updateNsProgCount();
  }
  job.fill.style.width = (job.frac * 100).toFixed(1) + "%";
}

function closeNsProgress() {
  const bg = $("#ns-prog-bg");
  if (hideOverlay(bg)) bg.hidden = true;
}
