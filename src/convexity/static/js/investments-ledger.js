"use strict";

/* ---------------------------------------------------------------------------
 * The ledger: Activity in the rail, the Add popover, edit in place, undo.
 * Every change POSTs to /api/investments/* with the rev the page last saw and
 * gets the whole new page payload back, so nothing is ever recomputed here.
 * Prices and amounts travel in the major unit (GBP, not pence); the forms
 * show a share's price in its own quote unit, like the holdings table.
 * ------------------------------------------------------------------------ */
const INV_MINOR = { GBp: "GBP", GBX: "GBP", ZAc: "ZAR", ILA: "ILS" };
/* The Add popover leads with the quick-add holding; every other type sits in
   its quiet "Something else" menu (owner's choice, Phase 3: no pill row).
   null marks the divider before the rare ones. */
const INV_FORM_TITLES = { holding: "Add a holding", buy: "Add a purchase", sell: "Add a sale",
  dividend: "Add a dividend", cash: "Add cash in or out", fee: "Add a fee", split: "Add a stock split" };
const INV_TYPE_MENU = [["holding", "A holding you own"], ["buy", "Bought shares"], ["sell", "Sold shares"],
  ["dividend", "Dividend"], ["cash", "Cash in or out"], null, ["fee", "Fee"], ["split", "Stock split"]];
const INV_TYPE_WORDS = { buy: "Buy", sell: "Sell", dividend: "Dividend", deposit: "Deposit",
  withdrawal: "Withdrawal", fee: "Fee", split: "Split" };
/* A local calendar date as YYYY-MM-DD (toISOString would give UTC's day). */
const invIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const invToday = () => invIso(new Date());
/* How many quote units per major unit when the entry is in the share's own currency. */
const invUnit = (qccy, ccy) => INV_MINOR[qccy] && (!ccy || ccy === INV_MINOR[qccy]) ? 100 : 1;
function invNative(v, ccy, signed = true) {
  if (!invOk(v)) return "";
  const s = (signed ? invSign(v) : v < 0 ? "−" : "") + escapeHtml(FX_SYMBOL[ccy] || ccy + " ");
  return s + Math.abs(v).toLocaleString(NUM_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const invQty = (q) => Number(q).toLocaleString(NUM_LOCALE, { maximumFractionDigits: 6 });

function invActivityHtml(b) {
  const undo = b.undo_label, redo = b.redo_label;
  const head = `<div class="inv-act-bar">
      <button type="button" class="inv-icon-btn" data-inv-undo ${undo ? "" : "disabled"} data-tip="${undo ? "Undo: " + escapeHtml(undo) + " (⌘Z)" : "Nothing to undo"}" aria-label="Undo">Undo</button>
      <button type="button" class="inv-icon-btn" data-inv-redo ${redo ? "" : "disabled"} data-tip="${redo ? "Redo: " + escapeHtml(redo) + " (⇧⌘Z)" : "Nothing to redo"}" aria-label="Redo">Redo</button>
      <button type="button" class="inv-add inv-add-go" data-inv-add>+ Add</button>
    </div>`;
  const entries = b.entries || [];
  if (!entries.length) return head + `<div class="inv-calm">No entries yet.</div>`;
  let month = "", html = "";
  for (const e of entries) {
    const m = e.date.slice(0, 7);
    if (m !== month) {
      month = m;
      const [y, mm] = m.split("-").map(Number);
      html += `<div class="inv-act-month">${new Date(y, mm - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</div>`;
    }
    html += INV.editing === e.id && INV.editForm ? `<div class="inv-act-edit">${invFormHtml(INV.editForm)}</div>` : invActRow(e);
  }
  return head + `<div class="inv-act-list">${html}</div>`;
}

function invActRow(e) {
  const d = Number(e.date.slice(8, 10));
  let what = INV_TYPE_WORDS[e.type] || e.type, sub = "";
  if (e.name) what += " " + escapeHtml(e.name);
  if (e.type === "buy" || e.type === "sell") {
    const u = invUnit(e.quote_ccy, e.ccy);
    sub = `${invQty(e.qty)} @ ${u === 100 ? Math.round(e.price * 100).toLocaleString(NUM_LOCALE) + "p" : invNative(e.price, e.ccy, false)}${e.fee ? ` · fee ${invNative(e.fee, e.ccy, false)}` : ""}${e.qty_basis === "current" ? " · as held today" : ""}`;
  } else if (e.type === "dividend" && e.tax) sub = `${invNative(e.amount, e.ccy, false)} less ${invNative(e.tax, e.ccy, false)} tax`;
  else if (e.type === "split") sub = `${invQty(e.ratio)} for 1`;
  if (e.note) sub += (sub ? " · " : "") + escapeHtml(e.note);
  return `<button type="button" class="inv-act-row" data-inv-edit="${escapeHtml(e.id)}" data-tip="Click to edit">
      <span class="inv-act-day">${d}</span>
      <span class="inv-act-what"><span>${what}</span>${sub ? `<span class="inv-act-sub">${sub}</span>` : ""}</span>
      <span class="inv-act-amt">${invNative(e.cash, e.ccy)}</span>
    </button>`;
}

/* One form for adding (in the popover) and editing (in place in Activity). */
function invFormFromEntry(e) {
  const t = e.type === "deposit" || e.type === "withdrawal" ? "cash" : e.type === "buy" && e.qty_basis === "current" ? "holding" : e.type;
  const u = invUnit(e.quote_ccy, e.ccy);
  return { id: e.id, type: t, dir: e.type === "withdrawal" ? "withdrawal" : "deposit", symbol: e.symbol, name: e.name,
    quote_ccy: e.quote_ccy, ccy: e.ccy, date: e.date, qty: e.qty, price: invOk(e.price) ? +(e.price * u).toFixed(4) : "",
    qty_basis: e.qty_basis, fee: e.fee || "", amount: e.amount ?? "", tax: e.tax || "", ratio: e.ratio ?? "", fx_rate: e.fx_rate || "", note: e.note || "" };
}

/* "1 year ago" for the date chips, as a local ISO date. */
const invYearAgo = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return invIso(d); };

/* The live line under the fields (owner's choice E2, Phase 5): what the entry
 * comes to as it is typed. Prices are typed in the quote unit (pence for LSE);
 * `f.now` is today's close in the major unit. */
function invResultText(form, f) {
  const val = (k) => form?.elements[k]?.value?.trim() ?? String(f[k] ?? "");
  const n = (k) => { const x = Number(val(k).replace(/,/g, "")); return val(k) !== "" && Number.isFinite(x) ? x : null; };
  const u = invUnit(f.quote_ccy, f.ccy), ccy = f.ccy || INV.book?.ccy || "USD";
  const qty = n("qty"), px = n("price") == null ? null : n("price") / u, fee = n("fee") || 0, amt = n("amount");
  const money = (v) => invNative(v, ccy, false);
  if (f.type === "holding" && qty && invOk(f.now)) {
    const value = qty * f.now, line = `${invQty(qty)} × ${invQuotePrice(f.now, f.quote_ccy || ccy)} = <b>${money(value)}</b>`;
    if (px == null) return line;
    const gain = value - qty * px;
    return `${line} · <span class="${gain >= 0 ? "pos" : "neg"}">${invNative(gain, ccy)} since you bought</span>`;
  }
  if ((f.type === "buy" || f.type === "holding") && qty && px != null) return `${f.type === "buy" ? "Costs" : "Cost"} <b>${money(qty * px + fee)}</b>${fee ? " with the fee" : ""}`;
  if (f.type === "sell" && qty && px != null) return `You get <b>${money(qty * px - fee)}</b>${fee ? " after the fee" : ""}`;
  if (f.type === "dividend" && amt) return `<b>${money(amt - (n("tax") || 0))}</b> into your cash`;
  if (f.type === "cash" && amt) return `<b>${money(amt)}</b> ${val("dir") === "withdrawal" ? "out of" : "into"} your cash`;
  if (f.type === "fee" && amt) return `<b>${money(amt)}</b> out of your cash`;
  if (f.type === "split" && n("ratio")) return `Each share becomes <b>${invQty(n("ratio"))}</b>`;
  return f.symbol || !["holding", "buy", "sell", "dividend", "split"].includes(f.type) ? "" : "Pick a company to see what it comes to.";
}

function invFormHtml(f) {
  const v = (k) => escapeHtml(f[k] ?? "");
  const field = (k, label, attrs = "", hint = "") => `<label class="inv-f"><span>${label}</span><input name="${k}" value="${v(k)}" ${attrs}>${hint ? `<em>${escapeHtml(hint)}</em>` : ""}</label>`;
  const num = (k, label, hint) => field(k, label, 'inputmode="decimal" autocomplete="off"', hint);
  // The unit rides in the label, so the two big fields of a row line up.
  const big = (k, label, hint) => `<label class="inv-f inv-f-big"><span>${label}${hint ? ` <em>· ${escapeHtml(hint)}</em>` : ""}</span><input name="${k}" value="${v(k)}" inputmode="decimal" autocomplete="off" placeholder="0"></label>`;
  const unit = f.quote_ccy ? (INV_MINOR[f.quote_ccy] ? "in pence" : f.quote_ccy) : "";
  // The company is a header once chosen (name, ticker, today's price), the
  // search field until then; "Change" goes back to the field.
  const company = f.symbol && !f.coEdit
    ? `<div class="inv-co-head"><span class="inv-co-dot" aria-hidden="true">${escapeHtml((f.name || f.symbol).trim().charAt(0).toUpperCase())}</span>
        <span class="inv-co-id"><b>${escapeHtml(f.name || f.symbol)}</b><span>${escapeHtml([f.symbol, f.exchange].filter(Boolean).join(" · "))}${invOk(f.now) ? ` · ${invQuotePrice(f.now, f.quote_ccy || f.ccy)} now` : ""}</span></span>
        <button type="button" class="inv-link" data-inv-cochange>Change</button></div>`
    : `<label class="inv-f inv-f-co"><span>Company</span><input name="company" value="${escapeHtml(f.coEdit ? "" : f.name ? `${f.name} (${f.symbol})` : f.symbol || "")}" placeholder="Name or ticker, like Apple or AAPL" autocomplete="off" spellcheck="false"><div class="inv-co-list" hidden></div></label>`;
  // Date chips: Today, 1 year ago, or the picker (which is the real field).
  const date = (label, tip = "") => {
    const d = f.date || invToday(), chips = [[invToday(), "Today"], [invYearAgo(), "1 year ago"]];
    const custom = !chips.some(([iso]) => iso === d);
    return `<div class="inv-f"${tip ? ` data-tip="${escapeHtml(tip)}"` : ""}><span>${label}</span><div class="inv-dates">${chips.map(([iso, l]) =>
      `<button type="button" class="inv-chip${iso === d ? " on" : ""}" data-inv-day="${iso}">${l}</button>`).join("")}
      <input class="inv-chip inv-chip-date${custom ? " on" : ""}" name="date" type="date" value="${escapeHtml(d)}" max="${invToday()}" aria-label="${label}: pick a date"></div></div>`;
  };
  const t = f.type;
  let body = "";
  if (t === "holding") body = company + `<div class="inv-f-row">${big("qty", "Shares")}${big("price", "Average price", unit)}</div>`
    + date("Since", "The day your holding counts from: performance measures from here. Today is fine if you don't know.");
  else if (t === "buy" || t === "sell") body = company + `<div class="inv-f-row">${big("qty", "Shares")}${big("price", "Price", [unit, f.priceNote].filter(Boolean).join(" · "))}</div>` + date("Date") + `<div class="inv-f-row inv-f-narrow">${num("fee", "Fee")}</div>`;
  else if (t === "dividend") body = company + `<div class="inv-f-row">${big("amount", "Amount received", f.ccy || "")}</div>` + date("Date");
  else if (t === "cash") body = `<div class="inv-f-row"><label class="inv-f"><span>Money</span><select name="dir"><option value="deposit" ${f.dir !== "withdrawal" ? "selected" : ""}>Put in</option><option value="withdrawal" ${f.dir === "withdrawal" ? "selected" : ""}>Taken out</option></select></label>${big("amount", "Amount", f.ccy || INV.book?.ccy || "USD")}</div>` + date("Date");
  else if (t === "fee") body = `<div class="inv-f-row">${big("amount", "Amount", f.ccy || INV.book?.ccy || "USD")}</div>` + date("Date");
  else if (t === "split") body = company + `<div class="inv-f-row">${big("ratio", "New shares per old", "10 for a 10-for-1")}</div>` + date("Date");
  body += `<div class="inv-result" data-inv-result>${invResultText(null, f)}</div>`;
  const more = [];
  if (t === "dividend") more.push(num("tax", "Tax withheld"));
  if (t !== "split" && t !== "holding") more.push(num("fx_rate", `FX rate`, `${INV.book?.ccy || "USD"} per 1 ${f.ccy || "unit"}, blank = that day's`));
  more.push(field("note", "Note", 'maxlength="200"'));
  // Editing in place keeps its row's type; only a new entry gets the menu.
  const types = f.id ? "" : `<div class="inv-form-head"><span class="inv-form-title">${INV_FORM_TITLES[t]}</span>
    <button type="button" class="inv-type-btn" data-inv-typemenu aria-haspopup="menu" aria-expanded="false">Something else<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div class="inv-type-menu" role="menu" hidden>${INV_TYPE_MENU.filter(x => !x || x[0] !== t).map(x => x
      ? `<button type="button" role="menuitem" data-inv-type="${x[0]}">${x[1]}</button>` : '<hr>').join("")}</div></div>`;
  return `<form class="inv-form" data-inv-form="${escapeHtml(f.id || "")}" novalidate>${types}${body}
    <details class="inv-more"${f.moreOpen ? " open" : ""}><summary>${t === "dividend" ? "Tax, FX rate, note" : t === "holding" || t === "split" ? "Note" : "FX rate, note"}</summary>${more.join("")}</details>
    <div class="inv-form-err" role="alert">${escapeHtml(f.error || "")}</div>
    <div class="inv-form-btns">${f.id ? `<button type="button" class="danger" data-inv-del>Delete</button>` : ""}<span></span><button type="button" data-inv-cancel>Cancel</button><button type="submit" class="primary">${f.id ? "Save" : "Add"}</button></div>
  </form>`;
}

/* The form's fields as an entry for the API, in major units. */
function invEntryFromForm(form, f) {
  const val = (k) => form.elements[k]?.value?.trim() ?? "";
  const n = (k) => val(k) === "" ? null : Number(val(k).replace(/,/g, ""));
  const u = invUnit(f.quote_ccy, f.ccy);
  let type = f.type, basis = null;
  if (type === "holding") { type = "buy"; basis = "current"; }
  if (type === "cash") type = val("dir") === "withdrawal" ? "withdrawal" : "deposit";
  const e = { type, date: val("date"), note: val("note") };
  if (f.type !== "cash" && f.type !== "fee") e.symbol = f.symbol || val("company");
  if (type === "buy" || type === "sell") {
    Object.assign(e, { qty: n("qty"), price: n("price") == null ? null : n("price") / u, fee: n("fee") || 0 });
    e.qty_basis = basis || (f.id ? (f.qty_basis || "trade") : "trade");
  } else if (type === "split") e.ratio = n("ratio");
  else e.amount = n("amount");
  if (type === "dividend") e.tax = n("tax") || 0;
  if (form.elements.fx_rate) e.fx_rate = n("fx_rate");
  if (f.ccy && f.type !== "holding") e.ccy = f.ccy;
  if (f.type === "holding") e.source = "quick";
  return e;
}

/* --- the popover ------------------------------------------------------- */
function invPop() {
  let p = $("#inv-pop");
  if (!p) { p = document.createElement("div"); p.id = "inv-pop"; p.className = "inv-pop"; p.hidden = true; document.body.appendChild(p); }
  return p;
}
/* "+ Add" opens the composer (with "by hand" one click away); the welcome's
 * "add one holding by hand" opens the card directly. */
function invOpenAdd(anchor, hand = anchor.hasAttribute("data-inv-hand")) {
  const r = anchor.getBoundingClientRect(), w = Math.min(hand ? 380 : 440, window.innerWidth - 24);
  if (INV.editing) { INV.editing = null; invRender(); }  // one form at a time
  INV.form = { type: "holding", date: invToday(), ccy: null };
  const p = invPop();
  p.innerHTML = hand ? invFormHtml(INV.form)
    : `<div class="inv-pop-compose"><div class="inv-form-head"><span class="inv-form-title">Add or update</span>
        <button type="button" class="inv-type-btn" data-inv-hand-swap>By hand</button></div>${invComposerHtml(true)}
        <div class="inv-pop-note">Read by NVIDIA NIM. Nothing is added until you apply it.</div></div>`;
  p.hidden = false;
  p.style.width = w + "px";
  // Under the welcome's centred button the popover centres too, so it drops
  // below the invitation instead of covering it; "+ Add" keeps its right edge.
  const centred = !!anchor.closest(".inv-welcome");
  const left = centred ? r.left + r.width / 2 - w / 2 : r.right - w;
  p.style.left = Math.max(12, Math.min(left, window.innerWidth - w - 12)) + "px";
  const h = p.offsetHeight, below = r.bottom + 8;
  p.style.top = (below + h <= window.innerHeight - 12 || r.top - 8 - h < 12 ? below : r.top - 8 - h) + "px";
  (p.querySelector("input[name=company]") || p.querySelector("[data-inv-comp-text]"))?.focus();
}
/* A type with more fields can grow the popover past the window: lift it. */
function invPopFit() {
  const p = $("#inv-pop");
  if (!p || p.hidden) return;
  const over = p.getBoundingClientRect().bottom - (window.innerHeight - 12);
  if (over > 0) p.style.top = Math.max(12, parseFloat(p.style.top) - over) + "px";
}
function invClosePop() { INV.planSym = null; const p = $("#inv-pop"); if (p && !p.hidden) { p.hidden = true; p.innerHTML = ""; } }
const invFormState = (form) => form.dataset.invForm ? INV.editForm : INV.form;
function invFormRerender(form, patch) {
  // Keep what was typed, apply the patch, redraw in place; returns the new form.
  const f = invFormState(form), host = form.parentElement;
  for (const el of form.elements) if (el.name && el.name !== "company") f[el.name] = el.value;
  f.moreOpen = form.querySelector("details")?.open;
  Object.assign(f, patch);
  form.outerHTML = invFormHtml(f);
  return host.querySelector(".inv-form");
}

/* --- the composer and the review (Phases 5-6) -------------------
 * The way in (owner's choice W1): one box that takes typed or pasted text,
 * screenshots (dropped, attached or pasted), PDFs and CSV/Excel files. "Read it"
 * sends them to /api/investments/import, which returns rows to review;
 * nothing touches the book until Apply, which adds them as one undoable
 * batch. Purple marks what the AI guessed, amber what it couldn't find. */
const INV_IMP_ACCEPT = "image/png,image/jpeg,image/webp,application/pdf,.pdf,.csv,.tsv,.txt,.xlsx";
const INV_IMP_MAX_FILE = 8 * 1024 * 1024, INV_IMP_MAX_TOTAL = 20 * 1024 * 1024;
const invImp = () => (INV.imp ||= { text: "", files: [], busy: false, error: "", prop: null, answers: {} });
const INV_CLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5l-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>';
const _INV_SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const INV_SEND = _INV_SVG('<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5" stroke-width="2.2"/>');
const INV_PHOTO = _INV_SVG('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 16l-5-5-8 8.5"/>');
const INV_DOC = _INV_SVG('<path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5z"/><path d="M14 3.5v5h5M9 13h6M9 16.5h6"/>');
const INV_CAL = _INV_SVG('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>');
const INV_CARET = '<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const INV_WARN = _INV_SVG('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.3v.2" stroke-width="2.2"/>');

function invComposerHtml(compact = false) {
  const m = invImp(), n = m.files.length, shots = m.files.filter(f => f.image).length, docs = n - shots;
  const what = [shots && `${shots} screenshot${shots > 1 ? "s" : ""}`, docs && `${docs} file${docs > 1 ? "s" : ""}`,
    m.text.trim() && "your text"].filter(Boolean).join(" and ");
  // A chat-style pill (owner's pick, 2026-10-10): files as chips above the
  // text, which grows with what's typed (no drag handle), the clip and a
  // round send button inside. Enter sends; Shift+Enter is a new line.
  return `<div class="inv-comp-wrap${compact ? " compact" : ""}">
  <div class="inv-composer${compact ? " compact" : ""}${m.busy ? " busy" : ""}" data-inv-drop>
    ${n ? `<div class="inv-comp-files">${m.files.map((f, i) => `<span class="inv-comp-file">${f.image ? `<img src="${f.url}" alt="">` : `<span class="inv-comp-ext">${escapeHtml((f.name.split(".").pop() || "").toUpperCase())}</span>`}<span>${escapeHtml(f.name)}</span>${m.busy ? "" : `<button type="button" data-inv-unfile="${i}" aria-label="Remove ${escapeHtml(f.name)}">×</button>`}</span>`).join("")}</div>` : ""}
    <div class="inv-comp-row">
      <textarea class="inv-comp-text" data-inv-comp-text rows="1" ${m.busy ? "disabled" : ""} aria-label="Paste or describe your investments"
        placeholder="${compact ? "Paste, or describe a trade" : "Paste, or describe: &quot;10 Apple at $182 in March 2024&quot;"}">${escapeHtml(m.text)}</textarea>
      <button type="button" class="inv-comp-icon" data-inv-attach ${m.busy ? "disabled" : ""} title="Attach screenshots, PDF, CSV or Excel" aria-label="Attach files">${INV_CLIP}</button>
      <button type="button" class="inv-comp-send" data-inv-read ${m.busy ? "disabled" : ""} title="${m.busy ? "Reading…" : "Read it"}" aria-label="Read it">${m.busy ? '<span class="inv-comp-spin"></span>' : INV_SEND}</button>
    </div>
    ${m.busy ? '<div class="inv-comp-progress"><span></span></div>' : ""}
  </div>
  ${m.busy ? `<div class="inv-comp-status">Reading ${what}…</div>` : ""}
  ${m.error ? `<div class="inv-comp-err" role="alert">${escapeHtml(m.error)}</div>` : ""}
  ${compact || m.busy ? "" : `<div class="inv-comp-starters">
    <button type="button" class="inv-comp-starter" data-inv-attach data-accept="image/png,image/jpeg,image/webp">${INV_PHOTO}Upload a screenshot</button>
    <button type="button" class="inv-comp-starter" data-inv-attach data-accept="application/pdf,.pdf,.csv,.tsv,.txt,.xlsx">${INV_DOC}Broker statement</button>
  </div>`}
  </div>`;
}

/* The composer's text grows with its content, up to a cap, like a chat box. */
function invCompFit(t) {
  if (!t) return;
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 220) + "px";
}

function invWelcomeHtml(b, err) {
  return `<div class="inv-welcome">
    <h2 class="inv-welcome-title">Bring in your investments</h2>
    <p class="inv-welcome-body">Drop screenshots or statements, paste, or describe them.</p>
    ${err ? `<div class="inv-welcome-err" role="alert">${escapeHtml(err)}</div>` : invComposerHtml()}
    ${b.undo_label ? `<div class="inv-welcome-alt"><button type="button" class="inv-link" data-inv-undo>Undo: ${escapeHtml(b.undo_label)}</button></div>` : ""}
    <div class="inv-welcome-soon">Read by NVIDIA NIM. Nothing is added until you press Apply.</div>
  </div>`;
}

/* Re-render just the composer wherever it is (welcome or popover). */
function invComposerRefresh() {
  for (const box of document.querySelectorAll(".inv-comp-wrap")) box.outerHTML = invComposerHtml(box.classList.contains("compact"));
  document.querySelectorAll("[data-inv-comp-text]").forEach(invCompFit);
}

function invAddFiles(list) {
  // Cleared once per batch, so a refused file's message survives the good
  // files added with it.
  const m = invImp();
  m.error = "";
  for (const file of list) {
    const low = file.name.toLowerCase(), image = /^image\/(png|jpeg|webp)$/.test(file.type);
    if (!image && !/\.(csv|tsv|txt|xlsx|pdf)$/.test(low)) { m.error = `${file.name}: use screenshots (PNG, JPEG), PDF, CSV, Excel or text.`; continue; }
    if (file.size > INV_IMP_MAX_FILE) { m.error = `${file.name} is larger than 8 MB.`; continue; }
    if (m.files.length >= 8) { m.error = "Add at most 8 files at a time."; break; }
    // The server reads at most 20 MB in one go (and its request cap is 32 MB
    // of base64): say so here instead of sending a request it must refuse.
    if (m.files.reduce((s, f) => s + f.file.size, 0) + file.size > INV_IMP_MAX_TOTAL) { m.error = "These files add up to more than 20 MB. Read some now and the rest after."; break; }
    m.files.push({ name: file.name || "pasted image.png", type: file.type, file, image, url: image ? URL.createObjectURL(file) : "" });
  }
  invComposerRefresh();
}

function invB64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] || "");
    r.onerror = () => rej(new Error(`${file.name} couldn't be read.`));
    r.readAsDataURL(file);
  });
}

async function invRead() {
  const m = invImp();
  if (m.busy) return;
  if (!m.text.trim() && !m.files.length) { m.error = "Add a screenshot or a file, or type what you hold."; invComposerRefresh(); return; }
  m.busy = true; m.error = ""; invComposerRefresh();
  try {
    const files = await Promise.all(m.files.map(async f => ({ name: f.name, type: f.type, data: await invB64(f.file) })));
    const { r, d } = await invRaw("import", { text: m.text, files });
    if (!r.ok) throw new Error(d.message || (r.status === 400 && d.error ? "That was too much to send at once. Add fewer or smaller files." : "Couldn't read that. Try again in a moment."));
    m.prop = d; m.answers = Object.fromEntries((d.questions || []).map(q => [q.id, q.default]));
    invClosePop();
  } catch (err) {
    m.error = err.message;
  } finally {
    m.busy = false;
  }
  // The dry run uses the rows exactly as Apply will send them (invRowEntry),
  // so the flags shown and the batch applied can't disagree.
  if (m.prop) { invRecheck(); invRender(); } else invComposerRefresh();
}

/* --- review ------------------------------------------------------------- */
const INV_REV_TYPES = [["holding", "Holding"], ["buy", "Buy"], ["sell", "Sell"], ["dividend", "Dividend"],
  ["deposit", "Deposit"], ["withdrawal", "Withdrawal"], ["fee", "Fee"], ["split", "Split"]];

/* A review row as the entry Apply sends, or null while it needs the owner,
 * with the questions' answers applied. The only place rows become entries:
 * the dry run (/import/check) and Apply both get what this builds. */
function invRowEntry(r) {
  const d = r.date;
  const need = (k) => r[k] == null || r[k] === "";
  if (!r.type || !d) return null;
  // The listing note goes with the entry, so the holding keeps saying where
  // its price comes from ("Shown on Budapest; priced from RIG2.F").
  // Only a stand-in's note is worth keeping ("On Xetra, as shown" is not),
  // and it stays when the owner confirms that listing in the question.
  const note = r.note && r.symbol && r.symbol === r.matched && !r.note.startsWith("On ") ? r.note.slice(0, 200) : "";
  const e = { type: r.type === "holding" ? "buy" : r.type, date: d, note };
  if (["holding", "buy", "sell", "dividend", "split"].includes(r.type)) { if (!r.symbol) return null; e.symbol = r.symbol; }
  if (r.ccy) e.ccy = r.ccy;
  if (["holding", "buy", "sell"].includes(r.type)) {
    if (need("qty") || need("price")) return null;
    // A holding counts today's shares, unless it was added for a statement's
    // sale (basis "trade": shares as on that day, before later splits).
    Object.assign(e, { qty: +r.qty, price: +r.price, fee: +(r.fee || 0), qty_basis: r.basis || (r.type === "holding" ? "current" : "trade") });
    // A holding already owned: its performance starts at that day's value.
    if (r.type === "holding") e.opening = true;
  } else if (r.type === "split") { if (need("ratio")) return null; e.ratio = +r.ratio; }
  else { if (need("amount")) return null; e.amount = +r.amount; if (r.type === "dividend" && r.tax) e.tax = +r.tax; }
  return e;
}

function invReviewHtml() {
  const m = invImp(), p = m.prop, rows = p.items;
  const sym = (r) => escapeHtml(FX_SYMBOL[r.ccy] || (r.ccy ? r.ccy + " " : ""));
  const cls = (r, k) => (r.missing.includes(k) ? " m" : "") + (r.guessed.includes(k) ? " g" : "");
  const shown = (v) => typeof v === "number" ? v.toLocaleString(NUM_LOCALE, { maximumFractionDigits: 6 }) : v ?? "";
  const inp = (r, k, attrs = "") => `<input class="inv-rev-in${cls(r, k)}" data-inv-rk="${k}" value="${escapeHtml(shown(r[k]))}" ${attrs}>`;
  const numIn = (r, k) => inp(r, k, `inputmode="decimal" autocomplete="off" placeholder="${r.missing.includes(k) ? "needed" : "—"}"`);
  // A price or amount with its currency sign right against the number, like
  // the rest of the app ("€48.46"): the pair is one field, sized to what it
  // holds (owner, 2026-10-11: the sign sat far left of a wide box).
  const moneyIn = (r, k) => {
    const ph = r.missing.includes(k) ? "needed" : "—";
    return `<label class="inv-rev-money${cls(r, k)}"><span class="inv-rev-ccy">${sym(r)}</span><input class="inv-rev-in" data-inv-rk="${k}" value="${escapeHtml(shown(r[k]))}" inputmode="decimal" autocomplete="off" placeholder="${ph}" style="width:${invFieldCh(shown(r[k]), ph)}ch"></label>`;
  };
  const trade = (r) => ["holding", "buy", "sell"].includes(r.type);
  // One line per row (owner's pick, 2026-10-10): the name in bold, the ticker
  // muted, the exchange a link that opens the other listings. What the AI
  // guessed is marked once, by the ✦ at the left, never by coloured text.
  const company = (r) => {
    if (!["holding", "buy", "sell", "dividend", "split"].includes(r.type)) return `<span class="inv-rev-muted">${escapeHtml(r.name || "Cash")}</span>`;
    if (!r.symbol) return `<input class="inv-rev-in m inv-rev-find" data-inv-rk="find" placeholder="Find ${escapeHtml(r.name || "the company")}" title="Type a name or ticker, then press Enter" spellcheck="false">`;
    const ex = escapeHtml(r.exchange || "Listing");
    return `<span class="inv-rev-co"><b title="${escapeHtml(r.name || r.symbol)}">${escapeHtml(shortName(r.name || r.symbol))}</b><span class="inv-rev-tk">${escapeHtml(r.symbol)} ·</span>${(r.alts || []).length
      ? `<button type="button" class="inv-rev-ex" data-inv-menu="listing" title="Other listings of this company"><span>${ex}</span>${INV_CARET}</button>`
      : `<span class="inv-rev-tk">${ex}</span>`}</span>`;
  };
  // The left mark: ⚠ when the row needs the owner, ✦ when the AI guessed
  // something; its tooltip says what, and where the row was read.
  const GUESS_WORDS = { symbol: "the company", ccy: "the currency", date: "the date", qty: "the shares", price: "the price", type: "the type", amount: "the amount" };
  const mark = (r) => {
    const src = r.source ? ` (${r.source})` : "";
    if (r.include && (r.problem || r.missing.length || r.checks.length || !invRowEntry(r))) return `<span class="inv-rev-mark warn" title="Needs you${escapeHtml(src)}">${INV_WARN}</span>`;
    if (r.guessed.length) return `<span class="inv-rev-mark ai" title="${escapeHtml(`The AI's guess: ${[...new Set(r.guessed.map(g => GUESS_WORDS[g] || g))].join(", ")}${src}`)}">✦</span>`;
    return `<span class="inv-rev-mark" title="${escapeHtml(r.source || "")}"></span>`;
  };
  const mixed = rows.some(r => r.type !== "holding");
  const body = rows.map(r => {
    const off = !r.include;
    const note = r.problem ? `<div class="inv-rev-note warn">${escapeHtml(r.problem.message)}
        ${r.problem.kind === "oversell" ? `<button type="button" class="inv-link" data-inv-rev-fix="hold">Add the ${invQty(r.problem.short)} shares as held before</button> ·` : ""}
        <button type="button" class="inv-link" data-inv-rev-fix="skip">Leave it out</button></div>`
      : r.checks.length ? `<div class="inv-rev-note">${escapeHtml(r.checks[0])}.
        ${r.fix?.price != null ? `<button type="button" class="inv-link" data-inv-rev-fix="price">${r.fix_label ? escapeHtml(r.fix_label) : `Use ${escapeHtml(String(r.fix.price))} (from the total)`}</button> ·` : ""}
        ${r.fix?.qty != null ? `<button type="button" class="inv-link" data-inv-rev-fix="qty">Add only the ${invQty(r.fix.qty)} more</button> ·` : ""}
        ${!r.include && r.book_qty != null ? `<button type="button" class="inv-link" data-inv-rev-fix="anyway">Add it anyway</button>`
          : `<button type="button" class="inv-link" data-inv-rev-fix="keep">${r.fix_label ? "Use the pence reading" : "Keep it as shown"}</button>`}</div>` : "";
    // Where the price comes from, when the exchange shown decided it (or
    // Yahoo has no line there and another listing stands in).
    // Only a stand-in's note earns a line ("Shown on Budapest; priced from
    // …"): "On Xetra, as shown" is what the exchange link already says.
    const venue = r.note && r.symbol && r.symbol === r.matched && !r.note.startsWith("On ") ? `<div class="inv-rev-note">${escapeHtml(r.note)}</div>` : "";
    // Every row has its own buy date; performance counts from the oldest
    // (no "Since when" question: owner, 2026-10-10). A holding the source
    // gave no date starts today, shown quietly until the owner sets it.
    const dv = r.date, dflt = r.date_default && dv;
    const dateCell = `<button type="button" class="inv-rev-date${dflt ? " q" : ""}${!dv && r.include ? " m" : ""}" data-inv-date${dflt ? ` title="No buy date was shown, so it starts today. Pick when you bought it."` : ""}>${INV_CAL}<span>${dv ? invDayLabel(dv) : "Pick date"}</span></button>`;
    const typeCell = `<button type="button" class="inv-rev-type${r.missing.includes("type") ? " m" : ""}" data-inv-menu="type">${escapeHtml((INV_REV_TYPES.find(t => t[0] === r.type) || [, "Type"])[1])}${INV_CARET}</button>`;
    const span = mixed ? 8 : 7;
    return `<tr class="${off ? "off" : ""}" data-inv-ri="${r.i}">
      <td class="inv-rev-chk"><input type="checkbox" data-inv-rk="include" ${r.include ? "checked" : ""} aria-label="Include this row"></td>
      <td class="inv-rev-mk">${mark(r)}</td>
      <td>${dateCell}</td>
      ${mixed ? `<td>${typeCell}</td>` : ""}
      <td class="inv-rev-cotd">${company(r)}</td>
      <td class="num">${trade(r) ? numIn(r, "qty") : r.type === "split" ? numIn(r, "ratio") : ""}</td>
      <td class="num">${trade(r) ? moneyIn(r, "price") : ""}</td>
      <td class="num inv-rev-amt">${trade(r) ? (invOk(+r.qty) && invOk(+r.price) && r.qty !== "" && r.price !== "" ? invNative(r.qty * r.price, r.ccy || "USD", false) : "") : ["dividend", "deposit", "withdrawal", "fee"].includes(r.type) ? moneyIn(r, "amount") : ""}</td>
    </tr>${note || venue ? `<tr class="inv-rev-sub" data-inv-ri="${r.i}"><td></td><td></td><td colspan="${span - 2}">${venue}${note}</td></tr>` : ""}`;
  }).join("");
  const ready = rows.filter(r => r.include && invRowEntry(r) && !r.problem).length;
  const waiting = rows.filter(r => r.include && (!invRowEntry(r) || r.problem)).length;
  const qs = (p.questions || []).map(q => `<div class="inv-rev-q"><span>${escapeHtml(q.text)}</span>
      ${q.options.map(o => `<button type="button" class="inv-chip${m.answers[q.id] === o.value ? " on" : ""}" data-inv-q="${escapeHtml(q.id)}" data-v="${escapeHtml(o.value)}">${escapeHtml(o.label)}</button>`).join("")}
      ${q.hint ? `<em>${escapeHtml(q.hint)}</em>` : ""}</div>`).join("");
  const thumbs = m.files.filter(f => f.image).map((f, i) => `<a class="inv-rev-thumb" href="${f.url}" target="_blank" rel="noopener" title="${escapeHtml(f.name)}"><img src="${f.url}" alt="Image ${i + 1}"><span>Image ${i + 1}</span></a>`).join("");
  return `<div class="inv-review">
    <div class="inv-rev-head">
      <div><div class="inv-rev-kicker">Check before adding</div><h2 class="inv-rev-title">${escapeHtml(p.summary)}</h2></div>
      <div class="inv-rev-legend"><span><i class="inv-rev-mark ai">✦</i>The AI's guess</span><span><i class="inv-rev-mark warn">${INV_WARN}</i>Needs you</span></div>
    </div>
    ${thumbs ? `<div class="inv-rev-thumbs">${thumbs}</div>` : ""}
    ${p.unread?.length ? `<div class="inv-rev-unread" role="alert">Couldn't read ${p.unread.map(escapeHtml).join(", ")}, so ${p.unread.length > 1 ? "their" : "its"} entries aren't below. Try ${p.unread.length > 1 ? "them" : "it"} again on ${p.unread.length > 1 ? "their" : "its"} own.</div>` : ""}
    ${qs ? `<div class="inv-rev-qs">${qs}</div>` : ""}
    <div class="inv-tbl-wrap"><table class="inv-rev-tbl">
      <thead><tr><th></th><th></th><th>Bought</th>${mixed ? "<th>Type</th>" : ""}<th>Company</th><th class="num">Shares</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
      <tbody>${body}</tbody></table></div>
    ${p.skipped?.length ? `<details class="inv-rev-skipped"><summary>Left out ${p.skipped.length} thing${p.skipped.length > 1 ? "s" : ""} that aren't entries</summary><ul>${p.skipped.map(s => `<li>${escapeHtml(s.replace(/^[:\s]+/, ""))}</li>`).join("")}</ul></details>` : ""}
    <div class="inv-rev-foot">
      <button type="button" data-inv-rev-cancel>Cancel</button>
      <span class="inv-rev-count">${waiting ? `${waiting} row${waiting > 1 ? "s" : ""} need${waiting > 1 ? "" : "s"} you` : ""}</span>
      <button type="button" class="primary" data-inv-apply ${ready && !m.checking ? "" : "disabled"}>${m.checking ? "Checking…" : `Add ${ready} entr${ready === 1 ? "y" : "ies"}`}</button>
    </div>
    <div class="inv-form-err" role="alert">${escapeHtml(m.applyError || "")}</div>
  </div>`;
}

let _invChkT = 0, _invChkSeq = 0;
/* After a read or an edit, ask the server which rows the ledger would
 * refuse. Apply waits while a check is pending (`checking`): otherwise a
 * flagged row could slip into the batch and the server refuse all of it.
 * Only the newest answer counts. */
function invRecheck() {
  const m = invImp();
  m.checking = true;
  clearTimeout(_invChkT);
  _invChkT = setTimeout(async () => {
    if (!m.prop) return;
    const seq = ++_invChkSeq;
    const live = m.prop.items.filter(r => r.include).map(r => [r, invRowEntry(r)]).filter(([, e]) => e);
    try {
      const { d } = await invRaw("import/check", { entries: live.map(([, e]) => e) });
      if (seq !== _invChkSeq || INV.imp !== m) return;
      for (const row of m.prop.items) delete row.problem;
      for (const [k, pr] of Object.entries(d.problems || {})) live[+k][0].problem = pr;
    } catch (e) { /* keep the last flags; Apply's own check still guards the book */ }
    if (seq === _invChkSeq && INV.imp === m) { m.checking = false; invRender(); }
  }, 350);
}

async function invApply() {
  const m = invImp();
  if (m.checking) return;
  const rows = m.prop.items.filter(r => r.include && !r.problem && invRowEntry(r));
  if (!rows.length) return;
  const aliases = Object.fromEntries(rows.filter(r => r.corrected && r.as_read && r.symbol).map(r => [r.as_read, r.symbol]));
  try {
    const d = await invPost("import/apply", { entries: rows.map(invRowEntry), aliases });
    for (const f of m.files) if (f.url) URL.revokeObjectURL(f.url);
    INV.imp = null; INV.book = d;
    invRender(); bookTabSync();
    toast(d.undo_label || "Added", d.undo_label ? { label: "Undo", fn: () => invUndo(false) } : null);
  } catch (err) { m.applyError = err.message; invRender(); }
}

function invReviewClick(e) {
  const m = invImp(), tr = e.target.closest("[data-inv-ri]");
  const row = tr ? m.prop.items.find(r => r.i === +tr.dataset.invRi) : null;
  const q = e.target.closest("[data-inv-q]"), fix = e.target.closest("[data-inv-rev-fix]");
  if (e.target.closest("[data-inv-rev-cancel]")) { for (const f of m.files) if (f.url) URL.revokeObjectURL(f.url); INV.imp = null; invRender(); return true; }
  if (e.target.closest("[data-inv-apply]")) { invApply(); return true; }
  const menu = e.target.closest("[data-inv-menu]"), dbtn = e.target.closest("[data-inv-date]");
  if ((menu || dbtn) && row) {
    if (_invMenu?.anchor === (menu || dbtn)) { invMenuClose(); return true; }
    // Closing an open menu may run a deferred redraw: find the button anew.
    invMenuClose();
    const line = document.querySelector(`.inv-review tr[data-inv-ri="${row.i}"]:not(.inv-rev-sub)`);
    const a = line?.querySelector(menu ? `[data-inv-menu="${menu.dataset.invMenu}"]` : "[data-inv-date]");
    if (!a) return true;
    if (menu) invRowMenu(a, row, menu.dataset.invMenu);
    else {
      const prev = m.prop.items[m.prop.items.indexOf(row) - 1], pd = prev?.date;
      invDatePick(a, row.date || "", (iso) => invRowSet(row, "date", iso), pd ? { label: "Same as above", iso: pd } : null);
    }
    return true;
  }
  if (q) {
    m.answers[q.dataset.invQ] = q.dataset.v;
    if (q.dataset.invQ.startsWith("listing-")) {
      const r = m.prop.items.find(x => `listing-${x.i}` === q.dataset.invQ);
      const alt = r && [{ symbol: r.symbol, name: r.name, exchange: r.exchange }, ...r.alts].find(a => a.symbol === q.dataset.v);
      if (alt) { const { ccy, ...rest } = alt; Object.assign(r, rest, { listing_ccy: ccy ?? r.listing_ccy, guessed: r.guessed.filter(g => g !== "symbol"), corrected: true }); }
    }
    invRecheck(); invRender(); return true;
  }
  if (fix && row) {
    const k = fix.dataset.invRevFix;
    if (k === "skip") row.include = false;
    else if (k === "keep") { row.checks = []; row.fix = null; }
    else if (k === "anyway") { row.include = true; row.checks = []; }
    else if (k === "price") { row.price = row.fix.price; row.checks = []; row.fix = null; }
    else if (k === "qty") { row.qty = row.fix.qty; row.checks = []; row.fix = null; }
    else if (k === "hold") {
      // The shares the book lacks, as a holding from the day before the sale;
      // its average price is the owner's to give (amber until then).
      const d = new Date(row.date + "T12:00:00"); d.setDate(d.getDate() - 1);
      const iso = invIso(d);
      const i = Math.max(...m.prop.items.map(r => r.i)) + 1;
      m.prop.items.splice(m.prop.items.indexOf(row), 0, { ...row, i, type: "holding", basis: "trade", date: iso, qty: +row.problem.short.toFixed(6), price: null,
        fee: null, source: "added for this sale", guessed: [], missing: ["price"], checks: [], fix: null, problem: null, include: true });
    }
    invRecheck(); invRender(); return true;
  }
  return false;
}

/* A money field's width in ch: its text (or placeholder), plus a little room. */
const invFieldCh = (v, ph) => Math.max(String(v ?? "").length || String(ph).length, 2) + 0.5;

function invReviewInput(t) {
  const m = invImp(), tr = t.closest("[data-inv-ri]"), k = t.dataset.invRk;
  const row = tr && m.prop?.items.find(r => r.i === +tr.dataset.invRi);
  if (!row || !k) return;
  if (k === "find") {
    // A company the AI couldn't place: the symbol pack's best match, which
    // the owner then sees (and can change) like any other row.
    fetch("/api/investments/lookup?q=" + encodeURIComponent(t.value.trim())).then(r => r.json()).then(d => {
      const h = (d.hits || [])[0];
      if (!h) { t.value = ""; t.placeholder = "No match. Try the ticker"; return; }
      Object.assign(row, { symbol: h.ticker, name: h.name, exchange: h.exchange, alts: (d.hits || []).slice(1, 4).map(x => ({ symbol: x.ticker, name: x.name, exchange: x.exchange })), corrected: true });
      row.missing = row.missing.filter(x => x !== "symbol");
      invRecheck(); invRender();
    }).catch(() => {});
    return;
  }
  invRowSet(row, k, k === "include" ? t.checked : t.value, false);
}

/* --- the review's menus: listing, type, and the buy-date picker -----------
 * Drawn by the app, not native <select>/<input type=date>: the desktop
 * shell painted those with black highlights, and a date is entered fastest
 * as year, then month, then day (owner, 2026-10-10). One floating menu at a
 * time; a click outside, Esc or a redraw closes it. */
const INV_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const invDayLabel = (iso) => iso === invToday() ? "Today" : `${+iso.slice(8, 10)} ${INV_MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
let _invMenu = null;
function invMenuClose() {
  if (!_invMenu) return;
  const pending = _invMenu.pending;
  _invMenu.anchor.classList.remove("open");
  _invMenu.el.remove();
  document.removeEventListener("mousedown", _invMenu.away, true);
  document.removeEventListener("keydown", _invMenu.esc, true);
  window.removeEventListener("scroll", _invMenu.away, true);
  _invMenu = null;
  if (pending) invRender();
}
function invMenuOpen(anchor, cls, onClick) {
  // The same button by identity or by id: a redraw (the portfolio chart's,
  // after each Constraints change) replaces it while the panel stays open.
  const same = (a) => a === anchor || (!!anchor.id && a?.id === anchor.id);
  const again = same(_invMenu?.anchor);
  invMenuClose();
  // A second click on the same button closes it; a deferred redraw may just
  // have replaced the button clicked.
  if (again || !anchor.isConnected) return null;
  const el = document.createElement("div");
  el.className = "inv-menu " + cls;
  el.setAttribute("role", "menu");
  document.body.appendChild(el);
  anchor.classList.add("open");
  const onAnchor = (t) => anchor.contains(t) || (!!anchor.id && !!t?.closest?.("#" + CSS.escape(anchor.id)));
  const away = (e) => { if (!el.contains(e.target) && !onAnchor(e.target)) invMenuClose(); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); invMenuClose(); } };
  el.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
  document.addEventListener("mousedown", away, true);
  document.addEventListener("keydown", esc, true);
  window.addEventListener("scroll", away, true);
  _invMenu = { el, anchor, away, esc };
  return el;
}
/* Below the anchor, or above it when there is no room; kept on screen.
   `right` lines its right edge up with the anchor's instead of the left. */
function invMenuPlace(el, anchor, right) {
  const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(right ? a.right - w : a.left, window.innerWidth - w - 8)) + "px";
  el.style.top = (a.bottom + 4 + h > window.innerHeight - 8 && a.top - 4 - h > 8 ? a.top - 4 - h : a.bottom + 4) + "px";
}

function invRowMenu(anchor, row, kind) {
  const opts = kind === "listing"
    ? [{ symbol: row.symbol, exchange: row.exchange, ccy: row.listing_ccy }, ...(row.alts || [])]
        .map(o => ({ v: o.symbol, html: `<b>${escapeHtml(o.symbol)}</b><span>${escapeHtml([o.exchange, o.ccy].filter(Boolean).join(" · "))}</span>`, on: o.symbol === row.symbol }))
    : INV_REV_TYPES.map(([k, l]) => ({ v: k, html: `<b>${l}</b>`, on: k === row.type }));
  const el = invMenuOpen(anchor, "inv-menu-list", (e) => {
    const it = e.target.closest("[data-v]");
    if (!it) return;
    invMenuClose();
    if (it.dataset.v !== (kind === "listing" ? row.symbol : row.type)) invRowSet(row, kind === "listing" ? "symbol" : "type", it.dataset.v);
  });
  if (!el) return;
  el.innerHTML = opts.map(o => `<button type="button" role="menuitem" class="inv-menu-it${o.on ? " on" : ""}" data-v="${escapeHtml(o.v)}"><i>${o.on ? "✓" : ""}</i>${o.html}</button>`).join("");
  invMenuPlace(el, anchor);
}

/* Year, then month, then day. `extra` is an optional shortcut
 * ({label, iso}: "Same as above"); every pick closes the picker. */
function invDatePick(anchor, cur, onPick, extra = null) {
  const today = invToday(), ty = +today.slice(0, 4), tm = +today.slice(5, 7) - 1, td = +today.slice(8, 10);
  const st = { y: null, m: null, from: ty };
  const el = invMenuOpen(anchor, "inv-menu-date", (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (d.pick) { invMenuClose(); onPick(d.pick); return; }
    if (d.y) st.y = +d.y;
    else if (d.m) st.m = +d.m;
    else if (d.day) { invMenuClose(); onPick(`${st.y}-${String(st.m + 1).padStart(2, "0")}-${String(+d.day).padStart(2, "0")}`); return; }
    else if (d.back === "y") { st.y = null; st.m = null; }
    else if (d.back === "m") st.m = null;
    else if (d.page) st.from += +d.page;
    draw();
  });
  if (!el) return;
  const iso = (y, m, dd) => `${y}-${String(m + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  function draw() {
    const crumbs = [`<button type="button" class="inv-dp-crumb${st.y == null ? " on" : ""}" data-back="y">${st.y ?? "Year"}</button>`];
    if (st.y != null) crumbs.push(`<button type="button" class="inv-dp-crumb${st.m == null ? " on" : ""}" data-back="m">${st.m != null ? INV_MON[st.m] : "Month"}</button>`);
    if (st.m != null) crumbs.push('<span class="inv-dp-crumb on">Day</span>');
    let grid;
    if (st.y == null) {
      const ys = Array.from({ length: 12 }, (_, i) => st.from - i);
      grid = `<div class="inv-dp-grid c4">${ys.map(y => `<button type="button" data-y="${y}"${y > ty ? " disabled" : ""} class="${cur.startsWith(y + "-") ? "cur" : ""}">${y}</button>`).join("")}</div>
        <div class="inv-dp-pager"><button type="button" data-page="12"${st.from >= ty ? " disabled" : ""}>Later</button><button type="button" data-page="-12">Earlier</button></div>`;
    } else if (st.m == null) {
      grid = `<div class="inv-dp-grid c4">${INV_MON.map((n, i) => `<button type="button" data-m="${i}"${st.y === ty && i > tm ? " disabled" : ""} class="${cur.startsWith(iso(st.y, i, 1).slice(0, 8)) ? "cur" : ""}">${n}</button>`).join("")}</div>`;
    } else {
      const n = new Date(st.y, st.m + 1, 0).getDate(), lead = (new Date(st.y, st.m, 1).getDay() + 6) % 7;
      const future = (dd) => st.y === ty && st.m === tm && dd > td;
      grid = `<div class="inv-dp-grid c7 inv-dp-dow">${["M", "T", "W", "T", "F", "S", "S"].map(x => `<span>${x}</span>`).join("")}</div>
        <div class="inv-dp-grid c7">${"<span></span>".repeat(lead)}${Array.from({ length: n }, (_, i) => i + 1).map(dd => `<button type="button" data-day="${dd}"${future(dd) ? " disabled" : ""} class="${cur === iso(st.y, st.m, dd) ? "cur" : ""}">${dd}</button>`).join("")}</div>
        <button type="button" class="inv-dp-wide" data-pick="${iso(st.y, st.m, 1)}">Don't know the day: use the 1st</button>`;
    }
    el.innerHTML = `<div class="inv-dp-head">${crumbs.join('<span class="inv-dp-sep">›</span>')}</div>${grid}
      <div class="inv-dp-quick"><button type="button" data-pick="${today}">Today</button>${extra ? `<button type="button" data-pick="${escapeHtml(extra.iso)}">${escapeHtml(extra.label)} (${escapeHtml(invDayLabel(extra.iso))})</button>` : ""}</div>`;
    invMenuPlace(el, anchor);
  }
  draw();
}

/* One edit to a review row, from an input or one of the row's menus. */
function invRowSet(row, k, value, redraw = true) {
  if (k === "include") { row.include = value; invRecheck(); invRender(); return; }
  if (k === "symbol") {
    const alt = [{ symbol: row.symbol, name: row.name, exchange: row.exchange, ccy: row.listing_ccy }, ...row.alts].find(a => a.symbol === value);
    if (alt) {
      const old = { symbol: row.symbol, name: row.name, exchange: row.exchange, ccy: row.listing_ccy };
      // A listing the owner picked is remembered for this name on Apply.
      // (Its currency is the listing's, kept apart from the row's own ccy.)
      const { ccy, ...rest } = alt;
      Object.assign(row, rest, { listing_ccy: ccy, corrected: true });
      row.alts = [old, ...row.alts.filter(a => a.symbol !== alt.symbol)];
    }
  } else if (["qty", "price", "amount", "ratio"].includes(k)) {
    // Not a number (a stray letter) stays "needed", never a silent NaN.
    const x = Number(String(value).replace(/,/g, "").trim());
    row[k] = String(value).trim() !== "" && Number.isFinite(x) ? x : null;
  } else row[k] = value;
  if (k === "date") row.date_default = false;  // the owner's own buy date
  // What the owner typed is theirs: no longer a guess; an emptied cell is
  // needed again (amber), a filled one no longer is.
  row.guessed = row.guessed.filter(g => g !== k);
  if (row[k] != null && row[k] !== "") row.missing = row.missing.filter(x => x !== k);
  else if (!row.missing.includes(k)) row.missing.push(k);
  if (k === "price") { row.checks = []; row.fix = null; }
  invRecheck();
  // A plain number edit doesn't redraw the table (tabbing on would lose its
  // focus), so only the Apply button shows the pending check.
  if (["type", "symbol", "date"].includes(k) || redraw || row[k] == null) invRender();
  else {
    const btn = document.querySelector("[data-inv-apply]");
    if (btn) { btn.disabled = true; btn.textContent = "Checking…"; }
  }
}

document.addEventListener("change", (e) => {
  if (e.target.closest?.(".inv-review") && e.target.dataset.invRk) invReviewInput(e.target);
  else if (e.target.id === "inv-file") { invAddFiles([...e.target.files]); e.target.value = ""; }
});
document.addEventListener("input", (e) => {
  if (e.target.matches?.("[data-inv-comp-text]")) { invImp().text = e.target.value; invCompFit(e.target); }
  else if (e.target.matches?.(".inv-rev-money input")) e.target.style.width = invFieldCh(e.target.value, e.target.placeholder) + "ch";
});
document.addEventListener("keydown", (e) => {
  // Enter sends, as in a chat; Shift+Enter (or an IME composing) is a new line.
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || !e.target.matches?.("[data-inv-comp-text]")) return;
  e.preventDefault();
  invRead();
});
document.addEventListener("paste", (e) => {
  if (!e.target.closest?.(".inv-composer")) return;
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); invAddFiles(files); }
});
for (const ev of ["dragover", "drop"]) document.addEventListener(ev, (e) => {
  const zone = e.target.closest?.("[data-inv-drop], #inv-page");
  // Only where a composer is showing: a drop on the review would add files
  // that are never read but show up as thumbnails.
  if (!zone || !document.querySelector(".inv-composer") || document.body.dataset.page !== "investments" || !e.dataTransfer?.types?.includes("Files")) return;
  e.preventDefault();
  document.querySelector(".inv-composer")?.classList.toggle("over", ev === "dragover");
  if (ev === "drop") invAddFiles([...e.dataTransfer.files]);
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.querySelector(".inv-composer")?.classList.remove("over"); });
function invAttach(accept) {
  let input = $("#inv-file");
  if (!input) { input = document.createElement("input"); input.type = "file"; input.id = "inv-file"; input.multiple = true; input.hidden = true; document.body.appendChild(input); }
  input.accept = accept || INV_IMP_ACCEPT;
  input.click();
}
function invComposerClick(e) {
  if (!e.target.closest(".inv-comp-wrap")) return false;
  const rm = e.target.closest("[data-inv-unfile]"), att = e.target.closest("[data-inv-attach]");
  if (att) invAttach(att.dataset.accept);
  else if (e.target.closest("[data-inv-read]")) invRead();
  else if (rm) { const m = invImp(), [f] = m.files.splice(+rm.dataset.invUnfile, 1); if (f?.url) URL.revokeObjectURL(f.url); invComposerRefresh(); }
  else return false;
  return true;
}

/* --- company typeahead (symbol pack) and price auto-fill ---------------- */
let _invCoT = 0, _invCoSeq = 0;
function invCoInput(input) {
  const list = input.parentElement.querySelector(".inv-co-list"), q = input.value.trim();
  // A retyped company forgets the old one's currency too, or an unpicked
  // ticker would be booked in the previous company's currency.
  Object.assign(invFormState(input.form), { symbol: null, name: null, quote_ccy: null, ccy: null, autoPrice: null });
  clearTimeout(_invCoT);
  if (q.length < 1) { list.hidden = true; return; }
  _invCoT = setTimeout(async () => {
    const seq = ++_invCoSeq;
    try {
      const d = await (await fetch("/api/investments/lookup?q=" + encodeURIComponent(q))).json();
      if (seq !== _invCoSeq) return;
      list.innerHTML = (d.hits || []).map(h => `<button type="button" data-inv-co="${escapeHtml(h.ticker)}" data-name="${escapeHtml(shortName(h.name))}" data-exchange="${escapeHtml(h.exchange || "")}"><b>${escapeHtml(shortName(h.name))}</b><span>${escapeHtml([h.ticker, h.exchange].filter(Boolean).join(" · "))}</span></button>`).join("");
      list.hidden = !(d.hits || []).length;
    } catch (e) { list.hidden = true; }
  }, 180);
}
async function invPickCompany(form, ticker, name, exchange) {
  const f = invFormState(form);
  Object.assign(f, { symbol: ticker, name, exchange: exchange || null, coEdit: false, now: null });
  invNowFill(f);
  await invPriceFill(invFormRerender(form, {}));
}
/* Today's close for the card's header and the live result line. */
function invNowFill(f) {
  const ticker = f.symbol;
  if (!ticker) return;
  fetch(`/api/investments/price?symbol=${encodeURIComponent(ticker)}&date=${invToday()}`).then(r => r.json()).then(d => {
    if (f.symbol !== ticker || !invOk(d.price)) return;
    const live = document.querySelector(`.inv-form[data-inv-form="${CSS.escape(f.id || "")}"]`);
    if (live && invFormState(live) === f) invFormRerender(live, { now: d.price, quote_ccy: d.quote_ccy || f.quote_ccy, ccy: f.ccy || INV_MINOR[d.quote_ccy] || d.quote_ccy });
  }).catch(() => {});
}
/* The live result line: rewritten in place, so typing never loses focus. */
function invResultUpdate(form) {
  const box = form?.querySelector("[data-inv-result]");
  if (box) box.innerHTML = invResultText(form, invFormState(form));
}
/* Learn the quote currency (for the price unit) and, for a buy or sell,
 * fill the price with that day's close as traded, never overwriting one
 * the user typed. */
async function invPriceFill(form) {
  const f = invFormState(form);
  if (!f.symbol) return;
  const day = form.elements.date?.value || invToday();
  try {
    const d = await (await fetch(`/api/investments/price?symbol=${encodeURIComponent(f.symbol)}&date=${encodeURIComponent(day)}`)).json();
    if (invFormState(form) !== f || !form.isConnected || !d.quote_ccy) return;
    const ccy = INV_MINOR[d.quote_ccy] || d.quote_ccy;
    const patch = { quote_ccy: d.quote_ccy, ccy };
    // A price we filled follows the date; one the user typed is theirs.
    const typed = form.elements.price?.value?.trim();
    const ours = !typed || (f.autoPrice != null && Number(typed) === f.autoPrice);
    if ((f.type === "buy" || f.type === "sell") && ours && invOk(d.price)) {
      patch.price = patch.autoPrice = +(d.price * invUnit(d.quote_ccy, ccy)).toFixed(4);
      patch.priceNote = `close on ${fmtDateMDY(d.date)}`;
    } else if (!ours) patch.priceNote = "";
    invFormRerender(form, patch);
  } catch (e) { /* the price stays blank; the user types it */ }
}

/* --- mutations ---------------------------------------------------------- */
/* Every POST names the portfolio this page shows, and the server refuses a
   mismatch (books.expect); then the page takes up what is showing now. */
async function invRaw(path, body) {
  const r = await fetch("/api/investments/" + path, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ book_id: BOOKS.active, ...body }) });
  let d = {};
  try { d = await r.json(); } catch (e) { /* non-JSON error */ }
  if (d.error === "BookMoved") booksLoad();
  return { r, d };
}
async function invSend(path, body) {
  const { r, d } = await invRaw(path, body);
  if (!r.ok) throw new Error(d.message || "Couldn't save that. Try again in a moment.");
  return d;
}
async function invPost(path, body) {
  INV.seq++;  // a change's answer supersedes any load still in flight
  const d = await invSend(path, { base_rev: INV.book?.rev ?? 0, ccy: FX_QUOTE, ...body });
  // Saved where it was sent, but that portfolio has gone from the screen meanwhile.
  if (booksOther(d)) throw new Error("Saved, but another portfolio is showing now.");
  return d;
}
async function invCommit(path, body, toastMsg, form) {
  try {
    const d = await invPost(path, body);
    INV.book = d; INV.editing = null; invClosePop();
    invRender();
    bookTabSync();
    if (toastMsg !== false) toast(toastMsg || d.undo_label || "Saved", d.undo_label ? { label: "Undo", fn: () => invUndo(false) } : null);
  } catch (err) {
    if (form) { const box = form.querySelector(".inv-form-err"); if (box) box.textContent = err.message; }
    else toast(err.message);
  }
}
async function invSubmit(form) {
  const f = invFormState(form);
  const entry = invEntryFromForm(form, f);
  if (f.id) await invCommit("entries/update", { id: f.id, entry }, null, form);
  else await invCommit("entries", { entry }, null, form);
}
async function invUndo(redo) {
  const lab = redo ? INV.book?.redo_label : INV.book?.undo_label;
  if (!lab) return;
  await invCommit(redo ? "redo" : "undo", {}, `${redo ? "Redone" : "Undone"}: ${lab}`);
}

function invStartEdit(id) {
  const e = (INV.book?.entries || []).find(x => x.id === id);
  if (!e) return;
  invClosePop();
  INV.editing = id; INV.editForm = invFormFromEntry(e);
  invRender();
  invNowFill(INV.editForm);
  $(`#inv-page form[data-inv-form="${CSS.escape(id)}"] input:not([type=date])`)?.focus();
}

document.addEventListener("click", (e) => {
  const p = $("#inv-pop");
  // The hidden file input's programmatic click must not close the composer.
  if (p && !p.hidden && !p.contains(e.target) && !e.target.closest("[data-inv-add]") && !e.target.closest(".toast") && e.target.id !== "inv-file"
      && !e.target.closest("#inv-tbl tbody tr[data-inv-sym]:not(.inv-pending), [data-inv-plan-open], .inv-menu")) invClosePop();
});
function invFormClick(e) {
  const form = e.target.closest(".inv-form");
  if (!form) return false;
  const f = invFormState(form);
  const ty = e.target.closest("[data-inv-type]"), co = e.target.closest("[data-inv-co]");
  const menu = form.querySelector(".inv-type-menu"), menuBtn = e.target.closest("[data-inv-typemenu]");
  if (menu && !menu.hidden && !menuBtn) { menu.hidden = true; form.querySelector("[data-inv-typemenu]").setAttribute("aria-expanded", "false"); }
  if (menuBtn) { menu.hidden = !menu.hidden; menuBtn.setAttribute("aria-expanded", String(!menu.hidden)); }
  else if (ty) { const next = invFormRerender(form, { type: ty.dataset.invType, error: "", priceNote: "" }); invPopFit(); if (f.symbol) invPriceFill(next); }
  else if (co) invPickCompany(form, co.dataset.invCo, co.dataset.name, co.dataset.exchange);
  else if (e.target.closest("[data-inv-cochange]")) invFormRerender(form, { symbol: null, name: null, exchange: null, now: null, coEdit: true }).elements.company?.focus();
  else if (e.target.closest("[data-inv-day]")) {
    const next = invFormRerender(form, { date: e.target.closest("[data-inv-day]").dataset.invDay });
    if (f.symbol) invPriceFill(next);
  }
  else if (e.target.closest("[data-inv-cancel]")) { if (f.id) { INV.editing = null; invRender(); } else invClosePop(); }
  else if (e.target.closest("[data-inv-del]")) invCommit("entries/delete", { id: f.id }, null, form);
  else return false;
  return true;
}
document.addEventListener("click", (e) => {
  if (!e.target.closest("#inv-pop")) return;
  if (e.target.closest("[data-inv-hand-swap]")) {
    // From the composer to the card, in the same popover.
    const p = $("#inv-pop");
    INV.form = { type: "holding", date: invToday(), ccy: null };
    p.innerHTML = invFormHtml(INV.form);
    p.style.width = Math.min(380, window.innerWidth - 24) + "px";
    p.style.left = Math.max(12, Math.min(parseFloat(p.style.left), window.innerWidth - 392)) + "px";
    invPopFit();
    p.querySelector("input[name=company]")?.focus();
  } else if (!invComposerClick(e)) invFormClick(e);
});
document.addEventListener("submit", (e) => {
  const form = e.target.closest(".inv-form");
  if (!form) return;
  e.preventDefault();
  invSubmit(form);
});
document.addEventListener("input", (e) => {
  if (e.target.matches?.(".inv-form input[name=company]")) invCoInput(e.target);
  else if (e.target.closest?.(".inv-form")) invResultUpdate(e.target.closest(".inv-form"));
});
document.addEventListener("change", (e) => {
  const form = e.target.closest?.(".inv-form");
  if (!form) return;
  if (e.target.name === "date") {
    // A picked date lights the picker chip instead of Today / 1 year ago.
    const next = invFormRerender(form, { date: e.target.value });
    if (invFormState(next)?.symbol) invPriceFill(next);
  } else if (e.target.name === "dir") invResultUpdate(form);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#inv-pop")?.hidden === false) { invClosePop(); return; }
  if (document.body.dataset.page !== "investments" || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
  // A field keeps its own undo; an open form is not the ledger's to undo under.
  if (e.target.closest?.("input, textarea, select, [contenteditable], .inv-form")) return;
  e.preventDefault();
  invUndo(e.shiftKey);
});

$("#inv-page").addEventListener("click", (e) => {
  if (invComposerClick(e) || (INV.imp?.prop && invReviewClick(e)) || invFormClick(e)) return;
  const m = e.target.closest("[data-inv-mode]"), p = e.target.closest("[data-inv-period]");
  const rail = e.target.closest("[data-inv-rail]"), edit = e.target.closest("[data-inv-edit]"), add = e.target.closest("[data-inv-add]");
  if (add) $("#inv-pop")?.hidden === false ? invClosePop() : invOpenAdd(add);
  else if (e.target.closest("[data-inv-undo]")) invUndo(false);
  else if (e.target.closest("[data-inv-cols]")) invColsMenu(e.target.closest("[data-inv-cols]"));
  else if (e.target.closest("[data-inv-view]")) {
    const drivers = e.target.closest("[data-inv-view]").dataset.invView === "drivers";
    if (drivers === !!INV.drivers) return;
    INV.drivers = drivers;
    try { localStorage.setItem("inv_drivers", INV.drivers ? "1" : ""); } catch (e2) {}
    invMenuClose();
    $$("#inv-page [data-inv-view]").forEach(t => { const on = (t.dataset.invView === "drivers") === drivers; t.classList.toggle("on", on); t.setAttribute("aria-pressed", String(on)); });
    const cols = $("#inv-page [data-inv-cols]");
    if (cols) cols.disabled = INV.drivers;
    invHoldStill(() => { $("#inv-hold").innerHTML = invHoldRegion(INV.book); invDriversPaint(); });
  }
  else if (e.target.closest("[data-inv-drv], [data-inv-risk]")) {
    const d = e.target.closest("[data-inv-drv]"), k = e.target.closest("[data-inv-risk]");
    if (d) INV.drvTab = d.dataset.invDrv; else INV.drvRisk = k.dataset.invRisk;
    try { localStorage.setItem(d ? "inv_drv_tab" : "inv_drv_risk", d ? INV.drvTab : INV.drvRisk); } catch (e2) {}
    invHoldStill(invDriversPaint);
  }
  else if (e.target.closest("[data-inv-risk-retry]")) { INV.risk = null; invDriversPaint(); }
  else if (e.target.closest("[data-inv-sma]")) invSmaToggle(+e.target.closest("[data-inv-sma]").dataset.invSma);
  else if (e.target.closest("[data-inv-closed]")) {
    INV.showClosed = !INV.showClosed;
    try { localStorage.setItem("inv_closed", INV.showClosed ? "1" : ""); } catch (e2) {}
    invRender();
  }
  else if (e.target.closest("[data-inv-att-menu]")) invAttMenu(e.target.closest("[data-inv-att-menu]"));
  else if (e.target.closest("[data-inv-plan-open]")) invPlanOpen(e.target.closest("[data-inv-plan-open]").dataset.invPlanOpen, e.target.closest("[data-inv-plan-open]"));
  else if (e.target.closest("#inv-tbl tbody tr[data-inv-sym]:not(.inv-pending)") && !e.target.closest("button, a, input, .inv-grip")) {
    const tr = e.target.closest("#inv-tbl tbody tr[data-inv-sym]");
    $("#inv-pop")?.hidden === false && INV.planSym === tr.dataset.invSym ? invClosePop() : invPlanOpen(tr.dataset.invSym, tr);
  }
  else if (e.target.closest("[data-inv-dismiss]")) {
    const d = e.target.closest("[data-inv-dismiss]");
    invAttPost("dismiss", { key: d.dataset.invDismiss, level: +d.dataset.level })
      .then(invAttApply).catch(err => toast(err.message));
  }
  else if (e.target.closest("[data-inv-att-more]")) { INV.attMore = !INV.attMore; invAttApply(INV.book?.attention); invAttSeen(); }
  else if (e.target.closest("[data-inv-att-rules]")) { openSettings(); selectSettingsSection("attention"); }
  else if (e.target.closest("[data-inv-att-full]")) invFullOpen();
  else if (e.target.closest("[data-inv-ev-full]")) evxOpenFromRail(null);
  else if (e.target.closest("[data-inv-ev-more]")) { EVX.railMore = !EVX.railMore; const a = $("#inv-page .inv-rail"); if (a && INV.book) a.innerHTML = invRailHtml(INV.book); }
  else if (e.target.closest("[data-inv-ev]")) evxOpenFromRail(e.target.closest("[data-inv-ev]").dataset.invEv);
  else if (e.target.closest("[data-inv-analysis]")) invFullOpen("map", "Analysis");
  else if (e.target.closest("[data-inv-divs]")) { INV.divOpen = !INV.divOpen; const a = $("#inv-page .inv-rail"); if (a) a.innerHTML = invRailHtml(INV.book); }
  else if (e.target.closest("[data-inv-div-add]")) invAddDividends(e.target.closest("[data-inv-div-add]").dataset.invDivAdd);
  else if (e.target.closest("[data-inv-redo]")) invUndo(true);
  else if (edit) invStartEdit(edit.dataset.invEdit);
  else if (rail) {
    INV.rail = rail.dataset.invRail; INV.editing = null;
    try { localStorage.setItem("inv_rail", INV.rail); } catch (e2) {}
    const aside = $("#inv-page .inv-rail");
    if (aside) aside.innerHTML = invRailHtml(INV.book);
    invAttSeen();
  } else if (m) {
    // Only the chart depends on the mode, so only the chart is redrawn.
    INV.mode = m.dataset.invMode;
    try { localStorage.setItem("inv_mode", INV.mode); } catch (e2) {}
    for (const btn of document.querySelectorAll("#inv-page [data-inv-mode]")) {
      btn.classList.toggle("active", btn === m);
      btn.setAttribute("aria-pressed", String(btn === m));
    }
    drawInvChart();
  } else if (e.target.closest("[data-inv-sort]")) {
    invSortClick(e.target.closest("[data-inv-sort]").dataset.invSort);
  } else if (p) {
    INV.period = p.dataset.invPeriod;
    try { localStorage.setItem("inv_period", INV.period); } catch (e2) {}
    invRender();
  }
});
/* Your order: drag a holding's row (only while no column sorts). */
$("#inv-page").addEventListener("dragstart", (e) => {
  const tr = e.target.closest?.("#inv-tbl tr[data-inv-sym]");
  if (!tr) return;
  INV.dragSym = tr.dataset.invSym;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", INV.dragSym);
  tr.classList.add("dragging");
});
$("#inv-page").addEventListener("dragover", (e) => {
  const tr = INV.dragSym && e.target.closest?.("#inv-tbl tbody tr");
  if (!tr) return;
  e.preventDefault();
  document.querySelectorAll("#inv-tbl .drop-before").forEach(r => r.classList.remove("drop-before"));
  tr.classList.add("drop-before");
});
$("#inv-page").addEventListener("drop", (e) => {
  const tr = INV.dragSym && e.target.closest?.("#inv-tbl tbody tr");
  if (!tr) return;
  e.preventDefault();
  const sym = INV.dragSym; INV.dragSym = null;
  // Dropped on the cash row: to the end.
  if (tr.dataset.invSym !== sym) invMoveRow(sym, tr.dataset.invSym || null);
  else invRender();
});
$("#inv-page").addEventListener("dragend", () => {
  INV.dragSym = null;
  document.querySelectorAll("#inv-tbl .dragging, #inv-tbl .drop-before").forEach(r => r.classList.remove("dragging", "drop-before"));
});
$("#inv-btn").onclick = () => { showPage("investments"); invLoad(); };
window.addEventListener("resize", () => { drawInvChart(); drawInvDrvMap(); });
try { const p = localStorage.getItem("inv_period"); if (INV_PERIODS.includes(p)) INV.period = p; } catch (e) {}
try {
  INV.drivers = !!localStorage.getItem("inv_drivers");
  INV.drvTab = localStorage.getItem("inv_drv_tab");
  INV.drvRisk = localStorage.getItem("inv_drv_risk");
} catch (e) {}
try { const m = localStorage.getItem("inv_mode"); if (m === "value" || m === "return") INV.mode = m; } catch (e) {}
try { if (localStorage.getItem("inv_rail") === "activity") INV.rail = "activity"; } catch (e) {}
try { INV.showClosed = localStorage.getItem("inv_closed") === "1"; } catch (e) {}
