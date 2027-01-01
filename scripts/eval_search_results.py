"""Live check of which companies the search *returns* (eval_search.py checks
only how a request is read). Twenty questions in plain words, each with
companies a good answer must contain and companies that prove it went wrong.

A question with a number in it ("positive free cash flow") is checked against
Yahoo's figures at run time, for the results and for the expected companies
alike, so the answer key does not go stale when a figure changes. Any listing
of a company counts as the company. An unexpected name is not an error by
itself: it is printed, for a person to judge.

Needs NVIDIA_API_KEY in the environment (CLAUDE.md §3) and a temp
CONVEXITY_HOME with the symbol pack installed:

    CONVEXITY_HOME=<temp home> NVIDIA_API_KEY=... uv run python scripts/eval_search_results.py [--agent] [words in a question | words in another]

With --agent the search agent (agent.py) answers instead of the plain search,
with a pause between questions: NVIDIA's free service began to refuse calls
after about eight in a row, which no person searching would reach.
"""

import sys
import time

import yfinance as yf

from convexity import agent
from convexity import search as s
from convexity import symbol_db as sdb

PAUSE_S = 20
SHOWN = 15  # results a person would look through
ENOUGH = 0.6  # share of the expected companies a pass needs

FCF = ("freeCashflow", 0.0)
GROWTH_20 = ("revenueGrowth", 0.20)
GROWTH_10 = ("revenueGrowth", 0.10)
PROFIT = ("profitMargins", 0.0)
MARGIN_25 = ("profitMargins", 0.25)

# question, expected, wrong, figures each company must beat
CASES = [
    ("companies that cool AI data centers", "VRT MOD NVT SU.PA TT JCI 3017.TW", "KELYA LEN", ()),
    ("who supplies Nvidia", "TSM 000660.KS MU AMKR 2317.TW", "AMD", ()),
    ("nuclear companies that could power data centers, with positive free cash flow",
     "CEG VST TLN GEV CCJ BWXT PEG", "", (FCF,)),
    ("companies where the founder is still the CEO and revenue grows more than 20%",
     "NVDA META DASH CRWD DDOG NET DUOL PLTR AXON", "AAPL MSFT", (GROWTH_20,)),
    ("European companies like ASML", "ASM.AS BESI.AS AIXA.DE SMHN.DE VACN.SW", "AMAT LRCX", ()),
    ("companies making GLP-1 weight loss drugs", "LLY NVO VKTX ZEAL.CO", "DXCM", ()),
    ("companies that own music rights", "UMG.AS WMG RSVR 6758.T", "SPOT", ()),
    ("pure uranium miners", "CCJ NXE UEC DNN", "VST CEG", ()),
    ("companies building humanoid robots", "TSLA 005380.KS 9880.HK 9868.HK", "ISRG", ()),
    ("operators of toll roads and airports", "DG.PA FER TCL.AX AENA.MC FRA.DE", "DAL", ()),
    ("defense companies outside the US", "RHM.DE BA.L HO.PA LDO.MI SAAB-B.ST", "LMT RTX NOC", ()),
    ("European luxury houses", "MC.PA RMS.PA CFR.SW KER.PA MONC.MI", "TPR RL", ()),
    ("who benefits most if the copper price rises", "FCX SCCO ANTO.L FM.TO IVN.TO", "NEM", ()),
    ("cybersecurity companies that make a profit", "PANW FTNT CHKP QLYS", "", (PROFIT,)),
    ("container shipping lines", "MAERSK-B.CO HLAG.DE ZIM 2603.TW 2609.TW", "FDX UPS", ()),
    ("quantum computing pure plays", "IONQ RGTI QBTS QUBT", "IBM GOOGL", ()),
    ("Japanese makers of factory robots", "6954.T 6506.T", "ABBN.SW ROK", ()),
    ("chip designers that own no factories", "NVDA AMD QCOM AVGO MRVL 2454.TW", "INTC TSM MU TXN", ()),
    ("compnaies that make eletric car chargers", "CHPT EVGO BLNK WBX", "", ()),
    ("US software with net margin above 25% and revenue growth above 10%", "MSFT", "",
     (MARGIN_25, GROWTH_10)),
]  # fmt: skip


def figures_ok(ticker: str, figures, memo: dict) -> bool | None:
    """True or False against Yahoo; None when a figure is unknown."""
    if not figures:
        return True
    if ticker not in memo:
        try:
            memo[ticker] = yf.Ticker(ticker).info or {}
        except Exception as e:
            print(f"       (no figures for {ticker}: {type(e).__name__})")
            memo[ticker] = {}
    got = [(memo[ticker].get(field), limit) for field, limit in figures]
    if any(v is not None and v <= limit for v, limit in got):
        return False
    return None if any(v is None for v, _ in got) else True


def groups(tickers: str) -> dict[int, str]:
    out = {}
    for t in tickers.split():
        h = sdb.get(t)
        if h is None:
            print(f"       (answer key: {t} is not in the symbol pack)")
        else:
            out[h.group] = t
    return out


def by_agent(text: str) -> dict:
    steps = []
    got = agent.find(text, lambda e: steps.append(f"{e['s']:.0f}s {e['text']}"))
    if got is None:
        got = {"cards": [], "notes": ["the agent did not finish"]}
    return {"results": got["cards"][:SHOWN], "total": len(got["cards"]),
            "warnings": steps, "notes": got["notes"]}  # fmt: skip


def check(
    text: str, must: str, never: str, figures, memo: dict, use_agent: bool
) -> tuple[bool, float, int]:
    if use_agent:
        time.sleep(PAUSE_S)
    t0 = time.time()
    r = by_agent(text) if use_agent else s.run(s.parse(text), limit=SHOWN)
    took = time.time() - t0
    results = {c["group"]: c["ticker"] for c in r["results"]}
    verdict = {g: figures_ok(t, figures, memo) for g, t in results.items()}
    expected = {g: t for g, t in groups(must).items() if figures_ok(t, figures, memo)}
    wrong = [t for g, t in results.items() if g in groups(never) or verdict[g] is False]
    unknown = [t for g, t in results.items() if verdict[g] is None]
    missing = [t for g, t in expected.items() if g not in results]
    found = 1 - len(missing) / len(expected) if expected else 0.0
    good = bool(expected) and found >= ENOUGH and not wrong
    print(f"{'PASS' if good else 'FAIL'} {text}  [{took:.0f}s, {r['total']} results]\n"
          f"       found {len(expected) - len(missing)}/{len(expected)}"
          f"  missing: {' '.join(missing) or '-'}  wrong: {' '.join(wrong) or '-'}"
          f"  figure unknown: {' '.join(unknown) or '-'}\n"
          f"       shown: {', '.join(c['ticker'] + ' ' + c['name'][:24] for c in r['results']) or '-'}",
          flush=True)  # fmt: skip
    for note in r["warnings"] + r["notes"]:
        print(f"       note: {note}")
    return good, found, len(wrong)


def main() -> int:
    if not s.ai_available():
        print("NVIDIA_API_KEY is not set.")
        return 2
    sdb.start()
    sdb.wait(180)
    if not sdb.status()["installed"]:
        print("The symbol pack is not installed.")
        return 2
    use_agent = "--agent" in sys.argv
    only, memo = " ".join(a for a in sys.argv[1:] if a != "--agent").lower(), {}
    cases = [c for c in CASES if any(o.strip() in c[0].lower() for o in only.split("|"))]
    if not cases:
        print(f"No question contains {only!r}.")
        return 2
    scores = [check(*c, memo, use_agent) for c in cases]
    passed = sum(g for g, _, _ in scores)
    print(f"\n{passed}/{len(scores)} questions passed, "
          f"{sum(f for _, f, _ in scores) / len(scores):.0%} of the expected companies found, "
          f"{sum(w for _, _, w in scores)} wrong companies shown")  # fmt: skip
    return 0 if passed == len(scores) else 1


if __name__ == "__main__":
    sys.exit(main())
