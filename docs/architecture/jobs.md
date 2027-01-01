# Background jobs and the log console

[← CLAUDE.md](../../CLAUDE.md) · part of the engineering notes; `§N` references name the original CLAUDE.md sections (map in CLAUDE.md).

Sections: §16 (`logbuf.py`), §17 (`jobs.py`).

## 16. `logbuf.py` — the backend console (Settings → Logs)

The entire backend logs via bare `print()` (30+ call sites in news_sentiment,
ml_sentiment, server). In browser mode those land in the launching terminal. In
**desktop mode they land nowhere**: the `.app` has no terminal, and
`desktop.py`'s `_setup_logging()` redirects the `logging` module, not
`sys.stdout`. That is how the ML model stayed dead for weeks — the one line
explaining why was written to a file descriptor no human could read (§4).

`logbuf.install()` (called from `server.start_server()`, idempotent) wraps
`sys.stdout`/`sys.stderr` in a write-through tee that also appends whole lines
to a `deque(maxlen=4000)` of `{seq, ts, stream, text, http}`. Every existing
`print()` is captured with **zero edits to the call sites** — do not "clean this
up" by converting them to `logging` without keeping the tee, or desktop-mode
output goes dark again.

- `seq` is monotonic and never reset. `read(since, limit)` returns only newer
  lines plus `dropped`, so the UI can show a "lines dropped" marker instead of
  silently skipping output.
- `http` tags `server.py`'s per-request log lines. The frontend hides them by
  default — one per request drowns everything else.
- Writes still reach the real stream, so the terminal and the launcher log file
  behave exactly as before. This is purely additive.
- The frontend polls `/api/logs?since=` every 1.5s **only while the Logs pane is
  open** (`stopLogPolling` clears the timer in `closeSettings`). Autoscroll
  pauses itself when the user scrolls up and resumes at the bottom.

## 17. `jobs.py` — background refresh jobs (v1.11.0)

Refreshing used to be two disconnected, blocking buttons (`#refresh` for
quotes, `#ns-refresh` for news). Nothing survived a tab switch, nothing was
cancellable, and there was no way to refresh the whole account. Now there is
**one Refresh control** in the topbar:

| Gesture | Scope | Blocking |
|---|---|---|
| Click, or `R` | Current portfolio: quotes → then News read + Market read | No |
| Long-press ≥600 ms → confirm, or `Shift+R` | **Every** saved portfolio | No |

There is no separate news refresh button or route — news is a phase of the job.

**On My Investments** (Phase 3) the same button and `R` refresh **the book
only**: the page posts `{view: "__investments__", phases: ["book"]}`
(`jobs.BOOK_VIEW`), and `_run_book_phase` calls
`investments.refresh_market`, which fetches the book's as-traded closes,
dividends, splits, FX and SPY four symbols at a time. Progress uses the
`quotes_*` counts ("Prices n/m" on the chip), `job.cancel` is checked
between chunks, nothing is saved (no `view_saved`, the book file is
untouched), and there is no news phase. A long-press there is a plain book
refresh. It is still a job, so single-flight holds: a research refresh and a
book refresh share Yahoo and never run at once (409, the page attaches). On
`done` the client reloads the page payload (`invLoad`) and skips the
research reload (`rfFinish` checks `touchedViews` for the book view).

### Four rules that are load-bearing

1. **Single-flight.** `submit()` rejects a second concurrent job with `409` and
   the client attaches to the running one; only the long-press path (behind its
   confirm dialog) may `on_conflict: "supersede"`. This is correctness, not
   politeness: the Finnhub/NIM limiters are process-global, so two jobs spend
   each other's budget, and `_refresh_symbol_sentiment`'s `_cache_take` /
   restore-on-failure pair races destructively — A takes the entry, B takes
   nothing, A fails and restores the STALE value over B's fresh one.
   Single-flight is also what makes the single global
   `helpers._RATE_OBSERVER` unambiguous; **relaxing it requires a context-local
   binding propagated into every pool worker.**
   The conflict check and the `_CURRENT` assignment are **one atomic step under
   `_REG_LOCK`** — reading `current()` outside it was a TOCTOU that let two
   simultaneous POSTs both start (10 of 80 trials on a `ThreadingHTTPServer`,
   which a double-click or a second tab reaches). `_CURRENT` then named only
   one, so the other was invisible to `current()`: uncancellable from the UI,
   and billing its rate waits to the wrong job. `request_cancel` on a
   superseded job is called **after** the lock is released — the stated lock
   order is registry → job condvar, never held while emitting.
2. **A dead client is not a cancel.** The stream handler returns on BrokenPipe
   and never touches `job.cancel`. Only the chip's × cancels. (The old news
   route did the opposite: it silenced writes while the work — and the API
   quota — carried on unattended.)
3. **Cancel actually stops work.** Queued items are de-queued by
   `pool.shutdown(wait=False, cancel_futures=True)` — **never** use a `with`
   block for these pools, `__exit__` joins everything. In-flight work checks a
   duck-typed `cancel` token (`.is_set()`, so `news_sentiment` never imports
   `jobs`) at five points, including the two sleep gates —
   `helpers._RateLimiter.acquire` and `_wait_for_circuit_breaker`, which can
   hold for 65 s and would otherwise make "cancelled" a lie for a full minute.
   `helpers.Cancelled` (aliased `news_sentiment.RefreshCancelled`) is **control
   flow, not failure** — `jobs._run` catches it separately, and a bare
   `except Exception` around it reports a user cancel as "Refresh failed".
4. **Counts are server-authoritative.** Every frame in `Job._COUNTED` carries
   the job's cumulative counts and the client *assigns* them. A `phase` frame's
   `total` is per-view and the server has already folded it in; accumulating
   client-side double-counted (the chip read "Quotes 4/8" for a 4-symbol
   portfolio).
5. **Both totals are planned before any frame exists** (v1.11.1).
   `_plan_totals(job)` runs in `submit()` — *before* the `queued` emit and
   before the worker thread, so the earliest frame and the reattach snapshot
   both carry a whole-job denominator. Each phase then **reconciles** its own
   figure (`Job.set_count`, never `bump`): quotes swaps each view's estimate for
   its real count and re-derives `actual-where-known + planned-for-the-rest`;
   news assigns the exact `len(symbols) + 1`. Every skip path — no
   `news_sentiment`, no symbols, cancelled, a view that emitted no `start` —
   must **release its reservation**, or the bar can never reach 100%.
   `_parse_entries` is shared by the planner and the quotes phase and must stay
   that way; if they disagree the denominator visibly corrects on the first
   item, which is the whole thing this removes. Why it matters: `news_total`
   used to be bumped at the news phase's start, so the client's denominator was
   quotes-only until then and the bar filled completely and then rewound by
   half (once per portfolio on an all-scope run). `rfRender` also clamps the
   painted percentage monotonically (`REFRESH.pct`, reset in `rfStart`/
   `rfReset`) so a late upward correction can't walk it backwards.

### Background jobs (Phase 9, `notify.py`)

The monthly long-history pass is a job too (`phases=["longrun"]`, `long_run.py`,
`context={"background": True}`): hidden from the chip, superseded by the owner's
Refresh, and the scheduler only submits when nothing else is running, so it runs
after everything else. Its own limits: four symbols a request, a pause between,
`retry=False`, two silent chunks end the pass for an hour.

The Events view's pass is a job too (`phases=["events"]`, `event_study.py`, P6):
hidden, superseded by the owner's Refresh, started only when nothing else runs. It
recomputes the held companies' event numbers (every 3 hours) and writes the notes
(Finnhub headlines, one NIM "why" each), paced and capped per pass; a failed call is
never stored, so the next pass asks again.

The notification scheduler's pass is a job too (`phases=["watch"]`,
`context={"background": True}` → `Job.background`), so it is single-flight
with every refresh: they share Yahoo and the page. Three rules: the
scheduler never supersedes anything (a 409 means "try next minute"); **a
refresh the owner asks for supersedes a background pass** automatically in
`submit()`; and `GET /api/refresh-job/current` hides a background job, so
the topbar chip never attaches to it. It saves nothing: the page saves its
own last good page as on any request, and a degraded page sends nothing.

### Automatic updates (`auto_refresh.py`, 2027-01-01)

The owner's rules, and Settings → Automatic updates says them in the same words.
Two hidden jobs, one scheduler (`tick`, every minute, off under `CONVEXITY_LONGRUN=0`
or with the `auto_refresh` preference):

- **`daily`: everything.** A day starts at 6:00 local. Due once a day when nobody has
  touched the page for 5 minutes (`POST /api/activity`, sent by the page at most every
  30 s; a server start counts as a touch). There is no separate 6:00 timer: an app left
  open is idle at 6:00. **A tick more than 3 minutes late means the laptop slept**, and
  counts as a touch: otherwise the update would start as the lid opens, with no network.
  Parts run in order: the book's market data, each portfolio (`_run_quotes_phase`), the
  news not read since 6:00. Each finished part is written to `state/auto_refresh.json`,
  so a pass stopped by the owner's Refresh goes on from there. A part Yahoo refused is
  tried again after an hour, three tries a day.
- **`prices`:** `notify.due` over every followed listing (30 minutes in market hours,
  once after each close). `update_rows`' first step only: a split or refused row waits
  for the daily update. It expires the stored closes first, because the half-hour close
  cache is as long as the time between passes.

A background quotes phase uses one worker, and **never saves a portfolio edited, renamed
or deleted since it began** (`_moved_on`): that would undo the change. The page never
attaches to these jobs. `/api/notifications` carries `auto.seq`, which rises with every
save; the page then reads its rows again (`autoSeen`).

### Event stream

`GET /api/refresh-job/<id>/stream?since=<seq>`. Job events carry monotonic
`seq ≥ 1` and are replayed on reconnect; **connection frames (`hello`, `ping`,
`end`) carry `seq: 0` and are never replayed** — advancing the cursor on them
desyncs it. Types: `job`, `phase`, `item`, `item_stage`, `rate_limited` /
`rate_cleared`, `view_saved`, and the terminals `done` / `error` / `job`
{state: cancelled, drained: true}. `item_stage.stage` is
`start|fetch|pass1|pass2|market|aggregate` — `NS_PROG_STAGE` in `app.js` must
match; the per-ticker modal is opt-in behind the status chip. Each news `item`
carries its `outcome` (ok / failed / empty), and the counts include
`news_scored` / `news_failed`; the chip reads "News x/y · n failed". `dropped: true` (the `since` predates the 6000-frame
ring, same contract as `logbuf.read`) ⇒ the client must cold-re-read.
Client state is `REFRESH` + `{id, lastSeq}` in `sessionStorage`, saved per
frame; `GET /api/refresh-job/current` on load is what makes a job survive F5.

### Two save guards (both would silently destroy user data without them)

- **Never save a degraded batch.** `save_view` overwrites `rows` wholesale, and
  Yahoo answers an overloaded batch with `error` rows rather than an exception.
  `>20%` errors (`_MAX_ERROR_FRACTION`) ⇒ skip the save, emit
  `phase {saved: false, reason: "degraded"}`, keep the prior rows.
- **Always `set_last=False`.** A background job must never repoint the
  restore-on-launch target at whatever portfolio it happened to touch.

Also: **all `persistence` writes are atomic now** (`_atomic_write`, tmp file in
the same dir + `os.replace`). They were bare `write_text`, and the readers catch
`JSONDecodeError` and return `{}` — so a truncated write made *every saved
portfolio silently disappear*. Survivable when writes only followed an
interactive build; not with an unattended job and `os._exit(0)` on quit
(`shutdown_server` now calls `jobs.shutdown(1.5)` first).

The all-scope quotes phase runs **one portfolio at a time** with a ~500 ms gap
(5 workers *within* a portfolio) — `warmRecentTabs` established empirically that
concurrent portfolio work makes yfinance return empty frames, i.e. exactly the
degraded rows the guard above would then discard. Symbols shared across views
are fetched once. The news phase runs **once per job** over the union of
symbols, so the market-wide News read is refreshed once, not per portfolio.

### `rescore_window(symbols, days)` — instant News-window change

Changing the window (3/7/14/30D) used to do nothing until the next Refresh. It
now re-aggregates the **already-read cached headlines** (their lens and score)
under the new window's tau: zero network, zero LLM, zero ML inference. The
Market read is carried unchanged — it is defined on its 7-day window. ~10 ms.

**The honest limitation, and it is surfaced rather than hidden.** News is cached
per window (`news|{sym}|{days}`), so *widening cannot conjure articles that were
never fetched* — narrowing is exact, widening re-weights the same evidence.
`coverage[sym].truncated_by_fetch` is derived from **which windows were actually
fetched** (`max(from_windows) < days`), not from how old the newest article is —
a quiet ticker with no week-old news is not a truncated fetch, and an earlier
timestamp heuristic flagged both. `#ns-cov-hint` renders it. The carried-forward
LLM brief is stamped `brief_stale: true`; **never `_history_append`** from a
rescore — it would double-count the day in the Track record and in the Market
read's live-anchor reference.
