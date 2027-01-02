# Changelog

Version scheme: `1.X.Y` — X bumps on a major new feature/release, Y bumps on
smaller polish/fixes/infra in between. Inferred retroactively from merged PR
history; going forward, bump `__version__` in `src/convexity/__init__.py`
when merging a PR and add a line here.

Versions 1.13.1 onward were developed on the `distribution` branch and are
released together as **v2.0.0** when `distribution` becomes `main` (the app's
launch); until then they have no tags or GitHub Releases of their own.

## Unreleased

- **A new look for the top bar and the buttons.** The bar is navy, with icons, and the page you are on is a browser-style tab joined to the page below it. In a narrow window the actions shrink to their icons.
- **Buttons are one family on every screen.** A main action is solid blue, other buttons a soft fill, and the chosen period, view or weighting a light blue. Green and red now mean gains and losses: custom views are no longer green, and close buttons and "+ Add" are no longer red.
- Notices, such as the one about API keys, sit above the bar.

## 1.41.0 — 2027-01-02

- **Describe the companies you want, and an AI agent looks for them.** In "Add companies", a request such as "nuclear companies that could power data centers, with positive free cash flow" turns the button into **Ask AI**. The agent searches what 92,000 listed companies say they do, the web and Yahoo's screener, then checks the figures before it shows a company. A line shows its progress and what it is doing; "Finish now" makes it answer with what it has. It usually takes about half a minute.
- **Names and tickers are instant.** They are matched on your computer as you type, with no AI; Yahoo's figures fill in after.
- Each company says why it fits and where it was found. Conditions you did not ask for are not applied, and a company whose figure is unknown is left out and named.
- NVIDIA's free service is often busy. A smaller model then steps in, and the answer says so when it chose the companies.
- **Settings → API keys has a field for a free Tavily key**, which web search needs to work reliably. The words of a request are sent to Tavily. The company descriptions are downloaded once (20 MB).

## 1.40.0 — 2027-01-01

- **Convexity keeps your data fresh by itself while it is open.** Once a day, from 6:00, the first time you leave it alone for five minutes, it updates everything: company data, analysts, news and prices, for My Investments and every portfolio, one company at a time in the background. Left open overnight, it is ready in the morning; if the computer was asleep, it runs later that day. Pressing Refresh stops it, and it goes on where it was the next time you are away.
- **Prices follow the markets:** every 30 minutes while a market you follow is open, and once more after it closes. The open portfolio shows them without a click.
- Settings has a new page, **Automatic updates**, with both rules in plain words, when each last ran, and one switch for both.

## 1.39.0 — 2027-01-01

- **The app opens with your data.** The saved table shows at once, My Investments included, and prices are then brought up to date by themselves. Before, prices stayed as old as your last Refresh, and My Investments waited for all of its figures before showing a row.
- **A Refresh never empties the table, and never loses a company.** Rows stay until their new data arrives, and prices come first, all together. If Yahoo refuses a company, its last data stays, with a note; before, the row turned into an error and was saved that way. Companies left like that are repaired the next time you open the portfolio.
- **Prices are kept on your computer** (`prices.sqlite` in the data folder), so a launch fetches what is new instead of years of history. With no connection, a portfolio still opens with its figures and says how old the prices are.
- Fewer requests to Yahoo: downloads no longer break the company-data calls running beside them.
- Controls, table headers and labels are aligned and evenly sized on every screen; quiet hours in Settings are no longer cut off.
- Code cleanup: unused code, styles and tests removed, with no change to how the app looks or works.

## 1.38.0 — 2026-11-26

- **Drive Convexity from Claude.** `convexity mcp` is a Model Context Protocol server, so Claude Code or Claude Desktop can work with the app you have open: build, rename and delete portfolios, run their analytics with any weighting, start a refresh and follow it, search companies, read a company's detail and the saved news reads, and in My Investments list, show, create and rename portfolios, read a book's overview and ledger, add entries, delete one, undo and redo. Register it once with `claude mcp add --scope user convexity -- ~/.local/share/uv/tools/convexity/bin/convexity mcp` (README → Use with Claude).
- **It goes through the app, never around it.** Every change is made by the running app the same way the window makes it, so it shows at once and My Investments' Undo takes it back. It only talks to the Convexity that uses your data folder, a change to a book is never sent to another one, and it spends no API quota except when it runs a refresh or a company search, like the buttons. If Convexity isn't open, Claude can start it.

## 1.37.0 — 2026-11-23

- **Recent events in My Investments.** Below Upcoming, the rail lists up to five events from the last 30 days that moved your holdings most for their weight: results with how they compared with the estimate, dividends that were raised, cut or special, and very large price moves. Each shows its Market Reaction.
- **An Events view in the full screen** (Desk · Map · Charts · News · Events), opened by the full-screen button on Upcoming or on Recent events. A timeline puts every holding's results (E), dividends (D) and big moves (!) on one axis: a marker's height is how the share moved against the market, its colour what the event was (beat or miss, raised or cut), a ring a big reaction, and a grey band a day the whole market moved. Click a marker or a row for a small window that explains it in plain words, with the filing buttons for results. Below it, a table of what happened, and the next dates beside it. Periods from one month to two years, filters by type and holding.
- **Market Reaction**: the event day and the next, after taking out the broad market (the S&P 500 for a US share, the STOXX 600 for a European one, so a company that is a big part of its home index can't explain away its own fall), in units of the share's normal two-day move: Big drop, Fell, Shrugged off, Rose, Big rise. Whether it kept going, held or gave back shows after five days. Dividends have none.
- **Big moves are rare on purpose**: a day of at least 4× the share's normal move on the company's main listing, not a results day (that colours the E) and not a day the whole market moved, unless the share's own move was still that large after the market. Funds have none.
- **Causes are never guessed.** For a big move under about a year old the app looks for the news (Finnhub, the company's US listing); the NVIDIA model may only explain the move from a headline it found, and code checks its sentence. Older moves say "No headline found". All of it runs in the background, never while a page loads, and a failed call is never stored; a rejected key stops the model calls until the key changes.
- **Dividends are compared in the currency the company declares them in**, so a dollar dividend paid in pence no longer reads as raised or cut when the pound moves.
- The Excel export gains an Events sheet.

## 1.36.0 — 2026-11-18

- **Earnings filings in the E card.** Clicking an earnings marker in a company's window now offers an "Earnings release ↗" button that opens that report's results filing on SEC EDGAR (the 8-K, or a foreign company's 6-K), with when it was filed. Beside it is the quarter's periodic report: the 10-Q for Q1-Q3, the 10-K for Q4 (a foreign company's 20-F or 40-F). A report not filed yet shows as a dashed "pending" chip with the date it is usually due. The card names the company's own fiscal quarter ("Q4 FY2026"), learned from its 10-Ks when its year ends in January-March.
- **An Earnings history pop-up**, from a button on the About heading: the last 12 reports with EPS against the estimate, the surprise, the first session's price move and five days later, and links to each one's filings. The table shows at once; only the filings column waits.
- **Where the filings come from:** Finnhub's list of SEC filings, asked for the company's US line (a secondary listing like APC.DE links Apple's filings and says so), only when a marker is hovered or the history opened, never when the window opens, and capped well under Finnhub's per-minute allowance. A failed lookup says so and is never read as "no filings"; a company that doesn't file with the SEC links its website instead. The app never contacts sec.gov itself: it only opens links, each checked against EDGAR's address pattern.
- When Yahoo answers a company's earnings calendar empty, the window asks again after 10 minutes instead of hiding the E markers for 6 hours.

## 1.35.0 — 2026-11-16

- **A Weight Center for weight sets.** The weights get their own row on the Portfolios tab, with larger pills. As many saved sets show as fit, the rest go under "+N more", and a Weight Center button sits at the end. The Weight Center puts several sets side by side on each holding's slider row, with the difference in points, and against My Investments when the portfolio is a what-if. A holding on another listing of the same company is matched ("as APC.DE"). Creating, renaming and deleting sets moved there.
- **Optimize and save as a set**, inside the Weight Center. It runs the optimizer with the portfolio's last settings and saves a set from the point with the same risk as now (by the daily CVaR the optimizer minimises), the lowest risk, or the point selected on the Optimize tab. A name the run leaves out keeps its current weight and is listed. If anything fails, nothing is saved.
- **"New My Investments" makes a what-if**: a copy of the showing My Investments portfolio at today's weights, with Undo. The copy's holdings carry a jade outline on their pills and a jade bar on their rows. A holding taken out stays faded and struck through at 0%. The chart adds a jade line of what My Investments really did, and Risk & Return puts the what-if, My Investments and the S&P 500 side by side on one risk-free rate, with a note that a rebalanced mix held in hindsight is not what you would have earned. The holdings foot gains a second total row for My Investments. What-ifs show only while their My Investments portfolio shows; deleting that portfolio keeps them as normal portfolios.
- **Rebalance to this portfolio**: the trades that turn My Investments into the what-if, in whole shares (the default), exact, €100 steps, or the fewest trades within a tracking error, with a €100 minimum trade (selling everything is exempt), the option to invest cash, and an estimated gain at average cost. It is arithmetic only; nothing is sent to a broker.
- **The Optimize tab marks every saved set** on the chart: hover for its figures, click to inspect it, "Use this set" to apply it. In Bloomberg the current and selected rings are no longer both orange.
- **The optimizer uses the same stand-in histories as the rest of the app**, so a young listing of an old company is no longer left out of a run.
- The 3Y chart no longer repeats year labels.

## 1.34.0 — 2026-11-12

- **Holdings show each name's Weight and share of the Risk**, on the same bars as My Investments. Weight follows the active weighting; Risk is the share of the portfolio's variance over the last year of daily returns (Ledoit-Wolf), the same calculation My Investments uses, and it doesn't move with the chart's period. Default gains both after Company.
- **A Manager view after Momentum**: Weight, Risk, Risk ÷ Weight, Contribution (adds up to the chart's return), % 1D, Beta, Volatility, Correlation with the portfolio, Model μ, Target Δ, Δ Highs, next Earnings and News. Earnings dates fill in the background, never on the page's path.
- **A total row** pinned to the bottom of the window, computed in one place so it matches the panels exactly (multiples are the panel's harmonic mean, Beta its Beta · holdings). A total that covers less than 95% of the weight says how much under its value; under 40% it stays empty, and the tooltip lists what is left out.
- **Fit to screen uses zoom**, so the header and total can stay pinned, and Company is capped under Fit.
- **The Excel export** gains Weight, Risk, Risk ÷ Weight, Contribution, Volatility, Correlation and Next earnings, with Total and Coverage rows from the same rules.
- Target Δ paints its heat again.

## 1.33.0 — 2026-11-05

- **Multiple My Investments portfolios.** A "Multiple portfolios" switch in Settings → My Investments, off by default. On, a pill beside the currency shows which portfolio is open and switches between them, and Settings lists them (Show, Rename, Delete, Add). Off, nothing else changes. The portfolio's name appears only in the pill, its menu, that list and the delete confirmation.
- **Each portfolio keeps its own records**: trades, limits, plans, dismissed items and recaps. The first stays where it always was, with no migration; others live in `state/books/<id>/`. A change sent for a portfolio no longer showing is refused, and work under way when you switch can't land in the other one. Alerts and background news reads run only for the one showing. The first portfolio can't be deleted; deleting another keeps a copy in the data folder.
- **Dropdown menus look fresher**: no border, larger rounded corners, the same colour as the pills, and a blue filled row for the current choice. This covers the portfolio, currency and benchmark menus.
- **A rebuild left running could overwrite another portfolio's saved rows.** Leaving a tab while it rebuilt saved its rows under the tab you moved to. A build now stops when you leave and saves only under its own tab. Tab changes in quick succession no longer paint an older tab's rows. A saved view hit by this repairs itself on Refresh.

## 1.32.3 — 2026-11-04

- **Attention's full-screen table centres every row vertically.** Cells used to sit at the top of tall rows.
- **Constituent chips name the real exchange** (`AAPL.NASDAQ`, `TSM.NYSE`) instead of an invented `.US`. Suffixed tickers like `AIR.PA` are unchanged, and a mutual fund or over-the-counter ticker shows no suffix. Display only: entries, symbols and data keep the plain ticker. The chip's width limit goes from 280 to 294 px so the longer label cuts no name further.

## 1.32.2 — 2026-11-04

- **The holding's hover card is written for a first-time reader.** Risk reads as what is left of every €100 (after a bad month, after its biggest drop in 10 years, today against its high), recovery as ten dots, and the chart and depth table say what they show, including that the depth figures come from 40 large companies.
- **The running fall's gap matches the table**: it read the last long-record pass, so it could differ from today's figure (2% against 3%).
- **The Analysis button is a blue outline with white squares**, and it opens the Map with no animation.
- **The column headers lost their dotted underline.** The explanations still show on hover.

## 1.32.1 — 2026-11-03

- **The app reads your holdings' news by itself** once a read is over 3 days old: quietly in the background, one share at a time, after anything else has finished and only with your NVIDIA and Finnhub keys set. Funds are left out, and your own Refresh always goes first. Opening the full screen on a page left open for a while brings it up to date.

## 1.32.0 — 2026-11-03

- **A News view in the full screen**: one square per holding, showing how it has done, its revenue and last results, and the News read lens by lens, on one colour scale you can scan. Sort by size, by what the news had most to say, or by the worst month. "Read again" reads the latest news for your holdings when you press it; the view says how old the reads are.
- **An Analysis button on My Investments** opens the Map: it holds a tiny Map whose tiles fly out and become the real one, and it goes back into the button when closed. With motion switched off in the system, it simply opens. The full screen's views are now Desk, Map, Charts, News.
- **The full-screen button is deep blue, like Analysis,** and always opens on Desk.
- **The Waterfall's columns and the "Risk as" pills explain themselves on hover**: a small sketch, one sentence and how it is worked out, for the contribution and all five kinds of risk.
- **The holding's hover card is wider, with a shorter footnote.**

## 1.31.1 — 2026-11-03

- **Time to recover's histogram now counts every time a holding goes below its all-time high**, not only falls of 10% or more, which left its bars mostly empty and hid that about half of all dips are back within a week. Thirty bars from two days to thirty years; falls of 10% or more are the solid part of each bar. The line is fitted to all of it (a lognormal, leaning on 40 large stocks where a holding has few dips), and the card opens with the plain median and 90th percentile.
- **A fall of 10% or more is now estimated from how much the share moves.** Its three-year volatility before each fall sets the scale, and its own falls adjust it. Out of sample, on falls after the fit, this beats the old estimate at every split tested (+.006 to +.080 log score); a calm share's estimate gets longer and a wild one's shorter. The running-fall estimate's form stays, volatility added nothing there. The monthly long view rebuilds in the background after updating, so its figures take a few minutes to return.
- **More of Yahoo's history is kept.** An unadjusted split is repaired instead of cutting everything before it, and a thin young listing no longer discards the clean years of the same company's line standing in before it.

## 1.31.0 — 2026-11-03

- **Holdings and Drivers are tabs.** They head the section with a red + Add and a larger Columns (the owner's pick from mockups). Switching doesn't move the page.
- **A holding's risk reads in plain words.** The hover says what it means ("Steadied your holdings", "More risk than its size") and gives its share as "4% of your money, about 0% of your holdings' ups and downs". Shares are whole percents everywhere, with "about 0" for a negative or very small one, because a study of this measure showed that is all it can support: a share's 90% range is about 2 points wide for a mid-sized holding and 5.5 for a large one. One rule decides the words on every screen; three different ones did before. Sizes compared with a share leave out cash, as the share does.
- **Your holdings' own bad month.** The Volatility card now gives a 1-in-20 month in money, from three years of weekly returns. When three years read differently from the last one, a holding's hover says so ("so don't count on that"). A holding's own Bad month is now a real month (21 trading days, was 30) and says "on its own", since adding them up overstates the book by nearly three times.
- **Every risk figure names its window:** Below 10y high, Worst fall 10y, and Attention's Below peak (since you bought). Value for risk notes that its risk is last year's when another period is shown.
- **Time to recover is a histogram.** A holding's hover shows how long its falls of 10% or more took to get back to a high: 30 bars, a fitted curve, and "out of 10 falls like these" in words. It uses daily history as far back as Yahoo goes, built once a month in the background, a few holdings at a time and after everything else has finished; a new holding is picked up a minute or two after it is added. Bad old data is cut first (one line otherwise showed a fake 92% fall running for nearly 30 years); a recent crash is never cut. A fall still running gets its own estimate, which knows how far the price has to go. Peaks-over-threshold with a GPD tail was tested and not used: `docs/recovery_research.md` has the comparison.
- **The Holdings table fits its column.** With its usual columns it no longer scrolls sideways on a narrow window or at high zoom: names shorten first, then Avg price, Shares, Price, Month and Contribution give way. Adding many more columns can still scroll.
- **Attention and Upcoming's controls are real buttons:** one joined control with a larger settings gear and a four-corners full-screen icon.
- **Attention, full screen, fits at every zoom.** The table no longer scrolls sideways: long reasons and names wrap, and as its column narrows the Reports and Below high columns give way. Checked from 480 to 2880 px wide, which covers 67% to 200% on any usual window.
- **A row's dismiss is the app's red ✕, a row's size,** in the rail and on the full screen. The full screen's Esc chip is gone (Esc still closes it), its settings gear is a real button a step under the red ✕, and the Desk / Charts / Map pill is a little bigger. On its Map view the money and the weight sit centred against their rows.
- **Zooming shows the level.** Cmd + / − / 0 in the desktop window show a small bubble with the percentage, as a browser does.
- **Drivers no longer jumps the page.** Switching between the table and Drivers, or between Drivers' tabs, changes only that block; the page stays where it is, the chart above isn't redrawn.
- **A leveraged or single-stock product no longer shows its company's history.** A fund filed under a company's name took that company's chart, returns and highs, which could show a rise on a day it fell a quarter. A fund now only borrows from lines of the same fund, and a share never from a fund.
- **A failed Yahoo answer no longer reads as "no analysts".** The stock window dropped the analysts from the model price for 15 minutes, and a refresh while Yahoo was throttling could save a holding with no analysts or fundamentals over its good row. It now keeps the last good ones. And one line that didn't answer can no longer record "no research line" for a day while the line with the analysts recovers.
- **Lines that never carry fundamentals stop costing time.** They are asked once, not twice, and are recognised after some hours instead of being retried every two minutes.
- **Drivers tells you what it couldn't read.** A holding missing from Yahoo's answer, or with no exchange rate, is named with a Try again rather than left blank for half an hour, and an empty answer offers the same.
- **A missing figure is a dash, never 0.** A missing risk share read as 0.0% in Drivers and in Attention, and in sentences like "0.0% of its risk". A delisted holding that no longer moves has no share either. Value for risk now judges only holdings with both figures.
- **A T-bill fund's bad month reads +0.2%**, not −-0.2%: a 1-in-20 month can still be a small gain.
- **Waterfall's steps add up on screen:** small Closed and Cash steps are no longer hidden.
- **Attention, full screen:** the Map fills the screen on a narrow window, a holding flagged while it is open gets its chart rather than spinning, and a chart built from another line says which, and where it joins.
- **Esc closes the model price card only**, leaving the stock window under it. **⌘1-4 no longer throw away text** you are typing.
- **Preferreds are not the share** in more forms (BN-PFA.TO, GOOGM), and the risk route ignores a currency the app doesn't support.
- **A brand-new listing has a chart.** Yahoo has a single close for many secondary lines of big companies, and their window said "No data" with empty returns. It now draws from the same company's other listing, as My Investments does, and says so above the chart ("Before Oct 30, 2026, priced from KVUE, the same company on another exchange"), with the join marked on it. A line with no other listing still says no data.
- **A stand-in is always the company's share.** A warrant, unit or preferred could stand in for a young share on the Portfolio and My Investments charts, and a warrant's moves are not the company's. Only shares stand in now, and a numbered company (Corp II) is no longer taken for its sibling (Corp III).
- **A young stand-in keeps its dividends.** One listed more recently than the period shown lost its dividend adjustment on the Portfolio chart for no reason, understating its return.

## 1.30.0 — 2026-11-02

- **Drivers.** A button beside Columns swaps the holdings table for what drove your return and the risk taken to get it, in four tabs: Waterfall, Value for risk, Map and Distribution. Risk can read as risk share, a bad month (VaR), the worst fall, how far below its high, or the time to recover, and the Excel export's Positions sheet carries the same figures.
- **Weight and Risk are separate columns**, each a number over a bar filling its cell. Long holding names now stop with an ellipsis so the table fits.
- **The + Add button** is cut corner to corner in red and green.
- **⌘/Ctrl+1-4** switch between My Investments, Portfolios, News and Optimize.
- **Attention, full screen.** The ⤢ in the rail's Attention and Upcoming headers opens a whole-screen view of what needs a look, in three views on a pill: Desk (one row per holding, every reason beside the numbers, sorted by share of the book's risk), Charts (one price chart per holding, with what you paid, the peak and the next report) and Map (the whole book by weight, coloured by the last day, the week, cost, peak or risk). Beside them: Upcoming with what each date could mean in money (a report's usual move, a dividend's last payout), your limits, and what is left to tidy. A new group, "Close to a limit", shows what is within 15% of one before it fires. Click any holding for its page: what its figures say in plain sentences, its chart, its last results. Esc steps back one level.
- **A big day move stays for five trading days.** A 3σ Friday used to leave the rail as soon as Monday's session opened. It stays until you dismiss it or the week passes, in the rail and full screen.
- **Logos belong to the right company.** A European listing could show the logo of whichever US company owns its short ticker (SU.PA, Schneider Electric, showed Suncor's). Logos now come from the company's US line, then the listing's own full ticker, then the initials tile.

## 1.29.2 — 2026-10-30

- **The newest earnings flag shows on every range.** A report from the last day or two was dropped at the chart's right edge on 1Y, 5Y and MAX; it now always shows, and crowded flags thin out from the oldest.
- **Hover a forecast readout to see its paths.** The 50% and 90% ranges, "Falls 20% or more", the Street target and "above today" light the simulated paths that end there in the band's colour (blue, red, gold, green) and fade the rest; on −20%, paths that touched it and recovered show faintly. That slice of the density fills in the same colour, and its levels run only from the density's spine to its curve.
- **A cleaner Street target label:** "Street target 12M" and the price on one line, "not a forecast" beneath, a smaller diamond and a dotted leader to it.

## 1.29.1 — 2026-10-28

- **Model price, explained.** The stock window's "Model price" hover is a card: both equations filled in, μ built up in % and in money, then one card per input (r_f, β, ERP, α) with its chart and Why / Used / What if rows, all on real data (new `GET /api/beta-scatter`).
- **The model price is a button**: a solid box in the constituents' badge red, white text, that opens the card; clicking it keeps the card open.
- **The model price card's layout.** One inset on every side that tracks the window size, the input charts centred in their cards, μ's bar across the full width (two parts or three) ending in "=" and the total as a capsule, μ in it and the money below, and a card taller than the window scrolls instead of being cut off.
- **The model price card moves.** It unfolds from the price and folds back into it; inside, μ's bar assembles while the price counts up, the risk-free year draws itself, β's days burst out of the origin, the premium's marker slides into place and the analysts' curve blooms. Reduced motion keeps the fade.
- **Equity premium: assumed or historical.** Settings → Model price chooses a flat 5% (the default: out of sample it forecast better) or each market's long-run premium over bills (16 markets, JST Macrohistory 1870-2020, `docs/erp_research.md`). The export adds the premium and its source.
- **Local risk-free rates.** Currencies without a CME future use their central bank's policy rate from the BIS, once a day (Selic read as 13.75%, not 4%).
- **Every company fact from its primary listing.** A company bought on another venue (Walmart on Xetra, Shell's US receipt) now reads its risk-free rate, analyst targets, options and report dates from its primary line, like its beta: WMT.DE's model uses the US bill (4.0%) instead of the euro rate (2.4%), and WMT.DE and WMT show the same μ, analysts and upside. Price, returns and P&L stay on the line you hold. The rate card says which line and currency it uses.
- **Beta on the company's own market.** A company that reports in another currency than its market's is no longer measured on its US receipt or an old venue: Shell and BP on London against the FTSE All-Share, Infosys on the NSE against the Nifty 50, Unilever on London. The company's country (Yahoo's profile) checks the symbol pack's home line, once a week; new `scripts/audit_beta_lines.py` checks every listing's line and index live.
- **A sturdier beta.** Thinly traded names shrink less toward their (too-low) daily beta, a stock's weekly beta on an index in another session is shrunk harder, and Shanghai, Shenzhen, Istanbul and KOSDAQ listings are measured against their own index.
- **Topbar time:** the portfolio's update time follows the name after a "·" as plain text (no fill, so it doesn't read as a button), with a green dot when built today and amber when older, and reads "19:19", "Yesterday 19:19" or "Oct 26 19:19" (no seconds). Cached portfolios show the same stamp.
- **Constituent tickers** sit on a soft red badge (#e05f5f) with white letters in every theme, with the exchange as a suffix (Yahoo's own, like `AIR.PA` or `IE15.L`, and `.US` for a US line), also before a Refresh: a pill whose row isn't built yet takes the company name and exchange from the local symbol pack (new `GET /api/symbol-names`), and an unknown ticker is a badge on its own.
- **Risk & return header:** "vs", the benchmark pill and a separate currency tag sit on one line at the right of the title, evenly spaced; the pill and the tag share one height and shape; the benchmark menu opens leftwards so it stays on screen.
- **The model price card stays open** while the mouse is on it, so it can be read at leisure and its text selected; it closes once the mouse leaves the card. It is typeset ahead of the first hover, so it opens as fast as any other tip, and it is wider and shorter.
- **α, shown not told:** the analyst-tilt card draws where the stock's target upside sits on large caps' bell curve (its percentile and z), then α = IC × spread × z, then why it is small: targets' IC (their correlation with the next year's return) is about 0.02.

## 1.29.0 — 2026-10-24

- **One model price, everywhere.** Every asset gets one expected return, μ = r_f (local) + β·ERP + α, and one model price, S₀·e^(μT). The stock window, the grid's new Beta / Model 12M / Model μ columns (in Fundamentals), the export, portfolio beta and the optimizer's analyst settings all read it. μ on (the default) adds the analysts' small relative tilt α; μ off is pure CAPM. The trust control is gone; the Street's 12-month target is a hollow reference marked "not a forecast".
- **The app's own beta.** Yahoo's beta is no longer read. β is measured against the listing's home index in local currency, on 3 years of daily returns with Welch's slope-winsorised, age-weighted estimator, shrunk 10% toward 1. A secondary listing uses the company's home line ("via MU"); a fund is measured against the index it tracks best (S&P 500, STOXX 600, MSCI ACWI, EM), and gold or bond funds with plain OLS; an exchange with no home index uses weekly returns against the S&P 500. More home markets: Oslo, Dublin, Lisbon, Singapore, Taiwan and others.
- **Settings → Model price:** the formula, this asset's numbers, why each choice was made, and the parameters (equity premium, beta window and shrink, analyst IC, z cap, κ). Price distribution keeps Measure only.
- **Fixes:** a secondary listing's analyst targets could be the parent's in the parent's currency (CCC3.DE read Coca-Cola's dollars as euros); the EUR short rate read 1.48% instead of ~2.4% from two futures closes on different days; the window and the grid now agree on every name's μ; a saved Fundamentals preset picks up the new columns and keeps its heat settings.

## 1.28.8 — 2026-10-23

- **Trust in targets, on the chart.** The hidden "Analyst haircut" checkbox is now a 0% / 50% / 100% control next to μ (and in Settings → Price distribution). 0% is the market's mean (CAPM), 50% keeps half of each target's excess return over CAPM (the default, as before), 100% uses the targets as published, and the mean path then ends on the analysts' diamond. Switching is instant: every curve ships in one payload.
- **The curve's mean is named.** The dashed path ends on a "Curve mean" label, and the readout's mean cell shows that number ("Curve mean · trust 50%"), not the analysts' 12-month target, which no probability in the panel was computed from.
- **3M view: the year ahead, to scale.** The 12-month target is no longer pinned to the chart's right edge with a steep line through the distribution. 3M draws the target's pace from today to the 3-month diamond, and a small inset over the history shows the whole year on a true clock: the Street's path, the curve's mean at the chosen trust, and the 12-month 90% band. The axis no longer stretches to fit the 12-month target, so the fan gets more room.
- **Fixes:** a 12M chart could draw the 3M target as its "At expiry" diamond (the two horizons shared one cached analyst block); the hover's expiry date was off by the days since the options' session (19 Sep vs the axis's 17 Sep).

## 1.28.7 — 2026-10-23

- **Settings controls match the new weights window.** Numbers and times read as plain text and become a field on hover or click (no white boxes), checkboxes are switches, buttons are soft fills, API key fields have no outline, and Measure (Price distribution) is a two-option switch instead of a dropdown.
- **Topbar:** the currency button is a soft pill with no border or arrow, the theme switch is one pill instead of a pill inside a pill, and Settings is a bare gear icon that fills on hover.

## 1.28.6 — 2026-10-23

- **Windows lose their outline.** Every pop-up window (stock, weights, settings, optimizer, Constraints, dialogs, the full-screen tape) is now one step lighter than the page and floats on a soft shadow instead of a border. Small dropdown menus keep their hairline.
- **Settings has a left sidebar,** like Claude desktop: search on top, then Settings / Data & models / Help groups with an icon per section.
- **Weights popup refreshed:** slimmer sliders, the weight reads as plain text until hovered or clicked, outline lock icons, Equal | Cap in the header, no hint line or Cancel button. Same auto-rebalance. Fixes: clicking a number now selects it (typing 20 over 9.28 no longer gives 209.28), `29,66` is accepted, and a row can no longer push the total past 100% when others are locked.
- **Constraints sits closer to the chart-type picker** (6px gap).

## 1.28.5 — 2026-10-23

- **The analyst target is back on the σ/μ chart.** 1.28.4 made the market's μ the default by switching μ off, which also hid the target's diamonds, low/high range and Pr ≥ target. They are now always drawn as a reference; μ only decides whether the curve's mean is the market's or the analysts'.

## 1.28.4 — 2026-10-23

- **Analyst targets are treated as an expectation, not a forecast.** Two point-in-time studies (80 large caps 2021–25; the S&P 500 2015–25) found targets rank 12-month returns with IC ≈ 0.01–0.03 once their volatility tilt is removed. So:
  - **Optimizer:** a view is the equilibrium return plus a small tilt for relative optimism, IC × 0.42 × z (about ±0.8% a year per σ, ±2.5% at most), with older targets trusted less. It used to take raw upside at face value (+110% for a quantum name).
  - **Stock window and consensus table:** each target shows its firms, median age, stale count, 90-day raises and cuts and spread, with a one-line note on what a target is.
  - **Track record → Analyst targets:** the app now keeps its own dated record of every target (`state/target_history.jsonl`) and scores it against the price 12 months on; once it shows evidence, its IC replaces the 0.02 prior in the optimizer.
  - **σ/μ** opens on the market's μ; the analysts' curve is opt-in and the haircut is on by default.
- The research script from 1.28.3 was removed; its findings are in `docs/architecture/backend.md`.

## 1.28.3 — 2026-10-22

- **News read works again.** NVIDIA retired `nemotron-3-super-120b` (every call answered 404). The News read now runs on a chain of free NIM models, `nemotron-3.5-lightning-30b` first (passes every benchmark gate: lens 79.8%, direction 88.5%, p95 15.7 s) and `nemotron-3-ultra-550b` as the fallback; a retired model moves the same call to the next one, so a retirement can no longer take the News read down. The schema pins the item count and caps text length (lightning duplicated items and looped), and stray "(id 3)" tags are cut from briefs.
- **Company search and import** ask the careful model too: search races ultra against lightning and prefers ultra's reading within 18 s (22/22 and 21/22 live); import's reading step asks ultra first (11/11).
- **One analyst target everywhere.** The table read Yahoo's summary ($246.65 for CRWD) while the stock window read the firms' mean ($285.02). Every surface now reads one cached block (`analyst_targets.py`): each firm's latest target, **split-adjusted** (CRWD's 4:1 split left $800 targets against a $240 price), at most a year old, with mean, median, low and high from that one list; Yahoo's summary is the fallback. A firm that moved without a target no longer keeps its old one.
- **Analysts on 3M.** The σ/μ chart's analysts curve and marks now work at 3 months, each 12-month target moved to the expiry.
- **Research:** `scripts/study_target_aggregation.py`, a point-in-time test of ways to aggregate dated targets (return-preserving with recency weights ranked best).

## 1.28.2 — 2026-10-20

- **Stock window: one analyst number.** NVDA showed three different "targets" at once: the median firm on the chart, the curve's mean in the readout, and Yahoo's own mean (a different set of opinions) in the coverage card. Now all three read **the mean of the firms' latest 12-month targets**. The options set the horizon, so the target is moved to the expiry: a **solid diamond** at the expiry and a dotted stub to a **hollow diamond** at the full 12-month target, at its own date (one target, two dates). The analysts' low, high and per-firm lines are moved the same way.
- **The dashed line lands on the target.** It now traces the mean path (the paths' average, pinned to the curve's mean) instead of the median, which ends at the curve's median and so could never reach the diamond. With the analyst-trust haircut on, it ends short of the target on a labelled "Model mean" dot.
- **Linear price axis.** With σ/μ on, the axis was logarithmic (ticks 9 → 28 → 89 → 276 → 859). It is now linear with round ticks, and the price curve is drawn per unit price, so its real right skew shows.
- **Readouts and tooltips.** The (i) badges are gone; hovering any readout lights its part of the chart, now including Pr[S > today] (green) and Pr[S ≥ target] (amber). Tooltips across the app are a rounded card with a softer background, a 13 px system font and a shadow, and the stock window's lead with the formula, typeset in KaTeX.

## 1.28.1 — 2026-10-19

- **Rebalancing and trading costs.** A **Constraints** button beside the chart type sets how often the weights are reset (daily, weekly, monthly, quarterly, half-yearly, yearly, or never: buy and hold) and the cost of every trade in bps (default: monthly, 10 bps). The weights apply from the period's first day and drift with prices until each rebalance resets them; the portfolio's return, risk, contributions and bars are all net of the cost. A readout shows the rebalances, turnover and cost a year. One setting for every portfolio and the optimizer, kept across restarts; daily at 0 bps gives exactly the old numbers.
- **Optimizer redesign.** One toolbar of pills (lookback, CVaR level, covariance, analyst trust, budget), each explaining itself on hover instead of an (i) beside it; a **Constraints** sheet holds cash, rebalancing and cost, the risk-free rate and the position limits; the panel leads with return (net of costs), 30-day CVaR, max drawdown and trading cost as tiles, without the dotted underlines, and the weight bars are pills. Expected returns are net of what keeping each weight costs (its drift between rebalances times the cost per trade), so the frontier prefers portfolios that are cheap to hold; each point shows its turnover and the one-off cost of switching from your current weights.
- **Search: pasted lists work.** "Invesco NASDAQ 100 Acc UCITS ETF, NVIDIA, HSBC S&P 500 Dist UCITS ETF, Apple, Alphabet (Class A), Taiwan Semiconductor, Micron Technology" now finds all seven (it used to be read as a Nasdaq/ETF/Taiwan/Technology screen). Share classes (Acc/Dist), UCITS vs US funds, Class A/B, exchange prefixes (LSE:HSPX) and long pastes are read right; "Taiwan Semiconductor" is TSMC, not a small namesake; parts resolve in parallel. A **Clear** button dismisses the results.
- **Stock window.** The detail and the options load together behind one chip. The price axis and today's tag are in your display currency like the labels (NVDA's axis read $214 beside € targets, so the Low target looked level with the price); the analysts' range stays on the chart, the labels inside it, and the chart redraws on resize. AZN.L's analyst marks were drawn off the chart (one firm's target in another line's units). Popups read "Expected EPS (analysts' consensus)" and "Dividend amount paid", newest first; the 50%, 90% and falls-20% readouts get an (i) that highlights that band on the curve.
- **Portfolio tabs** rename in place on double-click or right-click → Rename, the unsaved "Untitled" tab too. **Contribution to return** opens as the chart and remembers the choice. One red **close button** for the stock window, the optimizer and Settings.
- **Adversarial review pass.** Four reviewers (quant, search, frontend, optimizer UX) went over the above; fixed:
  - *Trading engine:* a holding that starts trading mid-period trades only itself, so "Never" stays exact buy-and-hold; junk request values (NaN cost, unknown calendar) fall back to the defaults; the optimizer no longer charges cash's side of a trade twice, scales short lookbacks' drift windows, and its return tile uses each portfolio's own backtested cost (a concentrated portfolio isn't charged for drift it never has).
  - *Optimizer:* a changed setting marks the result stale ("Run used 3Y; now 5Y. Run to update") instead of rerunning; a saved run made with other trading settings says so, with **Use these**; Cancel or an error brings the previous run back; the window works under 980px; MS navy title, Run and pills in the light theme; 90% CVaR runs restore their pill; Esc in the Budget menu closes only the menu; ⌘/Ctrl+Enter runs; keyboard-friendly pills; "Use these weights" / "Save as preset…".
  - *Constraints popover:* stays attached to its button through redraws, fits narrow windows, keeps a typed cost when you click away, and a burst of clicks makes one recalculation; settings save in order.
  - *Search:* a column pasted from Excel arrives as a list; uncertain matches are shown as "Closest match to …" and not pre-selected; broker and Bloomberg tickers, BRK.B, ISINs, bare European ETF tickers (VWCE, CSPX, IWDA), legal forms and weights in the line are read right; thin fund lines lose to liquid ones; truncation, duplicates and timeouts are reported; comma themes stay themes; one 20-second limit.
  - *Stock window:* closing it mid-load stops it drawing in the background; 3M options reuse the 12M download; the falls-20% shading stays inside the chart; keyboard focus shows the band tips; a future ex-date reads "to be paid". *Tabs:* renames can't clash in another case, survive IME and ⌘-Tab, and don't swallow the click that ends them. The search popup, weights editor and weekly recap get the same red close button.
- **Edge-case pass on your own data** (a copy of it, your keys): the 58-name portfolio, every period and calendar, junk inputs, renames with HTML/emoji/120 characters, page switches mid-refresh, rapid stock-window switching, your screenshot import (all 21 holdings, each on its exchange), Excel export, the live search eval (22/22). Fixed:
  - *Search:* a spreadsheet's header row ("Ticker, Name, Weight") is skipped instead of finding Ticketplus and Nameson; `brk.b` in lower case is BRK-B, not an option-income fund on Berkshire; a row giving a ticker and its company's name ("NOV IBIS, Novo Nordisk") shows the typed listing once, not NOV.DE and NVO.
  - *Constraints:* the readout counts calendar rebalances only (a holding that starts trading mid-year read "13 rebalances" a year); its entry trade stays in turnover and cost.
  - *Optimizer:* a position whose minimum is above its maximum says so ("EQIX: minimum 30% is above its maximum 20%") instead of a solver failure, and a non-numeric limit is no limit, not a Python error; a run saved before trading costs reads "no trading costs" and offers no **Use these** (it would have set your shared setting to daily at 0 bps).
  - *Tabs:* Enter commits a rename by itself (through blur it waited on window focus). *Excel export:* the Read me says which rebalancing and cost the returns assume.

## 1.28.0 — 2026-10-18

- **Analysts for secondary listings.** A company held on another exchange than its home (Novo Nordisk on Xetra, Coca-Cola on Xetra…) used to show no target, rating or analyst count: Yahoo keeps them on the home or US line only. The app now finds the same company's best-covered line (the one with the most analysts: NOVO-B.CO for NOV.DE, KO for CCC3.DE) and fills the analysts from it, its targets scaled to your listing's price, so the upside is the same and the currency is yours. Fundamentals your listing lacks (sector, market cap, multiples, earnings dates) are filled the same way, never replacing its own. The tooltip on Rating, Target Δ and the analyst count says where they came from; a Xetra line with no logo of its own borrows its company's. A US OTC ADR the symbol pack listed without a region (Nestlé's NSRGY) now counts as a US line.
- **σ/μ: sturdier option pricing.** Maturities count from the quotes' own session, so a weekend or holiday reads Friday's close (the footnote says so); quotes at the minimum tick and far wings are dropped (they had failed NVO's whole surface); 12M is read at exactly a year between the most liquid expiries either side when the nearest one is thin; and when Yahoo serves a chain with blank quotes, the last good one (up to 4 days old) stands in. NOV.DE now prices from NVO's options at both horizons, and the history estimate shows the analysts too.
- **σ/μ chart.** The y axis spans your range's history and the fan's 90% band, so each range tab rescales (easing in), the E/D flags get a lane of their own above the price, and the curve's mass past the frame is labelled (▲ 4% above). The readouts name the horizon and the price: Pr[S₁₂M > €35], Pr[S₁₂M ≥ €40] (consensus), in the display currency, whole units from 10 up.
- **Portfolios page.** The company search is a filled field (its accent ring shows on focus) and the constituents are filled tags with the ticker as a badge, in all three themes. Clicking "Portfolio Constituents" folds the chips into one line of tickers; the choice is remembered.

## 1.27.2 — 2026-10-18

- **Cleanup, no new features.** Removed code kept for upgrades nobody will make: the data-folder migration (`migrate.py`), the legacy key-file and `~/.convexity/ml_model` fallbacks, the `session.json` conversion, the pre-1.4.5 `IB View` / `Trader View` names, the `heat_prefs` fallback, the single-dict MPT run format, and the installers' copy-keys-from-an-old-checkout step. Keys now come from the environment or `config.json`. A stored `"percentile"` colour mode is rewritten to `"quantile"` by the server.
- Also removed: the unused single-portfolio analytics route, the `cloud_budget` / `w_min` / `w_max` request fallbacks, the unused `requests` dependency, `scripts/density_prototype.py`, and always-true `typeof` guards in `app.js`. `finite_num` and the minor-unit currency map replace second copies (the notifications scheduler no longer raises on a 400-digit number).
- **Fix: the Customize heat-mode control** (Off / 2C-Quantile / Quantile / Min-Max) shared a class with the column-view bar and lost its own styling; it now shows the accent-filled active mode it was designed to.
- Tests: 12 thin files merged into their neighbours (same 1448 tests). Docs: the finished plan files in `docs/plans/` are gone, with their decisions and rules moved into `docs/architecture/backend.md` and CLAUDE.md §10; the stale line-number tables, the vendor-API survey and the pre-package metrics audit are removed; README, SECURITY.md and the architecture notes match the code.

## 1.27.1 — 2026-10-17

- **σ/μ: the stock window's real-world price distribution.** Two toggles after Volume draw where the price may be in 3 or 12 months: Monte Carlo paths ending in a sideways curve, from the listed options (σ) and the analysts' targets (μ), with the analysts' range on the curve and readouts under the chart. Long chains get explicit (GEV) tails, sparse ones a surface fitted over all expiries, a US line shown in another currency its FX risk, and a name without usable options an estimate from its own history, each labelled. Settings → Price distribution holds the assumptions.
- **Refinements from the first look**: today's price is a gauge across the chart with its tag on the left axis; Replay and the right-hand tags are gone, so the curve gets the width; the pill reads 3M | 12M with the date under the curve. The readouts say Pr[S_T > S_0], name the mean for what it is, put the 20% fall as "by the end · at some point", and add the trailing dividend yield and historical vs implied volatility (measured the same way, so they compare). The header reads industry · City (Exchange) · currency, and the detail sections lose their dotted underlines.
- **Earnings and dividends on the chart**: E and D flags on the history; a click shows reported vs expected EPS and how the price (and the S&P 500) took it, or the dividend against a year earlier and its ex-date move.
- **European names**: the US line with the most option open interest is used, and 12M can be read off the fitted surface when the chain reaches 6 months or more. Yahoo has no European option chains, so a name whose US chain is too wide (some European banks today) stays on its history estimate.

## 1.27.0 — 2026-10-15

- **My Investments: notifications and a weekly recap** (issue #1, roadmap Phase 9). While the app is open it checks the shares you hold every 30 minutes in market hours (and once after each close), and the desktop app sends a macOS notification when something new needs a look: a holding above your limit, a big day move, a plan target reached or a review level crossed. Each item notifies once; a seen, snoozed or dismissed one stays quiet, and a dismissed one comes back only a full step worse, exactly like the rail. Price alerts stay in the app. More than three at once fold into one "+n more". Clicking a notification opens My Investments on that item. **Quiet hours** (22:00 to 08:00 by default) hold what came up and send one summary when they end. After the Friday US close, **Your week** sums up the week: return against your benchmark, gain with money in and out left out, best and worst holding, dividends received, what needs a look and next week's earnings and ex-dividend dates, with a dash for anything the app can't support. The Dock icon counts what needs a look and a menu bar icon can switch notifications off. **Settings → Notifications** has the switch, quiet hours, a test and "Check now". In a browser tab, notifications show inside the page. The check only fetches the shares you hold, skips a moment when Yahoo answers badly, and gives way to your own Refresh.

## 1.26.0 — 2026-10-15

- **My Investments: your plan per holding, and price alerts** (issue #1, roadmap Phase 8). Click a holding's row for "Your plan": a target, a review level, a maximum weight and one line on why you hold it, with each level's distance from today and from your average price. A new **Price** column shows the plan as a thin track under the price, green past the target, red under the review level. Reaching a target or falling below a review level goes under **Needs a look** (quoting your why); a holding's own maximum weight replaces the 15% limit for it. **Price alerts** fire once, under For your information. ✕ on a plan item can dismiss it, snooze it for a day, a week or until the next earnings, or open the plan. Settings → Attention can switch each off. A split after you set a level rescales it. Plans are kept in their own file beside your book and never overwritten if damaged.
- **Excel export** says "reading your book" while My Investments is still computing at launch, instead of a bare "exporting".

## 1.25.0 — 2026-10-13

- **Excel export: minutes to seconds warm, readable by anyone.** The export used to run each portfolio and period one after another, each downloading its own prices, currency rates and analyst targets (366 s cold for 10 portfolios, button stuck on "exporting"). Now one shared price download feeds every run (cold is Yahoo's one 10-year download, ~100 s; warm under 1 s), currency rates are cached, dead tickers are retried in parallel, and `fetch_one` keeps the analyst target range so no per-holding call is needed. The button shows its step (downloading prices, analysing n/N, writing), the analytics loop is bounded, and the page gives up after five minutes. New workbook: Read me, Overview, one story-first sheet per portfolio (headline, 1Y and 5Y against the S&P 500 and Nasdaq-100, valuation, analysts, sectors, what drove the return, notes, holdings table), a long Data sheet with units, and Definitions.
- **Settings now holds the Guide.** The topbar "i" button and its overlay are gone; the guide is a Guide tab next to About in Settings, searchable.

## 1.24.0 — 2026-10-13

- **My Investments: the Attention rail** (issue #1, roadmap Phase 7). The rail now tells you what needs a look, calmly, in two groups. **Needs a look**: one holding above a limit (default 15%, funds and ETFs excepted), one sector (35%) or one currency (60%, not the one you view in) above its limit, a holding down 20% from what you paid, and a day move above 3σ. **For your information**: a holding down 25% from its peak, the News read leaning one way while the week's price went the other, and dividends to add. **Upcoming** lists earnings and ex-dividend dates in the next 14 days. ✕ dismisses an item, and it only comes back once it is a full step worse. Every rule can be switched off and every limit changed in **Settings → Attention** (also from the rail's gear and an item's "Change limit"). A count on the My Investments button shows what's new while you are elsewhere (red when something needs a look). Moves and drawdowns count dividends as part of the return, and Yahoo glitches (a x52 day, pence read as pounds) are filtered out, so a bond fund's monthly payout or one bad price doesn't raise an alarm. The rail adds nothing to the page's load time.

## 1.23.0 — 2026-10-12

- **My Investments: holdings depth** (issue #1, roadmap Phase 4). The holdings table gains a **Contribution** column (what each holding added to the period's return, in points; with "Cash and fees" they add up to the Return figure exactly) and each weight now has a **risk bar** beside it (its share of your portfolio's ups and downs, from the last year of daily prices). A **Columns** button turns columns on and off, including News read, Market read, Dividends, Yield on cost and Analyst upside. Under the holdings: Cash, a Total row, and a collapsible **Closed** section with what your sold-out holdings made. **Dividends to add**: payouts Yahoo knows about that you haven't recorded show as one line in Attention; Review lists them with Add and Add all (one Undo). **Export** now includes "Positions" and "Ledger" sheets for your book, in the currency you're viewing.
- **My Investments no longer says "can't be totalled" when Yahoo hiccups.** If Yahoo's split history for a holding fails to load, the app keeps using the last list it saved; if it has never had one, that holding is left out of the totals for the moment (it stays in the table with a "waiting for Yahoo's split history" note) and the page tries again every minute. Before, a failed answer was read as "no splits" for 12 hours, so a pre-split trade looked like selling shares you didn't have.
- **My Investments opens fast.** The window now opens on the last figures it computed (marked "Updated 22:41 · refreshing…") while today's prices load, and the fresh page lands in seconds: a cold compute fell from about 30 s to about 9 s on a book of 20+ holdings (one request instead of two racing, no retry sleeps for stand-in listings, stand-ins remembered for a week, prices and currencies downloaded in parallel, and the server computes the page while the window starts).
- **Holdings headers line up with their numbers** and read better: small caps, a little brighter, the sort arrow no longer pushing the label. "Weight · Risk" is now "Weight & Risk".
- **The My Investments chart** gets SMA 20/50/200 (the same switches as the Portfolio chart), more room around the plot, and "Money you put in" as a solid stepped line labelled at its end, in place of the dashed line that looked like a reference level.

## 1.22.0 — 2026-10-11

- **My Investments: performance** (issue #1, roadmap Phase 3). Return, vs S&P 500 and Your money now show real figures for the period you pick (1M to ALL), and Total profit stays lifetime. The chart draws your value every day, the money you put in, and the same money in the S&P 500 (dividends reinvested). Switch it to Return % to compare your return with the S&P's, and drag across it to measure any span. Your money shows a yearly rate from one year up; its hover card explains the timing effect. A quick-added holding's return starts at its value on its Since day, so the gap from your average price stays in Total profit. Dividends Yahoo knows about but you haven't added are estimated (shown as such, never added to your cash). Pick another display currency and the whole book is recomputed in it, every day at that day's rate. The topbar Refresh works on this page and refreshes your book's prices only.
- **My Investments: imports land on the right exchange.** The exchange a screenshot shows next to a ticker (SBF, IBIS, BM, LSE…) now decides the listing: AIR on SBF is Paris, ITX on BM is Madrid. When Yahoo has no line there, the same company stands in, in the same currency first, and the review says which and why. A London price shown in pence without a currency is caught against the market price, so it is no longer booked at 100 times its cost. Each holding in the review has its own buy date.
- **Full history for young listings.** A holding whose listing is young (a US company's Xetra line) or just renamed (Gedeon Richter on Budapest) no longer cuts the Portfolio tab's history: the same company's older listing stands in, and the chart says so under "About these prices".
- **Finds companies the offline list misses**, like Gedeon Richter: search and Add ask Yahoo directly when the symbol list has no good match.
- **A friendlier way in.** The import box is now a chat-style pill that grows as you type (Enter sends), with "Upload a screenshot" and "Broker statement" chips under it. The review shows one line per holding: name in bold, ticker muted, and the exchange a link to the company's other listings. A ✦ on the left marks what the AI guessed and ⚠ what needs you, instead of purple text. Buy dates are picked year, then month, then day, with "Same as above" and "Don't know the day". The app draws these menus itself, so no more black highlights. The portfolio name and cache age no longer show on My Investments. Typed text like "40 Richter Gedeon at 9640 HUF" now finds the Budapest listing too. There is no "Since when have you held these?" question any more: every row has its own buy date (a holding the screenshot gives no date for starts today, shown faintly until you pick one), and performance counts from the oldest date you entered.
- **Fixes from checking a real broker screenshot:** a positions screen ("GLE SBF") no longer marks every correctly read row as the AI's guess, and a listing with years missing from Yahoo's data (Novartis on Xetra has no prices from 2019 to 2025) is filled from the same company's main listing instead of being drawn flat for five years.
- **My Investments: a clearer top of the page** (owner's layout A1). Under your value, last month's change. Then four figures for the period you pick: Total profit (lifetime, not counting the money you put in), Return with the S&P 500's beside it, Change in portfolio value with the money you put in or took out, and Volatility with Sharpe and Sortino. "Your money" and the timing effect moved into the Return card, and the "pp" figure is gone. On the chart, the S&P 500 line now starts at your value on the first day of every period, and clicking it in the legend hides or shows it. Drag across the chart to measure a span's return in Value mode too. The holdings table sorts by any column (click the header; a third click returns to your order) and rows can be dragged into your own order.
- **Imported holdings start at their market value**, as designed: Apply was dropping that flag, so each holding was booked as bought at its average price on its date, and the gap to the market price showed as a one-day loss or gain (an ALL return of −71% on a real book). Books imported before this fix read correctly without being changed.
- **Numbers read 238,488 everywhere**, whatever the Mac's region (a dot-grouping region showed "$238.488", and the import review could misread 1.234 as one).
- **The import review's € sits next to the price** ("€48.46"), like the rest of the app.
- **The Portfolio tab says what its My Investments view tests**: today's holdings at today's weights through the whole period, with your actual return beside it.
- **Compare with more than the S&P 500.** A "vs" menu above the My Investments chart picks the S&P 500, Nasdaq-100, Euro Stoxx 50, Nikkei 225, KOSPI 200 or MSCI World. Each is priced through a fund with its dividends reinvested (Yahoo's index lines leave the dividends out and would flatter you), in your display currency. The comparison line is now red and dashed, and every label, the Return figure's sub-line and the hover cards follow your pick.
- **A default currency in Settings → General.** The app opens in it (Euro, say), on My Investments and the Portfolios tab alike. The topbar switch still changes the currency, until you close the app. Saved with your data, so the desktop app keeps it.
- **The desktop app now remembers its settings between launches**: column sort and order on My Investments, the chart period, a hidden comparison line, the theme. It was forgetting all of them each time it closed, because its web view kept nothing on disk. A change made in the last few seconds before ⌘Q can still be lost.
- **Hover cards with real formulas.** My Investments' Total profit, Return, Change in portfolio value and Volatility cards show their equations typeset, the "=" signs lined up, with your own numbers in them. The Volatility card shows five bands from very calm to wild with yours lit up, the benchmark's volatility beside it, and Sharpe on a line from poor to great.
- **The holdings table no longer comes back tiny.** With Fit to screen on, a refresh or a window resize while another page was showing measured the hidden table and shrank it to its smallest size.
- **"Portfolio" is now "Portfolios"** in the top bar.
- **One period selector everywhere.** The period buttons on My Investments, the Portfolios chart, a stock's detail window and the News page (window and timeline) are now a single pill with the chosen period as a raised pill inside it, like the Value / Return % switch. On My Investments, "vs" now sits halfway between that switch and the benchmark picker.
- **Rec Δ6M, MSPR and news for European listings.** Finnhub's free plan answers only US tickers, so it is now asked for the company's US listing: TTE for TTE.PA, KO for CCC3.DE, REPYY for REP.MC. Analyst trends fill in for almost every company, from Yahoo when there is no US listing (Philogen). MSPR shows for US companies on European lines (Coca-Cola on Xetra); a European company's n/a now says why: its insiders don't file SEC Form 4. News reads come through for these names after a news refresh, and every tooltip names the listing the data came from. European rows no longer spend three Finnhub calls each on every build for nothing.
- **Yahoo's news feed stopped answering** (for every ticker, US ones too). The app falls back to Yahoo's search news: by ticker for US lines, by company name for the rest ("repsol", "societe generale"), keeping only stories Yahoo tags with one of the company's listings. BNP Paribas went from 16 to 33 headlines a week.
- **Broker exchange codes in the Add box.** `AIR SBF`, `IBIS:SAP`, `ITX BM`, `NVDA NASDAQ.NMS` resolve to AIR.PA, SAP.DE, ITX.MC and NVDA, the same codes the import reads. `IBIS:NOV` used to become NOV Inc. instead of Novo Nordisk.
- **Settings → My Investments → Clear my investments**, with Undo and a dated copy kept in the data folder. Selected text is readable in light mode. Names like "Iberdrola," lose their stray comma.

## 1.21.0 — 2026-10-06

- **Bring your investments in with AI** (issue #1, roadmap Phases 5 and 6). The empty My Investments page is now one box: paste what your broker app shows, type it in your own words, or drop screenshots (a phone's activity or holdings screen), PDF statements (scanned ones too), CSV or Excel files. NVIDIA NIM reads them, and you check everything in a review table before anything is added. What the AI guessed is purple and what it needs from you is amber; every company is checked against the symbol list, and a £ or € price picks the right listing. A sale your book can't cover, or a total that doesn't add up, is flagged with a one-click fix. Apply adds it all as one step with one Undo. A holdings screenshot is compared with what you already hold, and a company you correct is remembered next time. "+ Add" opens the same box, with "By hand" one click away.
- **Adding and editing by hand is friendlier**: a card with the company, its price today, big number fields, quick dates (today, a year ago, or any day) and the result as you type. The same card edits an entry in Activity.

## 1.20.0 — 2026-10-06

- **My Investments: your real book** (issue #1, roadmap Phase 2). Add holdings and transactions by hand (buy, sell, dividend, cash in and out, fees, splits) from an "+ Add" popover. The price fills itself from that day's close. Value, this month, total profit (held, sold, dividends, fees) and every holding are now computed from your entries, with average cost, cash and splits handled. The rail switches between Attention and Activity, where every entry can be edited in place. Every change can be undone (toast, buttons, ⌘Z). A change the ledger can't book, such as selling more than you hold, is explained in plain words. Performance figures arrive in the next phase and show a dash until then.
- **Your book in the Portfolio tab**: a red "My Investments" pill, pinned first, mirrors your real holdings, weighted by today's value. Analytics, News and Optimize work on it; it is read-only there.
- **My Investments, the page shell** (issue #1, roadmap Phase 1): a new first tab for your real book, separate from the research tabs. It shows your value and this month's change, Total profit, Return against the S&P 500, a daily value chart, holdings by company name, and a calm attention rail; details sit in hover cards. Until holdings can be entered (Phase 2) it shows its empty state.

## 1.19.5 — 2026-10-05

- **The app icon is back to what it was before 1.19.3**: the dark tile, the same in every theme, with the system's own glass rim. The theme-following icon, the Dock-tile workaround and the compiled closed-app icon are removed to keep the app minimal.

## 1.19.4 — 2026-10-05

- **No glass rim on the closed app's icon either**: the app now ships its icon in Apple's newer format with the shine switched off, so Finder, Launchpad and the Dock show the flat logo even when Convexity is closed. It is white in macOS Light mode and black in Dark mode; once the app runs, it follows the app's theme.

## 1.19.3 — 2026-10-05

- **The app icon follows the theme**: a white tile in Light, black in Dark and Bloomberg. While the app runs it no longer has the glass rim macOS 26 adds to app icons (top-left and bottom edges). The closed app's icon in Finder and Launchpad still has it: removing that needs Xcode.
- **New README**: what the app is for, the install command up top, and five fresh screenshots of a demo portfolio.
- **Fixed**: a two-word theme like "cybersecurity companies" was searched as a company name (it found The TJX Companies); it now goes to the AI like longer themes. Tickers separated by spaces (`AAPL MSFT NVDA`) are read as a list.
- **Fixed**: a reference-pack test failed between local midnight and the UTC date change.

## 1.19.2 — 2026-10-04

Polish from the user's review of 1.19, plus an adversarial review.

- **Classic data colours are back**: the holdings table, Per-holding consensus and returns use the pre-1.19 green/red (and the old heat blue for P/E and weight). Navy & Denim is now for buttons, tabs and accents only.
- **Dark mode is "Ink"**, a near-black (#0a0e14) with navy-tinted instead of gray surfaces; the desktop loading screen matches it (it still had the old colours).
- **Portfolio analytics** is back on the News cards' gray, with the chart in its own white rounded card so it stands out (still at most two levels of box). Section dividers are a little bigger and thicker.
- **Contribution to return** shows company names (with the industry) in the table and the chart, sorted by name; the Table / Chart switch is a rounded segmented control; the table header now stays visible while scrolling.
- The status bar no longer says "News read n/m scored"; a failed News read still shows a warning.
- **Fixed**: the "Run optimization" button had lost its blue style; the Optimize per-company tooltip was white in dark mode; the chart-type menu works with the arrow keys, closes when you Tab away, and no longer swallows Esc after a redraw.
- Removed two functions that newer code had replaced and a few unused style rules.

## 1.19.1 — 2026-10-04

Polish on the 1.19.0 redesign, and the README retaken for it.

- **Chart-type menu** is a rounded pill with a rounded, themed menu (the native dropdown painted a black bar in light mode). Esc closes the menu, not the stock window behind it.
- **Search box** is easier to see as the place to type: a 2px accent-tinted border, a glow when focused, a little taller.
- "Constituents" now reads **"Portfolio Constituents"**.
- **Portfolio analytics**: the lines between cells stop short of the sheet's edge, so they read as separators rather than boxes; the sector, market-cap, contribution and rating-distribution bars are fully rounded pills; the contribution table's headers keep their hover explanations without the dotted underline.
- **README**: all screenshots retaken on the new design with a demo portfolio of public tickers, plus a section and two screenshots for the AI company search.

## 1.19.0 — 2026-10-04

UI redesign, part 1: colour, fewer boxes, Settings, TradingView-style charts.

- **New colours: "Navy & Denim".** Morgan Stanley's blue (#187ABA) is the one accent, on deep-navy text instead of near-black, with blue-tinted neutrals instead of GitHub's grays; the row highlight is pale blue instead of yellow. Dark mode is navy, with dark text on blue buttons (white on that blue was hard to read). Chosen from five directions in a design lab.
- **Fewer boxes.** A portfolio used to nest four boxes (the gray tab body, the Analytics box, each chart card, the content). Now the search and constituents sit on the page, "Constituents" and "Portfolio analytics" start with the same rule as HOLDINGS, and the analytics are one sheet whose sections are separated by hairlines.
- **Settings in the style of the Claude Code app**: the sections are tabs across the top (the selected one is a filled pill), bigger text, fewer lines, rounder corners. A search shows how many settings matched on each tab; Left/Right move between tabs; on a narrow window the tabs wrap instead of being cut off.
- **TradingView-style charts.** The stock chart and the portfolio chart offer HLC area (the new default), candles, hollow candles, OHLC bars, area and line, with volume in its own pane (green when the interval closed up, red when down). Hovering shows open, high, low, close and volume; on long ranges candles become weekly bars and the tooltip says which days a bar covers. 1M/3M/6M charts skip nights and weekends, so intraday candles sit side by side, and the S&P / sector overlays follow the stock's own bars there. Every return, the hover dots and the drag-measure still use the exact closes. Bad high/low prints in Yahoo's data (VOD.L once printed a high of 357 on a 176 close) are capped so they cannot squash the chart.
- **The portfolio chart's bars are built from the holdings** (a portfolio has no traded high, low or volume): each holding's open/high/low against its own close, combined exactly as the daily-rebalanced portfolio would be, which gives an upper bound for the high and a lower bound for the low; volume is the holdings' weighted traded value. Settings → About explains it. Portfolios saved before this version pick the bars up automatically.
- **Search box**: the Close button and the × inside the box are gone; pressing Enter on an empty box clears the results.
- **Refresh** no longer shows a thin blue bar when idle; the progress fill appears only while a refresh runs.
- **Fixed: a reload lost a new portfolio tab** until its first refresh, opening an empty "Untitled N" instead (since 1.18.1). The tab is remembered from its first edit.
- Removed dead code found by an adversarial review: eight unused frontend functions, unused stylesheet rules, an unused Finnhub earnings call, an unused news entry point and an old repo-path helper.

## 1.18.1 — 2026-10-04

Portfolio tab polish (follow-up to #6).

- **Constituents are chips, not a text box**: each company shows by name with its ticker in small type, and ✕ removes it. **Update Portfolio** and **Save as New Portfolio** are gone: an edit is saved at once and **Refresh turns red** (and the tab gets a dot) until you refresh. **+ New portfolio** opens "Untitled N", saved under that name on its first edit; double-click the tab to rename it.
- **Paste a list into the search box** (`AAPL, microsft, Novo Nordisk`): each part becomes one card, all preselected, and anything not found is named. A typed ticker keeps that exact listing.
- **Search box and chips are fully rounded pills**, and the portfolio tabs sit on the page with the open portfolio in the gray panel below them, like browser tabs.
- **Fixed "Yahoo's screener did not answer"** right after launch: yfinance shares one cookie and crumb across threads, and every 404 during the startup warm-up (a delisted ticker) resets it, so for ~35 s every screen got HTTP 401, retries included. Searches now use their own Yahoo session, which nothing else can reset, re-minted on a 401, with yfinance's as the fallback.
- **Search results read better**: each card shows the company name, then its ticker and exchange in gray, then market cap and 1-year return next to the criteria. **Show more** opens a full-screen table of every result, sortable by any column and filled in as you scroll, replacing "Show next 5". An AI badge in the search box marks searches the AI read, and the ranking's reason moved into the rank chip's tooltip.
- **A card adds the company's most traded listing** (NVO for Novo Nordisk, 7203.T for Toyota; the Nasdaq line on a Nasdaq screen), and "Also listed on" now lists only exchanges someone would buy on: German regional exchanges, order books, OTC lines and depositary receipts are left out.
- **Smarter reading of requests**: "big tech in nasdaq with small leverage" now means Technology, the Nasdaq exchange, D/E < 0.5, ranked by market cap. Before, it ranked by lowest D/E and returned companies with no debt at all. Size words rank by size, vague amounts ("low debt", "high dividend") become moderate filters you can edit, exchanges are their own filter, and a ranking by return on equity only considers profitable companies. A live test set of 20 requests (`scripts/eval_search.py`) passes in full.
- **Better AI rankings and themes**, found testing with a live NVIDIA key: "best" no longer copies the rule parser's market-cap placeholder, and the model is told to pick a quality, growth or value metric the user did not already filter on. A ratio ranking is among companies above $1B (USD, from the pack) unless you add a market-cap filter, because over every listing it was led by microcaps with 400% ROE. "Lowest first" excludes negative values (negative equity or a loss is not low D/E or a cheap P/E). A theme's AI picks outside its own sectors and industries are dropped and named (Philip Morris was offered as a GLP-1 maker).

## 1.18.0 — 2026-10-04

Company search (#6).

- **Find companies without knowing the ticker.** A search box above the Constituents editor takes a name (`novo nordsk` → NOVO-B.CO), a sector and region (`European banks`), or criteria (`best tech companies with D/E < 0.8 and current ratio > 1`). It shows the query it ran as chips you can edit or remove, the top five as cards with each criterion's value, and **Add** puts the companies you pick into the portfolio.
- **The AI step is optional and checked.** With an NVIDIA key, a query the rules cannot fully read goes to the same model as the News read: it can answer themes (`GLP-1 drug makers`) and choose the ranking for "best". Every company it names must exist in the symbol list, or it is dropped and counted. Anything nobody could use (`founded before 1990`) is shown struck through with a warning, never silently dropped.
- **Every listing Yahoo has, offline.** A weekly *symbol pack* (equities in 59 regions, ETFs, mutual funds, major indices — about 470,000 listings with sector, industry and USD market cap, grouped into ~43,000 companies, ~18,000 ETFs and ~317,000 funds) is built by a new workflow and downloaded like the reference pack, behind the same Settings switch. Each company is shown on its home exchange, with its other listings one click away. It replaces the US-only symbol database that only `convexity build-symbols` could create, so new installs now resolve typos and company names too; `build-symbols` now builds the pack (CI).
- **Typed company names now resolve to the home listing**: `Novo Nordisk` builds NOVO-B.CO (Copenhagen, DKK) and `Toyota` 7203.T, where the old US-only list gave the US line. Type the ticker (NVO, TM) to keep the US listing.
- **The Market read looks company names up one ticker at a time** instead of holding the whole symbol list in memory (~470,000 rows would have been ~100 MB); the names it uses are unchanged.
- Criteria run on Yahoo's screener (about 20 metrics: valuation, leverage, liquidity, profitability, growth, dividends, beta, momentum, short interest). Units are converted in one registry: the screener stores D/E in percent and ROE as a percentage, Yahoo's quote data stores ROE as a fraction, and the screener's market cap is in local currency, so size filters and ranking run in USD here.

## 1.17.2 — 2026-09-29

Python 3.14 (#17).

- **Runs on Python 3.14**, the latest stable release, and only on it: `requires-python = ">=3.14,<3.15"`, and the installers, CI and the dev checkout fetch 3.14 through uv. Re-run the installer to move an existing install. Dependencies re-locked at their latest versions (numpy 2.5, scipy 1.18, openai 3.22). Measured against 3.11, speed is unchanged: the heavy work is numpy / pandas / numba / rapidfuzz, which are compiled, and the network.
- **Fixed a SQLite handle leak** in the symbol database: `with sqlite3.connect(...)` commits but never closes, so every lookup reload left a connection open (3.14 now warns about it). Connections are closed after each use.
- **Tidied, no behaviour change**: dropped `from __future__ import annotations` (62 files; PEP 649 makes it redundant), `datetime.UTC`, `X | None`, `collections.abc`, `contextlib.suppress`, and removed fallbacks for "optional" packages that are in fact required (rapidfuzz, openpyxl, the app's own news modules): their untested code paths could never run. ruff now enforces these idioms in CI (`UP`, `C4`, `PIE`, `SIM`, `FURB`). About 240 fewer lines.

Adversarial review of 3.14 (#17).

- **β(SPY) and ρ(SPY) now show for non-US stocks** (the stock detail header). They were blank for every London, Tokyo, Frankfurt… listing: the two price series were joined on timestamps stamped at each exchange's local midnight, which never match. Listings outside US hours now use two years of weekly returns, because their daily moves lag New York's and a daily beta understates it (Toyota: −0.09 daily, 0.37 weekly). The same timezone slip put London prices one day early in the portfolio chart whenever a symbol missed the bulk download.
- **The API answers bad requests with 400, not 500 or silence**: every POST validates its body up front (a JSON object, under 32 MB, read no further than that), and `/api/refresh-job` with wrongly typed fields no longer drops the connection. Found by fuzzing every route; a regression test covers each one.
- **The Mac installer stops at once on an Intel Mac or a Rosetta terminal** with a plain message, instead of failing minutes later compiling LLVM (numba ships no Intel macOS build).
- **`Launch Dashboard.command` keeps the iCloud workaround working across Python upgrades**: when uv had to rebuild the venv it replaced the `.venv` → `.venv.nosync` link with a real folder that iCloud then hides.
- Removed the unused `/api/quotes` route and the portfolio's country exposure, which was always 100% "Unknown" and shown nowhere.
- Checked unchanged: the Market read scores are bit-identical on 3.11 and 3.14, and portfolio analytics agree to the last bit apart from Python 3.12+'s more exact `sum()`.

## 1.17.1 — 2026-09-29

One logo (icon.svg).

- **The Dock icon now matches the loading screen**: the four candlesticks on the dark tile, instead of on the light grey plate macOS 26 added around the old transparent icon. The logo now has one master, `icon.svg`, and the app icon, splash, window icon, Windows icon and the README header are all generated from it; a test fails if they drift or a second logo appears. Re-run the installer to get the new Dock icon.
- **README**: the logo sits beside the title, every screenshot is in dark mode, a new one shows the stock detail view, and the column table gives each Default-view column's definition in LaTeX, checked against the code (it had P/S, which is not in the Default view, and missed EPS Surp., Rec Δ6M, MSPR and NS).

## 1.17.0 — 2026-09-29

Metric explanations and the contribution table (#5, #7, #8).

- **Optimize → Compute budget** has a proper explanation on the "i": a table of what Light / Standard / Dense buy (time, frontier points, cloud points), what the bootstrap replicas and the CVaR band are, that the optimisation itself is the same at every budget, and when each one is worth it.
- **Every metric explains itself.** Formula tips (formula, meaning, typical range) on the Optimize side panel (expected return, VaR, CVaR, the bootstrap band, max drawdown, CDaR, volatility, cash, analyst views, active assets) and on the stock detail rows that had none (earnings growth, ROA, current ratio, dividend yield / rate / payout / ex-dividend date). Tips inside the Optimize panel no longer get cut off by its scroll area.
- **Excel export explains itself**: every header has a hover comment with the definition, and a new last sheet, **Definitions**, lists every metric with its formula, meaning and typical range. The holdings sheet drops columns that repeated the analyst block (PEG, dividend yield, analyst count and rating) and nested data that could only show as "[n keys]", and gives the remaining ones readable headers (Current Ratio, Quick Ratio, SMA 20/50/200).
- **Contribution to return**: each holding's contribution is split into **W×R** (weight × its own return) and **Compounding** (what daily rebalancing and compounding add or take away), which add up exactly; a Total row; every column sortable; a bar in each contribution cell; and a **Table | Chart** toggle whose chart is a waterfall building up to the period return. Sort and view are remembered.

## 1.16.1 — 2026-09-29

Metrics audit (`distribution` branch): every formula, unit and explanation checked against corporate-finance and quant conventions and against live Yahoo data (details in `docs/METRICS_AUDIT.md`).

- **D/E is a percentage** and now says so: "78.4%", with the formula × 100% (Yahoo's figure; 100% means debt equals equity).
- **Foreign listings are right.** For ADRs and London names that report in another currency (TSM, TM, BABA, NVO, SHEL.L…), EV/EBITDA, EV/Revenue, P/S, P/B and FCF yield are recomputed in one currency — Yahoo's own figures mixed dollars with yen or Taiwan dollars (Toyota's ADR showed P/B 15.3 instead of 0.9). London market caps are no longer shown 100× too small, and revenue and free cash flow in the detail view are converted from the currency they are reported in.
- **Cap-weighting across currencies** uses dollar market caps: a Tokyo-listed name no longer swamps the portfolio because its cap is quoted in yen. The same applies to the size buckets, the average market cap, the optimiser's market prior and the Excel export.
- **Dividend yields** under 1% and on London listings are right (Yahoo reports them in percent).
- **YTD and every period return** now start from the previous close (YTD from the end of last year), so the first day's move is no longer missed.
- **Sharpe and Sortino** subtract the risk-free rate (the 13-week T-bill in USD; 0 for other currencies, as stated in the tooltip). New: the **information ratio** against the selected benchmark.
- **Portfolio P/E, P/S and EV/EBITDA** are look-through (weighted harmonic) multiples, the index-provider convention; negative multiples show n/a instead of looking cheapest; the P/E column no longer slips in a forward P/E for loss-makers.
- **Contribution to return** now adds up to the portfolio's return exactly; the analyst rating mix weights each holding's share of ratings, not its analyst count.
- Optimiser: analyst views include the dividend yield (a price target is a price return), and the Ledoit-Wolf covariance shrinkage uses the full published estimator.
- Track record hit-rate intervals account for same-day calls not being independent.
- Tooltips, the Guide, the optimiser Guide and the Excel headers corrected where they described a different calculation (forward P/E, growth rates, beta, 52-week range, units).

## 1.16.0 — 2026-09-28

Roadmap Phase 8 (`distribution` branch): the reference pack.

- The S&P 500 constituent list ships with the app (`src/convexity/data/sp500.json`, source and date recorded in the file) as the fixed universe of the daily reference pack. Public index membership only.
- New command `convexity build-reference-pack --out DIR [--limit N] [--previous DIR]` builds the reference pack: news for the universe (Finnhub + yfinance, the app's own fetch and rate limits), the Market read only (the local model, SHA-256 checked — no LLM), forward returns once known, written as `anchor.json.gz`, `history.json.gz` and `manifest.json`. Only tickers, dates and scores — never a headline, summary or link. It reads its Finnhub key from the `FINNHUB_API_KEY` environment variable only, and a degraded run (fewer than half the names scored) writes nothing. `--returns-only` just checks that the prices can be fetched.
- **Reference data (S&P 500).** The app downloads the daily reference pack from this project's GitHub release at most once a day (at launch and when news refreshes), checks every file against the pack's manifest (SHA-256, size caps, a strict format that only allows tickers, dates and numbers) and otherwise ignores it — a failed or odd download is logged and the previous copy stays. **Settings → Models & Data → Reference data** shows its date and coverage, has **Check now**, and a switch to turn it off (the download reveals to GitHub that a copy of Convexity is running, never what you hold).
- **A calibrated Market read from day one.** Until the app has 200 Market reads of its own, the percentile is ranked against the reference data (the same model's last 90 days over the S&P 500) instead of the 2023 backtest; the News tab names which one it is ("vs 500 S&P names, last 90 days (reference data, 1 day old)"). Your own reads take over as soon as there are enough.
- **Track record: "Model (500 names)".** Next to "Your holdings", the Track record can show the Market read scored across the S&P 500 from the reference data — the same date-clustered statistics on a far larger sample, so there is an answer long before your own history is big enough. (The News read is not in it: it runs on your own keys.)
- New workflow `.github/workflows/reference-pack.yml` builds the pack every weekday after the US close (and on demand) from the same commit as the app, and replaces the three files of the rolling `reference-pack` release. It never commits to the repository; only its publish job can write, and the Finnhub key is an Actions secret used by the build step alone. A `yahoo-check` run tests first that Yahoo answers from GitHub's servers. Only a missing release starts the pack's history afresh — any other failure to fetch the previous pack fails the run — and a publish that broke off half-way is repaired by the next run instead of blocking every later one.

## 1.15.1 — 2026-09-28

Roadmap Phase 7 (`distribution` branch): repository tidy-up, for the v2.0.0 release.

- The package moved to `src/convexity/` (the standard `src/` layout). Nothing changes for installed apps or your data; developers run the same `uv sync` / `uv run convexity`.
- **Tidier repository root.** The Windows installer, the update scripts and the macOS dev launcher moved to `packaging/`. `install.sh` stays at the root, so the macOS/Linux one-liner is unchanged; the **Windows one-liner is now** `irm https://raw.githubusercontent.com/ithakis/Convexity/main/packaging/install.ps1 | iex` (the old `main/install.ps1` address stops working with this release).
- `build_symbol_db.py` is now a command, `convexity build-symbols`, so an installed app can build its fuzzy ticker database too. The old `dashboard.py` shim is gone: run `convexity` (or `python -m convexity`).
- README: status badges, the install command per OS, what you need (free Finnhub + NVIDIA NIM keys, added in Settings → API keys), where your data lives, how to uninstall, and an up-to-date architecture overview.
- GitHub issue forms for bug reports and feature requests (blank issues off; security reports go to the private channel in SECURITY.md).
- The engineering notes are split: `CLAUDE.md` keeps the rules, the file map and an index of the gotchas; the deep sections moved unchanged to `docs/architecture/` (backend, news, security, frontend, mpt, ci, desktop, jobs).
- Developer tooling: ruff replaces pyflakes (config in `pyproject.toml`); lint and formatting are now blocking in CI, after a one-off `ruff format` of the codebase.

## 1.15.0 — 2026-09-28

Roadmap Phase 6 (`distribution` branch): API keys in Settings.

- **Settings → API keys.** Enter the free Finnhub and NVIDIA NIM keys News needs, test each with one cheap call (works / rejected / rate-limited / can't reach the provider), or remove it — with links to where to get them. No more hand-editing `config.json`.
- **Keys take effect immediately** — no restart. Saving a new NVIDIA key also clears an earlier "key rejected" state, so the News read retries straight away.
- **First-run banner**: "Add your free API keys to enable News" until both keys are set; it can be dismissed.
- Keys stay private: stored only in `config.json` in the data folder (readable only by you), never shown back, logged or sent anywhere but the provider — the page shows only whether a key is set and where it comes from. A key set by environment variable still wins, and Settings says so. A `config.json` that is not valid JSON is never overwritten; Settings says to fix or delete it. The key routes only accept requests from the app's own page, so another website open in the same browser cannot change or remove a key.
- **Other websites can no longer touch your portfolios.** The app's server only listens on your own machine, but any web page open in your browser could still send it requests — enough to overwrite, rename or delete a saved portfolio, start refreshes that spend your API quota, or (by a trick called DNS rebinding) read your holdings. Every request now has to come from the app's own page; anything else is refused.

## 1.14.2 — 2026-09-28

Fixes from the Phase 3 verification findings (`distribution` branch).

- **Old data left behind by the move into the data folder is now visible.** When an old file and a different copy in the data folder both exist, the app uses the data-folder copy and never overwrites either — that used to be one log line. Now a banner says so, and Settings → About lists each old file with what to do (move it over the file in use, or delete it); the notice clears once that is done.
- **The app keeps port 8765 when restarted.** Its free-port check was stricter than the server's own bind, so for ~30 s after any restart the app moved to 8766+ (and a bookmarked `localhost:8765` stopped working). A port another app is actually using is still skipped.
- Developer checkout inside iCloud-synced `~/Documents`: iCloud hides every file in `.venv`, which broke `uv run` and the desktop window. The real venv now lives in `.venv.nosync` (a name iCloud leaves alone) with `.venv` as a symlink; `Launch Dashboard.command` sets this up by itself when it finds the problem.

## 1.14.1 — 2026-09-27

Roadmap Phase 5 (`distribution` branch).

- **The Market read works on a fresh install.** When the model is missing, the app downloads it in the background on first launch (from the `model-mlsent-v1.1` GitHub release, ~1.4 MB), verifies it against a SHA-256 pinned in the code, installs it and starts the Market read — no restart. Startup never waits for it.
- Settings → Models & Data shows the download (progress, installed, or the reason it failed) and a **Retry download** button; failures are also in the log and the Track record.
- A model folder that is present but incomplete (emptied or half-copied by hand) is treated as missing: its contents are moved aside to `mlsent-v1.1.incomplete-<time>` (never deleted) and the model is downloaded again; Settings offers Retry in that state too.
- Safe by construction: https only, the checksum is checked before the archive is opened, and only the six expected model files are extracted (absolute paths, `..`, links and anything unexpected are rejected).
- `ml/scripts/10_export_artifact.py --tarball` builds the release asset reproducibly; the model release procedure is in CLAUDE.md §4. The asset is published as the `model-mlsent-v1.1` release (a data release, separate from the app's `vX.Y.Z` releases).

## 1.14.0 — 2026-09-27

Distribution work, roadmap Phases 2–4 (`distribution` branch): an installable package, user data outside the code, and one-command installers on uv. conda is retired.

- **One-command install** (Phase 4): `curl -LsSf https://raw.githubusercontent.com/ithakis/Convexity/main/install.sh | bash` on macOS/Linux, `irm .../install.ps1 | iex` on Windows. The installer gets [uv](https://docs.astral.sh/uv/) if needed, installs `convexity[desktop]` from the latest GitHub release with `uv tool install` (from the release's source archive, so git is not required), checks the result with the installed interpreter, and builds `Convexity.app` (macOS) or Start Menu + Desktop shortcuts (Windows). Running it again updates; `update.sh` / `update.ps1` just do that.
- macOS: the installer checks for Homebrew `libomp` (needed by the Market read's LightGBM model) and offers to install it.
- Upgrading from a checkout: API keys in `.finnhub_key` / `.nvidia_key` next to the installer are copied into the data folder's `config.json` (never overwriting an existing key), since an installed package cannot find them in the checkout.
- **conda retired**: `requirements.txt`, `environment.yml` and the Miniforge / `pt` env code are gone. Development is `uv sync` / `uv run`; `Launch Dashboard.command` runs `uv run convexity`.
- The app icon ships inside the package (`convexity/assets/icon.png`), so an installed app has its splash and window icon.
- In-app fix hints (missing-dependency banner, Settings → Models & Data, Updating) now point at the installer instead of `./update.sh` + conda.
- CI: new `tool-install-smoke` job (installs the package as a user would and boots it); the macOS and Windows jobs now run the whole installer end to end instead of only the icon/shortcut commands. Dependabot watches `uv.lock`.

- **`pyproject.toml` is the dependency manifest** (hatchling, version read from `convexity/__init__.py`), with a committed `uv.lock`. Extras: `desktop` (PySide6), `dev` (pytest, ruff, pyflakes), `train` (duckdb, flaml). Python 3.11–3.14 (the test suite passes on 3.11 and 3.14).
- **Entry points:** `convexity` (browser mode) and `convexity-app` (desktop window) — `uv sync --extra desktop && uv run convexity-app`.
- CI installs through uv from the lockfile (`uv sync --locked`) and fails when `uv.lock` is stale.
- `scripts/check_dependency_manifests.py` checks `envcheck.REQUIRED` against `pyproject.toml`.
- Documented: lightgbm from PyPI needs Homebrew `libomp` on macOS (conda-forge's build does not).
- **User data moved out of the repo folder** (Phase 3). New `convexity/paths.py`: a per-user data folder — macOS `~/Library/Application Support/Convexity/`, Windows `%APPDATA%\Convexity\`, Linux `$XDG_DATA_HOME/convexity/`; `CONVEXITY_HOME` overrides. Inside: `state/*.json` (views, watchlists, mpt, column_views, news, sentiment_history — the old `.convexity_*.json`), `models/<version>/` (was `~/.convexity/ml_model/`), `symbol_db.sqlite`, `config.json` (API keys) and `logs/desktop.log` (was `~/Library/Logs/Convexity.log`).
- Fixes: an installed wheel (`uv pip install`) wrote the user's watchlists into `site-packages/convexity/`, where an upgrade would delete them. The migration rescues such a file.
- **Automatic migration on first launch of the app** (`convexity/migrate.py`; a plain `import convexity` never migrates): copy → verify size + SHA-256 → remove the old file. Never overwrites an existing destination, safe to interrupt and to re-run, never fatal. `python -m convexity.migrate --dry-run` shows what it would move. With `CONVEXITY_HOME` set it migrates nothing unless `CONVEXITY_LEGACY_ROOT` / `CONVEXITY_LEGACY_HOME` name the source.
- API keys: environment variable → `config.json` (`finnhub_api_key`, `nvidia_api_key`) → the old `.finnhub_key` / `.nvidia_key` files, which keep working for this release (logged when used, never deleted). The old model folder and a checkout-root `symbol_db.sqlite` also stay readable as logged fallbacks.
- Tests always run against a temp data folder (`tests/conftest.py`).
- Settings → About shows the data folder (`/api/health` carries `data_dir`). Two app instances launched at once migrate safely without false conflict warnings. A malformed `config.json` is reported in the log instead of silently ignored.

## 1.13.1 — 2026-09-26

Housekeeping before the distribution work (roadmap Phase 1, `distribution` branch). No app behaviour changes.

- README no longer claims the launcher opens a browser (removed in v1.12.3); it prints the URL.
- The root wishlist file is retired: its still-open items are now GitHub Issues (labels `feature` / `idea`); the shipped ones were dropped.
- `docs/Finance & Market Data APIs.md` renamed to `docs/market-data-apis.md`.
- `.github/dependabot.yml`: weekly version updates for pip and GitHub Actions (reviewed by hand, never auto-merged).

## 1.13.0 — 2026-09-26

- **Public repository: `ithakis/Convexity`.** History was rewritten before publication so no runtime state (holdings, watchlists, weights, optimizer runs), local settings or personal email is in any commit; the old private repo is archived.
- **Full internal rename** to Convexity: package `convexity/` (`python -m convexity`, `python -m convexity.desktop`), state files `.convexity_*.json`, model directory `~/.convexity/`, bundle ID `com.ithakis.convexity`, log `~/Library/Logs/Convexity.log`. Existing installs migrate automatically on first launch (`convexity/migrate.py`: atomic rename, never overwrites, never fatal). Re-run `install.sh` / `install.ps1` once to rebuild the launcher.
- **Security hardening:** CI `secrets` job (gitleaks over full history + forbidden-file check), actions pinned to commit SHAs with a read-only default token, a stricter local commit guard (runtime state, `settings.local.json`, SQLite, absolute home paths), `SECURITY.md`, and CLAUDE.md §18 "Security & public-repo rules" for AI agents.
- Removed hardcoded home-directory paths from docs and hooks.

## 1.12.3 — 2026-09-26

- Renamed the app to **Convexity** — "A portfolio optimization app built for long-term horizon investing." (window title, splash, page title, Settings → About, Excel export, installers, docs). Bundle ID, package name and log path unchanged so existing installs keep working.
- Risk & Return benchmark picker is now a styled popover (pill trigger, check-marked options, keyboard navigation) instead of a native `<select>`.
- The benchmark pick only drives the Risk & Return stats; the portfolio chart always compares against the S&P 500.
- Browser mode no longer launches Chrome on start — it prints the URL instead.

## 1.12.2 — 2026-09-26

### Portfolio chart: correct moving averages, TradingView-style measure, benchmark picker

- **Moving averages now span the whole chart.** Analytics fetches at least 200
  trading days before the displayed period and computes SMA 20/50/200 on that
  wider window, so an SMA no longer starts a third of the way across the
  chart. Only where truly no earlier data exists (MAX range, a recently
  listed holding) does an average start on fewer bars.
- **Drag-to-measure is transient, like TradingView.** While the button is
  held, a shaded band and a floating badge show every plotted line's return
  over the span; both vanish on release. Replaces the old design where a
  selection persisted until Esc or a click elsewhere, and its bottom summary
  bar (now removed).
- **Benchmark picker.** "vs SPY" in Risk & Return is now a dropdown — S&P 500,
  Nasdaq-100, Sector mix, Euro Stoxx 50, Nikkei 225, KOSPI — driving the
  comparison column, Beta/R²/Tracking error and the chart's comparison line.
  Nasdaq / Sector-mix overlays now list their period return under Risk &
  Return instead of the chart legend.
- Non-USD holdings and the Sector-mix blend are now FX-converted in a display
  currency other than USD (previously left in native currency).
- License changed from MIT to all-rights-reserved / viewing-only.
- Internal: both charts now share one crosshair/tooltip and one drag handler;
  `analytics._stats`/`_relative` are importable and directly unit-tested.

## 1.12.1 — 2026-09-26

### Repeated tickers no longer break portfolio analytics

- **Portfolio analytics returned HTTP 500 for any portfolio whose saved rows
  named a ticker twice** (`float() argument must be ... not 'Series'`). The
  duplicates came from the frontend: `build()` appended streamed rows while a
  background refresh job was also patching the table, and Cmd/Ctrl+Enter could
  start a second build past the disabled button. The build then saved the
  polluted table ("Data Center Builders": 20 rows, 16 names), so the portfolio
  broke on every load after.
- **One row per symbol, at every layer.** A new
  `helpers._dedupe_rows_by_symbol` (keeps the first position; the later row
  wins; a good row is never replaced by an error row) runs in `save_view`,
  `load_view` (portfolios already saved with repeats load clean) and the
  view list's row count. It runs again at the top of the analytics and
  optimizer entry points, which receive rows straight from the browser.
  `_bulk_close` and the refresh job's entry parsing drop repeats too.
- **Only the newest build writes the table.** `build()` now replaces rows by
  symbol, and a build started after it takes over the table, the save and
  the analytics request. Refresh-job rows are ignored while a build is
  filling the table.
- **Analytics 500s are diagnosable.** Both analytics routes now log the full
  traceback plus a "rows vs distinct symbols" summary to Settings → Logs.

## 1.12.0 — 2026-09-26

### News v2: two reads of the same headlines, never blended

- **The LLM engine had been dead for a month.** NVIDIA retired
  `nvidia-nemotron-nano-9b-v2` on 2026-08-26; every call returned HTTP 410, the
  failure was logged and swallowed, and refreshes kept serving August's reads
  over new headlines. The News tab is rebuilt around two engines presented as
  peers — no blended score, no "primary":
- **News read (what the news says).** `nvidia/nemotron-3-super-120b-a12b` reads
  each holding's 15 most relevant headlines through five lenses — Financials,
  Outlook, Competition, Regulation, Street view (plus `other` for M&A,
  buybacks, dividends, financing and insiders, and `none` for headlines not
  about the company). One strict flat JSON schema, two concurrent passes with
  their agreement shown, fixed tiers on a −2…+2 scale. Gold set of 149
  hand-labelled headlines: lens 85.6%, direction 87.5%, "not about it"
  precision 87.8%; Financial PhraseBank direction 94%; two-pass agreement 96%.
- **Relevance-ranked reading.** The read takes the most relevant headlines in
  the window, not the newest: NVDA's newest 15 were all listicles that merely
  mentioned it (15/15 "not about NVDA", no read at all); now four lens reads.
- **Market read (how prices reacted to news like this).** The per-headline
  LightGBM encoder, weighted over the 7-day window and recalibrated as
  `mlsent-v1.1`. The old frozen cut-points had drifted to labelling ~93% of
  holding-days bearish; tiers now speak only in the tails (5/10/70/10/5) and the
  percentile is anchored to the app's own last 90 days of reads once 200 exist.
  The Methodology and the Track record say plainly that no out-of-sample edge
  has been shown (Oct–Dec 2023 daily IC 0.016, both extreme tiers wrong-signed).
  A retrained ticker-day model (v2) missed its gates at both horizons (holdout
  IC 0.0095 / 0.0065 vs a 0.03 bar) and is not shipped.
- **Divergence flag (⇄).** One factual sentence when the engines disagree, or
  when a stock sells off ≥ 2σ on good news.

### Surfaces

- **NS column + hover card**: Market read then News read dots; one card with a
  row per lens (fact + linked headlines), agreement, the Market read's expected
  move, percentile (naming what it is ranked against) and tier, divergence,
  staleness and ages.
- **News tab**: two-half Portfolio signal, lens chips on the Flash Tape, the
  timeline and tape limited to headlines the News read found are about a
  holding, and a constituent table with per-lens cells.
- **Track record** replaces Model Diagnostics: date-clustered statistics only
  (daily cross-sectional IC, plain verdict — "Too early" under 40 trading
  days), long-short, hit rates with Wilson intervals, per-lens hit rates.
- **Methodology**: two side-by-side explainers with the real validation
  numbers; formulas in collapsible sections.
- **Excel export**: News read tier, one column per lens, Market read tier and
  z, divergence.

### Failure handling

- A retired model (404/410), a rejected key (401/403) or a missing key blocks
  the News read until the next refresh — zero further calls — and a banner
  names the reason. NIM 503s retry with jitter but no rate-limit penalty. A
  failed read keeps the previous one, faded and marked stale with its reason
  and original timestamp, together with the headlines it was made from (the
  tape and timeline keep their tags). The refresh chip counts "n failed".

### Removed

- Routes `GET /api/news-articles` and `POST /api/news-refresh`; the blended
  systematic/idiosyncratic score and its κ, quantile tier calibration, the
  LLM-vs-lexicon disagreement flag, ML-vs-LLM diagnostics panels; scripts
  `kappa_sensitivity.py`, `backfill_ml_history.py`,
  `benchmark_sentiment_prompt.py` (replaced by `benchmark_news_read.py`), and
  `ml/scripts/11_shadow_compare_llm.py`, `12_model_selection.py`.

## 1.11.3 — 2026-08-02

### The cloud and the frontier now share one feasible set

- **The scatter cloud ignored the per-position limits the optimizer respects.**
  `cvar_return_cloud` sampled the bare simplex (pure Dirichlet, no `w_min`/
  `w_max` parameter at all) while `mean_cvar_frontier` solved inside the box, so
  with limits set the two were drawn from different feasible sets. Measured on a
  book whose mins summed to 80% across four names: **52.7% of 20,000 cloud
  points sat at a lower CVaR than the frontier's own min-CVaR portfolio**. The
  frontier floated in the middle of the cloud instead of hugging its upper-left
  edge, and the axis stretched to a risk level nothing feasible could reach
  (cloud 10.6–35.8% vs frontier 20.4–25.7%). The cloud is now sampled inside the
  same box, cash rule, and rf the frontier was solved under — cloud 20.2–25.7%,
  left-of-frontier down to 0.6%, which is the pre-existing daily-vs-30-day
  estimator gap rather than a sampling error (the *unconstrained* control's min
  sits 3.6% below its own frontier, relatively worse).
- Sampling is `w = w_min + free_budget × Dirichlet` followed by a water-fill of
  the overflow into remaining headroom — not rejection sampling, whose
  acceptance rate collapses to nothing under a tight box. With no box the free
  budget is 1 and the mixture passes through untouched, so unconstrained runs
  are bit-identical to before.

### Chart framing

- **The rf floor no longer owns the frame.** Flooring the y-domain at rf spent
  ~85% of the height on empty space once every feasible portfolio sat between
  25% and 29% return against a 4.5% rf. rf may now pull the floor down by at
  most half the data's own span; past that the reference line is simply not
  drawn. Wide unconstrained runs still show it, unchanged.
- **A finished run always re-measures its own domain.** The streaming handler
  reused a frame fixed from the frontier before any cloud point existed, which
  is wrong in both directions — too small clips the scatter flat against the
  canvas edge ("zoomed in"), too large strands the plot in an empty frame.

## 1.11.2 — 2026-08-02

### Analyst consensus: upside, not price

- **The median and range columns showed target *prices*, not upside.** Deleted
  and replaced with two columns to the right of Upside: **Upside (median)**
  (implied upside at the median analyst target — reads against the mean upside
  beside it, so a visibly stronger or weaker tint says the mean is being
  pulled by an outlier) and **Upside range** (low↔high, sorted by relative
  spread). Both share the diverging heat ramp and the same 30% anchor as
  Upside, since they're the same quantity on the same scale.
- **10 of 15 largest holdings showed `—` for target low/median/high.**
  `_analyst_for` fetches the target trio on 8 pool threads at once; Yahoo
  answers a throttled burst with an empty dict rather than an error,
  indistinguishable from "no published range" without a retry. Added two
  jittered retries on the all-`None` path only. Live coverage went 10/15 →
  15/15.

### Optimization panel: scrolling, centering, click-to-edit

- **Per-position limits scrolled ~100px and then stopped dead.** The grid had
  its own `overscroll-behavior: contain` nested inside the panel's own
  scroller — a short inner scroller hits its end and refuses to chain to the
  parent. Collapsed to one scroll surface (`.pf-mpt-scroll`) for the whole
  chart/side/limits column.
- **The limits panel deformed the chart when it opened.** It was a normal flow
  sibling of `.pf-mpt-body`, so opening it shrank the chart's box and the
  canvases — sized only inside `mptSizeCanvases()` — rescaled a stale bitmap
  into it (a visible squash, plus drifted hover/click hit-testing). The panel
  now **pushes** the workspace down instead: `.pf-mpt-body`'s height is
  measured and pinned (`--mpt-body-h`) the instant before the panel opens, so
  the chart's geometry is untouched and the "Risk / Min-CVaR / Max-return" row
  simply scrolls out of view. Closing re-renders only if the window was
  resized while the panel was open.
- **"Selected portfolio" and the cloud figure had their own boxed panels.**
  Removed the backgrounds/borders so the workspace reads as one surface; the
  side panel keeps a single hairline divider as a column gutter.
- **Hovering a limits row showed a question-mark cursor and a stats tooltip.**
  Removed — the tooltip's per-`mousemove` reflow was also a real (if minor)
  contributor to the scroll slowness above.
- **MIN % / MAX % values were off-center under their headers**, and clicking a
  cell often landed on dead space around the input rather than the input
  itself. Centered both; the input now stretches to fill its row
  (`align-self: stretch`), so a click anywhere in the cell focuses it —
  verified with a 96-point hit-test sweep, 96/96 resolve to the input.
  Focusing a cell also now selects its value, so typing replaces it instead of
  appending.

## 1.11.1 — 2026-08-02

### Column presets are first-class

- **Custom presets are chips on the column bar**, appended after Momentum in the
  order you created them and rendered in green so it stays obvious which ones
  are yours (accent when selected, like any other chip). The `Custom ▾` dropdown
  they used to hide behind is gone — `setActiveView` always treated the two
  kinds identically, so there was no reason for one to be second-class.
- **"Modified · Save · Reset"** replaces "Save as new view". Built-ins are
  edited in place and saved the instant you change them, so the amber pill only
  ever meant "this no longer matches the factory layout": **Save** now says
  "yes, deliberate" and silences it (new `acked` flag, `POST
  /api/column-views/builtin-ack`), while **Reset** still restores the factory
  columns and colors. Editing the preset again — columns or colors — re-arms
  the pill.
- **New Settings → Column Presets.** Per-preset *Revert to default* for each
  built-in, available whether or not you pressed Save and without switching to
  that preset first, plus Delete for your own presets. Deleting moved here from
  the old dropdown so the column bar carries nothing destructive.

### Refresh progress is one honest bar

- **The bar filled to 100% during quotes and then rewound when news started.**
  `news_total` was only counted at the start of the news phase, so the client's
  denominator was quotes-only until then; an all-portfolios run had the same
  problem once per portfolio. `jobs._plan_totals` now seeds both totals from the
  snapshotted entries **before any frame is emitted** — including the `queued`
  frame and the snapshot a reattaching client reads — and each phase reconciles
  its own figure to the real count. Skipped phases and empty views release their
  reservation, so 100% is always reachable. The chip leads with the unified
  percentage, and the client clamps it monotonically.

### Visual fixes

- **The cancel `×` on the status chip rendered as a bordered 30px square.**
  Second instance of the `.topbar button` cascade trap: `.rf-chip-x` is `(0,1,0)`
  and lost every declaration — including its own `border: none` — to
  `.topbar button` `(0,1,1)`. Now `.topbar .rf-chip-x`, an SVG mark instead of a
  font-dependent `×` glyph, and a soft `--neg` tint on hover rather than a solid
  red fill. Verified in light, dark and Bloomberg.
- **The Analyst Sentiment section lost its outer card.** Its four cards were
  already boxed, so the wrapper was a border inside a border — and it cost 32px
  of width the cards now use. Holdings has no outer card either, so the two
  sections finally match.

## 1.11.0 — 2026-07-31

### ML sentiment: readable, and actually populated

- **The displayed ML score was unreadable by construction.** `score` was
  `tanh(ml_sar/2)` while the trained tier cuts are
  `[-0.0203, -0.0007, +0.0051, +0.0150]` — so the model's entire
  5th-to-95th-percentile range spanned under 0.02 of display width and the whole
  neutral band (45% of the mass by construction) rendered as a literal `-0.00`,
  while the tier label next to it said something else. New
  `ml_sentiment.display_score()` maps SAR through the trained cuts themselves
  onto `(-1, +1)`, pinning each cut to `app.js`'s own tier thresholds
  (`-0.5/-0.15/+0.15/+0.5`) so the number and the label can never disagree.
  Measured on real cached articles: `ml_sar = -0.0143` rendered `-0.01` and
  bucketed *neutral*; it now renders `-0.39` and buckets *bearish*, matching
  `ml_tier`. Raw `ml_sar`/`ml_score` are untouched everywhere including the
  sentiment history, so `compute_diagnostics`' IC, calibration curve and
  agreement grid keep their exact semantics. Applied per-article too, so the
  Flash Tape, briefs and timeline get real color and working tier filters.
- **Publish-before-initialize race in `ml_sentiment._load()`.** The `loaded`
  flag was set *before* the ~3 s lightgbm/scipy/sklearn import while the fast
  path reads it outside the lock, so any thread arriving mid-load saw
  `{loaded: True, ok: False, reason: ""}` and quietly fell back to the LLM. The
  tell was the log line "model not loaded" — that is `news_sentiment`'s
  fallback string for an *empty* reason, not a real failure, which always
  populates `reason`. It is also what "ML coverage 14/15" was. The flag now
  publishes in a `finally`. The model is additionally warmed on a daemon thread
  from `start_server()` (not `main()` — the desktop app never runs `main()`,
  which is why the numba warm has never applied there either).

### Refresh: one cancellable background job

- **One Refresh control.** Click (or `R`) refreshes the current portfolio —
  quotes, then news + sentiment. Long-press 600 ms (or `Shift+R`) refreshes
  every saved portfolio, behind a dialog stating real cost (portfolios, unique
  symbols deduplicated across them, duration, API budget). Progress renders
  inside the button; the per-ticker modal is now opt-in behind a status chip.
  The News-panel Refresh button is gone.
- **New `portfolio_tracker/jobs.py`.** Work runs on a daemon thread behind a
  replayable NDJSON stream, so a refresh survives switching tabs *and* a full
  page reload. Single-flight (a second submit gets `409` and attaches to the
  running job), and genuinely cancellable — queued items are de-queued and
  in-flight work checks a token at five points, including the two sleep gates
  that could otherwise park a worker for 65 s after you hit cancel.
- **News-window changes are instant.** `rescore_window` re-aggregates
  already-scored cached articles under the new window's tau: no network, no
  LLM, no ML inference, ~10 ms. Widening cannot conjure articles that were
  never fetched, and the UI says so rather than presenting a re-weighting of 7
  days of evidence as a 30-day read.
- **Two latent data-loss bugs fixed on the way.** Every `persistence` write was
  a bare `write_text` while the readers catch `JSONDecodeError` and return
  `{}` — a truncated write made *every saved portfolio silently disappear*.
  Writes are atomic now. And a background job will never overwrite good
  holdings with a batch Yahoo mostly failed to answer (>20% error rows keeps
  the prior data), nor repoint the restore-on-launch target.
- `/api/quotes-stream`'s body is extracted to `fetcher.stream_quotes` and the
  route rebuilt on it, which fixes a live bug: the old disconnect path left a
  `with ThreadPoolExecutor` block that *joined* in-flight futures, so an
  abandoned 150-symbol build kept hitting Yahoo for another ~30 s.
  `finnhub_adapter` now shares the Finnhub limiter and retries on 429; it had
  neither, so a quotes build and a news refresh each burned the same quota.
  **Note the trade-off:** that limiter is a sleep gate, and `fetch_one` makes
  two Finnhub calls per row, so a *cold* build of a large portfolio is now
  paced by the 55/min budget (~5 min for 150 new symbols) instead of racing
  ahead and getting 429s that blanked `Rec Δ6M` / `MSPR`. Warm builds are
  unaffected — the adapter's own 30–60 min caches mean repeat symbols cost
  nothing.

### Charts

- **Proportional granularity.** Every range was hardcoded `interval="1d"`, so
  1M was ~21 points on an 800px chart. 1M now draws 30m bars (~280 points), 3M
  and 6M share one 1h payload (~435 / ~870), and MAX is thinned to 1500. The
  fetch window is deliberately much wider than the display window, which is
  what lets SMA 200 cover a 1M chart instead of starting three-quarters across.
- **Drag-to-measure persists.** It used to self-destruct 1.8 s after mouseup —
  you could not read a measurement and then look at the chart. Selections now
  survive until you click elsewhere, press Esc, or change the range, and either
  edge can be dragged. One shared implementation replaces two ~150-line copies,
  closing a listener leak that accumulated a `window` handler per drag.
- **SMA 20/50/200** on both charts, off by default, with legends naming the bar
  frequency ("SMA 50 · 30m bars").
- **The detail modal header follows the active range**, not the 1-day return,
  with a badge naming the period; a live selection wins over the range tab.
- **Overlay scroll chaining fixed.** Twelve full-screen overlays, three of which
  each stashed their own "previous body overflow" and nine of which — including
  the detail modal — locked nothing. One `showOverlay`/`hideOverlay` pair over a
  nesting counter, plus `overscroll-behavior: contain`, enforced statically by
  `tests/test_frontend_overlays.py`.
- **Contribution-table headers** are sticky and opaque; the topbar used to
  scroll straight through them.

**Honest flag:** the ML model's holdout metrics are unchanged (`r2 = -0.004`,
`group_spearman_ic = 0.026`). These fixes make the signal readable and actually
populated — they do not make it more predictive.

## 1.10.2 — 2026-07-28
- **`symbol_db.py`'s local fuzzy ticker lookup was silently dead since the
  package restructure (#9).** `_DB_PATH` pointed at
  `portfolio_tracker/symbol_db.sqlite`, but the real 3.8MB database built by
  `build_symbol_db.py` has always lived at the repo root — `sqlite3.connect()`
  auto-creates an empty file at a missing path, so every lookup queried an
  empty table and returned `[]`, falling through to the ~20x-slower
  `yf.Search` fallback with no error or log line. Fixed by pointing `_DB_PATH`
  at the repo root, matching both the on-disk build artifact and CLAUDE.md's
  documented file layout — `"microsoft"` → `MSFT`, `"DaVita"` → `DVA`, and
  typo correction are fast again.
- **Flash Tape no longer hijacks page scrolling.** The inline card
  (`.ns-tape-body`) had its own `overflow-y: auto` scrollport, so a two-finger
  trackpad swipe or mouse wheel over it scrolled the headline list instead of
  the page. It's now `overflow: hidden` — the inline card shows a fixed
  preview slice, and scrolling only works in the fullscreen view (still
  opened by clicking the card).
- **QF12 is retired.** `pt` (originally the desktop app's env, §14) is now the
  one conda env used to run and test this app; `CLAUDE.md`, `README.md`,
  `Launch Dashboard.command`, `.pre-commit-config.yaml`,
  `.claude/settings.json`, and a few script docstrings no longer point at
  QF12.

## 1.10.1 — 2026-07-28
**1.10.0 fixed the dependency *declaration*; this release makes the ML model
actually run, and makes the failure impossible to miss next time.**

- **The ML model was still dead after 1.10.0.** Adding `lightgbm` and
  `scikit-learn` to `environment.yml` changes nothing until someone re-solves
  the environment, and nothing in the app, the launcher, or CI ever said so.
  On the reference machine the `pt` env's last solve was **2026-07-07 — twenty
  days before the 1.10.0 commit**; pulling the fix and restarting could not
  help, because the packages had never been installed. A dependency
  declaration is not a dependency. **If you are upgrading from 1.10.0, run
  `./update.sh` and fully relaunch the app.**
- **New `portfolio_tracker/envcheck.py` — one manifest, three enforcement
  points.** `REQUIRED` lists every runtime dependency with the feature it
  kills. It is checked at server start (a loud report into the terminal *and*
  Settings → Logs), served to the UI, and run by `install.sh`/`update.sh`
  (and the PowerShell twins) against the freshly-solved env, so a half-built
  environment fails the installer instead of exiting 0.
- **New CI gate:** `scripts/check_dependency_manifests.py` asserts every
  `REQUIRED` entry is declared in **both** `requirements.txt` (pip, what CI
  installs) and `environment.yml` (conda, what the desktop app ships on). The
  two were never compared before, which is the entire root cause of the
  original bug. Verified to fail when a dependency is removed.
- **A stale environment now announces itself.** `/api/health` carries a cheap
  `env_ok` flag (import-spec probe only, no imports), which renders a banner
  directly under the topbar instead of the app silently running degraded.
  A new cheap `GET /api/runtime-status` serves ML availability, the dependency
  check and provider-key status without the pandas/price-fetch cost of
  `/api/news-diagnostics`.
- **`tests/test_ml_sentiment.py` no longer skips itself into silence.** It used
  bare `pytest.importorskip`, so in exactly the broken environment the entire
  ML module skipped rather than failed. Missing deps are now a failure unless
  `PT_ALLOW_MISSING_ML=1` is set deliberately.
- **Settings overlay rebuilt** around a section registry: a search box at the
  top of the sidebar, grouped nav categories below it, and a right pane that
  titles and explains each section. `General` is no longer a placeholder — it
  carries the theme picker (making the long-press-only **Bloomberg** theme
  discoverable) and the "Fit to screen" toggle, both mirroring the topbar
  controls through single-mutator/single-painter sync helpers. New
  **Models & Data** section surfaces ML runtime state where someone would
  actually look for it, plus **About**. Adding a section is now one array
  entry, not an HTML edit.
- **"AI" renamed to "LLM" throughout the news-sentiment UI** — the gauge badge,
  all three dual-engine legends, tier tooltips, the constituent-table column,
  Model Diagnostics headings and the Methodology prose. "AI" was too general
  for what is specifically the LLM challenger to the ML model. The Excel
  export's "hand it to an AI agent" copy is a different meaning and unchanged.
- **The settings gear was never actually the size it claimed.** `.gear-btn`
  declared `font-size: 15px` but `.topbar button` (higher specificity) won the
  cascade, so it rendered at 12.5px. Now correctly specified and enlarged to
  20px, with the 30×30 footprint and info-button pairing unchanged.
- `requirements.txt` no longer calls `lightgbm`/`scikit-learn` "Optional",
  which contradicted `environment.yml` and is how they became droppable.

## 1.10.0 — 2026-07-27
**The ML sentiment model has been dead in every installed copy — plus a
backend console, a full-screen tape, and dual-engine sentiment everywhere.**

- **Fixed: ML news-sentiment never ran in the desktop app.** `environment.yml`
  listed neither `lightgbm` nor `scikit-learn` — they were only in
  `requirements.txt`, which `install.sh` never pip-installs — so the `pt` env
  could not load the `mlsent-v1` artifact, while QF12 (where it was always
  tested) could. The `ModuleNotFoundError` was swallowed by a bare
  `except Exception` with no logging, so every sentiment-history record quietly
  recorded `ml_sar: null`: **1 non-null row out of 172**. Both packages are now
  conda-forge dependencies. **Run `./update.sh` once and restart the app** —
  the failed load is cached for the process lifetime.
- **The same failure can no longer hide.** `ml_sentiment.runtime_status()`
  reports `{available, reason, model_dir, …}` on `/api/news-diagnostics`, and
  Model Diagnostics renders an amber banner naming the actual cause and fix
  instead of the old, wrong "no deployed artifact" copy. The exception is also
  logged once per process. `_load()` now imports `scipy.sparse`/`sklearn` too,
  so `available()` can't report True in an env where every scoring call
  returns None.
- **New: Settings overlay** (gear button, 70% viewport, blurred backdrop) with
  `General` (empty placeholder) and **`Logs`** — a live tail of the backend
  console. `portfolio_tracker/logbuf.py` tees `sys.stdout`/`sys.stderr` into a
  4000-line ring behind `GET /api/logs`, capturing every existing `print()`
  with no call-site changes. This is the only way to see backend output in the
  desktop app, where the `.app` has no terminal. Autoscroll pauses when you
  scroll up; HTTP request lines are hidden by default.
- **Flash Tape expands to full screen** (99% viewport) on a click anywhere in
  the card. The row cap goes from 120 to 1000, headlines wrap instead of
  truncating, and each row gains a numeric score and a two-line summary. The
  inline panel is unchanged; filters stay in sync between the two.
- **Both engines are visible at once.** The flash tape, constituent briefs and
  the main table's NS column now show two dots (ML first, AI second, each with
  its own tooltip); the news timeline draws paired bars per article. Previously
  the two were collapsed into one value, which hid exactly the interesting case
  — on the test book, 108 of 654 articles carry opposite-sign ML and LLM scores.
- **Constituent Breakdown: `% 2D` and `% 1W` added beside `% 1D`, all three
  heat-tinted** red/green using the same `cellStyleHeat`/`colorDiverging`
  helpers as the main holdings table (anchors 5 / 7 / 20), so a stock reads
  identically in both. The Signal and AI cells get the same tint at anchor 0.5.
  `pct_2d` is a new backend field (trading bars, not calendar days) — **existing
  portfolios show `—` until a ↻ Refresh**. `pct_1d`/`pct_2d` are also registered
  in the main column registry and the Excel export, but deliberately left out of
  every built-in preset, so the holdings table is unchanged unless you add them.
- **`ml_confidence` recalibrated twice** (`1 - exp(-wsum/SCALE)`) — first from
  `/2.0` to `/0.35` because a real ticker rendered as "Confidence 6%", then
  measured for real and moved to **`/3.0`**: `/0.35` was also a guess, and it
  overcorrected — 95% of real ticker-days pinned to 90-100% confidence. `/3.0`
  was chosen by computing the actual evidence-mass distribution across 124
  real ticker-days and picking the scale that spreads it (p10/p50/p90 →
  ~32%/67%/86%) instead of saturating it. Display-only; the trained artifact
  is untouched.
- **New `scripts/backfill_ml_history.py`** re-scores the history records left
  null by the bug, from articles still in the news cache, so the diagnostics
  panels have real data immediately instead of accumulating for weeks.
  Idempotent, atomic, stamps `ml_backfilled: true`; `--force` recomputes
  already-scored records too, which is how the confidence recalibration above
  was applied to existing history.

## 1.9.1 — 2026-07-27
**Trackpad discipline + keyboard zoom in the desktop app.** A dense financial
dashboard should hold still; on a macOS trackpad it drifted sideways and
rubber-banded on every stray two-finger swipe. No zoom, wheel, gesture, or
overscroll code existed anywhere in the app before this — all of it was native
browser behaviour.
- **No more elastic bounce or swipe-back.** `overscroll-behavior: none` on
  `html, body` kills the vertical bounce past the page edges, the horizontal
  rubber-band, and Chrome's two-finger swipe-to-go-back. It only stops scroll
  *chaining* out to the document, so `.table-wrap` / `.an-table-wrap` still
  scroll normally.
- **Two-finger horizontal pan is dead at 100% zoom** — a non-passive `wheel`
  listener in `app.js` `preventDefault()`s horizontal-dominant scrolls. It
  deliberately stands down in three cases: while pinch-zoomed (checked via
  `visualViewport.scale`, because panning is the only way to navigate a zoomed
  page), on `ctrlKey` (that's how a trackpad pinch arrives — pinch-to-zoom
  keeps working), and on `shiftKey`.
- **Shift + scroll is the escape hatch** for reaching off-screen columns in a
  wide table when "Fit to screen" is off.
- **Cmd/Ctrl +, −, 0 zoom the desktop app.** `QWebEngineView` ships no zoom
  shortcuts of its own, so the desktop app previously had no way to zoom at
  all. `QShortcut`s now step a Chrome-matching ladder (67→200%) via
  `setZoomFactor`, with `Cmd+0` resetting to 100%. `Ctrl+=` is bound alongside
  `StandardKey.ZoomIn` because "+" needs Shift on most layouts. Not persisted —
  every launch starts at 100%. Browser mode is unchanged; Chrome's own Cmd +/−
  already works there and cannot be intercepted from JS.

## 1.9.0 — 2026-07-27
**Optimize tab: interpretable tail risk, a live-filling cloud, run history, and
per-company context.** Six targeted improvements on top of the v1.8 mean-CVaR
engine. The optimization math itself is unchanged — the LP still minimises daily
CVaR; what changed is what the tab *reports*, *persists*, and *shows*.
- **Tail risk is now a real, readable loss number (FRTB-style).** The x-axis used
  to plot daily CVaR scaled by √252, which routinely read >100% — not a loss
  anyone can act on. Displayed risk is now empirical VaR **and** CVaR computed on
  **overlapping 10-day compounded returns** (the FRTB liquidity-horizon
  convention), scaled 10→30 days by √3, at the α the slider is set to. The axis
  reads "CVaR 95% · 30-day loss" and typical values land in the 10–25% range.
  `LIQ_HORIZON`/`DISP_HORIZON` in `mpt.py` are the single place to retune.
- **VaR is reported at all.** The LP solver has always computed ζ = VaR_α and
  thrown it away; the stats panel, chart tooltip, and slider readout now show
  30-day VaR beside 30-day CVaR.
- **The displayed frontier is monotone on the displayed axis.** Points are still
  solved on daily CVaR but the efficient envelope is cleaned on `cvar30`, so the
  plotted line can't double back or be visibly dominated by a cloud point.
- **The cloud fills in as it computes.** The backend streams `frontier` (so axes +
  frontier draw immediately) then `cloud` chunks; a new dedicated canvas paints
  each chunk additively beneath the frontier. The 5–60s bootstrap wait is no
  longer a blank chart. `done` no longer re-ships the 20–80k cloud points.
- **Saved runs keep their cloud.** It was stripped on save and — despite a comment
  claiming otherwise — never re-sampled, so every restored run rendered an empty
  scatter. Runs now persist a ~2.5k-point downsampled cloud.
- **Last 3 runs per portfolio.** `.portfolio_tracker_mpt.json` moves from one run
  per view to a newest-first list capped at 3 (a re-run with identical params
  replaces the newest instead of duplicating). A "Recent runs" list under *Apply to
  Portfolio* shows each run's params, age, and headline return/CVaR, and reloads it
  on click. Both legacy on-disk formats are read transparently.
- **Per-company hover in the Weights section** (and the per-position bounds editor):
  weight at the selected point, realized return (annualized + total over the
  lookback), the asset's own 30-day VaR/CVaR, its BL posterior return, and the
  analyst target — mean, implied upside, low–high range, and dispersion with the
  analyst count. Served by new `asset_stats` / `analyst_detail` payload blocks,
  computed from data already fetched (no extra network calls).
- Restored pre-1.9 runs fall back to the old annualized CVaR and self-label
  "annualized · legacy" rather than mislabelling it as a 30-day figure.

## 1.8.0 — 2026-07-22
**Optimize tab reborn: Black-Litterman returns + mean-CVaR frontier.** The
Markowitz mean-variance engine is fully removed and replaced end-to-end.
- **Return engine — Black-Litterman.** Expected returns are now the BL posterior,
  not a historical mean. The prior is the market-cap equilibrium (reverse
  optimization Π = δ·Σ·w_mkt, caps FX-normalized to a common currency first);
  views are absolute per-asset returns implied by 12-month analyst price targets,
  with per-asset uncertainty tightening on analyst count / low dispersion. A single
  **Analyst-trust dial** [0,1] scales the view uncertainty Ω — 0 = pure market
  prior, 1 = full trust in targets. Covariance estimator is selectable
  (Sample / Ledoit-Wolf default / EWMA); Ledoit-Wolf now shrinks in per-period
  units then annualizes (was a ~10× under-shrink unit mismatch).
- **Risk engine — CVaR.** Risk is Conditional Value-at-Risk on the daily FX-adjusted
  return scenarios (~750 over 3Y), α adjustable 90–99% (default 95). CDaR and max
  drawdown are always computed and displayed for the selected portfolio (shown, not
  optimized); annualized vol is kept as a reference metric.
- **Optimizer — true mean-CVaR frontier.** Sweeps the return floor to trace a
  Return-vs-CVaR efficient frontier via the Rockafellar-Uryasev LP. Constraints:
  long-only + fully-invested toggle (off ⇒ cash allowed, Σw ≤ 1) and optional
  per-position min/max box. **Solver is a bespoke numba primal-dual interior-point
  method** that eliminates the T scenario variables analytically each Newton step
  (whole frontier ≪100 ms; ~40–60 ms for a typical portfolio); scipy/HiGHS is kept
  as a **test-only** reference (`tests/_cvar_reference.py`) certifying the fast
  solver to 1e-6. No scipy on the production hot path.
- **UI.** New chart: X = CVaR 95% (annualized, ×√252), Y = expected return (BL);
  single risk slider riding the frontier (min-CVaR → max-return); return-colored
  Monte-Carlo cloud rebased into (CVaR, return) space; 1/N, cap-weight, current
  anchors. Controls: risk slider, CVaR confidence, fully-invested toggle,
  per-position min/max, analyst-trust dial, covariance selector, lookback, cloud
  density. Side panel shows expected return, CVaR95, CDaR/max-drawdown, vol (ref.),
  analyst-view coverage, and the weights table. About-guide and all tooltips
  rewritten; tests rewritten against the new surface.
- **8 cores + streaming + stability bands (v2 rework).** The compute now saturates
  all cores via numba `prange` and streams honest progress. Specifically:
  - **All-cores compute.** `_cloud_kernel` and the new `_bootstrap_cvar` are
    `@njit(parallel=True)` over `prange`, so the Monte-Carlo cloud and the bootstrap
    band run on every core (~650 LP solves/s, ~65k cloud pts/s on 8 cores).
  - **Bootstrap frontier-stability band.** The compute budget is spent on something
    real: each of B replicas resamples the daily scenarios with replacement and
    re-solves the frontier, yielding a per-point CVaR uncertainty band (10th–90th
    pct) drawn on the chart and reported in the side panel — not visual padding.
  - **Wall-clock budgets.** Light / Standard / Dense are now **time targets**
    (~5 / ~15 / ~60 s), not fixed counts: the cloud is a fixed modest density,
    then the bootstrap runs until the target elapses, adapting to portfolio size.
  - **Honest streaming progress + ETA + Cancel.** `/api/efficient-frontier` now
    streams NDJSON (`progress`/`done`/`error`); the bar shows true pct = elapsed/target
    and a live ETA. A **Cancel** button aborts the request — the server stops the
    8-core work at the next chunk boundary. (Replaces the old fixed-duration fake bar.)
  - **Per-position min/max.** Weight limits are now **per holding** (an editable
    Symbol / Min% / Max% grid with an "All positions" broadcast row), not one global
    box; the solver already took per-asset boxes.
  - **Analyst-trust default lowered to 25%** (was 50%), from a 25-paper review: raw
    sell-side price-target *levels* are optimism-biased and only weakly/negatively
    predictive, so the posterior leans mostly on the equilibrium prior by default.
  - **Run history dropped.** Only the last run per portfolio is persisted and
    restored on open (`get_last_mpt_run`); the runs list + `GET/DELETE
    /api/mpt-runs/<id>` were removed. First-Optimize latency also eliminated by
    warming the numba JIT in a background thread at server startup.
- **Removed:** `critical_line[_with_floor]`, `frontier_curve`, `tangency_portfolio`,
  `monte_carlo_cloud`, `annualize`, `portfolio_stats`, `cvar_curve`, the vol/return
  cloud + MV compute-budget tiers + the second CVaR slider, and the `tangency` /
  `min_vol` / `cvar_frontier` JSON keys.

## 1.7.1 — 2026-07-21
Senior code pass — two owner-reported bugs + correctness/perf/LOC cleanup:
- **Saved weights now applied everywhere.** Switching portfolios no longer leaks
  the previous tab's weight mode: `loadPresetsForView` restores each portfolio's
  own saved active preset deterministically (was gated on `STATE.mode === "cap"`,
  so a leaked equal/preset mode silently fell back to cap-weight with no pill lit).
  Excel export previously **ignored saved weights entirely** and always cap-weighted
  every sheet; it now resolves each view's active preset (cap fallback) and labels
  the metrics section with the actual weighting used.
- **Portfolio performance graph is saved with the portfolio.** The cumulative
  1M/1Y/5Y curve (analytics `series`) was stripped before persisting and never
  rebuilt on reopen, so the chart showed "Not enough data to plot" after any reload.
  `series` is now persisted in the analytics cache; older series-less caches paint
  the panel instantly and silently backfill the curve via one live fetch (a fetch
  failure leaves the cached panel intact — no error-wipe, no refetch loop).
- **Correctness:** removed a duplicate `fmtPctSigned` (the dead earlier definition
  meant signed-% cells rendered `—` instead of the `n/a` span); fixed `_fx_usd_series`
  caching an empty series for the full 4h TTL on a transient failure (poisoned
  non-USD conversion) — now short-cached like `fx_index_history`.
- **Performance:** analytics `_analyst_for` reuses the per-symbol analyst fields the
  rows already carry and drops its redundant `Ticker.info` + `recommendations`
  re-fetch (N fewer yfinance calls on cold analytics; `fetch_one`'s single
  `recommendations` call is now the sole source, feeding both the column and
  analytics); the streaming build coalesces per-row `render()` via
  `requestAnimationFrame` (was ~150 full-table rebuilds per build).
- **LOC / de-dup:** shared `_safe_num` / `_normalize_dividend_yield` (removed copies
  in `xlsx_export`/`finnhub_adapter`); a `ynum(...)` COLS factory for the numeric-heat
  columns; a `Handler._read_json()` helper replacing the repeated Content-Length +
  `json.loads` boilerplate across all POST routes; a `_write_header_cells` xlsx helper;
  removed a dead `#pf-mode-toggle` listener and orphaned `updateModeButtons` alias.
- **Docs:** CLAUDE.md §12 MPT cloud-budget table reconciled to the shipped
  `frontier.py` configs; §7 export contract updated to reflect saved-weight honoring.

## 1.7.0 — 2026-07-19
UI/UX batch (7 features):
- **Cell-background modes.** `yo_dyn` columns now offer Off / 2C-Quantile
  (orange↔blue diverging quintiles) / Quantile (single-blue quintiles) / Min-Max
  in Customize. The `Rating` column joins them (blue = bullish low rating),
  replacing its old fixed-orange ramp; the removed `"percentile"` mode migrates
  to `"quantile"` on read.
- **Analyst Sentiment header de-duplicated.** Removed the redundant white
  title/subtitle; the "Aggregated by" control moved onto the Per-holding
  consensus line, reclaiming vertical space (the blue section kicker stays).
- **Built-in views edit in place.** Customize makes `Update "<view>"` the primary
  action and demotes "Save as new", so editing a default view no longer nags to
  fork a copy.
- **Sharper corners.** New `--r-lg/md/sm/xs` radius tokens (Sharp 6/4/2/1 px);
  all non-circular radii read a token so app-wide roundness tunes from four
  values.
- **RS peak highlight.** The strongest of the 12 monthly RS bars gets a
  full-saturation fill + darker outline so the peak reads at a glance.
- **Visible textarea selection.** The Portfolio constituents box now paints an
  accent selection highlight instead of the faint browser default.
- **Export confirmation popup.** A centered "Export complete" modal with the
  filename as a live re-download link (blob revoked on close), replacing the
  bare toast; the error path still toasts.

## 1.6.2 — 2026-07-19
Windows desktop-app fixes. `install.ps1` shortcuts launched `pythonw.exe`
directly, which starts fine but hard-crashes with no Python traceback
(0xc06d007f in KERNELBASE.dll) as soon as numpy/scipy/numba's MKL +
llvmlite DLLs get exercised — the plain launch never gets the DLL search
path that `conda activate`/`conda run` sets up. Shortcuts now target a
hidden `launch_desktop.vbs` wrapper that runs the app via `conda run -n pt`.
Browser-mode's auto-open hard-coded macOS's `open -a "Google Chrome"` and
silently did nothing on Windows; now branches on `sys.platform`
(`os.startfile` on Windows, `webbrowser.open` elsewhere). The desktop app's
Export button produced no file — `QWebEngineProfile.downloadRequested` had
no connected handler, so Qt silently cancelled every download; now wired to
save into the OS Downloads folder with a status-bar confirmation.

## 1.6.1 — 2026-07-16
News tab v1.6.1 — the ML model is **promoted to the primary displayed signal**
(the LLM becomes a challenger). Backend: `news_sentiment.get_news_sentiment`
writes per-article ML scores onto the article feed and sets the displayed
`tier`/`score` to ML (with `disp_source`, `llm_tier`, `llm_score` preserved for
comparison); `compute_diagnostics` gains four live panels — rolling expanding-
window IC (ML vs LLM), a predicted-vs-realized calibration curve, a 5×5 ML–LLM
tier agreement grid, and ML coverage/confidence. Frontend: the portfolio gauge,
constituent table (new **Signal** + **AI** columns), NS dots, tape and timeline
now lead with ML and fall back to the LLM when the artifact is absent; a new
**Methodology** link opens a 90%-viewport technical article (7 sections, six
self-contained interactive SVG charts, KaTeX SAR formula) explaining how the
model was built and validated; the News Timeline gains a sentiment-tier filter
mirroring the Flash Tape. No model/artifact change — train/serve parity intact.

## 1.6.0 — 2026-07-16
ML News Sentiment (branch MLNews): a LightGBM model trained on FNSPID (5.75M
articles, 2009–2023) predicts the vol-standardized beta-adjusted abnormal
return (SAR) implied by news text; deployed artifact at
`~/.portfolio_tracker/ml_model/mlsent-v1/` with graceful degradation. New
modules `ml_sentiment.py` / `relevance.py` / `ml_features.py` (train/serve
parity contract), `ml_*` fields in the sentiment dict + history, and an ML
shadow scoreboard in the News tab's Model Diagnostics comparing ML vs LLM
rank-IC on identical records. Validation: 8/8 gates (IC 0.0263 holdout, 6.4σ
above shuffled-label null; IC>0 in 9/9 walk-forward years; monotone tier
means OOS). Training pipeline in `ml/scripts/`, design record in
`docs/ml_sentiment_design.md`, 60-paper lit review in
`docs/ml_sentiment_lit_review.md`.

## 1.5.4 — 2026-07-12
Rework the Bloomberg theme's colour hierarchy to match the real terminal.
v1.5.3 painted body text amber, flattening everything into one colour; the
actual Bloomberg look is **white data on black with amber reserved for
labels** — so `--text` is now white `#f2f2f2`, `--muted` is amber `#f49f31`
(labels/headers/secondary), borders are neutral gray `#333`, `--hover` is
the terminal's dark selection blue `#14273f`, and panel surfaces are
`#121212` (per the palette in feremabraz/bloomberg-terminal). A small
fidelity-override block paints table headers, ticker symbols, and the
constituents textarea amber — "amber = editable" being the terminal's own
convention. Light/dark themes untouched.

## 1.5.3 — 2026-07-11
Add a third UI theme: a **Bloomberg terminal** palette (pure-black canvas,
amber body text, Bloomberg-orange accent, colour-blind-safe green/red for
up/down). It's a hidden Easter-egg — **long-press the theme switch** (≥500ms)
to activate; a normal click still toggles light↔dark. Implemented purely
through the existing CSS-variable system: a new `[data-theme="bloomberg"]`
block plus a `THEME_COLORS.bloomberg` entry in `app.js`, so every widget
themes in one shot. A new `--on-accent` variable keeps text legible on the
bright orange accent (near-black in Bloomberg, white elsewhere). The choice
persists in `localStorage` like the other themes.

## 1.5.2 — 2026-07-11
Fix the News Timeline collapsing to the last ~1 day even with a 7-day (or
wider) window selected. `get_cached_articles` — which backs both the flash
tape and the Timeline — merged every constituent's cache newest-first and
truncated the union to a flat newest-250. A multi-symbol portfolio publishes
hundreds of articles/day collectively, so the newest 250 all fell within the
last ~19 hours even though each symbol's per-window cache already spanned the
full week (verified: 15 hyperscalers cached 696 articles across Jul 4-11, but
newest-250 kept only Jul 10-11). Now time-stratifies the merged feed via
`_window_sample` above a raised cap — the newest `min_recent` stay intact for
the flash tape, the rest spread across the window's time buckets so every day
of the Timeline stays populated; below the cap it's a no-op so normal-size
portfolios pass through at full density. Also sweeps widest-to-narrowest
cached window per symbol, fixing a stale-key read left over from 1.5.1's
window-scoped cache keys. Verified live: 692 rendered timeline bars span the
full week instead of clumping into two days.

## 1.5.1 — 2026-07-10
News tab refresh reworked to actually honour the selected analysis window.
`_fetch_yf_news` now pulls via `get_news(count=N)` (scaled to the window,
capped at 100) instead of the `.news` property, which was hard-capped at ~10
most-recent items and so never spanned more than a day or two on an active
ticker regardless of the 3D/7D/14D/30D control. yfinance news calls are now
globally throttled (`_YF_LIMITER`, 40/min) with jittered retry so a full
windowed refresh can't burst Yahoo into a 429, and the market feed is windowed
too — merging Finnhub's general feed with benchmark-index news (`^GSPC`/
`^IXIC`) so the market timeline spans the window instead of showing only the
latest. Retained-article cap raised 20 → 60, via a new `_window_sample()` that
time-stratifies the retained set across the window instead of keeping only
the newest N (a plain newest-N cut still collapsed to hours for high-volume
tickers like NVDA even after deepening the fetch — the newest 60 articles for
a firehose ticker can all land within the same afternoon). AI scoring still
reads the newest 15 (`_SCORE_BATCH`, now a shared module constant instead of
duplicated literals). Finnhub's per-request article slice now scales with the
window (`min(300, days*20)`) instead of a flat cap, so a 30D lookback on a
high-volume name doesn't get truncated back down to its newest few days.
Market/company news caches no longer lock in a Finnhub-outage-degraded
(yfinance-only) result for the full 30-day TTL — degraded results get a short
TTL so a Finnhub recovery isn't masked for a month. Both market AND per-symbol
news/sentiment cache keys are now windowed (`|{days}`) so a 7D and 30D refresh
never shadow each other; `get_cached_sentiment` (the fast per-row NS-dot read)
sweeps all lookback buckets since it isn't tied to the News tab's selected
window.

New refresh progress modal: a centered popup lists every job (market + each
constituent, weight-sorted) with a per-job bar that fills through fetch → AI
pass 1 → pass 2 → aggregate; two rows animate at once (the 2-worker pool),
completed jobs show tier color + score, and it auto-closes when done. Backed
by new `plan`/`market_stage`/`symbol_stage` NDJSON events on `/api/news-refresh`.

Coloring: Movers and the Market·Systematic cross-asset tape now magnitude-color
each return (muted near zero → full green/red at magnitude) via a new
`returnColor()` helper — Movers were previously uncolored (dead `pos`/`neg`
classes with no CSS rule). News Timeline "very bullish/bearish" tiers deepened
(`#16a34a`/`#dc2626`) against paler plain tiers so the two steps read clearly
apart; unified across timeline bars, per-article dots, and tier badges.

## 1.5.0 — 2026-07-09
Major News tab redesign. The four top cards (Portfolio Signal, Market·
Systematic Risk, Movers, What to Watch) are now one resizable quad — drag
either gutter to re-split columns/rows zero-sum, double-click to reset,
split persists. Added a News Timeline card (per-article bars by sentiment
strength, period tabs, ticker filter) above Flash Tape, and a lookback
window control (3D/7D/14D/30D) that actually threads through to the
backend scoring pipeline — recency decay (τ) now scales with the selected
window instead of a fixed 3-day constant, and the Portfolio Signal footer
shows which window a given score was computed with. New Bloomberg-style
"hairline rule + kicker" section anchors mark the start of the holdings
table and Analyst Sentiment. Section titles across the News tab are one
size larger, Title Case, and text-colored instead of small/uppercase/
muted; fixed Model Diagnostics not collapsing after a second click (a
missing `display:none` CSS rule, not a JS bug). All user-visible dates
standardized to "Jul 9, 2026" everywhere.

Ten new opt-in fundamentals columns (Customize Columns only, not in any
built-in preset): P/B, ROE, ROA, Gross Mgn, Net Mgn, FCF Yield, Rev Grw,
EPS Grw, Quick Ratio, Payout % — sourced from the same yfinance `info`
call `fetch_one` already makes, so no extra latency on the streaming
build path. All support the existing Off/Percentile/Min-Max heat modes.

Follow-up polish: the quad's default column split moved from 60/40 to a
near-even 47/53 (right column gets slightly more room); desktop splash
minimum floor shortened 7s → 6s; the app version now shows its release
date next to it (e.g. "v1.5.0 (09 Jul 2026)") in the splash, window
title, terminal banner, and app UI; the version tag moved out of a
permanent fixed-position corner overlay into the Analyst Sentiment
section's footer row (right-aligned), and the redundant date that used
to sit at the bottom-left of that same row was removed.

## 1.4.5 — 2026-07-08
The three built-in views (Default, Fundamentals, Momentum) are now editable in
place, just like custom views — reorder/add/remove columns and change per-column
color-coding, all persisted per view, with a "Reset to default" pill that
restores the factory layout. Color-coding type (Off/Percentile/Min-Max) is no
longer a single global setting shared across every view; it's now a property of
each view, so a column can be shaded one way in one view and another elsewhere.
As the first use of this, EV/EBITDA now defaults to **percentile** coloring in
Fundamentals (min-max still applies wherever a view doesn't override it). The
Customize Columns modal gained an "Update <view>" action for built-ins, and the
old pre-existing global `heat_prefs` remain as a fallback default under any
per-view setting. Backend: built-in overrides + per-view heat maps persist to
`.portfolio_tracker_column_views.json` via the extended `/api/column-views`
endpoints (new `/api/column-views/builtin-heat`; DELETE on a built-in name now
resets it instead of erroring). Column-view persistence gained unit-test
coverage (`tests/test_column_views.py`). No column widths or the "Fit to screen"
layout changed — the table renders exactly as before.

## 1.4.4 — 2026-07-08
Fixed a race condition in the "Fit to screen" table layout that could pin
the holdings table's wrapper a few pixels shorter than its actual content
(most likely during a fast streaming build, where `render()` fires once per
incoming row and an older, superseded async height measurement could land
after a newer one). Any shortfall turned the table into its own vertically
scrollable region — a "scroll trapped inside the table" experience distinct
from scrolling the page, so the table and the analyst-sentiment section
below it could end up scrolling independently instead of as one page.
Fixed with a render-generation guard (only the latest measurement pass ever
applies) plus a self-correcting height check (the wrapper can never end up
shorter than its content).

## 1.4.3 — 2026-07-08
Fundamentals columns (P/S, P/E, Fwd P/E, PEG, EV/Rev, EV/EBITDA, Op Mgn, D/E,
Curr Ratio, Div Yield) now shade blue instead of orange, scaled dynamically
against what's actually on screen instead of a fixed clip range, with a
per-column Off/Percentile/Min-Max mode (percentile-clipped Min-Max is the
default, fixing single-outlier columns washing out the rest of the ramp).
`20SMA`/`50SMA`/`200SMA` columns relabeled to `20MA`/`50MA`/`200MA` and
narrowed, freeing width for the rest of the table under "Fit to screen".
Customize Columns modal rebuilt: fixed a CSS specificity bug that stretched
it to 1120px with no padding, added per-column descriptions and the new
color-mode controls, and grouped the ~40-column list into labeled sections.

## 1.4.2 — 2026-07-07
Add a version tracker (startup banner, desktop splash/title, and app
footer now show the running version) and rename the app to
"Portfolio _App" everywhere — installer defaults (so future installs on
any computer pick it up automatically), window title, splash, dock/taskbar
name, browser tab, footer, and Excel export header.

## 1.4.0 — 2026-07-07 (PR #21)
Desktop app (PySide6 + QtWebEngine), install/update scripts, CI hardening
(installer + shortcut checks), and repo cleanup for public release.

## 1.3.1 — 2026-05-23 (PR #13)
Persist news/sentiment cache to disk, rate-limit refresh with retry,
robust fit-to-screen, symmetric Portfolio/News tab toggle.

## 1.3.0 — 2026-05-23 (PR #12)
News & Sentiment feature: Finnhub news + NVIDIA NIM AI sentiment scoring,
NS column, News tab.

## 1.2.1 — 2026-05-22 (PR #10)
Launch opens Chrome explicitly instead of the OS default browser.

## 1.2.0 — 2026-05-21 (PR #9)
Restructure the monolithic `dashboard.py` into the `portfolio_tracker/`
package (server, fetcher, analytics, fx, persistence, resolver, etc.).

## 1.1.2 — 2026-05-20 (PR #7)
Save rating distribution with rows, fix EPS bar direction, suppress
warning flood.

## 1.1.1 — 2026-05-20 (PR #6)
Fix MSPR coverage, Default-view overflow, Fit-to-screen centering.

## 1.1.0 — 2026-05-20 (PR #5)
Finnhub supplemental columns (MSPR, analyst rec trend) + min-CVaR
efficient frontier.

## 1.0.4 — 2026-05-19 (PR #4)
Metrics audit, Sortino bug fix, 26-test suite.

## 1.0.3 — 2026-05-19 (PR #3)
CI workflow, pre-commit hooks, quality-gate docs.

## 1.0.2 — 2026-05-19 (PR #2)
MPT overlay polish: denser cloud, brighter dots, click-to-apply.

## 1.0.1 — 2026-05-15 (PR #1)
Column-header hover tooltips with explanations.

## 1.0.0 — baseline
Initial single-user local portfolio dashboard: quotes, watchlists,
analytics, MPT efficient frontier, Excel export.
