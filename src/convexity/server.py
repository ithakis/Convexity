"""HTTP server — routes, static file serving, and main() entrypoint."""

import contextlib
import functools
import json
import logging
import mimetypes
import os
import re
import socket
import sys
import threading
import time
import traceback
import warnings
from datetime import UTC, date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

# Suppress noisy warnings BEFORE importing yfinance / pandas.
warnings.filterwarnings("ignore")
try:
    from pandas.errors import Pandas4Warning  # type: ignore

    warnings.simplefilter("ignore", Pandas4Warning)
except Exception:
    pass
warnings.simplefilter("ignore", DeprecationWarning)
warnings.simplefilter("ignore", FutureWarning)

_orig_showwarning = warnings.showwarning


def _showwarning_filter(message, category, filename, lineno, file=None, line=None):
    if "site-packages" in str(filename):
        return
    _orig_showwarning(message, category, filename, lineno, file, line)


warnings.showwarning = _showwarning_filter
logging.getLogger("yfinance").setLevel(logging.CRITICAL)

from convexity import paths as _paths
from convexity import __version__, __version_date__, __version_display__
from convexity import envcheck, keys as _keys, logbuf
from convexity.analytics import (
    analyze_portfolios_multi,
    prefetch_closes,
)
from convexity import jobs
from convexity import books as _books
from convexity import investments as _investments
from convexity.fetcher import fetch_detail, range_history
from convexity.fetcher import stream_quotes as fetcher_stream_quotes
from convexity.fetcher import update_rows

# NB: convexity.frontier (and its numba/mpt dependency, ~1.7s to
# import) is imported lazily at its two call sites below — the MPT/Optimize
# feature is on-demand, so keeping it off the module-load path shaves that
# cost off desktop-app startup. See the _configure_chromium note in desktop.py.
from convexity.fx import fx_index_history, fx_rates
from convexity.helpers import SUPPORTED_FX, _json_default, _safe_json
from convexity import news_sentiment as _ns
from convexity.persistence import (
    _CURRENT_KEY,
    clear_analytics_cache,
    delete_column_view,
    delete_view,
    delete_watchlist,
    delete_weight_preset,
    get_analytics_cache,
    get_mpt_runs,
    list_views,
    list_weight_presets,
    load_column_views,
    load_view,
    load_watchlists,
    rename_view,
    rename_watchlist,
    save_mpt_run,
    save_view,
    set_active_column_view,
    set_builtin_view_acked,
    trading_prefs,
    set_builtin_view_heat,
    set_active_weight_preset,
    set_last_view,
    update_view_prices,
    upsert_analytics_cache,
    upsert_column_view,
    upsert_watchlist,
    upsert_weight_preset,
)

_STATIC_DIR = Path(__file__).parent / "static"
# Largest POST body accepted (Handler._read_json). The biggest real one, a
# saved view carrying its cached rows, is a few megabytes at most.
_MAX_BODY_BYTES = 32 << 20


def _trading(payload: dict) -> dict:
    """The rebalancing calendar and cost a request asks for, the saved
    setting where it doesn't say (Excel export, an older page). The engines
    clean the values (persistence.clean_trading)."""
    return {k: v if payload.get(k) is None else payload[k] for k, v in trading_prefs().items()}


def _rows_summary(rows, period=None) -> str:
    """One-line shape of a rows payload for an error log: row count vs distinct
    symbols (so a repeated-symbol payload is obvious at a glance) and period."""
    if not isinstance(rows, list):
        return f"rows={type(rows).__name__}"
    syms = [r.get("symbol") for r in rows if isinstance(r, dict) and r.get("symbol")]
    out = f"{len(rows)} rows, {len(set(syms))} distinct symbols"
    return out + (f", period={period}" if period else "")


# The Portfolio tab's read-only mirror of the real book (app.js BOOK_KEY), and
# the write routes that may never name it, with the body/query keys that name
# a portfolio there (Handler._writes_book_name). A preset's own "name" is not
# one: a preset may be called anything.
BOOK_VIEW = "__book__"
_BOOK_GUARDED = {"/api/watchlists": ("name",), "/api/portfolio/rename": ("old", "new"),
                 "/api/mpt-runs": ("view",), "/api/weight-presets": ("view",),
                 "/api/weight-presets/active": ("view",), "/api/whatif": ("name",),
                 "/api/weight-presets/optimized": ("view",)}  # fmt: skip


def _whatif():
    """whatif.py, imported on first use (it brings the rebalance engine)."""
    from convexity import whatif

    return whatif


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        msg = format % args
        if "/api/" in msg or msg.startswith('"GET / '):
            print(f"[{self.log_date_time_string()}] {msg}")

    def _read_json(self) -> dict:
        """The POST body as a dict (``{}`` when empty), parsed once by
        do_POST before any route runs."""
        return self._body

    def _parse_body(self) -> dict:
        """Read and validate the POST body; ValueError → do_POST answers 400.

        Done once, up front, so a malformed body is a 400 on every route: inside
        a route, the route's own ``except Exception`` turned it into a 500 with
        a logged traceback. Every route takes a JSON object. The size cap refuses
        a body before reading it, rather than buffering whatever length a client
        claims. The messages are fixed text: the key routes must never echo
        anything from the request back (see _handle_keys_post)."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ValueError("invalid Content-Length") from None
        if length > _MAX_BODY_BYTES:
            raise ValueError("request body too large")
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:  # JSONDecodeError, UnicodeDecodeError
            raise ValueError("request body is not valid JSON") from None
        if not isinstance(body, dict):
            raise ValueError("request body must be a JSON object")
        return body

    def _log_exception(self, route: str, detail: str = "") -> None:
        """Print the in-flight exception's traceback to stderr (→ logbuf, so it
        shows in Settings → Logs even in the desktop app). Call from an
        ``except`` block before answering 500: the response body carries only
        ``str(exc)``, and for a pandas shape error ("float() argument must be
        ... not 'Series'") that names neither the line nor the input — the
        duplicate-symbol 500 was undiagnosable from the log for exactly that
        reason."""
        print(
            f"[{self.log_date_time_string()}] {route} failed" + (f" ({detail})" if detail else ""),
            file=sys.stderr,
        )
        traceback.print_exc()

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, default=_json_default).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _ask_agent(self, text: str, search_id: str) -> None:
        """NDJSON: {type: "step", part, text, s} lines, then {type: "result"}
        or {type: "error"}. A reader that went away cancels the search."""
        from convexity import agent
        from convexity.helpers import Cancelled

        gone, lock = threading.Event(), threading.Lock()

        def send(msg: dict) -> None:
            try:
                with lock:  # tools that run side by side report side by side
                    self.wfile.write(_safe_json(msg))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                gone.set()

        self._begin_ndjson()
        try:
            got = agent.answer(text, search_id, lambda e: send({"type": "step", **e}), gone)
            send({"type": "result", **got})
        except Cancelled:
            return
        except Exception as exc:
            self._log_exception("/api/search", text[:200])
            send({"type": "error", "error": f"{type(exc).__name__}: {exc}"})

    def _begin_ndjson(self) -> None:
        """Headers shared by every NDJSON streaming route."""
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

    def _handle_view_prices(self) -> None:
        """POST {name}: a saved view's rows at today's prices (NDJSON,
        fetcher.update_rows), then ``{"type": "done", prices_at}``. The page asks
        when it opens a portfolio whose prices are old. Nothing is saved when
        Yahoo didn't answer, or when the view was saved again meanwhile."""
        try:
            name = str(self._read_json().get("name") or "")
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})
            return
        view = load_view(name)
        rows, saved_at = view.get("rows") or [], view.get("saved_at")
        if not rows:
            self._send_json(404, {"error": "no saved rows"})
            return
        self._begin_ndjson()
        gen = update_rows(rows, view.get("prices_at") or saved_at)
        now = {r.get("symbol"): r for r in rows}
        try:
            prices_at = None
            for msg in gen:
                new = msg["rows"] if msg["type"] == "prices" else [msg["row"]]
                now.update({r["symbol"]: r for r in new})
                self.wfile.write(_safe_json(msg))
                self.wfile.flush()
                if new:  # saved as it goes: closing the page loses nothing
                    prices_at = update_view_prices(name, saved_at, list(now.values()))
            self.wfile.write(_safe_json({"type": "done", "prices_at": prices_at}))
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            gen.close()

    # ----------------------------- refresh jobs -----------------------------

    def _handle_refresh_job_create(self) -> None:
        payload = self._read_json()
        if payload.get("view") in (jobs.BOOK_VIEW, BOOK_VIEW):
            try:
                _books.expect(payload.get("book_id"))
            except _books.BookMoved as exc:
                self._send_json(exc.status, {"error": exc.message})
                return
        scope = "all" if payload.get("scope") == "all" else "current"
        # Validated here, not in the job thread: a bad value there fails the
        # job long after this request answered 202.
        asked = payload.get("phases")
        asked = asked if isinstance(asked, list) else ["quotes", "news"]
        if payload.get("view") == jobs.BOOK_VIEW:
            # My Investments: the book's own prices and FX only (jobs._run_book_phase).
            syms = _investments.refresh_symbols()
            if not syms:
                self._send_json(400, {"error": "nothing to refresh"})
                return
            job, outcome = jobs.submit(scope="current", phases=["book"], days=None,
                                       entries_by_view={jobs.BOOK_VIEW: ", ".join(syms)})  # fmt: skip
            self._send_refresh_job(job, outcome)
            return
        phases = [p for p in ("quotes", "news") if p in asked]
        if not phases:
            self._send_json(400, {"error": "phases must include quotes or news"})
            return
        days = _ns._clamp_lookback(payload.get("days"))
        on_conflict = "supersede" if payload.get("on_conflict") == "supersede" else "reject"
        context = payload.get("context") if isinstance(payload.get("context"), dict) else None
        # ``background`` is the notification scheduler's alone (jobs.Job): a
        # page that set it would hide its job from the chip and let the next
        # refresh supersede it.
        if context is not None:
            context = {k: v for k, v in context.items() if k != "background"}

        if scope == "all":
            # load_watchlists() IS the set of saved portfolios. Ordered
            # most-recently-saved first so the user's likely-current tab lands
            # first; the client-supplied view/entries/context are ignored.
            watch = load_watchlists()
            meta = (list_views() or {}).get("views") or {}
            names = sorted(
                watch.keys(), key=lambda n: (meta.get(n) or {}).get("saved_at") or "", reverse=True
            )
            entries_by_view = {n: watch[n] for n in names}
            context = None
        else:
            view = str(payload.get("view") or "").strip() or "__current__"
            entries = payload.get("entries") or ""
            if not isinstance(entries, str):
                self._send_json(400, {"error": "entries must be a string"})
                return
            # The book's mirror follows the portfolio showing, whatever the page
            # sent: its copy may be from before a switch.
            if view == BOOK_VIEW and _books.several():
                entries = ", ".join(_investments.book_symbols())
            entries_by_view = {view: entries}
        if not any(v.strip() for v in entries_by_view.values()):
            self._send_json(400, {"error": "nothing to refresh"})
            return

        job, outcome = jobs.submit(
            scope=scope,
            phases=phases,
            days=days,
            entries_by_view=entries_by_view,
            context=context,
            on_conflict=on_conflict,
        )
        self._send_refresh_job(job, outcome)

    def _send_refresh_job(self, job, outcome: str) -> None:
        if outcome == "rejected":
            # 409 + the running job's id: the client attaches to it rather than
            # starting a second one. See the single-flight note in jobs.py.
            self._send_json(
                409,
                {
                    "error": "a refresh is already running",
                    "job_id": job.id,
                    "state": job.state,
                    "snapshot": job.snapshot(),
                },
            )
            return
        self._send_json(202, {"job_id": job.id, "state": job.state, "outcome": outcome})

    def _handle_refresh_job_stream(self, job_id: str, since: int) -> None:
        job = jobs.get(job_id)
        if job is None:
            self._send_json(404, {"error": "unknown job"})
            return
        self._begin_ndjson()
        replay, dropped = job.events_since(since)
        try:
            # Connection frames carry seq 0 and are never replayed; the client
            # must only advance its cursor on nonzero seqs.
            self.wfile.write(
                _safe_json(
                    {
                        "type": "hello",
                        "seq": 0,
                        "job": job.snapshot(),
                        "dropped": dropped,
                        "replay_from": since,
                        "last_seq": job.snapshot()["last_seq"],
                    }
                )
            )
            for frame in replay:
                self.wfile.write(_safe_json(frame))
                since = max(since, frame["seq"])
            self.wfile.flush()
            terminal_seen = any(
                f["type"] in ("done", "error")
                or (f["type"] == "job" and f.get("state") == "cancelled")
                for f in replay
            )
            while not terminal_seen:
                frames = job.wait(since, timeout=15.0)
                if not frames:
                    self.wfile.write(_safe_json({"type": "ping", "seq": 0}))
                    self.wfile.flush()
                    if job.is_terminal():
                        break
                    continue
                for frame in frames:
                    self.wfile.write(_safe_json(frame))
                    since = max(since, frame["seq"])
                    if frame["type"] in ("done", "error") or (
                        frame["type"] == "job" and frame.get("state") == "cancelled"
                    ):
                        terminal_seen = True
                self.wfile.flush()
            self.wfile.write(_safe_json({"type": "end", "seq": 0}))
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            # A dead client is NOT a cancel — the job keeps running and the
            # client reattaches at its last seq. (The deleted standalone news
            # refresh route silenced writes but kept burning API quota.)
            return

    def _serve_static(self, rel_path: str) -> bool:
        fpath = (_STATIC_DIR / rel_path).resolve()
        if not fpath.is_relative_to(_STATIC_DIR.resolve()):
            return False
        if not fpath.is_file():
            return False
        body = fpath.read_bytes()
        ct = mimetypes.guess_type(fpath.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(body)))
        if ct in ("text/css", "application/javascript", "text/javascript"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        self.end_headers()
        self.wfile.write(body)
        return True

    def do_GET(self):
        if not self._request_allowed():
            self._refuse_cross_origin()
            return
        parsed = urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            fpath = _STATIC_DIR / "index.html"
            body = fpath.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store, must-revalidate")
            self.end_headers()
            self.wfile.write(body)
            return
        if parsed.path.startswith("/static/"):
            rel = parsed.path[len("/static/") :]
            if self._serve_static(rel):
                return
            self.send_response(404)
            self.end_headers()
            return
        if parsed.path == "/api/export-progress":
            from convexity import xlsx_export

            self._send_json(200, xlsx_export.PROGRESS)
            return
        if parsed.path == "/api/health":
            # env_ok is find_spec-only (see envcheck._importable) — no imports,
            # no I/O — so it is safe on this hot, every-page-load route. It is
            # what drives the "a required package is missing" banner; the
            # expensive detail lives on /api/runtime-status.
            # llm_ok is equally cheap: the News read's last recorded outcome,
            # no network. False (with llm_error) drives "News read
            # unavailable: <reason>" — the model was retired once and the app
            # kept showing August's sentiment without a word.
            llm = _ns.llm_status()
            self._send_json(
                200,
                {
                    "ok": True,
                    "ts": datetime.now(UTC).isoformat(),
                    "version": __version__,
                    "version_date": __version_date__,
                    "env_ok": envcheck.status()["ok"],
                    "llm_ok": llm.get("ok"),
                    "llm_error": llm.get("error"),
                    # Where the user's data lives (Settings -> About). A local path
                    # on a 127.0.0.1-only server, shown to the one local user.
                    "data_dir": str(_paths.data_dir()),
                    # Drives the first-run "Add your free API keys" banner. Module
                    # globals, so still cheap; booleans only.
                    "finnhub_key_set": bool(_ns.FINNHUB_API_KEY),
                    "nvidia_key_set": bool(_ns.NVIDIA_API_KEY),
                },
            )
            return
        if parsed.path == "/api/keys":
            # Settings -> API keys. Booleans + source names only (keys.status).
            self._send_json(200, _keys.status())
            return
        if parsed.path.startswith("/api/investments"):
            self._handle_investments_get(parsed)
            return
        if parsed.path == "/api/watchlists":
            self._send_json(200, {"watchlists": load_watchlists()})
            return
        if parsed.path == "/api/views":
            self._send_json(200, list_views())
            return
        if parsed.path == "/api/column-views":
            raw = load_column_views()
            self._send_json(
                200,
                {
                    "builtins": ["Default", "Fundamentals", "Momentum", "Manager"],
                    "custom": raw.get("custom_views") or {},
                    "builtin_overrides": raw.get("builtin_overrides") or {},
                    "active": raw.get("active_view") or "Default",
                },
            )
            return
        if parsed.path.startswith("/api/views/"):
            name = unquote(parsed.path[len("/api/views/") :])
            view = load_view(name)
            # Backfill news_sentiment on row payloads from the rehydrated
            # in-memory cache. Views saved before sentiment was fetched
            # carry news_sentiment: None on disk; pulling from the disk-
            # backed news cache lets the NS column render on launch
            # without forcing the user to open the News tab first.
            if isinstance(view, dict):
                rows = view.get("rows")
                if isinstance(rows, list):
                    for row in rows:
                        if not isinstance(row, dict):
                            continue
                        if row.get("news_sentiment"):
                            continue
                        sym = str(row.get("symbol") or "").strip().upper()
                        if not sym:
                            continue
                        cached = _ns.get_cached_sentiment(sym)
                        if cached:
                            row["news_sentiment"] = cached
            self._send_json(200, {"view": view, "name": name})
            return
        if parsed.path == "/api/fx-rates":
            q = parse_qs(parsed.query)
            base = (q.get("base") or ["USD"])[0].strip().upper() or "USD"
            try:
                self._send_json(200, fx_rates(base))
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/fx-index":
            q = parse_qs(parsed.query)
            ccy = (q.get("ccy") or ["USD"])[0].strip().upper() or "USD"
            period = (q.get("period") or ["1y"])[0].strip() or "1y"
            try:
                series = fx_index_history(ccy, period=period)
                self._send_json(200, {"ccy": ccy, "period": period, "index": series})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/fx-indexes-bulk":
            q = parse_qs(parsed.query)
            period = (q.get("period") or ["1y"])[0].strip() or "1y"
            ccys = [
                c.strip().upper()
                for c in (q.get("ccys") or [",".join(SUPPORTED_FX)])[0].split(",")
                if c.strip()
            ]
            ccys = [c for c in ccys if c in SUPPORTED_FX]
            results: dict[str, list] = {}
            for c in ccys:
                try:
                    results[c] = fx_index_history(c, period) or []
                except Exception:
                    results[c] = []
            self._send_json(200, {"period": period, "indexes": results})
            return
        if parsed.path == "/api/detail":
            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            if not sym:
                self._send_json(400, {"error": "symbol required"})
                return
            try:
                payload = fetch_detail(sym)
                self._send_json(200, payload)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/symbol-names":
            # Company names for constituent pills whose rows aren't built yet
            # (an edit waiting for Refresh), and each one's exchange for the
            # badge's ".US": the local symbol pack only, no network. Unknown
            # tickers are simply left out.
            from convexity import symbol_db

            q = parse_qs(parsed.query)
            raw = (q.get("s") or [""])[0][:2000]
            names, exchanges = {}, {}
            for tk in {t.strip().upper() for t in raw.split(",") if t.strip()}:
                try:
                    hit = symbol_db.get(tk[:32])
                except Exception:
                    hit = None
                if hit and hit.name:
                    names[tk] = hit.name
                if hit and hit.exchange:
                    exchanges[tk] = hit.exchange
            self._send_json(200, {"names": names, "exchanges": exchanges})
            return
        if parsed.path == "/api/logo-tickers":
            # Which tickers name each symbol's company at the logo hosts
            # (symbol_db.logo_tickers). The local pack only, no network.
            from convexity import symbol_db

            q = parse_qs(parsed.query)
            raw = (q.get("s") or [""])[0][:4000]
            tickers = {}
            for tk in {t.strip() for t in raw.split(",") if t.strip()}:
                try:
                    tickers[tk] = symbol_db.logo_tickers(tk[:32])
                except Exception:
                    tickers[tk] = [tk[:32]]
            self._send_json(200, {"tickers": tickers})
            return
        if parsed.path == "/api/events":
            # The stock window's E and D chart markers (fetcher.fetch_events),
            # each report with its fiscal label (filings.events: Yahoo's
            # cached .info, no Finnhub call).
            from convexity import filings

            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            if not sym:
                self._send_json(400, {"error": "symbol required"})
                return
            try:
                self._send_json(200, filings.events(sym))
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/earnings-history":
            # The E card's filings and the Earnings history pop-up
            # (filings.history): a detail path the page asks on an E hover,
            # an opened card or the button, never when the window opens.
            # Always 200 with a `sec.status` the page explains; Finnhub calls
            # go to the US line, and every link is checked against EDGAR.
            from convexity import filings

            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            if not re.fullmatch(r"[A-Z0-9][A-Z0-9.\-^=]{0,31}", sym):
                self._send_json(400, {"error": "symbol required"})
                return
            try:
                self._send_json(200, filings.history(sym))
            except Exception as exc:
                print(f"[filings] {sym}: {type(exc).__name__}", file=sys.stderr)
                self._send_json(500, {"error": "earnings history failed"})
            return
        if parsed.path == "/api/density":
            # The stock window's σ/μ: a real-world price distribution from the
            # listed options (options_density.py). A network-heavy detail path,
            # asked for after the window has opened, never from fetch_one.
            # Always 200: an unusable chain is {"ok": false, "reason": ...}.
            # The mean is the server's model (capm.py): a `beta` sent by an old
            # page is ignored, never trusted.
            from convexity import options_density
            from convexity.persistence import load_prefs

            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            if not sym:
                self._send_json(400, {"error": "symbol required"})
                return
            try:
                h = int((q.get("h") or ["365"])[0])
            except ValueError:
                h = 365
            self._send_json(200, options_density.density(sym, h, load_prefs()))
            return
        if parsed.path == "/api/history":
            # Intraday half of the chart granularity ladder (1M/3M/6M). Kept off
            # /api/detail on purpose: the modal must open instantly on the daily
            # payload, and this is fetched lazily only when the user picks one of
            # those tabs. `bench` is comma-separated because the client already
            # knows which overlays it's showing and which sector ETF applies —
            # asking it saves a Ticker.info round-trip here.
            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            rng = (q.get("range") or [""])[0].strip().upper()
            bench = [b for b in (q.get("bench") or [""])[0].split(",") if b.strip()]
            if not sym or not rng:
                self._send_json(400, {"error": "symbol and range required"})
                return
            try:
                self._send_json(200, range_history(sym, rng, bench))
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/refresh-job/current":
            # One cheap call on page load answers "is something running that I
            # should reattach to?" — which is what lets a job survive a full
            # browser reload, not just a tab switch.
            j = jobs.current()
            # A background pass (notifications, Phase 9) is not the owner's:
            # nothing to reattach the chip to.
            self._send_json(200, {"job": j.snapshot() if j and not j.background else None})
            return
        if parsed.path == "/api/notifications":
            # Phase 9: what the page polls (a toast in browser mode, the badge),
            # and whether an automatic update saved something to read again.
            from convexity import auto_refresh, notify

            try:
                since = int((parse_qs(parsed.query).get("since") or ["0"])[0])
            except ValueError:
                since = 0
            self._send_json(200, {**notify.outbox(since), "auto": auto_refresh.status()})
            return
        if parsed.path.startswith("/api/refresh-job/") and parsed.path.endswith("/stream"):
            job_id = parsed.path[len("/api/refresh-job/") : -len("/stream")]
            q = parse_qs(parsed.query)
            try:
                since = int((q.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            self._handle_refresh_job_stream(job_id, since)
            return
        if parsed.path == "/api/mpt-runs":
            # Last-3 run history per portfolio: `last` (newest, restored on open)
            # plus `runs` (the ≤3 list rendered under Apply to Portfolio), and
            # `plug`: the settings the Weight Center's "Optimize and save as a
            # set" runs with (the newest run's, cleaned; frontier.plug_params).
            q = parse_qs(parsed.query)
            view = (q.get("view") or [""])[0].strip()
            runs = get_mpt_runs(view)
            from convexity.frontier import plug_params

            self._send_json(
                200, {"last": (runs[0] if runs else None), "runs": runs, "plug": plug_params(runs)}
            )
            return
        if parsed.path == "/api/whatif/book":
            # The showing book's weights for the Weight Center and the weights
            # row (whatif.book_view): computed from the page, never a write.
            q = parse_qs(parsed.query)
            syms = [
                x.strip().upper() for x in (q.get("symbols") or [""])[0].split(",") if x.strip()
            ]
            view = (q.get("view") or [""])[0].strip() or None
            self._whatif(lambda: _whatif().book_view(view, syms[:500], (q.get("ccy") or [None])[0]))
            return
        if parsed.path == "/api/risk-free-history":
            q = parse_qs(parsed.query)
            ccy = (q.get("ccy") or ["USD"])[0].strip() or "USD"
            lb = (q.get("lookback") or ["3Y"])[0].strip() or "3Y"
            try:
                from convexity.frontier import _risk_free_history

                self._send_json(200, _risk_free_history(ccy, lb))
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/weight-presets":
            view = (parse_qs(parsed.query).get("view") or [""])[0].strip()
            self._send_json(200, list_weight_presets(view))
            return
        if parsed.path == "/api/analytics-cache":
            view = (parse_qs(parsed.query).get("view") or [""])[0].strip()
            self._send_json(200, {"cache": get_analytics_cache(view)})
            return
        if parsed.path == "/api/news-sentiment":
            # Cache-only: opening the News tab must never spend NIM quota.
            # Scoring happens in the refresh job (jobs.py), nowhere else.
            q = parse_qs(parsed.query)
            symbols = [
                s.strip().upper() for s in (q.get("symbols") or [""])[0].split(",") if s.strip()
            ]
            if not symbols:
                self._send_json(400, {"error": "symbols required"})
                return
            days = (q.get("days") or [None])[0]
            self._send_json(
                200, {"sentiment": _ns.get_cached_sentiments(symbols, days), "status": _ns.status()}
            )
            return
        if parsed.path == "/api/news-market":
            days = (parse_qs(parsed.query).get("days") or [None])[0]
            self._send_json(
                200,
                {
                    "sentiment": _ns.get_cached_market(days),
                    "articles": _ns.get_cached_market_articles(days),
                    "status": _ns.status(),
                },
            )
            return
        if parsed.path == "/api/news-tape":
            q = parse_qs(parsed.query)
            symbols = [
                s.strip().upper() for s in (q.get("symbols") or [""])[0].split(",") if s.strip()
            ]
            try:
                # Cache-only read — safe to call on every panel open.
                self._send_json(200, {"articles": _ns.get_cached_articles(symbols)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/logs":
            # Backend console tail for Settings -> Logs. Poll-based: the client
            # passes the last seq it rendered and gets only what is newer, so
            # an open panel costs one small response every ~1.5s and nothing at
            # all when closed.
            qs = parse_qs(parsed.query)
            try:
                since = int((qs.get("since") or ["0"])[0])
            except ValueError:
                since = 0
            try:
                limit = max(1, min(4000, int((qs.get("limit") or ["1000"])[0])))
            except ValueError:
                limit = 1000
            self._send_json(200, logbuf.read(since=since, limit=limit))
            return
        if parsed.path == "/api/runtime-status":
            # Cheap counterpart to /api/news-diagnostics: "is the ML model
            # running, and if not, why" plus the dependency self-check — with no
            # history load and no price fetch. Settings -> Models & Data calls
            # this on open; the News tab's heavy diagnostics panel keeps using
            # compute_diagnostics().
            #
            # Deliberately NOT folded into /api/health: runtime_status() calls
            # ml_sentiment._load(), which imports lightgbm/scipy/sklearn, reads a
            # 2**18-float32 idf vector and constructs a Booster. /api/health runs
            # on every page load, so that cost belongs on an opt-in route where
            # it is paid once and then cached process-wide by _STATE.
            try:
                from convexity import ml_sentiment as _ml

                ml = _ml.runtime_status()
            except Exception as exc:
                # Same shape as compute_diagnostics()'s except-branch so the
                # frontend renders one thing regardless of which route served it.
                ml = {
                    "available": False,
                    "reason": f"{type(exc).__name__}: {exc}",
                    "model_dir": "",
                    "model_dir_exists": False,
                    "version": "",
                }
            try:
                st = _ns.status()
                # Booleans only — never serve key material to the frontend.
                from convexity import lexicon as _lex

                keys = {
                    "finnhub_key_set": bool(st.get("finnhub_key_set")),
                    "nvidia_key_set": bool(st.get("nvidia_key_set")),
                    "llm_model": st.get("llm_model", ""),
                    "llm_ok": st.get("llm_ok"),
                    "llm_error": st.get("llm_error"),
                    "lexicon_available": _lex._load(),
                }
            except Exception:
                keys = {}
            try:
                from convexity import reference_pack

                reference = reference_pack.status()
            except Exception as exc:
                reference = {"state": "failed", "error": f"{type(exc).__name__}: {exc}"}
            try:
                from convexity import symbol_db

                symbols = symbol_db.status()
            except Exception as exc:
                symbols = {"state": "failed", "error": f"{type(exc).__name__}: {exc}"}
            self._send_json(
                200,
                {
                    "ml": ml,
                    "reference": reference,
                    "symbols": symbols,
                    "env": envcheck.status(),
                    "keys": keys,
                    "version": __version__,
                    "version_date": __version_date__,
                },
            )
            return
        if parsed.path == "/api/reference-pack":
            from convexity import reference_pack

            self._send_json(200, reference_pack.status())
            return
        if parsed.path == "/api/prefs":
            # Settings -> General "Default currency", and My Investments'
            # benchmark: allow-listed values only (persistence.load_prefs).
            from convexity.persistence import load_prefs

            self._send_json(200, load_prefs())
            return
        if parsed.path == "/api/beta-scatter":
            # The model card's beta chart: the return pairs the beta was
            # measured on (capm.scatter; detail path, one cached bulk read).
            from convexity import capm
            from convexity.persistence import load_prefs

            q = parse_qs(parsed.query)
            sym = (q.get("symbol") or [""])[0].strip().upper()
            ccy = (q.get("ccy") or [""])[0].strip() or None
            if not sym:
                self._send_json(400, {"error": "symbol required"})
                return
            try:
                out = capm.scatter(sym, load_prefs(), ccy)
            except Exception as exc:
                print(f"[beta-scatter] {type(exc).__name__}: {exc}")
                out = None
            self._send_json(200, out or {"x": [], "y": []})
            return
        if parsed.path == "/api/erp-history":
            # Settings -> Model price: each market's historical premium and the
            # evidence behind the default (package data, no network).
            from convexity import capm

            h = capm.erp_history()
            self._send_json(200 if h else 404, h or {"error": "no history table"})
            return
        if parsed.path == "/api/target-track-record":
            # The app's own point-in-time record of analyst targets, scored
            # against the price 12 months on (analyst_targets.track_record).
            try:
                from convexity import analyst_targets as _at

                self._send_json(200, _at.track_record())
            except Exception as e:
                self._send_json(500, {"error": f"{type(e).__name__}: {e}"})
            return
        if parsed.path == "/api/news-diagnostics":
            try:
                from convexity import ml_sentiment as _ml
                from convexity import news_diagnostics as _nd

                ml = _ml._load()
                horizon = int((ml.get("cal") or {}).get("horizon_days") or 1)
                if (parse_qs(parsed.query).get("source") or [""])[0] == "reference":
                    # Track record -> "Model (500 names)": the reference
                    # pack's history, forward returns already joined.
                    self._send_json(200, _reference_diagnostics(horizon))
                    return
                out = _nd.compute(_ns._history_load(), market_horizon=horizon)
                # Why each engine is (not) producing reads — set on every
                # response so the UI can tell "not running" from "too early".
                out["market_runtime"] = _ml.runtime_status()
                out["news_runtime"] = _ns.llm_status()
                self._send_json(200, out)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/export-xlsx":
            try:
                from convexity import xlsx_export  # lazy: openpyxl is slow to import
                from convexity import capm
                from convexity.persistence import load_prefs

                meta = list_views().get("views") or {}
                full: dict[str, dict] = {}
                for name in meta:
                    if not name or name in (_CURRENT_KEY, BOOK_VIEW):
                        continue
                    full[name] = load_view(name)
                # My Investments' Positions and Ledger sheets (Phase 4), in
                # the page's display currency.
                qs = parse_qs(parsed.query)
                ccy = (qs.get("ccy") or ["USD"])[0].upper()
                ccy = ccy if ccy in SUPPORTED_FX else "USD"
                # At launch the page may still be computing (~20 s cold);
                # page() then waits for it: say so, not a bare "exporting".
                xlsx_export.PROGRESS.update(
                    step=_books.phrase("reading your book"), done=0, total=0
                )
                with _books.pin():  # the page and its risk: one portfolio
                    try:
                        book = _investments.page(ccy)
                    except Exception as exc:  # the research sheets still export
                        print(f"[export] book skipped: {type(exc).__name__}", file=sys.stderr)
                        book = None
                    has_book = bool(book and not book.get("empty") and book.get("headline"))
                    if has_book:
                        xlsx_export.PROGRESS.update(
                            step="reading your holdings' history", done=0, total=0
                        )
                        try:
                            book = {**book, "risk": _investments.holding_risk(ccy)}
                        except Exception as exc:  # the rest of the sheet still exports
                            print(
                                f"[export] holding risk skipped: {type(exc).__name__}",
                                file=sys.stderr,
                            )
                        try:  # the Events sheet: the same caches as the view, no fetch
                            book = {**book, "events": _investments.events_now(ccy)}
                        except Exception as exc:
                            print(f"[export] events skipped: {type(exc).__name__}", file=sys.stderr)
                if not full and not has_book:
                    self._send_json(404, {"error": "no saved portfolios to export"})
                    return
                # In the page's currency, like the book: the analytics the
                # tabs already computed are then cache hits.
                blob = xlsx_export.build_workbook(
                    full,
                    analytics_runner=functools.partial(analyze_portfolios_multi, **trading_prefs()),
                    prefetch=prefetch_closes,
                    period="1Y",
                    display_ccy=ccy,
                    book=book if has_book else None,
                    model_runner=lambda rows: capm.for_rows(rows, load_prefs()),
                )
                stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
                fname = f"convexity_export_{stamp}.xlsx"
                self.send_response(200)
                self.send_header(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
                self.send_header("Content-Disposition", f'attachment; filename="{fname}"')
                self.send_header("Content-Length", str(len(blob)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(blob)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            finally:  # an early answer must not leave a step for the next export's poll
                if "convexity.xlsx_export" in sys.modules:
                    sys.modules["convexity.xlsx_export"].PROGRESS.update(step="", done=0, total=0)
            return
        self.send_response(404)
        self.end_headers()

    # ------------------------- request-origin guard -------------------------
    # The server binds 127.0.0.1, but the user's browser is a client too: any
    # web page open in it can send requests here. Three layers, applied at the
    # top of do_GET / do_POST / do_DELETE (v1.15):
    #   * Host must be a loopback name (all methods). A DNS-rebinding page makes
    #     its own hostname resolve to 127.0.0.1, which makes it *same-origin*
    #     with us — it could then read /api/watchlists (real holdings) and
    #     skip every CORS check. It cannot forge the Host header, though.
    #   * Origin, when the browser sends one (every non-GET fetch does, even
    #     same-origin), must be this server (POST/DELETE).
    #   * POST bodies must be application/json. A text/plain / form POST is a
    #     CORS "simple request": sent cross-site with no preflight. JSON forces
    #     a preflight, and there is no do_OPTIONS, so it fails (501).
    # DELETE needs no JSON rule: it is never a simple request, so a
    # cross-site DELETE always preflights and fails the same way.
    # A missing Host/Origin is allowed: browsers always send Host and send
    # Origin on every request that matters here, so only non-browser local
    # clients (curl, tests, the desktop readiness probe) omit them.

    _LOOPBACK_NAMES = ("127.0.0.1", "localhost", "[::1]")

    def _host(self) -> str:
        return (self.headers.get("Host") or "").strip().lower()

    def _host_ok(self) -> bool:
        host = self._host()
        if not host:
            return True
        name = host if host.endswith("]") else host.rsplit(":", 1)[0]
        return name in self._LOOPBACK_NAMES

    def _origin_ok(self) -> bool:
        origin = (self.headers.get("Origin") or "").strip().lower()
        if not origin:
            return True
        host = self._host()
        return bool(host) and origin in (f"http://{host}", f"https://{host}")

    def _request_allowed(self, require_json: bool = False) -> bool:
        if not self._host_ok():
            return False
        if self.command != "GET" and not self._origin_ok():
            return False
        if require_json:
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype != "application/json":
                return False
        return True

    def _refuse_cross_origin(self) -> None:
        # Drain a declared body so the connection stays well-formed.
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if 0 < length <= 1 << 20:
                self.rfile.read(length)
        except (ValueError, OSError):
            pass
        print(
            f"[{self.log_date_time_string()}] refused cross-origin {self.command} "
            f"{urlparse(self.path).path}",
            file=sys.stderr,
        )
        self._send_json(403, {"error": "cross-origin request refused"})

    def _handle_keys_post(self, path: str) -> None:
        """POST /api/keys and /api/keys/test (do_POST has already applied the
        origin guard). Nothing in these branches may put
        the request body, a key or an exception message into a response or a
        log line: every error answer is fixed text (keys.InvalidKey carries
        fixed text too), and no traceback is printed — a frame's locals would
        be one repr away from the key."""
        payload = self._read_json()
        provider = payload.get("provider")
        try:
            if path == "/api/keys/test":
                self._send_json(200, _keys.check(provider))
                return
            action = payload.get("action")
            if action == "set":
                self._send_json(200, _keys.save(provider, payload.get("key")))
            elif action == "clear":
                self._send_json(200, _keys.clear(provider))
            else:
                self._send_json(400, {"error": 'action must be "set" or "clear"'})
        except _keys.InvalidKey as exc:
            self._send_json(400, {"error": str(exc)})
        except _keys.ConfigMalformed:
            self._send_json(
                409,
                {
                    "error": "config.json is not valid JSON, so it was left untouched. "
                    "Fix or delete it, then save the key again.",
                    "config_path": str(_paths.config_file()),
                },
            )
        except Exception as exc:
            print(f"[keys] {path} failed: {type(exc).__name__}", file=sys.stderr)
            self._send_json(500, {"error": f"internal error ({type(exc).__name__})"})

    # ----------------------------- My Investments ----------------------------

    def _writes_book_name(self, parsed, payload: dict) -> bool:
        """Refuse a portfolio write that names the real book's pinned tab.

        ``__book__`` is the Portfolio tab's read-only mirror of My Investments
        (app.js BOOK_KEY): its constituents and weights come from the ledger,
        so no watchlist, preset, rename, MPT run or delete may use the name.
        Only its cached rows (POST /api/views/__book__) are written, like any
        tab's. Answers 400 and returns True when it refused."""
        if parsed.path.startswith("/api/views/"):
            names = [unquote(parsed.path[len("/api/views/") :])] if self.command == "DELETE" else []
        else:
            q, keys = parse_qs(parsed.query), _BOOK_GUARDED.get(parsed.path, ())
            names = [payload.get(k) for k in keys] + [(q.get(k) or [""])[0] for k in keys]
        if any(str(n or "").strip() == BOOK_VIEW for n in names):
            self._send_json(
                400, {"error": "My Investments is read-only here; change it on its own page"}
            )
            return True
        return False

    def _whatif(self, compute) -> None:
        """Answer a what-if route (whatif.py): 200 with its payload, or
        {error, message} with 400 bad input, 409 another portfolio showing
        (BookMoved) or a book still waiting for its split history, 422 a book
        that can't be computed or holds nothing."""
        wi = _whatif()
        try:
            out = compute()
        except (wi.WhatIfError, _books.BookMoved, _books.Refused) as exc:
            code = getattr(exc, "code", type(exc).__name__)
            self._send_json(exc.status, {"error": code, "message": exc.message})
            return
        except Exception as exc:
            self._log_exception(self.path.split("?")[0])
            self._send_json(500, {"error": f"internal error ({type(exc).__name__})"})
            return
        self._send_json(200, out)

    def _handle_investments_get(self, parsed) -> None:
        """The real book (investments.py). GETs never write the book file."""
        q = parse_qs(parsed.query)
        book_id = _books.showing()

        def send(out: dict) -> None:
            self._send_json(200, {**out, "book_id": book_id})

        try:
            # One portfolio for the whole answer, and the answer says which.
            with _books.pin(book_id):
                if parsed.path == "/api/investments":
                    ccy = (q.get("ccy") or [None])[0]
                    if (q.get("cached") or [""])[0] != "1":
                        send(_investments.page(ccy))
                    # The last good page, for an instant first paint; the page
                    # asks for the fresh one straight after.
                    elif last := _investments.cached_page(ccy):
                        send(last)
                    else:
                        self._send_json(200, {"nocache": True})
                elif parsed.path == "/api/investments/books":
                    self._send_json(
                        200, _investments.books_state((q.get("facts") or [""])[0] == "1")
                    )
                elif parsed.path == "/api/investments/risk":
                    # The Drivers view: ten years of closes per holding, on demand.
                    send(_investments.holding_risk_payload((q.get("ccy") or [None])[0]))
                elif parsed.path == "/api/investments/attention/extras":
                    # Attention full screen: charts and past results, asked for
                    # once the screen is open, never on the page's path.
                    syms = [x for x in (q.get("symbols") or [""])[0].split(",") if x]
                    ccy = (q.get("ccy") or [None])[0]
                    self._send_json(200, {"extras": _investments.attention_extras(syms, ccy)})
                elif parsed.path == "/api/investments/events":
                    # The Events view (P6): the two event caches, filtered by
                    # this portfolio's holdings; never a fetch, never a model.
                    send(_investments.events_now((q.get("ccy") or [None])[0]))
                elif parsed.path == "/api/investments/attention":
                    # The topbar badge: from the computed page only, never a compute.
                    send(_investments.attention_now((q.get("ccy") or [None])[0]))
                elif parsed.path == "/api/investments/recap":
                    # The weekly recap (Phase 9), from a computed page only.
                    from convexity import notify

                    send({"recap": notify.latest_recap()})
                elif parsed.path == "/api/investments/symbols":
                    self._send_json(200, {"symbols": _investments.book_symbols()})
                elif parsed.path == "/api/investments/lookup":
                    q_text = (q.get("q") or [""])[0][:80]
                    self._send_json(200, {"hits": _investments.lookup(q_text)})
                elif parsed.path == "/api/investments/price":
                    sym = (q.get("symbol") or [""])[0].strip()[:32]
                    day = (q.get("date") or [""])[0].strip()
                    try:
                        date.fromisoformat(day)
                        if not sym:
                            raise ValueError
                    except ValueError:
                        self._send_json(400, {"error": "symbol and date required"})
                        return
                    self._send_json(200, _investments.price_on(sym, day))
                else:
                    self._send_json(404, {"error": "not found"})
        except Exception as exc:
            print(f"[investments] GET {parsed.path} failed: {type(exc).__name__}", file=sys.stderr)
            self._send_json(500, {"error": f"internal error ({type(exc).__name__})"})

    def _investments_import(self, p: dict) -> dict:
        """Read text and files into a proposal (importer.read). Nothing is
        written; the page asks /import/check which rows the ledger would
        refuse, with the rows as it builds them for Apply."""
        from convexity import importer

        ctx = _investments.import_context()
        return importer.read(str(p.get("text") or ""), p.get("files"), base=ctx["base"],
                             aliases=ctx["aliases"], held=ctx["held"])  # fmt: skip

    def _investments_attention(self, path: str, p: dict, ccy) -> dict:
        """The Attention rail's preferences (attention.py): dismiss, snooze,
        mark items seen, change a rule, and a holding's plan and price alerts
        (Phase 8, ``state/plans.json``). Never touches the book file; answers
        the rail as it now reads."""
        from convexity import attention

        a = "/api/investments/attention/"
        sym = p.get("symbol")
        try:
            # A plan is set for what the book holds (no network: the replay);
            # clearing works on any plan, a sold-out holding's included.
            if path in (a + "plan", a + "alert") and sym not in _investments.book_symbols():
                raise ValueError(_books.phrase("that holding isn't in your book"))
            # Today's price from the server's own page, the page's only when
            # the server has none yet.
            price = _investments.price_now(sym, ccy) if isinstance(sym, str) else None
            price = price if price is not None else p.get("price")
            if path == a + "dismiss":
                attention.dismiss(p.get("key"), p.get("level"))
            elif path == a + "snooze":
                attention.snooze(p.get("key"), p.get("until"))
            elif path == a + "seen":
                attention.mark_seen(p.get("items"))
            elif path == a + "rules":
                attention.set_rules(p.get("rules"))
            elif path == a + "plan":
                attention.set_plan(sym, p.get("plan"), price)
            elif path == a + "plan/clear":
                attention.clear_plan(sym)
            elif path == a + "alert":
                attention.add_alert(sym, p.get("level"), price)
            elif path == a + "alert/remove":
                attention.remove_alert(sym, p.get("id"))
            else:
                raise _investments.BookError("not found")
        except attention.PlansUnreadable as exc:
            raise _investments.BookUnreadable(str(exc)) from exc
        except ValueError as exc:
            raise _investments.BookError(str(exc)) from exc
        return _investments.attention_now(ccy)

    def _investments_books(self, path: str, p: dict, ccy) -> dict:
        """Settings -> My Investments, and the pill: the list of portfolios."""
        from convexity import long_run

        book_id, name = p.get("id"), p.get("name")
        changes = {
            "enabled": lambda: _books.set_enabled(p.get("on") is True),
            "add": lambda: _books.add(name),
            "rename": lambda: _books.rename(book_id, name),
            "show": lambda: _books.show(book_id),
            "delete": lambda: (_books.delete(book_id), long_run.forget_book(str(book_id))),
        }
        change = changes.get(path.rsplit("/", 1)[-1])
        if change is None:
            raise _books.Refused("not found", 404)
        return _investments.change_books(change, ccy)

    def _handle_investments_post(self, path: str) -> None:
        """Mutations of the real book. Each answers the new page payload, or
        {error, message}: 400 bad input, 409 stale rev or a damaged file
        (never overwritten), 422 a change the ledger refuses (an oversell)."""
        p = self._read_json()
        rev, entry = p.get("base_rev"), p.get("entry") or {}
        ccy = p.get("ccy") if isinstance(p.get("ccy"), str) else None  # the display currency
        book_id = None
        try:
            if not isinstance(entry, dict):
                raise _investments.BookError("entry must be an object")
            if path.startswith("/api/investments/books/"):
                self._send_json(200, self._investments_books(path, p, ccy))
                return
            # Every change names the portfolio the page was showing, and all of
            # it lands there even if another comes up meanwhile.
            book_id = _books.expect(p.get("book_id"))
            with _books.pin(book_id):
                if path.startswith("/api/investments/attention/"):
                    out = self._investments_attention(path, p, ccy)
                elif path == "/api/investments/entries":
                    out = _investments.add(entry, rev, ccy)
                elif path == "/api/investments/entries/update":
                    out = _investments.update(str(p.get("id") or ""), entry, rev, ccy)
                elif path == "/api/investments/entries/delete":
                    out = _investments.delete(str(p.get("id") or ""), rev, ccy)
                elif path == "/api/investments/undo":
                    out = _investments.undo(rev, ccy)
                elif path == "/api/investments/redo":
                    out = _investments.redo(rev, ccy)
                elif path == "/api/investments/clear":
                    out = _investments.clear(rev, ccy)
                elif path == "/api/investments/import":
                    out = self._investments_import(p)
                elif path == "/api/investments/import/check":
                    out = {"problems": _investments.check_rows(p.get("entries"))}
                elif path == "/api/investments/import/apply":
                    out = _investments.add_batch(p.get("entries"), rev, p.get("aliases"), ccy)
                elif path == "/api/investments/dividends":
                    out = _investments.add_dividends(p.get("entries"), rev, ccy)
                else:
                    self._send_json(404, {"error": "not found"})
                    return
        except (_investments.BookError, _books.BookMoved, _books.Refused) as exc:
            self._send_json(exc.status, {"error": type(exc).__name__, "message": exc.message})
            return
        except Exception as exc:
            print(f"[investments] POST {path} failed: {type(exc).__name__}", file=sys.stderr)
            traceback.print_exc()
            self._send_json(500, {"error": f"internal error ({type(exc).__name__})"})
            return
        self._send_json(200, {**out, "book_id": book_id})

    def do_POST(self):
        # Every POST, not just the key routes: watchlists, views, rename,
        # presets, jobs … all change saved state or spend API quota.
        if not self._request_allowed(require_json=True):
            self._refuse_cross_origin()
            return
        try:
            self._body = self._parse_body()
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return
        parsed = urlparse(self.path)
        if self._writes_book_name(parsed, self._body):
            return
        if parsed.path in ("/api/keys", "/api/keys/test"):
            self._handle_keys_post(parsed.path)
            return
        if parsed.path == "/api/model-download":
            # Settings -> Models & Data "Retry download". Harmless to trigger:
            # it does nothing when the model is present, is single-flight, and
            # the artifact is verified against the SHA-256 pinned in model_fetch.
            from convexity import model_fetch

            self._send_json(202, model_fetch.start(force=True))
            return
        if parsed.path == "/api/reference-pack":
            # Settings -> Models & Data: the download switch and "Check now".
            # Nothing is sent anywhere but the GET of the public pack.
            from convexity import reference_pack

            from convexity import symbol_db

            payload = self._read_json()
            if isinstance(payload.get("enabled"), bool):
                st = reference_pack.set_enabled(payload["enabled"])
                symbol_db.start()  # the symbol pack shares the switch
                self._send_json(200, st)
            elif payload.get("action") == "refresh":
                reference_pack.start(force=True)
                symbol_db.start(force=True)
                self._send_json(202, reference_pack.status())
            else:
                self._send_json(
                    400, {"error": 'expected {"enabled": bool} or {"action": "refresh"}'}
                )
            return
        if parsed.path == "/api/prefs":
            from convexity import auto_refresh, notify
            from convexity.persistence import save_prefs

            saved = save_prefs(self._read_json())
            notify.on_prefs(saved)
            auto_refresh.on_prefs(saved)
            self._send_json(200, saved)
            return
        if parsed.path == "/api/activity":
            # Somebody is using the page: the daily update waits (auto_refresh.py).
            from convexity import auto_refresh

            auto_refresh.touched()
            self._send_json(200, {})
            return
        if parsed.path in ("/api/notifications/test", "/api/notifications/check"):
            # Settings -> Notifications: a test message, or a pass now (a
            # background job: single-flight, so 409 while a refresh runs).
            from convexity import notify

            if parsed.path.endswith("/test"):
                self._send_json(200, {"sent": notify.test_message()})
                return
            job, outcome = notify.run_now()
            code = {"created": 202, "off": 409}.get(outcome, 409)
            self._send_json(code, {"outcome": outcome, "job": job.id if job else None})
            return
        if parsed.path.startswith("/api/investments/"):
            self._handle_investments_post(parsed.path)
            return
        if parsed.path == "/api/whatif":
            # "New My Investments": the showing book copied into a what-if.
            p = self._read_json()
            self._whatif(lambda: _whatif().create(p.get("book_id"), p.get("name"), p.get("ccy")))
            return
        if parsed.path == "/api/whatif/compare":
            p = self._read_json()
            self._whatif(
                lambda: _whatif().compare(
                    p.get("book_id"), p.get("rows"), p.get("weights"), p.get("period") or "1Y",
                    p.get("display_ccy") or "USD", p.get("rebalance"), p.get("tc_bps"),
                )
            )  # fmt: skip
            return
        if parsed.path == "/api/whatif/rebalance":
            # Read-only: the trades to the target, never written, never sent.
            p = self._read_json()
            self._whatif(lambda: _whatif().rebalance_payload(p))
            return
        if parsed.path == "/api/weight-presets/optimized":
            p = self._read_json()
            self._whatif(lambda: _whatif().save_optimized(p))
            return
        if parsed.path == "/api/watchlists":
            try:
                payload = self._read_json()
                watchlists, changed = upsert_watchlist(
                    str(payload.get("name") or ""),
                    str(payload.get("entries") or ""),
                )
                self._send_json(200, {"watchlists": watchlists, "entries_changed": changed})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/column-views":
            try:
                payload = self._read_json()
                raw = upsert_column_view(
                    str(payload.get("name") or ""),
                    payload.get("columns") or [],
                    payload.get("heat"),
                )
                self._send_json(
                    200,
                    {
                        "custom": raw.get("custom_views") or {},
                        "builtin_overrides": raw.get("builtin_overrides") or {},
                        "active": raw.get("active_view") or "Default",
                    },
                )
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/column-views/builtin-heat":
            # Live per-column color-mode toggle on a built-in view. Kept
            # separate from the full upsert above so a heat-only change never
            # freezes the view's columns to a factory-equal override.
            try:
                payload = self._read_json()
                raw = set_builtin_view_heat(
                    str(payload.get("name") or ""),
                    str(payload.get("key") or ""),
                    str(payload.get("mode") or ""),
                )
                self._send_json(
                    200,
                    {
                        "custom": raw.get("custom_views") or {},
                        "builtin_overrides": raw.get("builtin_overrides") or {},
                        "active": raw.get("active_view") or "Default",
                    },
                )
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/column-views/builtin-ack":
            # "Modified · Save" on the column bar. The edit is already saved (it
            # was saved the moment it was made); this only records that the user
            # meant it, so the pill stops nagging. Reverting to factory stays
            # DELETE /api/column-views/<name>.
            try:
                payload = self._read_json()
                raw = set_builtin_view_acked(
                    str(payload.get("name") or ""),
                    bool(payload.get("acked", True)),
                )
                self._send_json(
                    200,
                    {
                        "custom": raw.get("custom_views") or {},
                        "builtin_overrides": raw.get("builtin_overrides") or {},
                        "active": raw.get("active_view") or "Default",
                    },
                )
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/column-views/active":
            try:
                payload = self._read_json()
                raw = set_active_column_view(str(payload.get("name") or ""))
                self._send_json(200, {"active": raw.get("active_view")})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path.startswith("/api/views/"):
            name = unquote(parsed.path[len("/api/views/") :])
            try:
                payload = self._read_json()
                entries = str(payload.get("entries") or "")
                rows = payload.get("rows") or []
                if not isinstance(rows, list):
                    rows = []
                set_last_arg = payload.get("set_last", True)
                saved = save_view(name, entries, rows, set_last=bool(set_last_arg))
                self._send_json(200, {"name": name, "view": saved})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/portfolio/rename":
            try:
                payload = self._read_json()
                old = str(payload.get("old") or "").strip()
                new = str(payload.get("new") or "").strip()
                if not old or not new:
                    self._send_json(400, {"error": "old and new names required"})
                    return
                if old == new:
                    self._send_json(200, {"ok": True, "watchlists": load_watchlists()})
                    return
                wls = rename_watchlist(old, new)
                try:
                    rename_view(old, new)
                except ValueError:
                    rename_watchlist(new, old)
                    raise
                self._send_json(200, {"ok": True, "watchlists": wls})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/last-view":
            try:
                payload = self._read_json()
                set_last_view(str(payload.get("name") or ""))
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/portfolio-analytics-multi":
            rows, period = [], None
            try:
                payload = self._read_json()
                rows = payload.get("rows") or []
                weight_sets = payload.get("weight_sets") or {}
                period = str(payload.get("period") or "1Y")
                display_ccy = str(payload.get("display_ccy") or "USD").strip().upper()
                if (
                    not isinstance(rows, list)
                    or not isinstance(weight_sets, dict)
                    or not weight_sets
                ):
                    self._send_json(
                        400, {"error": "rows[] and weight_sets{name: weights} required"}
                    )
                    return
                results = analyze_portfolios_multi(
                    rows,
                    weight_sets,
                    period,
                    display_ccy=display_ccy,
                    as_traded=payload.get("as_traded") is True,
                    **_trading(payload),
                )
                self._send_json(200, {"results": results} if "error" not in results else results)
            except Exception as exc:
                self._log_exception("/api/portfolio-analytics-multi", _rows_summary(rows, period))
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/efficient-frontier":
            # NDJSON stream: {type:"progress"|"done"|"error"} messages. The client
            # renders a real pct/ETA bar and can cancel (AbortController) — when it
            # disconnects, the next write() raises and we close the generator, which
            # stops the 8-core bootstrap/cloud compute at the next chunk boundary.
            try:
                payload = self._read_json()
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})
                return
            rows = payload.get("rows") or []
            if not isinstance(rows, list) or not rows:
                self._send_json(400, {"error": "rows[] required"})
                return

            def _fnum(key, default):
                try:
                    v = payload.get(key)
                    return float(v) if v is not None else default
                except (TypeError, ValueError):
                    return default

            # Accept real JSON booleans AND the string forms "false"/"0" some
            # clients send (bool("false") is truthy, which would wrongly force
            # fully-invested).
            _fi = payload.get("fully_invested", True)
            fully_invested = str(_fi).strip().lower() not in ("false", "0", "no", "")
            _bounds = payload.get("bounds")
            bounds = _bounds if isinstance(_bounds, dict) else None
            budget = str(payload.get("budget") or "standard")

            from convexity.frontier import compute_efficient_frontier_stream

            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            gen = compute_efficient_frontier_stream(
                rows,
                lookback=str(payload.get("lookback") or "3Y"),
                display_ccy=str(payload.get("display_ccy") or "USD"),
                rf=_fnum("rf", 0.04),
                alpha=_fnum("alpha", 0.95),
                fully_invested=fully_invested,
                bounds=bounds,
                cov_model=str(payload.get("cov_model") or "ledoit"),
                haircut=_fnum("haircut", 0.25),
                budget=budget,
                current_weights=payload.get("current_weights") or {},
                weight_sets=payload.get("weight_sets")
                if isinstance(payload.get("weight_sets"), dict)
                else None,
                **_trading(payload),
            )
            try:
                for msg in gen:
                    self.wfile.write(_safe_json(msg))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                gen.close()  # client cancelled — stop pulling ⇒ compute halts
            except Exception as exc:
                try:
                    self.wfile.write(_safe_json({"type": "error", "error": str(exc)}))
                    self.wfile.flush()
                except Exception:
                    pass
            return

        if parsed.path == "/api/mpt-runs":
            try:
                payload = self._read_json()
                view = str(payload.get("view") or "").strip()
                run = payload.get("run") or {}
                if not view or not isinstance(run, dict):
                    self._send_json(400, {"error": "view and run{} required"})
                    return
                saved = save_mpt_run(view, run)
                self._send_json(200, {"run": saved})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/weight-presets":
            try:
                payload = self._read_json()
                view = str(payload.get("view") or "").strip()
                name = str(payload.get("name") or "").strip()
                weights = payload.get("weights") or {}
                rename_from = payload.get("rename_from")
                set_active = bool(payload.get("set_active", True))
                out = upsert_weight_preset(
                    view,
                    name,
                    weights,
                    rename_from=(str(rename_from).strip() if rename_from else None),
                    set_active=set_active,
                    source=payload.get("source"),
                )
                self._send_json(200, out)
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/weight-presets/active":
            try:
                payload = self._read_json()
                view = str(payload.get("view") or "").strip()
                name = payload.get("name")
                out = set_active_weight_preset(view, (str(name) if name is not None else None))
                self._send_json(200, out)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/analytics-cache":
            try:
                payload = self._read_json()
                view = str(payload.get("view") or "").strip()
                key = str(payload.get("key") or "").strip()
                body = payload.get("payload") or {}
                out = upsert_analytics_cache(view, key, body)
                self._send_json(200, {"cache": out})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if parsed.path == "/api/quotes-stream":
            try:
                payload = self._read_json()
                entries = payload.get("entries") or []
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})
                return

            self._begin_ndjson()
            # Body extracted to fetcher.stream_quotes so this route and the refresh
            # job run one implementation.
            # gen.close() on disconnect is the pattern /api/efficient-frontier
            # already uses: it raises GeneratorExit inside stream_quotes, whose
            # finally de-queues every pending symbol. The old inline version's
            # `return` left a `with ThreadPoolExecutor` block, which JOINED all
            # in-flight futures — so an abandoned 150-symbol build kept hitting
            # Yahoo for another ~30 s.
            gen = fetcher_stream_quotes([str(e) for e in entries])
            try:
                for msg in gen:
                    self.wfile.write(_safe_json(msg))
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                gen.close()
            return

        if parsed.path == "/api/view-prices":
            self._handle_view_prices()
            return

        if parsed.path == "/api/refresh-job":
            self._handle_refresh_job_create()
            return

        if parsed.path.startswith("/api/refresh-job/") and parsed.path.endswith("/cancel"):
            job_id = parsed.path[len("/api/refresh-job/") : -len("/cancel")]
            if jobs.cancel(job_id):
                self._send_json(200, {"ok": True, "state": "cancelled"})
            elif jobs.get(job_id) is None:
                self._send_json(404, {"error": "unknown job"})
            else:
                self._send_json(200, {"ok": False, "state": jobs.get(job_id).state})
            return

        if parsed.path == "/api/search":
            # Company search (search.py): {q} free text, or {query} an edited
            # chip set (validated, never sent to the LLM), plus {offset}.
            # {typing} asks only for local matches, {figures: false} leaves the
            # card figures out, and {query, fill: [tickers]} fetches them.
            # {q, ask, id} streams the AI agent's steps and then its answer
            # (agent.py); {finish: id} makes it answer with what it has.
            from convexity import search

            try:
                payload = self._read_json()
                query = payload.get("query")
                text, query = (
                    str(payload.get("q") or ""),
                    query if isinstance(query, dict) else None,
                )
                if payload.get("typing"):
                    out = search.suggest(text)
                elif payload.get("ask"):
                    self._ask_agent(text, str(payload.get("id") or ""))
                    return
                elif payload.get("finish"):
                    from convexity import agent

                    out = {"ok": agent.finish(str(payload["finish"]))}
                elif isinstance(payload.get("fill"), list):
                    out = search.fill(query or {}, payload["fill"])
                else:
                    out = search.search(
                        text,
                        query,
                        int(payload.get("offset") or 0),
                        int(payload.get("limit") or 5),
                        payload.get("figures") is not False,
                    )
            except (TypeError, ValueError) as exc:
                self._send_json(400, {"error": str(exc)})
                return
            except Exception as exc:
                self._log_exception("/api/search", str(payload)[:200])
                self._send_json(500, {"error": f"{type(exc).__name__}: {exc}"})
                return
            self._send_json(200, out)
            return

        if parsed.path == "/api/model-prices":
            # The grid's Beta and Model price columns: the app's one model
            # (capm.for_rows) at 12 months for the rows the page sends (price,
            # currency, mean target, dividend yield), one batch beta download.
            # A POST because a portfolio's rows don't fit a URL.
            from convexity import capm
            from convexity.persistence import load_prefs

            try:
                payload = self._read_json()
                rows = [r for r in (payload.get("rows") or []) if isinstance(r, dict)][:500]
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})
                return
            try:
                self._send_json(200, {"models": capm.for_rows(rows, load_prefs())})
            except Exception as exc:
                print(f"[model-prices] {type(exc).__name__}: {exc}")
                self._send_json(500, {"error": type(exc).__name__})
            return

        if parsed.path == "/api/next-earnings":
            # The holdings table's Earnings column: the dates cached now, and how
            # many a small background batch is still filling (attention.fill_events).
            from convexity import attention

            try:
                symbols = [str(s).strip().upper() for s in self._read_json().get("symbols") or []]
                due = attention.fill_events(symbols[:500])
                self._send_json(200, {"dates": attention.next_earnings(symbols), "due": due})
            except Exception as exc:
                self._send_json(500, {"error": type(exc).__name__})
            return

        if parsed.path == "/api/news-rescore":
            # Deliberately NOT a job: cache-only, sub-50 ms, no network and no
            # LLM. Changing the News window must repaint immediately.
            try:
                payload = self._read_json()
                symbols = [str(s).strip().upper() for s in (payload.get("symbols") or []) if s]
                days = int(payload.get("days") or 7)
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})
                return
            try:
                self._send_json(200, _ns.rescore_window(symbols, days))
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        self.send_response(404)
        self.end_headers()

    def do_DELETE(self):
        if not self._request_allowed():
            self._refuse_cross_origin()
            return
        parsed = urlparse(self.path)
        if self._writes_book_name(parsed, {}):
            return
        if parsed.path.startswith("/api/views/"):
            name = unquote(parsed.path[len("/api/views/") :])
            try:
                delete_view(name)
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/weight-presets":
            q = parse_qs(parsed.query)
            view = (q.get("view") or [""])[0].strip()
            name = (q.get("name") or [""])[0].strip()
            try:
                out = delete_weight_preset(view, name)
                self._send_json(200, out)
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path == "/api/analytics-cache":
            view = (parse_qs(parsed.query).get("view") or [""])[0].strip()
            try:
                clear_analytics_cache(view)
                self._send_json(200, {"ok": True})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path.startswith("/api/column-views/"):
            name = unquote(parsed.path[len("/api/column-views/") :])
            try:
                raw = delete_column_view(name)
                self._send_json(
                    200,
                    {
                        "custom": raw.get("custom_views") or {},
                        "builtin_overrides": raw.get("builtin_overrides") or {},
                        "active": raw.get("active_view") or "Default",
                    },
                )
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return
        if parsed.path != "/api/watchlists":
            self.send_response(404)
            self.end_headers()
            return
        name = (parse_qs(parsed.query).get("name") or [""])[0]
        try:
            watchlists = delete_watchlist(name)
            self._send_json(200, {"watchlists": watchlists})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def _pick_port(preferred: int = 8765) -> int:
    # The probe must bind the way the real server does. HTTPServer sets
    # allow_reuse_address (SO_REUSEADDR); without it here, a port whose last
    # connections are still in TIME_WAIT (~30 s after any restart) was refused
    # by the probe although the real bind would succeed, so a restarted app
    # drifted to 8766+. SO_REUSEADDR still refuses a port something is actually
    # listening on (EADDRINUSE; verified on macOS), so no live app is shadowed.
    for port in [preferred, 8766, 8767, 8768, 0]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    return preferred


_REF_DIAG_CACHE: dict = {}
# One computation at a time: a second request for the same pack (a reopened
# panel, a double click) waits for the first and then hits the cache, instead
# of computing the same ~1-2 s of statistics again in parallel.
_REF_DIAG_LOCK = threading.Lock()


def _reference_diagnostics(horizon: int) -> dict:
    """The Track record over the reference pack's ~500 names. Computed from
    the records alone (no price download) and cached per pack: the pack
    changes once a day, the panel may be opened many times."""
    from convexity import news_diagnostics as _nd
    from convexity import reference_pack

    info = reference_pack.info()
    if info is None:
        st = reference_pack.status()
        if not st.get("enabled"):
            why = "Reference data is switched off (Settings → Models & Data)."
        elif st.get("installed_error"):
            why = f"The downloaded reference data is not usable: {st['installed_error']}."
        elif (st.get("installed") or {}).get("stale"):
            why = "The reference data is too old to use — the daily build has not published lately."
        elif st.get("state") == "failed":
            why = f"The reference data could not be downloaded: {st.get('error')}."
        else:
            why = "The reference data has not been downloaded yet."
        out = _nd.compute([], market_horizon=horizon)
        out.update(source="reference", reference=None, unavailable=why)
        return out
    key = (info.get("history_sha256"), info.get("model_version"), horizon)
    with _REF_DIAG_LOCK:
        hit = _REF_DIAG_CACHE.get("key") == key and _REF_DIAG_CACHE.get("out")
        if hit:
            return {**hit, "reference": info}  # the pack's age moves on; the stats do not
        out = _nd.compute(
            reference_pack.history_records(), market_horizon=horizon, forward_from_records=True
        )
        out.update(source="reference", reference=info)
        _REF_DIAG_CACHE.update(key=key, out=out)
        return out


def start_server() -> tuple[ThreadingHTTPServer, int]:
    """Bind the dashboard server on a free loopback port and begin serving on
    a daemon background thread. Returns (server, port). Callers should stop
    it via shutdown_server() — shared by browser-mode main() and the desktop
    app (src/convexity/desktop.py), which both need the same port-pick +
    construction but manage their own lifecycle.
    """
    # Tee stdout/stderr into the in-memory ring FIRST, so the Settings -> Logs
    # console captures startup output too (the ml_sentiment load line in
    # particular). Idempotent; harmless in browser mode where a terminal
    # already exists.
    logbuf.install()
    # Dependency self-check, immediately after the tee so the report is visible
    # in Settings -> Logs as well as the terminal. This is the guardrail for the
    # v1.10.0 failure: environment.yml declared lightgbm/scikit-learn but the
    # installed `pt` env was never re-solved, so the ML model was dead in the
    # shipped app with no signal beyond one easily-missed line. Now a stale env
    # announces itself at boot and via env_ok on /api/health (which the frontend
    # turns into a banner). find_spec-only, so this costs no measurable time.
    _missing = envcheck.check()
    if _missing:
        print(envcheck.format_report(_missing), file=sys.stderr)

    def _warm_ml() -> None:
        # Load the ML sentiment artifact off the request path. The load pulls in
        # lightgbm + scipy + sklearn and takes ~3 s; doing it lazily meant the
        # first news refresh raced against it. Warming here (rather than in
        # main()) is deliberate: the desktop app calls start_server() straight
        # from its boot worker and never runs main() (the numba warm-up below
        # lives here for the same reason).
        # Best-effort — _load() never raises, and a failure just leaves the
        # model unavailable with a real reason on /api/runtime-status.
        try:
            # The daily reference pack (Market read anchor + the "Model (500
            # names)" Track record): its own daemon thread, at most once a
            # day, skipped when switched off in Settings (reference_pack.py).
            from convexity import reference_pack

            reference_pack.start()
        except Exception as exc:
            print(f"[reference_pack] start failed: {type(exc).__name__}: {exc}")
        try:
            # The weekly symbol pack (company search, fuzzy names): same
            # switch, its own thread, at most once a week (symbol_db.py).
            from convexity import symbol_db

            symbol_db.start()
        except Exception as exc:
            print(f"[symbols] start failed: {type(exc).__name__}: {exc}")
        try:
            from convexity import ml_sentiment as _mls

            # First run: fetch the Market read model in its own background
            # thread (returns at once) — boot never waits on the network.
            # A no-op when the model is present; status and failures surface
            # in Settings -> Models & Data and the log (model_fetch.py).
            from convexity import model_fetch

            if model_fetch.start()["state"] in model_fetch.IN_FLIGHT:
                return  # the download reloads the model itself when done
            _mls.available()
        except Exception as exc:
            print(f"[ml_sentiment] warm-up failed: {type(exc).__name__}: {exc}")

    threading.Thread(target=_warm_ml, name="cx-warm-ml", daemon=True).start()
    port = _pick_port()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    # Per-connection handler threads (socketserver.ThreadingMixIn) default to
    # non-daemon, which blocks process exit on a stuck/long-lived connection
    # (e.g. an open NDJSON stream) even after shutdown()+server_close(). Mark
    # them daemon so a graceful quit can never hang the process.
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, name="cx-httpd", daemon=True).start()

    def _warm_book() -> None:
        # Compute My Investments once while the window loads (the app opens
        # on it): prices, FX and the benchmark land in the caches and the
        # last good page on disk, so the first request answers at once.
        from convexity.persistence import load_prefs

        _investments.warm(load_prefs().get("default_ccy"))

    def _warm_optimizer() -> None:
        # Import mpt off the request path: the import JIT-compiles numba
        # (~1.7 s cached, ~7 s after an install). Here rather than in main()
        # so the desktop app gets it too; My Investments' risk share and the
        # first Optimize click both need it.
        try:
            import importlib

            importlib.import_module("convexity.mpt")  # import triggers _warm_jit()
        except Exception:
            pass

    threading.Thread(target=_warm_optimizer, name="cx-warm-mpt", daemon=True).start()

    # Central-bank policy rates (BIS) for the currencies without a CME future:
    # the model price's rf. Fetched here so no request waits on BIS.
    def _warm_rates() -> None:
        from convexity import options_density

        options_density.warm_policy_rates()

    threading.Thread(target=_warm_rates, name="cx-warm-rates", daemon=True).start()
    threading.Thread(target=_warm_book, name="cx-warm-book", daemon=True).start()
    # Phase 9: the notification scheduler (a minute tick; its passes are
    # background jobs, so single-flight with every refresh).
    from convexity import auto_refresh, event_study, long_run, news_watch, notify

    notify.SCHEDULER.start()
    # The monthly long-history pass: the same kind of job, and it waits its turn.
    long_run.SCHEDULER.start()
    # The held shares' news, once their reads are days old: the same again.
    news_watch.SCHEDULER.start()
    # The Events view's numbers and notes (P6): the same again.
    event_study.SCHEDULER.start()
    # Everything once a day, prices while markets are open.
    auto_refresh.SCHEDULER.start()
    return server, port


def shutdown_server(server: ThreadingHTTPServer) -> None:
    """Stop the server and force-terminate the process immediately.

    fetch_one/analytics/news_sentiment all use module-level
    concurrent.futures.ThreadPoolExecutor pools for yfinance/NIM calls;
    ThreadPoolExecutor registers an atexit hook that joins any in-flight work
    before a normal interpreter shutdown can complete, which can stall
    process exit for as long as the slowest pending network call takes. The
    existing browser-mode launcher (Launch Dashboard.command) already avoids
    this by killing the process outright (SIGTERM's default disposition is
    an unclean, instant stop — no different from SIGKILL here, since nothing
    catches it); os._exit() gives the same guarantee from inside the process
    itself so a desktop-app quit can never hang. The OS reclaims the socket
    and threads either way.
    """
    # Cancel background refresh jobs and give an in-flight save_view a moment
    # to land. Persistence writes are atomic, but os._exit(0) below would
    # otherwise abandon one mid-write and leave an orphan temp file beside it.
    with contextlib.suppress(Exception):
        jobs.shutdown(1.5)
    server.shutdown()
    server.server_close()
    sys.stdout.flush()
    os._exit(0)


def main() -> None:
    server, port = start_server()
    url = f"http://localhost:{port}/"
    print("=" * 60)
    print(f"  Convexity v{__version_display__} running at {url}")
    print("  Open that URL in your browser. Press Ctrl+C to stop.")
    print("=" * 60)

    try:
        # serve_forever() now runs on a background thread (see start_server);
        # block the main thread on an interruptible sleep so Ctrl+C still
        # works the same as when serve_forever() ran here directly.
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        print("\nShutting down...")
        shutdown_server(server)  # os._exit(0) — deliberate fast/clean exit
    except Exception:
        # An unexpected exception (not a normal Ctrl+C) should still surface
        # its traceback and a non-zero exit code — os._exit(0) would swallow
        # both, silently masking a crash from anything checking the exit
        # status. Close the server without force-killing the interpreter.
        server.shutdown()
        server.server_close()
        raise
