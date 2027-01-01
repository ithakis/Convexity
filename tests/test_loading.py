"""Loading data: what a launch, a Refresh and a bad connection leave on screen
and on disk. Yahoo is fake_yahoo.py, behind yfinance's real HTTP layer."""

import sqlite3
import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from tests.fake_yahoo import FakeYahoo, install

from convexity import analytics, cache, fetcher, jobs, persistence, price_store, yahoo
from convexity import finnhub_adapter as fh

SYMS = ["AAPL", "MSFT", "NVDA", "SPY"]
_quick_prices = fetcher.quick_prices  # conftest.py switches it off


def _forget():
    """A relaunch: everything in memory is gone."""
    for c in (cache._BULK_CLOSE_CACHE, cache._BULK_BARS_CACHE, cache._DIVIDENDS_CACHE,
              cache.STALE_CLOSES, cache._CACHE, fh._FH_CACHE):  # fmt: skip
        c.clear()


@pytest.fixture
def fake(monkeypatch, tmp_path):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    monkeypatch.setattr(persistence, "_VIEWS_FILE", tmp_path / "views.json", raising=False)
    monkeypatch.setattr(fetcher, "_ordered_resolve", lambda e: [x.upper() for x in e])
    monkeypatch.setattr(fetcher, "quick_prices", _quick_prices)
    _forget()
    yield install(FakeYahoo(), monkeypatch.setattr)
    _forget()


def _age(seconds: float, *, full: float = 0.0) -> None:
    with sqlite3.connect(price_store.paths.data_dir() / "prices.sqlite") as con:
        con.execute("UPDATE series SET checked = checked - ?, full = full - ?", (seconds, full))
    con.close()


# ---------------------------------------------------------------- prices on disk


def test_a_relaunch_within_the_half_hour_asks_yahoo_nothing(fake):
    first = analytics._bulk_close(SYMS, "2y")
    _forget()
    fake.ranges.clear()
    again = analytics._bulk_close(SYMS, "2y")
    assert fake.ranges == []
    pd.testing.assert_frame_equal(first, again)
    assert cache._bulk_bars_get("AAPL", "2y") is not None


def test_a_later_launch_fetches_one_month_and_gets_the_same_history(fake):
    base = {s: fake.bars(s) for s in SYMS}
    price_store.save("2y", [(s, _bars(base[s].iloc[-510:-3]), time.time()) for s in SYMS])
    _age(3 * 86400)
    got = analytics._bulk_close(SYMS, "2y")
    assert "2y" not in {r for _, r in fake.ranges}
    for s in SYMS:
        want = base[s][base[s].index >= got.index[0]]
        np.testing.assert_allclose(got[s].to_numpy(), want.to_numpy(), rtol=1e-6)


def _bars(close: pd.Series) -> pd.DataFrame:
    return pd.DataFrame({"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close,
                         "Volume": 1e6})  # fmt: skip


def test_a_split_or_dividend_since_refetches_the_whole_history(fake):
    analytics._bulk_close(["AAPL", "MSFT"], "2y")
    _forget()
    _age(86400)
    fake.scale["AAPL"] = 0.25  # Yahoo restates every past close of a 4:1 split
    fake.ranges.clear()
    got = analytics._bulk_close(["AAPL", "MSFT"], "2y")
    assert ("AAPL", "2y") in fake.ranges and ("MSFT", "2y") not in fake.ranges
    assert got["AAPL"].iloc[0] == pytest.approx(fake.bars("AAPL").loc[got.index[0]], rel=1e-6)
    assert abs(got["AAPL"].pct_change().dropna()).max() < 0.2  # no seam


@pytest.mark.parametrize("change,ok", [(1.0, True), (1 - 5.5e-5, False)], ids=["same", "1cent"])
def test_merge_notices_a_one_cent_dividend(change, ok):
    days = pd.bdate_range(end=pd.Timestamp.now().normalize(), periods=30)
    old = _bars(pd.Series(180.0, index=days[:-2]))
    new = _bars(pd.Series(180.0 * change, index=days[-10:]))
    got = price_store.merge(old, new, "2y")
    assert (got is not None) == ok
    if ok:
        assert list(got.index) == list(days)


def test_merge_never_keeps_the_last_stored_bar(fake):
    """It may be a price from the middle of a session."""
    days = pd.bdate_range(end=pd.Timestamp.now().normalize(), periods=30)
    old = _bars(pd.Series(100.0, index=days[:-1]))
    old.iloc[-1] = 140.0
    got = price_store.merge(old, _bars(pd.Series(100.0, index=days[-10:])), "2y")
    assert (got["Close"] == 100.0).all()


def test_old_histories_are_fetched_whole_again(fake):
    analytics._bulk_close(["AAPL"], "2y")
    _forget()
    _age(86400, full=8 * 86400)
    fake.ranges.clear()
    analytics._bulk_close(["AAPL"], "2y")
    assert ("AAPL", "2y") in fake.ranges


def test_offline_shows_the_stored_closes_and_says_so(fake):
    first = analytics._bulk_close(SYMS, "2y")
    _forget()
    _age(86400)
    fake.down = True
    pd.testing.assert_frame_equal(first, analytics._bulk_close(SYMS, "2y"))
    assert set(cache.STALE_CLOSES) == {(s, "2y") for s in SYMS}
    rows = [{"symbol": s, "price": 1.0, "market_cap": 1e9, "currency": "USD"} for s in SYMS]
    out = analytics.analyze_portfolios_multi(rows, {"equal": dict.fromkeys(SYMS, 1)}, "1Y")
    assert any("Yahoo isn't answering" in w for w in out["equal"]["warnings"])
    # Asked again within a minute, and then it is over.
    fake.down = False
    cache._BULK_CLOSE_CACHE.update(
        {k: (t - 61, v) for k, (t, v) in cache._BULK_CLOSE_CACHE.items()}
    )
    assert len(analytics._bulk_close(SYMS, "2y")) and not cache.STALE_CLOSES


def test_the_book_is_never_valued_at_an_old_close(fake):
    assert not analytics._bulk_close(["AAPL"], "2y", adjusted=False).empty
    _forget()
    _age(86400)
    fake.down = True
    assert analytics._bulk_close(["AAPL"], "2y", adjusted=False).empty


def test_a_broken_store_is_only_a_miss(fake):
    path = price_store.paths.data_dir() / "prices.sqlite"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"not a database" * 100)
    assert not analytics._bulk_close(["AAPL"], "2y").empty


def test_finnhubs_monthly_figures_survive_a_relaunch(fake, monkeypatch):
    calls = []
    monkeypatch.setattr(fh, "FINNHUB_API_KEY", "test")
    monkeypatch.setattr(fh, "finnhub_symbol", lambda s: s)
    monkeypatch.setattr(fh, "_fh_call", lambda *a, **k: calls.append(a) or [{"buy": 3}])
    assert fh.get_recommendation_trend("AAPL") == [{"buy": 3}]
    _forget()
    assert fh.get_recommendation_trend("AAPL") == [{"buy": 3}] and len(calls) == 1


# ------------------------------------------------------------------- one session


def test_a_download_does_not_break_the_company_data_beside_it(fake):
    """yf.download used to swap the session under every .info call: 401s."""
    import yfinance as yf

    assert yf.Ticker("AAPL").info["symbol"] == "AAPL"
    t = threading.Thread(target=lambda: [yahoo.download(SYMS, period="5d", progress=False)
                                         for _ in range(3)])  # fmt: skip
    t.start()
    for s in ("MSFT", "NVDA", "SPY"):
        assert yf.Ticker(s).info["symbol"] == s
    t.join()
    assert not [k for k in fake.statuses if k[1] == 401]


# ------------------------------------------------------------- refusals and rows


def _stream(syms):
    return list(fetcher.stream_quotes(syms))


def _rows(msgs):
    return {m["row"]["symbol"]: m["row"] for m in msgs if m["type"] == "row"}


def test_every_price_comes_from_one_download(fake):
    msgs = _stream(SYMS)
    prices = [m for m in msgs if m["type"] == "prices"]
    assert len(prices) == 1 and {r["symbol"] for r in prices[0]["rows"]} == set(SYMS)
    rows = _rows(msgs)
    for p in prices[0]["rows"]:  # the same numbers the whole row shows
        for k in ("price", "pct_1d", "pct_1y", "w52_high", "rsi_14", "volume"):
            assert p[k] == pytest.approx(rows[p["symbol"]][k], rel=1e-6), k


def test_a_refused_row_keeps_its_last_data(fake):
    good = _rows(_stream(SYMS))
    persistence.save_view("Tech", ",".join(SYMS), list(good.values()))
    fake.fail = {"NVDA"}
    row = _rows(_stream(SYMS))["NVDA"]
    assert not row.get("error") and row["name"] == "NVDA Inc." and row["kept_from"]
    assert row["n_analysts"] == good["NVDA"]["n_analysts"]


def test_a_share_never_fetched_before_keeps_its_price(fake, monkeypatch):
    monkeypatch.setattr(fetcher, "fetch_one", lambda s: {"symbol": s, "error": "429"})
    row = _rows(_stream(["AAPL"]))["AAPL"]
    assert row["partial"] and row["price"] > 0
    fake.down = True
    _forget()
    assert _rows(_stream(["MSFT"]))["MSFT"]["error"] == "429"


def test_a_save_never_trades_a_good_row_for_a_failed_one(fake):
    persistence.save_view("Tech", "AAPL,MSFT", [{"symbol": "AAPL", "price": 1}])
    persistence.save_view(
        "Tech",
        "AAPL,MSFT",
        [{"symbol": "AAPL", "error": "429"}, {"symbol": "MSFT", "price": 2, "partial": True}],
    )
    rows = persistence.load_view("Tech")["rows"]
    assert rows[0] == {"symbol": "AAPL", "price": 1} and rows[1]["partial"]


def test_a_job_counts_a_kept_row_as_not_answered():
    assert jobs._answered({"symbol": "AAPL", "price": 1})
    for bad in ({"error": "x"}, {"partial": True}, {"kept_from": "2026-01-01"}):
        assert not jobs._answered({"symbol": "AAPL", **bad})


# -------------------------------------------------- opening a saved portfolio


def _view(fake):
    rows = list(_rows(_stream(SYMS)).values())
    for r in rows:
        r["price"] *= 0.9
        r["market_cap"] = 90.0
        r["dividend_yield"] = 0.02
    return rows


def test_opening_a_portfolio_updates_its_prices_only(fake):
    rows = _view(fake)
    since = (pd.Timestamp.now() - pd.Timedelta(days=5)).isoformat()
    fake.calls.clear()
    msgs = list(fetcher.update_rows(rows, since))
    assert [m["type"] for m in msgs] == ["prices"]
    assert not fake.calls["quoteSummary"]
    for r in msgs[0]["rows"]:
        assert r["price"] == pytest.approx(fake.bars(r["symbol"]).iloc[-1], rel=1e-6)
        assert r["market_cap"] == pytest.approx(100.0) and r["name"]
        assert r["dividend_yield"] == pytest.approx(0.018)


def test_opening_a_portfolio_mends_rows_that_failed(fake):
    rows = [r for r in _view(fake) if r["symbol"] != "NVDA"]
    rows.append({"symbol": "NVDA", "error": "Too Many Requests"})
    msgs = list(fetcher.update_rows(rows, pd.Timestamp.now().isoformat()))
    assert [m["row"]["symbol"] for m in msgs if m["type"] == "row"] == ["NVDA"]
    assert msgs[-1]["row"]["n_analysts"]


def test_a_split_since_the_save_is_fetched_whole(fake):
    row = {"symbol": "AAPL", "price": 400.0, "market_cap": 1e12}
    days = pd.bdate_range(end=pd.Timestamp.now().normalize(), periods=300)
    close = pd.Series(100.0, index=days)
    assert fetcher.reprice(row, close, days[-4].isoformat()) is None
    ok = fetcher.reprice({**row, "price": 99.0}, close, days[-4].isoformat())
    assert ok["market_cap"] == pytest.approx(1e12 / 99 * 100)


def test_offline_opening_changes_nothing(fake):
    rows = _view(fake)
    _forget()
    _age(86400)
    fake.down = True
    msgs = list(fetcher.update_rows(rows, pd.Timestamp.now().isoformat()))
    assert msgs == [{"type": "prices", "rows": []}]


def test_new_prices_never_overwrite_a_newer_save(fake):
    saved = persistence.save_view("Tech", "AAPL", [{"symbol": "AAPL", "price": 1}])["saved_at"]
    at = persistence.update_view_prices("Tech", saved, [{"symbol": "AAPL", "price": 2}])
    view = persistence.load_view("Tech")
    assert at and view["rows"][0]["price"] == 2 and view["saved_at"] == saved
    assert persistence.list_views()["views"]["Tech"]["prices_at"] == at
    assert persistence.update_view_prices("Tech", "earlier", [{"symbol": "AAPL"}]) is None
    persistence.save_view("Tech", "AAPL", [{"symbol": "AAPL", "price": 3}])
    assert "prices_at" not in persistence.load_view("Tech")


# --------------------------------------------------------------------- the page

_JS = (Path(fetcher.__file__).parent / "static" / "app.js").read_text(encoding="utf-8")


def _fn(name):
    body = _JS[_JS.index(f"async function {name}(") :]
    return body[: body.index("\n}\n")]


def test_the_page_paints_saved_rows_before_it_asks_yahoo():
    tab = _fn("activateTab")
    assert "bookLoadWeights" not in tab  # the full book page: many seconds
    assert tab.index("DATA = rows;") < tab.index("openedTab(")
    assert "if (opts.clear) { DATA = []; render(); }" in _fn("build")


def test_no_answer_from_the_book_is_not_an_empty_book():
    """Syncing before it answered emptied the book tab on its first opening."""
    for fn in ("bookSavedWeights", "bookLoadWeights"):
        assert "if (INV.book && !INV.book.error) bookTabSync(" in _fn(fn)


def test_a_price_missed_in_the_quick_download_is_asked_for_again(fake):
    fake.fail = {"NVDA"}
    assert set(fetcher.quick_prices(SYMS)) == set(SYMS) - {"NVDA"}
    fake.fail = set()
    assert "NVDA" in analytics._bulk_close(SYMS, "2y").columns


def test_a_kept_row_never_mixes_a_split_price_with_the_old_share_count():
    saved = {"symbol": "AAPL", "price": 400.0, "market_cap": 1e12}
    persistence.save_view("Tech", "AAPL", [saved])
    refused = {"symbol": "AAPL", "error": "429"}
    split = fetcher._keep_last_good(refused, {"AAPL": {"price": 100.0}})
    assert (split["price"], split["market_cap"]) == (400.0, 1e12) and split["kept_from"]
    moved = fetcher._keep_last_good(refused, {"AAPL": {"price": 440.0}})
    assert moved["market_cap"] == pytest.approx(1.1e12)
