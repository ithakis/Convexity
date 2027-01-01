"""Keeps the data fresh by itself while the app is open (the owner's call,
2027-01-01). Two rules, explained in Settings -> Automatic updates:

- **Once a day, everything.** A day starts at 6:00. From then on, the first
  time nobody has touched Convexity for five minutes, every portfolio, My
  Investments and the news are fetched again: one company at a time, hidden. At
  6:00 nobody is there, so an app left open runs it then; a laptop that was
  asleep runs it later in the day, once it is left alone.
- **Prices, while markets are open.** Every half hour while a market of a
  followed share trades, and once after its close (``notify.due``).

Both are hidden jobs (jobs.py): a refresh the owner asks for stops them. The
daily one remembers which parts are done (``state/auto_refresh.json``) and goes
on from there the next time the app is left alone. What Yahoo refused is tried
again an hour later, three times a day at most.
"""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime, timedelta

from convexity import background, helpers, paths
from convexity.persistence import _atomic_write, _read_json

DAY_STARTS = 6  # local hour
IDLE_S = 300
FIRST_TICK_S = 120  # after launch: the page and its warm-ups go first
TICK_S = 60
RETRY_S = 3600
MAX_TRIES = 3
PAUSE_S = 3.0  # between portfolios
CHUNK = 40  # symbols in one price download
BOOK = "__book__"  # My Investments' tab among the portfolios

# ``active``: when somebody last touched the page. ``seq`` goes up whenever
# saved data changed, so an open page knows to read it again.
_STATE: dict = {"active": time.time(), "ticked": None, "prices": None, "prices_at": None,
                "seq": 0, "running": None}  # fmt: skip


def enabled() -> bool:
    from convexity.persistence import load_prefs

    return load_prefs().get("auto_refresh", True)


def touched() -> None:
    _STATE["active"] = time.time()


def _today(now: float) -> str:
    """The day ``now`` belongs to; before 6:00 it is still yesterday."""
    return (datetime.fromtimestamp(now) - timedelta(hours=DAY_STARTS)).date().isoformat()


# ------------------------------------------------------------- what was done


def _path():
    return paths.state_file("auto_refresh")


def _record(now: float) -> dict:
    """Today's progress. A damaged file, or yesterday's, only means starting
    again; when the last full update finished is carried over."""
    raw = _read_json(_path())
    last = raw.get("finished") if isinstance(raw.get("finished"), str) else None
    if raw.get("day") != _today(now) or not isinstance(raw.get("done"), list):
        return {"day": _today(now), "done": [], "tries": 0, "next": 0, "left": 0, "over": False, "finished": last}  # fmt: skip
    num = {
        k: raw[k] if isinstance(raw.get(k), int | float) else 0 for k in ("tries", "next", "left")
    }
    return {"day": raw["day"], "done": raw["done"], "over": raw.get("over") is True, "finished": last, **num}  # fmt: skip


def _save(rec: dict) -> None:
    _atomic_write(_path(), json.dumps(rec) + "\n")


def _portfolios() -> dict[str, str]:
    """{portfolio: its constituents}, My Investments' tab first."""
    from convexity import investments
    from convexity.persistence import load_watchlists

    held = ", ".join(investments.book_symbols())
    return {**({BOOK: held} if held else {}), **{n: e for n, e in load_watchlists().items() if e.strip()}}  # fmt: skip


# -------------------------------------------------------------- when it's due


def daily_due(now: float) -> bool:
    rec = _record(now)
    return not rec["over"] and now >= rec["next"] and now - _STATE["active"] >= IDLE_S


def prices_due(now: float) -> str | None:
    """Only the exchange counts here, so the constituents as typed will do."""
    from convexity import investments, jobs, notify
    from convexity.persistence import load_watchlists

    syms = {s for e in load_watchlists().values() for s in jobs._parse_entries(e)}
    syms.update(investments.held_symbols())
    last = _STATE["prices"]
    return notify.due(datetime.fromtimestamp(now, UTC), syms,
                      datetime.fromtimestamp(last, UTC) if last else None)  # fmt: skip


def tick(now: float | None = None, *, submit=None) -> str | None:
    """Once a minute: start what is due, when nothing else is running."""
    now = time.time() if now is None else now
    before, _STATE["ticked"] = _STATE["ticked"], now
    if before is not None and now - before > 3 * TICK_S:
        # The laptop slept: whoever opened it is there, and the network may not be yet.
        _STATE["active"] = now
        return None
    if not enabled() or background.busy():
        return None
    what = "daily" if daily_due(now) else "prices" if prices_due(now) else None
    if what is None:
        return None
    _job, outcome = (submit or _submit)(what)
    if outcome != "created":
        return None
    _STATE["prices"] = now  # the daily update brings prices too
    return what


def _submit(what: str):
    from convexity import jobs

    # Naming My Investments' tab also stops the job when another book is shown.
    return jobs.submit(scope="all", phases=[what], days=7,
                       entries_by_view=_portfolios(), context={"background": True})  # fmt: skip


SCHEDULER = background.Scheduler("auto_refresh", lambda: tick(), first_s=FIRST_TICK_S, every_s=TICK_S,
                                 env="CONVEXITY_LONGRUN")  # fmt: skip


def on_prefs(saved: dict) -> None:
    """Switched off in Settings: what is running stops."""
    from convexity import jobs

    j = jobs.current()
    if saved.get("auto_refresh") is False and j is not None and j.phases in (("daily",), ("prices",)):  # fmt: skip
        j.request_cancel("automatic updates off")


# ----------------------------------------------------------------- the passes


def run_daily(job) -> str:
    """Everything, one part after the other. Called only from the job."""
    rec = _record(time.time())
    parts = ["book", *(f"view:{n}" for n in job.views), "news"]
    try:
        for i, part in enumerate(parts):
            if part in rec["done"]:
                continue
            _STATE["running"] = {"done": i, "total": len(parts)}
            try:
                ok = _run_part(job, part, i)
            except helpers.Cancelled:
                return "cancelled"
            except Exception as exc:  # one broken part doesn't cost the others theirs
                print(f"[auto] {part.split(':')[0]} failed: {type(exc).__name__}: {exc}")
                ok = False
            if job.cancel.is_set():
                return "cancelled"  # goes on from here once the app is left alone again
            if ok:
                rec["done"].append(part)
                _save(rec)
                _STATE["seq"] += 1
            job.cancel.wait(PAUSE_S)
    finally:
        _STATE["running"] = None
    left = [p for p in parts if p not in rec["done"]]
    rec["left"] = len(left)
    rec["tries"] += 1
    rec["next"] = time.time() + RETRY_S
    rec["over"] = not left or rec["tries"] >= MAX_TRIES
    if not left:
        rec["finished"] = datetime.now(UTC).isoformat(timespec="seconds")
    _save(rec)
    print(f"[auto] daily update: {len(parts) - len(left)} of {len(parts)} parts done")
    return "done" if not left else "partial"


def _run_part(job, part: str, index: int) -> bool:
    from convexity import investments, jobs, notify

    if part == "book":
        syms = investments.refresh_symbols()
        if not syms:
            return True
        investments.refresh_market(syms, cancel=job.cancel)
        # Computed now, so that opening the page finds it ready.
        return job.cancel.is_set() or investments._healthy(investments.page(notify._ccy(), fresh=True))  # fmt: skip
    if part == "news":
        return _run_news(job)
    return jobs._run_quotes_phase(job, part.removeprefix("view:"), index, {})


def _run_news(job) -> bool:
    """The news of every company not read since the day began (an interrupted
    update doesn't ask twice), with the market's own read."""
    from convexity import jobs, news_watch, persistence
    from convexity import news_sentiment as ns

    if not news_watch._keys_set():
        return True
    began = datetime.fromisoformat(_today(time.time())).replace(hour=DAY_STARTS).timestamp()
    rows = {r["symbol"]: r for v in job.views for r in persistence.load_view(v).get("rows") or []
            if persistence.is_whole(r) and r.get("symbol")}  # fmt: skip
    due = {s: r for s, r in rows.items() if news_watch._read_at(ns.get_cached_sentiment(s)) < began}
    if due:
        jobs._run_news_phase(job, due)
    return True


def run_prices(job) -> str:
    """Today's prices on every saved portfolio (fetcher.update_rows)."""
    from convexity import cache, fetcher, investments, persistence, price_store

    views = {n: persistence.load_view(n) for n in job.views}
    syms = sorted({r["symbol"] for v in views.values() for r in v.get("rows") or [] if r.get("symbol")})  # fmt: skip
    # The close cache lasts as long as the time between two passes: without
    # this, every other one would find the prices of the last.
    for s in syms:
        cache._BULK_CLOSE_CACHE.pop((s, "2y"), None)
    price_store.expire(syms)
    for i in range(0, len(syms), CHUNK):
        if job.cancel.is_set():
            return "cancelled"
        fetcher._closes_2y(syms[i : i + CHUNK])
    saved = 0
    for name, view in views.items():
        rows = view.get("rows") or []
        if not rows or job.cancel.is_set():
            continue
        updates = fetcher.update_rows(rows, view.get("prices_at") or view["saved_at"])
        new = {r["symbol"]: r for r in next(updates)["rows"]}
        updates.close()  # rows that need a whole fetch wait for the daily update
        if new and persistence.update_view_prices(name, view["saved_at"], [new.get(r.get("symbol"), r) for r in rows]):  # fmt: skip
            saved += 1
    investments.forget_page()
    if syms and not saved:
        return "no answer"
    _STATE["prices_at"] = datetime.now(UTC).isoformat(timespec="seconds")
    _STATE["seq"] += 1
    return "done"


def status() -> dict:
    """For the page's minute poll (is there something new to read?) and Settings."""
    rec = _record(time.time())
    return {"on": enabled(), "seq": _STATE["seq"], "running": _STATE["running"], "over": rec["over"],
            "left": rec["left"], "finished": rec["finished"], "prices_at": _STATE["prices_at"]}  # fmt: skip
