# Convexity: rules and map for AI agents

Read this file in full. Then read the `docs/architecture/` file for the code
you are about to touch, and search
[gotchas.md](docs/architecture/gotchas.md) for its module or function names:
almost every rule there is a bug that already happened once. Put new detail in
those files, not here; this file is loaded in every session, so it holds only
what applies to every change.

## 0. The map

Code comments and the notes cite sections as `§N`. They live here:

| § | Topic | Where |
|---|---|---|
| | Every known trap, by topic | [gotchas.md](docs/architecture/gotchas.md) |
| 1, 3, 9, 18 | What the app is, running it safely, conventions, security | this file |
| 2 | What each module and each data file is for | [files.md](docs/architecture/files.md) |
| 3 | Running in detail: iCloud and `.venv`, ports, live API keys | [running.md](docs/architecture/running.md) |
| 4, 6, 7 | Backend: caching, persistence, streaming, analytics, FX, My Investments, what-ifs, model price, σ/μ, symbol pack and search, Excel export | [backend.md](docs/architecture/backend.md) |
| 4 | News read, Market read, model download and release, Track record, `envcheck` | [news.md](docs/architecture/news.md) |
| 4 | Request-origin guard, API keys | [security.md](docs/architecture/security.md) |
| 5, 8, 11 | Frontend, CSS and themes | [frontend.md](docs/architecture/frontend.md) |
| 10, 15 | Open work, versions and releases | [releases.md](docs/architecture/releases.md) |
| 12 | Optimizer | [mpt.md](docs/architecture/mpt.md) |
| 13 | CI, pre-commit, merging | [ci.md](docs/architecture/ci.md) |
| 14 | Desktop window, installers, icons | [desktop.md](docs/architecture/desktop.md) |
| 16, 17 | Log console, background jobs | [jobs.md](docs/architecture/jobs.md) |

## 1. What this app is

A single-user, local-only portfolio dashboard: a Python HTTP server on
`127.0.0.1:8765` with a vanilla-JS page (no build step), or the same page in a
PySide6 window. No accounts. It calls only the hosts listed in §18.

- `src/convexity/`: one module per concern. `server.py` holds the routes,
  `fetcher.py` builds a row, `analytics.py` a portfolio, `investments.py` and
  `ledger.py` the owner's real book, `static/js/` the page, one file per screen
  ([files.md](docs/architecture/files.md) lists them). Notes and comments that
  say `app.js` mean those files: search for the function name.
- User data is never in the repo: it is in the data folder `paths.py` resolves
  (`CONVEXITY_HOME` overrides it).

The owner has a quantitative-finance background, is not a software developer,
and runs the app on macOS. Decide technical, reversible details yourself and
deliver finished work. Ask before removing a feature, changing how the app
looks or behaves beyond the request, merging, or bumping the version.

**Branches:** work is based on `distribution` and pull requests target it.
`main` is the last public release (v1.13.0) until v2.0.0 ships.

## 3. Running it

```bash
uv sync --extra dev --extra desktop
CONVEXITY_HOME=$(mktemp -d) uv run convexity       # browser mode, prints its URL
CONVEXITY_HOME=$(mktemp -d) uv run convexity-app   # desktop window
uv run pytest
uv run --extra dev --extra browser pytest tests/test_browser.py   # every screen, in Chrome, ~20 s
uv run ruff check . && uv run ruff format .        # both block in CI
```

- **Never run against the owner's real data.** Every dev, test and check run
  sets `CONVEXITY_HOME` to a temp dir.
- **Address your server by the port its own PID bound**, never by assuming
  8765: the owner's app may hold it, and a POST would write to their real
  portfolios. Kill only the PID you started, never `pkill -f convexity`.
- **Live keys** (the owner's standing instruction): a feature that calls
  Finnhub or NVIDIA NIM is checked live, in a few small calls, with the keys
  passed as environment variables and never printed
  ([running.md](docs/architecture/running.md)). A server with real keys spends
  quota by itself after 5 minutes unless `CONVEXITY_LONGRUN=0`.
- There is no autoreload: restart the server after any Python change.
- Run `uv lock` after editing `pyproject.toml`.
- On the owner's Mac `.venv` is a symlink to `.venv.nosync`, because iCloud
  hides dot-named folders and breaks Python and Qt
  ([running.md](docs/architecture/running.md)).
- **After a change lands on `distribution`**, end the reply with this command,
  and say to quit Convexity fully (⌘Q) and reopen it. The installed app is a
  uv tool, so editing the checkout changes nothing the owner runs:

```bash
cd ~/Documents/GitHub/Convexity && git checkout distribution && git pull && CONVEXITY_SOURCE=. ./install.sh
```

## 9. Conventions

**Keep it lean**
- Look for an existing helper first. State files are written with
  `persistence._atomic_write` and caches read with `persistence._read_json`;
  hidden background jobs use `background.Scheduler`; numbers from outside go
  through `helpers`.
- Delete what a change replaces: the function, its CSS, its test, its note.
- A test must be able to fail for a reason the owner would notice. Don't add
  tests that quote a line of source back at itself; page-to-server contracts
  that need source text go in `tests/test_frontend_contracts.py`, and a new
  screen gets a line in `tests/test_browser.py`. Tests never
  depend on today's date.
- New code goes in the module it belongs to. Add a module only for a new
  concern. Comments and docstrings say why, not what.

**Rules that hold everywhere**
- **Nothing slow on a hot path**: no heavy fetch in `fetch_one` or while the
  My Investments page is computed. Those read caches that background jobs fill.
- **A failed fetch is not an empty answer.** Never cache a failure as "none";
  give every cache a TTL, a short one for failures, and never save a degraded
  batch over a good one.
- **Never overwrite a malformed file the owner wrote** (book, plans, list of
  portfolios), and never show made-up numbers: a missing figure is a dash.
- **One source per fact**: the target is `analyst_targets.consensus`, beta and
  model price are `capm`, company facts use `capm.primary_line`, portfolio
  files go through `books.book_file`, holdings totals come from
  `analytics._holdings_totals`. Don't compute a second version.
- **One unit per field, converted when it arrives.** Yahoo mixes percent and
  fractions, pence and pounds.
- **One row per symbol** in every portfolio.
- **The model suggests, code decides**: every AI answer is checked by plain
  code. After a change to a prompt, matching rule or model, run its live check
  (`scripts/eval_search.py`, `eval_import.py`, `benchmark_news_read.py`).
- Backend output goes through `print()`; the log console tees it.

**Interface**
- At most two levels of box. Data colours stay green, red and blue. Overlays
  open only through `showOverlay()` / `hideOverlay()`, pages only through
  `showPage()`. Every POST sends `Content-Type: application/json`.
- Each big feature is prototyped with the owner and signed off before its PR.

**Names:** JS camelCase, Python snake_case, HTML ids and CSS classes
kebab-case with a prefix (`.pf-tab`). No emojis in code or docs unless asked.

## 15. Versions

`__version__` and `__version_date__` in `src/convexity/__init__.py` are the
only source, with a dated section in `CHANGELOG.md`. **Never bump silently**:
say whether the change deserves a new version and whether it is X (feature) or
Y (polish), then ask the owner. Versions on `distribution` get no tags and no
GitHub Releases; the installers install whatever is "Latest". Once `main` takes
releases again, every version merged there is tagged and released in the same
sitting. Full policy: [releases.md](docs/architecture/releases.md).

## 18. Security & public-repo rules (standing policy — read before every commit)

This repository is **public**. Treat every commit, branch, tag, PR, issue,
release note and CI log as published **permanently**: rewriting history does
not reach existing clones, forks, GitHub's PR refs or search-engine caches.
There is no "clean it up later". The user is not a software developer and
relies on these rules being followed without being asked.

### Never commit
- **Runtime state** — anything from the data folder (`state/*.json`,
  `config.json`, …) and any `.convexity_*.json` / `.portfolio_tracker_*.json`
  from the pre-1.14 layout: the user's real holdings, watchlists,
  weights, MPT runs, news history. The data folder is outside the repo since
  v1.14, so the danger is copying from it into tests, fixtures or docs.
- **Keys** — `.finnhub_key`, `.nvidia_key`, `.openrouter_key`, `.env*`, `*.secret`,
  or any key *value* pasted into code, tests, docs, logs or fixtures.
- **Machine specifics** — `.claude/settings.local.json`, absolute home paths
  (`/Users/<name>/…` — write `~/…`, `$HOME/…` or repo-relative), `*.sqlite`, `.dashboard.pid`.
- **Personal data** — the user's email, phone, address, account numbers, or
  screenshots showing their real portfolio. README/docs screenshots must use a
  synthetic demo portfolio.
- **Real holdings as examples** — tests, fixtures and docs use well-known
  public tickers (AAPL, MSFT, NVDA, SPY…) or synthetic ones, never "the user's
  book". If unsure whether a list reflects the user's positions, don't use it.

Before every commit: read `git diff --cached --stat` and the diff itself.
The guards are a backstop, not the process.

### The guards (do not weaken, bypass or `--no-verify` them)
1. `.claude/hooks/check-secrets.sh` (PreToolUse on `git commit`) blocks staged
   secret files, runtime state, `settings.local.json`, SQLite files, key values
   and absolute home paths.
2. The pre-commit AI reviewer (`.claude/settings.json`) is told the repo is
   public and blocks secrets/private data.
3. CI job `secrets` runs gitleaks over the **full history** (checksum-verified
   binary) and fails on any forbidden filename anywhere in history.
4. GitHub: secret scanning + push protection, Dependabot alerts, private
   vulnerability reporting, branch protection on `main` (no force-push,
   no deletion).
Never disable any of these, change repo visibility, add collaborators, create
deploy keys/webhooks, or loosen branch protection without the user's explicit
approval in chat for that specific action.

### If something private is ever pushed
Stop and tell the user immediately. **A leaked key is rotated first** (Finnhub
/ NVIDIA dashboards — the user does this), cleanup second. Do not attempt a
silent force-push: it is blocked by branch protection, does not remove the data
from forks/PR refs/caches, and hides the incident from the user. Removal from
GitHub's side needs a GitHub Support request by the owner.

### Code rules that keep the attack surface near zero
- The server binds **127.0.0.1 only**. Never `0.0.0.0`, never a tunnel, never
  CORS `*` on anything that reads or writes user state.
- Binding to loopback does not keep *the user's browser* out: any open web page
  can send requests to 127.0.0.1. The request-origin guard (§4 HTTP routes:
  loopback `Host`, same-origin `Origin`, JSON-only POSTs, no `do_OPTIONS`)
  is what stops cross-site writes and DNS-rebinding reads. Don't weaken it,
  and don't add a route handler that bypasses `do_GET`/`do_POST`/`do_DELETE`.
- Keys load only through `helpers._load_local_secret` (env var, then
  `config.json` in the data folder). They never appear in code, logs, `/api/*` responses or the
  frontend — `/api/runtime-status` and `/api/keys` expose booleans only, and the
  Settings inputs are never prefilled and are emptied as soon as they are sent.
  Only `keys.py` writes `config.json`.
- No new outbound hosts, CDNs, analytics or telemetry without asking (today:
  Yahoo Finance, Finnhub, NVIDIA NIM, KaTeX CDN, api.tavily.com (the search
  agent's web search: the request's words leave the computer) and
  raw.githubusercontent.com (company descriptions, once, hash-pinned:
  `company_text.py`), both approved 2027-01-01, stats.bis.org (policy rates,
  `options_density._policy_rates`, approved 2026-10-26), and GitHub Releases for the
  one-time model download — `model_fetch.py` — and the daily reference pack —
  `reference_pack.py`, §4 — plus the weekly symbol pack, `symbol_db.py`, §6;
  both packs can be switched off in Settings). The E card's sec.gov links
  (`filings.py`) are not a host the app calls: they open in the owner's own
  browser, and the app never fetches them.
- No `eval`/`exec`, `shell=True`, `pickle`/`joblib.load` of anything downloaded,
  or `yaml.load` without `SafeLoader`. Anything downloaded at runtime (model
  artifact — `model_fetch.MODEL_SHA256`, checked before the archive is opened)
  is verified against a SHA-256 pinned in code — except the daily reference
  pack, which cannot be pinned (next bullet).
  Release assets are public the moment they are uploaded: creating one needs
  the user's OK, and an existing tag's asset is never replaced.
- **The one exception: the rolling `reference-pack` release.** Its three
  assets (`manifest.json`, `anchor.json.gz`, `history.json.gz`) are replaced
  by `reference-pack.yml` every weekday with `gh release upload --clobber`,
  and two more (`symbols-manifest.json`, `symbols.ndjson.gz` — every Yahoo
  listing's ticker, name, exchange, sector, industry and USD size) by
  `symbol-pack.yml` every Sunday, under the same rules.
  The never-replace rule protects **code** that old installs pin by hash (the
  model); the pack is **data** that changes daily and cannot be pinned. What
  protects the app instead: HTTPS to this repo's releases only, the manifest's
  SHA-256 + size per file, hard size caps (download and decompressed), JSON
  only (never pickle, never executed), an allow-list schema (tickers, dates,
  numbers — no text field can load) and the model version; anything that fails
  is logged and ignored. It holds ticker, date and derived scores only —
  never headline, summary or URL — and nothing from users is ever uploaded.
  Creating the release is the owner's call (pre-release, not latest: the
  installers install `/releases/latest`); the workflow never creates it.
- Dependencies: only well-known packages, declared in `pyproject.toml` and
  `envcheck.REQUIRED` (§4 envcheck rule). Review Dependabot PRs like any other change; never auto-merge.
  Version updates are configured in `.github/dependabot.yml` (pip + github-actions, weekly).

### GitHub Actions
- Workflow default `permissions: contents: read`; grant more per job only when
  needed. Third-party actions pinned to a **commit SHA** with the tag in a
  comment. Never `pull_request_target`, never echo secrets, never write
  secrets into artifacts or caches. Downloaded tools are checksum-verified.
- Collector/scheduled workflows (today: `reference-pack.yml`, Phase 8
  — in this repo, not a separate one) read keys from Actions secrets only, in
  the one step that needs them; only the publishing job gets `contents:
  write`; they publish derived data to a release asset — never raw licensed
  article text — and **never commit** to the repo. `tests/test_workflows.py`
  checks these rules.

### Periodic check (before each release, or when the user asks "is it secure?")
```bash
gitleaks git --redact .                                   # full history
uvx pip-audit --disable-pip -r <(uv export --frozen --no-emit-project --all-extras)   # known CVEs in uv.lock
gh api repos/ithakis/Convexity/secret-scanning/alerts --jq length
gh api repos/ithakis/Convexity/dependabot/alerts --jq '[.[]|select(.state=="open")]|length'
```
Report the results plainly, including "all clean".
