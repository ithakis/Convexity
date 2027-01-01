# Gotchas

[← CLAUDE.md](../../CLAUDE.md) · part of the engineering notes; `§N` references name the original CLAUDE.md sections (map in CLAUDE.md).

Search this file for the module or function you are about to touch.
Each of these has cost real debugging time; the link goes to the full story.

- **Never run against the user's real data** — every run sets
  `CONVEXITY_HOME` to a temp dir. [running.md](running.md)
- **Validate with the user's real API keys** (standing instruction,
  2026-10-04): a feature that calls Finnhub or NVIDIA NIM is tested live,
  keys passed as env vars from the real `config.json`, never printed. [running.md](running.md)
- **After every change on `distribution`, give the user the sync command**
  (`git pull` + `CONVEXITY_SOURCE=. ./install.sh`). [running.md](running.md)
- **iCloud hides `.venv`** in `~/Documents` — the real venv is `.venv.nosync`
  behind a `.venv` symlink. [running.md](running.md)
- **The installed app is a uv tool, not the checkout** — editing the checkout
  changes nothing the user runs until reinstalled. [running.md](running.md)
- **Saved data first, then Yahoo** (2027-01-01): opening a portfolio paints its
  saved rows before any request (`activateTab`, then `openedTab`), a Refresh never
  blanks the table, and a refused row never replaces a good one.
  [backend.md → Streaming row build](backend.md#streaming-row-build-apiquotes-stream-ndjson) ·
  [frontend.md → Opening a portfolio](frontend.md#opening-a-portfolio-activatetab-openedtab)
- **Call `yahoo.download`, never `yf.download`**: it swaps the session under every
  `.info` call running beside it (401s). Closes are kept on disk, and a top-up that
  disagrees with them refetches the whole history.
  [backend.md → Prices on disk](backend.md#prices-on-disk-and-one-yahoo-session-price_storepy-yahoopy-2027-01-01)
- **One row per symbol, everywhere** — duplicate symbols 500 the analytics.
  [backend.md → Persistence](backend.md#persistence)
- **Yahoo's units are not uniform** — `debtToEquity` and `dividendYield` are
  percent, margins are fractions, LSE prices are pence while caps are pounds, and
  ADR multiples mix currencies. Store one unit at ingestion; compare caps in USD.
  [backend.md → Streaming row build](backend.md#streaming-row-build-apiquotes-stream-ndjson)
- **Company search units live in one registry** (`search.FIELDS`): the
  screener and `.info` disagree (D/E percent in both, ROE percent vs
  fraction), and the screener's market cap is local currency. The LLM may only
  emit registry keys; every AI pick is verified against the symbol pack.
  After any change to the search prompt, rules or model, run
  `scripts/eval_search.py` live (all 22 cases must pass). The AI step is a
  hedged pair (careful ultra-550b vs fast chain head, `_hedged_call`): the
  fast model alone misreads 3-4 cases.
  [backend.md → §6](backend.md#6-symbol-pack--company-search-symbol_dbpy-symbol_buildpy-searchpy)
- **Yahoo's screener serves at most 10,000 results per query** — deeper
  pages silently repeat the last one. Split big queries (`symbol_build.sweep`).
  [backend.md → §6](backend.md#6-symbol-pack--company-search-symbol_dbpy-symbol_buildpy-searchpy)
- **Don't put heavy fetches in `fetch_one`** (the streaming hot path).
  [backend.md → Streaming row build](backend.md#streaming-row-build-apiquotes-stream-ndjson)
- **Request-origin guard** — every frontend POST sends
  `Content-Type: application/json`, no `sendBeacon`, never a `do_OPTIONS`.
  [security.md](security.md#request-origin-guard)
- **Any module that caches an API key needs a `reload_keys()`** hooked into
  `keys.reload_all()`. [news.md](news.md)
- **Two news engines, never blended**; re-run `scripts/benchmark_news_read.py`
  after any prompt or model change (`--model` certifies one); the News read
  is a **chain** of NIM models (`_MODELS`): a 404/410 moves the same call to
  the next, since NIM retires models without notice; train/serve parity (`ml_features.py`,
  `relevance.py`) is the Market read's invariant. [news.md](news.md)
- **A dependency declaration is not a dependency** (`envcheck.py`), lightgbm
  needs Homebrew `libomp`, and the installers resolve from pyproject ranges,
  not `uv.lock`. [news.md](news.md)
- **Topbar single-class CSS overrides lose the cascade** — prefix with
  `.topbar`. **Overlays open/close only through `showOverlay()` /
  `hideOverlay()`.** Settings sections live in `SETTINGS_SECTIONS`; the theme
  control uses `data-theme-opt`, never `data-theme`. **Pages switch only
  through `showPage()`**; research-only blocks carry `.research-only`.
  [frontend.md → Key UI behaviours](frontend.md#key-ui-behaviours-added-in-passes-abc)
- **At most two levels of box** (the user's rule, v1.19): sections are a
  kicker rule + hairlines, never a card inside a card (the portfolio's
  only nested box is the white `.pf-chart-card` on the gray sheet). **Data
  colours stay classic green/red/blue**, never brand-tinted; dark mode is the
  near-black "Ink". **Chart bars are paint
  only** — returns, hover and measure use the exact closes; the portfolio's
  OHLC/volume are approximate and explained in Settings → About, not on the chart.
  [frontend.md → Portfolio panel](frontend.md#portfolio-panel-and-constituents)
- **One trading assumption, shared** (`prefs.json` `rebalance` + `tc_bps`,
  defaults monthly / 10 bps): the portfolio chart's drift engine
  (`analytics._drift`), the optimizer's net-of-cost μ (`frontier._drift_cost`)
  and the Excel export all read it, and it is part of both analytics cache
  keys. Daily at 0 bps must keep reproducing the old constant-mix index.
  [backend.md §4](backend.md), [mpt.md](mpt.md)
- **The MPT cloud and frontier share one feasible set**; re-run
  `pytest tests/test_metrics.py -k cvar_pdip` after any solver edit.
  [mpt.md](mpt.md#the-cloud-and-the-frontier-must-share-one-feasible-set-v1113)
- **Desktop: `--single-process` is load-bearing** (blank window otherwise),
  and `shutdown_server()` must `os._exit(0)`. **The window's profile must stay
  persistent** (Qt 6's default is off-the-record: every launch forgot its
  localStorage); a setting that must never be lost goes to `prefs.json`, not
  localStorage. **A hidden table is never fit** (a render while My Investments
  shows made the Portfolios table tiny).
  [desktop.md → Gotchas](desktop.md#gotchas-discovered-during-implementation)
- **Windows PowerShell 5.1 ≠ pwsh 7** for the installer (native stderr, TLS,
  `[Uri]`). [desktop.md → Gotchas](desktop.md#gotchas-discovered-during-implementation)
- **Refresh jobs are single-flight, a dead client is not a cancel, and a
  degraded batch is never saved.**
  [jobs.md](jobs.md#four-rules-that-are-load-bearing)
- **All backend output goes through `print()` + the `logbuf` tee** — don't
  convert to `logging` without keeping the tee. [jobs.md](jobs.md)
- **After a merge, the new version is not live** until pulled, tagged and
  reinstalled. [ci.md](ci.md#merging-prs-without-leaving-claude-code)
- **The reference pack is data, never code** — allow-listed JSON only, any
  failure ignored and logged; the builder reads its Finnhub key from the
  environment only; the `reference-pack` release must never become "Latest"
  (the installers install `/releases/latest`).
  [news.md](news.md) · [ci.md](ci.md#reference-pack-workflow-githubworkflowsreference-packyml-phase-8)
- **My Investments never shows a real book made-up numbers**: every figure
  comes from replaying the ledger (`ledger.py`); what isn't computed yet is a
  dash. **The book file is never overwritten when malformed**, and every
  change carries `base_rev`. **`__book__` is the Portfolio tab's read-only
  mirror of the book**: the server refuses the name on portfolio write routes.
  [frontend.md → Pages](frontend.md#pages-and-my-investments-showpage-inv) ·
  [backend.md → My Investments](backend.md#my-investments-the-ledger-and-the-book-file-ledgerpy-investmentspy)
- **My Investments values the book with as-traded closes**
  (`_bulk_close(adjusted=False)`: the book books dividends as cash, and Yahoo
  keeps those closes split-adjusted like the ledger's quantities); the SPY
  benchmark stays total return. **Estimated dividends are paid out, never in
  Value or Cash**; a quick-added holding's performance starts at its Since-day
  value. The book is computed in the display currency, each day at its own
  rate (cash from the base-currency replay, holdings' cost from a
  display-currency replay). **The S&P line is one per period and starts at
  your value that day**; it pays out estimated dividends too. The benchmark
  is the owner's pick (`INV_BENCHMARKS`, kept in `prefs.json`), always a
  **fund**, so its adjusted close carries dividends (Yahoo's index lines do
  not). **`_clean`
  keeps only `_FIELDS`**: a new entry flag (like `opening`) must be read from
  the page's fields, or it is silently dropped (2026-10-11).
  [backend.md → My Investments performance](backend.md#my-investments-performance-phase-3-investments_performance)
- **A failed Yahoo split fetch is not "no splits"** (yfinance returns an
  empty frame): the last good list is kept (`state/splits.json`), a failure
  retries in a minute, and a trade-basis holding with no list yet is left out
  of the totals (`splits_pending`), never a "broken" book (2026-10-11).
  [backend.md → My Investments](backend.md#my-investments-the-ledger-and-the-book-file-ledgerpy-investmentspy)
- **My Investments opens on its last good page** (`state/book_cache.json`,
  "Updated hh:mm · refreshing") and computes through `investments.page`
  (one computation per currency, warmed at server start). Never fetch the
  book twice from the frontend: share `INV.loading` (a second request used to
  race the first and discard it). Stand-in candidates use
  `_bulk_close(retry=False)`: the per-symbol retries sleep up to ~5 s each
  (2026-10-12). [backend.md → page speed](backend.md#my-investments-page-speed-2026-10-12)
- **The Attention rail never fetches on the page's path** (Phase 7): its
  inputs (`xray`, `sector`, `fund`) are computed with the page and cached
  with it, rules run at response time on a copy (`with_attention`), event
  dates come from `state/events.json` filled in the background. A dismissed
  item returns only a full step worse; `prune` runs on fresh, healthy pages
  only. [backend.md → Attention rail](backend.md#my-investments-attention-rail-phase-7-attentionpy)
- **The full screen's News view is one square per holding.** It spends no quota itself:
  "Read again" reads when pressed, and `news_watch.py` (a hidden `newsread` job,
  superseded by any refresh, needs both keys, skips funds, one share at a time) reads what
  is over 3 days old. **Any server with real keys and no `CONVEXITY_LONGRUN=0` will
  spend the owner's quota by itself after 5 minutes** (the daily automatic update,
  `auto_refresh.py`, reads the news of every portfolio, not only the book's). The Analysis button opens the Map with
  no animation, the owner's call.
  [frontend.md → Analysis, News](frontend.md#pages-and-my-investments-showpage-inv)
- **Attention's full screen reads the rail, never a second rule set**
  (`evaluate`'s `near`, `limits`, `next`), and its charts and past results come
  from `/api/investments/attention/extras` once it is open, never on the page's
  path. Its Esc handler is capture-phase on purpose (the global pass closes the
  stock window first); it sits at z 85, under what opens over it. A big move
  stays five trading days (`xray.big_days`), not until the next session opens.
  [frontend.md → Attention, full screen](frontend.md#pages-and-my-investments-showpage-inv) ·
  [backend.md → full screen](backend.md#my-investments-attention-full-screen-attention_extras-2026-11-02)
- **Past events never fetch on the page's path, and their causes are never
  guessed** (P6, `event_study.py`): a hidden `events` job (like `longrun`) fills two
  caches shared by every portfolio and keyed by the company's PRIMARY line
  (`state/events_history.json` numbers, `state/event_notes.json` headlines and the
  model's clause), never per book; the rail's Recent events and the Events view
  read them. A big move is 4σ on the primary line, not an earnings session, not a
  market day; the label is code's (CAR(0,+1) in two-day sigmas, cuts 1 and 2.5),
  the size sentence is code's, the model writes only the "why" from a headline the
  code fetched (Finnhub, US line, under a year old) and code checks it (pick,
  words, no hedge, no number outside the headline, direction and tone); a failed NIM or
  Finnhub call is never stored, but headlines that came back are kept and reused, a
  401/403 stops the model until the keys change (`event_study.reload_keys` in
  `keys.reload_all`) and other failures back off 10 min doubling to 6 h. A dividend is
  compared in the currency it was declared in (Yahoo gives a USD dividend of a London
  line in pence): the series that repeats (the line's own, else the US line's), else
  converted to the reporting currency; a quarterly payer needs the last payment and
  the year-ago one to agree. A fund has no big moves; a market day keeps a move only when its
  abnormal z is 4 the same way. [backend.md → past events](backend.md#my-investments-past-events-and-the-market-reaction-event_studypy-p6-2026-11-18) ·
  [frontend.md → Pages](frontend.md#pages-and-my-investments-showpage-inv)
- **Plans are the owner's words, kept beside the book** (Phase 8,
  `state/plans.json`): never overwritten when malformed, untouched holdings
  written back verbatim; levels are quote-unit prices rescaled by later
  splits; an alert's side comes from the server's page, never the request.
  [backend.md → plans](backend.md#my-investments-plans-and-price-alerts-phase-8-attentionpy)
- **Notifications are the rail's answer, sent by a background job**
  (Phase 9, `notify.py`): an item is sent once, only if the rail shows it
  unread and it isn't `notified` at that level (the same full-step rule);
  price alerts stay in-app; the first pass after switching on is a
  baseline. A pass is a `watch` job (single-flight, superseded by the
  owner's Refresh, hidden from the chip), fetches held shares only
  (`cache.prefer_cached`) and a degraded page sends nothing. Desktop: macOS
  drops notifications from a process with no bundle id, so
  `desktop._bundle_identity()` sets one; `showMessage` timeout 0. The
  weekly recap is built from a computed page only, never a fetch.
  [backend.md → notifications](backend.md#my-investments-notifications-and-the-weekly-recap-phase-9-notifypy) ·
  [desktop.md → Gotchas](desktop.md#gotchas-discovered-during-implementation)
- **A holding's own risk is never on the page's path** (`holding_risk`, the
  Drivers view): ten years of closes per holding, fetched only when Drivers or
  the export asks. A running fall stays apart from finished recoveries.
  [backend.md → holding risk](backend.md#my-investments-holding-risk-investmentsholding_risk-2026-11-02)
- **`long_run.py` is the monthly long view, and it never fetches on the page's
  path**: max-history recoveries and the three-year covariance live in
  `state/long_run.json`, filled by a hidden `longrun` job only when nothing else runs,
  a few symbols at a time. A share of the risk reads through `invShareText` /
  `invRiskVerdict` on every surface (whole percent, "about 0", holdings without cash).
  A running fall is `from_here`, never a ratio of the curve; no GPD (tested, not worth
  it). **The histogram is every stretch below the running all-time high** (`dip_days`, the
  owner's definition, no minimum size); only the 10%+ estimate (`recovery_fit`, scale from
  the three-year volatility before each fall) and the depth strip are about big falls. After
  a constant changes: `scripts/study_recovery.py`, then bump `VERSION`.
  [backend.md → long view](backend.md#my-investments-long-view-long_runpy-2026-11-02) ·
  [docs/recovery_research.md](../recovery_research.md)
- **Several portfolios, one seam** (`books.py`): the first stays where the one
  book always was, each other is `state/books/<id>/`, and every per-portfolio file
  goes through `books.book_file`. A request or job pins the portfolio it started
  on (`books.pin`); a write names it (`book_id`, 409 otherwise: revs can't tell two
  portfolios apart). Market caches stay shared; `long_run.json`'s matrix is keyed per
  portfolio. A new per-portfolio file goes through the seam or it leaks. The name
  shows only in the pill, its menu, Settings' list and the delete confirmation.
  [backend.md → several portfolios](backend.md#my-investments-several-portfolios-bookspy-2026-11-05) ·
  [frontend.md → the pill](frontend.md#several-portfolios-the-pill-booksapply)
- **Holding contributions add up to the TWR exactly** (Phase 4): a new
  entry type that moves money into or out of a holding must land in
  `ledger.Day.flows`, or "Cash and fees" silently absorbs it.
  [backend.md → holdings depth](backend.md#my-investments-holdings-depth-phase-4)
- **My Investments import: the model may suggest, never decide.** Plain code
  verifies every ticker against the symbol pack (the row's currency picks
  the listing), checks qty × price against the total, and marks guesses
  (✦) and gaps (⚠ amber); nothing is written before the owner's Apply, one
  undoable batch. Screenshots must reach the vision model at full resolution
  (shrunk, it misreads digits). Every NIM wait has a deadline. After any
  change to the prompts, matching rules or models, run
  `scripts/eval_import.py` live (all 11 synthetic cases must pass). Its text
  stage asks the careful model first (`importer._CAREFUL_MODEL`).
  [backend.md → My Investments import](backend.md#my-investments-import-importerpy)
- **An import's exchange decides the listing** (AIR on SBF is AIR.PA, never
  the first euro line): plain code reads it beside the ticker (an exchange
  field made the model drop rows); a proxy is the same company, same
  currency first, and the review says which and why. Units are checked
  against the market (pence read as pounds).
  [backend.md → My Investments import](backend.md#my-investments-import-importerpy)
- **Yahoo's screener misses some listings** (no Gedeon Richter line at all):
  search, Add, import and history stand-ins fall back to Yahoo's live Lookup
  (`symbol_db.yahoo_lookup`). **A short listing never cuts a basket's
  history**: the same company elsewhere stands in (clean, trading data only:
  Yahoo's old data has negative and x52 glitches), else the basket starts
  without it. **The stock window does the same** for a line whose closes start
  under a year ago (`analytics.window_stand_in`, labelled, a detail path, never
  `fetch_one`). **A stand-in is the same company's share**: never a preferred,
  warrant, right or unit (`symbol_db.not_the_share`: the pack types them as
  stocks), never a fund for a share or the reverse (`symbol_db.may_stand_in`: a
  single-stock ETP sits in its underlying's group, SANP.L among Sanofi's lines),
  and check any new stand-in's returns against Yahoo directly.
  [backend.md → Short listings' history](backend.md#short-listings-history-analyticsextend_history-2026-10-09) ·
  [backend.md → stock window](backend.md#the-stock-windows-stand-in-analyticswindow_stand_in-2026-11-02)
- **Finnhub's free plan answers US listings only** (403 for AIR.PA, SIE.DE,
  APC.DE…): every Finnhub call goes to the company's US line
  (`symbol_db.us_line`, from the pack's company group). MSPR is SEC Form 4,
  so a foreign company never has one. **yfinance `get_news` returns `[]` for
  every ticker** (Yahoo 404, 2026-10-11); search news backs it up for US lines.
  [backend.md → Finnhub supplemental columns](backend.md#streaming-row-build-apiquotes-stream-ndjson)
- **A logo is the company's, not the ticker's**: the hosts key on the exact
  ticker, so a cut-off suffix shows another company (AI.PA is Air Liquide, AI is
  C3.ai). Always `logoImg(fullSymbol)`; `symbol_db.logo_tickers` picks the US
  line, then the listing itself, then initials.
  [frontend.md → Company logos](frontend.md#company-logos-logoimg-symbol_dblogo_tickers)
- **σ/μ (the price distribution) is a detail path, never `fetch_one`**:
  the rate is ^IRX (never parity: American chains), quotes are OTM only, the
  SVI wing is Lee-capped and trusted only inside the quoted strikes (GEV tails
  past them, the attachment cdf from the call slope, never from integrating the
  density), and a chain that fails the gate is "Thin", never drawn: a sparse
  chain gets an SSVI surface over all its expiries (which also gives a horizon
  past the longest expiry, flat vol, when the chain reaches half of it), a
  non-US name the US line with the most open interest (Yahoo has no Eurex or
  Euronext chains), and a name with no usable options a labelled history
  estimate (`source: "history"`). The chart's E/D flags come from
  `/api/events` and are a layer drawn over the finished chart. Weekly returns
  only for betas (European and US closes are hours apart). The paths are bridges to the drawn curve, not GBM, so the end marginal
  is exact. `/api/density` caches successes only. **One analyst number** (the
  firms' mean 12-month target, also the coverage card's), moved to the
  options' expiry for the solid diamond where the dashed **mean** path ends;
  the y axis is linear (2026-10-20). **That number is app-wide**
  (`analyst_targets.consensus`, 2026-10-22): the grid, the consensus table,
  the optimizer, the export and σ/μ read one cached block, each firm's latest
  target **split-adjusted** (Yahoo never restates them: CRWD's 4:1 split put
  $800 targets against a $240 price), Yahoo's summary only as the fallback.
  Never read `targetMeanPrice` directly for a displayed target. 3M shows the
  analysts too, targets moved to the expiry. **A target is not a return
  forecast** (IC ≈ 0.01–0.03 point-in-time, 2026-10-23): the optimizer's views
  are equilibrium + IC × 0.42 × z of relative upside (≤ ±2.5%), σ/μ opens on
  the market's μ, and the app's own dated record
  (`state/target_history.jsonl`, Track record → Analyst targets) is the only
  thing that may raise the IC. Never feed raw target upside to the optimizer.
  **Since 1.29 the window's mean is the app's model price** (`capm.py`,
  below): μ on (the default, `dist_mu`) adds the analysts' α, μ off is pure
  CAPM; the Street target is a hollow reference, the trust control is gone.
  [backend.md → options density](backend.md#real-world-price-distribution-options_densitypy-get-apidensity) ·
  [frontend.md → σ/μ](frontend.md#σμ-in-the-stock-window-appjs-σμ-the-real-world-price-distribution)
- **One beta, one model price** (capm.py, 1.29): every surface (grid,
  window, export, portfolio beta, the optimizer's alpha settings, the news
  Track record, the reference pack) reads `capm`'s beta (the company's line in
  its own country, `learn_country_line`, then that market's index in local
  currency; re-run `scripts/audit_beta_lines.py` after any change to the line
  rules or `HOME`, Welch BSWA on 3Y daily, 1 + 0.9(b − 1); 1Y OLS under 252 days, 1
  "prior" under 151) and mu = rf_local + beta·ERP + alpha (ERP assumed 5% by default, or each market's history, `model_erp_mode`, [erp_research.md](../erp_research.md); alpha =
  `relative_alpha` of the name's total upside, 0 without targets). Yahoo's
  `info["beta"]` is never read; a saved row's old one is dropped on load. Never
  on `fetch_one`'s path (`capm.cached` only; `/api/model-prices` and jobs batch
  the rest). `/api/density` ignores any client beta and ships `model` plus
  curves `model` (mu on) and `market` (mu off); the window's alpha uses the
  listing's own or research-line targets only, like its row, so the numbers
  agree. **The one exception (owner, 2026-11-18): the Events view's Market Reaction
  and its big-move card** adjust by the BROAD index (^GSPC for a US line, ^STOXX
  for a European one, capm's home index otherwise) with their own OLS beta over
  sessions −257..−6, shrunk like capm and floored at 0: an index heavyweight drags
  its home index (an −11% day of a fifth of the SMI moves the SMI −1.5% by itself). Nothing else
  reads that beta. [backend.md → model price](backend.md#the-model-price-capmpy-129) ·
  [backend.md → past events](backend.md#my-investments-past-events-and-the-market-reaction-event_studypy-p6-2026-11-18)
- **One primary line for every company fact** (`capm.primary_line`,
  2026-10-29): beta, the rate's currency (`capm.rate_ccy`: APC.DE takes the
  US bill), analysts (`fetcher.analyst_line`, primary line with 3+ analysts
  wins over a listing's own), the options chain and report dates all read
  the company's primary line; price, returns, P&L and correlations stay on
  the listing held. `scripts/audit_beta_lines.py` check 4 asserts it.
  [backend.md → model price](backend.md#the-model-price-capmpy-129)
- **A secondary listing borrows its research** (2026-10-18): Yahoo has no
  analysts on most Xetra lines of foreign companies (APC.DE). `fetcher.research_line` (home or US
  line, the most analysts, a week in `state/research_lines.json`) fills them,
  targets × own price / research price, and fills fundamentals' gaps only,
  never replacing a listing's own. **σ/μ maturities count from the quotes'
  session, not today**, min-tick wings (< $0.05, > 3.5 ATM sd) are dropped,
  12M is read off the surface between the liquid expiries either side, and a
  zeroed chain falls back to `state/chains/<line>.json`.
  [backend.md → research line](backend.md#streaming-row-build-apiquotes-stream-ndjson) ·
  [backend.md → options density](backend.md#real-world-price-distribution-options_densitypy-get-apidensity)
- **A share's `.info` without `financialData` is a degraded answer, never
  "no analysts"** (a US large cap, 2026-10-30: 45 analysts, but the window cached "no
  analyst targets", n/a fundamentals and a model price with no α).
  `helpers.fundamentals_missing` detects it (a share has the module, even
  NVD.DE; a fund never does); `_safe_info` asks once more on a fresh
  Ticker, then marks it `_fundamentals_missing`, until hours of such answers say
  it is the line itself (`helpers.thin_line`: KDP.MX). An `.info` that failed
  (a 429 reaches here as `{}`) said nothing: flagged too, never "none", never
  towards a thin line. Every cache keyed off those
  fields keeps it briefly only: `consensus` caches an **unknown** miss 2 min
  (`analyst_targets.unknown`), σ/μ a payload built on it 1 min, the detail
  and research info 1 min, `research_line` records nothing while any candidate didn't answer, and a row keeps
  the last saved row's fundamentals (`fundamentals_asof`). A new cache of
  analyst or fundamental data must follow the same rule.
  [backend.md → degraded answers](backend.md#yahoo-answers-without-fundamentals-2026-10-30)
- **The holdings total has one rule set, in Python** (`analytics._holdings_totals`,
  run on every analytics answer, read by the table, the panels' figures and the
  export), and **one risk function** (`mpt.risk_parts`, also My Investments'). The
  table reads analytics only through `TBL` (this tab, weighting and period's
  payload), never `STATE.analytics`. Fit to screen zooms, never transforms: a
  transform breaks the sticky header and total.
  [backend.md → Analytics](backend.md#analytics-apiportfolio-analytics-multi) ·
  [frontend.md → Column registry](frontend.md#column-registry-cols--builtin_views)
- **A what-if is a normal portfolio with a `whatif` block** (Phase 4,
  `whatif.py`): `{book_id, copied_at, rev, ccy, origin, entry_ids}`, written once
  by `create` (watchlist + view + preset + block, one views.json write), carried
  by every `save_view` (`persistence._VIEW_CARRY`: a new per-view key joins it or
  the first refresh drops it), shown only while its book shows, **detached, never
  deleted** with its book (`books.delete`). `origin` is frozen; the line, stats,
  diffs and rebalance read the LIVE book through the page's memo
  (`whatif._page`: never the disk copy, never a second computation). A copy or
  rebalance of a book that isn't whole (waiting, splits_pending, broken) is refused.
  [backend.md → what-if](backend.md#what-if-portfolios-and-the-rebalance-whatifpy-rebalancepy-phase-4)
- **The rebalance is arithmetic, never advice, and never writes** (`rebalance.py`,
  pure numpy): both sides at the page's closes (one snapshot), a name taken out is
  sold in full in every mode (fixed at 0, `n_base`), a close older than 7 days or
  no price/rate locks a name, ≤ 8 tradeable names are enumerated exactly, Fewest
  trades has a "≤ budget" branch. Cost = `tc_bps` only. Run `tests/test_rebalance.py`
  (scipy and brute-force references) after any change to the solve or the search.
  [backend.md → the engine](backend.md#what-if-portfolios-and-the-rebalance-whatifpy-rebalancepy-phase-4)
- **What-if UI** (Phase 4, `app.js` "Phase 4"): a what-if tab, strip and pills show
  only while `wiHidden` is false (its `book_id` is the showing book); a book switch or
  delete runs `wiFollowBooks`. The jade `--origin` (all three themes) is only an
  outline, the 4px row bar, the chart line: never a fill, never text, never the data
  green. Weight differences are neutral text (`wiPts`). Compare, book weights and
  trades re-ask on `rev` (`bookTabSync` → `wiRevCheck`); the comparison is asked after
  each analytics paint (`wiAfterAnalytics`), errors never cached. The plug saves the
  run with `mptCompactRun` (sets, picks, held_out, stand_ins, and the streamed cloud)
  and says "Nothing was saved" on any failure. The weights row's mode bar must not
  scroll (it clips "+N more"); how many sets show is measured (`wrowFit`), never a
  fixed count. ✕ on a name the copy held takes it to 0% (`wiZeroOrigin`), never
  deletes it. Optimize's "current" is `--mpt-current` (cyan in
  Bloomberg). `tests/test_frontend_contracts.py` holds these.
  [frontend.md → Phase 4](frontend.md#what-ifs-the-weights-row-the-weight-center-rebalance-phase-4-appjs-phase-4)
- **The optimizer uses the chart's stand-ins** (Phase 4): `frontier.py` runs
  `extend_history` before the coverage rule, so a young or gapped secondary line is
  no longer silently dropped; what is still left out is `held_out` and keeps its
  weight in a set made from the run. Saved sets are marked per run (`weight_sets` →
  `sets`, partial when names fall outside), the plug's points are
  `frontier.pick_points` (same risk = highest `ret` with the LP's daily `cvar` ≤ current's,
  never the displayed `cvar30`; a `note` when the grid leaves it below now), and
  `POST /api/weight-presets/optimized` reads the point from the SAVED run, never the
  request; a preset's `source` is allow-listed and dropped when weights are edited.
  [mpt.md](mpt.md#apiefficient-frontier-params-frontierpy)
- **Earnings filings are matched by TIME, not by Item** (`filings.py`, Phase 5):
  Finnhub's filings carry no Items, so the results 8-K is the first accepted in
  [report - 3 h, + 3 d] (6-K + 7 d), and the periodic form follows the fiscal
  quarter (Q1-Q3 10-Q, Q4 10-K, foreign Q4 20-F/40-F). **A January-March year
  end has no universal naming** (HD's fiscal 2025 ends Feb 2026, CRM's fiscal
  2026 ends Jan 2026): the year is the company's own 10-Ks' word
  (`learn_naming`, `state/fiscal_naming.json`), else no FY at all ("Q2 · quarter
  to 3 Aug 2025"). Finnhub is asked by form, for the company's **US line**
  (APC.DE -> AAPL) **in the dash spelling** (`/stock/filings` returns nothing for
  BRK.B; its other endpoints keep the dot), on an E hover, an
  opened card or the button, **never when the window opens**, throttled and
  single-flight. **A failed call is `unavailable`, never "none"**, and nothing is
  cached; nothing at all for an exchange-listed line is Finnhub's gap, never
  "none" (60 s). **The app never fetches sec.gov**: it only hands the browser links,
  each checked against the EDGAR allow-list (`filings.sec_url`). The pop-up
  (`#eh-bg`, z 89) closes on Esc before the window (capture phase on `window`).
  [backend.md → Earnings filings](backend.md#earnings-filings-filingspy-get-apiearnings-history-phase-5) ·
  [frontend.md → σ/μ, E/D flags](frontend.md#σμ-in-the-stock-window-appjs-σμ-the-real-world-price-distribution)
- **The MCP server (`convexity mcp`) is a client of the running app's HTTP
  API, never a second writer**, and it talks only to the app whose `data_dir`
  is its own. A My Investments write retries a stale rev once and never a
  "portfolio showing changed" refusal.
  [backend.md → MCP server](backend.md#the-mcp-server-mcp_serverpy-convexity-mcp-2026-11-26)
- **ruff check + format are blocking in CI.** [ci.md](ci.md)
