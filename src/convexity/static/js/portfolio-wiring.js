"use strict";

/* --- Analytics controls --- */
// Mode-pill clicks are wired per-pill inside renderModeBar() (the pills are
// <span data-mode>, dispatched through selectMode). No delegated handler here.
$("#pf-period-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-p]");
  if (!btn) return;
  STATE.period = btn.dataset.p;
  updatePeriodButtons();
  requestAnalytics();
});
function wireOverlayPill(id, stateKey) {
  const el = $(id);
  if (!el) return;
  const toggle = () => {
    STATE[stateKey] = !STATE[stateKey];
    el.dataset.on = STATE[stateKey] ? "1" : "0";
    el.setAttribute("aria-checked", STATE[stateKey] ? "true" : "false");
    renderAnalyticsBody();
  };
  el.addEventListener("click", (e) => {
    // Clicking the info icon shouldn't toggle the overlay.
    if (e.target.closest(".ovl-info")) return;
    toggle();
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); }
  });
  // Initial sync from STATE.
  el.dataset.on = STATE[stateKey] ? "1" : "0";
  el.setAttribute("aria-checked", STATE[stateKey] ? "true" : "false");
}
wireOverlayPill("#pf-show-bench", "showBench");
wireOverlayPill("#pf-show-ndx", "showNdx");
wireOverlayPill("#pf-show-sec", "showSec");
wireOverlayPill("#pf-show-dd", "showDd");
wireOverlayPill("#pf-show-vol", "showVol");

/* SMA pills live one level down (STATE.pfSma[n]) and persist to the same
   localStorage key the detail chart's toggles use, so turning SMA 50 on in one
   place doesn't leave the other disagreeing about what you asked for. */
function wireSmaPill(id, n) {
  const el = $(id);
  if (!el) return;
  const sync = () => {
    el.dataset.on = STATE.pfSma[n] ? "1" : "0";
    el.setAttribute("aria-checked", STATE.pfSma[n] ? "true" : "false");
  };
  const toggle = () => {
    STATE.pfSma[n] = !STATE.pfSma[n];
    writeChartSma(STATE.pfSma);
    sync();
    renderAnalyticsBody();
  };
  el.addEventListener("click", (e) => { if (e.target.closest(".ovl-info")) return; toggle(); });
  el.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); }
  });
  SMA_PILL_SYNCS.push(sync);
  sync();
}
for (const n of SMA_PERIODS) wireSmaPill(`#pf-show-sma${n}`, n);

/* --- Weights row, Weight Center and rebalance panel wiring --- */
$("#pf-wc-open").addEventListener("click", () => openWeightsPopup());
$("#wc-rebal").addEventListener("click", () => {
  const w = _normalizedDraft();
  if (!w) return toast("Weights must sum to a positive value.");
  const label = WC.edit ? (Object.keys(w).every(k => Math.abs((weightsForMode(modeId(WC.edit))[k] || 0) - w[k]) < 1e-6) ? WC.edit : `${WC.edit}, edited`) : "these weights";
  closeWeightsPopup();
  rbOpen(w, label);
});
$("#rb-close").addEventListener("click", rbClose);
$("#rb-done").addEventListener("click", rbClose);
$("#rb-copy").addEventListener("click", rbCopy);
$("#rb-bg").addEventListener("click", (e) => { if (e.target.id === "rb-bg") rbClose(); });
/* --- Weights popup wiring --- */
$("#pf-weights-bg").addEventListener("click", (e) => { if (e.target.id === "pf-weights-bg") closeWeightsPopup(); });
$("#pf-weights-close").addEventListener("click", closeWeightsPopup);
$("#pf-weights-cancel")?.addEventListener("click", closeWeightsPopup);  // Cancel was dropped in 1.28.6 (× and Esc close)
$("#pf-weights-equal").addEventListener("click", resetDraftToEqual);
$("#pf-weights-reset").addEventListener("click", resetDraftToCap);
$("#pf-weights-apply").addEventListener("click", applyWeightsDraft);
$("#pf-weights-save").addEventListener("click", savePresetClick);
$("#pf-weights-saveas").addEventListener("click", saveAsPresetClick);
$("#pf-weights-delete").addEventListener("click", deletePresetClick);
$("#pf-name-prompt-ok").addEventListener("click", _ipSubmit);
$("#pf-name-prompt-cancel").addEventListener("click", hideInlinePrompt);
$("#pf-name-prompt-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); _ipSubmit(); }
  else if (e.key === "Escape") { e.preventDefault(); hideInlinePrompt(); }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const ip = document.getElementById("pf-name-prompt");
  if (ip && ip.classList.contains("show")) { hideInlinePrompt(); return; }
  if ($("#rb-bg").classList.contains("show")) { rbClose(); return; }
  if ($("#pf-weights-bg").classList.contains("show")) closeWeightsPopup();
});
// Initial paint — empty until DATA is built but renders the Equal/Cap baseline.
