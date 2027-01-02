# Files and the data folder

[← CLAUDE.md](../../CLAUDE.md) · part of the engineering notes; `§N` references name the original CLAUDE.md sections (map in CLAUDE.md).

## 2. File layout

```
.
├── src/convexity/               ← The package (src layout since Phase 7). Everything below is imported by server.py or desktop.py.
│   ├── __init__.py
│   ├── __main__.py              ← `python -m convexity [build-symbols]` → cli.main()
│   ├── cli.py                   ← The `convexity` command: no args = server, `build-symbols` (symbol pack, CI) — §6, `build-reference-pack`, `mcp`
│   ├── mcp_server.py            ← `convexity mcp`: MCP server over stdio so Claude drives the running app, a client of its HTTP API — §4
│   ├── server.py                ← HTTP server, route handlers, start_server()/shutdown_server() — §4, §14
│   ├── fetcher.py                ← fetch_one() per-symbol row builder — §4
│   ├── analyst_targets.py       ← THE analyst target (each firm's latest, split-adjusted; summary fallback), read by every surface; BL tilts; dated record + track record — §4
│   ├── analytics.py             ← analyze_portfolios_multi(), bulk close, analyst blocks — §4
│   ├── capm.py                  ← THE app's expected-return model: one beta (home index, 3Y daily BSWA, shrunk), mu = rf_local + beta·ERP + alpha, model price S0·e^(mu T) — §4
│   ├── fx.py                    ← FX spot rates, basket index history, currency conversion — §4
│   ├── frontier.py              ← Mean-CVaR frontier orchestrator (BL returns + CVaR risk, wraps mpt.py); saved-set marks, the plug's points and weight sets — §12
│   ├── rebalance.py             ← The rebalance engine (pure numpy, no I/O): trades from the book to a target in whole shares / exact / value steps / fewest trades — §4 "what-if"
│   ├── whatif.py                ← What-if portfolios: the copy of My Investments, book weights + same-company match, the comparison (green line, stats, book total row), the rebalance route, the optimizer plug's preset — §4 "what-if"
│   ├── mpt.py                   ← Optimization primitives: Black-Litterman + mean-CVaR numba solver — §12
│   ├── persistence.py           ← JSON CRUD for views/watchlists/presets/MPT runs/column views — §4
│   ├── cache.py                 ← Process-global TTL cache dicts shared across modules
│   ├── price_store.py           ← Daily prices on disk (prices.sqlite): a launch fetches the last month, not years — §4
│   ├── yahoo.py                 ← THE way to call yf.download: on yfinance's own session — §4
│   ├── logbuf.py                ← stdout/stderr tee → ring buffer behind /api/logs (Settings → Logs) — §16
│   ├── jobs.py                  ← background refresh job registry (single-flight, cancellable, replayable) — §17
│   ├── background.py            ← Scheduler (one thread per hidden background job) + submit/busy helpers over jobs.py; used by long_run, news_watch, event_study, notify — §17
│   ├── envcheck.py              ← runtime dependency manifest + self-check; the v1.10.0 guardrail — §4
│   ├── paths.py                 ← THE data-folder resolver (state/, models/, logs/, config.json, symbol DB) — §4 "Where user data lives"
│   ├── resolver.py              ← resolve_symbol() pipeline (fuzzy input → Yahoo ticker) — §4
│   ├── symbol_db.py             ← Symbol pack: format, weekly download, fuzzy lookup, categories — §6
│   ├── symbol_build.py          ← `convexity build-symbols` (run by CI): every Yahoo listing → the pack — §6, §13
│   ├── agent.py                 ← Company search agent: the model loop, its tools, the checks on its answer — §6
│   ├── company_text.py          ← What 92,000 companies say they do: pinned download, full-text index — §6
│   ├── search.py                ← Company search: field registry, rule + LLM parsers, executor (/api/search) — §6
│   ├── helpers.py                ← Shared small utilities (dividend-yield normalisation, etc.)
│   ├── xlsx_export.py           ← One-sheet-per-portfolio Excel export — §7
│   ├── finnhub_adapter.py       ← Optional Finnhub supplemental columns (MSPR, rec trend) and the SEC filings transport (`sec_filings`) — §4
│   ├── filings.py               ← The E card's SEC filings + Earnings history: match by time, fiscal labels, EDGAR URL allow-list, throttle, GET /api/earnings-history — §4
│   ├── news_sentiment.py        ← News fetch/cache, the News read (LLM, five lenses), refresh orchestration — §4
│   ├── ml_sentiment.py          ← The Market read (mlsent-v1.1 statistical model) — §4
│   ├── ml_features.py           ← Featurizer shared by ml/ training and the Market read (train/serve parity) — §4
│   ├── relevance.py             ← Deterministic relevance, title dedup, window_sample (shared with ml/) — §4
│   ├── lexicon.py               ← Loughran-McDonald scorer (data/lm_lexicon.json), an encoder feature
│   ├── news_diagnostics.py      ← Track record statistics (date-clustered IC, verdicts, hit rates) — §4
│   ├── model_fetch.py           ← First-run download of the Market read model (pinned URL + SHA-256) — §4
│   ├── reference_pack.py        ← Reference pack: format + allow-list validators, daily download, anchor/Track record readers — §4
│   ├── reference_build.py       ← `convexity build-reference-pack` (run by CI): S&P 500 Market read → the pack — §4, §13
│   ├── data/                    ← Package data: lm_lexicon.json, sp500.json (the pack's universe, source + date inside), indices.json
│   ├── options_density.py       ← The stock window's σ/μ: option-implied real-world price distribution, GET /api/density — §4
│   ├── keys.py                  ← Settings → API keys: config.json write/clear, live reload, Test calls — §4
│   ├── books.py                 ← Which My Investments portfolio shows, and THE resolver of each one's files (book_file, pin) — §4 "several portfolios"
│   ├── investments.py           ← My Investments (the real book): the book file, undo/redo, prices/FX, page payload — §4 "My Investments"
│   ├── ledger.py                ← My Investments ledger engine: pure replay (average cost, implied deposits, splits), TWR/MWR
│   ├── long_run.py              ← My Investments' monthly long view: max-history recoveries + 3-year covariance, a background job, read by the page as algebra
│   ├── news_watch.py            ← Reads the held shares' news by itself once reads are 3 days old: a hidden background job, one share at a time
│   ├── auto_refresh.py          ← Automatic updates: everything once a day when the app is left alone, prices while markets are open — §17
│   ├── event_study.py           ← Past events (P6): big moves, the Market Reaction, outcomes, the headline "why" (NIM), the events job, GET /api/investments/events
│   ├── attention.py             ← My Investments' Attention rail: X-ray rules, events cache, dismiss/unread (Phase 7)
│   ├── notify.py                ← My Investments notifications (Phase 9): a background job, dedup via attention.py, quiet hours, outbox, weekly recap
│   ├── importer.py              ← My Investments import: text, screenshots, PDFs, CSV/Excel → rows to review (NIM vision + text, symbol-pack checks)
│   ├── desktop.py               ← Desktop app entry point (PySide6 + QtWebEngine) — §14
│   ├── static/
│   │   ├── index.html           ← Main HTML template
│   │   ├── js/                   ← The page's script, one file per screen, loaded in this order by index.html — §5
│   │   │   ├── ui.js                   ← theme, helpers, hover tips, overlays and the scroll lock
│   │   │   ├── fx.js                   ← currencies and number formats
│   │   │   ├── columns.js              ← the table's columns and column views
│   │   │   ├── cells.js                ← heat colours and the small drawings inside cells
│   │   │   ├── table.js                ← the holdings table and Customize
│   │   │   ├── stock-window.js         ← the stock window and its price chart
│   │   │   ├── stock-events.js         ← its E and D flags, earnings filings
│   │   │   ├── stock-model.js          ← its price distribution (σ/μ) and model price
│   │   │   ├── stock-info.js           ← its figures
│   │   │   ├── portfolios.js           ← portfolio tabs, loading, weight modes
│   │   │   ├── portfolio-analytics.js  ← the portfolio chart and figures
│   │   │   ├── analysts.js             ← Analyst sentiment
│   │   │   ├── whatif.js               ← what-ifs, the weights row, the Weight Center
│   │   │   ├── weights.js              ← rebalance panel and weights popup
│   │   │   ├── search.js               ← company search
│   │   │   ├── news.js                 ← News panel
│   │   │   ├── refresh.js              ← the Refresh button and its job
│   │   │   ├── news-charts.js          ← News charts, Track record, methodology
│   │   │   ├── portfolio-wiring.js     ← clicks of the portfolio controls and weights popup
│   │   │   ├── optimizer.js            ← Optimize
│   │   │   ├── fx-menu.js              ← the currency menu
│   │   │   ├── settings.js             ← Settings, and the list of My Investments portfolios
│   │   │   ├── investments.js          ← My Investments: page switch, headline, holdings, Drivers, rail, notifications
│   │   │   ├── investments-screens.js  ← its full screen: Desk, News, Charts, Map
│   │   │   ├── investments-events.js   ← its Events view and the rail's recent events
│   │   │   ├── investments-plans.js    ← suggested dividends, plans and price alerts
│   │   │   ├── investments-chart.js    ← its hover cards and performance chart
│   │   │   ├── investments-ledger.js   ← Activity, Add, import and its review
│   │   │   ├── boot.js                 ← everything that starts work when the page opens; always last
│   │   └── style.css             ← CSS (themes, layout, components) — §8
│   └── assets/icon.svg          ← THE logo (master); icon.png + icon-rounded.png are generated by scripts/build_icon.py, package data — §14
├── tests/                        ← pytest suite; tests/data/news_gold.jsonl is the News read gold set (read by scripts/benchmark_news_read.py, not by pytest)
├── docs/                         ← Reference notes not needed to run the app day-to-day
│   ├── architecture/             ← The deep sections of these notes (see the map in CLAUDE.md)
│   ├── METRICS_AUDIT.md          ← The 2026-09-29 finance-math audit that tests/test_finance_math.py pins
│   └── ml_sentiment_design.md / ml_sentiment_lit_review.md ← The Market read's design record and literature review
├── scripts/                      ← Dev scripts (smoke_test_server.py, benchmark_news_read.py, eval_import.py, eval_search.py, eval_search_results.py, eval_agent_model.py, seed_demo_book.py, …)
├── ml/                           ← FNSPID training pipeline for the Market read — docs/ml_sentiment_design.md
├── pyproject.toml                ← THE dependency manifest + entry points (`convexity`, `convexity-app`) — §3, §4
├── uv.lock                       ← uv lockfile solved from pyproject.toml (CI installs exactly this) — §13
├── .python-version               ← 3.14, the interpreter `uv` uses for this checkout
├── install.sh                    ← Installer, macOS/Linux: uv + `uv tool install` of the latest release + launcher — §14. Stays at the root: it is the curl target
├── packaging/
│   ├── install.ps1               ← The Windows installer (same steps, Start Menu + Desktop shortcuts) — §14
│   ├── update.sh / update.ps1    ← Thin wrappers: re-run the installer (that is the update) — §14
│   └── Launch Dashboard.command  ← macOS dev launcher: `uv run convexity` from this checkout (cds to the repo root), restarts cleanly
├── README.md
├── CHANGELOG.md                  ← Every version → what changed (release notes are copied from it) — §15
├── SECURITY.md                   ← How to report a vulnerability (public repo)
├── AGENTS.md                     ← Pointer to this file for non-Claude agents
├── CLAUDE.md                     ← This file (rules + map); deep sections in docs/architecture/
├── .github/                      ← CI + reference-pack + symbol-pack workflows, Dependabot, issue forms (bug, feature) — §13
└── LICENSE
```

**User data is not in the repo (v1.14, Phase 3).** It lives in the
per-user data folder resolved by `src/convexity/paths.py` (`CONVEXITY_HOME`
overrides it):

```
~/Library/Application Support/Convexity/   (macOS; Windows %APPDATA%\Convexity\, Linux $XDG_DATA_HOME/convexity/)
├── config.json                 ← API keys {finnhub_api_key, nvidia_api_key}, 0600 — written by Settings → API keys (keys.py)
├── symbol_db.sqlite            ← The downloaded symbol pack, as SQLite (weekly) — §6
├── prices.sqlite               ← Daily prices already downloaded (price_store.py; a cache, market data only)
├── state/
│   ├── views.json              ← Per-portfolio cached rows + metadata + weight presets
│   ├── watchlists.json         ← Per-portfolio entries strings
│   ├── mpt.json                ← Saved MPT efficient-frontier runs per portfolio
│   ├── column_views.json       ← Custom column-view definitions
│   ├── news.json               ← News + sentiment cache, LLM status
│   ├── sentiment_history.json  ← One record per ticker-day read: Track record + live anchor
│   ├── reference_pack.json     ← {"enabled": bool} — the Settings switch for the reference pack
│   ├── prefs.json              ← {default_ccy, inv_benchmark}: settings that must outlive the page (persistence.load_prefs)
│   ├── investments.json        ← My Investments: the user's REAL book (ledger, from Phase 2) — never overwrite a malformed one
│   ├── splits.json             ← Yahoo's last good split list per ticker (a cache, market data only; investments.market_splits)
│   ├── proxies.json            ← found stand-in listings per young listing, a week (market data only; analytics._proxy_candidates)
│   ├── attention.json          ← the Attention rail's thresholds, dismissed and seen items (preferences; malformed = defaults)
│   ├── auto_refresh.json       ← what today's automatic update has done, and when the last full one finished
│   ├── events.json             ← held shares' next earnings / ex-dividend dates from Yahoo (a cache, market data only)
│   ├── betas.json              ← the app's beta per symbol and window, recomputed daily (capm.py; a cache, market data only)
│   ├── policy_rates.json       ← central-bank policy rates from the BIS, refreshed daily: rf for currencies without a CME future (options_density.py; market data only)
│   ├── beta_lines.json         ← home lines found by name (a US company's Milan line → its US line) or by the company's country (BP → BP.L), a week (capm.py; market data only)
│   ├── fiscal_naming.json      ← how each Jan-Mar year-end company names its fiscal years, from its 10-Ks, 90 days (filings.py; market data only)
│   ├── target_history.jsonl    ← one line per day and symbol: the analyst-target block when first computed (market data only; analyst_targets.record)
│   ├── long_run.json           ← each holding's recoveries from max history and the 3-year covariance, monthly (long_run.py; a cache, market data only)
│   ├── news_watch.json         ← when each held share's news was last tried by the background read (news_watch.py; a cache)
│   ├── events_history.json     ← the held companies' events and Market Reactions, keyed by primary line, shared by every portfolio (event_study.py; a cache, market data only)
│   ├── event_notes.json        ← each event's headlines and the model's "why", keyed by event and an inputs hash (event_study.py; a cache)
│   ├── plans.json              ← My Investments plans and price alerts (the owner's input: never overwritten when malformed)
│   ├── recaps.json             ← My Investments' weekly recaps, last 12 (derived from the computed page: a cache)
│   ├── book_cache.json         ← My Investments' last good page (derived from the real book; a cache keyed by rev, never the source)
│   ├── books.json              ← the list of portfolios {enabled, active, books}; absent until the owner changes something; never overwritten when malformed
│   └── books/                  ← every portfolio but the first: <id>/{investments,book_cache,attention,plans,recaps}.json; deleted/<id>-<when>/ keeps a deleted one's copy
├── models/mlsent-v1.1/         ← The Market read artifact (was ~/.convexity/ml_model/)
├── reference/                  ← The downloaded reference pack (a cache; reference_pack.py)
├── webengine/                  ← The desktop window's web storage (localStorage, cache): desktop._persistent_profile
└── logs/desktop.log            ← Desktop-app boot log (was ~/Library/Logs/Convexity.log)
```

A fresh clone starts with an empty dashboard, not a previous owner's holdings,
and using the app leaves `git status --ignored` unchanged apart from
`__pycache__/` and `.venv/`. (The v1.14 migration out of the checkout was
removed in 1.27.2: only the owner ever had the old layout.)
