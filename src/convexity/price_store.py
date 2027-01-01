"""Daily prices on disk, so a launch doesn't start from zero.

The close caches (cache.py) live in memory: every launch, and every half hour,
downloaded years of history again for every holding, benchmark and sector ETF
to learn one new bar. This keeps what ``analytics._bulk_close`` downloaded in
``prices.sqlite`` (data folder; a cache, market data only, safe to delete) and
lets it ask Yahoo for the last month only.

What keeps a topped-up history honest: Yahoo restates past closes after a
split, and after a dividend in the adjusted series. So the month just fetched
must agree with the stored bars it overlaps (``merge``); when it doesn't, the
whole history is fetched again, and it is anyway once a week.

Numbers are stored as raw numpy bytes, never pickled. Any failure here is a
cache miss, never an error.
"""

import json
import sqlite3
import threading
import time
from contextlib import closing

import numpy as np
import pandas as pd

from convexity import paths

# The windows worth keeping, in years (None: all of it). Shorter periods are
# one small request anyway.
WINDOWS = {"1y": 1, "2y": 2, "5y": 5, "10y": 10, "max": None}
TOP_UP = "1mo"
_TOP_UP_MAX_GAP = 25 * 86400.0  # a longer absence than the month fetched leaves a hole
_FULL_EVERY = 7 * 86400.0
_AGREE = 2e-5  # relative; a one-cent dividend on a $180 share restates by 5.5e-5
_KEEP_UNUSED = 60 * 86400.0

_LOCK = threading.Lock()


def _open() -> sqlite3.Connection:
    path = paths.data_dir() / "prices.sqlite"
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=10)
    con.execute(
        "CREATE TABLE IF NOT EXISTS series (symbol TEXT, key TEXT, checked REAL, full REAL,"
        " meta TEXT, days BLOB, vals BLOB, PRIMARY KEY (symbol, key))"
    )
    con.execute("CREATE TABLE IF NOT EXISTS facts (key TEXT PRIMARY KEY, at REAL, value TEXT)")
    return con


def storable(key: str) -> bool:
    return key.split("|")[0] in WINDOWS


def load(symbols, key: str) -> dict[str, tuple[pd.DataFrame, float, float]]:
    """{symbol: (bars, when last checked against Yahoo, when last fetched whole)}."""
    out: dict = {}
    if not storable(key):
        return out
    try:
        with _LOCK, closing(_open()) as con:
            for s in symbols:
                row = con.execute(
                    "SELECT checked, full, meta, days, vals FROM series WHERE symbol=? AND key=?",
                    (s, key),
                ).fetchone()
                if row:
                    checked, full, meta, days, vals = row
                    m = json.loads(meta)
                    idx = pd.DatetimeIndex(
                        np.frombuffer(days, "<i4").astype("datetime64[D]").astype("datetime64[ns]"),
                        name="Date",
                    ).as_unit(m["unit"])
                    arr = np.frombuffer(vals, "<f8").reshape(len(idx), len(m["cols"])).copy()
                    out[s] = (pd.DataFrame(arr, index=idx, columns=m["cols"]), checked, full)
    except Exception as exc:
        print(f"[prices] store not read: {type(exc).__name__}")
    return out


def save(key: str, items: list[tuple[str, pd.DataFrame, float]]) -> None:
    """Keep ``[(symbol, bars, fetched whole at)]``, checked now."""
    if not items or not storable(key):
        return
    now = time.time()
    try:
        rows = []
        for sym, df, full in items:
            df = df.select_dtypes("number")
            meta = json.dumps({"cols": [str(c) for c in df.columns], "unit": df.index.unit})
            days = df.index.values.astype("datetime64[D]").astype("<i4").tobytes()
            rows.append((sym, key, now, full, meta, days, df.to_numpy("<f8").tobytes()))
        with _LOCK, closing(_open()) as con, con:
            con.executemany("INSERT OR REPLACE INTO series VALUES (?,?,?,?,?,?,?)", rows)
            con.execute("DELETE FROM series WHERE checked < ?", (now - _KEEP_UNUSED,))
    except Exception as exc:
        print(f"[prices] store not written: {type(exc).__name__}")


def expire(symbols) -> None:
    """The next read of these asks Yahoo (a Refresh), whatever their age."""
    try:
        with _LOCK, closing(_open()) as con, con:
            con.executemany("UPDATE series SET checked=1 WHERE symbol=? AND checked>1",
                            [(s,) for s in symbols])  # fmt: skip
    except Exception as exc:
        print(f"[prices] store not updated: {type(exc).__name__}")


def can_top_up(bars: pd.DataFrame, full: float) -> bool:
    now = time.time()
    return (
        len(bars) > 5
        and now - full < _FULL_EVERY
        and now - bars.index[-1].timestamp() < _TOP_UP_MAX_GAP
    )


def merge(old: pd.DataFrame, new: pd.DataFrame, key: str) -> pd.DataFrame | None:
    """``old`` with the month ``new`` on its end, or None when the two disagree
    on a day both have (Yahoo restated the past) or can't be compared. The last
    stored bar is not compared and never kept: it may be from mid-session."""
    if set(old.columns) != set(new.columns):
        return None
    settled = old.iloc[:-1]
    both = settled.index.intersection(new.index)
    if len(both) < 3:
        return None
    a, b = settled.loc[both, "Close"].to_numpy(float), new.loc[both, "Close"].to_numpy(float)
    if not np.all(np.abs(a / b - 1.0) < _AGREE):
        return None
    out = pd.concat([settled.loc[~settled.index.isin(new.index)], new[old.columns]]).sort_index()
    years = WINDOWS[key.split("|")[0]]
    if years:  # the window moves on; a few days' slack, as Yahoo's own start has
        start = pd.Timestamp.now().normalize() - pd.DateOffset(years=years, days=4)
        out = out[out.index >= start]
    return out


# -- small facts that change monthly (Finnhub's ratings and insider figures) --


def fact(key: str, max_age: float):
    try:
        with _LOCK, closing(_open()) as con:
            row = con.execute("SELECT at, value FROM facts WHERE key=?", (key,)).fetchone()
        return json.loads(row[1]) if row and time.time() - row[0] < max_age else None
    except Exception:
        return None


def put_fact(key: str, value) -> None:
    try:
        with _LOCK, closing(_open()) as con, con:
            con.execute("INSERT OR REPLACE INTO facts VALUES (?,?,?)",
                        (key, time.time(), json.dumps(value)))  # fmt: skip
    except Exception as exc:
        print(f"[prices] fact not kept: {type(exc).__name__}")
