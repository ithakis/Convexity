"""agent.py — the harness around the model: tools, stopping, and the checks on
its answer. The model is a script of turns; Yahoo and the web are stubbed."""

import json
from types import SimpleNamespace as N

import pytest

from convexity import agent, company_text, search
from tests.test_symbol_db import install


@pytest.fixture(autouse=True)
def world(monkeypatch):
    install()
    rows = [
        {"symbol": "NVDA", "name": "NVIDIA", "summary": "Designs graphics chips for data centers.", "delisted": "False"},
        {"symbol": "MSFT", "name": "Microsoft", "summary": "Sells software and runs cloud data centers.", "delisted": "False"},
        {"symbol": "SMSI", "name": "Smith Micro", "summary": "Software for phone carriers.", "delisted": "True"},
        {"symbol": "NOPE.X", "name": "Nope", "summary": "Graphics chips too.", "delisted": "False"},
    ]  # fmt: skip
    company_text.build(rows)
    monkeypatch.setattr(search, "_info", lambda t: {"MSFT": {"freeCashflow": 6e10}, "NVDA": {"freeCashflow": -1e6}}.get(t, {}))  # fmt: skip


def script(monkeypatch, *turns):
    """Each turn is [(tool, arguments), ...]; returns what the model was sent."""
    sent, left = [], list(turns)

    def ask(messages, tools, cancel, stop_at, w):
        sent.append((json.loads(json.dumps(messages)), [t["function"]["name"] for t in tools]))
        turn = left.pop(0) if len(left) > 1 else left[0]
        calls = [
            N(id=str(i), function=N(name=n, arguments=a if isinstance(a, str) else json.dumps(a)))
            for i, (n, a) in enumerate(turn)
        ]
        return N(content="", tool_calls=calls), agent.MODEL

    monkeypatch.setattr(agent, "_ask", ask)
    return sent


def answer(*companies, must_have=()):
    return ("submit_answer", {"companies": [{"ticker": t, "name": n, "why": "fits"} for t, n in companies],
                              "must_have": list(must_have)})  # fmt: skip


LOOK = ("search_descriptions", {"phrases": ["data centers", "graphics chips"]})
FCF = {"field": "fcf", "op": "gt", "value": 0}


def test_descriptions_find_the_company_by_what_it_does():
    assert [h.ticker for h, _ in company_text.find(["graphics chip", "data center"])] == ["NVDA", "MSFT"]  # fmt: skip
    assert company_text.find(["phone carrier"]) == []  # delisted
    assert company_text.find(['"; DROP', "*"]) == []


def test_a_request_goes_through_tools_to_checked_companies(monkeypatch):
    script(monkeypatch, [LOOK], [answer(("NVDA", "NVIDIA"), ("MSFT", "Microsoft"), must_have=[FCF])])  # fmt: skip
    events = []
    got = agent.find("chips with positive free cash flow", events.append)
    assert [c["ticker"] for c in got["cards"]] == ["MSFT"]
    assert got["cards"][0]["values"]["fcf"] == 60000
    assert got["cards"][0]["source"] == "company description"
    assert any("do not fit" in n and "NVIDIA" in n for n in got["notes"])
    parts = [e["part"] for e in events]
    assert parts == sorted(parts) and parts[-1] == 1 and all(e["text"] for e in events)


def test_an_unknown_figure_is_not_a_pass(monkeypatch):
    monkeypatch.setattr(search, "_info", lambda t: {})
    script(monkeypatch, [LOOK], [answer(("MSFT", "Microsoft"), must_have=[FCF])])
    got = agent.find("positive free cash flow")
    assert got["cards"] == [] and "figure unknown" in got["notes"][0]


def test_a_company_no_tool_returned_says_so_and_a_made_up_one_is_left_out(monkeypatch):
    script(monkeypatch, [LOOK], [answer(("AAPL", "Apple"), ("ZZZQ", "Zzyzx Robotics"))])
    got = agent.find("anything")
    assert [(c["ticker"], c["source"]) for c in got["cards"]] == [("AAPL", agent._OWN)]
    assert "Zzyzx Robotics" in got["notes"][0]


def test_the_name_wins_over_a_ticker_of_another_company(monkeypatch):
    script(monkeypatch, [LOOK], [answer(("NVDA", "Microsoft"))])
    assert [c["ticker"] for c in agent.find("anything")["cards"]] == ["MSFT"]


def test_it_is_told_to_stop_when_nothing_is_found(monkeypatch):
    sent = script(monkeypatch, *[[("search_descriptions", {"phrases": ["airliner"]})]] * 3, [answer()])  # fmt: skip
    assert agent.find("passenger aircraft")["cards"] == []
    messages, tools = sent[-1]
    assert len(sent) == 4 and tools == ["submit_answer"] and "Stop searching" in messages[-1]["content"]  # fmt: skip


def test_a_broken_tool_or_call_does_not_end_the_search(monkeypatch):
    def offline(q):
        raise OSError("offline")

    monkeypatch.setattr(agent, "_web", offline)
    sent = script(monkeypatch, [("search_web", {"query": "x"}), ("search_web", "{bad"), ("rm", {}), LOOK],
                  [], [answer(("MSFT", "Microsoft"))])  # fmt: skip
    assert len(agent.find("anything")["cards"]) == 1
    tools = [m["content"] for m in sent[1][0] if m["role"] == "tool"]
    assert "not available" in tools[0] and "not valid JSON" in tools[1] and "no tool" in tools[2]


def test_a_model_that_never_answers_gives_up(monkeypatch):
    sent = script(monkeypatch, [LOOK])
    assert agent.find("anything") is None and len(sent) == agent.MAX_STEPS + 2


def test_finish_now_answers_with_what_it_has(monkeypatch):
    sent = script(monkeypatch, [LOOK], [answer(("MSFT", "Microsoft"))])

    def step(event):
        if "Searching" in event["text"]:
            assert agent.finish("s1")

    out = agent.answer("cloud companies", "s1", step, None)
    assert sent[1][1] == ["submit_answer"] and [c["ticker"] for c in out["results"]] == ["MSFT"]
    assert not agent.finish("s1")  # over


def test_the_plain_search_answers_when_the_agent_gives_up(monkeypatch):
    monkeypatch.setattr(agent, "_ask", lambda *a: None)
    out = agent.answer("microsoft", "s2", lambda e: None, None)
    assert out["results"][0]["ticker"] == "MSFT" and "did not finish" in out["warnings"][0]


def test_a_name_never_becomes_a_similar_looking_company():
    assert agent._named("Microsoft").ticker == "MSFT"
    assert agent._named("Smith Micro").ticker == "SMSI"
    assert agent._named("Micro") is None


def test_the_same_call_is_not_run_twice(monkeypatch):
    ran = []
    monkeypatch.setattr(agent, "_web", lambda q: ran.append(q) or [{"title": "t"}])
    web = ("search_web", {"query": "x"})
    sent = script(monkeypatch, [web], [web], [answer()])
    agent.find("anything")
    assert ran == ["x"] and "already have" in sent[2][0][-1]["content"]


def test_a_web_search_that_refuses_is_not_offered_again(monkeypatch):
    def refuse(req, timeout):
        raise agent.urllib.error.HTTPError(req.full_url, 429, "no", {}, None)

    monkeypatch.setattr(agent, "_web_off_until", 0.0)
    monkeypatch.setattr(agent.urllib.request, "urlopen", refuse)
    sent = script(monkeypatch, [("search_web", {"query": "x"}), LOOK], [answer()])
    agent.find("anything")
    assert "search_web" in sent[0][1] and "search_web" not in sent[1][1]


def test_a_busy_model_hands_the_turn_to_the_backup(monkeypatch):
    class Busy(Exception):
        status_code = 429

    asked = []
    final = [
        N(id="1", function=N(name="submit_answer", arguments='{"companies": [], "must_have": []}'))
    ]

    def create(**kw):
        asked.append(kw["model"])
        if kw["model"] == agent.MODEL:
            raise Busy
        return N(choices=[N(message=N(content="", tool_calls=final))])

    client = N(chat=N(completions=N(create=create)))
    monkeypatch.setattr("convexity.news_sentiment._get_client", lambda: client)
    monkeypatch.setattr(agent.time, "sleep", lambda s: None)
    said = []
    got = agent.find("anything", said.append)
    assert asked == [agent.MODEL, agent.MODEL, agent.BACKUP]
    assert any("busy" in e["text"] for e in said) and "smaller" in got["notes"][-1]


def test_limits_come_from_the_request_not_from_the_model():
    made_up = {"must_have": [{"field": "fcf", "op": "gt", "value": 0}]}
    assert [len(x) for x in agent._limits(made_up, "pure uranium miners")] == [0, 1]
    assert [len(x) for x in agent._limits(made_up, "miners with positive cash flow")] == [1, 0]
    for text, want in (
        ("nuclear companies with positive free cash flow", ["fcf"]),
        ("cybersecurity companies that make a profit", ["net_margin"]),
        ("biotech that does not make a profit yet", []),
    ):
        assert [f["field"] for f in agent._limits({}, text)[0]] == want
    asked, _ = agent._limits({}, "the founder is still the CEO and revenue grows more than 20%")
    assert [(f["field"], f["op"], f["value"]) for f in asked] == [("revenue_growth", "gt", 20.0)]


def test_every_figure_has_words_that_mean_it():
    assert set(agent._MEANT) == set(agent.search.FIELDS)


def test_an_answer_worded_wrong_at_the_end_gets_another_chance(monkeypatch):
    turns = [[("find_tickers", {"names": [f"n{i}"]})] for i in range(agent.MAX_STEPS)]
    script(monkeypatch, *turns, [("submit_answer", {"companies": [], "must_have": []})])
    monkeypatch.setattr(agent, "_DRY", 99)
    assert agent.find("anything") is not None
