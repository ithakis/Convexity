"use strict";

/* ===========================================================================
 * Wire up
 * --------------------------------------------------------------------------- */
$("#export").onclick = exportXlsx;
// Action buttons (Refresh, Export) flash accent on click to confirm the
// underlying process fired. Restart the keyframe on rapid re-clicks via a
// forced reflow. Separate listeners so they never touch the action handlers.
function flashBtn(el) {
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}
for (const id of ["refresh", "export"]) {
  const btn = $("#" + id);
  if (!btn) continue;
  // One persistent cleanup listener per button: a rapid re-click cancels the
  // running animation (animationcancel — animationend never fires), so a
  // per-click {once} listener would be orphaned and pile up. Filter on the
  // animation name because animationend bubbles up from child animations.
  btn.addEventListener("animationend", (e) => {
    if (e.animationName === "topbar-btn-flash") btn.classList.remove("flash");
  });
  btn.addEventListener("click", () => {
    // Refresh refuses to run on an empty portfolio — don't flash
    // "process fired" for a rejected click. A long-press "all portfolios"
    // refresh doesn't need a loaded tab, so it's exempt.
    if (id === "refresh" && !DATA.length && !ENTRIES) return;
    flashBtn(btn);
  });
}
/* ---------------------------------------------------------------------------
 * Company search (#co-search; search.py behind POST /api/search).
 * The server picks the search type and returns {query, chips, results,
 * warnings, notes, fields}. CO.query is kept verbatim: a chip edit changes it
 * and posts it back as {query}, which the server validates and runs without
 * the LLM. Add saves the picked tickers into the portfolio like any other
 * edit (commitEntries); their rows load with the next Refresh.
 * ------------------------------------------------------------------------- */
const CO = {query: null, chips: [], fields: {}, results: [], total: 0,
            picked: new Map(), choice: {}, editing: null};

const coPost = (body) => fetch("/api/search", {
  method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
});

/* Three ways to an answer. Typing shows matching names from this computer
   (coType). Enter runs the plain search (coSearch), or the AI agent when the
   server says the text needs it (coAsk): the button turns purple first. */
async function coSearch(body) {
  const seq = coBegin();
  const go = $("#co-go");
  go.disabled = true; go.textContent = "Searching…";
  try {
    const r = await coPost({...body, figures: false});
    const d = await r.json();
    if (CO.seq !== seq) return;
    if (!r.ok) throw new Error(d.error || ("HTTP " + r.status));
    coShow(d);
  } catch (e) {
    if (CO.seq === seq) toast("Search failed: " + e.message);
  } finally {
    if (CO.seq === seq) { go.disabled = false; coMode(""); }
  }
}

// Clear, or a newer search, drops whatever is still on its way.
function coBegin() {
  clearTimeout(CO.typing); clearInterval(CO.clock);
  CO.abort?.abort(); CO.abort = null;
  $("#co-run").hidden = true;
  $("#co-go").disabled = false;
  return CO.seq = (CO.seq || 0) + 1;
}

function coMode(mode) {
  $("#co-go").classList.toggle("ask", mode === "ask");
  $("#co-go").textContent = mode === "ask" ? "Ask AI" : "Search";
}

function coShow(d, steps = []) {
  CO.picked.clear();
  Object.assign(CO, {query: d.query, chips: d.chips, fields: d.fields || {}, results: d.results,
                     total: d.total, choice: {}, editing: null, last: d, steps});
  // A pasted list is a decision already made: every new company starts
  // picked, except a guess (the closest name to a part, not a sure match).
  if (d.query.kind === "list") {
    const held = coHeld();
    d.results.forEach((c, i) => { if (!held.has(c.ticker) && c.match !== "guess") coPick(i, c.ticker, c.name); });
  }
  $("#co-how").open = false;
  coRender();
  // While the user types, only a pause asks Yahoo.
  CO.typing = setTimeout(coFill, d.mode ? 350 : 0, CO.seq);
}

/* The names are shown at once; Yahoo's figures follow. */
async function coFill(seq) {
  const miss = CO.results.filter(c => !("perf_52w" in c.values));
  if (!miss.length) return;
  let values = {};
  try {
    const r = await coPost({query: CO.query, fill: miss.map(c => c.ticker)});
    if (r.ok) values = (await r.json()).values;
  } catch { /* the cards then show dashes */ }
  if (CO.seq !== seq) return;
  for (const c of miss) c.values = {perf_52w: null, ...c.values, ...values[c.ticker]};
  coRender();
}

async function coType() {
  const text = $("#co-q").value.trim(), seq = coBegin();
  if (!text) { coClear(); return; }
  try {
    const r = await coPost({q: text, typing: true});
    const d = await r.json();
    if (CO.seq !== seq || !r.ok) return;
    coMode(d.mode);
    if (!d.results.length) { $("#co-out").hidden = true; return; }
    coShow(d);
  } catch { /* Enter still works, and says what is wrong */ }
}

async function coAsk(text) {
  const seq = coBegin(), id = `${Date.now()}-${seq}`, steps = [];
  const t0 = Date.now(), bar = $("#co-line"), clock = () => { $("#co-time").textContent = `${Math.floor((Date.now() - t0) / 1000)} s`; };
  CO.asking = id; CO.abort = new AbortController();
  coMode("ask");
  $("#co-go").disabled = true;
  $("#co-out").hidden = true; $("#co-run").hidden = false;
  $("#co-step").textContent = "Reading your request";
  $("#co-finish").disabled = false;
  bar.firstElementChild.style.transform = "";
  clock(); CO.clock = setInterval(clock, 500);
  try {
    const r = await fetch("/api/search", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({q: text, ask: true, id}), signal: CO.abort.signal,
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    let out = null;
    await ndjsonRead(r, (m) => {
      if (CO.seq !== seq) return;
      if (m.type === "error") throw new Error(m.error);
      if (m.type === "result") { out = m; return; }
      steps.push(m);
      $("#co-step").textContent = m.text;
      bar.firstElementChild.style.transform = `scaleX(${m.part})`;
      bar.setAttribute("aria-valuenow", Math.round(m.part * 100));
    });
    if (CO.seq !== seq) return;
    if (!out) throw new Error("the connection closed early");
    coShow(out, steps);
  } catch (e) {
    if (CO.seq === seq) toast("Search failed: " + e.message);
  } finally {
    if (CO.seq === seq) { clearInterval(CO.clock); $("#co-run").hidden = true; $("#co-go").disabled = false; }
  }
}

/* Picks are keyed by the result's position in the server's order, so the
   inline cards (0-4) and the full-screen table share one selection. */
function coPick(key, tk, name) {
  CO.picked.set(key, tk);
  ENTRY_NAMES[tk.toUpperCase()] = shortName(name);
}

function coHeld() {
  return new Set(entriesArr(ENTRIES).map(t => t.toUpperCase()).concat(DATA.map(r => r.symbol)));
}

function coFmt(k, v) {
  if (v == null || !isFinite(v)) return "—";
  const unit = (CO.fields[k] || [])[1];
  if (unit === "m") return Math.round(v).toLocaleString("en-US");
  return unit === "%" ? (k === "perf_52w" && v > 0 ? "+" : "") + Number(v).toFixed(1) + "%" : Number(v).toFixed(2);
}
const coCap = (v) => v ? "$" + fmtCompactNum(v) : "—";
const coRet = (v) => `<span class="${v > 0 ? "pos" : v < 0 ? "neg" : ""}">${coFmt("perf_52w", v)}</span>`;
// The criteria and the ranking, beyond the market cap and 1Y every row shows.
const coCrit = (q) => [...new Set(q.filters.map(f => f.field).concat(q.rank ? [q.rank.field] : []))]
  .filter(k => k !== "mcap" && k !== "perf_52w");

function coChipsHtml(editable) {
  return CO.chips.map((c, i) => {
    const fixed = !editable || c.kind === "ignored" || c.kind === "picks";
    return `<button type="button" class="co-chip${c.ai ? " ai" : ""}${c.kind === "ignored" ? " ignored" : ""}` +
      `${editable && CO.editing === i ? " open" : ""}" data-i="${i}"${fixed ? " disabled" : ""}` +
      `${c.title ? ` title="${escapeHtml(c.title)}"` : ""}>${escapeHtml(c.label)}` +
      `${fixed ? "" : '<span class="x" data-x="1" title="Remove">×</span>'}</button>`;
  }).join("");
}

function coRender() {
  const d = CO.last, q = CO.query, asked = q.kind === "agent";
  $("#co-out").hidden = false;
  $("#co-ai").hidden = q.engine !== "ai";
  const kind = {name: "Name", screen: "Screen", theme: "Theme", list: "List", agent: "AI"}[q.kind] || "";
  $("#co-chips").innerHTML = `<button type="button" class="co-clear">Clear</button>` +
    `<span class="co-kind">${kind} ·</span>` +
    (CO.chips.length ? "" : `<span class="co-kind">${q.kind === "list" || asked ? `${CO.total} found` : `closest matches to "${escapeHtml(q.text)}"`}</span>`) +
    coChipsHtml(true);
  $("#co-msg").innerHTML = d.warnings.map(w => `<div class="warn">${escapeHtml(w)}</div>`).join("") +
    d.notes.map(n => `<div class="note">${escapeHtml(n)}</div>`).join("");
  const held = coHeld();
  $("#co-grid").innerHTML = CO.results.map((c, i) => coCard(c, i, held)).join("");
  const more = $("#co-more");
  more.hidden = CO.total <= CO.results.length;
  more.textContent = `Show more (${CO.total})`;
  $("#co-deep").hidden = asked || !(d.ai && ["name", "theme", "screen"].includes(q.kind));
  $("#co-how").hidden = !CO.steps?.length;
  $("#co-log").innerHTML = (CO.steps || []).filter(s => s.part < 1).map(s => `<li><time>${Math.round(s.s)} s</time><span>${escapeHtml(s.text)}</span></li>`).join("");
  coAddLabel($("#co-add"));
  coRenderEdit();
}

function coAddLabel(btn) {
  const k = CO.picked.size;
  btn.disabled = !k;
  btn.textContent = k ? `Add ${k} to ${viewLabel(STATE.activeView || AD_HOC_KEY)}` : "Add";
}

const WAIT = '<span class="wait"></span>';   // a figure still on its way
function coCard(c, i, held) {
  const q = CO.query, tk = CO.choice[i] || c.ticker;
  const filtered = new Set(q.filters.map(f => f.field));
  const rows = [`<div class="co-kv"><span>Mkt cap</span><span>${coCap(c.mcap_usd)}</span></div>`,
                `<div class="co-kv"><span>1Y</span>${"perf_52w" in c.values ? coRet(c.values.perf_52w) : WAIT}</div>`];
  for (const k of coCrit(q)) {
    const v = c.values[k];
    // No .info figure: a criterion the screener already enforced shows a tick.
    const shown = !(k in c.values) && !("perf_52w" in c.values) ? WAIT : v == null && filtered.has(k) ? '<span class="ok">✓</span>' : coFmt(k, v);
    rows.push(`<div class="co-kv"><span>${escapeHtml((CO.fields[k] || [k])[0])}</span><span>${shown}</span></div>`);
  }
  // The listing shown (another one once the user switched), then the others.
  const lines = [{ticker: c.ticker, exchange_name: c.exchange_name}, ...c.alternates];
  const shown = lines.find(a => a.ticker === tk) || lines[0];
  const others = lines.filter(a => a.ticker !== tk);
  const alts = others.length ? `<div class="co-alts"><button type="button" data-alts="${i}" title="The same shares also trade on these exchanges; click one to use it instead">Also listed on ${others.length} ▾</button>` +
    `<ul hidden>${others.map(a => `<li><button type="button" data-alt="${i}" data-tk="${escapeHtml(a.ticker)}">${escapeHtml(a.ticker)}</button><span>${escapeHtml(a.exchange_name || "")}</span></li>`).join("")}</ul></div>` : "";
  const isHeld = held.has(tk), sel = CO.picked.has(i);
  return `<div class="co-card${sel ? " sel" : ""}${isHeld ? " held" : ""}" data-card="${i}" role="button" tabindex="0" aria-pressed="${sel}">
    <div class="co-name" title="${escapeHtml(c.name)}">${escapeHtml(shortName(c.name))}</div>
    <div class="co-tk">${escapeHtml([tk, shown.exchange_name].filter(Boolean).join(" · "))}</div>${rows.join("")}
    ${c.why ? `<div class="co-why">${escapeHtml(c.why)}</div>` : ""}
    ${c.source ? `<div class="co-src">Source: ${escapeHtml(c.source)}</div>` : ""}
    ${c.match === "guess" ? `<div class="co-guess" data-tip="Not a sure match: check it is the company you meant before adding it">Closest match to “${escapeHtml(c.query || "")}”</div>` : ""}
    ${isHeld ? '<div class="co-sub">In this portfolio</div>' : ""}${alts}</div>`;
}

/* "Show more": every result as one sortable table. Rows arrive 25 at a time
   (POST /api/search {query, offset, limit}) as the list scrolls; sorting
   reorders the rows already loaded. */
const FULL = {rows: [], total: 0, loading: false, sort: null, dir: -1, gen: 0};

function coFullCols() {
  const val = (k) => (r) => r.values[k];
  return [["name", "Company", false, (r) => r.name], ["mcap", "Mkt cap", true, (r) => r.mcap_usd],
          ["perf_52w", "1Y", true, val("perf_52w")],
          ...coCrit(CO.query).map(k => [k, (CO.fields[k] || [k])[0], true, val(k)]),
          ...(FULL.rows.some(r => r.why) ? [["why", "Why", false, (r) => r.why]] : [])];
}

function coFullOpen() {
  FULL.gen++;
  Object.assign(FULL, {rows: CO.results.map((c, i) => ({...c, idx: i})), total: CO.total, sort: null, loading: false});
  $("#co-full-ai").hidden = CO.query.engine !== "ai";
  $("#co-full-title").textContent = CO.query.text;
  $("#co-full-chips").innerHTML = coChipsHtml(false);
  showOverlay("#co-full-bg");
  $("#co-full-scroll").scrollTop = 0;
  coFullRender();
  coFullLoad();
}

function closeCoFull() {
  if (hideOverlay("#co-full-bg")) { FULL.gen++; coRender(); }
}

async function coFullLoad() {
  if (FULL.loading || FULL.rows.length >= FULL.total) return;
  FULL.loading = true;
  const gen = FULL.gen;
  $("#co-full-more").textContent = "Loading…";
  try {
    const r = await fetch("/api/search", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({query: CO.query, offset: FULL.rows.length, limit: 25}),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || ("HTTP " + r.status));
    if (gen !== FULL.gen) return;
    for (const c of d.results) FULL.rows.push({...c, idx: FULL.rows.length});
  } catch (e) {
    toast("Could not load more results: " + e.message);
  } finally {
    if (gen === FULL.gen) {
      FULL.loading = false;
      coFullRender();
      const sc = $("#co-full-scroll");  // a short list must keep filling the screen
      if (sc.scrollHeight <= sc.clientHeight + 40) coFullLoad();
    }
  }
}

function coFullRender() {
  const cols = coFullCols(), held = coHeld();
  $("#co-full-count").textContent = `· ${FULL.total} compan${FULL.total === 1 ? "y" : "ies"}`;
  $("#co-full-thead").innerHTML = "<tr><th></th>" + cols.map(([k, label, num]) =>
    `<th class="${num ? "num" : ""}${FULL.sort === k ? " on" : ""}" data-sort="${k}">${escapeHtml(label)}${FULL.sort === k ? (FULL.dir < 0 ? " ▾" : " ▴") : ""}</th>`).join("") + "</tr>";
  let rows = FULL.rows;
  if (FULL.sort) {
    const get = cols.find(c => c[0] === FULL.sort)[3];
    rows = [...rows].sort((a, b) => {
      const x = get(a), y = get(b);
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * FULL.dir;
    });
  }
  $("#co-full-body").innerHTML = rows.map(r => {
    const isHeld = held.has(r.ticker), sel = CO.picked.has(r.idx);
    const cells = cols.map(([k, , num, get]) => {
      if (k === "name") return `<td>${escapeHtml(shortName(r.name))}<span class="co-tk">${escapeHtml(r.ticker)} · ${escapeHtml(r.exchange_name || "")}</span>${isHeld ? ' <span class="co-tk">in portfolio</span>' : ""}</td>`;
      if (k === "mcap") return `<td class="num">${coCap(r.mcap_usd)}</td>`;
      if (k === "perf_52w") return `<td class="num">${coRet(get(r))}</td>`;
      if (k === "why") return `<td class="why">${escapeHtml(r.why || "")}</td>`;
      return `<td class="${num ? "num" : ""}">${coFmt(k, get(r))}</td>`;
    }).join("");
    return `<tr class="${sel ? "sel" : ""}${isHeld ? " held" : ""}" data-idx="${r.idx}"><td><input type="checkbox" aria-label="Pick ${escapeHtml(r.name)}"${sel ? " checked" : ""}${isHeld ? " disabled" : ""}></td>${cells}</tr>`;
  }).join("");
  $("#co-full-more").textContent = FULL.rows.length < FULL.total ? (FULL.loading ? "Loading…" : "Scroll for more") : "";
  coAddLabel($("#co-full-add"));
}

$("#co-full-thead").addEventListener("click", (e) => {
  const th = e.target.closest("[data-sort]");
  if (!th) return;
  const k = th.dataset.sort;
  FULL.dir = FULL.sort === k ? -FULL.dir : (k === "name" || k === "why" ? 1 : -1);
  FULL.sort = k;
  coFullRender();
});
$("#co-full-body").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-idx]");
  if (!tr || tr.classList.contains("held")) return;
  const idx = Number(tr.dataset.idx), r = FULL.rows[idx];
  if (CO.picked.has(idx)) CO.picked.delete(idx); else coPick(idx, r.ticker, r.name);
  coFullRender();
});
$("#co-full-scroll").addEventListener("scroll", (e) => {
  const sc = e.currentTarget;
  if (sc.scrollTop + sc.clientHeight > sc.scrollHeight - 300) coFullLoad();
});
$("#co-full-close").onclick = closeCoFull;
$("#co-full-bg").addEventListener("click", (e) => { if (e.target.id === "co-full-bg") closeCoFull(); });
$("#co-full-add").onclick = async () => { await coAdd(); coFullRender(); };

/* The inline editor under the chips: operator + value for a criterion, the
   metric and direction for the ranking. Apply re-runs the edited query. */
function coRenderEdit() {
  const box = $("#co-edit"), c = CO.chips[CO.editing];
  if (!c || !["filter", "rank"].includes(c.kind)) { box.hidden = true; box.innerHTML = ""; return; }
  const opts = (list, cur) => list.map(([v, l]) => `<option value="${escapeHtml(v)}"${v === cur ? " selected" : ""}>${escapeHtml(l)}</option>`).join("");
  const metrics = Object.entries(CO.fields).map(([k, [label]]) => [k, label]);
  if (c.kind === "filter") {
    const f = CO.query.filters[c.i], unit = (CO.fields[f.field] || [])[1];
    const hint = {"%": "percent", "x": "multiple", "$": "USD"}[unit] || "";
    box.innerHTML = `<select id="co-ef">${opts(metrics, f.field)}</select>
      <select id="co-eo">${opts([["lt", "<"], ["lte", "≤"], ["gt", ">"], ["gte", "≥"]], f.op)}</select>
      <input id="co-ev" type="number" step="any" value="${f.value}"><span class="co-hint">${hint}</span>`;
  } else {
    const r = CO.query.rank;
    box.innerHTML = `Rank by <select id="co-ef">${opts(metrics, r.field)}</select>
      <select id="co-eo">${opts([["desc", "highest first"], ["asc", "lowest first"]], r.dir)}</select>`;
  }
  box.innerHTML += `<span class="spacer"></span><button type="button" class="co-link" data-e="cancel">Cancel</button>
    <button type="button" class="co-add" data-e="apply">Apply</button>`;
  box.hidden = false;
}

function coApplyEdit() {
  const c = CO.chips[CO.editing], q = structuredClone(CO.query);
  if (c.kind === "filter") {
    const v = parseFloat($("#co-ev").value);
    if (!isFinite(v)) { toast("Enter a number."); return; }
    q.filters[c.i] = {field: $("#co-ef").value, op: $("#co-eo").value, value: v};
  } else {
    q.rank = {field: $("#co-ef").value, dir: $("#co-eo").value, by: "rules"};
  }
  coSearch({query: q});
}

function coRemove(c) {
  const q = structuredClone(CO.query);
  if (c.kind === "filter") q.filters.splice(c.i, 1);
  else if (c.kind === "sector") q.sectors = q.sectors.filter(v => v !== c.label);
  else if (c.kind === "industry") q.industries = q.industries.filter(v => v !== c.label);
  else if (c.kind === "regions") q.regions = [];
  else if (c.kind === "exchange") q.exchanges = q.exchanges.filter(v => "Exchange: " + v !== c.label);
  else if (c.kind === "type") q.types = [];
  else if (c.kind === "rank") q.rank = null;
  coSearch({query: q});
}

async function coAdd() {
  const held = coHeld();
  const add = [...new Set(CO.picked.values())].filter(t => !held.has(t));
  CO.picked.clear();
  if (add.length && await commitEntries(entriesArr(ENTRIES).concat(add).join(", ")))
    toast(`Added ${add.join(", ")}. Press Refresh to load ${add.length > 1 ? "them" : "it"}.`);
  coRender();
}

function coClear() {
  coBegin();
  coMode("");
  CO.picked.clear(); CO.editing = null;
  $("#co-grid").innerHTML = "";
  $("#co-out").hidden = true;
  $("#co-ai").hidden = true;
}

// Enter before the typing check came back: ask it now.
async function coEnter(text) {
  const seq = coBegin();
  let mode = "";
  try { mode = (await (await coPost({q: text, typing: true})).json()).mode; } catch { /* coSearch reports it */ }
  if (CO.seq !== seq) return;
  if (mode === "ask") coAsk(text); else coSearch({q: text});
}
$("#co-q").addEventListener("input", () => {
  coBegin();
  CO.typing = setTimeout(coType, 120);
});
$("#co-deep").onclick = () => coAsk($("#co-q").value.trim());
$("#co-finish").onclick = (e) => {
  e.currentTarget.disabled = true;
  $("#co-step").textContent = "Finishing with what it has";
  coPost({finish: CO.asking});
};
$("#co-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("#co-q").value.trim();
  if (text) coEnter(text);
  else coClear();   // an empty box + Enter dismisses the results (the old Close button)
});
// A one-line box turns pasted line breaks into spaces, so a column copied from
// Excel or a statement read as one long name: make them commas (a list).
$("#co-q").addEventListener("paste", (e) => {
  const txt = e.clipboardData?.getData("text/plain") || "";
  if (!/[\r\n\t]/.test(txt.trim())) return;
  e.preventDefault();
  const inp = e.currentTarget;
  const list = txt.split(/[\r\n\t]+/).map(t => t.trim()).filter(Boolean).join(", ");
  inp.setRangeText(list, inp.selectionStart, inp.selectionEnd, "end");
  inp.form.requestSubmit();
});
$("#co-more").onclick = coFullOpen;
$("#co-add").onclick = coAdd;
$("#co-chips").addEventListener("click", (e) => {
  if (e.target.closest(".co-clear")) { coClear(); $("#co-q").value = ""; $("#co-q").focus(); return; }
  const btn = e.target.closest(".co-chip");
  if (!btn || btn.disabled) return;
  const i = Number(btn.dataset.i), c = CO.chips[i];
  if (e.target.closest("[data-x]")) { coRemove(c); return; }
  CO.editing = CO.editing === i ? null : i;
  coRender();
});
$("#co-edit").addEventListener("click", (e) => {
  const act = e.target.closest("[data-e]");
  if (!act) return;
  if (act.dataset.e === "apply") coApplyEdit();
  else { CO.editing = null; coRender(); }
});
$("#co-grid").addEventListener("click", (e) => {
  const alts = e.target.closest("[data-alts]");
  if (alts) { alts.nextElementSibling.hidden = !alts.nextElementSibling.hidden; return; }
  const alt = e.target.closest("[data-alt]");
  const card = e.target.closest("[data-card]");
  if (!card) return;
  const i = Number(card.dataset.card), c = CO.results[i];
  if (alt) {  // another listing of the same company replaces the card's ticker
    CO.choice[i] = alt.dataset.tk;
    if (CO.picked.has(i)) coPick(i, alt.dataset.tk, c.name);
  } else if (!card.classList.contains("held")) {
    if (CO.picked.has(i)) CO.picked.delete(i);
    else coPick(i, CO.choice[i] || c.ticker, c.name);
  }
  coRender();
});
$("#co-grid").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-card]")) { e.preventDefault(); e.target.click(); }
});

$("#edit-btn").onclick = () => {
  // Portfolio toggles: open it, or close it back to the plain table.
  const willOpen = $("#input-panel").classList.contains("hidden");
  showPage(willOpen ? "portfolio" : "table");
  if (willOpen) {
    // If we open the panel without an active view yet, start an ad-hoc tab.
    if (!STATE.activeView) STATE.activeView = AD_HOC_KEY;
    renderTabs(); renderEditorMeta();
    if (DATA.length && (!STATE.analytics || STATE.analytics.error)) requestAnalytics();
  }
};
/* Theme switch: a short click toggles light↔dark (bloomberg counts as
   non-light, so it exits to light); a long-press (≥500ms) reveals the hidden
   Bloomberg terminal theme. Pointer events cover mouse + touch in one path. */
(function setupThemeSwitch() {
  const btn = $("#theme-switch");
  if (!btn) return;
  const LONG_MS = 500;
  let timer = null, longFired = false;
  const startPress = () => {
    longFired = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      longFired = true;
      if (getTheme() !== "bloomberg") { setTheme("bloomberg"); toast("Bloomberg terminal theme"); }
    }, LONG_MS);
  };
  const cancelPress = () => { clearTimeout(timer); timer = null; };
  btn.addEventListener("pointerdown", startPress);
  btn.addEventListener("pointerup", cancelPress);
  btn.addEventListener("pointerleave", cancelPress);
  btn.addEventListener("pointercancel", cancelPress);
  btn.addEventListener("click", (e) => {
    // Swallow the click that terminates a long-press so it doesn't also toggle.
    if (longFired) { longFired = false; e.preventDefault(); e.stopPropagation(); return; }
    setTheme(getTheme() === "light" ? "dark" : "light");
  });
})();
window.addEventListener("scroll", () => {
  $("#topbar").classList.toggle("scrolled", window.scrollY > 4);
});
let _modalResizeT = 0;
window.addEventListener("resize", () => {
  if (STATE.fitColumns) render(); else applyTableZoom();  // Fit off: only whether the table still fits (sticky)
  // The stock chart's SVG stretches with the window but its forecast canvas does not: redraw both.
  // A timer, not rAF: rAF does not run while the window is in the background.
  clearTimeout(_modalResizeT);
  _modalResizeT = setTimeout(() => { if (DETAIL.data && $("#modal-bg").classList.contains("show")) renderChart(); }, 120);
});
