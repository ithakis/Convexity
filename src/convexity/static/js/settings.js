"use strict";

/* --- Settings overlay ----------------------------------------------------
 * Gear button -> 70% overlay with a left nav. "Logs" is the reason this
 * exists: the whole backend logs via print(), and in the desktop app those
 * writes go to a file descriptor with no terminal attached — so when the ML
 * model failed to load, the one line explaining why was unreadable. The
 * server tees stdout/stderr into a ring buffer (src/convexity/logbuf.py)
 * and this panel tails it.
 *
 * Polling only runs while the Logs section is visible; closing the overlay
 * clears the timer so an idle dashboard makes no requests.
 */
/* Section registry — the ONLY place a settings section is declared. The nav is
 * rebuilt from this array on every render, so adding a section is one entry
 * plus one render function; do not put nav markup back into index.html.
 *
 * `items` are the individual settings inside a section. They exist so search
 * can match "bloomberg" or "lightgbm" and point at the right section, and so a
 * matched row can be highlighted in the pane.
 *
 * app.js is a plain <script>, not a module, so the `render:` function
 * references below resolve via hoisting regardless of definition order — keep
 * those renderers as `function` declarations, not `const … = () =>`.
 */
const SETTINGS_SECTIONS = [
  {
    id: "general",
    group: "Settings",
    label: "General",
    description: "Appearance, currency and table layout. The default currency is kept with "
               + "your data; the others are stored in this window and apply to every portfolio tab.",
    keywords: ["appearance", "preferences", "display", "theme", "colours", "colors", "layout", "currency"],
    items: [
      { id: "theme", label: "Theme",
        keywords: ["dark", "light", "bloomberg", "terminal", "night mode", "colour scheme"] },
      { id: "currency", label: "Default currency",
        keywords: ["currency", "euro", "eur", "dollar", "usd", "pound", "ccy", "fx", "default", "display"] },
      { id: "fit", label: "Fit to screen",
        keywords: ["columns", "table width", "scale", "compact", "horizontal scroll"] },
    ],
    render: renderSettingsGeneral,
  },
  {
    id: "columns",
    group: "Settings",
    label: "Column Presets",
    description: "The presets on the Holdings column bar. Built-in presets are edited in place "
               + "and can be reverted to their factory layout here at any time; your own presets "
               + "can be deleted.",
    keywords: ["columns", "preset", "view", "default", "fundamentals", "momentum", "revert",
               "reset", "factory", "delete", "custom", "layout", "table", "modified"],
    items: [
      { id: "builtins", label: "Built-in presets",
        keywords: ["default", "fundamentals", "momentum", "revert", "factory", "reset"] },
      { id: "customs", label: "Your presets",
        keywords: ["custom", "saved", "delete", "remove", "green"] },
    ],
    render: renderSettingsColumnPresets,
  },
  {
    id: "models",
    group: "Data & models",
    label: "Models & Data",
    description: "Whether the two news engines are actually running — the News read (LLM) "
               + "and the Market read (statistical model) — and which news providers are "
               + "configured. If reads are missing or stale, the reason is here.",
    keywords: ["ml", "machine learning", "lightgbm", "sklearn", "model", "sentiment", "news",
               "llm", "nvidia", "finnhub", "artifact", "not running", "broken",
               "dependencies", "environment", "news read", "market read", "stale", "retired"],
    items: [
      { id: "llm-runtime", label: "News read (LLM)",
        keywords: ["llm", "nvidia", "nim", "model", "retired", "410", "stale"] },
      { id: "ml-runtime", label: "Market read (statistical model)",
        keywords: ["available", "reason", "artifact", "mlsent", "version", "lightgbm"] },
      { id: "env", label: "Runtime dependencies",
        keywords: ["packages", "missing", "install.sh", "uv", "environment"] },
      { id: "providers", label: "News providers",
        keywords: ["finnhub", "nvidia", "nim", "lexicon"] },
      { id: "reference", label: "Reference data (S&P 500)",
        keywords: ["reference", "pack", "s&p 500", "sp500", "anchor", "download", "github",
                   "privacy", "track record", "calibration", "disable"] },
      { id: "symbols", label: "Symbol list (company search)",
        keywords: ["symbol", "ticker", "search", "find companies", "listings", "pack",
                   "download", "github", "weekly"] },
    ],
    render: renderSettingsModels,
  },
  {
    id: "investments",
    group: "Settings",
    label: "My Investments",
    get description() {
      if (!BOOKS.enabled) return "Your real book: every holding, trade, dividend and deposit you added. "
        + "It is kept in state/investments.json in the data folder, on this machine only.";
      return "Your real investments, kept in the data folder on this machine only."
        + (booksMany() ? " Each portfolio keeps its own trades, limits, plans and dismissed items." : "");
    },
    keywords: ["investments", "book", "clear", "remove", "delete", "reset", "start over",
               "erase", "holdings", "entries", "clean"],
    items: [
      { id: "inv-multi", label: "Multiple portfolios",
        keywords: ["portfolios", "several", "partner", "family", "switch", "separate", "add", "books"] },
      { id: "inv-clear", label: "Clear my investments",
        keywords: ["clear", "remove", "delete", "reset", "start over", "erase", "clean", "wipe"] },
    ],
    render: renderSettingsInvestments,
  },
  {
    id: "attention",
    group: "Settings",
    label: "Attention",
    description: "What My Investments' Attention rail watches for, and the limits. Each rule "
               + "can be switched off. Kept with your data, on this machine only.",
    keywords: ["attention", "alerts", "rules", "x-ray", "limit", "threshold", "concentration",
               "sector", "currency", "drawdown", "peak", "sigma", "move", "earnings",
               "ex-dividend", "events", "news read", "divergence", "badge"],
    items: [
      { id: "att-rules", label: "Rules and limits",
        keywords: ["holding", "sector", "currency", "cost", "peak", "sigma", "earnings", "dividend", "news", "plan", "target", "review", "price alert"] },
    ],
    render: renderSettingsAttention,
  },
  {
    id: "notifications",
    group: "Settings",
    label: "Notifications",
    description: "While the app is open it checks your holdings every 30 minutes in market hours "
               + "and tells you when something needs a look, plus a recap of your week after the "
               + "Friday US close. Kept with your data, on this machine only.",
    keywords: ["notifications", "notify", "alerts", "macos", "quiet hours", "do not disturb",
               "weekly", "recap", "summary", "badge", "menu bar", "test"],
    items: [
      { id: "notify-on", label: "Send notifications", keywords: ["on", "off", "switch", "pause"] },
      { id: "notify-quiet", label: "Quiet hours", keywords: ["night", "sleep", "quiet", "hold"] },
      { id: "notify-test", label: "Try it", keywords: ["test", "check now", "permission"] },
    ],
    render: renderSettingsNotifications,
  },
  {
    id: "updates",
    group: "Settings",
    label: "Automatic updates",
    description: "While Convexity is open, it keeps your data fresh by itself. Updates run quietly "
               + "in the background, and your own Refresh always goes first.",
    keywords: ["automatic", "auto refresh", "update", "daily", "schedule", "6am", "morning", "idle",
               "inactive", "fresh", "prices", "market hours", "background"],
    items: [
      { id: "auto-on", label: "Update automatically", keywords: ["on", "off", "switch"] },
      { id: "auto-daily", label: "Everything, once a day", keywords: ["daily", "6am", "night", "idle", "news", "analysts"] },
      { id: "auto-prices", label: "Prices, while markets are open", keywords: ["market", "open", "close", "30 minutes"] },
    ],
    render: renderSettingsUpdates,
  },
  {
    id: "distribution",
    group: "Settings",
    label: "Price distribution",
    description: "The σ on a stock's chart: where its price may be in 3 or 12 months, from its "
               + "listed options. Its mean is the model price (Model price, below). Kept with your data.",
    keywords: ["sigma", "σ", "distribution", "options", "implied volatility", "risk-neutral", "real-world"],
    items: [
      { id: "dist-measure", label: "Measure", keywords: ["risk-neutral", "real-world", "q", "p"] },
    ],
    render: renderSettingsDistribution,
  },
  {
    id: "model",
    group: "Settings",
    label: "Model price",
    description: "One expected return for every asset (CAPM + μ). The grid, the stock window, "
               + "the optimizer's analyst views and the export all use it. Kept with your data.",
    keywords: ["model price", "capm", "beta", "β", "mu", "μ", "alpha", "α", "expected return", "equity premium",
               "erp", "kappa", "κ", "shrink", "bswa", "analysts", "ic", "targets", "methodology"],
    items: [
      { id: "model-asset", label: "This asset", keywords: ["window", "live"] },
      { id: "model-theory", label: "How it is built", keywords: ["formula", "theory", "backtest", "welch", "methodology"] },
      { id: "model-erp", label: "Equity premium", keywords: ["erp", "premium"] },
      { id: "model-window", label: "Beta window", keywords: ["years", "window"] },
      { id: "model-shrink", label: "Beta shrink weight", keywords: ["shrink", "blume", "vasicek"] },
      { id: "model-ic", label: "Analyst IC", keywords: ["ic", "information coefficient", "track record"] },
      { id: "model-zcap", label: "z cap", keywords: ["z", "cap", "optimism"] },
      { id: "model-kappa", label: "Volatility ratio κ", keywords: ["kappa", "variance risk premium", "vrp"] },
    ],
    render: renderSettingsModel,
  },
  {
    id: "keys",
    group: "Data & models",
    label: "API keys",
    description: "Free keys: Finnhub for headlines, NVIDIA NIM for the News read and the AI "
               + "search, and Tavily for the AI search's web lookups. They are stored in config.json in the data folder (readable only "
               + "by you) and take effect immediately — no restart.",
    keywords: ["api key", "keys", "token", "secret", "finnhub", "nvidia", "nim", "news",
               "config.json", "credentials", "test key", "free key"],
    items: [
      { id: "key-finnhub", label: "Finnhub", keywords: ["finnhub", "headlines", "news", "token"] },
      { id: "key-nvidia", label: "NVIDIA NIM", keywords: ["nvidia", "nim", "llm", "news read"] },
      { id: "key-tavily", label: "Tavily", keywords: ["tavily", "web", "search", "ai search"] },
    ],
    render: renderSettingsKeys,
  },
  {
    id: "logs",
    group: "Help",
    label: "Logs",
    description: "Live tail of the backend console (stdout + stderr). In the desktop app this "
               + "is the only place these lines are visible.",
    keywords: ["console", "stdout", "stderr", "backend", "tail", "output", "errors",
               "debug", "traceback", "http requests"],
    items: [
      { id: "log-http", label: "Show HTTP requests",
        keywords: ["http", "requests", "noise", "server log"] },
    ],
    render: renderSettingsLogs,
  },
  {
    id: "guide",
    group: "Help",
    label: "Guide",
    description: "What each part of the app does, how to move through it, and the formula "
               + "behind every core column.",
    keywords: ["help", "guide", "how", "features", "workflow", "columns", "formulas", "info"],
    items: guideItems(),
    render: renderSettingsGuide,
  },
  {
    id: "about",
    group: "Help",
    label: "About",
    description: "Version, where this app keeps its data, and how to update it.",
    keywords: ["version", "release", "update", "changelog", "paths", "state files", "data"],
    items: [{ id: "version", label: "Version", keywords: ["build", "release date"] },
            { id: "chart-bars", label: "Portfolio chart bars", keywords: ["hlc", "candles", "volume", "approximate", "high", "low"] }],
    render: renderSettingsAbout,
  },
];

function settingsSectionById(id) {
  return SETTINGS_SECTIONS.find(s => s.id === id) || null;
}

const SETTINGS = {
  // Validate the persisted id against the registry: a section that gets renamed
  // or removed would otherwise leave a stale localStorage value rendering an
  // empty pane forever, with no way out but clearing site data.
  section: settingsSectionById(localStorage.getItem("settings_section"))
    ? localStorage.getItem("settings_section") : "general",
  query: "",
  runtime: null,         // cached /api/runtime-status payload
  runtimeBusy: false,
  lastSeq: 0,
  timer: null,
  modelTimer: null,     // model-download status poll (Models pane only)
  showHttp: false,       // server.py logs every request — off by default
  autoscroll: true,      // pauses itself when the user scrolls up to read
  lines: [],
};

function openSettings() {
  showOverlay("#settings-bg");
  // Always open unfiltered — reopening into a stale query looks like missing
  // settings rather than an active search.
  SETTINGS.query = "";
  const search = $("#settings-search");
  if (search) search.value = "";
  renderSettings();
  // The runtime status is cached for the session, but the first-run model
  // download can change it between opens: refresh a cached copy quietly.
  if (SETTINGS.runtime) loadRuntimeStatus(true);
  requestAnimationFrame(() => { const s = $("#settings-search"); if (s) s.focus(); });
}

function closeSettings() {
  if (!hideOverlay("#settings-bg")) return;
  stopLogPolling();
  stopModelPolling();
  // The overlay hides the page scrollbar, so anything measured while it was
  // open (applyTableFitMode reads .table-wrap's width) was measured against a
  // slightly wider wrap. Idempotent re-measure; does not rebuild rows.
  if (STATE.fitColumns) applyTableFitMode();
}

/* ----- search ----- */

function settingsHaystack(section) {
  if (!section._hay) {
    section._hay = [section.label, section.group, section.description,
                    ...(section.keywords || []),
                    ...(section.items || []).flatMap(i => [i.label, ...(i.keywords || [])])]
      .join(" ").toLowerCase();
  }
  return section._hay;
}

function settingsItemHaystack(item) {
  if (!item._hay) item._hay = [item.label, ...(item.keywords || [])].join(" ").toLowerCase();
  return item._hay;
}

/* AND semantics across tokens — "ml model" must not also return Logs. Plain
   substring, not fuzzy: with three sections and a handful of items, predictable
   beats clever. */
function settingsFilter(q) {
  const tokens = (q || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const section of SETTINGS_SECTIONS) {
    if (!tokens.length) { out.push({ section, matchedItemIds: [] }); continue; }
    const hay = settingsHaystack(section);
    if (!tokens.every(t => hay.includes(t))) continue;
    const matchedItemIds = (section.items || [])
      .filter(i => tokens.every(t => settingsItemHaystack(i).includes(t)))
      .map(i => i.id);
    out.push({ section, matchedItemIds });
  }
  return out;
}

/* ----- rendering ----- */

function renderSettings() {
  renderSettingsNav();
  renderSettingsPane();
}

// Settings sidebar (v1.28.6, modelled on Claude desktop): grouped vertical
// list, an outline icon per section, the neutral fill on the selected row. The
// groups render in this order; within a group, SETTINGS_SECTIONS order holds.
const SETTINGS_GROUP_ORDER = ["Settings", "Data & models", "Help"];
// 16px outline icons, stroke = currentColor (inline: no icon font, no CDN).
const SETTINGS_ICONS = {
  general: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/>',
  columns: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6 2.5v11M10 2.5v11"/>',
  models: '<ellipse cx="8" cy="4" rx="5" ry="1.8"/><path d="M3 4v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8"/>',
  investments: '<rect x="2" y="4" width="12" height="9.5" rx="1.5"/><path d="M5.5 4V3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1M2 8h12"/>',
  attention: '<path d="M8 2.2 14.2 13H1.8z"/><path d="M8 6.5v3M8 11.3v.2"/>',
  notifications: '<path d="M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.2H2.8zM6.6 13.8a1.5 1.5 0 0 0 2.8 0"/>',
  updates: '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 1.8v2.8h-2.8M8 5v3l2 1.3"/>',
  distribution: '<path d="M1.8 13.5h12.4M2.5 13c2-.2 2.8-9 5.5-9s3.5 8.8 5.5 9"/>',
  model: '<path d="M1.8 13.5h12.4M2.5 11.5 6 8l2.5 2 3.6-4.3"/><circle cx="13" cy="4.8" r="1.4"/>',
  keys: '<circle cx="5.2" cy="10.8" r="2.7"/><path d="M7.2 8.8 13.5 2.5M11.2 4.8l1.8 1.8M9.6 6.4l1.4 1.4"/>',
  logs: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M4.8 6.2 6.8 8l-2 1.8M8.2 10.2h3"/>',
  guide: '<path d="M2.5 3.2c2-.6 3.8-.4 5.5.8 1.7-1.2 3.5-1.4 5.5-.8v9.6c-2-.6-3.8-.4-5.5.8-1.7-1.2-3.5-1.4-5.5-.8zM8 4v9.6"/>',
  about: '<circle cx="8" cy="8" r="6"/><path d="M8 7.2v3.8M8 5v.2"/>',
};
function settingsIconSvg(id) {
  const d = SETTINGS_ICONS[id];
  return d ? `<svg class="settings-nav-icon" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`
           : `<span class="settings-nav-icon" aria-hidden="true"></span>`;
}

function renderSettingsNav() {
  const list = $("#settings-nav-list");
  if (!list) return;
  const hits = settingsFilter(SETTINGS.query);
  if (!hits.length) {
    list.innerHTML = `<div class="settings-nav-empty">No settings match
      “${escapeHtml(SETTINGS.query)}”.</div>`;
    return;
  }
  // A search that matched specific settings inside a section shows as a count
  // on its row (the pane then highlights the matching rows).
  const groups = [...SETTINGS_GROUP_ORDER,
    ...new Set(hits.map(h => h.section.group).filter(g => !SETTINGS_GROUP_ORDER.includes(g)))];
  const html = groups.map(g => {
    const rows = hits.filter(h => h.section.group === g);
    if (!rows.length) return "";
    return `<div class="settings-nav-group" role="group" aria-label="${escapeHtml(g)}">
      <div class="settings-nav-group-label">${escapeHtml(g)}</div>
      ${rows.map(({ section, matchedItemIds }) => {
        const n = matchedItemIds.length;
        const on = section.id === SETTINGS.section;
        return `<button type="button" class="settings-nav-item${on ? " active" : ""}"
            data-section="${section.id}" role="tab" aria-selected="${on}">
            ${settingsIconSvg(section.id)}<span class="settings-nav-label">${escapeHtml(section.label)}</span>${n ? `<span class="settings-nav-count">${n}</span>` : ""}
          </button>`;
      }).join("")}
    </div>`;
  });
  list.innerHTML = html.join("");
}

function renderSettingsPane() {
  // Unconditional, and deliberately the first statement: any section that is
  // not Logs must leave no live poller behind. Restarting is renderSettingsLogs'
  // job alone, so a future section can never leak a 1.5s timer against /api/logs.
  stopLogPolling();
  // Same rule for the model-download poller: only renderSettingsModels re-arms it.
  stopModelPolling();
  const pane = $("#settings-pane");
  if (!pane) return;
  const section = settingsSectionById(SETTINGS.section) || SETTINGS_SECTIONS[0];
  pane.innerHTML = `
    <div class="settings-pane-head">
      <div class="settings-section-title">${escapeHtml(section.label)}</div>
      <div class="settings-section-sub">${escapeHtml(section.description)}</div>
    </div>
    <div class="settings-pane-body${section.id === "logs" ? "" : " scroll"}" id="settings-pane-body"></div>`;
  section.render($("#settings-pane-body"));
}

function selectSettingsSection(id) {
  if (!settingsSectionById(id)) return;
  SETTINGS.section = id;
  try { localStorage.setItem("settings_section", id); } catch (e) {}
  renderSettingsNav();
  renderSettingsPane();
}

/* One row shape for every settings control, so General and Models look like one
   surface rather than two ad-hoc panes. */
function settingsRow({ id, label, help, control }) {
  return `<div class="settings-row" data-item="${id || ""}">
    <div class="settings-row-main">
      <div class="settings-row-label">${label}</div>
      ${help ? `<div class="settings-row-help">${help}</div>` : ""}
    </div>
    <div class="settings-row-control">${control || ""}</div>
  </div>`;
}

function renderSettingsGeneral(el) {
  const themeOpts = [
    ["light", "Light"], ["dark", "Dark"], ["bloomberg", "Bloomberg"],
  ].map(([v, lbl]) =>
    `<button class="settings-seg-opt" data-theme-opt="${v}">${lbl}</button>`).join("");
  el.innerHTML =
    settingsRow({
      id: "theme",
      label: "Theme",
      help: "Bloomberg is the terminal palette — amber labels on black, white data values. "
          + "It is also reachable by long-pressing the topbar theme switch.",
      control: `<div class="settings-seg">${themeOpts}</div>`,
    }) +
    settingsRow({
      id: "currency",
      label: "Default currency",
      help: "The currency the app opens in. The currency switch in the top bar changes it "
          + "until you close the app.",
      control: benchMenuHtml(Object.fromEntries(FX_SUPPORTED.map(c => [c, { label: FX_NAMES[c] || c }])),
        APP_PREFS.default_ccy || "USD", "settings-ccy", "Default currency"),
    }) +
    settingsRow({
      id: "fit",
      label: "Fit to screen",
      help: "Scale column widths and font size down just enough to keep the active view "
          + "inside the window, instead of scrolling horizontally.",
      control: `<label class="settings-check"><input type="checkbox" id="settings-fit"></label>`,
    });
  // Saved on the server (prefs.json), then shown at once.
  wireBenchSelect(el.querySelector("#settings-ccy"), async (c) => {
    await savePrefs({ default_ccy: c });
    fxSelect(c);
    renderSettingsGeneral(el);
  });
  // These controls MUTATE nothing themselves — they call the same functions the
  // topbar controls call, and the sync helpers paint both surfaces. Setting
  // STATE.fitColumns directly here would skip the table re-scale in render().
  // NOTE the attribute is data-theme-OPT, not data-theme: style.css themes via
  // unscoped [data-theme="dark"] / [data-theme="bloomberg"] attribute selectors,
  // so a button carrying data-theme="bloomberg" would silently adopt the entire
  // Bloomberg palette (amber text) while sitting inside a dark-theme page.
  el.querySelectorAll(".settings-seg-opt[data-theme-opt]").forEach(b => {
    b.onclick = () => setTheme(b.dataset.themeOpt);
  });
  const fit = $("#settings-fit");
  if (fit) fit.onchange = () => toggleFitColumns();
  syncThemeControls();
  syncFitControls();
  highlightSettingsMatches(el);
}

/* Column Presets — the management surface for the chips on the Holdings bar.
 *
 * Two things live here rather than in the bar itself. Reverting a built-in,
 * because it must be reachable for a preset you are not currently looking at
 * and must survive pressing Save on the "Modified" pill (Save silences the
 * flag; it does not make the edit un-revertable). And deleting a custom preset,
 * because the bar is now a plain row of chips and putting a destructive × on a
 * chip you click to select is asking for it.
 *
 * Re-renders itself after every mutation and calls render() so the bar repaints
 * — both helpers already refresh STATE from the server's response. */
function renderSettingsColumnPresets(el) {
  const counted = (n) => `${n} column${n === 1 ? "" : "s"}`;
  const builtins = BUILTIN_ORDER.map(name => {
    const modified = builtinIsModified(name);
    const acked = !!((STATE.builtinOverrides || {})[name] || {}).acked;
    const state = !modified ? `<span class="settings-ok-text">Factory default</span>`
      : acked ? `Modified &middot; saved by you`
              : `Modified &middot; not yet saved`;
    return settingsRow({
      id: "builtins",
      label: escapeHtml(name) + (name === STATE.activeViewName
        ? ` <span class="settings-status-pill ok">Active</span>` : ""),
      help: `${state} &middot; ${counted(getViewColumns(name).length)}`,
      control: `<button class="settings-btn" data-revert="${escapeHtml(name)}"${modified ? "" : " disabled"}>Revert to default</button>`,
    });
  }).join("");

  const customNames = customViewNames();
  const customs = customNames.length ? customNames.map(name => {
    const cv = (STATE.customViews || {})[name] || {};
    const when = cv.created_at ? ` &middot; saved ${escapeHtml(fmtDateDMY(cv.created_at))}` : "";
    return settingsRow({
      id: "customs",
      label: escapeHtml(name) + (name === STATE.activeViewName
        ? ` <span class="settings-status-pill ok">Active</span>` : ""),
      help: `${counted((cv.columns || []).length)}${when}`,
      control: `<button class="settings-btn danger" data-delcv="${escapeHtml(name)}">Delete</button>`,
    });
  }).join("") : `<div class="settings-section-sub">No presets of your own yet. Open
      <b>Customize…</b> on the column bar, arrange the columns you want, then use
      <b>Save as new</b>.</div>`;

  el.innerHTML =
    `<div class="settings-subhead">Built-in presets</div>` + builtins +
    `<div class="settings-subhead">Your presets</div>` + customs +
    `<div class="settings-section-sub">Your presets appear as green chips on the column
      bar, after Momentum, in the order you created them.</div>`;

  el.querySelectorAll("[data-revert]").forEach(b => {
    b.onclick = async () => {
      const name = b.dataset.revert;
      if (!confirm(`Restore "${name}" to its factory columns and colors?`)) return;
      await resetViewOverride(name);
      renderSettingsColumnPresets(el);
    };
  });
  el.querySelectorAll("[data-delcv]").forEach(b => {
    b.onclick = async () => {
      const name = b.dataset.delcv;
      if (!confirm(`Delete your preset "${name}"? This cannot be undone.`)) return;
      await deleteCustomView(name);
      renderSettingsColumnPresets(el);
    };
  });
  highlightSettingsMatches(el);
}

/* Shared by the News tab's Model Diagnostics banner and Settings > Models, so
   the two can never give different advice for the same failure. */
function mlRuntimeHint(rt) {
  const why = (rt && rt.reason) || "";
  if (/lightgbm|sklearn|scikit|ModuleNotFound|ImportError/i.test(why)) {
    return `The environment is missing a dependency. Re-run the installer
      (<code>./install.sh</code>, or <code>packaging/install.ps1</code> on Windows; <code>uv sync</code>
      in a development checkout), then fully quit and relaunch the app.`;
  }
  // model_missing = no COMPLETE artifact; an emptied folder counts as missing.
  if (rt && rt.model_missing) {
    const st = (rt.download || {}).state;
    if (st === "downloading" || st === "verifying" || st === "installing") {
      return `The model is being downloaded; the Market read starts on its own when it finishes.`;
    }
    return `The ${escapeHtml(rt.version || "model")} model is not installed. Retry the download in
      <b>Settings → Models &amp; Data</b>; <b>Settings → Logs</b> has the details.`;
  }
  if (rt && rt.model_dir && !rt.model_dir_exists) {
    // MLSENT_MODEL_DIR points somewhere empty: never downloaded into (user's choice).
    return `No artifact found at <code>${escapeHtml(rt.model_dir)}</code> — deploy the
      ${escapeHtml(rt.version || "mlsent")} bundle there, or unset <code>MLSENT_MODEL_DIR</code>.`;
  }
  return `Check <b>Settings → Logs</b> for the full backend output.`;
}

function loadRuntimeStatus(force) {
  if (SETTINGS.runtimeBusy) return;
  if (SETTINGS.runtime && !force) return;
  SETTINGS.runtimeBusy = true;
  fetch("/api/runtime-status").then(r => r.json()).then(d => {
    SETTINGS.runtime = d || {};
  }).catch(() => {
    SETTINGS.runtime = { error: true };
  }).finally(() => {
    SETTINGS.runtimeBusy = false;
    // Guard against a slow response clobbering a pane the user already left —
    // if they moved to Logs, re-rendering here would also kill the poller.
    if (SETTINGS.section === "models") renderSettingsPane();
  });
}

// First-run model download (model_fetch.py). While one is in flight the Models
// pane re-reads /api/runtime-status every 1.5 s; loadRuntimeStatus re-renders
// the pane, which clears this timer first and re-arms it only if still running.
const MODEL_DL_ACTIVE = ["downloading", "verifying", "installing"];

function stopModelPolling() {
  if (SETTINGS.modelTimer) { clearTimeout(SETTINGS.modelTimer); SETTINGS.modelTimer = null; }
}

function modelDownloadLine(dl) {
  const st = dl.state || "idle";
  const mb = (b) => (b / 1e6).toFixed(1);
  const since = (t) => !t ? "" : (Date.now() / 1000 - t < 60 ? "just now"
                                  : relTime(new Date(t * 1000).toISOString()));
  if (st === "downloading") {
    const n = dl.bytes || 0;
    return dl.total ? `Downloading ${mb(n)} / ${mb(dl.total)} MB (${Math.floor(100 * n / dl.total)}%)`
                    : `Downloading ${mb(n)} MB`;
  }
  if (st === "verifying") return "Verifying checksum";
  if (st === "installing") return "Installing";
  if (st === "installed") return `<span class="settings-ok-text">Installed</span> ${since(dl.finished_at)}`;
  if (st === "failed") return `<span class="settings-bad-text">Failed: ${escapeHtml(dl.error || "unknown")}</span>`;
  if (st === "disabled") return "Not installed — automatic download is disabled";
  return "";
}

function retryModelDownload(btn) {
  if (btn) btn.disabled = true;
  fetch("/api/model-download", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(r => r.json()).catch(() => null)
    .then(() => loadRuntimeStatus(true));
}

function renderSettingsModels(el) {
  const d = SETTINGS.runtime;
  if (!d) {
    // The first call pays for the LightGBM/sklearn import and the artifact load;
    // after that _STATE caches it process-wide and the route is instant.
    el.innerHTML = lcHtml("checking model runtime", { bar: true });
    loadRuntimeStatus();
    return;
  }
  if (d.error) {
    el.innerHTML = `<div class="settings-row-help">Could not reach the backend.</div>`;
    return;
  }
  const rt = d.ml || {};
  const pill = rt.available
    ? `<span class="settings-status-pill ok">Running</span>`
    : MODEL_DL_ACTIVE.includes((rt.download || {}).state)
    ? `<span class="settings-status-pill">Downloading</span>`
    : `<span class="settings-status-pill bad">Not running</span>`;
  const keys = d.keys || {};
  const llmPill = keys.llm_ok === false
    ? `<span class="settings-status-pill bad">Unavailable</span>`
    : keys.llm_ok === true ? `<span class="settings-status-pill ok">Running</span>`
    : `<span class="settings-status-pill">Not called yet</span>`;
  const kv = (k, v) => `<div class="settings-kv-k">${k}</div><div class="settings-kv-v">${v}</div>`;
  const dl = rt.download || {};
  const dlActive = MODEL_DL_ACTIVE.includes(dl.state);
  const dlLine = modelDownloadLine(dl);
  // Retry whenever there is no model to load and nothing is in flight — after
  // a failure, but also when auto-download was disabled or never started.
  // model_missing (server-side: not all six files present) rather than "the
  // folder exists" — an emptied folder must still offer the download.
  const canRetry = !rt.available && rt.model_missing && !dlActive;
  // With no model on disk the Download line already says what is happening;
  // a Reason row would repeat it (in red, even mid-download).
  const dlExplains = rt.model_missing && (dlActive || dl.state === "failed");
  let mlBody = `<div class="settings-kv">
      ${kv("Artifact", escapeHtml(rt.version || "—"))}
      ${dlLine ? kv("Download", dlLine) : ""}
      ${kv("Location", `${escapeHtml(rt.model_dir || "—")}${rt.model_dir && !rt.model_dir_exists ? " (missing)"
          : rt.model_missing ? " (incomplete)" : ""}`)}
      ${rt.available || dlExplains ? "" : kv("Reason", `<span class="settings-bad-text">${escapeHtml(rt.reason || "unknown")}</span>`)}
    </div>`;
  if (!rt.available) {
    mlBody += `<div class="settings-row-help">${mlRuntimeHint(rt)}</div>`;
  }
  // About dependencies, not the model files (a downloaded model loads at once).
  if (!rt.model_missing) mlBody += `<div class="settings-row-help">The model is loaded once
    per process and the result is cached, so installing a missing package requires a full app
    restart before this flips.</div>`;
  mlBody += `
    <div class="settings-btn-row">
      ${canRetry ? `<button class="settings-btn" id="settings-model-retry">Retry download</button>` : ""}
      <button class="settings-btn" id="settings-recheck">Re-check</button>
      <button class="settings-btn" id="settings-open-logs">Open Logs</button>
    </div>`;

  const env = d.env || {};
  const missing = env.missing || [];
  const envBody = missing.length
    ? `<div class="settings-kv">` + missing.map(m =>
        kv(escapeHtml(m.module),
           `<span class="${m.critical ? "settings-bad-text" : ""}">missing — disables ${escapeHtml(m.feature)}</span>`)
      ).join("") + `</div>
       <div class="settings-row-help">Re-run the installer (<code>./install.sh</code>, or
         <code>packaging/install.ps1</code> on Windows; <code>uv sync</code> in a development checkout),
         then relaunch.</div>`
    : `<div class="settings-kv">${kv("Status", "all runtime dependencies present")}
        ${kv("Interpreter", escapeHtml(env.executable || "—"))}
        ${kv("Python", escapeHtml(env.python || "—"))}</div>`;

  const yn = (b) => b ? `<span class="settings-ok-text">configured</span>`
                      : `<span class="settings-bad-text">not found</span>`;
  const provBody = `<div class="settings-kv">
      ${kv("Finnhub (news)", yn(keys.finnhub_key_set))}
      ${kv("NVIDIA NIM (News read)", yn(keys.nvidia_key_set))}
      ${kv("LM lexicon (Market read feature)", keys.lexicon_available ? "loaded" : "unavailable")}
    </div>
    <div class="settings-row-help">Add, test or remove keys in
      <a href="#" id="settings-goto-keys">Settings → API keys</a>. Only whether they were
      found is shown — never their values.</div>`;

  const llmBody = `<div class="settings-kv">
      ${kv("Model", escapeHtml(keys.llm_model || "—"))}
      ${keys.llm_ok === false ? kv("Reason", `<span class="settings-bad-text">${escapeHtml(keys.llm_error || "unknown")}</span>`) : ""}
    </div>
    <div class="settings-row-help">Reads each holding's headlines through five lenses, twice.
      Its status is the outcome of the last call; a failed refresh keeps the previous read and
      marks it stale.</div>`;
  el.innerHTML =
    settingsRow({ id: "llm-runtime", label: `News read (LLM) ${llmPill}`, control: "", help: llmBody }) +
    settingsRow({ id: "ml-runtime", label: `Market read (statistical model) ${pill}`, control: "", help: mlBody }) +
    settingsRow({ id: "env", label: "Runtime dependencies", help: envBody }) +
    settingsRow({ id: "providers", label: "News providers", help: provBody }) +
    settingsRow({
      id: "reference",
      label: `Reference data (S&P 500) ${referencePill(d.reference)}`,
      control: `<label class="settings-check"><input type="checkbox" id="settings-reference"
        ${(d.reference || {}).enabled ? "checked" : ""}
        ${(d.reference || {}).env_disabled ? "disabled" : ""}></label>`,
      help: referenceBody(d.reference || {}),
    }) +
    settingsRow({ id: "symbols", label: `Symbol list (company search) ${symbolsPill(d.symbols)}`,
                  control: "", help: symbolsBody(d.symbols || {}) });

  const rc = $("#settings-recheck");
  if (rc) rc.onclick = () => { SETTINGS.runtime = null; renderSettingsPane(); loadRuntimeStatus(true); };
  const ol = $("#settings-open-logs");
  if (ol) ol.onclick = () => selectSettingsSection("logs");
  const rd = $("#settings-model-retry");
  if (rd) rd.onclick = () => retryModelDownload(rd);
  const gk = $("#settings-goto-keys");
  if (gk) gk.onclick = (e) => { e.preventDefault(); selectSettingsSection("keys"); };
  const rf = $("#settings-reference");
  if (rf) rf.onchange = () => postReferencePack({ enabled: rf.checked });
  const rn = $("#settings-reference-now");
  if (rn) rn.onclick = () => { rn.disabled = true; postReferencePack({ action: "refresh" }); };
  const refBusy = ["checking", "downloading"].includes((d.reference || {}).state)
    || ["checking", "downloading"].includes((d.symbols || {}).state);
  if (dlActive || refBusy) SETTINGS.modelTimer = setTimeout(() => loadRuntimeStatus(true), 1500);
  highlightSettingsMatches(el);
}

/* Settings -> Models & Data -> Reference data: the daily S&P 500 pack
   (src/convexity/reference_pack.py). The switch turns off both the download
   and its use; the status comes from /api/runtime-status. */
function referencePill(r) {
  if (!r || !r.enabled) return `<span class="settings-status-pill">Off</span>`;
  if (["checking", "downloading"].includes(r.state)) return `<span class="settings-status-pill">Checking</span>`;
  if (r.in_use) return `<span class="settings-status-pill ok">In use</span>`;
  return `<span class="settings-status-pill bad">Not in use</span>`;
}

function referenceAgeText(days) {
  if (days == null) return "";
  return days <= 0 ? "today" : days === 1 ? "1 day old" : `${days} days old`;
}

function referenceBody(r) {
  const kv = (k, v) => `<div class="settings-kv-k">${k}</div><div class="settings-kv-v">${v}</div>`;
  const inst = r.installed;
  const rows = [];
  if (inst) {
    rows.push(kv("Data from", `${escapeHtml(inst.date)} · ${referenceAgeText(inst.age_days)}`
      + (inst.stale ? ` <span class="settings-bad-text">(too old to use)</span>` : "")));
    rows.push(kv("Coverage", `${inst.n_names || "—"} names · ${((inst.rows || {}).history || 0).toLocaleString(NUM_LOCALE)} ticker-days`));
  } else {
    rows.push(kv("Data", r.enabled ? "not downloaded yet" : "—"));
  }
  if (r.state === "failed" && r.error) {
    rows.push(kv("Last check", `<span class="settings-bad-text">${escapeHtml(r.error)}</span> — ignored`));
  }
  if (r.installed_error) rows.push(kv("Installed copy", `<span class="settings-bad-text">${escapeHtml(r.installed_error)}</span>`));
  return `A daily Market read of the S&amp;P 500, built by this project on GitHub: it anchors the
    Market read percentile until you have 200 reads of your own, and adds a “Model (500 names)”
    view to the Track record.
    <div class="settings-kv">${rows.join("")}</div>
    <div class="settings-row-help">Downloads a public file from GitHub once a day — GitHub sees
      that a copy of Convexity is running, never what you hold. This switch also covers the
      weekly symbol list below.${r.env_disabled
      ? " Switched off by <code>CONVEXITY_REFERENCE_PACK=0</code>." : ""}</div>
    ${r.enabled ? `<div class="settings-btn-row"><button class="settings-btn" id="settings-reference-now">Check now</button></div>` : ""}`;
}

/* Settings -> Models & Data -> Symbol list: the weekly symbol pack
   (src/convexity/symbol_db.py) behind Find companies. It shares the
   reference-data switch above; switched off, a copy already downloaded keeps
   working. */
function symbolsPill(r) {
  if (!r) return "";
  if (["checking", "downloading"].includes(r.state)) return `<span class="settings-status-pill">Checking</span>`;
  if (r.installed) return `<span class="settings-status-pill ok">In use</span>`;
  return `<span class="settings-status-pill${r.state === "disabled" ? "" : " bad"}">Not downloaded</span>`;
}

function symbolsBody(r) {
  const kv = (k, v) => `<div class="settings-kv-k">${k}</div><div class="settings-kv-v">${v}</div>`;
  const rows = [r.installed
    ? kv("Data from", `${escapeHtml(r.installed.date)} · ${Number(r.installed.rows).toLocaleString(NUM_LOCALE)} listings`)
    : kv("Data", r.state === "disabled" ? "switched off" : "not downloaded yet")];
  if (r.state === "failed" && r.error) {
    rows.push(kv("Last check", `<span class="settings-bad-text">${escapeHtml(r.error)}</span> — ignored`));
  }
  return `Every listing Yahoo has (stocks in 59 regions, ETFs, funds, indices) with sector,
    industry and size, so Find companies and typed company names work offline.
    <div class="settings-kv">${rows.join("")}</div>
    <div class="settings-row-help">Downloaded from GitHub once a week, under the Reference data
      switch above.</div>`;
}

async function postReferencePack(body) {
  try {
    await fetch("/api/reference-pack", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch { /* the re-read below shows the state either way */ }
  loadRuntimeStatus(true);
}

/* Settings -> API keys. The rule for this pane: a key value exists in the page
   only between the keystroke and the POST. Inputs are never prefilled (the
   server cannot return a key anyway — /api/keys is booleans and a source
   name), the value is read at click time, the input is emptied as soon as the
   request is sent, and nothing about it goes into SETTINGS or localStorage. */
const KEY_PROVIDERS = [
  { id: "finnhub", label: "Finnhub", item: "key-finnhub",
    what: "Company headlines for the News tab (plus the Rec Δ6M and MSPR columns).",
    link: "https://finnhub.io/register", linkText: "finnhub.io/register" },
  { id: "nvidia", label: "NVIDIA NIM", item: "key-nvidia",
    what: "The News read: an LLM reads each holding's headlines through five lenses. It also runs the AI company search.",
    link: "https://build.nvidia.com/", linkText: "build.nvidia.com (Get API Key)" },
  { id: "tavily", label: "Tavily", item: "key-tavily",
    what: "Web search for the AI company search, 1,000 searches a month. Without it most web lookups are refused; the rest of the search still works.",
    link: "https://app.tavily.com/", linkText: "app.tavily.com" },
];
const KEY_TEST_TEXT = {
  ok: ["ok", "Key works."],
  rejected: ["bad", "Key rejected by the provider — check it was copied whole."],
  rate_limited: ["", "Rate-limited right now — try again in a minute."],
  unavailable: ["bad", "The provider is unavailable right now (the key may still be fine)."],
  network_error: ["bad", "Could not reach the provider — check the connection."],
  no_key: ["bad", "No key set."],
  error: ["bad", "Unexpected answer from the provider."],
};

function keySourceText(p) {
  if (!p || !p.set) return `<span class="settings-status-pill bad">Not set</span>`;
  const src = p.source === "env" ? `environment variable <code>${escapeHtml(p.env_var || "")}</code>`
            : "config.json";
  return `<span class="settings-status-pill ok">Set</span> <span class="settings-key-src">from ${src}</span>`;
}

function renderSettingsKeys(el) {
  el.innerHTML = lcHtml("reading key status", { bar: true });
  fetch("/api/keys").then(r => r.json()).then(st => {
    if (!el.isConnected) return;
    paintSettingsKeys(el, st);
  }).catch(() => {
    if (el.isConnected) el.innerHTML = `<div class="settings-row-help">Could not reach the backend.</div>`;
  });
}

function paintSettingsKeys(el, st, notes = {}) {
  const rows = KEY_PROVIDERS.map(p => {
    const s = st[p.id] || {};
    const envNote = s.source === "env"
      ? `<div class="settings-row-help">The environment variable wins over config.json while it is
          set${s.in_config ? " — the key saved here is used once it is unset" : ""}.</div>` : "";
    const note = notes[p.id];
    const noteHtml = note ? `<div class="settings-row-help settings-key-note ${note.cls || ""}">${escapeHtml(note.text)}</div>` : "";
    const help = `<div>${keySourceText(s)}</div>
      <div class="settings-row-help">${escapeHtml(p.what)} Free key:
        <a href="${p.link}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.linkText)}</a></div>
      ${envNote}
      <form class="settings-key-form" data-provider="${p.id}" autocomplete="off">
        <input type="password" class="settings-key-input" id="key-input-${p.id}"
          autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off"
          placeholder="${s.set ? "Paste a new key to replace it" : "Paste your key"}"
          aria-label="${escapeHtml(p.label)} API key">
        <button type="submit" class="settings-btn" data-key-act="save">Save</button>
        <button type="button" class="settings-btn" data-key-act="test" ${s.set ? "" : "disabled"}>Test</button>
        ${s.in_config ? `<button type="button" class="settings-btn danger" data-key-act="clear">Remove</button>` : ""}
      </form>
      ${noteHtml}`;
    return settingsRow({ id: p.item, label: p.label, help });
  }).join("");
  const cfgWarn = st.config_ok === false
    ? `<div class="settings-row-help settings-bad-text">config.json in the data folder is not
        valid JSON, so nothing can be saved into it. Fix or delete
        <code>${escapeHtml(st.config_path || "config.json")}</code>, then save again.</div>` : "";
  el.innerHTML = cfgWarn + rows;
  el.querySelectorAll(".settings-key-form").forEach(form => {
    const provider = form.dataset.provider;
    form.addEventListener("submit", (e) => { e.preventDefault(); keyAction(el, form, provider, "save"); });
    form.querySelectorAll("button[type=button]").forEach(b =>
      b.addEventListener("click", () => keyAction(el, form, provider, b.dataset.keyAct)));
  });
  highlightSettingsMatches(el);
}

async function keyAction(el, form, provider, act) {
  if (form.dataset.busy) return;  // double submit: one request at a time per provider
  const input = form.querySelector(".settings-key-input");
  let body;
  if (act === "save") {
    const key = input.value.trim();
    if (!key) { paintKeyNote(form, "bad", "Paste a key first."); input.focus(); return; }
    body = { provider, action: "set", key };
  } else if (act === "clear") {
    body = { provider, action: "clear" };
  } else {
    body = { provider };
  }
  input.value = "";
  form.dataset.busy = "1";
  form.querySelectorAll("button").forEach(b => { b.disabled = true; });
  paintKeyNote(form, "", act === "test" ? "Testing…" : "Saving…");
  try {
    const r = await fetch(act === "test" ? "/api/keys/test" : "/api/keys", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    body = null;
    const d = await r.json().catch(() => ({}));
    if (act === "test") {
      const [cls, text] = KEY_TEST_TEXT[d.status] || KEY_TEST_TEXT.error;
      const st = await fetch("/api/keys").then(x => x.json());
      if (el.isConnected) paintSettingsKeys(el, st, { [provider]: { cls: cls === "ok" ? "settings-ok-text" : cls === "bad" ? "settings-bad-text" : "", text: text + (d.http ? ` (HTTP ${d.http})` : "") } });
      return;
    }
    if (!r.ok) {
      const st = await fetch("/api/keys").then(x => x.json()).catch(() => ({}));
      if (el.isConnected) paintSettingsKeys(el, st, { [provider]: { cls: "settings-bad-text", text: d.error || `Failed (HTTP ${r.status})` } });
      return;
    }
    SETTINGS.runtime = null;  // Models & Data re-reads the key booleans
    refreshHealthBanners();
    const s = d[provider] || {};
    const text = act === "clear"
      ? (s.set ? "Removed from config.json — a key from another source is still in effect." : "Removed.")
      : (s.source === "env" ? "Saved to config.json, but the environment variable is still in effect."
                            : "Saved. It is in use now — no restart needed.");
    if (el.isConnected) paintSettingsKeys(el, d, { [provider]: { cls: "settings-ok-text", text } });
  } catch (e) {
    if (el.isConnected) paintKeyNote(form, "bad", "Could not reach the backend.");
    form.querySelectorAll("button").forEach(b => { b.disabled = false; });
  } finally {
    delete form.dataset.busy;
  }
}

function paintKeyNote(form, cls, text) {
  let n = form.parentNode.querySelector(".settings-key-note");
  if (!n) {
    n = document.createElement("div");
    n.className = "settings-row-help settings-key-note";
    form.after(n);
  }
  n.className = `settings-row-help settings-key-note ${cls === "bad" ? "settings-bad-text" : cls === "ok" ? "settings-ok-text" : ""}`;
  n.textContent = text;
}

function renderSettingsLogs(el) {
  el.innerHTML = `
    <div class="settings-log-controls">
      <label><input type="checkbox" id="log-http" ${SETTINGS.showHttp ? "checked" : ""}> Show HTTP requests</label>
      <span class="spacer" style="flex:1"></span>
      <span id="log-status"></span>
    </div>
    <div class="settings-log-body" id="log-body"></div>`;
  $("#log-http").onchange = (e) => { SETTINGS.showHttp = e.target.checked; renderLogLines(); };
  const body = $("#log-body");
  // Autoscroll sticks to the bottom, but pauses the moment the user scrolls up
  // to read something — otherwise a busy refresh yanks the view away mid-line.
  body.addEventListener("scroll", () => {
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 24;
    SETTINGS.autoscroll = atBottom;
    const st = $("#log-status");
    if (st) st.innerHTML = atBottom ? "" : '<span class="settings-log-paused">autoscroll paused</span>';
  });
  renderLogLines();
  startLogPolling();
}

/* ---------------------------------------------------------------------------
 * Multiple portfolios: the pill, the switch and Settings' list (books.py).
 * A switch repaints in one go: the answer carries the new portfolio's holdings
 * and last good page, and everything of the old one is dropped in the same tick.
 * --------------------------------------------------------------------------- */
/* One at a time, so the server sees them in the order sent, and only the newest
   answer counts: the last one says what the server ended on. null when overtaken. */
let _booksQueue = Promise.resolve(), _booksAsked = 0;
function booksAsk(send) {
  const n = ++_booksAsked, run = _booksQueue.then(send);
  _booksQueue = run.catch(() => {});
  return run.then(d => n === _booksAsked ? d : null);
}
async function booksLoad(facts) {
  try { booksApply(await booksAsk(async () => (await fetch("/api/investments/books" + (facts ? "?facts=1" : ""))).json())); }
  catch (e) { /* keeps what it knows */ }
}
function booksPost(act, body) {
  return booksAsk(async () => {
    const r = await fetch("/api/investments/books/" + act, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ccy: FX_QUOTE, ...body }) });
    let d = {};
    try { d = await r.json(); } catch (e) { /* non-JSON error */ }
    if (!r.ok) throw new Error(d.message || "Couldn't save that. Try again in a moment.");
    return d;
  });
}
function booksApply(d) {
  if (!d) return;
  const active = d.page?.book_id || d.active;  // the name is the page's own
  const moved = BOOKS.active && active !== BOOKS.active;
  Object.assign(BOOKS, { enabled: d.enabled, active, books: d.books, unreadable: d.unreadable });
  booksPaintPill();
  if (moved) booksSwitched(d);
}
function booksSwitched(d) {
  INV.seq++; INV.loading = null; _invChkSeq++;
  INV.book = d.page || null; INV.imp = null; INV.editing = null; INV.risk = null; INV.recap = null; INV.attMore = false;
  INV_FULL.extras = {}; INV_FULL.pending.clear();
  NOTIFY.seq = null;  // what went out for the old one stays unread in the outbox
  invMenuClose(); invClosePop(); invFullClose(); closeModal();
  if (REFRESH.bookOf && REFRESH.bookOf !== BOOKS.active) rfReset("idle");
  const host = $("#inv-page");
  if (!INV.book && !host.classList.contains("hidden")) host.innerHTML = `<div class="inv-loading">Reading your prices…</div>`;
  invRender();
  invBadge(INV.book?.attention);
  invLoad();
  booksFollow(d.symbols);
  wiFollowBooks();   // what-ifs show only with their own portfolio
}
/* The red Portfolios tab follows; hidden, it waits until a research page opens. */
async function booksFollow(symbols) {
  const open = viewIsBook(STATE.activeView);
  BOOK.symbols = symbols || []; BOOK.weights = null;
  delete STATE.analyticsByTab[BOOK_KEY];
  if (open) {  // all in this tick, before the first await: it paints with the name
    BUILD_GEN++; BUILD_STREAMING = false; _analyticsReqId++; _activateGen++;
    $("#refresh").disabled = false; hideProgress();
    DATA = []; STATE.analytics = null; render(); renderAnalyticsBody();
    setEntries(bookEntries());
  }
  renderTabs();
  if (!symbols) { await loadBookSymbols(); if (open) setEntries(bookEntries()); renderTabs(); }
  if (!open) return;
  if (!BOOK.symbols.length) { STATE.activeView = null; renderEditorMeta(); }
  else if (document.body.dataset.page === "investments") BOOK.follow = true;
  else activateTab(BOOK_KEY, { silent: true });
}
/* A change that may move what shows; an open import review keeps the page until finished. */
async function booksMove(act, body, land) {
  if (INV.imp?.prop && (act !== "enabled" || (!body.on && BOOKS.active !== "main"))) throw new Error("Finish or cancel the import first.");
  const d = await booksPost(act, body);
  if (d && land) { closeSettings(); showPage("investments"); }
  booksApply(d);
}
function booksPaintPill() {
  const host = $("#book-pill");
  const cur = BOOKS.books.find(b => b.id === BOOKS.active);
  host.innerHTML = BOOKS.enabled && cur ? benchMenuHtml(
    { ...Object.fromEntries(BOOKS.books.map(b => [b.id, { label: b.name }])), __manage__: { label: "Manage portfolios…" } },
    BOOKS.active, "book-dd", "") : "";
  if (!host.innerHTML) return;
  const trig = host.querySelector(".bench-trigger");
  trig.classList.add("fx-btn");
  trig.removeAttribute("title");
  trig.dataset.tip = "Which portfolio is showing";
  host.querySelector('[data-bench="__manage__"]').classList.add("book-manage");
  host.querySelector('[data-bench="__manage__"] .bench-opt-label').insertAdjacentHTML("afterbegin",
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10.3 4.3c.4-1.8 3-1.8 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8.4 1.8 3 0 3.4a1.7 1.7 0 0 0-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 0 0-2.6 1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 0 0-2.5-1c-1.6.9-3.3-.9-2.4-2.4a1.7 1.7 0 0 0-1.1-2.6c-1.8-.4-1.8-3 0-3.4a1.7 1.7 0 0 0 1.1-2.5c-.9-1.6.8-3.3 2.4-2.4a1.7 1.7 0 0 0 2.5-1.1z"/><circle cx="12" cy="12" r="3"/></svg>`);
  wireBenchSelect(host.querySelector(".bench-dd"), (id) => {
    if (id === "__manage__") { SETTINGS.section = "investments"; openSettings(); }
    else if (id !== BOOKS.active) booksMove("show", { id }).catch(err => toast(err.message));
  });
}
const booksMoney = (v, ccy) => {
  const known = ccy === FX_QUOTE || (FX_RATES[ccy] && FX_RATES[FX_QUOTE]);
  return (known ? invSym() : FX_SYMBOL[ccy] || ccy + " ") + Math.round(known ? fxConvert(v, ccy) : v).toLocaleString(NUM_LOCALE);
};
const booksValue = (x) => x.id === BOOKS.active && invOk(INV.book?.headline?.value) ? invMoney(INV.book.headline.value)
  : invOk(x.value) ? booksMoney(x.value, x.ccy) : "";
const booksHoldings = (n) => `${n} holding${n === 1 ? "" : "s"}`;
function booksFacts(x) {
  if (x.unreadable) return "This portfolio's file couldn't be read. It was left untouched.";
  if (!x.holdings) return ["No holdings yet", x.created_at && `added ${fmtDateMDY(x.created_at)}`].filter(Boolean).join(" · ");
  const val = booksValue(x);
  return [booksHoldings(x.holdings), val && (x.id === BOOKS.active ? val : `${val} when last opened`),
    x.changed && `changed ${fmtDateMDY(x.changed)}`].filter(Boolean).join(" · ");
}
function booksNameRow(value, placeholder, help, ok) {
  return `<div class="settings-row books-naming"><div class="settings-row-main">
      <input class="settings-key-input books-name" id="books-name" type="text" maxlength="20" placeholder="${placeholder}" value="${escapeHtml(value)}" aria-label="Portfolio name">
      <div class="inv-form-err" id="books-name-err" role="alert"></div>${help ? `<div class="settings-row-help">${help}</div>` : ""}
    </div><div class="settings-row-control"><div class="settings-btn-row" style="margin-top:0">
      <button class="settings-btn" type="button" data-books-cancel>Cancel</button>
      <button class="settings-btn" type="button" data-books-save>${ok}</button>
    </div></div></div>`;
}
function booksRowHtml(x) {
  if (BOOKS.edit?.id === x.id) return booksNameRow(x.name, "", "", "Save");
  const on = x.id === BOOKS.active, id = escapeHtml(x.id);
  const del = x.id === "main" ? "" : on
    ? `<button class="books-act del" type="button" aria-disabled="true" data-tip="Show another portfolio first.">Delete</button>`
    : `<button class="books-act del" type="button" data-books-del="${id}">Delete</button>`;
  return settingsRow({ id: "book-" + id, label: escapeHtml(x.name), help: escapeHtml(booksFacts(x)),
    control: `<div class="books-ctl">
      <div class="books-col-show">${on ? `<span class="books-on">Showing</span>` : `<button class="settings-btn" type="button" data-books-show="${id}">Show</button>`}</div>
      <div class="books-col-act"><button class="books-act" type="button" data-books-rename="${id}">Rename</button></div>
      <div class="books-col-act">${del}</div></div>` });
}
function booksSettingsHtml() {
  const kept = BOOKS.books.length - 1;
  const keptLine = !kept || BOOKS.enabled ? "" : kept === 1
    ? "<br>The other portfolio is kept. It comes back when you turn this on again."
    : `<br>The ${kept} other portfolios are kept. They come back when you turn this on again.`;
  const damaged = BOOKS.unreadable ? "<br>The list of portfolios (<code>state/books.json</code>) is damaged, so it was left untouched. Repair or remove it to make changes." : "";
  const sw = settingsRow({ id: "inv-multi", label: "Multiple portfolios",
    help: "Keep separate portfolios, for example for someone else, and switch between them from the top bar." + keptLine + damaged,
    control: `<label class="settings-check"><input type="checkbox" id="books-on"${BOOKS.enabled ? " checked" : ""}${BOOKS.unreadable ? " disabled" : ""} aria-label="Multiple portfolios"></label>` });
  if (!BOOKS.enabled) return sw;
  const adding = BOOKS.edit && !BOOKS.edit.id;
  return sw + `<div class="settings-subhead">Portfolios</div>` + BOOKS.books.map(booksRowHtml).join("")
    + (adding ? booksNameRow("", "Name, for example Partner", "Starts empty. It opens straight away so you can bring in its investments.", "Add")
      : `<button class="books-add" type="button" data-books-add>+ Add a portfolio</button>`)
    + (booksMany() ? `<div class="books-note">Alerts and news reads run only for the one showing.</div>` : "")
    + `<div class="books-sep"></div>`;
}
new ResizeObserver(() => {  // a lone clipped letter says nothing: gone, until it has room
  const s = $("#status");
  s.classList.toggle("status-clip", BOOKS.enabled && s.clientWidth < 64 && s.scrollWidth > s.clientWidth);
}).observe($("#status"));
async function booksAskDelete(x) {
  const n = x.entries || 0, val = booksValue(x);
  const ok = await showConfirm({ safe: true, title: `Delete the ${x.name} portfolio?`, okLabel: `Delete ${x.name}`,
    body: `<p>This removes everything in it: <b>${x.holdings ? booksHoldings(x.holdings) : "no holdings"}</b>${x.holdings && val ? ` worth ${escapeHtml(val)}` : ""}, <b>${n > 1 ? `${n} recorded trades, dividends and deposits` : n ? "1 recorded entry" : "no recorded trades"}</b>, and its limits, plans and dismissed items.</p>
      <p>Your other portfolios are not touched. You can't undo this in the app. A copy is kept in the data folder.</p>` });
  if (!ok) return;
  try {
    booksApply(await booksPost("delete", { id: x.id }));
    await wiFollowBooks();   // its what-ifs came back as plain portfolios
  } catch (err) { toast(err.message); }
  renderSettingsPane();
}
/* The list's clicks and the name field. ``repaint`` keeps the section's own state. */
function booksWire(el, repaint) {
  const closeEdit = () => { BOOKS.edit = null; repaint(); };
  const save = async () => {
    const name = el.querySelector("#books-name").value, id = BOOKS.edit?.id;
    try {
      if (id) booksApply(await booksPost("rename", { id, name }));
      else await booksMove("add", { name }, true);
      BOOKS.edit = null;
      if (id) renderSettingsPane();
    } catch (err) { el.querySelector("#books-name-err").textContent = err.message; }
  };
  el.querySelector("#books-on")?.addEventListener("change", async (e) => {
    BOOKS.edit = null;
    try { await booksMove("enabled", { on: e.target.checked }); } catch (err) { toast(err.message); }
    renderSettingsPane();
  });
  const name = el.querySelector("#books-name");
  if (name) {
    name.focus(); name.select();
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); save(); }
      else if (e.key === "Escape") { e.stopPropagation(); closeEdit(); }
    });
  }
  el.onclick = (e) => {
    const t = e.target.closest("[data-books-show],[data-books-rename],[data-books-del],[data-books-add],[data-books-cancel],[data-books-save]");
    if (!t) return;
    if ("booksShow" in t.dataset) booksMove("show", { id: t.dataset.booksShow }, true).catch(err => toast(err.message));
    else if ("booksRename" in t.dataset) { BOOKS.edit = { id: t.dataset.booksRename }; repaint(); }
    else if ("booksAdd" in t.dataset) { BOOKS.edit = { id: null }; repaint(); }
    else if ("booksCancel" in t.dataset) closeEdit();
    else if ("booksSave" in t.dataset) save();
    else booksAskDelete(BOOKS.books.find(b => b.id === t.dataset.booksDel));
  };
}

/* Settings → My Investments. Clear is one journal step on the server, so
 * Undo on My Investments brings every entry back; a dated copy of the book
 * is also kept in the data folder (investments.clear). Two clicks: the first
 * only asks. */
async function renderSettingsInvestments(el) {
  let b = INV.book;
  if (!b || b.error) {
    el.innerHTML = `<div class="settings-row-help">Loading…</div>`;
    try { b = await (await fetch("/api/investments?ccy=" + encodeURIComponent(FX_QUOTE))).json(); }
    catch (e) { b = { empty: true, error: true }; }
  }
  await booksLoad(true);
  let n = (b.entries || []).length;
  const paint = (asking, err = "") => {
    const where = BOOKS.active === "main" ? "state" : `state/books/${escapeHtml(BOOKS.active)}`;
    el.innerHTML = booksSettingsHtml() + settingsRow({
      id: "inv-clear",
      label: booksMany() ? "Clear the portfolio showing" : "Clear my investments",
      help: n ? `Removes all ${n} entr${n === 1 ? "y" : "ies"} from ${booksMany() ? "the portfolio showing" : "My Investments"}, to start again (say, to
          re-import a screenshot). Undo on My Investments brings them back, and a copy of the book
          is kept in the data folder (<code>${where}/investments.before-clear-…json</code>).`
        : "There is nothing to clear: My Investments has no entries.",
      control: asking
        ? `<div class="settings-btn-row" style="margin-top:0"><button class="settings-btn" id="inv-clear-cancel">Cancel</button>
             <button class="settings-btn danger" id="inv-clear-go">Clear ${n} entr${n === 1 ? "y" : "ies"}</button></div>`
        : `<button class="settings-btn danger" id="inv-clear-ask"${n ? "" : " disabled"}>Clear…</button>`,
    }) + (err ? `<div class="inv-form-err" role="alert">${escapeHtml(err)}</div>` : "");
    booksWire(el, () => paint(false));
    el.querySelector("#inv-clear-ask")?.addEventListener("click", () => paint(true));
    el.querySelector("#inv-clear-cancel")?.addEventListener("click", () => paint(false));
    el.querySelector("#inv-clear-go")?.addEventListener("click", async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        const d = await invPost("clear", { base_rev: b.rev ?? 0 });
        INV.book = d; INV.imp = null;
        closeSettings();
        $("#inv-btn").click();
        toast(d.undo_label || "Cleared", { label: "Undo", fn: () => invUndo(false) });
      } catch (err) {
        // Changed elsewhere (another window, an import): reload the book so
        // the count and the revision are current, then ask again.
        try { b = await (await fetch("/api/investments?ccy=" + encodeURIComponent(FX_QUOTE))).json(); INV.book = b; }
        catch (e2) { /* keep the old one */ }
        n = (b.entries || []).length;
        paint(n > 0, /another window/.test(err.message)
          ? "Your investments changed in the meantime; the count above is up to date now." : err.message);
      }
    });
  };
  paint(false);
}

/* Settings → Attention (Phase 7): one row per rule, on/off and its
 * limit, saved on change (attention.py validates and clamps). */
async function renderSettingsAttention(el) {
  let a = INV.book?.attention;
  if (!a?.rules) {
    el.innerHTML = `<div class="settings-row-help">Loading…</div>`;
    try { a = await (await fetch("/api/investments/attention?ccy=" + encodeURIComponent(FX_QUOTE))).json(); }
    catch (e) { a = null; }
  }
  if (!a?.rules) {
    el.innerHTML = `<div class="settings-row-help">The rules show once My Investments has a book.</div>`;
    return;
  }
  const sev = { high: "Needs a look", info: "For your information", upcoming: "Upcoming" };
  el.innerHTML = a.rules.map(r => settingsRow({
    id: "att-" + r.key,
    label: escapeHtml(r.label),
    help: r.value == null ? `${sev[r.severity]}.${r.note ? " " + escapeHtml(r.note) : ""}`
      : `${sev[r.severity]}. Default ${r.default}${r.unit === "%" ? "%" : " " + escapeHtml(r.unit)}.${r.note ? " " + escapeHtml(r.note) : ""}`,
    control: r.value == null  // a switch (Phase 8's plan rules): the levels are each plan's
      ? `<span class="att-rule"><label class="settings-check"><input type="checkbox" data-att-on="${r.key}"${r.on ? " checked" : ""} aria-label="Watch: ${escapeHtml(r.label)}"></label></span>`
      : `<span class="att-rule"><input type="number" class="att-num" data-att-rule="${r.key}" value="${r.value}" min="${r.min}" max="${r.max}" step="${r.unit === "%" || r.unit === "days" ? 1 : 0.5}" aria-label="${escapeHtml(r.label)}"${r.on ? "" : " disabled"}>
      <span class="att-unit">${escapeHtml(r.unit)}</span>
      <label class="settings-check"><input type="checkbox" data-att-on="${r.key}"${r.on ? " checked" : ""} aria-label="Watch: ${escapeHtml(r.label)}"></label></span>`,
  })).join("") + `<div class="settings-row-help" id="att-msg" role="status"></div>`;
  const save = async (key, change) => {
    try {
      invAttApply(await invAttPost("rules", { rules: { [key]: change } }));
      renderSettingsAttention(el);
    } catch (err) { const m = el.querySelector("#att-msg"); if (m) m.textContent = err.message; }
  };
  el.querySelectorAll("[data-att-rule]").forEach(i => i.addEventListener("change", () => {
    if (i.value === "" || !isFinite(+i.value)) return;
    save(i.dataset.attRule, { value: +i.value });
  }));
  el.querySelectorAll("[data-att-on]").forEach(i => i.addEventListener("change", () => save(i.dataset.attOn, { on: i.checked })));
}

/* Settings → Notifications (Phase 9). The switch and quiet hours
 * are kept in prefs.json (they must outlive the page, like the default
 * currency); off means nothing is scheduled and nothing sent. */
async function renderSettingsNotifications(el) {
  let p = {};
  try { p = await (await fetch("/api/prefs")).json(); } catch (e) { /* the defaults */ }
  const on = p.notify_on !== false, qon = p.quiet_on !== false;
  const from = p.quiet_from || "22:00", to = p.quiet_to || "08:00";
  const where = NOTIFY.native
    ? "macOS shows them; the Dock icon counts what needs a look, and the menu bar icon can switch them off."
    : "In this browser tab they show inside the page. The desktop app sends them to macOS.";
  el.innerHTML =
    settingsRow({ id: "notify-on", label: "Send notifications",
      help: `Holdings that need a look (your limits, plan targets and review levels) and the weekly recap. Each item once; a dismissed one only if it gets a full step worse. Price alerts stay in the rail. ${where}`,
      control: `<label class="settings-check"><input type="checkbox" data-notify-pref="notify_on"${on ? " checked" : ""} aria-label="Send notifications"></label>` }) +
    settingsRow({ id: "notify-quiet", label: "Quiet hours",
      help: "Nothing is sent in these hours. What came up waits and arrives as one summary when they end, if you haven't read it already.",
      control: `<span class="att-rule"><input type="time" class="notify-time" data-notify-time="quiet_from" value="${escapeHtml(from)}" aria-label="Quiet from"${qon && on ? "" : " disabled"}>
        <span class="att-unit">to</span><input type="time" class="notify-time" data-notify-time="quiet_to" value="${escapeHtml(to)}" aria-label="Quiet until"${qon && on ? "" : " disabled"}>
        <label class="settings-check"><input type="checkbox" data-notify-pref="quiet_on"${qon ? " checked" : ""}${on ? "" : " disabled"} aria-label="Quiet hours on"></label></span>` }) +
    settingsRow({ id: "notify-test", label: "Try it",
      help: "Send a test notification, or check your holdings now (a background refresh of the shares you hold).",
      control: `<span class="att-rule"><button type="button" data-notify-test>Send a test</button><button type="button" data-notify-check${on ? "" : " disabled"}>Check now</button></span>` }) +
    `<div class="settings-row-help" id="notify-msg" role="status"></div>`;
  const msg = (t) => { const m = el.querySelector("#notify-msg"); if (m) m.textContent = t; };
  const save = async (change) => {
    try {
      const r = await fetch("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      if (!r.ok) throw new Error();
      renderSettingsNotifications(el);
    } catch (e) { msg("Couldn't save that. Try again in a moment."); }
  };
  el.querySelectorAll("[data-notify-pref]").forEach(i => i.addEventListener("change", () => save({ [i.dataset.notifyPref]: i.checked })));
  el.querySelectorAll("[data-notify-time]").forEach(i => i.addEventListener("change", () => { if (/^\d\d:\d\d$/.test(i.value)) save({ [i.dataset.notifyTime]: i.value }); }));
  el.querySelector("[data-notify-test]").addEventListener("click", async () => {
    try {
      await fetch("/api/notifications/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      msg(NOTIFY.native ? "Sent. If nothing showed, allow Convexity in System Settings → Notifications, and check Focus." : "Sent.");
      notifyPoll();
    } catch (e) { msg("Couldn't send it."); }
  });
  el.querySelector("[data-notify-check]").addEventListener("click", async () => {
    try {
      const r = await fetch("/api/notifications/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const d = await r.json();
      msg(d.outcome === "created" ? "Checking your holdings in the background. Anything new arrives in a minute or so."
        : d.outcome === "off" ? "Notifications are off." : "A refresh is running. Try again when it finishes.");
    } catch (e) { msg("Couldn't start a check."); }
  });
  highlightSettingsMatches(el);
}

/* Settings → Automatic updates: the two rules of auto_refresh.py, in words. */
async function renderSettingsUpdates(el) {
  let a = null;
  try { a = (await (await fetch("/api/notifications")).json()).auto; } catch (e) { /* no status */ }
  const on = a?.on !== false, r = a?.running;
  const daily = !a ? "" : !on ? "Off" : r ? `Updating now, ${r.done} of ${r.total} done`
    : a.over ? (a.left ? "Partly done today" : `Done ${stampLabel(a.finished)}`)
    : a.left ? "Trying the rest again later" : "Waiting until you're away";
  const prices = !a ? "" : !on ? "Off" : a.prices_at ? `Last ${stampLabel(a.prices_at)}` : "None since opening";
  const state = (t) => `<span class="settings-row-help">${escapeHtml(t)}</span>`;
  el.innerHTML =
    settingsRow({ id: "auto-on", label: "Update automatically",
      help: "Off means data changes only when you open a portfolio or press Refresh.",
      control: `<label class="settings-check"><input type="checkbox" data-auto-on${on ? " checked" : ""} aria-label="Update automatically"></label>` }) +
    settingsRow({ id: "auto-daily", label: "Everything, once a day",
      help: "From 6:00, the first time you leave Convexity alone for 5 minutes: company data, analysts, news and prices, for My Investments and every portfolio. Left open overnight, it is ready in the morning. If your Mac was asleep, it runs later that day.",
      control: state(daily) }) +
    settingsRow({ id: "auto-prices", label: "Prices, while markets are open",
      help: "Every 30 minutes while a market you follow is open, and once more after it closes for the final prices. Nothing while they are all closed.",
      control: state(prices) }) +
    `<div class="settings-row-help" id="auto-msg" role="status"></div>`;
  el.querySelector("[data-auto-on]").addEventListener("change", async (e) => {
    try {
      const res = await fetch("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ auto_refresh: e.target.checked }) });
      if (!res.ok) throw new Error();
      renderSettingsUpdates(el);
    } catch (err) { el.querySelector("#auto-msg").textContent = "Couldn't save that. Try again in a moment."; }
  });
  highlightSettingsMatches(el);
}

/* Settings → Price distribution: the options' side of the stock window's σ/μ
 * (options_density.py). Its mean and κ live in Settings → Model price. */
async function renderSettingsDistribution(el) {
  let p = {};
  try { p = await (await fetch("/api/prefs")).json(); } catch (e) { /* the defaults */ }
  const measure = p.dist_measure || "P";
  el.innerHTML =
    settingsRow({ id: "dist-measure", label: "Measure",
      help: "Real-world: the options' curve tilted to the model price, with σ scaled by κ (default). Risk-neutral: the options' own curve, mean = forward. It includes the risk premium, so it is what the options price, not a forecast.",
      control: `<span class="settings-seg" role="radiogroup" aria-label="Measure">${[["P", "Real-world"], ["Q", "Risk-neutral"]].map(([v, l]) =>
        `<button type="button" class="settings-seg-opt${measure === v ? " active" : ""}" role="radio" aria-checked="${measure === v}" data-dist-choice="dist_measure" data-v="${v}">${l}</button>`).join("")}</span>` }) +
    `<div class="settings-row-help" id="dist-msg" role="status"></div>`;
  wireModelPrefs(el, "#dist-msg", () => renderSettingsDistribution(el));
  highlightSettingsMatches(el);
}

/* Saves one model or distribution setting, then drops every cached curve and
 * model price priced on the old one (the server keys them on the settings),
 * so the window and the grid re-price. */
function wireModelPrefs(el, msgSel, rerender) {
  const msg = (t) => { const m = el.querySelector(msgSel); if (m) m.textContent = t; };
  const save = async (change) => {
    try {
      const r = await fetch("/api/prefs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      if (!r.ok) throw new Error();
      APP_PREFS = await r.json();
      DETAIL.fc = {}; DETAIL.fcPending = {}; DETAIL.fcSim = null; DETAIL.fcAnimKey = null;
      if (DETAIL.data) { DETAIL.seq++; ensureDensity(); renderChart(); }   // seq: drop curves priced on the old settings
      requestModelPrices(true);
      if (rerender) await rerender();   // a fresh pane, then its message
      msg("Saved. The window, the grid and the export use it now.");
    } catch (e) { msg("Couldn't save that. Try again in a moment."); }
  };
  el.querySelectorAll("[data-dist-num]").forEach(i => i.addEventListener("change", () => {
    const v = +i.value, k = i.dataset.distNum;
    if (i.value === "" || !isFinite(v) || v < +i.min || v > +i.max) { msg(`Enter a value from ${i.min} to ${i.max}.`); return; }
    save({ [k]: k === "dist_erp" ? v / 100 : v });
  }));
  el.querySelectorAll("[data-dist-choice]").forEach(b => b.addEventListener("click", () => {
    if (b.classList.contains("active")) return;
    b.parentNode.querySelectorAll("[data-dist-choice]").forEach(o => {
      o.classList.toggle("active", o === b); o.setAttribute("aria-checked", String(o === b));
    });
    const v = b.dataset.v;
    save({ [b.dataset.distChoice]: v === "null" ? null : /^\d+(\.\d+)?$/.test(v) ? +v : v });
  }));
  return save;
}

/* Settings → Model price (capm.py, 1.29): the formula and why, this asset's
 * numbers when opened from a stock window, and the model's parameters. */
async function renderSettingsModel(el) {
  let p = {}, hist = null;
  const [rp, rh] = await Promise.allSettled([fetch("/api/prefs"), fetch("/api/erp-history")]);
  try { p = await rp.value.json(); } catch (e) { /* the defaults */ }
  try { if (rh.value.ok) hist = await rh.value.json(); } catch (e) { /* no table: Assumed only */ }
  const erp = p.dist_erp ?? 0.05, ks = p.dist_kappa_stock ?? 0.92, ki = p.dist_kappa_index ?? 0.80;
  const erpMode = p.model_erp_mode === "historical" && hist ? "historical" : "assumed";
  const years = p.model_beta_years ?? 3, shrink = p.model_beta_shrink ?? 0.9, zc = p.model_z_cap ?? 3;
  const icSet = p.model_ic != null;
  const tx = (src, alt) => window.katex ? katex.renderToString(src, { throwOnError: false, strict: false, displayMode: false }) : alt;
  const num = (key, v, step, min, max, unit, label) => `<span class="att-rule"><input type="number" data-dist-num="${key}" value="${v}"
      step="${step}" min="${min}" max="${max}" aria-label="${label}">${unit ? `<span class="att-unit">${unit}</span>` : ""}</span>`;
  const seg = (key, opts, cur, label) => `<span class="settings-seg" role="radiogroup" aria-label="${label}">${opts.map(([v, l]) =>
    `<button type="button" class="settings-seg-opt${String(cur) === String(v) ? " active" : ""}" role="radio" aria-checked="${String(cur) === String(v)}" data-dist-choice="${key}" data-v="${v}">${l}</button>`).join("")}</span>`;
  // This asset: the open window's model block, when there is one.
  const d = DETAIL.data && DETAIL.fc && (DETAIL.fc[DETAIL.fcH] || DETAIL.fc[365] || DETAIL.fc[91]);
  const m = d && d.ok ? d.model : null;
  const pp = (v, k = 2) => `${(v * 100).toFixed(k)}%`;
  const asset = m ? (() => {
    const bm = m.beta_meta || {}, ccy = DETAIL.data.currency;
    return settingsRow({ id: "model-asset", label: `This asset · ${escapeHtml(d.symbol)}`,
      help: `<div class="model-asset">
        <div>${tx(String.raw`\mu = ${pp(m.rf)} + ${m.beta.toFixed(2)} \times ${pp(m.erp)} ${m.alpha >= 0 ? "+" : "-"} ${pp(Math.abs(m.alpha))} = ${pp(m.mu)}`.replace(/%/g, "\\%"), `μ = ${pp(m.mu)}`)}</div>
        <div><span>Model price · 12M</span><b>${fmtMoney(d.s0 * Math.exp(m.mu), ccy)}</b></div>
        <div><span>Beta</span><b>${m.beta.toFixed(2)}</b> <small>${bm.method === "prior" ? "prior" : `vs ${escapeHtml(bm.proxy_name || "")}, raw ${(+bm.raw).toFixed(2)}, ${bm.n_days} days`}</small></div>
      </div>
      <div class="settings-row-help">r<sub>f</sub> ${escapeHtml(m.rf_source)}. ERP ${pp(m.erp, 1)}: ${escapeHtml(erpSourceTxt(m))}. α ${m.alpha_meta?.reason === "no_targets" ? "is 0: no analyst targets" : `= IC ${(+m.alpha_meta.ic).toFixed(3)} × 0.42 × z ${(+m.alpha_meta.z).toFixed(2)} (upside ${pp(m.alpha_meta.upside, 1)} vs a usual ${pp(m.alpha_meta.ref_upside, 1)})`}.</div>` });
  })() : "";
  const theory = `<div class="settings-row model-theory" data-item="model-theory"><div class="settings-row-main">
    <div class="settings-row-label">How it is built</div>
    <div class="model-formula">${tx(String.raw`\mu = r_{f,\text{local}} + \beta\cdot\text{ERP} + \alpha`, "μ = r_f + β·ERP + α")}<span></span>${tx(String.raw`P_T = S_0\,e^{\mu T}`, "P_T = S_0 e^{μT}")}</div>
    <div class="settings-row-help">r<sub>f</sub> is the short rate in the currency of the company’s primary line (APC.DE: the US bill), the asset’s own for a fund; β is measured against its home market (a secondary listing: the company’s home line; a fund: the index it tracks); α is the analysts’ small relative tilt, 0 without targets. μ off in a stock window is pure CAPM (α = 0). The options shape the distribution only: their curve, widened by κ, is tilted once so its mean is P<sub>T</sub>.</div>
    <details class="model-why" open><summary>Why the home index, three years of daily returns and a 0.9 shrink</summary><ul>
      <li>A backtest of 164 names (US, Europe, UK, Japan and 25 European banks), one forecast a year from 2008 to 2025, scored against the realised beta over the next 3 and 12 months: the mean squared error falls <b>51% at 12M and 57% at 3M</b> against Yahoo’s 5-year monthly beta vs the S&amp;P 500.</li>
      <li>The home index explains far more of a stock than the S&amp;P 500: European banks R² .52 vs .29; Japan’s daily beta vs the S&amp;P reads 0.25 against 1.02 vs TOPIX, since Tokyo closes before New York opens.</li>
      <li>Welch’s slope-winsorised, age-weighted beta (BSWA): ${tx(String.raw`r_i \in [-2\,r_m,\ 4\,r_m]`, "r_i clipped to [−2r_m, 4r_m]")}, weights ${tx(String.raw`e^{-2\,\text{age}/252}`, "e^(−2·age/252)")} (a half-life of about 87 trading days), a weighted OLS slope; ${tx(String.raw`\beta = 1 + w(\hat\beta - 1)`, "β = 1 + w(β̂ − 1)")} with w = 0.9, optimal within 0.001 in every group (Blume’s 0.67 is 7% worse here). Under a year of history: a 1-year OLS; under 151 days: β = 1, “prior”.</li>
      <li>A fund is measured against the market it holds, not its listing’s: the best fit (weekly R²) of its home index, the S&amp;P 500, STOXX Europe 600, MSCI ACWI and Emerging Markets. An S&amp;P 500 tracker on London read 0.47 against the FTSE and 0.99 against the S&amp;P. A fund no index explains (gold, bonds: R² under 0.3) stays on its home market with plain OLS, since BSWA’s band pulls a weakly correlated asset toward 1 (gold 0.74, OLS 0.28). Weekly returns, for an index that closes hours from the listing, carry one week’s lag for a fund (Dimson); a stock’s weekly beta is plain and shrunk harder (0.6 × w), which scored better out of sample.</li>
      <li>A stock that often closes unchanged (thin trading, or a coarse tick) reads too low a daily beta, so w falls with its share of zero-return days, to 0 at 25%. A 2026 check of 172 names in 30 markets, one forecast a quarter 2018–2025: daily BSWA won or tied in every group, against weekly, monthly and β = 1.</li>
      <li>Levi &amp; Welch (2017), <i>Best practice for cost-of-capital estimates</i>; Hollstein &amp; Prokopczuk (2016), <i>Estimating beta</i>; Welch (2022), <i>Simply better market betas</i>.</li>
    </ul></details>
    <details class="model-why"><summary>Why analysts get only a small α</summary><ul>
      <li>A target is not a return forecast: point in time, the upside of a target ranked the next 12 months with an IC of about 0.01–0.03, and the average upside (~11% a year) runs above what is realised.</li>
      <li>So only relative optimism counts, by Grinold’s rule: ${tx(String.raw`\alpha = \text{IC} \times 0.42 \times z`, "α = IC × 0.42 × z")}, z the name’s upside against the usual, capped at ±${zc}: at most about ±${(0.02 * 0.42 * zc * 100).toFixed(1)}% a year at the 0.02 prior.</li>
      <li>The IC is the 0.02 prior until the app’s own dated record (<a href="#" data-goto-track>Track record → Analyst targets</a>) shows t ≥ 2 over 52 weeks; then it is that measured IC.</li>
    </ul></details>
    <details class="model-why"><summary>What κ does</summary><ul>
      <li>Options price more movement than usually happens (the variance risk premium), so the real-world width is κ × the implied one: 0.92 for stocks, 0.80 for indices and ETFs, placeholders until the app has its own snapshots to estimate them.</li>
    </ul></details>
    <details class="model-why"><summary>What it does not claim</summary><ul>
      <li>No out-of-sample edge: CAPM sets a consistent centre for every asset, and the backtest chose the beta that best predicts the next beta, not returns.</li>
      <li>μ is a total return; the model price does not take out dividends. FX pairs and crypto get a CAPM μ too, which is a convention, not a view.</li>
    </ul></details>
  </div></div>`;
  // The equity premium: one assumed number (the default) or each market's
  // own history (capm.erp_for). The table and the evidence are the shipped
  // data/erp_history.json, so what is shown is what the model reads.
  const ev = hist?.evidence, pc = (v) => `${(v * 100).toFixed(1)}%`;
  const histTable = !hist ? "" : `<table class="model-erp-table"><thead><tr><th>Market</th><th>ERP</th><th>Geometric</th><th>± 1 s.e.</th><th>Years</th></tr></thead><tbody>${
    Object.entries(hist.markets).concat([["16 developed markets (pooled)", hist.pools.world], ["13 European markets (pooled)", hist.pools.europe]])
      .map(([k, r]) => `<tr><td>${escapeHtml(k)}</td><td>${pc(r.erp)}</td><td>${pc(r.geometric)}</td><td>${pc(r.se)}</td><td>${r.from}–${r.to}</td></tr>`).join("")
  }</tbody></table>`;
  const erpWhy = !ev ? "" : `<details class="model-why"><summary>Why Assumed is the default</summary><ul>
      <li>Out of sample (1950–2020, 16 markets), each market’s own history forecast its next 10 years <b>${Math.round(ev["10y"].mse_vs_assumed.local * 100)}% worse</b> than a flat 5% (mean squared error) and its next 20 years ${Math.round(ev["20y"].mse_vs_assumed.local * 100)}% worse; markets with a high past premium went on to a lower one (rank correlation ${ev["10y"].rank_corr_local_future.toFixed(2)}).</li>
      <li>The differences between markets are noise: a test that all 16 share one premium cannot reject it (Cochran’s Q ${ev.homogeneity.cochran_q} on ${ev.homogeneity.df} df, p = ${ev.homogeneity.p.toFixed(2)}). Even 120–150 years leave a standard error of 1.2–2.4 points per market.</li>
      <li>A pooled world history ties with 5% (${Math.round(ev["10y"].mse_vs_assumed.world * 100)}% at 10 years, not significant). The 5% also sits on Dimson, Marsh &amp; Staunton’s forward-looking 4½–5% (arithmetic) for the world, and on the consensus of finance professors (Welch 2008, Fernandez’s surveys: 5–6%).</li>
      <li>ERP here is the arithmetic premium the model price needs, ${tx(String.raw`\ln \mathbb{E}\!\left[\tfrac{1+R_{eq}}{1+R_{bill}}\right]`, "ln E[(1+R_eq)/(1+R_bill)]")}: the price S₀·e<sup>μT</sup> is a mean. Tables that quote the geometric premium read about 1.5 points lower.</li>
      <li>Source: ${escapeHtml(hist.citation)} Licence: ${escapeHtml(hist.license)}. Survivors only: markets that closed (Russia 1917, China 1949) are not in it, so history reads high.</li>
    </ul></details>`;
  el.innerHTML = asset + theory +
    settingsRow({ id: "model-erp", label: "Equity premium",
      help: erpMode === "historical"
        ? "Historical: each market’s own long-run premium over bills, 1870–2020."
        : `Assumed: one premium for every market. Default 5%.`,
      control: `<span class="att-rule">${hist ? seg("model_erp_mode", [["assumed", "Assumed"], ["historical", "Historical"]], erpMode, "Equity premium source") : ""}${
        erpMode === "assumed" ? num("dist_erp", +(erp * 100).toFixed(2), 0.5, 0, 15, "%", "Equity premium, percent") : ""}</span>` }) +
    (hist ? `<div class="settings-row model-theory" data-item="model-erp-detail"><div class="settings-row-main"><div class="settings-row-help">${erpMode === "historical"
      ? "Each asset gets the premium of the market its beta is measured against. A market without a long record of its own (Hong Kong, Canada, Korea…) takes the 16-market pool; STOXX Europe 600 the European one." + histTable
      : "Historical uses each market’s own long-run premium instead (the table is shown when it is on)."}${erpWhy}</div></div></div>` : "") +
    settingsRow({ id: "model-window", label: "Beta window",
      help: "Years of daily returns. 3Y was best in the backtest.",
      control: seg("model_beta_years", [[1, "1Y"], [2, "2Y"], [3, "3Y"]], years, "Beta window") }) +
    settingsRow({ id: "model-shrink", label: "Beta shrink weight",
      help: "β = 1 + w(β̂ − 1). 1 keeps the estimate, 0 sets every beta to 1. Default 0.9.",
      control: num("model_beta_shrink", shrink, 0.05, 0, 1, "", "Beta shrink weight") }) +
    settingsRow({ id: "model-ic", label: "Analyst IC",
      help: "Auto: the app's own measured IC once Track record shows t ≥ 2 over 52 weeks, else the 0.02 prior. Set: your own, 0 to 0.1 (0 turns α off everywhere).",
      control: `<span class="att-rule">${seg("model_ic", [["null", "Auto"], [icSet ? p.model_ic : 0.02, "Set"]], icSet ? p.model_ic : "null", "Analyst IC")}${icSet ? num("model_ic", p.model_ic, 0.005, 0, 0.1, "", "Analyst IC") : ""}</span>` }) +
    settingsRow({ id: "model-zcap", label: "z cap",
      help: "The largest relative optimism counted, in standard deviations. Default 3.",
      control: num("model_z_cap", zc, 0.5, 0.5, 5, "", "z cap") }) +
    settingsRow({ id: "model-kappa", label: "Volatility ratio κ",
      help: "Real-world σ = κ × implied σ, for the window's curve. Moved here from Price distribution.",
      control: `<span class="att-rule"><span class="att-unit">Stocks</span>${num("dist_kappa_stock", ks, 0.01, 0.5, 1.2, "", "κ for stocks")}
        <span class="att-unit">Indices and ETFs</span>${num("dist_kappa_index", ki, 0.01, 0.5, 1.2, "", "κ for indices")}</span>` }) +
    `<div class="settings-row-help" id="model-msg" role="status"></div>`;
  wireModelPrefs(el, "#model-msg", () => renderSettingsModel(el));
  el.querySelector("[data-goto-track]")?.addEventListener("click", (e) => {
    e.preventDefault(); closeSettings(); openTargetsTrackRecord();
  });
  highlightSettingsMatches(el);
}

function renderSettingsAbout(el) {
  // APP_VERSION stays null until /api/health resolves, so guard it.
  const v = (APP_VERSION && APP_VERSION.version)
    ? `${APP_VERSION.version}${APP_VERSION.date ? ` (${fmtDateDMY(APP_VERSION.date)})` : ""}`
    : "—";
  const kv = (k, val) => `<div class="settings-kv-k">${k}</div><div class="settings-kv-v">${val}</div>`;
  el.innerHTML =
    settingsRow({
      id: "version",
      label: "Convexity",
      help: `<div class="settings-kv">
          ${kv("Version", escapeHtml(v))}
          ${kv("Server", "127.0.0.1 — local only, no accounts, no telemetry")}
        </div>`,
    }) +
    settingsRow({
      id: "data",
      label: "Where your data lives",
      help: `<div class="settings-kv">
          ${kv("Data folder", `<code>${escapeHtml((APP_VERSION && APP_VERSION.dataDir) || "—")}</code>`)}
          ${kv("Portfolios", "<code>state/views.json</code>")}
          ${kv("Watchlists", "<code>state/watchlists.json</code>")}
          ${kv("Optimizer runs", "<code>state/mpt.json</code>")}
          ${kv("News cache", "<code>state/news.json</code>")}
          ${kv("ML model", "<code>models/</code>")}
          ${kv("Reference data", "<code>reference/</code>")}
          ${kv("API keys", "<code>config.json</code>")}
        </div>
        <div class="settings-row-help">One folder per user, outside the app's own
          folder, so updating or reinstalling never touches it. It stays on this
          machine.</div>`,
    }) +
    settingsRow({
      id: "update",
      label: "Updating",
      help: `Re-run the install command (or <code>packaging/update.sh</code> /
        <code>packaging/update.ps1</code> from a checkout): it installs the latest release, rebuilds the launcher and
        fails loudly if a required package did not install. Then quit and relaunch the app.
        In a development checkout: <code>git pull</code> and <code>uv sync</code>.`,
    }) +
    // The user asked for this caveat to live here, not on the chart itself.
    settingsRow({
      id: "chart-bars",
      label: "How the portfolio chart's bars are built",
      help: `A portfolio has no traded high, low or volume of its own, so the
        HLC area, candles and volume on the portfolio chart are approximations
        from the holdings. Each day, every holding's open, high and low are
        taken as a ratio of its own close (in its own currency) and weighted by
        what each holding is worth at that day's close in the rebalanced
        portfolio. The resulting high is an upper bound and the low a lower
        bound on the basket's true range, since the holdings rarely peak or
        trough at the same moment. Obvious bad prints in the price data
        (a wick more than five times the usual daily range) are capped.
        Volume is the weighted traded value of the holdings in the display
        currency. The close line, every return and every risk statistic use the
        exact closes and are not approximate. Single-stock charts show the real
        bars.`,
    }) +
    settingsRow({
      id: "chart-distribution",
      label: "How σ/μ, the price distribution, is built",
      help: `Option prices give the <em>risk-neutral</em> distribution of a price at
        each expiry ("priced by options"): Convexity fits the listed chain's smile
        (SVI, with Lee's bound on the wings) and reads the curve off it
        (Breeden–Litzenberger), with the rate from the 3-month T-bill. That curve
        carries the market's risk premium, so it is not a forecast. Getting a
        <em>real-world estimate</em> needs an assumption, and every method is one:
        a preference tilt (robust, but leaves the variance premium in), a tilt
        fitted to data (used here), or Ross recovery (rejected in the literature,
        not used). Convexity tilts the options' curve as little as possible
        (minimum entropy) so its mean is the market's (CAPM: rate + β × equity
        premium) or the analysts' targets, and its volatility is κ × implied.
        The paths to the expiry are bridges to that curve with jumps on earnings
        dates, so the touch chances are a model's. Every number is a chance,
        not a prediction; chains too thin to trust are not drawn. Non-US listings
        use the company's US line at today's price ratio, without FX risk.`,
    });
  highlightSettingsMatches(el);
}

/* Settings → Guide: the feature and column guide (index.html #guide-tpl), one
   search item per card, so a search for "RS Rank" lands on its card. */
function guideItems() {
  const tpl = document.getElementById("guide-tpl");
  return [...(tpl ? tpl.content.querySelectorAll(".info-card") : [])].map((c, i) => ({
    id: `guide-${i}`,
    label: c.querySelector(".info-card-name")?.textContent || "",
    keywords: [c.textContent.replace(/\$\$[^$]*\$\$/g, " ")],
  }));
}

function renderSettingsGuide(el) {
  const wrap = document.createElement("div");
  wrap.className = "settings-guide";
  wrap.append(document.getElementById("guide-tpl").content.cloneNode(true));
  wrap.querySelectorAll(".info-card").forEach((c, i) => { c.dataset.item = `guide-${i}`; });
  wrap.querySelectorAll("[data-your-book]").forEach(s => { s.textContent = yourBook(); });
  el.replaceChildren(wrap);
  if (window.renderMathInElement) {
    renderMathInElement(wrap, { delimiters: [{ left: "$$", right: "$$", display: true }], throwOnError: false });
  }
  highlightSettingsMatches(el);
}

/* Tint the rows a live search query matched, so jumping to a section from a
   search result lands the eye on the right row (scrolled to, in the long Guide). */
function highlightSettingsMatches(el) {
  const hit = settingsFilter(SETTINGS.query).find(h => h.section.id === SETTINGS.section);
  if (!hit || !hit.matchedItemIds.length) return;
  for (const id of hit.matchedItemIds) {
    const row = el.querySelector(`[data-item="${id}"]`);
    if (row) row.classList.add("hit");
  }
  el.querySelector(".hit")?.scrollIntoView({ block: "nearest" });
}

function startLogPolling() {
  stopLogPolling();
  pollLogs();
  SETTINGS.timer = setInterval(pollLogs, 1500);
}

function stopLogPolling() {
  if (SETTINGS.timer) { clearInterval(SETTINGS.timer); SETTINGS.timer = null; }
}

function pollLogs() {
  fetch(`/api/logs?since=${SETTINGS.lastSeq}`).then(r => r.json()).then(d => {
    if (!d || !Array.isArray(d.lines)) return;
    if (d.dropped && SETTINGS.lines.length) {
      SETTINGS.lines.push({ _drop: true });
    }
    for (const ln of d.lines) SETTINGS.lines.push(ln);
    // Client-side cap mirrors the server ring so a long session can't grow
    // the DOM without bound.
    if (SETTINGS.lines.length > 4000) SETTINGS.lines = SETTINGS.lines.slice(-4000);
    SETTINGS.lastSeq = d.last_seq != null ? d.last_seq : SETTINGS.lastSeq;
    if (d.lines.length || d.dropped) renderLogLines();
  }).catch(() => {});
}

function renderLogLines() {
  const body = $("#log-body");
  if (!body) return;
  const rows = SETTINGS.lines
    .filter(l => l._drop || SETTINGS.showHttp || !l.http)
    .map(l => {
      if (l._drop) return '<div class="log-drop">… older lines dropped (buffer full)</div>';
      const t = new Date(l.ts * 1000);
      const stamp = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}:${String(t.getSeconds()).padStart(2, "0")}`;
      const cls = l.stream === "stderr" ? "err" : (l.http ? "http" : "");
      return `<div class="log-line ${cls}"><span class="log-ts">${stamp}</span>${escapeHtml(l.text)}</div>`;
    });
  body.innerHTML = rows.length ? rows.join("")
    : '<div class="log-drop">No output yet — the console fills as the backend works.</div>';
  if (SETTINGS.autoscroll) body.scrollTop = body.scrollHeight;
}

function setupSettings() {
  const btn = $("#settings-btn");
  if (btn) btn.onclick = openSettings;
  const close = $("#settings-close");
  if (close) close.onclick = closeSettings;
  const bg = $("#settings-bg");
  if (bg) bg.addEventListener("click", (e) => { if (e.target === bg) closeSettings(); });

  // Delegated: the nav list is rebuilt on every keystroke, so per-node handlers
  // bound once at boot would be attached to detached elements after the first
  // search.
  const list = $("#settings-nav-list");
  if (list) list.addEventListener("click", (e) => {
    const item = e.target.closest(".settings-nav-item");
    if (item) selectSettingsSection(item.dataset.section);
  });
  // The sections run down the sidebar (v1.28.6), so Up/Down walk them.
  if (list) list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const items = [...list.querySelectorAll(".settings-nav-item")];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
  });

  const search = $("#settings-search");
  if (search) {
    // Typing re-renders the NAV ONLY. Re-rendering the pane per keystroke would
    // tear down #log-body and restart the log poller ~10x/second.
    search.addEventListener("input", () => {
      SETTINGS.query = search.value;
      renderSettingsNav();
    });
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        // A non-empty query: Escape clears it and stops there. An empty one must
        // BUBBLE to the global handler so Escape still closes the overlay. Never
        // preventDefault it, and never stopPropagation when empty — that one
        // listener closes seven overlays in a single pass.
        if (search.value) {
          search.value = "";
          SETTINGS.query = "";
          renderSettingsNav();
          e.stopPropagation();
        }
        return;
      }
      if (e.key === "ArrowDown" || e.key === "Enter") {
        const first = document.querySelector("#settings-nav-list .settings-nav-item");
        if (first) {
          e.preventDefault();
          first.focus();
          if (e.key === "Enter") first.click();
        }
      }
    });
  }
}
