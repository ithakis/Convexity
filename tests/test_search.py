"""search.py — rule parser, LLM step, executor. Yahoo and NIM are stubbed;
the symbol pack is the synthetic one from test_symbol_db."""

import pytest

from convexity import news_sentiment as ns
from convexity import search as s
from tests.test_news_sentiment import _HTTPError, _install
from tests.test_symbol_db import install

TEXT = "best tech companies with D/E <.8 and current ratio greater than 1."


@pytest.fixture(autouse=True)
def pack(monkeypatch):
    install()
    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "")
    s._CACHE.clear()
    s._INFO.clear()
    yield


@pytest.fixture()
def yahoo(monkeypatch):
    """Stub Yahoo: yf.screen records its query and returns `quotes`;
    Ticker.info comes from `info`."""
    import yfinance as yf

    st = {"calls": [], "quotes": [], "info": {}}

    def screen(query, size, offset, sortField, sortAsc):
        st["calls"].append({"query": query.to_dict(), "sort": sortField, "asc": sortAsc})
        return {"total": len(st["quotes"]), "quotes": st["quotes"] if offset == 0 else []}

    monkeypatch.setattr(yf, "screen", screen)
    monkeypatch.setattr(
        s, "_yahoo_screen", lambda q, off, sort, asc: yf.screen(q, 250, off, sort, asc)
    )
    monkeypatch.setattr(s, "_info", lambda t: st["info"].get(t, {}))
    return st


def _flat(d):
    """Every [field, value] operand in a screener query dict."""
    op = d["operator"].lower()
    if op in ("and", "or"):
        return [x for o in d["operands"] for x in _flat(o)]
    return [(op, *d["operands"])]


# ------------------------------------------------------------------ rules
def test_the_issue_example_parses_and_sends_yahoo_its_own_units(yahoo):
    q, left = s.parse_rules(TEXT)
    assert q["filters"] == [
        {"field": "de", "op": "lt", "value": 0.8},
        {"field": "current_ratio", "op": "gt", "value": 1.0},
    ]
    assert q["sectors"] == ["Technology"] and left == []
    assert q["rank"] == {"field": "mcap", "dir": "desc", "by": "default"}
    yahoo["quotes"] = [
        {"symbol": t} for t in ("MSF.DE", "SMSI", "TSM", "NVDA", "MSFT", "UNKNOWN.X")
    ]
    yahoo["info"] = {"NVDA": {"debtToEquity": 11.0, "currentRatio": 4.2}}
    out = s.search(TEXT)
    ops = _flat(yahoo["calls"][0]["query"])
    assert ("lt", "totaldebtequity.lasttwelvemonths", 80.0) in ops  # percent on Yahoo's side
    assert ("gt", "currentratio.lasttwelvemonths", 1.0) in ops
    assert ("eq", "sector", "Technology") in ops
    assert yahoo["calls"][0]["sort"] == "intradaymarketcap"
    # home listings once each (MSF.DE -> MSFT, TSM -> 2330.TW), ranked by USD cap
    assert [c["ticker"] for c in out["results"]] == ["NVDA", "MSFT", "2330.TW", "SMSI"]
    assert out["results"][0]["values"] == {"de": 0.11, "current_ratio": 4.2, "perf_52w": None}
    assert any("NVIDIA key" in n for n in out["notes"])


@pytest.mark.parametrize(
    "text, filters",
    [
        ("tech with ROE > 0.2", [{"field": "roe", "op": "gt", "value": 20.0}]),
        ("banks with D/E under 80%", [{"field": "de", "op": "lt", "value": 0.8}]),
        ("market cap over $20B", [{"field": "mcap", "op": "gt", "value": 2e10}]),
        ("P/E at most 15", [{"field": "pe", "op": "lte", "value": 15.0}]),
    ],
)
def test_units_follow_the_field(text, filters):
    assert s.parse_rules(text)[0]["filters"] == filters


def test_an_unsupported_phrase_is_kept_and_warned_about(yahoo):
    out = s.search("tech companies with D/E < 0.8, founded before 1990")
    assert out["query"]["ignored"] == ["founded before 1990"]
    assert {"kind": "ignored", "label": "founded before 1990"} in out["chips"]
    assert any("founded before 1990" in w for w in out["warnings"])


# ------------------------------------------------------------------ offline paths
def test_names_and_categories_never_call_yahoo(yahoo):
    assert s.search("microsft")["results"][0]["ticker"] == "MSFT"
    out = s.search("european banks")
    assert [c["ticker"] for c in out["results"]] == ["HSBA.L", "ACA.PA", "DBK.DE"]
    assert {"kind": "regions", "label": "Region: Europe"} in out["chips"]
    # A company shows its most traded listing (GMAB), its home and country
    # kept; GE9.DE trades too little to list. A typed ticker stays as typed.
    gmab = s.search("genmab")["results"][0]
    assert (gmab["ticker"], gmab["exchange_name"], gmab["region"]) == ("GMAB", "NYSE", "dk")
    assert [a["ticker"] for a in gmab["alternates"]] == ["GMAB.CO"]
    assert s.search("GMAB.CO")["results"][0]["ticker"] == "GMAB.CO"
    assert yahoo["calls"] == []


def test_regions_apply_to_the_home_listing(yahoo):
    # Yahoo's region filter matches MSF.DE (a German line of Microsoft); the
    # company is American, so a European screen drops it.
    yahoo["quotes"] = [{"symbol": "MSF.DE"}, {"symbol": "DBK.DE"}]
    out = s.search("european companies with P/E under 30")
    assert [c["ticker"] for c in out["results"]] == ["DBK.DE"]


def test_paging_reuses_the_cached_result(yahoo):
    out = s.search("tech companies")
    assert out["total"] >= 5 and len(out["results"]) == 5
    nxt = s.search("tech companies", offset=5)
    assert nxt["offset"] == 5 and {c["ticker"] for c in nxt["results"]}.isdisjoint(
        c["ticker"] for c in out["results"]
    )


# ------------------------------------------------------------------ chip edits
def test_an_edited_query_is_validated_and_runs_without_the_llm(yahoo, monkeypatch):
    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "k")
    monkeypatch.setattr(s, "parse_llm", lambda *a: pytest.fail("LLM called for a chip edit"))
    q = {
        "text": "x",
        "kind": "screen",
        "filters": [
            {"field": "pe", "op": "lt", "value": 30},
            {"field": "founded", "op": "lt", "value": 1990},
            {"field": "pe", "op": "drop table", "value": 1},
            {"field": "pe", "op": "gt", "value": float("nan")},
        ],
        "sectors": ["Technology", "Crypto"],
        "rank": {"field": "roe", "dir": "desc", "by": "ai"},
    }
    out = s.search(query=q)
    assert out["query"]["filters"] == [{"field": "pe", "op": "lt", "value": 30.0}]
    assert out["query"]["sectors"] == ["Technology"] and "Crypto" in out["query"]["ignored"]
    assert len(out["query"]["ignored"]) == 4
    assert yahoo["calls"][0]["sort"] == "returnonequity.lasttwelvemonths"


# ------------------------------------------------------------------ the AI step
def _ai(monkeypatch, reply):
    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "k")
    calls = []

    def fake(system, user, lens, cancel=None, **kw):
        calls.append(kw)
        return reply

    monkeypatch.setattr(ns, "_nvidia_call", fake)
    # One model: these tests count readings; the hedge has its own tests.
    monkeypatch.setattr(s, "_CAREFUL_MODEL", ns.active_model())
    return calls


def _hedge(monkeypatch, careful_s, careful_reply, fast_reply):
    import time as _t

    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "k")
    monkeypatch.setattr(s, "_CAREFUL_MODEL", "nim/careful")
    monkeypatch.setattr(s, "_CAREFUL_WAIT_S", 0.3)
    monkeypatch.setattr(ns, "active_model", lambda: "nim/fast")
    asked = []

    def fake(system, user, lens, cancel=None, model=None, **kw):
        asked.append(model)
        if model == "nim/careful":
            _t.sleep(careful_s)
            return careful_reply
        return fast_reply

    monkeypatch.setattr(ns, "_nvidia_call", fake)
    return asked


def test_hedge_prefers_the_careful_reading_when_it_is_in_time(monkeypatch):
    asked = _hedge(monkeypatch, 0.05, {"who": "careful"}, {"who": "fast"})
    assert s._hedged_call(ns, Exception, "u") == {"who": "careful"}
    assert sorted(asked) == ["nim/careful", "nim/fast"]


def test_hedge_falls_back_to_the_fast_reading_when_careful_is_slow(monkeypatch):
    _hedge(monkeypatch, 1.0, {"who": "careful"}, {"who": "fast"})
    assert s._hedged_call(ns, Exception, "u") == {"who": "fast"}


def test_hedge_waits_for_careful_when_fast_fails(monkeypatch):
    _hedge(monkeypatch, 0.6, {"who": "careful"}, None)
    assert s._hedged_call(ns, Exception, "u") == {"who": "careful"}


def test_rules_first_no_llm_for_a_plain_name_or_a_full_parse(monkeypatch, yahoo):
    calls = _ai(monkeypatch, None)
    s.search("microsoft")
    s.search("european banks")
    assert calls == []


def test_a_theme_goes_to_the_llm_and_its_picks_are_verified(monkeypatch, yahoo):
    reply = {
        "kind": "theme",
        "filters": [],
        "sectors": [],
        "industries": ["Drug Manufacturers—General"],
        "regions": [],
        "types": [],
        "rank": {"field": "mcap", "dir": "desc", "why": ""},
        "picks": [
            {"ticker": "LLY", "name": "Eli Lilly", "why": "Antibodies"},
            {"ticker": "GMAB", "name": "Genmab", "why": "Antibody platform"},
            {"ticker": "ZZZZ", "name": "Made Up Pharma", "why": "hallucinated"},
            {"ticker": "MSFT", "name": "Microsoft", "why": "off theme"},  # Software
        ],
        "ignored": [],
    }
    calls = _ai(monkeypatch, reply)
    out = s.search("antibody drug makers")
    eu = s.search("", query={**out["query"], "regions": ["dk"]})  # a chip edit: home region
    assert [c["ticker"] for c in eu["results"]] == ["GMAB"]  # a Danish company, its US line
    assert calls and calls[0]["record"] is False and calls[0]["tag"] == "search"
    assert "de" in str(calls[0]["schema"])  # the field enum is the registry
    assert out["query"]["engine"] == "ai" and out["query"]["kind"] == "theme"
    assert [(c["ticker"], c["why"]) for c in out["results"]] == [
        ("LLY", "Antibodies"),
        ("GMAB", "Antibody platform"),  # shown as its most traded listing
    ]
    assert any("1 AI-named company not found" in w for w in out["warnings"])
    assert any("outside the theme's sectors and industries: MSFT" in w for w in out["warnings"])


def test_best_lets_the_llm_choose_the_ranking(monkeypatch, yahoo):
    q, _ = s.parse_rules(TEXT)
    reply = {
        **q,
        "rank": {"field": "roe", "dir": "desc", "why": "profitability"},
        "picks": [],
        "kind": "screen",
    }
    _ai(monkeypatch, reply)
    out = s.search(TEXT)
    assert out["query"]["rank"] == {
        "field": "roe",
        "dir": "desc",
        "by": "ai",
        "why": "profitability",
    }
    rank = next(c for c in out["chips"] if c["kind"] == "rank")
    assert rank["label"] == "Rank: ROE" and rank["ai"] and rank["title"].startswith("profitability")
    assert not any("Ranked" in n for n in out["notes"])  # the chip says it
    assert yahoo["calls"][0]["sort"] == "returnonequity.lasttwelvemonths"


def test_a_failed_llm_falls_back_to_the_rules(monkeypatch, yahoo):
    _ai(monkeypatch, None)
    out = s.search("tech companies with D/E < 0.8, founded before 1990")
    assert out["query"]["engine"] == "rules" and "founded before 1990" in out["query"]["ignored"]
    assert any("AI step failed" in n for n in out["notes"])


def test_search_calls_never_touch_the_news_llm_banner(monkeypatch):
    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "k")
    _install(monkeypatch, [_HTTPError(401)])
    before = ns.llm_status()
    assert (
        ns._nvidia_call("s", "u", (), schema={"type": "object"}, record=False, tag="search") is None
    )
    assert ns.llm_status() == before


# ------------------------------------------------------------------ the route
def test_api_search_round_trip(yahoo):
    import http.server
    import json
    import threading
    import urllib.request

    from convexity import server

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{httpd.server_address[1]}/api/search"

    def post(body):
        req = urllib.request.Request(
            url, json.dumps(body).encode(), {"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read())

    try:
        assert post({"q": "microsft"})["results"][0]["ticker"] == "MSFT"
        edited = post({"q": "european banks"})["query"]
        edited["regions"] = ["fr"]
        assert [c["ticker"] for c in post({"query": edited})["results"]] == ["ACA.PA"]
    finally:
        httpd.shutdown()
        httpd.server_close()


# ------------------------------------------------------------------ review fixes
@pytest.mark.parametrize("text", ["deutsche bank", "jp morgan chase"])
def test_a_company_name_with_category_words_is_a_name_search(yahoo, text):
    out = s.search(text)
    assert out["query"]["kind"] == "name" and yahoo["calls"] == []
    assert out["results"][0]["ticker"] in ("DBK.DE", "JPM")


@pytest.mark.parametrize(
    "text, value",
    [
        ("tech with ROE > 1", 1.0),
        ("tech with ROE > 0.15", 15.0),
        ("banks with dividend yield > 0.5", 0.5),
    ],
)
def test_fractions_become_percent_only_where_that_is_meant(text, value):
    assert s.parse_rules(text)[0]["filters"][0]["value"] == pytest.approx(value)


def test_ai_is_skipped_while_nim_is_rate_limited(monkeypatch, yahoo):
    import time

    calls = _ai(monkeypatch, {"kind": "screen"})
    monkeypatch.setattr(ns, "_nv_rate_limit_until", time.time() + 60)
    out = s.search("tech companies founded before 1990")
    assert calls == [] and "founded before 1990" in out["query"]["ignored"]


def test_an_ai_theme_carries_no_forced_rank(monkeypatch, yahoo):
    reply = {"kind": "theme", "filters": [], "sectors": [], "industries": [], "regions": [],
             "types": [], "rank": {"field": "roe", "dir": "desc", "why": "x"},
             "picks": [{"ticker": "LLY", "name": "Eli Lilly", "why": "Antibodies"}], "ignored": []}  # fmt: skip
    _ai(monkeypatch, reply)
    out = s.search("antibody drug makers")
    assert out["query"]["rank"] is None and not any(c["kind"] == "rank" for c in out["chips"])


def test_an_oversized_or_non_finite_edit_is_capped():
    q = s.validate({"filters": [{"field": "pe", "op": "lt", "value": float("inf")}] * 100})
    assert q["filters"] == [] and len(q["ignored"]) <= 50


def test_name_results_drop_far_weaker_matches(yahoo):
    assert [c["ticker"] for c in s.search("microsoft")["results"]] == ["MSFT"]


# ------------------------------------------------------------------ pasted lists
def test_a_pasted_list_resolves_each_part_and_names_the_misses(yahoo):
    out = s.search("GMAB, microsft\nZZZZ")
    assert out["query"]["kind"] == "list" and out["query"]["engine"] == "rules"
    # An exact ticker keeps that listing (GMAB, not the home GMAB.CO).
    assert [c["ticker"] for c in out["results"]] == ["GMAB", "MSFT"]
    assert out["warnings"] == ["Not found: ZZZZ."]
    assert yahoo["calls"] == []


def test_criteria_with_commas_are_not_a_list(yahoo):
    assert s.parse("tech companies with D/E < 0.8, current ratio > 1")["kind"] == "screen"


def test_tickers_separated_by_spaces_are_a_list(yahoo):
    out = s.search("GMAB MSFT")
    assert out["query"]["kind"] == "list"
    assert [c["ticker"] for c in out["results"]] == ["GMAB", "MSFT"]


@pytest.mark.parametrize("text", ["GMAB ZZZZ", "US REITS", "gmab msft", "GMAB, MSFT ZZZZ"])
def test_a_space_list_needs_every_token_to_be_an_exact_upper_case_ticker(text):
    assert s._ticker_run(text) is None


def test_a_two_word_description_goes_to_the_llm(monkeypatch, yahoo):
    """'cybersecurity companies' best-matched 'The TJX Companies' (79.5) and
    was shown as a name search: two words that match no name well are a
    description. A real two-word name still never calls the model."""
    calls = _ai(monkeypatch, None)
    s.parse("microsoft corporation")
    s.parse("genmb")
    assert calls == []
    s.parse("cybersecurity companies")
    assert len(calls) == 1


# ------------------------------------------------------------------ screener session
def test_the_own_session_remints_a_stale_crumb(monkeypatch):
    """A 401 on the search's own session mints a new cookie + crumb and retries."""
    from yfinance import EquityQuery as Q
    from yfinance import _http

    class Resp:
        def __init__(self, code, text="", data=None):
            self.status_code, self.text, self._data = code, text, data

        def json(self):
            return self._data

        def raise_for_status(self):
            assert self.status_code == 200

    log = []

    class Sess:
        def get(self, url, **kw):
            log.append(url)
            return Resp(200, f"crumb{len(log)}")

        def post(self, url, params, data, headers, timeout):
            log.append(params["crumb"])
            assert "Banks—Regional".encode() in data  # raw UTF-8, never \\u2014
            if params["crumb"] == "stale":
                return Resp(401)
            return Resp(200, data={"finance": {"result": [{"total": 1, "quotes": []}]}})

    monkeypatch.setattr(_http, "new_session", Sess)
    monkeypatch.setattr(s.time, "sleep", lambda _s: None)
    monkeypatch.setitem(s._SESSION, "s", Sess())
    monkeypatch.setitem(s._SESSION, "crumb", "stale")
    out = s._yahoo_screen(Q("eq", ["industry", "Banks—Regional"]), 0, "intradaymarketcap", False)
    assert out["total"] == 1 and log[0] == "stale" and "getcrumb" in log[2]
    assert s._SESSION["crumb"] not in (None, "stale")


def test_a_refused_own_session_falls_back_to_yfinance(yahoo, monkeypatch):
    def refused(*a):
        raise RuntimeError("no crumb")

    monkeypatch.setattr(s, "_yahoo_screen", refused)
    yahoo["quotes"] = [{"symbol": "MSFT"}]
    out = s.search("tech companies with D/E < 0.8")
    assert [c["ticker"] for c in out["results"]] == ["MSFT"] and not out["warnings"]


def test_a_ratio_ranking_skips_microcaps_unless_asked(yahoo):
    # Yahoo sorts by ROE: the microcap first. Without a cap filter of the
    # user's own, the ranking is among companies above $1B (pack USD caps).
    yahoo["quotes"] = [{"symbol": t} for t in ("SMSI", "MSFT", "NVDA", "AAPL", "GOOGL", "2330.TW")]
    q = {**s.empty("x"), "kind": "screen", "sectors": ["Technology"],
         "filters": [{"field": "de", "op": "lt", "value": 1.0}],
         "rank": {"field": "roe", "dir": "desc", "by": "ai"}}  # fmt: skip
    out = s.search("", query=q)
    assert [c["ticker"] for c in out["results"]] == ["MSFT", "NVDA", "AAPL", "GOOGL", "2330.TW"]
    tip = lambda o: next(c for c in o["chips"] if c["kind"] == "rank")["title"]  # noqa: E731
    assert "above $1B" in tip(out)
    q["filters"].append({"field": "mcap", "op": "gt", "value": 1e6})
    assert "above $1B" not in tip(s.search("", query=q))


def test_a_lowest_first_ranking_excludes_negative_values(yahoo):
    q = {**s.empty("x"), "kind": "screen", "sectors": ["Technology"],
         "rank": {"field": "de", "dir": "asc", "by": "ai"}}  # fmt: skip
    s.search("", query=q)
    ops = _flat(yahoo["calls"][0]["query"])
    assert ("gte", "totaldebtequity.lasttwelvemonths", 0) in ops


# ------------------------------------------------------------------ smarter reading
def test_size_exchange_and_vague_amounts_parse_without_the_ai(monkeypatch, yahoo):
    """The query that went wrong live: "big" is a market-cap ranking, Nasdaq an
    exchange (not Region US), and "small leverage" a moderate filter."""
    calls = _ai(monkeypatch, None)
    q, left = s.parse_rules("big tech in nasdaq with small relative small leverage")
    assert left == [] and q["sectors"] == ["Technology"] and q["exchanges"] == ["Nasdaq"]
    assert q["filters"] == [{"field": "de", "op": "lt", "value": 0.5}]
    assert q["rank"] == {"field": "mcap", "dir": "desc", "by": "rules"} and not q["regions"]
    out = s.search("big tech in nasdaq with small relative small leverage")
    assert calls == [] and {"kind": "exchange", "label": "Exchange: Nasdaq"} in out["chips"]
    ops = _flat(yahoo["calls"][0]["query"])
    assert ("eq", "exchange", "NMS") in ops or any(o[1:] == ("exchange", "NMS") for o in ops)


@pytest.mark.parametrize(
    "text, rank",
    [
        ("tech with small leverage", None),  # a constraint, not the ranking
        ("tech with the lowest leverage", "de"),  # an extreme was asked for
        ("large tech with small leverage", "mcap"),  # size wins
    ],
)
def test_the_ai_ranking_is_kept_sane(monkeypatch, yahoo, text, rank):
    reply = {**s.empty(), "kind": "screen", "sectors": ["Technology"],
             "filters": [{"field": "de", "op": "lt", "value": 0.5}],
             "rank": {"field": "de", "dir": "asc", "why": "low leverage"}}  # fmt: skip
    _ai(monkeypatch, reply)
    q = s.parse_llm(text, s.empty(text))
    assert (q["rank"] or {}).get("field") == rank


@pytest.mark.parametrize(
    "text, industries",
    [
        ("uranium miners", ["Uranium"]),
        (
            "european banks and semiconductors",
            ["Banks—Diversified", "Banks—Regional", "Semiconductors"],
        ),
    ],
)
def test_an_exact_industry_is_not_widened_by_a_generic_word(text, industries):
    assert sorted(s.parse_rules(text)[0]["industries"]) == industries


def test_a_return_ranking_needs_a_profit(yahoo):
    q = {**s.empty("x"), "kind": "screen", "sectors": ["Technology"],
         "rank": {"field": "roe", "dir": "desc", "by": "ai"}}  # fmt: skip
    s.search("", query=q)
    assert ("gt", "netincomemargin.lasttwelvemonths", 0) in _flat(yahoo["calls"][0]["query"])


# Fund lines and a namesake, for pasted lists of share classes and short names.
_FUNDS = [
    ["QQQM", "Invesco NASDAQ 100 ETF", "etf", "NGM", "us", None, None, None, None, 901, 1],
    ["EQAC.SW", "Invesco EQQQ NASDAQ-100 UCITS ETF Acc", "etf", "EBS", "ch", None, None, None, None, 902, 1],
    ["EQQS.L", "Invesco NASDAQ-100 Swap UCITS ETF Acc", "etf", "LSE", "gb", None, None, None, None, 903, 1],
    ["EQQQ.L", "Invesco EQQQ NASDAQ-100 UCITS ETF", "etf", "LSE", "gb", None, None, None, None, 904, 1],
    ["HSPX.L", "HSBC S&P 500 UCITS ETF", "etf", "LSE", "gb", None, None, None, None, 905, 1],
    ["HSPA.L", "HSBC S&P 500 UCITS ETF USD (Acc)", "etf", "LSE", "gb", None, None, None, None, 906, 1],
    ["HSPC.SW", "HSBC S&P 500 UCITS ETF CHF Hedged (Acc)", "etf", "EBS", "ch", None, None, None, None, 907, 1],
    ["SPY", "SPDR S&P 500 ETF Trust", "etf", "PCX", "us", None, None, None, None, 908, 1],
    ["SPPE.DE", "SPDR S&P 500 UCITS ETF", "etf", "GER", "de", None, None, None, None, 909, 1],
    ["5425.TWO", "Taiwan Semiconductor Co., Ltd.", "stock", "TWO", "tw", "Technology", "Semiconductors", 8e8, None, 910, 1],
    ["AVGO", "Broadcom Inc.", "stock", "NMS", "us", "Technology", "Semiconductors", 1.2e12, None, 911, 1],
]  # fmt: skip


@pytest.fixture()
def funds():
    from tests.test_symbol_db import ROWS

    install(ROWS + _FUNDS)


def _tickers(text):
    out = s.search(text)
    assert out["query"]["kind"] == "list", out["query"]
    return [c["ticker"] for c in out["results"]], out["warnings"]


def test_a_long_paste_resolves_every_part(funds, yahoo):
    """Two six-word fund names used to fail the old five-words-a-part rule, and
    the rule parser then read Nasdaq / ETF / Taiwan / Technology as a screen."""
    text = ("Invesco NASDAQ 100 Acc UCITS ETF, NVIDIA, HSBC S&P 500 Dist UCITS ETF, Apple, "
            "Alphabet (Class A), Taiwan Semiconductor, Broadcom")  # fmt: skip
    # TSMC, not the $0.8B "Taiwan Semiconductor Co." (here its home line: the
    # test pack has no ADR volume to prefer TSM).
    assert _tickers(text) == (["EQAC.SW", "NVDA", "HSPX.L", "AAPL", "GOOGL", "2330.TW", "AVGO"], [])


@pytest.mark.parametrize(
    "text, want",
    [
        ("HSBC S&P 500 Acc\nHSBC S&P 500 Dist", ["HSPA.L", "HSPX.L"]),  # newline; share class
        ("SPDR S&P 500 ETF; SPDR S&P 500 UCITS ETF", ["SPY", "SPPE.DE"]),  # UCITS only if typed
        ("Apple Inc., Microsoft", ["AAPL", "MSFT"]),  # a legal form is not a part
        ("Berkshire Hathaway Class B, NVDA", ["BRK-B", "NVDA"]),
        ("LSE:HSPX, NASDAQ:MSFT", ["HSPX.L", "MSFT"]),  # exchange prefixes keep the listing
        ("NVDA, MSFT, nvda, ,", ["NVDA", "MSFT"]),  # repeats and empty parts
        ("S&P Global Inc., NVDA", ["NVDA"]),  # "&" is a name, not a filter: still a list
    ],
)
def test_pasted_list_edge_cases(funds, yahoo, text, want):
    got, _ = _tickers(text)
    assert [t for t in got if t in want] == want


def test_category_words_alone_stay_a_screen(funds, yahoo):
    assert s.parse("semiconductors, banks")["kind"] == "screen"


def test_a_long_paste_is_not_cut_at_300_characters(funds, yahoo):
    text = ", ".join(["Apple Inc"] * 40 + ["Broadcom"])
    assert len(text) > 300 and _tickers(text)[0] == ["AAPL", "AVGO"]


# Review findings (2026-10-19): guesses, ticker forms, thin fund lines, themes.
_MORE = [
    ["GOOG", "Alphabet Inc.", "stock", "NMS", "us", None, None, 2e12, None, 6, 0],
    ["VWCE.DE", "Vanguard FTSE All-World UCITS ETF USD Accumulation", "etf", "GER", "de", None, None, None, 5e7, 920, 0],
    ["VWCE.AS", "Vanguard FTSE All-World UCITS ETF USD Accumulation", "etf", "AMS", "nl", None, None, None, 3e6, 920, 0],
    ["WCFRX", "Virtus Westchester Credit Event Fd A", "fund", "NAS", "us", None, None, None, None, 921, 1],
    ["CSPXCO.CL", "ISHARES CORE S&P 500 UCITS ETF", "etf", "BVC", "co", None, None, None, 3e5, 922, 1],
    ["CSPX.L", "iShares Core S&P 500 UCITS ETF USD (Acc)", "etf", "LSE", "gb", None, None, None, 8e7, 923, 1],
    ["IVV", "iShares Core S&P 500 ETF", "etf", "PCX", "us", None, None, None, 5e9, 924, 1],
    ["9988.HK", "Alibaba Group Holding Limited", "stock", "HKG", "hk", None, None, 3e11, None, 925, 1],
    ["3041.TW", "ALi Corporation", "stock", "TAI", "tw", None, None, 1e8, None, 926, 1],
    ["ARB1", "Alpha Robotics Inc.", "stock", "NMS", "us", None, None, 2e8, None, 927, 1],
    ["ARB2", "Beta Robotics Inc.", "stock", "NMS", "us", None, None, 3e8, None, 928, 1],
]  # fmt: skip


@pytest.fixture()
def more():
    from tests.test_symbol_db import ROWS

    install(ROWS + _FUNDS + _MORE)


def _list(text):
    out = s.search(text)
    assert out["query"]["kind"] == "list", out["query"]
    return out


def test_parts_split_tabs_strip_weights_and_keep_legal_forms(more):
    assert s._parts("Apple\tMicrosoft") == ["Apple", "Microsoft"]  # an Excel row
    assert s._parts("Apple 25%, NVDA, 30, $1200, AAPL 100") == ["Apple", "NVDA", "AAPL"]
    assert s._parts("HSBC S&P 500, FTSE 100") == ["HSBC S&P 500", "FTSE 100"]  # names keep numbers
    assert s._parts("Nestle, S.A., Eni, S.p.A., Volvo, AB, KKR, L.P.") == [
        "Nestle, S.A.", "Eni, S.p.A.", "Volvo, AB", "KKR, L.P."]  # fmt: skip
    assert s._parts("NVDA, SE") == ["NVDA", "SE"]  # after a ticker, SE is Sea Ltd
    # A spreadsheet's header row is not three companies (it found Ticketplus).
    assert s._parts("Ticker\tName\tWeight (%)\nAAPL\tApple Inc\t10") == ["AAPL", "Apple Inc"]


def test_every_card_says_how_it_matched(more):
    out = _list("AAPL, Microsoft, Robotics")
    got = [(c["ticker"], c["match"], c["query"]) for c in out["results"]]
    # Two companies tie on "robotics": the best is shown, as a guess.
    assert got[:2] == [("AAPL", "exact", "AAPL"), ("MSFT", "hit", "Microsoft")]
    assert got[2][1:] == ("guess", "Robotics") and got[2][0] in ("ARB1", "ARB2")


def test_ticker_forms_brokers_and_spreadsheets_write(more):
    text = "GE9 IBIS, BRK.B, AAPL US Equity, MSF GY Equity, Microsoft Corporation (MSFT), Nvidia (NVDA)"
    got = [(c["ticker"], c["match"]) for c in _list(text)["results"]]
    assert got == [("GE9.DE", "exact"), ("BRK-B", "exact"), ("AAPL", "exact"), ("MSF.DE", "exact"),
                   ("MSFT", "exact"), ("NVDA", "exact")]  # fmt: skip
    # The ticker in brackets belongs to another company: the name decides.
    assert [c["ticker"] for c in _list("BRK/B, Apple Inc. (NVDA)")["results"]] == ["BRK-B", "AAPL"]
    # Typed in lower case too (it found a BRK.B option-income fund).
    assert [(c["ticker"], c["match"]) for c in _list("brk.b, aapl")["results"]] == [
        ("BRK-B", "exact"), ("AAPL", "exact")]  # fmt: skip


def test_a_bare_european_etf_ticker_is_its_liquid_line_never_initials(more):
    out = _list("VWCE, AAPL")["results"][0]
    assert (out["ticker"], out["match"]) == ("VWCE.DE", "hit")
    from tests.test_symbol_db import ROWS

    install(ROWS + _MORE[3:4])
    out = _list("VWCE, AAPL")["results"][0]
    assert (out["ticker"], out["match"]) == ("WCFRX", "guess")  # its initials only


def test_a_thin_fund_line_named_exactly_loses_to_the_liquid_one(more):
    assert _tickers("iShares Core S&P 500 UCITS ETF, AAPL")[0] == ["CSPX.L", "AAPL"]


def test_share_classes_duplicates_and_csv_rows(more):
    out = _list("Alphabet Class A, Alphabet Class C, Google")
    assert [c["ticker"] for c in out["results"]] == ["GOOGL", "GOOG"]
    assert out["warnings"] == ['"Alphabet Class A" and "Google" are both GOOGL: shown once.']
    out = _list("Apple Inc.,AAPL,100")  # a name and its own ticker: one card, no warning
    assert [(c["ticker"], c["match"]) for c in out["results"]] == [("AAPL", "exact")]
    assert out["warnings"] == []
    # The row's ticker is another listing of the named company: that listing.
    out = _list("Genmab, GE9 IBIS, Microsoft")
    assert [c["ticker"] for c in out["results"]] == ["GE9.DE", "MSFT"] and out["warnings"] == []
    # Unless the name asks for a share class: then both, as typed.
    assert [c["ticker"] for c in _list("GOOGL, Alphabet Class C")["results"]] == ["GOOGL", "GOOG"]


def test_a_short_name_is_not_a_prefix_of_a_giant(more):
    assert _tickers("Ali, Apple")[0] == ["3041.TW", "AAPL"]  # ALi, not Alibaba


@pytest.mark.parametrize(
    "text",
    ["large caps, Europe", "robotics, automation widgets, Apple", "chip makers, cloud providers"],
)
def test_themes_with_commas_are_not_lists(more, text):
    assert s.parse(text)["kind"] != "list"


def test_a_long_paste_says_what_it_left_out(more):
    out = _list(", ".join(["AAPL", "MSFT"] * 30))
    assert out["warnings"][0] == "Searched the first 50 of 60 names."


def test_yahoo_gets_a_ticker_only_for_a_ticker_and_the_list_has_a_deadline(more, monkeypatch):
    import time as _t

    asked = []

    def lookup(q, **k):
        asked.append(q)
        _t.sleep(0.5 if q == "SLOWCO" else 0)
        return []

    monkeypatch.setattr(s.sdb, "yahoo_lookup", lookup)
    monkeypatch.setattr(s, "_LIST_DEADLINE_S", 0.2)
    out = _list("AAPL, MSFT, Zqxv Widgets, SLOWCO")
    assert "ZQXV WIDGETS" not in asked and "Zqxv Widgets" in asked
    assert out["warnings"][-1] == "Out of time before: SLOWCO. Search them again."


def test_an_isin_asks_yahoo_search(more, monkeypatch):
    monkeypatch.setattr(s, "_isin_symbols", lambda isin: ["AAPL"] if isin == "US0378331005" else [])
    out = _list("US0378331005, NVDA, IE00B5BMR087")
    assert [c["ticker"] for c in out["results"]] == ["AAPL", "NVDA"]
    assert out["warnings"] == ["Not found: IE00B5BMR087."]


# ------------------------------------------------------- names at once
def test_typing_finds_names_without_yahoo_or_the_ai(monkeypatch):
    def network(*a, **k):
        raise AssertionError("typing must stay on this computer")

    monkeypatch.setattr(s, "_info", network)
    monkeypatch.setattr(s, "parse_llm", network)
    monkeypatch.setattr(s.sdb, "yahoo_lookup", network)
    monkeypatch.setattr(ns, "NVIDIA_API_KEY", "k")
    out = s.suggest("microsoft")
    assert out["mode"] == "name" and out["results"][0]["ticker"] == "MSFT"
    assert s.suggest("tech with D/E < 0.8") == {"mode": "screen", "results": []}
    assert s.suggest("AAPL, MSFT, NVDA")["mode"] == "list"
    assert s.suggest("companies whose founder is still in charge") == {"mode": "ask", "results": []}
    assert s.suggest("")["results"] == []


def test_figures_can_come_after_the_names(yahoo):
    yahoo["info"] = {"MSFT": {"52WeekChange": 0.1, "debtToEquity": 30.0}}
    first = s.search("microsoft", figures=False)
    assert first["results"][0]["ticker"] == "MSFT" and first["results"][0]["values"] == {}
    q = {**first["query"], "filters": [{"field": "de", "op": "lt", "value": 1}]}
    got = s.fill(q, ["MSFT", "NOT-A-TICKER", 5])["values"]
    assert list(got) == ["MSFT"] and got["MSFT"]["de"] == 0.3
    assert got["MSFT"]["perf_52w"] is not None


def test_a_failed_figure_lookup_is_asked_again(monkeypatch):
    import yfinance as yf

    def down(t):
        raise OSError("offline")

    monkeypatch.setattr(yf, "Ticker", down)
    assert s._info("MSFT") == {}
    monkeypatch.setattr(yf, "Ticker", lambda t: type("T", (), {"info": {"debtToEquity": 30.0}}))
    assert s._info("MSFT") == {"debtToEquity": 30.0}
