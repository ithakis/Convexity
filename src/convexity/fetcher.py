"""Data fetching — per-symbol rows, portfolio batches, and detail modal payloads."""

import contextlib
import json
import math
import random
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime

import pandas as pd
import yfinance as yf

from convexity.cache import (
    _BENCH_CACHE,
    _BENCH_TTL,
    _CACHE_TTL_ANALYTICS,
    _cache_get,
    _cache_put,
)
from convexity.helpers import (
    _bollinger_pct_b,
    _is_rate_limited_error,
    _macd_hist_pct,
    _normalize_dividend_yield,
    _ohlc_to_points,
    _pct_change,
    _rsi,
    _safe_num,
    _series_to_points,
    _ytd_change,
    by_trading_date,
    fundamentals_missing,
    fundamentals_retry_due,
    major_ccy,
    note_fundamentals,
    price_in_major,
    thin_line,
)
from convexity.fx import convert_amount, usd_per_unit
from convexity.resolver import _ordered_resolve

from convexity import analyst_targets as _targets
from convexity import finnhub_adapter as _fh
from convexity import news_sentiment as _ns


_SECTOR_ETF = {
    "Technology": "XLK",
    "Healthcare": "XLV",
    "Financial Services": "XLF",
    "Financial": "XLF",
    "Consumer Cyclical": "XLY",
    "Consumer Defensive": "XLP",
    "Communication Services": "XLC",
    "Energy": "XLE",
    "Industrials": "XLI",
    "Basic Materials": "XLB",
    "Real Estate": "XLRE",
    "Utilities": "XLU",
}


# A detail or research answer Yahoo sent without its fundamentals is kept
# this long only (helpers.fundamentals_missing): the next open asks again.
_DEGRADED_TTL = 60.0


def _raw_info(tk: yf.Ticker) -> dict:
    try:
        raw = tk.info
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def _safe_info(tk: yf.Ticker) -> dict:
    """``.info`` plus fast_info's gaps. A share's answer without its
    fundamentals (helpers.fundamentals_missing: Yahoo dropped a US large cap's for a
    few minutes on 2026-10-30) is asked once more on a fresh Ticker (yfinance
    keeps the first answer on the object); one that stays degraded carries
    ``_fundamentals_missing`` so no cache keeps it as the truth. The retry
    costs the hot path a request only at the start of a lapse, and a line that
    never carries the module stops being flagged (helpers.thin_line).

    An ``.info`` that raised (yfinance turns Yahoo's 429 into an exception) or
    came back with no identity said nothing at all, so it is flagged the same
    way, or the row is saved with no analysts over a good one. It isn't asked
    again (a throttled ask fails again) and never counts towards a thin line:
    that takes a real answer, from Yahoo, without the module."""
    info = _raw_info(tk)
    if not (info.get("quoteType") or info.get("longName") or info.get("shortName")):
        info = {**info, "_fundamentals_missing": True}
    elif not fundamentals_missing(info):
        note_fundamentals(tk.ticker, False)
    else:
        again = {}
        if fundamentals_retry_due(tk.ticker):
            time.sleep(0.4)
            again = _raw_info(yf.Ticker(tk.ticker))
        if again and not fundamentals_missing(again):
            print(f"[info] {tk.ticker}: fundamentals missing, recovered on retry")
            info = again
            note_fundamentals(tk.ticker, False)
        else:
            note_fundamentals(tk.ticker, True)
            if not thin_line(tk.ticker):
                print(f"[info] {tk.ticker}: Yahoo sent no fundamentals (financialData)")
                info = dict(info)
                info["_fundamentals_missing"] = True
    try:
        fi = tk.fast_info
        if fi is not None:
            for k in ("market_cap", "currency", "exchange", "shares", "last_price"):
                try:
                    v = getattr(fi, k, None)
                except Exception:
                    v = None
                if v is not None and info.get(k) in (None, ""):
                    info[k] = v
    except Exception:
        pass
    return info


def _market_cap(info: dict, currency: str) -> float | None:
    """Market cap in the MAJOR unit of the listing currency.

    Yahoo's ``marketCap`` is already in the major unit (BP.L: GBP, not GBp).
    The ``fast_info`` fallback ``_safe_info`` copies in when it is missing is
    shares x last price, i.e. in the QUOTE unit — pence for an LSE name — so it
    is scaled like a price."""
    mc = _safe_num(info.get("marketCap"))
    if mc is not None:
        return mc
    return price_in_major(info.get("market_cap"), currency)


def _positive(v) -> float | None:
    """A valuation multiple, or None when it is not meaningful.

    A negative P/E, EV/EBITDA or PEG (losses, negative EBITDA, shrinking
    earnings) is reported as "NM" by convention: it is not cheap, and a heat
    ramp that favours low values would otherwise colour it as the best on
    screen."""
    x = _safe_num(v)
    return x if (x is not None and x > 0) else None


def _currency_consistent(info: dict, out: dict, currency: str) -> None:
    """Fill the fields that combine a market price with the financial statements.

    Most listings report in their trading currency. Those that do not — ADRs
    (TSM reports in TWD, TM in JPY, BABA in CNY, SNY in EUR) and London names
    reporting in USD (BP.L) — get multiples from Yahoo that divide a
    trading-currency market cap by home-currency statements. Verified on
    2026-09-29: TM's EV/EBITDA 6.3 and P/B 15.3 against 11.9 and 0.91 for the
    same company's Tokyo line (7203.T); TSM's EV/EBITDA 5.2 against ~23.

    For those listings the multiples are rebuilt from their components with
    the market cap converted into the statement currency (fx.usd_per_unit —
    cache first, one FX download at most per currency per few hours):

        EV = MC + Total Debt - Total Cash            (statement currency)
        EV/EBITDA = EV / EBITDA,  EV/Revenue = EV / Revenue,  P/S = MC / Revenue
        P/B = MC / Equity,  Equity = Total Debt / (D/E / 100)

    and set to None when no rate is available rather than shown wrong. The
    trailing P/E, forward P/E and PEG are per-share ratios Yahoo computes in
    one currency and are kept. FCF yield and the USD market cap (the common
    unit for cap-weighting and size buckets across currencies) are computed
    here for every row.
    """
    trade = major_ccy(currency)
    fin = major_ccy(info.get("financialCurrency") or currency)
    out["financial_currency"] = fin
    mcap = _market_cap(info, currency)
    usd = usd_per_unit(trade) if mcap else None
    out["market_cap_usd"] = mcap * usd if (mcap and usd) else None
    if fin == trade:
        mcap_fin = mcap
    else:
        mcap_fin = convert_amount(mcap, trade, fin) if mcap else None
        rev = _safe_num(info.get("totalRevenue"))
        ebitda = _safe_num(info.get("ebitda"))
        debt = _safe_num(info.get("totalDebt"))
        cash = _safe_num(info.get("totalCash"))
        ev = None
        if mcap_fin is not None and debt is not None and cash is not None:
            ev = mcap_fin + debt - cash
        out["ev_ebitda"] = _positive(ev / ebitda) if (ev is not None and ebitda) else None
        out["ev_revenue"] = _positive(ev / rev) if (ev is not None and rev) else None
        out["ps_ratio"] = _positive(mcap_fin / rev) if (mcap_fin and rev) else None
        de = _safe_num(info.get("debtToEquity"))
        equity = debt / (de / 100.0) if (debt and de and de > 0) else None
        out["price_book"] = _positive(mcap_fin / equity) if (mcap_fin and equity) else None
    fcf = _safe_num(info.get("freeCashflow"))
    out["fcf_yield"] = (fcf / mcap_fin) if (fcf is not None and mcap_fin) else None


def _earnings_surprise_yf(tk: yf.Ticker, symbol: str) -> list[dict] | None:
    """Up to 8 quarters of EPS surprise from yfinance, most-recent first."""
    cache_key = f"eps_surprise|{symbol}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached.get("v")
    try:
        df = tk.get_earnings_dates(limit=24)
    except Exception:
        return None
    if df is None or getattr(df, "empty", True):
        return None
    out: list[dict] = []
    try:
        for ts, row in df.iterrows():
            actual = _safe_num(row.get("Reported EPS"))
            if actual is None:
                continue
            estimate = _safe_num(row.get("EPS Estimate"))
            if estimate in (None, 0):
                surprise_pct = None
            else:
                surprise_pct = (actual - estimate) / abs(estimate) * 100.0
            period = ts.strftime("%Y-%m-%d") if hasattr(ts, "strftime") else str(ts)[:10]
            out.append(
                {
                    "period": period,
                    "actual": actual,
                    "estimate": estimate,
                    "surprise_pct": surprise_pct,
                }
            )
            if len(out) >= 8:
                break
    except Exception:
        return None
    if not out:
        return None
    _cache_put(cache_key, {"v": out}, _CACHE_TTL_ANALYTICS)
    return out


def _row_fields(info: dict, last: float, out: dict) -> None:
    """The row's .info fields: identity, valuation, fundamentals, analysts.
    Shared by `fetch_one` and the research overlay, so a field read off the
    research line is computed exactly as the listing's own would be."""
    out["name"] = info.get("longName") or info.get("shortName") or out.get("symbol", "")
    out["currency"] = info.get("currency") or "USD"
    out["market_cap"] = _market_cap(info, out["currency"])
    out["exchange"] = info.get("exchange") or info.get("fullExchangeName") or ""
    out["sector"] = info.get("sector") or ""
    out["industry"] = info.get("industry") or ""
    out["quote_type"] = (info.get("quoteType") or "").upper()
    out["website"] = info.get("website") or ""

    out["ps_ratio"] = _positive(info.get("priceToSalesTrailing12Months"))
    # Trailing only. The old `trailingPE or forwardPE` put a FORWARD
    # multiple in the trailing column whenever trailing EPS was
    # negative (Yahoo then omits trailingPE) — exactly the loss-makers
    # where the two differ most. Loss-makers are n/a here, as P/E is
    # not meaningful for them; the Fwd P/E column still has theirs.
    out["pe_ratio"] = _positive(info.get("trailingPE"))

    out["forward_pe"] = _positive(info.get("forwardPE"))
    out["peg"] = _positive(info.get("pegRatio") or info.get("trailingPegRatio"))
    out["ev_ebitda"] = _positive(info.get("enterpriseToEbitda"))
    out["ev_revenue"] = _positive(info.get("enterpriseToRevenue"))
    # The app's beta (capm.py: home index, 3Y daily BSWA, shrunk), from its
    # day cache only: never computed on this streaming path. A miss is None
    # until the page's /api/model-prices batch (or the refresh job) fills it.
    _set_beta(out, out.get("symbol") or "")
    out["dividend_yield"] = _normalize_dividend_yield(
        info.get("dividendYield"),
        price=last,
        dividend_rate=info.get("dividendRate"),
        trailing_yield=info.get("trailingAnnualDividendYield"),
        trailing_rate=info.get("trailingAnnualDividendRate"),
        currency=out["currency"],
        financial_currency=info.get("financialCurrency"),
    )
    out["operating_margin"] = _safe_num(info.get("operatingMargins"))
    # Yahoo reports debtToEquity in PERCENT (AAPL 78.4 = total debt is
    # 0.78x equity); kept in that unit and shown with a % sign.
    out["debt_equity"] = _safe_num(info.get("debtToEquity"))
    out["current_ratio"] = _safe_num(info.get("currentRatio"))
    # Extended fundamentals (all straight from the same info dict —
    # zero extra network cost on the streaming path). Margins/growth/
    # returns come back as fractions (0.42 = 42%); the frontend
    # formats them, never re-detects units.
    out["price_book"] = _positive(info.get("priceToBook"))
    out["roe"] = _safe_num(info.get("returnOnEquity"))
    out["roa"] = _safe_num(info.get("returnOnAssets"))
    out["gross_margin"] = _safe_num(info.get("grossMargins"))
    out["profit_margin"] = _safe_num(info.get("profitMargins"))
    out["revenue_growth"] = _safe_num(info.get("revenueGrowth"))
    # Both Yahoo fields are year-over-year growth of the most recent
    # quarter (earningsGrowth: EPS, earningsQuarterlyGrowth: net
    # income). The first is preferred; the second only when it is
    # truly absent — `or` would discard a legitimate 0.0.
    _eg = info.get("earningsGrowth")
    if _eg is None:
        _eg = info.get("earningsQuarterlyGrowth")
    out["earnings_growth"] = _safe_num(_eg)
    out["quick_ratio"] = _safe_num(info.get("quickRatio"))
    out["payout_ratio"] = _safe_num(info.get("payoutRatio"))
    # FCF yield, USD market cap, and the multiples Yahoo gets wrong
    # for listings whose statements are in another currency.
    _currency_consistent(info, out, out["currency"])
    out["recommendation_mean"] = _safe_num(info.get("recommendationMean"))
    out["target_mean_price"] = _safe_num(info.get("targetMeanPrice"))
    # The range too, from the same .info: analytics._analyst_for
    # otherwise fetches it again per holding (an export's slow part).
    for k in ("Low", "High", "Median"):
        out[f"target_{k.lower()}"] = _safe_num(info.get(f"target{k}Price"))
    out["rec_key"] = (info.get("recommendationKey") or "").strip().lower() or None
    out["n_analysts"] = _safe_num(info.get("numberOfAnalystOpinions"))


def _apply_targets(out: dict, symbol: str, tk, info: dict, splits) -> None:
    """Replace the row's target fields (Yahoo's summary, set by `_row_fields`)
    with the app's one analyst number (analyst_targets.consensus): the same
    block the stock window, σ/μ and the analytics read. A fund (no target at
    all) is not asked: its summary is already empty."""
    if (
        _safe_num(info.get("targetMeanPrice")) is None
        and not _safe_num(info.get("numberOfAnalystOpinions"))
        and not info.get("_fundamentals_missing")
    ):
        return
    try:
        block = _targets.consensus(symbol, tk=tk, info=info, splits=splits, price=out.get("price"))
    except Exception as e:
        print(f"[targets] {symbol}: {type(e).__name__}")
        return
    _targets.apply_to_row(out, block)


# The row fields that come from Yahoo's financialData module, which it
# sometimes withholds (helpers.fundamentals_missing): fundamentals, analysts.
_FUNDAMENTAL_FIELDS = (
    "operating_margin", "debt_equity", "current_ratio", "quick_ratio", "roe", "roa",
    "gross_margin", "profit_margin", "revenue_growth", "earnings_growth", "payout_ratio",
    "financial_currency", "fcf_yield", "ps_ratio", "ev_ebitda", "ev_revenue",
    "recommendation_mean", "rec_key", "n_analysts", "target_mean_price", "target_low",
    "target_high", "target_median", "target_n_firms", "target_source", "target_age_days",
    "target_n_stale", "target_raised_90d", "target_lowered_90d",
)  # fmt: skip


def _carry_fundamentals(out: dict, symbol: str) -> None:
    """A row whose ``.info`` came back without fundamentals even on retry
    keeps the last saved row's values for the gaps, never blanks: a Refresh
    while Yahoo misbehaves would otherwise save a share with no analysts and no
    margins until the next one. ``fundamentals_asof`` says when they are
    from (that view's save); prices and technicals are always this fetch's."""
    from convexity import persistence

    try:
        hit = persistence.last_saved_row(symbol)
    except Exception:
        hit = None
    if not hit:
        return
    prior, at = hit
    filled = [k for k in _FUNDAMENTAL_FIELDS if out.get(k) is None and prior.get(k) is not None]
    for k in filled:
        out[k] = prior[k]
    if filled:
        out["fundamentals_asof"] = prior.get("fundamentals_asof") or at
        print(f"[info] {symbol}: {len(filled)} fundamentals kept from the row saved {at[:16]}")


def _yf_rec_trend(tk) -> list[dict]:
    """Yahoo's monthly rating counts, most recent first (empty on failure)."""
    out: list[dict] = []
    try:
        recs = tk.recommendations
        if recs is None or recs.empty:
            return out
        for _, rec_row in recs.iterrows():
            row_lower = {str(k).lower(): v for k, v in rec_row.items()}

            def _rd_int(key, row_lower=row_lower):
                v = row_lower.get(key, 0)
                if v is None or (isinstance(v, float) and math.isnan(v)):
                    return 0
                try:
                    return int(v)
                except (TypeError, ValueError):
                    return 0

            d = {
                "strongBuy": _rd_int("strongbuy"),
                "buy": _rd_int("buy"),
                "hold": _rd_int("hold"),
                "sell": _rd_int("sell"),
                "strongSell": _rd_int("strongsell"),
            }
            if not any(d.values()):
                break
            out.append({"period": str(row_lower.get("period", "")), **d})
    except Exception:
        return []
    return out


# ------------------------------ Research line ------------------------------
#
# Yahoo carries a company's analysts, and much of its fundamentals, on its
# home or US line only: every Xetra or Vienna line of a foreign company
# tried came back with no target, no rating and no analyst count, while
# the same companies' home lines had 20+ analysts (checked live
# 2026-10-18). The price, returns and currency stay on the
# owner's listing; analysts and the fundamentals it lacks come from the same
# company's best-covered line, its targets scaled by the two prices
# (target / research price x own price), which absorbs FX, pence and ADR
# share ratios without a rate. The choice is the candidate with the most
# analysts (`symbol_db.research_candidates`: home line, US line), kept a week
# on disk (state/research_lines.json), a miss a day.

_RESEARCH_TTL = 7 * 86400.0
_RESEARCH_MISS_TTL = 86400.0
_RESEARCH_INFO_MISS_TTL = 600.0
_RESEARCH_LOCK = threading.Lock()
# Unitless (or USD) row fields a thin listing may lack; filled, never replaced.
_RESEARCH_FILL = (
    "pe_ratio", "forward_pe", "peg", "ev_ebitda", "ev_revenue", "ps_ratio", "price_book",
    "roe", "roa", "gross_margin", "profit_margin", "operating_margin", "revenue_growth",
    "earnings_growth", "debt_equity", "current_ratio", "quick_ratio", "payout_ratio",
    "fcf_yield", "market_cap_usd", "dividend_yield",
)  # fmt: skip
_RESEARCH_TARGETS = ("target_mean_price", "target_low", "target_high", "target_median")
# The target block's unitless fields, copied with the prices.
_RESEARCH_TARGET_META = ("target_n_firms", "target_source", "target_age_days", "target_n_stale",
                         "target_raised_90d", "target_lowered_90d")  # fmt: skip
# The company's primary line wins over a listing's own analysts when it has
# at least this many (2026-10-29): AAPL's for APC.DE, BP.L's for the BP
# receipt. A thinner primary line leaves the old rule (own, else the most).
PRIMARY_MIN_ANALYSTS = 3


def _primary(symbol: str) -> str:
    """capm.primary_line: pack and learned lines only, no network."""
    from convexity import capm

    try:
        return capm.primary_line(symbol)
    except Exception:
        return (symbol or "").upper()


def analyst_line(symbol: str) -> str | None:
    """The primary line when it is not ``symbol`` and has
    ``PRIMARY_MIN_ANALYSTS`` analysts: then every analyst number a listing
    shows (row, window, σ/μ, the model's alpha) is that line's, scaled. None
    otherwise. Network only on a cold ``_research_info``."""
    s = (symbol or "").upper()
    p = _primary(s)
    if not p or p == s:
        return None
    n = _safe_num(_research_info(p).get("numberOfAnalystOpinions")) or 0.0
    return p if n >= PRIMARY_MIN_ANALYSTS else None


def _research_info(line: str) -> dict:
    """The research line's .info (plus fast_info's last price), cached for
    the analytics TTL; an empty answer is asked again in 10 minutes."""
    key = f"research_info|{line}"
    hit = _cache_get(key)
    if hit is not None:
        return hit.get("v") or {}
    info = _safe_info(yf.Ticker(line))
    ok = bool(info.get("longName") or info.get("shortName"))
    # An answer without fundamentals has no analyst count either: it would
    # read as "no research line" (0 analysts), so it is kept briefly only.
    ttl = _CACHE_TTL_ANALYTICS if ok and not info.get("_fundamentals_missing") else _DEGRADED_TTL
    _cache_put(key, {"v": info if ok else {}}, ttl if ok else _RESEARCH_INFO_MISS_TTL)
    return info if ok else {}


def _research_store_path():
    from convexity import paths

    return paths.state_file("research_lines")


def _research_load() -> dict:
    try:
        d = json.loads(_research_store_path().read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def research_line(symbol: str) -> str | None:
    """The company's primary line when it has analysts (``analyst_line``),
    else the listing of the same company with the most analysts, when it isn't
    ``symbol`` itself; None when the pack knows no other line, or none of
    them has analysts. Network only on a cache miss (two .info reads at
    most), so `fetch_one` may call it."""
    from convexity import symbol_db

    s = (symbol or "").upper()
    primary = analyst_line(s)
    if primary:
        return primary
    hit = _research_load().get(s)
    if isinstance(hit, list) and len(hit) == 2:
        ttl = _RESEARCH_TTL if hit[1] else _RESEARCH_MISS_TTL
        if time.time() - float(hit[0]) < ttl:
            return hit[1] or None
    try:
        cands = symbol_db.research_candidates(s)
    except Exception:
        cands = []
    best, n_best, unsure = None, 0.0, False
    for c in cands:
        info = _research_info(c)
        # A degraded or empty answer is not an answer. The line that has the
        # analysts may be the one that didn't say, so one such line blocks the
        # record, whatever the others said: "no research line" on its 0
        # analysts would stick for a day (_RESEARCH_MISS_TTL), and a healthy
        # line with fewer analysts for a week (_RESEARCH_TTL).
        unsure = unsure or not info or bool(info.get("_fundamentals_missing"))
        n = _safe_num(info.get("numberOfAnalystOpinions")) or 0.0
        if n > n_best:
            best, n_best = c, n
    if unsure:  # the best of what answered, asked again next time
        return best
    from convexity.persistence import _atomic_write

    with _RESEARCH_LOCK:
        store = _research_load()
        store[s] = [time.time(), best or ""]
        try:
            path = _research_store_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            _atomic_write(path, json.dumps(store, indent=1, sort_keys=True))
        except OSError as e:
            print(f"[research] {s}: {type(e).__name__}")
    if best:
        print(f"[research] {s}: analysts and gaps from {best} ({int(n_best)} analysts)")
    return best


def _research_row(symbol: str, own_price: float | None):
    """(line, row fields of the research line, own price / its price), or
    None. The row is computed by `_row_fields`, exactly like a listing's own."""
    line = research_line(symbol)
    if not line:
        return None
    info = _research_info(line)
    rpx = (
        _safe_num(info.get("last_price"))
        or _safe_num(info.get("currentPrice"))
        or _safe_num(info.get("regularMarketPrice"))
    )
    if not info or not rpx or rpx <= 0:
        return None
    row: dict = {"symbol": line, "price": rpx}
    _row_fields(info, rpx, row)
    _apply_targets(row, line, None, info, None)
    ratio = own_price / rpx if own_price and own_price > 0 else None
    return line, row, ratio


def _research_recs(line: str) -> list[dict]:
    key = f"research_recs|{line}"
    hit = _cache_get(key)
    if hit is not None:
        return hit.get("v") or []
    trend = _yf_rec_trend(yf.Ticker(line))
    _cache_put(key, {"v": trend}, _CACHE_TTL_ANALYTICS if trend else _RESEARCH_INFO_MISS_TTL)
    return trend


def _apply_research(out: dict, symbol: str) -> None:
    """Fill a row's analysts (when it has none) and its fundamental gaps
    from the research line. Writes ``research_symbol`` / ``research_ratio`` /
    ``research_n`` so the page can say where they came from. A listing with
    its own analysts and a sector is left alone (no network), unless it is
    not the company's primary line: then the primary line's analysts replace
    its own (``analyst_line``)."""
    if out.get("quote_type") in ("ETF", "MUTUALFUND", "INDEX"):
        return
    own_an = bool(out.get("n_analysts") or out.get("target_mean_price"))
    secondary = _primary(symbol) != (symbol or "").upper()
    needs_an = not own_an or secondary
    needs_fill = not out.get("sector") or out.get("market_cap_usd") is None
    if not (needs_an or needs_fill):
        return
    try:
        got = _research_row(symbol, out.get("price"))
    except Exception as e:
        print(f"[research] {symbol}: {type(e).__name__}")
        return
    if not got:
        return
    line, row, ratio = got
    used = False
    # Own analysts give way only to the primary line, never to a fallback.
    if own_an and line != _primary(symbol):
        needs_an = False
    if needs_an and ratio and row.get("n_analysts"):
        for k in _RESEARCH_TARGETS:
            out[k] = row[k] * ratio if row.get(k) is not None else None
        for k in ("recommendation_mean", "rec_key", "n_analysts", *_RESEARCH_TARGET_META):
            out[k] = row.get(k)
        if own_an:  # the primary line's rating split, not the listing's own
            out["rating_dist"] = None
        if not out.get("rating_dist") or not out.get("rec_trend_fh"):
            trend = _research_recs(line)
            if trend and not out.get("rating_dist"):
                out["rating_dist"] = {k: v for k, v in trend[0].items() if k != "period"}
            if len(trend) >= 2 and not out.get("rec_trend_fh"):
                out["rec_trend_fh"] = trend[:6]
                out["rec_src"] = {"source": "Yahoo", "via": line}
        out["research_analysts"] = True
        used = True
    for k in ("sector", "industry"):
        if not out.get(k) and row.get(k):
            out[k], used = row[k], True
    for k in _RESEARCH_FILL:
        if out.get(k) is None and row.get(k) is not None:
            out[k], used = row[k], True
    if out.get("market_cap") is None and out.get("market_cap_usd"):
        usd = usd_per_unit(major_ccy(out.get("currency") or "USD"))
        out["market_cap"] = out["market_cap_usd"] / usd if usd else None
    if out.get("earnings_surprise") is None:
        es = _earnings_surprise_yf(yf.Ticker(line), line)
        if es:
            out["earnings_surprise"], used = es, True
    if used:
        out["research_symbol"] = line
        out["research_ratio"] = ratio
        out["research_n"] = row.get("n_analysts")


# Detail-payload keys and the row field each is filled from.
_DETAIL_FILL = {
    "pe": "pe_ratio", "forward_pe": "forward_pe", "ps": "ps_ratio", "pb": "price_book",
    "peg": "peg", "ev_ebitda": "ev_ebitda", "ev_revenue": "ev_revenue",
    "profit_margin": "profit_margin", "operating_margin": "operating_margin",
    "gross_margin": "gross_margin", "roe": "roe", "roa": "roa", "debt_equity": "debt_equity",
    "current_ratio": "current_ratio", "revenue_growth": "revenue_growth",
    "earnings_growth": "earnings_growth", "market_cap_usd": "market_cap_usd",
    "fcf_yield": "fcf_yield", "payout_ratio": "payout_ratio", "dividend_yield": "dividend_yield",
}  # fmt: skip


def _apply_research_detail(out: dict, symbol: str) -> None:
    """`_apply_research` for the stock window's payload (its own key names):
    the analyst block, the ratings trend, the next report and the gaps.
    Runs before the sector benchmark is picked, so a filled sector gets its
    ETF too."""
    if out.get("quote_type") in ("ETF", "MUTUALFUND", "INDEX"):
        return
    own_an = bool(out.get("num_analysts") or out.get("target_mean"))
    needs_an = not own_an or _primary(symbol) != (symbol or "").upper()
    if not (needs_an or not out.get("sector") or out.get("market_cap_usd") is None):
        return
    try:
        got = _research_row(symbol, out.get("price"))
    except Exception as e:
        print(f"[research] detail {symbol}: {type(e).__name__}")
        return
    if not got:
        return
    line, row, ratio = got
    used = False
    if own_an and line != _primary(symbol):  # own analysts give way to the primary line only
        needs_an = False
    if needs_an and ratio and row.get("n_analysts"):
        if own_an:
            out["recommendations_trend"] = None
        for dk, rk in (("target_mean", "target_mean_price"), ("target_high", "target_high"),
                       ("target_low", "target_low"), ("target_median", "target_median")):  # fmt: skip
            out[dk] = row[rk] * ratio if row.get(rk) is not None else None
        out["num_analysts"] = row.get("n_analysts")
        for k in _RESEARCH_TARGET_META:
            out[k] = row.get(k)
        out["recommendation_mean"] = row.get("recommendation_mean")
        out["recommendation_key"] = row.get("rec_key") or ""
        if not out.get("recommendations_trend"):
            out["recommendations_trend"] = _research_recs(line)[:4]
        out["research_analysts"] = True
        used = True
    for k in ("sector", "industry"):
        if not out.get(k) and row.get(k):
            out[k], used = row[k], True
    for dk, rk in _DETAIL_FILL.items():
        if out.get(dk) is None and row.get(rk) is not None:
            out[dk], used = row[rk], True
    if not out.get("next_earnings"):
        try:
            cal = yf.Ticker(line).calendar
            ed = cal.get("Earnings Date") if isinstance(cal, dict) else None
            if isinstance(ed, list) and ed:
                out["next_earnings"] = pd.Timestamp(ed[0]).strftime("%Y-%m-%d")
        except Exception:
            pass
    if used:
        out["research_symbol"] = line
        out["research_ratio"] = ratio
        out["research_n"] = row.get("n_analysts")


def _price_fields(close: pd.Series, volume: float | None) -> dict:
    """Everything in a row that comes from its closes: price, returns, range,
    sparkline, technicals. Shared by `fetch_one` and the prices-only paths
    (`quick_prices`), so both show the same numbers."""
    out: dict = {}
    last = float(close.iloc[-1])
    prev_close = float(close.iloc[-2]) if len(close) >= 2 else last
    out["price"] = last
    out["change_abs_1d"] = last - prev_close
    out["pct_1d"] = (last / prev_close - 1.0) * 100.0 if prev_close else None
    # 2-day return: trading bars, not calendar days (unlike pct_1w and
    # friends below, which are calendar offsets). Over a 2-bar horizon a
    # calendar window would silently swallow weekends and holidays.
    prev2 = float(close.iloc[-3]) if len(close) >= 3 else None
    out["pct_2d"] = (last / prev2 - 1.0) * 100.0 if prev2 else None
    out["pct_1w"] = _pct_change(close, 7)
    out["pct_1m"] = _pct_change(close, 30)
    out["pct_3m"] = _pct_change(close, 91)
    out["pct_6m"] = _pct_change(close, 182)
    out["pct_ytd"] = _ytd_change(close)
    out["pct_1y"] = _pct_change(close, 365)

    last_year = close[close.index >= (close.index[-1] - pd.Timedelta(days=365))]
    if not last_year.empty:
        out["w52_high"] = float(last_year.max())
        out["w52_low"] = float(last_year.min())
    ath = float(close.max())
    out["ath"] = ath
    out["delta_ath"] = (last / ath - 1.0) * 100.0 if ath else None

    out["sparkline"] = [float(x) for x in close.tail(252).to_list() if pd.notna(x)]
    out["volume"] = volume
    out["rsi_14"] = _rsi(close, 14)
    out["macd_hist_pct"] = _macd_hist_pct(close)
    out["bb_pct_b"] = _bollinger_pct_b(close)

    for n in (20, 50, 200):
        if len(close) >= n:
            sma_val = float(close.tail(n).mean())
            out[f"sma_{n}"] = sma_val
            out[f"above_sma_{n}"] = last > sma_val
        else:
            out[f"sma_{n}"] = None
            out[f"above_sma_{n}"] = None

    if len(close) >= 22:
        out["above_1m"] = last > float(close.iloc[-22])
    elif len(close) >= 2:
        out["above_1m"] = last > float(close.iloc[0])
    else:
        out["above_1m"] = None

    monthly = close.resample("ME").last().dropna().tail(12)
    rs: list[float] = []
    for ts in monthly.index:
        window = close[(close.index <= ts) & (close.index >= ts - pd.Timedelta(days=365))]
        if len(window) < 2:
            continue
        lo, hi = float(window.min()), float(window.max())
        v = float(monthly.loc[ts])
        rs.append(0.0 if hi == lo else (v - lo) / (hi - lo))
    out["rs_rank"] = rs
    return out


def fetch_one(symbol: str, max_attempts: int = 3) -> dict:
    out: dict = {"symbol": symbol}
    last_err: str | None = None
    for attempt in range(max_attempts):
        try:
            tk = yf.Ticker(symbol)
            # actions=True only for the split dates (analyst targets are
            # split-adjusted with them, analyst_targets.py): the columns are
            # taken off and only real bars kept, so nothing below changes.
            hist = tk.history(period="2y", auto_adjust=True, actions=True)
            if hist is None or getattr(hist, "empty", True):
                last_err = "no data"
                time.sleep(0.7 + attempt * 1.2 + random.random() * 0.3)
                continue
            splits = hist["Stock Splits"] if "Stock Splits" in hist.columns else None
            hist = hist[hist["Close"].notna()].drop(
                columns=["Dividends", "Stock Splits", "Capital Gains"], errors="ignore"
            )
            close = hist["Close"].dropna()
            if close.empty:
                last_err = "no data"
                time.sleep(0.7 + attempt * 1.2)
                continue

            try:
                volume = float(hist["Volume"].iloc[-1]) if "Volume" in hist else None
            except Exception:
                volume = None
            out.update(_price_fields(close, volume))
            last = out["price"]

            info = _safe_info(tk)
            _row_fields(info, last, out)
            _apply_targets(out, symbol, tk, info, splits)
            if info.get("_fundamentals_missing"):
                out["fundamentals_missing"] = True
                _carry_fundamentals(out, symbol)

            out["earnings_surprise"] = _earnings_surprise_yf(tk, symbol)

            yf_trend = _yf_rec_trend(tk)
            rating_dist = (
                {k: v for k, v in yf_trend[0].items() if k != "period"} if yf_trend else None
            )
            out["rating_dist"] = rating_dist

            # Finnhub answers only US lines, so both are asked of the
            # company's US line (SNY for SAN.PA). With none, the trend falls
            # back to Yahoo's for this listing, already fetched above (a
            # European line with no US listing): no extra request on the hot path.
            out["insider_mspr"] = _fh.get_insider_sentiment(symbol)
            fh_trend = _fh.get_recommendation_trend(symbol)
            fsym = _fh.finnhub_symbol(symbol)
            if fh_trend:
                out["rec_trend_fh"] = fh_trend
                out["rec_src"] = {"source": "Finnhub", "via": fsym}
            elif len(yf_trend) >= 2:
                out["rec_trend_fh"] = yf_trend[:6]
                out["rec_src"] = {"source": "Yahoo", "via": symbol}
            else:
                out["rec_trend_fh"] = None
            out["us_line"] = fsym
            # A secondary listing (ASME.DE, APC.DE) has no analysts
            # and gaps in its fundamentals: the same company's best-covered
            # line fills them, its targets scaled to this listing's price.
            _apply_research(out, symbol)

            # Cache-only read — never triggers a fetch from the hot path.
            out["news_sentiment"] = _ns.get_cached_sentiment(symbol)

            return out

        except Exception as exc:
            msg = str(exc)
            last_err = msg[:200] if msg else type(exc).__name__
            if _is_rate_limited_error(exc):
                time.sleep(2.0 + attempt * 2.0 + random.random() * 0.5)
            else:
                time.sleep(0.6 + attempt * 1.2 + random.random() * 0.4)

    out["error"] = last_err or "fetch failed"
    return out


# ----------------------------- Prices only ----------------------------------

# What moves with the price alone (same shares, same earnings): carried to a
# new price by arithmetic until the next whole fetch.
_WITH_PRICE = ("market_cap", "market_cap_usd", "pe_ratio", "forward_pe", "peg", "ps_ratio",
               "price_book")  # fmt: skip
_AGAINST_PRICE = ("dividend_yield", "fcf_yield")
_SPLIT_LIKE = 0.25


def _closes_2y(symbols: list[str]) -> dict[str, pd.Series]:
    """Two years of closes for many symbols in one download (the analytics'
    own cache and disk store), only those Yahoo answered for just now."""
    from convexity import analytics
    from convexity.cache import _BULK_CLOSE_CACHE, STALE_CLOSES

    df = analytics._bulk_close(symbols, "2y", retry=False)
    # Not asked one by one here (it would hold every price back), so a miss is
    # not an answer yet: the analytics after this must ask properly.
    for s in set(symbols) - set(df.columns):
        _BULK_CLOSE_CACHE.pop((s, "2y"), None)
    return {s: df[s].dropna() for s in df.columns if (s, "2y") not in STALE_CLOSES}


def _price_part(symbol: str, close: pd.Series) -> dict:
    from convexity.cache import _bulk_bars_get

    bars = _bulk_bars_get(symbol, "2y")
    vol = None
    if bars is not None and len(bars) and "Volume" in bars.columns:
        vol = _safe_num(bars["Volume"].iloc[-1])
    return _price_fields(close, vol)


def quick_prices(symbols: list[str]) -> dict[str, dict]:
    """{symbol: its price fields} from one download, so a table has prices in
    a second or two while the rows (about a dozen requests each) come in."""
    try:
        return {s: _price_part(s, c) for s, c in _closes_2y(symbols).items()}
    except Exception as exc:
        print(f"[prices] quick prices failed: {type(exc).__name__}: {exc}")
        return {}


def _at_price(row: dict, out: dict) -> dict:
    was = _safe_num(row.get("price"))
    k = out["price"] / was if was else 1.0
    for f in _WITH_PRICE:
        if _safe_num(row.get(f)) is not None:
            out[f] = row[f] * k
    for f in _AGAINST_PRICE:
        if _safe_num(row.get(f)) is not None:
            out[f] = row[f] / k
    return out


def reprice(row: dict, close: pd.Series, since: str) -> dict | None:
    """A saved row at today's price. None when the share was split since (its
    close on the day the row was saved is nowhere near the row's price): the
    share count behind the market cap and the analysts' targets is then another
    one, and the row must be fetched whole."""
    out = {**row, **_price_part(row["symbol"], close)}
    was = _safe_num(row.get("price"))
    if not was:
        return out
    then = close[close.index <= pd.Timestamp(str(since)[:10])]
    if len(then) and abs(float(then.iloc[-1]) / was - 1.0) > _SPLIT_LIKE:
        return None
    return _at_price(row, out)


def update_rows(rows: list[dict], since: str):
    """Bring a saved view's rows up to date on opening it. Yields
    ``{"type": "prices", "rows"}`` (today's prices on the saved rows, one
    download), then ``{"type": "row", "row"}`` for each row that needs a whole
    fetch: one Yahoo refused when it was saved, or a share split since."""
    from convexity import persistence

    syms = [r["symbol"] for r in rows if r.get("symbol")]
    closes = _closes_2y(syms)
    fresh, again = [], []
    for r in rows:
        sym = r.get("symbol")
        new = None
        if sym and persistence.is_whole(r):
            if sym not in closes:
                continue
            new = reprice(r, closes[sym], since)
        if new is not None:
            fresh.append(new)
        if sym and (new is None or r.get("kept_from")):
            again.append(sym)
    yield {"type": "prices", "rows": fresh}
    if not closes:
        return  # Yahoo is out of reach: a whole fetch would only wait for the same
    for msg in stream_quotes(again, resolve=False):
        row = msg.get("row")
        if persistence.is_whole(row) and not row.get("kept_from"):
            yield {"type": "row", "row": row}


def _keep_last_good(row: dict, prices: dict) -> dict:
    """A row Yahoo refused: the last good one saved in any portfolio, with the
    price this refresh did get, marked ``kept_from`` (when it was fetched). A
    share never fetched before keeps its price (``partial``) or, without even
    that, the error."""
    from convexity import persistence

    sym = row.get("symbol")
    part = prices.get(sym)
    try:
        hit = persistence.last_saved_row(sym or "")
    except Exception:
        hit = None
    if hit:
        prior, at = hit
        print(f"[quotes] {sym}: {row['error']}; kept the row saved {at[:16]}")
        was = _safe_num(prior.get("price"))
        if part and was and abs(part["price"] / was - 1.0) > _SPLIT_LIKE:
            part = None  # maybe a split: a new price on the old share count is wrong
        kept = _at_price(prior, {**prior, **part}) if part else prior
        return {**kept, "kept_from": prior.get("kept_from") or at}
    if part:
        return {"symbol": sym, **part, "partial": True}
    return row


# ----------------------------- Quote streaming ------------------------------


def stream_quotes(entries, *, workers: int = 5, cancel=None, resolve: bool = True):
    """Yield the NDJSON message bodies /api/quotes-stream has always written:
    ``{"type":"start", total, symbols}``, then one ``{"type":"row", row, done,
    total}`` per symbol as it lands, then ``{"type":"done", total}``. One
    ``{"type":"prices", rows}`` comes as soon as it is ready, usually
    first: the price fields of every symbol from a single download. A symbol
    Yahoo refuses comes as its last good row (`_keep_last_good`).

    Extracted from the route handler in v1.11.0 so the streaming endpoint and
    the background refresh job (jobs.py) run the SAME code rather than two
    copies that drift.

    `cancel` is any object with ``.is_set()`` — duck-typed so this module never
    imports jobs.py.

    The pool is deliberately NOT a ``with`` block. ``__exit__`` calls
    ``shutdown(wait=True)``, which JOINS every queued future — so the old
    handler's ``return`` on BrokenPipe still sat there finishing all 150
    symbols, hammering Yahoo for ~30 s on a build the user had already
    abandoned. ``shutdown(wait=False, cancel_futures=True)`` de-queues
    everything untouched; only the <= `workers` already in flight run to
    completion, and their results are discarded. The same ``finally`` runs on
    ``GeneratorExit``, so a caller closing the generator gets the same
    cancellation for free.
    """
    symbols = _ordered_resolve([str(e) for e in entries]) if resolve else list(entries)
    total = len(symbols)
    yield {"type": "start", "total": total, "symbols": symbols}
    if total:
        pool = ThreadPoolExecutor(max_workers=max(1, min(workers, total)) + 1)
        try:
            quick = pool.submit(quick_prices, symbols)
            futures = {pool.submit(fetch_one, s): s for s in symbols}
            done = 0
            for fut in as_completed([quick, *futures]):
                if cancel is not None and cancel.is_set():
                    break
                if fut is quick:
                    part = [{"symbol": s, **p} for s, p in fut.result().items()]
                    if part:
                        yield {"type": "prices", "rows": part}
                    continue
                row = fut.result()
                if row.get("error"):
                    # The quick prices were asked first, so this hardly waits.
                    row = _keep_last_good(row, quick.result())
                done += 1
                yield {"type": "row", "row": row, "done": done, "total": total}
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
    yield {"type": "done", "total": total}


# ----------------------------- Intraday history -----------------------------

# Yahoo's own hard caps on how far back each interval reaches, in days. Exceed
# one and the request comes back empty rather than erroring, so we check first
# and let the caller fall back to the daily payload instead of drawing nothing.
_INTERVAL_MAX_DAYS = {
    "1m": 7,
    "2m": 60,
    "5m": 60,
    "15m": 60,
    "30m": 60,
    "90m": 60,
    "60m": 730,
    "1h": 730,
}

# Range -> (interval, fetch period). Two entries in practice: 3M and 6M share
# one payload, so a symbol costs at most two intraday fetches no matter how the
# user tabs around.
#
# The fetch period is deliberately MUCH wider than the range being displayed.
# That is not laziness — it is what makes the moving averages work. An SMA 200
# over 30m bars needs 200 bars of warm-up; a 1M window only holds ~280 of them,
# so computing on exactly the visible window would leave the line empty (or
# nearly) on every short range. Fetching 60d of 30m bars gives ~780, of which
# the last ~280 are shown, and the MA is fully populated across all of them.
_RANGE_INTRADAY = {
    "1M": ("30m", "60d"),
    "3M": ("1h", "1y"),
    "6M": ("1h", "1y"),
}
_RANGE_DAYS = {"1M": 30, "3M": 91, "6M": 182}  # what each range shows


# Suffix -> days. Longest first: "mo" and "wk" must be tested before "d"/"y"
# would match their tail.
_PERIOD_UNITS = (("mo", 30.44), ("wk", 7.0), ("d", 1.0), ("y", 365.25))


def _period_days(period: str) -> float:
    """Rough calendar-day length of a yfinance period string.

    Anything unrecognised returns a deliberately huge number so the caller's cap
    check REJECTS it. Guessing small in the other direction would let an
    over-cap request through, and Yahoo answers those with an empty frame rather
    than an error — i.e. a blank chart instead of a graceful fall back to daily.
    """
    p = (period or "").strip().lower()
    if p in ("max", "ytd"):
        return 10_000.0
    for suffix, mult in _PERIOD_UNITS:
        if p.endswith(suffix):
            try:
                return float(p[: -len(suffix)]) * mult
            except ValueError:
                return 10_000.0
    return 10_000.0


def intraday_history(symbol: str, interval: str, period: str) -> dict | None:
    """Sub-daily closes + volume for one symbol, or None if unavailable.

    None is a normal outcome, not an error: the interval/period pair may exceed
    Yahoo's cap, the symbol may not trade intraday (many non-US listings), or
    the fetch may simply fail. Every caller falls back to the daily series, so
    the chart degrades to what it drew before rather than going blank.

    Cached under the default 300 s TTL — intraday bars go stale within the
    trading day, unlike the daily `detail|` payload they supplement. Benchmark
    symbols (SPY, sector ETFs) come through here too and are shared across every
    holding, so their hit rate is ~100% after the first call.
    """
    cache_key = f"intraday|{symbol}|{interval}|{period}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached or None  # {} is the cached "no data" marker

    cap = _INTERVAL_MAX_DAYS.get(interval)
    if cap is not None and _period_days(period) > cap:
        return None  # caller's problem to fall back; don't cache

    try:
        hist = yf.Ticker(symbol).history(
            period=period, interval=interval, auto_adjust=True, actions=False
        )
    except Exception:
        return None  # transient — don't cache, retry next open
    if hist is None or hist.empty or "Close" not in hist:
        # Cache the miss so a symbol with no intraday data doesn't re-hit Yahoo
        # on every range tab click. Short TTL via the default.
        _cache_put(cache_key, {})
        return None

    close = hist["Close"].dropna()
    if len(close) < 2:
        _cache_put(cache_key, {})
        return None
    vol = hist["Volume"].dropna() if "Volume" in hist else pd.Series(dtype=float)
    out = {
        "interval": interval,
        "period": period,
        "history": _series_to_points(close),
        "ohlc": _ohlc_to_points(hist.loc[close.index]),
        "volume": _series_to_points(vol) if not vol.empty else [],
    }
    _cache_put(cache_key, out)
    return out


def range_history(symbol: str, rng: str, benchmarks: list[str] | None = None) -> dict:
    """Payload for GET /api/history — the intraday half of the granularity ladder.

    Only 1M/3M/6M route here; the longer ranges stay client-side slices of the
    one daily `period="max"` payload /api/detail already returns. `fallback`
    tells the client the intraday fetch didn't happen so it can draw the daily
    series and say so in the legend.
    """
    spec = _RANGE_INTRADAY.get((rng or "").upper())
    if spec is None:
        return {
            "symbol": symbol,
            "range": rng,
            "fallback": True,
            "reason": "range is served from the daily payload",
        }
    interval, period = spec
    main = intraday_history(symbol, interval, period)
    if main is None:
        return {
            "symbol": symbol,
            "range": rng,
            "interval": interval,
            "fallback": True,
            "reason": "no intraday data",
        }
    # A young listing's own bars don't fill the range; the daily payload does,
    # through the same stand-in (analytics.window_stand_in). known_proxies is
    # never a fetch: /api/detail has already looked by the time a tab is picked.
    if main["history"][-1][0] - main["history"][0][0] < (_RANGE_DAYS[rng.upper()] - 7) * 86_400_000:
        from convexity.analytics import known_proxies

        if known_proxies(symbol):
            return {
                "symbol": symbol,
                "range": rng,
                "interval": interval,
                "fallback": True,
                "reason": "young listing: the daily series has its stand-in",
            }

    out = {
        "symbol": symbol,
        "range": rng,
        "interval": interval,
        "period": period,
        "fallback": False,
        "history": main["history"],
        "ohlc": main.get("ohlc") or [],
        "volume": main["volume"],
        "benchmarks": {},
    }
    # Benchmarks must be on the SAME bar frequency or the overlay steps against
    # a smooth line. The client passes the ones it's actually showing.
    for b in benchmarks or []:
        b = (b or "").strip().upper()
        if not b or b == symbol.upper():
            continue
        got = intraday_history(b, interval, period)
        if got:
            out["benchmarks"][b] = got["history"]
    return out


# ----------------------------- Detail fetch ---------------------------------


def _fetch_bench_history(symbol: str, period: str = "10y") -> pd.Series | None:
    key = f"{symbol}|{period}"
    hit = _BENCH_CACHE.get(key)
    if hit and time.time() - hit[0] <= _BENCH_TTL:
        return hit[1].get("close")
    try:
        tk = yf.Ticker(symbol)
        hist = tk.history(period=period, auto_adjust=True, actions=False)
        if hist is None or hist.empty:
            return None
        close = hist["Close"].dropna()
        _BENCH_CACHE[key] = (time.time(), {"close": close})
        return close
    except Exception:
        return None


def _aligned_pct(a: pd.Series, b: pd.Series, days: int) -> tuple[float | None, float | None]:
    if a is None or a.empty or b is None or b.empty:
        return (None, None)
    end = min(a.index[-1], b.index[-1])
    start_target = end - pd.Timedelta(days=days)
    a_w = a[a.index <= end]
    b_w = b[b.index <= end]
    a_p = a_w[a_w.index <= start_target]
    b_p = b_w[b_w.index <= start_target]
    if a_p.empty or b_p.empty:
        return (None, None)
    return (
        float((a_w.iloc[-1] / a_p.iloc[-1] - 1.0) * 100.0),
        float((b_w.iloc[-1] / b_p.iloc[-1] - 1.0) * 100.0),
    )


def _set_beta(out: dict, symbol: str) -> None:
    """``beta`` + ``beta_meta`` from the app's day cache (capm.cached), or
    None. Yahoo's ``info["beta"]`` (5Y monthly vs the S&P 500 in USD) is never
    read: it did worse than beta = 1 for European banks (1.29 backtest)."""
    from convexity import capm
    from convexity.persistence import load_prefs

    try:
        bm = capm.cached(symbol, load_prefs())
    except Exception:
        bm = None
    out["beta"] = bm["beta"] if bm else None
    out["beta_meta"] = bm


def _beta_corr(stock_close: pd.Series, bench_close: pd.Series) -> tuple[float | None, float | None]:
    """β and ρ of a stock's returns on a benchmark's.

    Same exchange session: the last 252 daily returns. Different sessions (a
    London or Tokyo listing against SPY): the last 104 weekly returns. Markets
    that close hours apart give non-synchronous daily returns, which bias both
    numbers toward zero (Toyota on SPY: β -0.09 daily, 0.37 weekly); that is
    why international betas are estimated on weekly data.
    """
    if stock_close is None or bench_close is None:
        return (None, None)
    tz = [str(getattr(c.index, "tz", None)) for c in (stock_close, bench_close)]
    # By date: two exchanges' raw timestamps never match, which made beta and
    # correlation None for every non-US listing.
    df = pd.concat(
        [by_trading_date(stock_close).rename("s"), by_trading_date(bench_close).rename("b")],
        axis=1,
        join="inner",
    ).dropna()
    df = df.tail(253) if tz[0] == tz[1] else df.resample("W-FRI").last().dropna().tail(105)
    r = df.pct_change().dropna()
    var_b = float(r["b"].var()) if len(r) >= 20 else 0.0
    if not var_b:
        return (None, None)
    corr = float(r["s"].corr(r["b"]))
    return (float(r["s"].cov(r["b"])) / var_b, corr if math.isfinite(corr) else None)


def _statement_values(df: pd.DataFrame | None, labels: list[str]) -> list[float]:
    if df is None or getattr(df, "empty", True):
        return []
    for label in labels:
        if label not in df.index:
            continue
        row = df.loc[label]
        if isinstance(row, pd.DataFrame):
            row = row.iloc[0]
        if not isinstance(row, pd.Series):
            continue
        vals: list[float] = []
        for raw in row.tolist():
            num = _safe_num(raw)
            if num is not None:
                vals.append(num)
        if vals:
            return vals
    return []


def _latest_statement_value(df: pd.DataFrame | None, labels: list[str]) -> float | None:
    vals = _statement_values(df, labels)
    return vals[0] if vals else None


def _ttm_statement_value(df: pd.DataFrame | None, labels: list[str]) -> float | None:
    """Sum of the last four quarters, or None with fewer: one quarter is not a
    twelve-month figure (it would put a quarterly profit over annual equity)."""
    vals = _statement_values(df, labels)
    if len(vals) >= 4:
        return float(sum(vals[:4]))
    return None


def _window_stand_in(symbol: str, close: pd.Series, info: dict) -> dict | None:
    """analytics.window_stand_in for the stock window, with what the label
    needs about the line standing in. Never raises: at worst the window shows
    the listing's own prices, as it did."""
    from convexity import analytics
    from convexity import symbol_db as sdb
    from convexity.investments import _fetch_quote_ccy

    try:
        ccy = info.get("currency") or _fetch_quote_ccy(symbol)
        name = info.get("longName") or info.get("shortName")
        got = analytics.window_stand_in(symbol, close, ccy, name)
        if not got:
            return None
        hit = sdb.get(got["proxy"])
    except Exception as e:
        print(f"[detail] stand-in {symbol}: {type(e).__name__}", flush=True)
        return None
    return {
        "close": got["close"],
        "ohlc": got["ohlc"],
        "symbol": got["proxy"],
        "since": got["since"],
        "name": hit.name if hit else None,
        "exchange": hit.exchange if hit else None,
    }


def fetch_detail(symbol: str) -> dict:
    cache_key = f"detail|{symbol}"
    cached = _cache_get(cache_key)
    if cached:
        return cached

    out: dict = {"symbol": symbol}
    tk = yf.Ticker(symbol)

    try:
        hist = tk.history(period="max", auto_adjust=True, actions=False)
    except Exception:
        hist = None
    # Yahoo refuses long periods for some young lines ("max" empty, "10y" one
    # close; a ticker renamed yesterday answers only a month).
    for period in ("10y", "1mo"):
        if hist is None or hist.empty:
            try:
                hist = tk.history(period=period, auto_adjust=True, actions=False)
            except Exception:
                hist = None
    if hist is None or hist.empty:
        out["error"] = "no history"
        return out

    close = hist["Close"].dropna()
    vol = hist["Volume"] if "Volume" in hist else pd.Series(dtype=float)
    ohlc = _ohlc_to_points(hist.loc[close.index])
    info = _safe_info(tk)
    # A listing Yahoo has barely any prices for: the same company elsewhere
    # stands in before its first close, for everything below that reads
    # `close` (chart, returns, 52-week range, betas). Volume stays its own.
    stand_in = _window_stand_in(symbol, close, info)
    if stand_in:
        close = stand_in.pop("close")
        ohlc = _ohlc_to_points(stand_in.pop("ohlc")) + ohlc
        out["stand_in"] = stand_in
    out["history"] = _series_to_points(close)
    out["ohlc"] = ohlc
    out["volume"] = _series_to_points(vol.dropna()) if not vol.empty else []

    last = float(close.iloc[-1])
    prev = float(close.iloc[-2]) if len(close) >= 2 else last
    out["price"] = last
    out["prev_close"] = prev
    out["change_abs"] = last - prev
    out["pct_1d"] = (last / prev - 1.0) * 100.0 if prev else None
    prev2 = float(close.iloc[-3]) if len(close) >= 3 else None
    out["pct_2d"] = (last / prev2 - 1.0) * 100.0 if prev2 else None

    today = hist.iloc[-1]
    out["day_open"] = _safe_num(today.get("Open"))
    out["day_high"] = _safe_num(today.get("High"))
    out["day_low"] = _safe_num(today.get("Low"))
    out["day_volume"] = _safe_num(today.get("Volume"))

    if "Volume" in hist:
        try:
            out["avg_volume"] = float(hist["Volume"].tail(30).mean())
        except Exception:
            out["avg_volume"] = None

    last_year = close[close.index >= (close.index[-1] - pd.Timedelta(days=365))]
    if not last_year.empty:
        out["w52_high"] = float(last_year.max())
        out["w52_low"] = float(last_year.min())
    out["ath"] = float(close.max())
    out["atl"] = float(close.min())

    # Yahoo's answer without fundamentals: shown as it is, kept a minute only.
    out["fundamentals_missing"] = bool(info.get("_fundamentals_missing"))
    out["name"] = info.get("longName") or info.get("shortName") or symbol
    out["currency"] = info.get("currency") or "USD"
    out["exchange"] = info.get("exchange") or info.get("fullExchangeName") or ""
    out["sector"] = info.get("sector") or ""
    out["industry"] = info.get("industry") or ""
    out["website"] = info.get("website") or ""
    out["summary"] = (info.get("longBusinessSummary") or "")[:600]
    out["country"] = info.get("country") or ""
    out["employees"] = _safe_num(info.get("fullTimeEmployees"))
    out["quote_type"] = (info.get("quoteType") or "").upper()

    out["market_cap"] = _market_cap(info, out["currency"])
    out["shares"] = _safe_num(info.get("sharesOutstanding"))
    out["float_shares"] = _safe_num(info.get("floatShares"))

    out["pe"] = _positive(info.get("trailingPE"))
    out["forward_pe"] = _positive(info.get("forwardPE"))
    out["ps"] = _positive(info.get("priceToSalesTrailing12Months"))
    out["pb"] = _positive(info.get("priceToBook"))
    out["peg"] = _positive(info.get("pegRatio") or info.get("trailingPegRatio"))
    out["ev_ebitda"] = _positive(info.get("enterpriseToEbitda"))
    out["ev_revenue"] = _positive(info.get("enterpriseToRevenue"))
    # Same currency repair as the table row (ADRs, LSE names reporting in USD);
    # it writes the row-style keys, mapped back onto the detail ones here.
    fixed = {"ps_ratio": out["ps"], "price_book": out["pb"]}
    _currency_consistent(info, fixed, out["currency"])
    out["ps"], out["pb"] = fixed["ps_ratio"], fixed["price_book"]
    for k in ("ev_ebitda", "ev_revenue"):
        if k in fixed:
            out[k] = fixed[k]
    out["financial_currency"] = fixed["financial_currency"]
    out["market_cap_usd"] = fixed["market_cap_usd"]
    out["fcf_yield"] = fixed["fcf_yield"]

    _set_beta(out, symbol)
    out["dividend_yield"] = _normalize_dividend_yield(
        info.get("dividendYield"),
        price=out.get("price")
        or info.get("currentPrice")
        or info.get("regularMarketPrice")
        or info.get("last_price"),
        dividend_rate=info.get("dividendRate"),
        trailing_yield=info.get("trailingAnnualDividendYield"),
        trailing_rate=info.get("trailingAnnualDividendRate"),
        currency=out["currency"],
        financial_currency=info.get("financialCurrency"),
    )
    out["dividend_rate"] = _safe_num(info.get("dividendRate"))
    out["payout_ratio"] = _safe_num(info.get("payoutRatio"))
    ex_div = info.get("exDividendDate")
    if ex_div:
        try:
            out["ex_div_date"] = datetime.fromtimestamp(int(ex_div), tz=UTC).strftime("%Y-%m-%d")
        except Exception:
            out["ex_div_date"] = None

    out["profit_margin"] = _safe_num(info.get("profitMargins"))
    out["operating_margin"] = _safe_num(info.get("operatingMargins"))
    out["gross_margin"] = _safe_num(info.get("grossMargins"))
    out["roe"] = _safe_num(info.get("returnOnEquity"))
    out["roa"] = _safe_num(info.get("returnOnAssets"))
    out["debt_equity"] = _safe_num(info.get("debtToEquity"))
    out["current_ratio"] = _safe_num(info.get("currentRatio"))
    out["revenue_growth"] = _safe_num(info.get("revenueGrowth"))
    out["earnings_growth"] = _safe_num(info.get("earningsGrowth"))
    out["total_revenue"] = _safe_num(info.get("totalRevenue"))
    out["free_cashflow"] = _safe_num(info.get("freeCashflow"))

    if out["roe"] is None or out["debt_equity"] is None:
        try:
            balance_sheet = tk.balance_sheet
        except Exception:
            balance_sheet = None
        try:
            quarterly_balance_sheet = tk.quarterly_balance_sheet
        except Exception:
            quarterly_balance_sheet = None
        try:
            income_stmt = tk.income_stmt
        except Exception:
            income_stmt = None
        try:
            quarterly_income_stmt = tk.quarterly_income_stmt
        except Exception:
            quarterly_income_stmt = None

        equity_labels = [
            "Stockholders Equity",
            "Common Stock Equity",
            "Total Stockholder Equity",
            "Total Equity Gross Minority Interest",
        ]
        debt_labels = ["Total Debt"]
        current_debt_labels = ["Current Debt", "Current Debt And Capital Lease Obligation"]
        long_debt_labels = ["Long Term Debt", "Long Term Debt And Capital Lease Obligation"]
        net_income_labels = [
            "Net Income",
            "Diluted NI Availto Com Stockholders",
            "Net Income Common Stockholders",
            "Net Income Continuous Operations",
        ]

        # Balance-sheet items from the most recent quarter first (Yahoo's own
        # D/E is "mrq"), the last annual report only when that is missing.
        equity = _latest_statement_value(quarterly_balance_sheet, equity_labels)
        if equity is None:
            equity = _latest_statement_value(balance_sheet, equity_labels)

        debt = _latest_statement_value(quarterly_balance_sheet, debt_labels)
        if debt is None:
            debt = _latest_statement_value(balance_sheet, debt_labels)
        if debt is None:
            current_debt = _latest_statement_value(quarterly_balance_sheet, current_debt_labels)
            long_debt = _latest_statement_value(quarterly_balance_sheet, long_debt_labels)
            if current_debt is None:
                current_debt = _latest_statement_value(balance_sheet, current_debt_labels)
            if long_debt is None:
                long_debt = _latest_statement_value(balance_sheet, long_debt_labels)
            if current_debt is not None or long_debt is not None:
                debt = float((current_debt or 0.0) + (long_debt or 0.0))

        # Trailing twelve months (sum of the last four quarters), like Yahoo's
        # returnOnEquity; the last fiscal year only when quarters are missing.
        net_income = _ttm_statement_value(quarterly_income_stmt, net_income_labels)
        if net_income is None:
            net_income = _latest_statement_value(income_stmt, net_income_labels)

        # Negative equity makes both ratios meaningless (a loss-maker would
        # show a positive ROE, a levered one a negative D/E): n/a, as Yahoo
        # itself does.
        if out["roe"] is None and equity is not None and equity > 0 and net_income is not None:
            out["roe"] = float(net_income / equity)
        if out["debt_equity"] is None and equity is not None and equity > 0 and debt is not None:
            # Percent, the unit of Yahoo's debtToEquity (78.4 = 0.784x).
            out["debt_equity"] = float((debt / equity) * 100.0)

    out["yf_52w_change"] = _safe_num(info.get("52WeekChange") or info.get("fiftyTwoWeekChange"))
    out["sp_52w_change"] = _safe_num(info.get("SandP52WeekChange"))

    out["recommendation_key"] = (info.get("recommendationKey") or "").lower()
    out["recommendation_mean"] = _safe_num(info.get("recommendationMean"))
    out["num_analysts"] = _safe_num(info.get("numberOfAnalystOpinions"))
    out["target_mean"] = _safe_num(info.get("targetMeanPrice"))
    out["target_high"] = _safe_num(info.get("targetHighPrice"))
    out["target_low"] = _safe_num(info.get("targetLowPrice"))
    out["target_median"] = _safe_num(info.get("targetMedianPrice"))
    # The app's one analyst number (analyst_targets.consensus, cached): the
    # same block the grid row, the per-holding table and σ/μ read, so the
    # coverage card's mean AND its range come from one list of firms.
    out["target_n_firms"] = None
    out["target_source"] = None
    try:
        block = _targets.consensus(symbol, tk=tk, info=info, price=out.get("price"))
        if block:
            out["target_mean"] = block["mean"]
            out["target_median"] = block["median"]
            out["target_low"] = block["low"]
            out["target_high"] = block["high"]
            out["target_n_firms"] = block["n"]
            out["target_source"] = block["source"]
            out["target_age_days"] = block.get("age_days")
            out["target_n_stale"] = block.get("n_stale")
            out["target_raised_90d"] = block.get("n_raised_90d")
            out["target_lowered_90d"] = block.get("n_lowered_90d")
    except Exception as e:
        print(f"[detail] analysts {symbol}: {type(e).__name__}")

    rec_trend: list[dict] = []
    try:
        rec = tk.recommendations
        if rec is not None and not rec.empty:
            cols = {c.lower(): c for c in rec.columns}
            for _, row in rec.iterrows():
                rec_trend.append(
                    {
                        "period": str(row.get(cols.get("period", "period"), "")),
                        "strongBuy": int(row.get(cols.get("strongbuy", "strongBuy"), 0) or 0),
                        "buy": int(row.get(cols.get("buy", "buy"), 0) or 0),
                        "hold": int(row.get(cols.get("hold", "hold"), 0) or 0),
                        "sell": int(row.get(cols.get("sell", "sell"), 0) or 0),
                        "strongSell": int(row.get(cols.get("strongsell", "strongSell"), 0) or 0),
                    }
                )
    except Exception:
        pass
    out["recommendations_trend"] = rec_trend[:4]

    try:
        cal = tk.calendar
        if isinstance(cal, dict):
            edates = cal.get("Earnings Date")
            if isinstance(edates, list) and edates:
                with contextlib.suppress(Exception):
                    out["next_earnings"] = pd.Timestamp(edates[0]).strftime("%Y-%m-%d")
    except Exception:
        pass

    _apply_research_detail(out, symbol)

    news_out: list[dict] = []
    try:
        news = tk.news or []
        for n in news[:6]:
            content = n.get("content") if isinstance(n, dict) else None
            if isinstance(content, dict):
                title = content.get("title")
                pub = (
                    (content.get("provider") or {}).get("displayName")
                    if isinstance(content.get("provider"), dict)
                    else content.get("publisher")
                )
                link = (
                    (content.get("canonicalUrl") or {}).get("url")
                    if isinstance(content.get("canonicalUrl"), dict)
                    else None
                ) or content.get("link")
                ts = content.get("pubDate") or content.get("displayTime")
            else:
                title = n.get("title")
                pub = n.get("publisher")
                link = n.get("link")
                pt = n.get("providerPublishTime")
                ts = datetime.fromtimestamp(int(pt), tz=UTC).isoformat() if pt else None
            if title:
                news_out.append(
                    {"title": title, "publisher": pub or "", "link": link or "", "time": ts or ""}
                )
    except Exception:
        pass
    out["news"] = news_out

    spy_close = _fetch_bench_history("SPY", "10y")
    sector_etf = _SECTOR_ETF.get(out.get("sector") or "")
    out["sector_etf"] = sector_etf
    sector_close = _fetch_bench_history(sector_etf, "10y") if sector_etf else None

    if spy_close is not None:
        out["benchmark_spy"] = _series_to_points(spy_close)
    if sector_close is not None:
        out["benchmark_sector"] = _series_to_points(sector_close)

    horizons = {
        "1d": 1,
        "1w": 7,
        "1m": 30,
        "3m": 91,
        "6m": 182,
        "ytd": 0,
        "1y": 365,
        "5y": 1825,
    }
    perf: dict[str, dict] = {}
    for label, days in horizons.items():
        if label == "ytd":
            s_pct = _ytd_change(close) if not close.empty else None
            b_pct = _ytd_change(spy_close) if spy_close is not None else None
            k_pct = _ytd_change(sector_close) if sector_close is not None else None
        else:
            s_pct, b_pct = _aligned_pct(close, spy_close if spy_close is not None else close, days)
            _, k_pct = (
                _aligned_pct(close, sector_close if sector_close is not None else close, days)
                if sector_close is not None
                else (None, None)
            )
            if spy_close is None:
                b_pct = None
        perf[label] = {"stock": s_pct, "spy": b_pct, "sector": k_pct}
    out["performance"] = perf

    beta_spy, corr_spy = _beta_corr(close, spy_close)
    out["beta_computed"] = beta_spy
    out["correlation_spy"] = corr_spy
    if sector_close is not None:
        beta_sec, corr_sec = _beta_corr(close, sector_close)
        out["beta_sector"] = beta_sec
        out["correlation_sector"] = corr_sec

    _cache_put(cache_key, out, _DEGRADED_TTL if out["fundamentals_missing"] else None)
    return out


def _earnings_rows(tk) -> list[dict]:
    """Yahoo's earnings calendar as chart rows (see `fetch_events`)."""
    out: dict = {"earnings": []}
    tz = None
    with contextlib.suppress(Exception):
        tz = tk.fast_info.timezone
    try:
        df = tk.get_earnings_dates(limit=60)
    except Exception:
        df = None
    if df is not None and not getattr(df, "empty", True):
        for ts, row in df.iterrows():
            try:
                local = ts.tz_convert(tz) if tz and getattr(ts, "tzinfo", None) else ts
            except Exception:
                local = ts
            day = local.date()
            # Yahoo marks an unknown time as midnight New York.
            known = not (ts.hour == 0 and ts.minute == 0)
            after = known and local.hour >= 16
            react = day + pd.Timedelta(days=1) if after else day
            est, act = _safe_num(row.get("EPS Estimate")), _safe_num(row.get("Reported EPS"))
            sur = _safe_num(row.get("Surprise(%)"))
            if sur is None and act is not None and est not in (None, 0):
                sur = (act - est) / abs(est) * 100.0
            # The report's exact time in New York (filings.py matches the
            # results 8-K by it: accepted minutes after the release).
            ny = None
            with contextlib.suppress(Exception):
                ny = ts.tz_convert("America/New_York").isoformat() if ts.tzinfo else None
            out["earnings"].append(
                {
                    "date": day.isoformat(),
                    "react": react.isoformat(),
                    "ts": ny,
                    "timing": ("after" if after else "before") if known else "",
                    "estimate": est,
                    "actual": act,
                    "surprise_pct": sur,
                }
            )
        # Yahoo repeats some reports (a row per source); keep the one with
        # the reported figure.
        by_day: dict = {}
        for e in out["earnings"]:
            if e["date"] not in by_day or (
                by_day[e["date"]]["actual"] is None and e["actual"] is not None
            ):
                by_day[e["date"]] = e
        out["earnings"] = sorted(by_day.values(), key=lambda e: e["date"])
    return out["earnings"]


def fetch_events(symbol: str) -> dict:
    """Earnings reports and dividends for the stock window's chart markers
    (the E and D flags), plus the trailing-year dividend yield.

    A detail path like `fetch_detail`, never `fetch_one`. Earnings come from
    Yahoo's earnings calendar (EPS estimate, reported, surprise), their
    timestamps read in the exchange's time zone: a report at or after 16:00
    there moves the next session, anything earlier the same one, so `react`
    is the first session whose close can carry it. The price reactions are
    measured by the page on the chart's own closes. Dividends are per share
    in the quote's unit (pence on LSE), by ex-date. Cached for 6 hours when
    the calendar answered, 10 minutes when only dividends came back (an empty
    calendar is doubtful), and not at all when Yahoo answered nothing.
    """
    cache_key = f"events|{symbol}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached
    tk = yf.Ticker(symbol)
    out: dict = {
        "symbol": symbol,
        "earnings": [],
        "dividends": [],
        "div_ttm": None,
        "div_yield_ttm": None,
    }
    out["earnings"] = _earnings_rows(tk)
    reported = lambda rows: sum(e["actual"] is not None for e in rows)  # noqa: E731
    if reported(out["earnings"]) < 2:
        # A secondary listing has no reporting history of its own (a Xetra
        # line lists only the next date): the company's research line has it.
        # The dates are the company's, not the venue's.
        with contextlib.suppress(Exception):
            line = research_line(symbol)
            rows = _earnings_rows(yf.Ticker(line)) if line else []
            if reported(rows) > reported(out["earnings"]):
                out["earnings"], out["earnings_via"] = rows, line
    try:
        divs = tk.dividends
    except Exception:
        divs = None
    if divs is not None and len(divs):
        for ts, amt in divs.items():
            a = _safe_num(amt)
            if a and a > 0:
                out["dividends"].append({"date": ts.date().isoformat(), "amount": a})
        cut = (datetime.now(UTC) - pd.Timedelta(days=365)).date().isoformat()
        ttm = sum(d["amount"] for d in out["dividends"] if d["date"] > cut)
        last = None
        with contextlib.suppress(Exception):
            last = float(tk.fast_info.last_price)
        out["div_ttm"] = ttm
        out["div_yield_ttm"] = ttm / last if last and last > 0 else None
    # Yahoo's calendar sometimes answers empty for a company that reports
    # (TGT, 2026-11-18) while its dividends come back: an empty calendar is a
    # doubtful answer, kept 10 minutes, so the E flags return on the next
    # open instead of staying away for 6 hours. A fund's empty calendar costs
    # one re-ask every 10 minutes, on a detail path.
    if out["earnings"]:
        _cache_put(cache_key, out, 6 * 3600.0)
    elif out["dividends"]:
        _cache_put(cache_key, out, 600.0)
    return out
