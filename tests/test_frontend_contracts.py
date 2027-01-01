"""Contracts of the frontend that review can't see, read from the source as text.

There is no JS test runner in this repo. A check belongs here only when it
ties two places together (a page constant and the server's, a token and every
theme) or guards something costly to break: the owner's API quota, links that
must leave the app, a save that must be all or nothing. One line of the script
quoted back at itself, or the wording of a label, does not.
"""

import re

from convexity import event_study as es
from convexity import filings
from tests._frontend import APP_JS as _APP_JS
from tests._frontend import JS_FILES, STATIC

_CSS = (STATIC / "style.css").read_text(encoding="utf-8")


def _fn(name: str) -> str:
    """The source of one top-level function of the page."""
    i = _APP_JS.index(f"function {name}(")
    return _APP_JS[i : _APP_JS.index("\n}\n", i)]


def test_the_filings_are_never_asked_when_the_window_opens():
    assert "ehEnsure" not in _fn("openModal")
    assert "earnings-history" not in _fn("openModal")
    # Only one place builds the request, and it is ehEnsure.
    assert _APP_JS.count("/api/earnings-history") == 1
    assert "/api/earnings-history" in _fn("ehEnsure")


def test_links_are_real_anchors_that_open_outside_the_app():
    a = _fn("ehA")
    assert 'target="_blank" rel="noopener"' in a and "escapeHtml(href)" in a
    # The app hands links to the browser; it never fetches EDGAR itself.
    assert not re.search(r"fetch\([^)]*sec\.gov", _APP_JS)
    # Every filing link goes through ehA (no hand-built href in the block).
    start = _APP_JS.index("Earnings filings and the Earnings history (filings.py")
    block = _APP_JS[start : _APP_JS.index("function yTagSvg")]
    # ("#" hrefs are in-app actions: Try again, Settings.)
    assert len(re.findall(r'href="(?!#")', block)) == 1


def test_the_table_rows_follow_the_servers_rule():
    assert f"const EH_YEARS_DAYS = {int(filings.YEARS * 365)};" in _APP_JS
    assert f"const EH_ROWS = {filings.N_REPORTS};" in _APP_JS
    rows = _fn("ehRows")
    assert "e.date === t && e.actual != null" in rows


def test_the_events_are_asked_only_when_the_view_shows():
    assert _APP_JS.count("/api/investments/events") == 1
    assert "/api/investments/events" in _fn("evxLoad")
    for fn in ("invLoad", "invRender", "invAttentionHtml", "invRecentHtml"):
        assert "evxLoad" not in _fn(fn)
    assert 'if (view === "events") { evxAfterPaint(); evxLoad(); }' in _fn("invFullPaint")
    # A failed load waits for "Try again": the repaint after it must not ask again in a loop.
    assert "EVX.failed && EVX.tried === key" in _fn("evxLoad")


def test_the_filings_are_asked_when_a_window_opens_never_when_the_view_does():
    assert _APP_JS.count("/api/earnings-history") == 1  # one request site: ehEnsure
    assert "ehEnsure" not in _fn("evxMainHtml") and "ehEnsure" not in _fn("evxDraw")
    assert "ehEnsure(false, evxEhCtx(e))" in _fn("evxPlaceCard")
    # The window's card keeps the stock window's (ehWin) by default.
    assert "const c = ctx || ehWin()" in _fn("ehModel")


def test_headline_links_open_outside_the_app():
    cause = _fn("evxCause")
    assert 'target="_blank" rel="noopener"' in cause and "escapeHtml(c.url)" in cause


def test_the_labels_and_cuts_match_the_server():
    side = _fn("evxSideHtml")
    for label in es.LABELS.values():
        assert f'"{label}"' in side
    assert es.CUTS == (1.0, 2.5)
    assert "more than 2.5× a normal move up" in side and "1× to 2.5× up" in side
    # The scale runs -4x..+4x: the 2.5 cut sits at (4 - 2.5) / 8 = 18.75%.
    assert "18.75%" in _CSS and "81.25%" in _CSS
    assert "const EVX_ZMAX = 4;" in _APP_JS
    assert f"const EVX_AHEAD = {es.UPCOMING_DAYS};" in _APP_JS


def test_the_page_keeps_the_block_and_never_writes_it():
    persist = _APP_JS[_APP_JS.index("async function persistView") :]
    assert "whatif: d.view.whatif || VIEWS[targetName]?.whatif" in persist[: persist.index("\n}\n")]
    for m in re.finditer(r"body: JSON\.stringify\(\{([^}]*)\}", _APP_JS):
        assert "whatif:" not in m.group(1), m.group(0)


def test_the_origin_token_is_in_every_theme_and_only_a_line():
    for theme in (':root, [data-theme="light"]', '[data-theme="dark"]', '[data-theme="bloomberg"]'):
        block = _CSS[_CSS.index(theme + " {") :]
        block = block[: block.index("\n  }")]
        assert "--origin:" in block and "--origin-rgb:" in block, theme
    # Never a fill or a text colour: a background only on the 3px legend swatches (a line).
    fills = [
        m.group(1).strip()
        for m in re.finditer(r"([^{}]+)\{[^}]*background(?:-color)?:\s*var\(--origin\)", _CSS)
    ]
    assert fills and all(sel.endswith(".sw.bk") for f in fills for sel in f.split(",")), fills
    assert not re.search(r"[^-]color:\s*var\(--origin\)", _CSS)
    assert (
        "#tbl tbody tr.wi-o > td:first-child { box-shadow: inset 4px 0 0 var(--origin); }" in _CSS
    )


def test_the_plug_saves_everything_or_nothing():
    plug = _APP_JS[_APP_JS.index("async function wcOptimize") :]
    plug = plug[: plug.index("\n}\n")]
    # Stream, then the run, then the set: each failure ends with "Nothing was saved".
    order = [plug.index('"/api/efficient-frontier"'), plug.index('"/api/mpt-runs"'),
             plug.index('"/api/weight-presets/optimized"')]  # fmt: skip
    assert order == sorted(order)
    assert "Nothing was saved. ${m}" in plug
    assert 'budget: "light"' in plug
    assert 'msg.type === "cloud"' in plug  # `done` ships no cloud
    assert "SAME_RISK_NOTE" in _fn("wcRenderOpt") and "SAME_RISK_NOTE" in _fn("presetTip")


def test_the_news_view_reads_only_when_asked_and_keeps_the_mirror_entries():
    start = _APP_JS.index("function invNewsRead()")
    assert "bookEntries()" in _APP_JS[start : start + 200]
    start = _APP_JS.index("function invFullOpen")
    assert "invNewsRead" not in _APP_JS[start : start + 900]


def test_the_page_loads_every_script_file_and_boots_last():
    """The files share one scope, so a file left out of index.html, or work
    started before the last one has loaded, breaks the page only sometimes."""
    on_disk = {f"js/{p.name}" for p in (STATIC / "js").iterdir()}
    assert sorted(JS_FILES) == sorted(on_disk)
    assert JS_FILES[-1] == "js/boot.js"
