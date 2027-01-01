# Versions, releases and open work

[← CLAUDE.md](../../CLAUDE.md) · part of the engineering notes; `§N` references name the original CLAUDE.md sections (map in CLAUDE.md).

## 15. Version tracking

Single source of truth: `__version__` in `src/convexity/__init__.py`
(read it there — do not trust a hardcoded number in this doc). Scheme is `1.X.Y` — X bumps on a major new
feature/release, Y bumps on smaller polish/fixes in between. `CHANGELOG.md`
maps every version to the PR(s) it came from.

The module also exports `__version_date__` (ISO `yyyy-mm-dd`, the release
date of `__version__`) and `__version_display__` (pre-formatted
`"1.5.0 (09 Jul 2026)"` — day-month-year, deliberately different from the
app's general "Jul 9, 2026" date format; this is the one place that uses
day-first). `__version_display__` is what Python-side surfaces (splash,
window title, terminal banner) should use directly; the frontend instead
reads the raw `version`/`version_date` fields from `/api/health` and
formats them with its own `fmtDateDMY()` helper, so both sides format from
the same two source values without duplicating the format string.

**Where it's surfaced:**
- Terminal startup banner (`src/convexity/server.py`'s `main()`) — uses `__version_display__`.
- `GET /api/health` → `{"ok", "ts", "version", "version_date"}` — the frontend's source.
- The app footer/version tag lives in the Analyst Sentiment section's
  coverage-footer row (`.an-coverage-foot` in `app.js`'s
  `renderAnalystDashboard`, right-aligned via `.an-version`), populated by
  `loadAppVersion()` + `versionLabel()`. **Not** a fixed-position page
  overlay — that was removed (the old `#app-footer` div/CSS no longer
  exist); the version tag now only renders where the Analyst Sentiment
  section is in view, which was a deliberate user-requested tradeoff.
- Desktop app splash subtitle and main window title
  (`src/convexity/desktop.py`), both via `__version_display__`.

**When bumping:** update `__version__` and `__version_date__`, add a line
to `CHANGELOG.md`. No other files need touching — every surface above reads
the same two constants (browser mode via `/api/health`, desktop mode via
direct import).

**Reasoning before a bump (standing policy — do not skip):** before touching
`__version__`, reason out loud in the response to the user about whether the
change actually warrants a version increment at all, and if so whether it's
a major (X, new feature) or minor (Y, polish/fix) bump per the scheme above
— then ask the user to confirm before changing the file. Never bump silently,
even for changes that look small; the user wants to make this call
explicitly every time, not have it inferred.

**Versions on `distribution` (the user's call, 2026-10-04):** work on
`distribution` keeps bumping 1.X.Y with a dated CHANGELOG section per version
(1.13.1 onward), but gets **no tags or GitHub Releases** — those versions ship
together as **v2.0.0** when `distribution` becomes `main` (the app's launch).
A Release would also become "Latest", which the installers install.

**GitHub Release per version (standing policy — do not skip).** The
`CHANGELOG.md`-derived timeline lives on GitHub too, not just in the repo:
every version from `v1.0.0` to `v1.13.0` (except 1.11.2 and 1.12.2, which were
never released) has a matching git tag + GitHub Release (`gh release list`), notes copied verbatim from that version's
`CHANGELOG.md` section. **Once a version-bump PR merges to `main`, tag +
release it in the same sitting — this is not a separate/optional step:**
```bash
git tag -a vX.Y.Z <merge-commit-sha> -m "vX.Y.Z — <date>"
git push origin vX.Y.Z
gh release create vX.Y.Z --title "vX.Y.Z — <date>" --notes-file <(sed -n '/^## X.Y.Z/,/^## /p' CHANGELOG.md | sed '1d;$d')
```
(the `sed` slice pulls just that version's section out of `CHANGELOG.md`
between its own header and the next one — adjust the range if it's the
newest entry with no following `## ` line). The merge commit is the tag
target, i.e. what actually landed on `main`, not a branch-tip commit that
may still get rebased. If a version was pushed straight to `main` without a
PR (rare, but see `1.4.2`–`1.4.4` in history), tag that direct commit
instead. A version bump with no changelog section of its own (e.g. `1.4.1`,
whose content got folded into `1.4.2`'s writeup) gets no separate tag/release
— never fabricate release notes to fill the gap.

## 10. Open work + design intent for upcoming passes

### Open work
Tracked as GitHub Issues on `ithakis/Convexity` — label `feature` (planned) or
`idea` (not yet scoped): `gh issue list --label feature` / `--label idea`. The
old root wishlist file was retired in v1.13.1; file new wishlist items as
issues, never back into a file (the issue forms in `.github/ISSUE_TEMPLATE/`
apply `bug` / `feature`). What the finished roadmaps left open (their progress
logs were removed in 1.27.2; the decisions are in §4 and this folder):

- **v2.0.0** — everything on `distribution` (1.14 → today) ships as one release
  when `distribution` becomes `main` (§15). Still to do before it: a clean
  macOS-account install test with the README one-liner (the only realistic
  "new user" test; creating a macOS user is the owner's call), and the
  optional website (Phase 9: static site in `docs/site/`, deployed to
  `ithakis.github.io/Convexity` by a SHA-pinned Pages workflow, no build step,
  no third-party scripts, a `/status` page generated at deploy time from the
  reference pack's `manifest.json`, synthetic screenshots only, 2FA on the
  GitHub account). Out of scope on purpose: signed/notarised bundles,
  hosting the FNSPID data, crowdsourcing scores.
- **Thesis and AI advisor** (new issue, not yet opened). The owner writes a
  thesis in any length; the AI turns it into a card (claim, drivers, KPIs,
  horizon, "I'm wrong if" conditions) the owner confirms. A five-question
  investor profile sets default max weight and stop rules. Output per holding:
  a verdict (intact / watch / challenged / broken), up to three evidence-cited
  bullets and one bounded "consider" tied to the owner's plan; a weekly memo;
  a behavioural coach from the ledger (disposition effect, concentration
  creep). Quality rules: maths computed in code and passed in, typed JSON,
  any claim without a cited evidence ID dropped, a devil's-advocate pass, a
  gold-set eval script and a verdict track record. Framing is thesis review
  and decision support, never "buy X now" — a regulatory flag (SEC/FINRA, FCA,
  MiFID) to take to legal before v2.0 markets it as an "advisor".
- **σ/μ price distribution, Phase 2** — a daily snapshot collector in the
  reference-pack workflow, PIT validation, κ estimated from the snapshots,
  paths pinned to both expiries (§4 "Real-world price distribution").
- **Real modules for `static/js/`** — the files still share one scope; imports
  and exports would show what depends on what. Optional.

Each My Investments / big-feature phase is prototyped with the owner (chat
mockups, then a live demo book) and signed off by them before its PR.

**History is clean — keep it that way.** The repo is **public** as
`ithakis/Convexity` (v1.13.0). Its history was rewritten with `git filter-repo`
before publication to drop every runtime-state file and machine path; the
pre-rename private repo `ithakis/PortfolioTracker` is archived and must stay
private (its PR refs still point at the unscrubbed commits). Nothing that is
committed now can be taken back — see CLAUDE.md §18 before every commit.

### Rename history (for context)
v1.13.0 renamed `portfolio_tracker` → `convexity` everywhere (package, state
files, `~/.convexity/`, bundle ID `com.ithakis.convexity`, log
`~/Library/Logs/Convexity.log`). v1.14 then moved all of it out of the checkout
into the data folder (§2, §4 "Where user data lives"). The migration code for
both was removed in 1.27.2.
