"""The real server on made-up market data, for tests/test_browser.py.

Run as a script in its own process: Yahoo is replaced before ``convexity`` is
imported, so every module sees the stand-in and nothing leaves the machine.
Prices are a seeded random walk per ticker that ends on a fixed level, so a
page looks the same on every run. Prints its URL, then serves until killed.
"""

import json
import os
import sys
import threading
import zlib
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import yfinance as yf

ROOT = Path(__file__).resolve().parent.parent
LEVEL = {"AAPL": 210.0, "MSFT": 430.0, "NVDA": 130.0, "GOOGL": 170.0, "JPM": 220.0, "PFE": 28.0,
         "REL.L": 3600.0, "VWCE.DE": 125.0, "SPY": 560.0, "^IRX": 4.3}  # fmt: skip
CCY = {"REL.L": "GBp", "VWCE.DE": "EUR"}
FUNDS = {"SPY", "QQQ", "VWCE.DE"}
NAME = {"AAPL": "Apple Inc.", "MSFT": "Microsoft Corporation", "NVDA": "NVIDIA Corporation",
        "GOOGL": "Alphabet Inc.", "JPM": "JPMorgan Chase & Co.", "PFE": "Pfizer Inc."}  # fmt: skip
SPLITS = {"NVDA": ("2024-06-10", 10.0)}
YEARS = {"1mo": 0.09, "3mo": 0.25, "6mo": 0.5, "ytd": 1, "1y": 1, "2y": 2, "5y": 5, "10y": 10}


def _bars(symbol: str, period=None, start=None, end=None, **_) -> pd.DataFrame:
    days = pd.bdate_range(end=pd.Timestamp.today().normalize(), periods=2700)
    rng = np.random.default_rng(zlib.crc32(symbol.encode()))
    fx = symbol.endswith("=X")
    steps = rng.normal(0.0 if fx else 0.0004, 0.004 if fx else 0.014, len(days))
    path = np.exp(np.cumsum(steps))
    close = path / path[-1] * LEVEL.get(symbol, 1.1 if fx else 100.0)
    df = pd.DataFrame({"Open": close * 0.998, "High": close * 1.01, "Low": close * 0.99, "Close": close,
                       "Volume": 1e6, "Dividends": 0.0, "Stock Splits": 0.0}, index=days)  # fmt: skip
    if symbol in SPLITS:
        day, ratio = SPLITS[symbol]
        df.loc[df.index == day, "Stock Splits"] = ratio
    if start is not None:
        df = df[df.index >= pd.Timestamp(start)]
    elif period in YEARS:
        df = df[df.index >= days[-1] - pd.Timedelta(days=365 * YEARS[period])]
    elif period and period.endswith("d"):
        df = df.tail(int(period[:-1]))
    return df[df.index < pd.Timestamp(end)] if end is not None else df


def _download(tickers, group_by="column", **kw) -> pd.DataFrame:
    if isinstance(tickers, str):
        tickers = tickers.split()
    df = pd.concat({t: _bars(t, **kw) for t in tickers}, axis=1)
    return df if group_by == "ticker" else df.swaplevel(axis=1).sort_index(axis=1)


class _Ticker:
    news: tuple = ()
    options: tuple = ()

    def __init__(self, symbol, *_, **__):
        self.ticker = symbol.upper()

    def history(self, **kw):
        return _bars(self.ticker, **kw).tz_localize("America/New_York")

    @property
    def splits(self):
        s = self.history()["Stock Splits"]
        return s[s > 0]

    @property
    def dividends(self):
        return self.history()["Dividends"].iloc[:0]

    @property
    def fast_info(self):
        return SimpleNamespace(currency=CCY.get(self.ticker, "USD"), exchange="NMS", shares=1e9,
                               last_price=LEVEL.get(self.ticker, 100.0), market_cap=1e11)  # fmt: skip

    @property
    def info(self):
        s, px = self.ticker, LEVEL.get(self.ticker, 100.0)
        base = {"symbol": s, "longName": NAME.get(s, s), "shortName": NAME.get(s, s), "currency": CCY.get(s, "USD"),
                "quoteType": "ETF" if s in FUNDS else "EQUITY", "regularMarketPrice": px, "marketCap": 1e11,
                "exchange": "NMS"}  # fmt: skip
        if s in FUNDS:
            return base
        return base | {
            "currentPrice": px, "sector": "Technology", "industry": "Software", "country": "United States",
            "financialCurrency": "USD", "trailingPE": 28.0, "forwardPE": 24.0, "priceToBook": 9.0,
            "revenueGrowth": 0.12, "earningsGrowth": 0.15, "profitMargins": 0.24, "returnOnEquity": 0.4,
            "debtToEquity": 45.0, "totalRevenue": 9e10, "targetMeanPrice": px * 1.1, "targetMedianPrice": px * 1.1,
            "targetHighPrice": px * 1.4, "targetLowPrice": px * 0.8, "numberOfAnalystOpinions": 30,
            "recommendationMean": 2.0, "recommendationKey": "buy", "longBusinessSummary": "A made-up summary.",
        }  # fmt: skip

    @property
    def analyst_price_targets(self):
        return {}

    @property
    def upgrades_downgrades(self):
        return pd.DataFrame()

    @property
    def recommendations(self):
        return pd.DataFrame(
            [{"period": "0m", "strongBuy": 8, "buy": 15, "hold": 6, "sell": 1, "strongSell": 0}]
        )

    @property
    def calendar(self):
        return {"Earnings Date": [(pd.Timestamp.today() + pd.Timedelta(days=9)).date()]}

    def get_earnings_dates(self, **_):
        return pd.DataFrame()


class _Nothing:
    quotes: tuple = ()

    def __init__(self, *_, **__):
        pass

    def get_all(self, **_):
        return pd.DataFrame()


def _scripted_agent() -> None:
    """The company search agent with its model replaced by two fixed turns."""
    from convexity import agent, company_text, search

    company_text.build([{"symbol": "NVDA", "name": "NVIDIA", "summary": "Makes graphics chips."}])
    turns = [("search_descriptions", {"phrases": ["graphics chips"]}),
             ("submit_answer", {"companies": [{"ticker": "NVDA", "name": "NVIDIA", "why": "Makes the chips"}],
                                "must_have": []})]  # fmt: skip

    def ask(messages, *_):
        name, args = turns[sum(m["role"] == "assistant" for m in messages)]
        call = SimpleNamespace(name=name, arguments=json.dumps(args))
        msg = SimpleNamespace(content="", tool_calls=[SimpleNamespace(id="1", function=call)])
        return msg, agent.MODEL

    search.ai_available = lambda: True
    agent._ask = ask


def main() -> None:
    if not os.environ.get("CONVEXITY_HOME"):
        sys.exit("Refusing to run: set CONVEXITY_HOME to a temp folder (never the real data).")
    yf.download, yf.Ticker, yf.Search, yf.Lookup = _download, _Ticker, _Nothing, _Nothing
    sys.path[:0] = [str(ROOT / "src"), str(ROOT)]
    from convexity import server
    from tests.test_symbol_db import install

    install([[s, n, "stock", "NMS", "us", "Technology", "Software", 1e11, None, i, 1]
             for i, (s, n) in enumerate(NAME.items(), 1)])  # fmt: skip

    _scripted_agent()

    httpd, port = server.start_server()
    print(f"READY http://127.0.0.1:{port}", flush=True)
    threading.Event().wait()


if __name__ == "__main__":
    main()
