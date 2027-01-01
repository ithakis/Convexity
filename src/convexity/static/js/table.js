"use strict";

/* ===========================================================================
 * Column-view bar, customize modal, and header drag-and-drop (Pass D)
 * ---------------------------------------------------------------------------
 * UI surface: a slim row above the table with built-in preset chips,
 * a "+ Custom" dropdown listing user-saved views, and a Customize button
 * that opens the modal. STATE.activeViewName drives which set of column
 * keys getActiveColumns() returns. Built-in views are now editable in place:
 * edits persist as a per-view override (STATE.builtinOverrides, mirroring the
 * server's builtin_overrides map) and a "Reset to default" pill appears
 * whenever the active built-in differs from its factory definition.
 * --------------------------------------------------------------------------- */

function isBuiltinView(name) { return Object.prototype.hasOwnProperty.call(BUILTIN_VIEWS, name); }

/* Custom presets in bar order: creation order, so a newly saved preset always
   lands at the END of the row rather than jumping into the middle of a list the
   user has already learned the shape of. Alphabetical only breaks ties for
   pre-1.11.1 entries saved before `created_at` was recorded. */
function customViewNames() {
  const cv = STATE.customViews || {};
  return Object.keys(cv).sort((a, b) => {
    const ta = (cv[a] || {}).created_at || "", tb = (cv[b] || {}).created_at || "";
    if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
    if (ta && !tb) return 1;
    if (!ta && tb) return -1;
    return a.localeCompare(b);
  });
}

function sameColumnKeys(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

/* Does this built-in differ from its factory definition (columns OR an explicit
   color override)? Drives the Settings > Column Presets "Revert" buttons, which
   must stay available for as long as an override exists. */
function builtinIsModified(name) {
  if (!isBuiltinView(name)) return false;
  const ov = (STATE.builtinOverrides || {})[name];
  if (!ov) return false;
  if (Array.isArray(ov.columns) && ov.columns.length && !sameColumnKeys(ov.columns, factoryColumnsFor(name))) return true;
  return !!(ov.heat && Object.keys(ov.heat).length);
}

/* Should the amber "Modified" pill be showing? Same question as above, minus
   the ones the user has explicitly accepted with Save. The edit itself was
   saved the moment it was made — acking only silences the flag, so the two
   predicates deliberately diverge and Settings keeps offering the revert. */
function builtinShowsDirtyPill(name) {
  if (!builtinIsModified(name)) return false;
  return !((STATE.builtinOverrides || {})[name] || {}).acked;
}

function currentActiveKeys() {
  /* Returns the live list of effective column keys for the active view. */
  return getViewColumns(STATE.activeViewName);
}

async function loadColumnViews() {
  try {
    const r = await fetch("/api/column-views");
    if (!r.ok) return;
    const j = await r.json();
    STATE.customViews = j.custom || {};
    STATE.builtinOverrides = j.builtin_overrides || {};
    const desired = (j.active || "Default");
    if (isBuiltinView(desired) || STATE.customViews[desired]) {
      STATE.activeViewName = desired;
    } else {
      STATE.activeViewName = "Default";
    }
    render();
  } catch (e) { /* persistence is best-effort */ }
}

async function persistActiveView(name) {
  try {
    await fetch("/api/column-views/active", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name}),
    });
  } catch (e) { /* best-effort */ }
}

/* Persist a view definition (columns + heat). A built-in name is routed
   server-side to its override store; any other name is a custom view. On
   success we refresh both maps from the response. */
async function persistColumnView(name, columns, heat) {
  try {
    const r = await fetch("/api/column-views", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name, columns, heat: heat || {}}),
    });
    if (r.ok) {
      const j = await r.json();
      STATE.customViews = j.custom || STATE.customViews;
      STATE.builtinOverrides = j.builtin_overrides || STATE.builtinOverrides;
    }
  } catch (e) {}
}

/* Heat-only toggle on a built-in — kept separate so it never freezes the
   view's columns to a factory-equal override. */
async function persistBuiltinHeat(name, key, mode) {
  try {
    const r = await fetch("/api/column-views/builtin-heat", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name: name, key, mode}),
    });
    if (r.ok) {
      const j = await r.json();
      STATE.builtinOverrides = j.builtin_overrides || STATE.builtinOverrides;
    }
  } catch (e) {}
}

let _cvSaveTimer = null;
function debouncedSaveCustom(name, columns, heat) {
  clearTimeout(_cvSaveTimer);
  _cvSaveTimer = setTimeout(() => { persistColumnView(name, columns, heat); }, 250);
}

function setActiveView(name, {persist = true} = {}) {
  if (!isBuiltinView(name) && !STATE.customViews[name]) return;
  STATE.activeViewName = name;
  if (BUILTIN_SORT[name]) { SORT.key = BUILTIN_SORT[name]; SORT.dir = -1; }
  render();
  if (persist) persistActiveView(name);
}

/* One flat row of preset chips: the three built-ins, then every saved custom
   preset in creation order. Custom presets used to hide behind a "Custom ▾"
   dropdown, which made them second-class for no reason — setActiveView has
   always treated the two kinds identically. They render in green so it stays
   obvious which of the chips are yours; the active one is accent-coloured like
   any other. Deleting moved to Settings > Column Presets, so the bar itself
   holds no destructive controls. */
function renderColumnViewBar() {
  const seg = document.getElementById("cv-builtins");
  if (!seg) return;
  seg.innerHTML = "";
  const activeName = (STATE.activeViewName || "Default");
  const addChip = (name, isCustom) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("role", "tab");
    if (isCustom) {
      b.classList.add("cv-custom-chip");
      b.title = `Your saved preset "${name}" — manage it in Settings > Column Presets`;
    }
    if (name === activeName) b.classList.add("active");
    b.onclick = () => setActiveView(name);
    seg.appendChild(b);
  };
  for (const name of BUILTIN_ORDER) addChip(name, false);
  const customNames = customViewNames();
  if (customNames.length) {
    const div = document.createElement("span");
    div.className = "cv-seg-div";
    seg.appendChild(div);
    for (const name of customNames) addChip(name, true);
  }
  /* "Modified" pill — shown when the active built-in differs from factory and
     the user hasn't accepted that with Save. Custom views have no factory to
     diverge from, so no pill. */
  const dirty = document.getElementById("cv-dirty");
  if (dirty) dirty.hidden = !builtinShowsDirtyPill(activeName);
  // Painting the fit pill lives in syncFitControls() so the topbar and the
  // Settings > General checkbox can never disagree about the same preference.
  syncFitControls();
}

/* Reset a built-in to its factory definition by dropping its server-side
   override (columns + all color overrides + the acked flag). Defaults to the
   active view for the column bar's Reset button; Settings passes a name so any
   preset can be reverted without switching to it first. */
async function resetViewOverride(name) {
  name = (name || STATE.activeViewName);
  if (!isBuiltinView(name) || !builtinIsModified(name)) return;
  try {
    const r = await fetch(`/api/column-views/${encodeURIComponent(name)}`, {method: "DELETE"});
    if (r.ok) {
      const j = await r.json();
      STATE.builtinOverrides = j.builtin_overrides || {};
      STATE.customViews = j.custom || STATE.customViews;
    }
  } catch (e) {}
  render();
}

/* "Save" on the Modified pill. The layout is ALREADY saved — built-ins are
   edited in place — so there is nothing to write here: this only records that
   the divergence from factory is deliberate, and the pill goes away. Editing
   the view again (columns or colors) clears the flag server-side and the pill
   comes back. */
async function ackViewOverride(name) {
  name = (name || STATE.activeViewName);
  if (!isBuiltinView(name) || !builtinIsModified(name)) return;
  try {
    const r = await fetch("/api/column-views/builtin-ack", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name, acked: true}),
    });
    if (r.ok) {
      const j = await r.json();
      STATE.builtinOverrides = j.builtin_overrides || STATE.builtinOverrides;
    }
  } catch (e) {}
  render();
}

/* Delete a saved custom preset. Reached from Settings > Column Presets (the
   column bar deliberately carries no destructive control). Falls back to
   whatever view the server names active when the deleted one was in use. */
async function deleteCustomView(name) {
  if (isBuiltinView(name)) return false;      // built-ins are reset, never deleted
  try {
    const r = await fetch(`/api/column-views/${encodeURIComponent(name)}`, {method: "DELETE"});
    if (!r.ok) return false;
    const j = await r.json();
    STATE.customViews = j.custom || {};
    STATE.builtinOverrides = j.builtin_overrides || STATE.builtinOverrides;
    if (STATE.activeViewName === name) STATE.activeViewName = j.active || "Default";
    render();
    return true;
  } catch (e) { return false; }
}

/* ----- Customize modal ----- */
let CV_MODAL_STATE = null;  // {selected: Set<key>, order: string[]}

function openColumnPicker() {
  const bg = document.getElementById("cv-modal-bg");
  const modal = document.getElementById("cv-modal");
  if (!bg || !modal) return;
  const activeKeys = currentActiveKeys();
  const activeSet = new Set(activeKeys);
  /* Build a working order: active keys first (in current order), then
     remaining registry keys appended at the end — then stable-sort the whole
     thing by category (COL_GROUP_ORDER) so the modal's section headers are
     contiguous rather than repeating/interleaved. This does change the
     column order that a bare "Save"/"Update" (with no manual reordering)
     would persist, from the view's original order to a group-bucketed one —
     an accepted, intentional side effect (grouped columns read better in the
     table too), not an oversight. */
  const remaining = COLS.map(c => c.key).filter(k => !activeSet.has(k));
  const combined = activeKeys.concat(remaining);
  const groupRank = (k) => {
    const idx = COL_GROUP_ORDER.indexOf(COL_GROUP[k]);
    return idx === -1 ? COL_GROUP_ORDER.length : idx;
  };
  const order = combined
    .map((k, i) => ({ k, i }))
    .sort((a, b) => (groupRank(a.k) - groupRank(b.k)) || (a.i - b.i))
    .map(x => x.k);
  CV_MODAL_STATE = {
    selected: new Set(activeKeys),
    order,
  };
  /* Every active view — built-in or custom — is editable in place: "Update
     <active>" (the primary action) saves the edits straight back onto the
     current view, no naming, no forced fork. "Save as new" is the secondary
     escape hatch for deliberately branching a copy. */
  const activeName = STATE.activeViewName;
  const isBuiltinActive = isBuiltinView(activeName);
  modal.innerHTML = `
    <h2>Customize Columns</h2>
    <div class="cv-modal-sub">Toggle which columns appear and drag to reorder. Color-coding controls apply immediately. Edits save straight to <b>${escapeHtml(activeName)}</b>${isBuiltinActive ? " (a built-in view — Reset restores its defaults)" : ""}.</div>
    <ul class="cv-list" id="cv-modal-list"></ul>
    <div class="cv-modal-foot">
      <input type="text" class="cv-name-input" id="cv-name-input" placeholder="New name (optional)" value="" />
      <button id="cv-modal-cancel">Cancel</button>
      <button id="cv-modal-save">Save as new</button>
      <button id="cv-modal-update" class="primary">Update "${escapeHtml(activeName)}"</button>
    </div>
  `;
  renderColumnPickerList();
  showOverlay(bg);
  document.getElementById("cv-modal-cancel").onclick = closeColumnPicker;
  bg.onclick = (e) => { if (e.target === bg) closeColumnPicker(); };
  document.getElementById("cv-modal-save").onclick = () => saveColumnPicker({asNew: true});
  const upd = document.getElementById("cv-modal-update");
  if (upd) upd.onclick = () => saveColumnPicker({asNew: false});
}

function closeColumnPicker() {
  const bg = document.getElementById("cv-modal-bg");
  if (hideOverlay(bg)) bg.hidden = true;
  CV_MODAL_STATE = null;
}

function buildHeatControl(key) {
  const c = COLS_BY_KEY[key];
  if (!c || !c.heat) return null; // no control for columns without a heat spec
  if (c.heat.kind === "div") {
    const sw = document.createElement("button");
    sw.type = "button";
    const mode = getHeatMode(key);
    sw.className = "cv-switch" + (mode === "on" ? " on" : "");
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", mode === "on" ? "true" : "false");
    sw.setAttribute("aria-label", "Color coding");
    sw.onclick = () => {
      const next = getHeatMode(key) === "on" ? "off" : "on";
      setHeatMode(key, next);
      sw.classList.toggle("on", next === "on");
      sw.setAttribute("aria-checked", next === "on" ? "true" : "false");
    };
    return sw;
  }
  if (c.heat.kind === "yo_dyn") {
    const seg = document.createElement("span"); seg.className = "cv-heat-seg";
    const current = getHeatMode(key);
    for (const [val, label] of [["off", "Off"], ["2c", "2C-Quantile"], ["quantile", "Quantile"], ["minmax", "Min-Max"]]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cv-seg-btn" + (current === val ? " active" : "");
      btn.textContent = label;
      btn.onclick = () => {
        setHeatMode(key, val);
        for (const sib of seg.children) sib.classList.remove("active");
        btn.classList.add("active");
      };
      seg.appendChild(btn);
    }
    return seg;
  }
  return null;
}

function renderColumnPickerList() {
  const ul = document.getElementById("cv-modal-list");
  if (!ul || !CV_MODAL_STATE) return;
  ul.innerHTML = "";
  let lastGroup = null;
  for (const key of CV_MODAL_STATE.order) {
    const c = COLS_BY_KEY[key];
    if (!c) continue;
    const group = COL_GROUP[key] || "Other";
    if (group !== lastGroup) {
      const hdr = document.createElement("li");
      hdr.className = "cv-group-header";
      hdr.textContent = group;
      ul.appendChild(hdr);
      lastGroup = group;
    }
    const li = document.createElement("li");
    li.draggable = true;
    li.dataset.key = key;
    const grip = document.createElement("span"); grip.className = "cv-grip"; grip.textContent = "⋮⋮";
    const cb = document.createElement("input"); cb.type = "checkbox";
    cb.checked = CV_MODAL_STATE.selected.has(key);
    cb.onchange = () => {
      if (cb.checked) CV_MODAL_STATE.selected.add(key);
      else CV_MODAL_STATE.selected.delete(key);
    };
    const lbl = document.createElement("span"); lbl.className = "cv-li-label";
    lbl.textContent = c.label || key[0].toUpperCase() + key.slice(1);
    const desc = document.createElement("span"); desc.className = "cv-li-desc";
    desc.textContent = COL_INFO_SHORT[key] || "";
    const spacer = document.createElement("span"); spacer.className = "cv-li-spacer";
    const slot = document.createElement("span"); slot.className = "cv-li-ctrl-slot";
    const ctrl = buildHeatControl(key);
    if (ctrl) slot.appendChild(ctrl);
    li.appendChild(grip); li.appendChild(cb); li.appendChild(lbl); li.appendChild(desc);
    li.appendChild(spacer); li.appendChild(slot);
    /* DnD */
    li.addEventListener("dragstart", (ev) => {
      li.classList.add("cv-li-drag");
      ev.dataTransfer.setData("text/plain", key);
      ev.dataTransfer.effectAllowed = "move";
    });
    li.addEventListener("dragend", () => li.classList.remove("cv-li-drag"));
    li.addEventListener("dragover", (ev) => { ev.preventDefault(); li.classList.add("cv-li-over"); });
    li.addEventListener("dragleave", () => li.classList.remove("cv-li-over"));
    li.addEventListener("drop", (ev) => {
      ev.preventDefault();
      li.classList.remove("cv-li-over");
      const fromKey = ev.dataTransfer.getData("text/plain");
      if (!fromKey || fromKey === key) return;
      const arr = CV_MODAL_STATE.order;
      const fromIdx = arr.indexOf(fromKey);
      const toIdx = arr.indexOf(key);
      if (fromIdx < 0 || toIdx < 0) return;
      arr.splice(fromIdx, 1);
      arr.splice(toIdx, 0, fromKey);
      renderColumnPickerList();
    });
    ul.appendChild(li);
  }
}

async function saveColumnPicker({asNew}) {
  if (!CV_MODAL_STATE) return;
  const cols = CV_MODAL_STATE.order.filter(k => CV_MODAL_STATE.selected.has(k));
  if (!cols.length) { alert("Select at least one column."); return; }
  if (!cols.includes("symbol")) {
    if (!confirm("This view doesn't include the Ticker column. Save anyway?")) return;
  }
  let name, heat;
  const inputVal = (document.getElementById("cv-name-input").value || "").trim();
  if (asNew) {
    name = inputVal;
    if (!name) { alert("Enter a name for the new view."); return; }
    if (isBuiltinView(name)) { alert(`"${name}" is a built-in name; pick another.`); return; }
    /* A brand-new custom view captures the full live color config (it has no
       factory to inherit from). */
    heat = getViewHeat(STATE.activeViewName);
  } else {
    name = STATE.activeViewName;
    /* Updating an existing view persists the column change while preserving
       the view's already-saved explicit color overrides (color controls apply
       immediately, so they're saved before this runs). */
    heat = isBuiltinView(name)
      ? ((STATE.builtinOverrides[name] || {}).heat || {})
      : ((STATE.customViews[name] || {}).heat || {});
  }
  try {
    const r = await fetch("/api/column-views", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({name, columns: cols, heat}),
    });
    if (!r.ok) { const j = await r.json().catch(()=>({})); alert(j.error || "Save failed."); return; }
    const j = await r.json();
    STATE.customViews = j.custom || STATE.customViews;
    STATE.builtinOverrides = j.builtin_overrides || STATE.builtinOverrides;
    closeColumnPicker();
    setActiveView(name);
  } catch (e) { alert("Save failed."); }
}

function wireColumnViewBar() {
  const cb = document.getElementById("cv-customize");
  if (cb && !cb._wired) { cb.onclick = openColumnPicker; cb._wired = true; }
  const fit = document.getElementById("cv-fit-toggle");
  if (fit && !fit._wired) { fit.onclick = toggleFitColumns; fit._wired = true; }
  // Both handlers take an optional view name, so they MUST be wrapped: a bare
  // `onclick = fn` hands the MouseEvent in as that first argument.
  const ds = document.getElementById("cv-dirty-save");
  if (ds && !ds._wired) { ds.onclick = () => ackViewOverride(); ds._wired = true; }
  const dr = document.getElementById("cv-dirty-reset");
  if (dr && !dr._wired) { dr.onclick = () => resetViewOverride(); dr._wired = true; }
}

/* ----- Header drag-and-drop reordering ----- */
function wireHeaderDnD(tr) {
  const ths = Array.from(tr.querySelectorAll("th"));
  for (const th of ths) {
    th.draggable = true;
    th.addEventListener("dragstart", (ev) => {
      th._dragStartX = ev.clientX;
      th.classList.add("cv-th-drag");
      ev.dataTransfer.setData("text/plain", th.dataset.colKey);
      ev.dataTransfer.effectAllowed = "move";
    });
    th.addEventListener("dragend", () => {
      th.classList.remove("cv-th-drag");
      /* Suppress the click that fires when a drag ends on the same th. */
      th._suppressClick = true;
      setTimeout(() => { th._suppressClick = false; }, 0);
    });
    th.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      th.classList.add("cv-th-over");
    });
    th.addEventListener("dragleave", () => th.classList.remove("cv-th-over"));
    th.addEventListener("drop", (ev) => {
      ev.preventDefault();
      th.classList.remove("cv-th-over");
      const fromKey = ev.dataTransfer.getData("text/plain");
      const toKey = th.dataset.colKey;
      if (!fromKey || !toKey || fromKey === toKey) return;
      reorderActiveColumns(fromKey, toKey);
    });
  }
}

function reorderActiveColumns(fromKey, toKey) {
  const cur = currentActiveKeys();
  const fromIdx = cur.indexOf(fromKey);
  const toIdx = cur.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return;
  cur.splice(fromIdx, 1);
  cur.splice(toIdx, 0, fromKey);
  const name = STATE.activeViewName;
  if (isBuiltinView(name)) {
    /* Built-in views are now editable in place: persist the new order as a
       per-view override immediately (preserving any explicit color overrides). */
    const ov = STATE.builtinOverrides[name] || {};
    ov.columns = cur;
    STATE.builtinOverrides[name] = ov;
    render();
    persistColumnView(name, cur, ov.heat || {});
  } else {
    /* Custom view: persist new order immediately. */
    if (STATE.customViews[name]) {
      STATE.customViews[name].columns = cur;
    }
    render();
    debouncedSaveCustom(name, cur, (STATE.customViews[name] || {}).heat || {});
  }
}


/* Sort menu removed — column-header click handles sorting. */

/* ===========================================================================
 * Render
 * --------------------------------------------------------------------------- */
function renderHeader(scale = 1) {
  const tr = $("#thead"); tr.innerHTML = "";
  const cols = getActiveColumns();
  for (const c of cols) {
    const th = document.createElement("th");
    th.textContent = c.label || "";
    const width = Math.round((c.w || 80) * scale);
    th.style.minWidth = width + "px";
    th.style.width = width + "px";
    th.dataset.colKey = c.key;
    if (c.align !== "right") th.classList.add(c.align);
    if (!c.sortable) th.classList.add("no-sort");
    if (c.sortable) {
      th.onclick = () => {
        /* Suppress click that fires at the end of a drag-reorder gesture. */
        if (th._suppressClick) { th._suppressClick = false; return; }
        if (SORT.key === c.key) SORT.dir *= -1;
        else { SORT.key = c.key; SORT.dir = defaultSortDirFor(c.key); }
        render();
      };
      if (SORT.key === c.key) {
        const a = document.createElement("span"); a.className = "arrow";
        a.textContent = SORT.dir > 0 ? "▲" : "▼"; th.appendChild(a);
      }
    }
    if (COL_INFO[c.key]) {
      th.setAttribute("data-tip", COL_INFO[c.key]);
      th.setAttribute("aria-label", (c.label || c.key) + ": " + COL_INFO[c.key]);
    }
    tr.appendChild(th);
  }
  wireHeaderDnD(tr);
}

const heatValue = (c) => c.sortValue || ((r) => r[c.key]);
function render() {
  tblPrepare();
  ensureSortKey();
  const cols = getActiveColumns();
  const scale = applyTableFitMode(cols);
  renderHeader(scale);
  renderColumnViewBar();
  renderTotalRows(cols);
  const tbody = $("#tbody"); tbody.innerHTML = "";
  if (!DATA.length) {
    tbody.innerHTML = `<tr><td colspan="${cols.length}" style="padding:30px; text-align:center; color:var(--muted);">Add companies above, then press <b>Refresh</b>.</td></tr>`;
    return;
  }
  let rows = DATA.slice();
  if (SORT.key) {
    const col = COLS_BY_KEY[SORT.key];
    const getter = col && col.sortValue ? col.sortValue : (r) => r[SORT.key];
    rows.sort((a, b) => {
      const av = getter(a), bv = getter(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * SORT.dir;
      return String(av).localeCompare(String(bv)) * SORT.dir;
    });
  }
  const theme = getTheme();
  const wo = wiOrigin();   // a what-if: the copy's names get the 4px jade bar, removed ones fade
  /* Per-column heat context, computed once per render across the live rows
     currently being shown — NOT a fixed clip range, so the ramp always
     reflects what's actually on screen right now. Mode ("off" / "2c" /
     "quantile" / "minmax") comes from the user's per-column preference
     (getHeatMode); ctx === null means "don't color this column at all" (Off,
     or a "div" column the user switched off), which the per-cell loop below
     skips. */
  const heatCtx = {};
  for (const c of cols) {
    if (!c.heat) continue;
    const mode = getHeatMode(c.key);
    if (mode === "off") { heatCtx[c.key] = null; continue; }
    if (c.heat.kind === "yo_dyn") {
      const vals = rows.map(heatValue(c)).filter(v => v != null && isFinite(v));
      if (vals.length < 2) { heatCtx[c.key] = null; continue; }
      const sorted = vals.slice().sort((a, b) => a - b);
      heatCtx[c.key] = (mode === "minmax")
        ? { mode: "minmax", lo: percentileOf(sorted, 0.1), hi: percentileOf(sorted, 0.9) }
        : { mode, sorted }; // "quantile" or "2c" — quintile-bucketed from the live rows
    } else {
      heatCtx[c.key] = {}; // "div" (on) — proceed as-is
    }
  }
  for (const r of rows) {
    const tr = document.createElement("tr");
    for (const c of cols) {
      const td = document.createElement("td");
      if (c.align === "left") td.classList.add("left");
      else if (c.align === "center") td.classList.add("center");
      if (c.td_cls) td.className = c.td_cls;
      let styles = "";
      const ctx = c.heat ? heatCtx[c.key] : undefined;
      if (c.heat && ctx !== null) styles += cellStyleHeat(c, heatValue(c)(r), theme, ctx);
      if (c.bg)   styles += c.bg(r);
      /* Mark cells that should follow the alt-row stripe (no heat / no custom bg). */
      if ((!c.heat || ctx === null) && !c.bg) td.classList.add("alt-stripe");
      if (styles) td.style.cssText = styles;
      if (r.error && c.key !== "symbol" && c.key !== "name" && c.key !== "logo") {
        td.innerHTML = c.key === "price"
          ? `<span style="color:var(--neg)">${escapeHtml(r.error)}</span>` : "";
      } else {
        td.innerHTML = c.render(r);
      }
      tr.appendChild(td);
    }
    if (wo) {
      const S = String(r.symbol || "").toUpperCase();
      if (wo.removed.has(S)) tr.classList.add("wi-gone");
      else if (wo.origin.has(S)) tr.classList.add("wi-o");
    }
    tr.onclick = () => openModal(r);
    tbody.appendChild(tr);
  }
  if (wo) renderConstituents();   // the pills read the same weights: removed names fade with their rows
}
