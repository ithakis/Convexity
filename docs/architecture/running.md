# Running, restarting and the dev checkout

[← CLAUDE.md](../../CLAUDE.md) · part of the engineering notes; `§N` references name the original CLAUDE.md sections (map in CLAUDE.md).

## 3. How to run / restart

```bash
# Development checkout (the only dev workflow since v1.14):
uv sync --extra dev --extra desktop   # .venv/ from uv.lock
CONVEXITY_HOME=$(mktemp -d) uv run convexity       # browser mode (convexity.server:main)
CONVEXITY_HOME=$(mktemp -d) uv run convexity-app   # desktop window (convexity.desktop:main)
uv run pytest

# Or double-click the launcher (pid-file cleanup, clears .venv hidden flags,
# then `uv run convexity`):
./packaging/"Launch Dashboard.command"
```

After editing `pyproject.toml` run `uv lock` — CI's `uv sync --locked` and
`uv lock --check` fail on a stale lockfile.

**The installed app is a uv tool, not the checkout** (v1.14). `install.sh`
puts it in `$(uv tool dir)/convexity/` (`~/.local/share/uv/tools/convexity/`)
and `Convexity.app` execs that tool's `bin/convexity-app`. Editing the checkout
therefore does **not** change the user's running app; re-install it
(`CONVEXITY_SOURCE=<checkout> ./install.sh` for unreleased code, plain
`./install.sh` for the latest release) and relaunch.

**conda and the `pt` env are retired** (v1.14, Phase 4).
`requirements.txt` / `environment.yml` are gone; nothing builds or updates
`pt` any more. It may still exist on disk (as may the older QF12) — do not use
or recommend either.

**iCloud hides `.venv`, which breaks the app — ROOT-CAUSED (2026-09-27).**
`~/Documents` is synced by iCloud Desktop & Documents, and iCloud sets the
macOS `UF_HIDDEN` flag on every file under a **dot-named** folder. Python skips
a hidden `.pth` (`uv run convexity` → `No module named 'convexity'`) and Qt its
hidden plugins (`uv run convexity-app` → `Could not find the Qt platform plugin
"cocoa"`). Controlled test in `~/Documents`: a dot-named folder was fully
re-flagged within minutes; a plain folder and folders *created* with a
`.nosync` suffix (dot-named or not) never were. `chflags -R nohidden` does not
last (~20 files/s re-flagged), and **renaming an existing `.venv` to
`.venv.nosync` is not enough** — iCloud keeps flagging items it already
tracks (7k files in 4 min), while a venv *created* as `.nosync` stayed at 0.
**Setup on this Mac:** the real venv is `.venv.nosync`, built fresh
(`UV_PROJECT_ENVIRONMENT=.venv.nosync uv sync --extra dev --extra desktop`),
and `.venv` is a symlink to it, so plain `uv sync` / `uv run` work unchanged
(uv keeps the symlink) — **except when uv must recreate the venv** (a new
Python in `.python-version`, e.g. the 3.14 move): then it replaces the symlink
with a real `.venv` folder that iCloud hides again (verified 2026-09-29). After
such a change run it once as `UV_PROJECT_ENVIRONMENT=.venv.nosync uv sync
--extra dev --extra desktop`. Both names are gitignored. `Launch
Dashboard.command` exports that variable whenever `.venv` is the symlink, and
does the full rebuild by itself when it finds a real `.venv` carrying the flag.
Diagnose with `find .venv/ -flags +hidden | wc -l` (trailing slash: follow the
symlink); a checkout outside `~/Documents` (e.g. `/private/tmp`) is unaffected.
`QT_DEBUG_PLUGINS=1` shows Qt scanning the right directory and finding nothing.

**Agents: never run the app against the user's real data.** Every dev, test
and verification run sets `CONVEXITY_HOME` to a temp dir (§4 "Where user data
lives"); without it a run reads and writes the real data folder, and the first
launch of the app uses the real data. The user's
own app keeps running on 8765 meanwhile; `_pick_port` moves yours to 8766+.
**Use and validate the user's real API keys when developing (standing
instruction from the user, 2026-10-04).** A feature that calls Finnhub or
NVIDIA NIM (news refresh, the News read, company search's AI step, key Test)
is checked live, not only against stubs. Data isolation still holds: a temp
`CONVEXITY_HOME`, with the keys passed as environment variables read from the
real `config.json` without ever printing them:
```bash
CFG="$HOME/Library/Application Support/Convexity/config.json"
export NVIDIA_API_KEY="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("nvidia_api_key",""))' "$CFG")"
export FINNHUB_API_KEY="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("finnhub_api_key",""))' "$CFG")"
CONVEXITY_HOME=$(mktemp -d) uv run convexity
```
Never echo, log, screenshot or commit a key value (§18). Keep live calls small
(a few names, one refresh: both keys have quotas the user's own app shares),
and report what was validated live. `convexity build-reference-pack` still
reads its key from the environment only and runs with a `--limit` of a few
names.

**Sync the installed app after every change on `distribution` (standing
instruction from the user, 2026-10-04).** Whenever a change lands on
`distribution` (a merged PR or a direct push, CI green), end the reply with
the command that brings the user's installed app to that version, in its own
`bash` block, and tell them to quit Convexity fully (⌘Q) and reopen it:
```bash
cd ~/Documents/GitHub/Convexity && git checkout distribution && git pull && CONVEXITY_SOURCE=. ./install.sh
```

**Critical gotchas when restarting:**

1. **System Python is missing yfinance** — always go through `uv run`
   (or the tool's own interpreter). `python -m convexity` with a bare
   interpreter crashes on import.
2. **Port 8765 after a restart** — fixed in v1.14.2: `_pick_port()`'s probe
   used to bind without `SO_REUSEADDR` while the real server binds with it, so
   the ~30 s of TIME_WAIT after any restart pushed the app to 8766+. The probe
   now matches the server; a port something is *listening* on is still refused
   (verified), so `_pick_port()` still falls through to 8766, 8767, 8768, then
   any free port when 8765 is genuinely taken. Check
   `lsof -nP -iTCP -p <PID> | grep LISTEN` to see which port a server bound.
3. **Existing process check** — kill only what you started (keep its PID);
   the user's installed app runs as
   `~/.local/share/uv/tools/convexity/bin/python …/bin/convexity-app`, a
   checkout run as `.venv/bin/convexity`. Never `pkill -f convexity` blindly.
   **Address your server by the port its own PID bound** (`lsof -nP -a -iTCP
   -sTCP:LISTEN -p <pid>`), never by assuming 8765: the user's app takes 8765
   whenever it starts first, and a POST meant for a test server then writes
   into their real portfolios (it happened once, 2026-10-04).
   The launcher stops its own previous run via `.dashboard.pid`.
4. **Python module caching** — restarting the server is the ONLY way to
   pick up changes to `symbol_db.py` or `xlsx_export.py` (or any other
   module). No autoreload.
5. **Background warm-up** — the page runs `warmRecentTabs()` ~1.2 s after the
   open portfolio has its prices and analytics,
   and `preloadFxIndexes()` 1.5 s after that finishes (frontend calls, not
   server startup). They write yfinance deprecation warnings to stdout —
   they look scary but are harmless.
