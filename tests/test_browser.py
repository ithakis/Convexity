"""The whole page in a real browser, on made-up prices (tests/browser_app.py).

Every other frontend check reads the script as text, so a screen that stopped
opening would pass them all. Each test here does what the owner does and looks
for the result; any uncaught script error or server failure fails it too.

Takes about 20 seconds. It uses the Chrome already on the machine, never the
owner's data, keys or running app:

    uv run --extra dev --extra browser pytest tests/test_browser.py

Skipped when the ``browser`` extra or Chrome is missing, except in CI, where
``CONVEXITY_BROWSER_TESTS=1`` turns that into a failure.
"""

import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

REQUIRED = os.environ.get("CONVEXITY_BROWSER_TESTS") == "1"
if REQUIRED:
    import playwright.sync_api as pw
else:
    pw = pytest.importorskip("playwright.sync_api", reason="needs the browser extra")

ROOT = Path(__file__).resolve().parent.parent
WAIT = 30_000  # ms: a slow CI machine, not a goal


@pytest.fixture(scope="module")
def app(tmp_path_factory):
    """The server in its own process, on a demo book in a temp folder."""
    home = tmp_path_factory.mktemp("browser-home")
    env = os.environ | {"CONVEXITY_HOME": str(home)}
    for key in ("NVIDIA_API_KEY", "FINNHUB_API_KEY"):  # never spend the owner's quota
        env.pop(key, None)
    seed = [sys.executable, str(ROOT / "scripts" / "seed_demo_book.py"), "--crafted"]
    subprocess.run(seed, env=env, check=True, capture_output=True)
    log = home / "server.log"
    with log.open("w") as out:
        proc = subprocess.Popen([sys.executable, str(ROOT / "tests" / "browser_app.py")],
                                env=env, stdout=out, stderr=subprocess.STDOUT)  # fmt: skip
    try:
        end = time.monotonic() + 60
        url = None
        while url is None and time.monotonic() < end and proc.poll() is None:
            url = next(
                (x[6:] for x in log.read_text().splitlines() if x.startswith("READY ")), None
            )
            time.sleep(0.1)
        assert url, f"the server did not start:\n{log.read_text()[-2000:]}"
        yield url
    finally:
        proc.kill()
        proc.wait()


@pytest.fixture(scope="module")
def browser():
    exe = os.environ.get("CONVEXITY_BROWSER")
    with pw.sync_playwright() as p:
        try:
            b = p.chromium.launch(**({"executable_path": exe} if exe else {"channel": "chrome"}))
        except pw.Error:
            if REQUIRED:
                raise
            pytest.skip("no Chrome here (CONVEXITY_BROWSER names another one)")
        yield b
        b.close()


def open_app(browser, app, wrong: list[str]):
    """The page, with every script error and server failure put in ``wrong``."""
    p = browser.new_page(viewport={"width": 1440, "height": 1000})
    p.set_default_timeout(WAIT)
    p.on("pageerror", lambda e: wrong.append(f"script error: {e}"))
    p.on("response", lambda r: wrong.append(f"{r.status} {r.url}") if r.status >= 500 else None)
    # Logos and KaTeX live elsewhere: the page must work without them.
    p.route(lambda u: not u.startswith(app), lambda r: r.abort())
    p.goto(app)
    return p


@pytest.fixture
def page(app, browser):
    wrong: list[str] = []
    p = open_app(browser, app, wrong)
    yield p
    p.close()
    assert not wrong, wrong


def see(page, selector: str, text: str | None = None):
    """Wait until ``selector`` is on screen (and holds ``text``)."""
    found = page.locator(selector)
    pw.expect(found.first).to_be_visible(timeout=WAIT)
    if text is not None:
        pw.expect(found.filter(has_text=text).first).to_be_visible(timeout=WAIT)
    return found.first


def investments(page) -> None:
    page.click("#inv-btn")
    see(page, "#inv-tbl", "Microsoft")


@pytest.fixture(scope="module")
def saved_portfolio(app, browser):
    """Four names added and refreshed by hand once; the server keeps them."""
    wrong: list[str] = []
    p = open_app(browser, app, wrong)
    p.click("#edit-btn")
    p.fill("#co-q", "AAPL, MSFT, NVDA, JPM")
    p.press("#co-q", "Enter")
    p.click("#co-add")
    see(p, "#pf-chips", "JPMorgan")  # saved: a Refresh before that has nothing to load
    p.click("#refresh")
    see(p, "#tbl tbody tr", "AAPL")
    see(p, "#pf-analytics-body svg path")
    p.close()
    assert not wrong, wrong


@pytest.fixture
def portfolio(saved_portfolio, page):
    page.click("#edit-btn")
    # The app reopens on the last tab, which may be another test's.
    page.locator("#pf-tabs .pf-tab", has_text="Untitled 1").click()
    see(page, "#tbl tbody tr", "JPM")
    return page


def test_my_investments_shows_the_book(page):
    investments(page)
    for name in ("Apple", "NVIDIA", "RELX", "Cash", "Total"):
        see(page, "#inv-tbl tr", name)
    see(page, "#inv-svg")  # the performance chart
    see(page, ".inv-rail", "reached your 120 target")
    page.click("[data-inv-view=drivers]")
    see(page, ".inv-drv")


def test_my_investments_opens_its_full_screens(page):
    investments(page)
    page.click("[data-inv-analysis]")
    see(page, "#inv-att-bg", "Map")
    page.keyboard.press("Escape")
    pw.expect(page.locator("#inv-att-bg")).to_be_hidden()
    page.locator("[data-inv-att-full]").first.click()
    see(page, "#inv-att-bg", "Attention")


def test_a_portfolio_loads_rows_and_its_chart(portfolio, page):
    for name in ("MSFT", "NVDA", "JPM"):
        see(page, "#tbl tbody tr", name)
    see(page, "#pf-analytics-body svg path")


def test_a_row_opens_the_stock_window_and_escape_closes_it(portfolio, page):
    page.locator("#tbl tbody tr", has_text="MSFT").first.click()
    see(page, "#modal", "Microsoft")
    see(page, "#modal svg path")
    page.keyboard.press("Escape")
    pw.expect(page.locator("#modal-bg")).to_be_hidden()


def test_names_show_while_typing(page):
    page.click("#edit-btn")
    page.locator("#co-q").press_sequentially("micros")
    see(page, ".co-card", "Microsoft")
    pw.expect(page.locator(".co-card .wait")).to_have_count(0, timeout=WAIT)  # figures follow


def test_a_description_goes_to_the_agent_and_shows_its_steps(page):
    page.click("#edit-btn")
    page.fill("#co-q", "companies that make graphics chips")
    see(page, "#co-go.ask", "Ask AI")
    page.press("#co-q", "Enter")
    see(page, ".co-card", "Source: company description")
    page.click("#co-how summary")
    see(page, "#co-log li", "Searching")


def test_the_weight_center_opens(portfolio, page):
    page.click("#pf-wc-open")
    see(page, "#pf-weights-body", "AAPL")


def test_the_optimizer_draws_a_frontier(portfolio, page):
    page.click("#optimize")
    page.click("#pf-mpt-budget")
    page.click("#pf-mpt-budget li[data-value=light]")
    page.click("#pf-mpt-run")
    # The chart is a canvas: the result's text says the run came back.
    see(page, "#pf-mpt-bg", "4/4 assets with analyst views")
    see(page, "#pf-mpt-bg", "Max drawdown")


def test_the_book_can_be_copied_into_a_what_if(page):
    page.click("#edit-btn")
    page.click(".pf-tab-newbook")
    see(page, ".pf-tab-wi")
    see(page, "#tbl tbody tr", "NVDA")


def test_an_automatic_update_shows_by_itself(portfolio, page):
    page.evaluate("""() => {
        DATA[0].price = 1; VIEWS[STATE.activeView].prices_at = "earlier"; AUTO.seq = 1;
        return autoSeen({seq: 2});
    }""")
    assert page.evaluate("DATA[0].price") != 1


def test_customize_columns_opens(portfolio, page):
    page.click("#cv-customize")
    see(page, "#cv-modal", "Market Cap")


def test_news_opens_without_keys(page):
    page.click("#news-btn")
    see(page, "#news-panel")


def test_every_settings_section_opens(page):
    page.click("#settings-btn")
    items = page.locator(".settings-nav-item")
    see(page, ".settings-nav-item")
    for i in range(items.count()):
        items.nth(i).click()
        pw.expect(items.nth(i)).to_have_attribute("aria-selected", "true")


def test_the_dark_theme_switches_on_and_back(page):
    html = page.locator("html")
    before = html.get_attribute("data-theme")
    page.click("#theme-switch")
    pw.expect(html).not_to_have_attribute("data-theme", before or "")
    page.click("#theme-switch")
    pw.expect(html).to_have_attribute("data-theme", before or "light")
