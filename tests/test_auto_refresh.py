"""The automatic updates: when they start, and what they may and may not touch."""

from datetime import datetime

import pytest

from convexity import auto_refresh as ar
from convexity import background, fetcher, investments, jobs, news_watch, persistence


def at(day: int, hour: int, minute: int = 0) -> float:
    return datetime(2027, 3, day, hour, minute).timestamp()  # the 2nd is a Tuesday


@pytest.fixture(autouse=True)
def quiet(monkeypatch, tmp_path):
    monkeypatch.setattr(persistence, "_VIEWS_FILE", tmp_path / "views.json")
    monkeypatch.setattr(persistence, "_WATCHLISTS_FILE", tmp_path / "watch.json")
    monkeypatch.setattr(ar, "PAUSE_S", 0)
    monkeypatch.setattr(background, "busy", lambda: False)
    monkeypatch.setattr(ar, "prices_due", lambda now: None)
    monkeypatch.setattr(news_watch, "_keys_set", lambda: False)
    monkeypatch.setattr(ar, "_STATE", {**ar._STATE, "active": 0.0, "ticked": None, "prices": None,
                                       "prices_at": None, "seq": 0, "running": None})  # fmt: skip


def started(now: float) -> str | None:
    ar._STATE["ticked"] = now - 60
    return ar.tick(now, submit=lambda what: (None, "created"))


def finished(now: float) -> None:
    ar._save({**ar._record(now), "over": True})


def test_it_runs_at_six_when_the_app_was_left_open_and_once_a_day():
    finished(at(1, 20))
    assert started(at(2, 5, 59)) is None  # still yesterday's, which is done
    assert started(at(2, 6, 0)) == "daily"
    finished(at(2, 6, 30))
    assert started(at(2, 23)) is None
    assert started(at(3, 5, 59)) is None
    assert started(at(3, 6)) == "daily"


def test_it_waits_until_nobody_has_touched_the_app_for_five_minutes():
    ar._STATE["active"] = at(2, 10)
    assert started(at(2, 10, 4)) is None
    assert started(at(2, 10, 5)) == "daily"


def test_opening_the_laptop_counts_as_being_there():
    ar._STATE["ticked"] = at(1, 23)
    go = lambda now: ar.tick(now, submit=lambda what: (None, "created"))  # noqa: E731
    assert go(at(2, 9)) is None
    assert go(at(2, 9, 1)) is None
    ar._STATE["ticked"] = at(2, 9, 4)
    assert go(at(2, 9, 5)) == "daily"


def test_switched_off_nothing_starts(monkeypatch):
    persistence.save_prefs({"auto_refresh": False})
    monkeypatch.setattr(ar, "prices_due", lambda now: "session")
    assert started(at(2, 12)) is None


def _job(stream, monkeypatch, entries):
    persistence.save_watchlists(entries)
    monkeypatch.setattr(jobs, "stream_quotes", stream)
    monkeypatch.setattr(investments, "book_symbols", list)
    monkeypatch.setattr(investments, "refresh_symbols", list)
    return jobs.Job(scope="all", phases=["daily"], views=list(entries), entries=entries, days=7,
                    context={"background": True})  # fmt: skip


def _rows(parts, bad=()):
    yield {"type": "start", "total": len(parts), "symbols": parts}
    for i, s in enumerate(parts, 1):
        row = {"symbol": s, "error": "no"} if s in bad else {"symbol": s, "price": 1.0}
        yield {"type": "row", "row": row, "done": i, "total": len(parts)}


def test_an_interrupted_update_goes_on_where_it_stopped(monkeypatch):
    asked = []

    def stream(parts, cancel=None, workers=5):
        assert workers == 1
        asked.append(parts)
        if parts == ["MSFT"] and len(asked) == 2:
            cancel.set()  # the owner pressed Refresh
        yield from _rows(parts)

    both = {"A": "AAPL", "B": "MSFT"}
    assert ar.run_daily(_job(stream, monkeypatch, both)) == "cancelled"
    assert ar._record(ar.time.time())["tries"] == 0 and ar.daily_due(ar.time.time())
    assert ar.run_daily(_job(stream, monkeypatch, both)) == "done"
    assert asked == [["AAPL"], ["MSFT"], ["MSFT"]]
    assert not ar.daily_due(ar.time.time()) and ar.status()["finished"]


def test_what_yahoo_refused_is_tried_again_an_hour_later_three_times(monkeypatch):
    def stream(parts, cancel=None, workers=5):
        yield from _rows(parts, bad=("MSFT",))

    both = {"A": "AAPL", "B": "MSFT"}
    for _ in range(ar.MAX_TRIES):
        now = ar.time.time()
        rec = ar._record(now)
        ar._save({**rec, "next": 0})
        assert ar.daily_due(now)
        assert ar.run_daily(_job(stream, monkeypatch, both)) == "partial"
        assert not ar.daily_due(ar.time.time())
    assert ar.status()["over"] and ar.status()["left"] == 1 and not ar.status()["finished"]


def test_a_portfolio_deleted_or_edited_meanwhile_is_left_alone(monkeypatch):
    def stream(parts, cancel=None, workers=5):
        persistence.save_watchlists({"B": "MSFT, NVDA"})
        yield from _rows(parts)

    job = _job(stream, monkeypatch, {"A": "AAPL", "B": "MSFT"})
    ar.run_daily(job)
    assert persistence.list_views()["views"] == {}


def test_the_price_pass_updates_every_portfolio_and_keeps_its_company_data(monkeypatch):
    import pandas as pd

    persistence.save_view("A", "AAPL, GONE", [{"symbol": "AAPL", "price": 100.0, "market_cap": 1e9, "sector": "Tech"},
                                              {"symbol": "GONE", "price": 5.0}])  # fmt: skip
    days = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=300)
    monkeypatch.setattr(
        fetcher, "_closes_2y",
        lambda syms: {"AAPL": pd.Series([100.0] * 299 + [110.0], index=days)} if "AAPL" in syms else {},
    )  # fmt: skip
    monkeypatch.setattr(fetcher, "stream_quotes", lambda *a, **k: pytest.fail("a whole fetch"))
    saved_at = persistence.load_view("A")["saved_at"]
    job = jobs.Job(scope="all", phases=["prices"], views=["A"], entries={"A": "AAPL, GONE"}, days=7,
                   context={"background": True})  # fmt: skip
    assert ar.run_prices(job) == "done"
    view = persistence.load_view("A")
    rows = {r["symbol"]: r for r in view["rows"]}
    assert rows["AAPL"]["price"] == 110.0 and rows["AAPL"]["sector"] == "Tech"
    assert rows["AAPL"]["market_cap"] == pytest.approx(1.1e9)
    assert rows["GONE"]["price"] == 5.0
    assert view["saved_at"] == saved_at and view["prices_at"] and ar.status()["seq"] == 1


def test_only_news_not_read_today_is_read(monkeypatch):
    from convexity import news_sentiment as ns

    asked = []

    def refresh(symbols, *, context, progress_cb, cancel, workers):
        asked.append((symbols, workers, context["lookback_days"]))
        return {"status": {}}

    now = datetime.now().astimezone().isoformat()
    monkeypatch.setattr(news_watch, "_keys_set", lambda: True)
    monkeypatch.setattr(ns, "refresh_sentiment", refresh)
    monkeypatch.setattr(ns, "get_cached_sentiment", lambda s: {"assessed_at": now} if s == "AAPL" else None)  # fmt: skip
    monkeypatch.setattr("convexity.capm.ensure", lambda *a, **k: {})
    job = _job(lambda parts, cancel=None, workers=5: _rows(parts), monkeypatch, {"A": "AAPL, MSFT"})
    assert ar.run_daily(job) == "done"
    assert asked == [(["MSFT"], 1, 7)]
