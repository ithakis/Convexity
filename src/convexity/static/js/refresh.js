"use strict";

/* ===========================================================================
 * Refresh — one control, one background job
 * ---------------------------------------------------------------------------
 * State machine: idle → quotes → news → done (timestamp) | cancelled | error.
 * Progress renders INSIDE the #refresh button (a thin determinate bar plus the
 * live phase as its label); the per-ticker modal is now opt-in behind the
 * status chip rather than thrown in your face.
 *
 * The job lives on the server (jobs.py), so it survives switching tabs and a
 * full page reload — {id, lastSeq} in sessionStorage plus
 * GET /api/refresh-job/current is all the client needs to reattach. Closing
 * the stream is NOT a cancel; only the chip's × is.
 * ------------------------------------------------------------------------ */
const REFRESH = {
  id: null, lastSeq: 0, scope: null, state: "idle",
  reader: null, abort: null, retry: 0,
  counts: {quotes_done: 0, quotes_total: 0, news_done: 0, news_total: 0,
           news_scored: 0, news_failed: 0},
  newsEnd: null,        // the news phase's end frame: {scored, failed, total, llm_error}
  pct: 0,               // last painted percentage; the bar never walks backwards
  touchedViews: new Set(),
};
const REFRESH_LONG_MS = 600;
const REFRESH_SS_KEY = "refresh_job";
const INV_BOOK_VIEW = "__investments__";  // jobs.BOOK_VIEW: My Investments' refresh

function rfSave() {
  try {
    if (REFRESH.id) sessionStorage.setItem(REFRESH_SS_KEY,
      JSON.stringify({id: REFRESH.id, lastSeq: REFRESH.lastSeq}));
    else sessionStorage.removeItem(REFRESH_SS_KEY);
  } catch { /* private mode */ }
}

function rfRender() {
  const label = $("#rf-label"), bar = $("#rf-bar"), chip = $("#rf-chip");
  const text = $("#rf-chip-text"), btn = $("#refresh");
  const readNews = $("[data-full-read-news]");
  if (readNews) { readNews.textContent = invNewsReadLabel(readNews.dataset.has); readNews.disabled = !!REFRESH.id; }
  if (!label || !bar || !chip) return;
  const c = REFRESH.counts;
  const running = REFRESH.state === "quotes" || REFRESH.state === "news"
                  || REFRESH.state === "book" || REFRESH.state === "queued";
  btn.classList.toggle("running", running);
  if (!running) {
    bar.style.width = "0%";
    chip.hidden = true;
    label.textContent = REFRESH.state === "cancelled" ? "Cancelled"
                      : REFRESH.state === "error" ? "Failed" : "Refresh";
    return;
  }
  // ONE bar across both phases. The server plans both denominators before the
  // first item runs (jobs._plan_totals), so news is part of the total from 0% —
  // it used to only appear once quotes finished, which made the bar fill
  // completely and then rewind by half. The clamp below covers the remaining
  // case: a planned total corrected upward mid-run would otherwise walk the
  // bar back a few pixels, and this bar must only ever move forward.
  const qTot = Math.max(1, c.quotes_total), nTot = Math.max(0, c.news_total);
  const total = qTot + nTot;
  const done = Math.min(c.quotes_done, qTot) + Math.min(c.news_done, nTot);
  const pct = Math.max(REFRESH.pct, Math.round((done / Math.max(1, total)) * 100));
  REFRESH.pct = pct;
  bar.style.width = `${pct}%`;
  label.textContent = REFRESH.state === "news" ? "News…" : REFRESH.state === "book" ? "Prices…"
                    : REFRESH.state === "quotes" ? "Quotes…" : "Starting…";
  $("#rf-chip-pct").textContent = `${pct}%`;
  const parts = [""];  // leads with the separator after the percentage
  if (c.quotes_total) parts.push(`${REFRESH.state === "book" ? "Prices" : "Quotes"} ${Math.min(c.quotes_done, c.quotes_total)}/${c.quotes_total}`);
  if (c.news_total) {
    parts.push(`News ${Math.min(c.news_done, c.news_total)}/${c.news_total}`
      + (c.news_failed ? ` · ${c.news_failed} failed` : ""));
  }
  text.textContent = parts.join(" · ");
  chip.hidden = false;
}

function rfReset(state) {
  REFRESH.state = state;
  REFRESH.id = null;
  REFRESH.bookOf = null;
  REFRESH.lastSeq = 0;
  REFRESH.pct = 0;        // or the next run's monotone clamp starts where this one ended
  REFRESH.reader = null;
  if (REFRESH.abort) { try { REFRESH.abort.abort(); } catch (_) {} REFRESH.abort = null; }
  rfSave();
  rfRender();
}

/* Attach (or reattach) to a job's event stream.
 *
 * `since` is the client's cursor. Only frames with seq > 0 advance it —
 * hello/ping/end are connection frames and are never replayed, so counting
 * them would desync the cursor and create phantom gaps on reconnect. */
async function rfAttach(jobId, since) {
  REFRESH.id = jobId;
  REFRESH.lastSeq = since || 0;
  rfSave();
  while (REFRESH.id === jobId) {
    REFRESH.abort = new AbortController();
    let clean = false;
    try {
      const r = await fetch(`/api/refresh-job/${jobId}/stream?since=${REFRESH.lastSeq}`,
                            {signal: REFRESH.abort.signal});
      // 404 means the job is GONE, not that the connection failed — the server
      // was restarted mid-refresh, or the job aged out of the 15-minute
      // retention. Retrying can never succeed, and retrying forever left
      // REFRESH.id set, which wedged the button permanently: rfStart() bails on
      // `if (REFRESH.id)`, so Refresh stayed dead for the life of the page.
      if (r.status === 404 || r.status === 410) { rfReset("idle"); return; }
      if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buf += dec.decode(value, {stream: true});
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          let msg; try { msg = JSON.parse(line); } catch { continue; }
          if (msg.type === "end") { clean = true; break; }
          rfHandle(msg);
        }
        if (clean) break;
      }
      REFRESH.retry = 0;
      if (clean) return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
    if (REFRESH.id !== jobId) return;
    // Reconnect with backoff at the stored cursor. Never after a clean `end`.
    REFRESH.retry = Math.min(REFRESH.retry + 1, 4);
    await new Promise(res => setTimeout(res, Math.min(5000, 250 * 2 ** REFRESH.retry)));
  }
}

function rfHandle(msg) {
  if (msg.seq) {
    // Only seq > 0 advances the cursor: hello/ping/end are connection frames
    // and are never replayed, so counting them would desync it.
    REFRESH.lastSeq = Math.max(REFRESH.lastSeq, msg.seq);
    rfSave();      // persist per frame, or a reload resumes from seq 0
  }
  // Counts are ASSIGNED from the server, never accumulated here. A `phase`
  // frame's `total` is per-view and the server has already folded it into the
  // job's cumulative counts; adding it again double-counted (the chip read
  // "Quotes 4/8" for a 4-symbol portfolio).
  if (msg.counts) REFRESH.counts = msg.counts;
  switch (msg.type) {
    case "hello":
      if (msg.job) {
        REFRESH.scope = msg.job.scope;
        REFRESH.bookOf = msg.job.views?.some(v => v === BOOK_KEY || v === INV_BOOK_VIEW) ? msg.job.book_id : null;
        if (msg.job.counts) REFRESH.counts = msg.job.counts;
        REFRESH.state = msg.job.phase || msg.job.state;
      }
      if (msg.dropped) {
        // The replay would have a hole, so nothing local can be trusted —
        // re-read cold instead of stitching a partial history together.
        toast("Reconnected mid-refresh — reloading from the server.");
        loadViews().then(() => { if (STATE.activeView) activateTab(STATE.activeView); });
      }
      break;
    case "job":
      REFRESH.state = msg.state === "running" ? (REFRESH.state || "quotes") : msg.state;
      // `cancelled` with drained:true is the TERMINAL frame for the cancel
      // path (the earlier `cancelled` frame is the instant acknowledgement,
      // emitted before the workers unwind). Without finishing here the client
      // kept REFRESH.id set and sessionStorage populated, so the next page
      // load would try to reattach to a job that had already ended.
      if (msg.state === "cancelled") { rfFinish("cancelled"); return; }
      break;
    case "phase":
      if (msg.state === "start") REFRESH.state = msg.phase;
      if (msg.view === INV_BOOK_VIEW) REFRESH.touchedViews.add(msg.view);
      if (msg.state === "end" && msg.phase === "news") REFRESH.newsEnd = msg;
      if (msg.state === "end" && msg.view) REFRESH.touchedViews.add(msg.view);
      if (msg.state === "end" && msg.reason === "degraded") {
        REFRESH.degraded = true;
        toast(`${msg.view === BOOK_KEY ? "Your holdings" : msg.view}: ${msg.failed} of ${msg.ok + msg.failed} symbols failed — kept the previous data.`);
      }
      break;
    case "prices":
      if (rfViewIsActive(msg.view) && !BUILD_STREAMING) { patchPrices(msg.rows); rfScheduleRender(); }
      break;
    case "item":
      if (msg.phase === "quotes") {
        // Live row patch, but only for the portfolio actually on screen — and
        // not while build() is repopulating DATA, possibly from different
        // entries: a job row for a symbol the user just removed would be
        // re-inserted and then saved alongside the new list (see BUILD_GEN).
        if (rfViewIsActive(msg.view) && msg.row && msg.row.symbol && !BUILD_STREAMING) rfPatchRow(msg.row);
      } else {
        if (msg.symbol === "__market__") {
          if (msg.sentiment) { NS.market = msg.sentiment; renderMarketSentiment(); }
        } else if (msg.sentiment && nsSymbols().includes(msg.symbol)) {
          NS.sentiment[msg.symbol] = msg.sentiment;
          patchRowSentiment({[msg.symbol]: msg.sentiment});
          renderNsSignal(nsSymbols());
        }
        updateNsProgressJob(msg.symbol, {done: true, sentiment: msg.sentiment,
                                         state: msg.state});
      }
      break;
    case "item_stage":
      updateNsProgressJob(msg.symbol, {stage: msg.stage, frac: msg.frac});
      break;
    case "rate_limited": {
      const who = msg.provider || "provider";
      const secs = msg.retry_in_s ? ` — retrying in ${Math.round(msg.retry_in_s)}s` : "";
      $("#rf-chip-text").textContent = ` · waiting on ${who} rate limit${secs}`;
      return;                      // don't let rfRender overwrite the notice
    }
    case "view_saved":
      VIEWS[msg.view] = Object.assign(VIEWS[msg.view] || {}, {
        saved_at: msg.saved_at, row_count: msg.rows, stale: false,
      });
      renderTabs();
      break;
    case "cancelled":
      // Instant acknowledgement only — the terminal frame is the `job`
      // {state: cancelled, drained: true} that follows once workers unwind.
      REFRESH.state = "cancelled";
      break;
    case "done":
      REFRESH.counts = msg.counts || REFRESH.counts;
      rfFinish("done");
      return;
    case "error":
      toast("Refresh failed: " + (msg.error || "unknown"));
      rfFinish("error");
      return;
  }
  rfRender();
}

function rfViewIsActive(view) {
  // A job on the book reports for the portfolio it started on.
  if (view === BOOK_KEY && REFRESH.bookOf && REFRESH.bookOf !== BOOKS.active) return false;
  return !view || view === STATE.activeView
      || (view === AD_HOC_KEY && STATE.activeView === AD_HOC_KEY);
}

/* In-place row swap. Rebuilding DATA wholesale would lose the user's sort and
   scroll position mid-refresh, which is exactly what a background job is
   supposed to avoid. */
function rfPatchRow(row) {
  upsertDataRow(row);
  rfScheduleRender();
}
let _rfRenderRAF = 0;
function rfScheduleRender() {
  if (_rfRenderRAF) return;
  _rfRenderRAF = requestAnimationFrame(() => { _rfRenderRAF = 0; render(); });
}

async function rfFinish(state) {
  const touched = new Set(REFRESH.touchedViews);
  rfReset(state);
  closeNsProgress();
  if (touched.has(INV_BOOK_VIEW)) {
    // My Investments' refresh fetched the book's market data only: reload
    // the page payload; the research tabs were never touched.
    REFRESH.touchedViews.clear();
    if (state === "done") {
      invLoad();
      // Its Portfolio-tab mirror got new rows and prices: re-price the
      // model columns (nothing else re-requests them on this path).
      if (STATE.activeView === INV_BOOK_VIEW) requestModelPrices();
    }
    return;
  }
  if (state === "cancelled") {
    // A cancelled phase never saves, so there's nothing on disk to re-read.
    // Any views that DID complete before the cancel were saved and are
    // reloaded below like a normal finish.
    if (touched.size) await loadViews();
    REFRESH.touchedViews.clear();
    renderEditorMeta();
    if (document.body.dataset.page === "investments") invLoad();  // the reads it finished were kept
    return;
  }
  if (state === "done") {
    // A failed News read must never pass silently: the engine once died (a
    // retired model) and refreshes kept serving August's reads for a month.
    // The status bar only says "updated"; a failure raises a toast.
    const ne = REFRESH.newsEnd;
    REFRESH.newsEnd = null;
    // The "News read n/m scored" note was dropped from the status bar at the
    // user's request (v1.19.2); a failure still raises a toast below.
    if (ne && ne.total) {
      const failed = ne.failed || 0, scored = ne.scored || 0;
      if (failed && !scored) {
        toast(`News read failed for every holding${ne.llm_error ? ": " + ne.llm_error : ""}. Previous reads are kept and marked stale.`);
      } else if (failed) {
        toast(`News read: ${scored}/${ne.total} scored, ${failed} failed${ne.llm_error ? " (" + ne.llm_error + ")" : ""}.`);
      }
      checkLlmHealth();
    }
    $("#status").innerHTML = statusHtml(STATE.activeView, new Date());
    // The job wrote rows straight to disk; re-read so tab metadata, analytics
    // and the news tape all reflect what actually landed.
    await loadViews();
    if (STATE.activeView && touched.has(STATE.activeView)) {
      // The live patch only upserts rows: re-read so removed constituents go.
      // A refresh Yahoo mostly refused was not saved: the stamp says so.
      await showSavedRows();
      if (!REFRESH.degraded) toastNotAnswered();
      invalidateAnalyticsForTab(STATE.activeView);
      requestAnalytics({force: true});
    }
    renderEditorMeta();
    await nsReloadTape();
    // The News view's own reading, or a news refresh started before coming here.
    if (document.body.dataset.page === "investments") invLoad();
  }
  REFRESH.touchedViews.clear();
  REFRESH.degraded = false;
}

/* The open portfolio's rows as they are on disk now, and their time. */
async function showSavedRows() {
  const name = STATE.activeView;
  let rows = null;
  try { rows = (await fetch(`/api/views/${encodeURIComponent(name)}`).then(r => r.json())).view?.rows; } catch (e) { /* keep what is shown */ }
  if (name !== STATE.activeView) return;
  if (Array.isArray(rows) && !BUILD_STREAMING) { DATA = rows; render(); }
  const v = VIEWS[name];
  if (v) $("#status").innerHTML = statusHtml(name, v.prices_at || v.saved_at, v.stale);
}

/* Automatic updates (auto_refresh.py) run hidden on the server. The page does
   two things for them: it says when somebody is using it, and it reads again
   what an update saved (notifyPoll brings their status every minute). */
const AUTO = { seq: null, said: 0 };
function autoActive(e) {
  // A redraw under a still pointer also sends a move.
  if (e.type === "pointermove" && !e.movementX && !e.movementY) return;
  if (Date.now() - AUTO.said < 30000) return;
  AUTO.said = Date.now();
  fetch("/api/activity", {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"}).catch(() => {});
}
for (const t of ["pointerdown", "pointermove", "wheel", "keydown"]) document.addEventListener(t, autoActive, {passive: true, capture: true});

async function autoSeen(auto) {
  if (!auto || auto.seq === AUTO.seq) return;
  const first = AUTO.seq === null || auto.seq < AUTO.seq;   // just opened, or the app restarted
  if (!first && (REFRESH.id || BUILD_STREAMING)) return;    // next minute
  AUTO.seq = auto.seq;
  if (first) return;
  const name = STATE.activeView, at = v => `${v?.saved_at}|${v?.prices_at}`, was = at(VIEWS[name]);
  await loadViews();
  renderTabs();
  if (name === STATE.activeView && at(VIEWS[name]) !== was && !refreshNeeded()) {
    await showSavedRows();
    warmNewsSentiment();
    requestAnalytics({replace: true});   // the old figures stay until the new ones are in
  }
  if (document.body.dataset.page === "investments") invLoad();
}

async function nsReloadTape() {
  const syms = nsSymbols();
  if (!syms.length) return;
  try {
    const tape = await fetch(`/api/news-tape?symbols=${encodeURIComponent(syms.join(","))}`)
      .then(r => r.json());
    NS.articles = tape.articles || [];
    renderNewsPanel(syms);
    setNewsUpdatedLabel();
  } catch { /* tape is a nicety; the panel already has sentiment */ }
}

/* Cost dialog for the all-portfolios path. Stating N portfolios / M unique
   symbols (deduplicated — a stock held three times is fetched once) and a real
   call budget beats a generic "are you sure?". */
async function rfConfirmAll() {
  let names = Object.keys(WATCHLISTS || {});
  const uniq = new Set();
  for (const n of names) {
    for (const e of entriesArr(WATCHLISTS[n] || "")) uniq.add(e.toUpperCase());
  }
  if (!names.length) { toast("No saved portfolios to refresh."); return false; }
  const n = uniq.size;
  // ~5 quote workers at ~1s each, then news at 2 workers x ~8s/symbol.
  const mins = Math.max(1, Math.round((n / 5 + (n * 8) / 2) / 60));
  return showConfirm({
    title: "Refresh every saved portfolio?",
    okLabel: "Refresh all",
    body: `<p><b>${names.length}</b> portfolio${names.length > 1 ? "s" : ""} · `
        + `<b>${n}</b> unique symbol${n > 1 ? "s" : ""} (deduplicated across portfolios).</p>`
        + `<p>Roughly <b>${mins} min</b>. Budget: ~${n} Yahoo quote calls, `
        + `~${n * 3} Finnhub calls, ~${(n + 1) * 2} LLM calls.</p>`
        + `<p style="color:var(--muted)">Runs in the background — you can keep working, `
        + `and cancel any time from the status chip.</p>`,
  });
}

async function rfStart(scope, job) {
  if (REFRESH.id) { toast("A refresh is already running."); return; }
  const onBook = !job && document.body.dataset.page === "investments";
  const body = job || (onBook ? {scope: "current", view: INV_BOOK_VIEW, phases: ["book"]}
                              : {scope, days: NS.lookbackDays, phases: ["quotes", "news"]});
  if (onBook || job) {
    // My Investments refreshes the book only, whether pressed or held; a caller's job is complete.
  } else if (scope === "all") {
    if (!await rfConfirmAll()) return;
    body.on_conflict = "supersede";
  } else {
    const view = STATE.activeView || AD_HOC_KEY;
    const entries = ENTRIES || (VIEWS[view] && VIEWS[view].entries) || DATA.map(r => r.symbol).join(", ");
    if (!entries) { toast("Nothing to refresh — add some tickers first."); return; }
    body.view = view;
    body.entries = entries;
    body.context = nsRefreshContext(nsSymbols());
  }
  body.book_id = BOOKS.active;
  REFRESH.counts = {quotes_done: 0, quotes_total: 0, news_done: 0, news_total: 0,
                    news_scored: 0, news_failed: 0};
  REFRESH.newsEnd = null;
  REFRESH.pct = 0;
  REFRESH.state = "queued";
  REFRESH.touchedViews.clear();
  if (onBook) REFRESH.touchedViews.add(INV_BOOK_VIEW);
  rfRender();
  try {
    const r = await fetch("/api/refresh-job", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (r.status === 409 && !j.job_id) {  // for a portfolio no longer showing
      toast("The portfolio showing changed. Press Refresh again.");
      rfReset("error");
      return;
    }
    if (r.status === 409) {
      // Single-flight: attach to the job that IS running rather than starting
      // a second one that would only fight it for the same API budget.
      toast("Already refreshing — showing that job's progress.");
      // Not necessarily a book refresh: its own phase frames say what it is.
      REFRESH.touchedViews.delete(INV_BOOK_VIEW);
      rfAttach(j.job_id, 0);
      return;
    }
    if (!r.ok || !j.job_id) throw new Error(j.error || ("HTTP " + r.status));
    rfAttach(j.job_id, 0);
  } catch (e) {
    toast("Could not start refresh: " + e.message);
    rfReset("error");
  }
}

/* Long-press gesture. Same idiom as setupThemeSwitch: pointer events cover
   mouse and touch, and a `longFired` flag swallows the click that terminates
   the hold so the short-press action can't also run. Releasing before the
   threshold aborts silently — no accidental all-portfolios refresh. */
function setupRefreshControl() {
  const btn = $("#refresh"), hold = $("#rf-hold");
  if (!btn) return;
  let timer = null, longFired = false;
  const startHold = (e) => {
    if (e.button != null && e.button !== 0) return;
    longFired = false;
    hold.classList.add("arming");
    timer = setTimeout(() => {
      timer = null; longFired = true;
      hold.classList.remove("arming");
      rfStart("all");
    }, REFRESH_LONG_MS);
  };
  const endHold = () => {
    hold.classList.remove("arming");
    if (timer) { clearTimeout(timer); timer = null; }
  };
  btn.addEventListener("pointerdown", startHold);
  btn.addEventListener("pointerup", endHold);
  btn.addEventListener("pointerleave", endHold);
  btn.addEventListener("pointercancel", endHold);
  btn.addEventListener("click", (e) => {
    if (longFired) { longFired = false; e.preventDefault(); e.stopPropagation(); return; }
    rfStart("current");
  });

  const chip = $("#rf-chip");
  $("#rf-chip-cancel").onclick = (e) => {
    e.stopPropagation();
    if (REFRESH.id) fetch(`/api/refresh-job/${REFRESH.id}/cancel`, {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"});
  };
  // Clicking the chip body opens the detailed per-ticker view — opt-in now,
  // rather than a modal thrown up on every refresh.
  chip.addEventListener("click", () => {
    if (REFRESH.touchedViews.has(INV_BOOK_VIEW)) return;  // a book refresh has no per-ticker news view
    const onBook = document.body.dataset.page === "investments";  // the News view's own reading
    openNsProgress({market: true, symbols: onBook ? (INV.book?.positions || []).map(p => p.symbol) : nsSymbols(), days: NS.lookbackDays});
  });

  // Reattach after a reload: ask the server what's running, then resume from
  // the cursor we stored. This is what makes the job survive F5, not just a
  // tab switch.
  (async () => {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(REFRESH_SS_KEY) || "null"); } catch { /* */ }
    try {
      const j = await fetch("/api/refresh-job/current").then(r => r.json());
      if (j && j.job) {
        REFRESH.counts = j.job.counts || REFRESH.counts;
        REFRESH.state = j.job.phase || j.job.state;
        rfRender();
        rfAttach(j.job.id, (saved && saved.id === j.job.id) ? saved.lastSeq : 0);
      } else if (saved) {
        try { sessionStorage.removeItem(REFRESH_SS_KEY); } catch { /* */ }
      }
    } catch { /* server not up yet; nothing to reattach to */ }
  })();
}

function renderNewsPanel(symbols) {
  symbols = symbols || nsSymbols();
  renderNsSignal(symbols);
  renderMarketSentiment();
  renderNsMovers();
  renderNsWatch(symbols);
  renderNsTimeline();
  renderNsTape();
  // Keep an open full-screen tape live during a refresh instead of freezing
  // on the article set it was opened with.
  const fsBg = $("#ns-tape-fs-bg");
  if (fsBg && fsBg.classList.contains("show")) renderNsTape({ fullscreen: true });
  renderPortfolioSentiment(symbols);
  setNewsUpdatedLabel(NS.market, NS.sentiment);
}

function latestNewsAssessment(marketSentiment, portfolioSentiment) {
  const stamps = [];
  if (marketSentiment && marketSentiment.assessed_at) stamps.push(marketSentiment.assessed_at);
  for (const value of Object.values(portfolioSentiment || {})) {
    if (value && value.assessed_at) stamps.push(value.assessed_at);
  }
  if (!stamps.length) return null;
  stamps.sort();
  return stamps[stamps.length - 1];
}

function setNewsUpdatedLabel(marketSentiment, portfolioSentiment) {
  const updated = $("#ns-updated");
  if (!updated) return;
  const stamp = latestNewsAssessment(marketSentiment, portfolioSentiment);
  if (!stamp) { updated.textContent = ""; return; }
  const dt = new Date(stamp);
  const time = dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  updated.textContent = `As of ${fmtDateMDY(dt)}, ${time}`;
}

/* Why a card is empty — names the real cause instead of "check API keys". */
function nsKeyDiagnostic(status) {
  if (!status) return "Refresh to read the news.";
  if (!status.finnhub_key_set) return "Finnhub key missing — add it in Settings → API keys.";
  if (!status.nvidia_key_set) return "NVIDIA key missing — add it in Settings → API keys.";
  if (status.llm_ok === false) return `News read unavailable: ${status.llm_error || "unknown"}.`;
  if (status.finnhub_backoff_s > 0) {
    return `Finnhub rate-limited — retry in ~${status.finnhub_backoff_s}s.`;
  }
  return "Refresh to read the news.";
}

/* News-score tier chips (flash tape + timeline) and lens chips (tape). */
const NS_TIER_CHIP_DEFS = [
  ["very_bullish", "Very bullish"], ["bullish", "Bullish"], ["neutral", "Mixed"],
  ["bearish", "Bearish"], ["very_bearish", "Very bearish"],
];
function nsTierChips(activeSet) {
  const allOn = activeSet.size === 0;
  return `<button class="ns-tier-chip ${allOn ? "on" : ""}" data-tier="__all__">All</button>` +
    NS_TIER_CHIP_DEFS.map(([t, lbl]) =>
      `<button class="ns-tier-chip ${activeSet.has(t) ? "on" : ""}" data-tier="${t}" style="--chip:${NS_COLORS[t]}">${lbl}</button>`).join("");
}
function nsWireTierChips(container, activeSet, rerender) {
  container.querySelectorAll(".ns-tier-chip").forEach(btn => {
    btn.onclick = () => {
      const t = btn.dataset.tier;
      if (t === "__all__") activeSet.clear();
      else if (activeSet.has(t)) activeSet.delete(t);
      else activeSet.add(t);
      rerender();
    };
  });
}
/* A headline's own News score, or null if it was never read / not about it. */
function nsArticleScore(a) {
  return a && a.lens && a.lens !== "none" && isFinite(a.llm_score) ? a.llm_score : null;
}
function nsArticleDot(a) {
  if (!a || !a.lens) return `<span class="ns-dot ns-empty" aria-label="not read"></span>`;
  if (a.lens === "none") return `<span class="ns-dot ns-dot-none" aria-label="not about the target"></span>`;
  return nsTierDot(nsNewsTier(a.llm_score));
}
function nsLensTag(a) {
  if (!a || !a.lens) return "";
  return `<span class="ns-lens-tag${a.lens === "none" ? " ns-lens-none" : ""}">${NS_LENS_TAG[a.lens] || a.lens}</span>`;
}
