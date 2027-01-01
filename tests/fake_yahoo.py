"""A synthetic Yahoo Finance behind yfinance's real HTTP layer.

yfinance's own code runs unchanged (cookie, crumb, retries, parsing); only the
transport, curl_cffi's ``Session.request``, is replaced. So a test sees what
the app does when Yahoo is slow, throttles, or drops out, including the rule
that matters most here: quoteSummary answers 401 unless the request carries
the cookie its crumb was minted for.

Prices are a seeded random walk per ticker, the same on every run.
"""

import json
import threading
import time
import zlib
from collections import Counter
from datetime import timedelta
from http.cookiejar import Cookie
from urllib.parse import parse_qs, urlsplit

import numpy as np
import pandas as pd

SECTORS = ["Technology", "Healthcare", "Energy", "Industrials", "Utilities"]
_DAYS = {"1d": 1, "5d": 5, "1mo": 22, "3mo": 64, "6mo": 127, "1y": 253, "2y": 506, "5y": 1262,
         "10y": 2520, "max": 5000}  # fmt: skip


class Response:
    def __init__(self, status: int, body, url: str):
        self.status_code = status
        self.text = body if isinstance(body, str) else json.dumps(body)
        self.content = self.text.encode()
        self.url = url

    def json(self):
        return json.loads(self.text)

    def raise_for_status(self):
        if self.status_code >= 400:
            from curl_cffi.requests.exceptions import HTTPError

            raise HTTPError(f"HTTP Error {self.status_code}", 0, self)


class FakeYahoo:
    def __init__(self, latency: float = 0.0, end=None):
        self.latency = latency
        self.end = pd.Timestamp(end or pd.Timestamp.now()).normalize()
        self.down = False  # every request raises, as with no network
        self.fail: set[str] = set()  # tickers answering 429
        self.scale: dict[str, float] = {}  # a restated history (split, dividend)
        self.calls: Counter = Counter()
        self.ranges: list[tuple[str, str]] = []
        self.statuses: Counter = Counter()
        self._lock = threading.Lock()
        self._minted = 0
        self._bars: dict = {}

    # -- wiring -------------------------------------------------------------
    def request(self, session, method, url, params=None, **_kw):
        parts = urlsplit(str(url))
        q = {k: v[0] for k, v in parse_qs(parts.query).items()} | {
            k: str(v) for k, v in (params or {}).items()
        }
        if self.latency:
            time.sleep(self.latency)
        if self.down:
            from curl_cffi.requests.exceptions import ConnectionError

            raise ConnectionError("fake Yahoo is down")
        kind, status, body = self._route(session, parts.hostname or "", parts.path, q)
        with self._lock:
            self.calls[kind] += 1
            self.statuses[(kind, status)] += 1
        return Response(status, body, str(url))

    def _cookie(self, session):
        return next((c.value for c in session.cookies.jar if c.name == "A3"), None)

    def _route(self, session, host, path, q):
        if host == "fc.yahoo.com":
            if self._cookie(session):
                return "cookie", 404, ""  # a session that has one keeps it
            with self._lock:
                self._minted += 1
                value = f"cookie{self._minted}"
            session.cookies.jar.set_cookie(
                Cookie(
                    0,
                    "A3",
                    value,
                    None,
                    False,
                    ".yahoo.com",
                    True,
                    True,
                    "/",
                    True,
                    True,
                    int(time.time()) + 86400 * 300,
                    False,
                    None,
                    None,
                    {},
                )  # fmt: skip
            )
            return "cookie", 404, ""
        if path.endswith("/getcrumb"):
            c = self._cookie(session)
            return ("crumb", 200, f"crumb-{c}") if c else ("crumb", 401, "")
        sym = path.rsplit("/", 1)[-1]
        if "/v8/finance/chart/" in path:
            if sym in self.fail:
                return "chart", 429, "Too Many Requests"
            with self._lock:
                self.ranges.append((sym, q.get("range", "")))
            return "chart", 200, self.chart(sym, q)
        if "/quoteSummary/" in path or path.endswith("/v7/finance/quote"):
            kind = "quoteSummary" if "/quoteSummary/" in path else "quote"
            c = self._cookie(session)
            if not c or q.get("crumb") != f"crumb-{c}":
                return kind, 401, {"finance": {"error": {"code": "Unauthorized"}}}
            if sym in self.fail or q.get("symbols") in self.fail:
                return kind, 429, "Too Many Requests"
            if kind == "quote":
                s = q.get("symbols", "")
                return kind, 200, {"quoteResponse": {"result": [self.quote(s)], "error": None}}
            return kind, 200, {"quoteSummary": {"result": [self.summary(sym)], "error": None}}
        if path == "/calendar/earnings":
            return "earnings", 200, "<html></html>"
        return "other", 404, {}

    # -- data ---------------------------------------------------------------
    def bars(self, sym: str) -> pd.Series:
        key = (sym, self.end, self.scale.get(sym, 1.0))
        if key not in self._bars:
            self._bars[key] = self._walk(sym)
        return self._bars[key]

    def _walk(self, sym: str) -> pd.Series:
        days = pd.bdate_range(end=self.end, periods=5000)
        rng = np.random.default_rng(zlib.crc32(sym.encode()))
        # Walk backwards from a fixed recent price, so every ticker is sane now.
        steps = rng.normal(0.0004, 0.015, len(days))
        px = 100.0 * np.exp(np.cumsum(steps) - steps.sum()) * (1 + zlib.crc32(sym.encode()) % 7)
        return pd.Series(px * self.scale.get(sym, 1.0), index=days)

    def chart(self, sym: str, q: dict) -> dict:
        s = self.bars(sym)
        if q.get("period1"):
            s = s[s.index >= pd.Timestamp(int(q["period1"]), unit="s").normalize()]
            s = s[s.index <= pd.Timestamp(int(q["period2"]), unit="s")]
        else:
            s = s.tail(_DAYS.get(q.get("range", "1mo"), 22))
        ts = [int(t.tz_localize("America/New_York").timestamp()) + 34200 for t in s.index]
        c = [round(float(v), 6) for v in s]
        meta = {"currency": "USD", "symbol": sym, "exchangeName": "NMS", "instrumentType": "EQUITY",
                "exchangeTimezoneName": "America/New_York", "timezone": "EST", "gmtoffset": -18000,
                "regularMarketPrice": c[-1] if c else None, "priceHint": 2, "dataGranularity": "1d",
                "firstTradeDate": 345479400, "regularMarketTime": ts[-1] if ts else 0,
                "validRanges": list(_DAYS),
                "currentTradingPeriod": {k: {"timezone": "EST", "start": 0, "end": 0, "gmtoffset": -18000}
                                         for k in ("pre", "regular", "post")}}  # fmt: skip
        quote = {"open": c, "high": [v * 1.01 for v in c], "low": [v * 0.99 for v in c],
                 "close": c, "volume": [1_000_000] * len(c)}  # fmt: skip
        return {"chart": {"result": [{"meta": meta, "timestamp": ts, "indicators": {
            "quote": [quote], "adjclose": [{"adjclose": c}]}}], "error": None}}  # fmt: skip

    def quote(self, sym: str) -> dict:
        return {"symbol": sym, "quoteType": "EQUITY", "longName": f"{sym} Inc.", "currency": "USD",
                "trailingPE": 25.0, "regularMarketPrice": float(self.bars(sym).iloc[-1])}  # fmt: skip

    def summary(self, sym: str) -> dict:
        px = float(self.bars(sym).iloc[-1])
        return {
            "quoteType": {"quoteType": "EQUITY", "longName": f"{sym} Inc.", "exchange": "NMS"},
            "assetProfile": {
                "sector": SECTORS[len(sym) % 5],
                "industry": "Widgets",
                "country": "United States",
            },  # fmt: skip
            "summaryDetail": {"marketCap": px * 1e9, "trailingPE": 25.0, "currency": "USD"},
            "defaultKeyStatistics": {"sharesOutstanding": 1e9, "enterpriseToRevenue": 5.0},
            "financialData": {
                "financialCurrency": "USD",
                "totalRevenue": 1e10,
                "currentPrice": px,
                "targetMeanPrice": px * 1.1,
                "targetLowPrice": px * 0.9,
                "targetHighPrice": px * 1.3,
                "targetMedianPrice": px * 1.1,
                "numberOfAnalystOpinions": 30,
                "recommendationMean": 2.0,
                "recommendationKey": "buy",
                "grossMargins": 0.5,
            },  # fmt: skip
            "recommendationTrend": {
                "trend": [
                    {
                        "period": f"-{i}m",
                        "strongBuy": 5,
                        "buy": 10,
                        "hold": 8,
                        "sell": 1,
                        "strongSell": 0,
                    }
                    for i in range(4)
                ]
            },  # fmt: skip
            "upgradeDowngradeHistory": {
                "history": [
                    {
                        "epochGradeDate": int(time.time()) - 86400 * (10 + i),
                        "firm": f"Firm {i}",
                        "toGrade": "Buy",
                        "fromGrade": "Buy",
                        "action": "main",
                        "currentPriceTarget": px * (1.05 + i / 50),
                        "priorPriceTarget": px,
                    }
                    for i in range(8)
                ]
            },  # fmt: skip
        }


def install(fake: FakeYahoo, setattr_=setattr) -> FakeYahoo:
    """Route curl_cffi's sessions to ``fake`` (loopback stays real) and give
    yfinance a clean start. Pass ``monkeypatch.setattr`` in a test."""
    from curl_cffi import requests as curl

    real = curl.Session.request

    def request(self, method, url, *a, **kw):
        if (urlsplit(str(url)).hostname or "") in ("127.0.0.1", "localhost"):
            return real(self, method, url, *a, **kw)
        return fake.request(self, method, url, *a, **kw)

    setattr_(curl.Session, "request", request)
    reset_yfinance()
    return fake


class _CookieStore:
    """yfinance's on-disk cookie cache, in memory: with its dummy cache every
    request would mint a new cookie, which the real app never does."""

    def __init__(self):
        self.kept = None

    def store(self, _strategy, cookie):
        self.kept = cookie

    def lookup(self, _strategy):
        return {"cookie": self.kept, "age": timedelta(0)} if self.kept else None


def reset_yfinance() -> None:
    from yfinance import cache as yc
    from yfinance.data import SingletonMeta, YfData

    SingletonMeta._instances.pop(YfData, None)
    YfData.cache_get.cache_clear()
    yc._TzCacheManager._tz_cache = yc._TzCacheDummy()
    yc._CookieCacheManager._Cookie_cache = _CookieStore()
