"use strict";

/* ---- σ/μ: the real-world price distribution (options_density.py) ----
 * Two toolbar toggles, both on when a window opens (owner, mockup v7):
 *   σ+μ  σ from the listed options, μ from the analysts (12M; 3M and no-target
 *        names fall back to the market's μ, and the footnote says so)
 *   σ    σ from the options, μ from the market (CAPM)
 *   μ    the analysts alone: a line per firm to its target, no randomness
 * The chart keeps its history on the left; a fixed-width future zone (its own
 * linear time) runs from Today to the real expiry, then the sideways density.
 * The paths are not GBM: each path's end is a stratified draw from the curve
 * drawn beside it (inverse CDF), and a Gaussian bridge in log price carries it
 * there on a cumulative-variance clock with a jump on each earnings date — so
 * the paths' end points ARE the density, by construction. Anything between
 * today and the expiry (the cone, touch chances) is that bridge model's, and
 * the footnote says the curve is a chance, never a prediction. */
const FC_ZONE = { hist: 0.58, pdf: 0.8, tagW: 12, steps: 96, paths: 1000, draw: 140 };
const FC_ANIM = { paths: 750, pdf: 300 };

function fcOn() { return DETAIL.showSigma || DETAIL.showMu; }

/* The payload for the window's symbol and horizon (a promise while it is
 * fetched). With no horizon: the shown one, then the other, so switching is
 * instant. One after the other, not together: the second reuses the option
 * chain the first downloaded (the server caches chains, unlocked). The
 * promise settles when the window can draw: the first horizon, or both when
 * the first is too thin and the window falls back to 3M. */
function ensureDensity(h) {
  if (!DETAIL.row || !fcOn()) return;
  if (!h) {
    const first = DETAIL.fcH, other = first === 365 ? 91 : 365;
    return Promise.resolve(ensureDensity(first)).then(() => {
      const next = ensureDensity(other);
      return DETAIL.fc[first]?.ok ? undefined : next;
    });
  }
  if (DETAIL.fc[h] || DETAIL.fcPending[h]) return DETAIL.fcPending[h];
  const seq = DETAIL.seq;
  // The mean is the server's model (capm.py): no beta is sent (1.29).
  const q = `symbol=${encodeURIComponent(DETAIL.row.symbol)}&h=${h}`;
  const mine = DETAIL.fcPending[h] = fetch("/api/density?" + q).then(r => r.json()).catch(() => ({ ok: false, reason: "error" })).then(d => {
    if (DETAIL.fcPending[h] === mine) delete DETAIL.fcPending[h];   // never leave a dead fetch "pending"
    if (DETAIL.seq !== seq) return;   // the window moved on
    DETAIL.fc[h] = d;
    if (d.ok) loadModelAux(d);   // the model card's charts (bill, premiums, beta pairs)
    // 12M is the default, but long chains are often too thin to trust their
    // tails (SPY and a US large cap today); then the window opens on 3M and says why.
    const was = DETAIL.fcH;
    if (DETAIL.fcAuto && DETAIL.fc[365] && !DETAIL.fc[365].ok && DETAIL.fc[91]?.ok) DETAIL.fcH = 91;
    // 12M landing under a 3M view redraws too: the inset's band reads it.
    if (DETAIL.data && (h === DETAIL.fcH || DETAIL.fcH !== was || (h === 365 && d.ok && DETAIL.fcH === 91))) renderChart();
  });
  return mine;
}

/* μ is on for every window unless the owner turned it off (prefs.json
 * dist_mu, saved by the toggle). It was opt-in before 1.29, when it meant the
 * analysts' targets; now it is the model price's α, a few percent at most. */
function fcMuDefault() { return APP_PREFS.dist_mu !== false; }

/* Which picture the toggles ask for. The mean is always the app's one model
 * (capm.py): `model` (μ on: CAPM + the analysts' α) or `capm` (μ off); under
 * Q the options' own curve, whose mean is the forward. σ off draws the model
 * path alone, no randomness. */
function fcMode(d) {
  const S = DETAIL.showSigma, M = DETAIL.showMu;
  if (!S && !M) return null;
  if (!S) return { kind: "mu" };
  if (d.measure === "Q" && d.curves.rn) return { kind: "sigma", curve: "rn", mu: "options" };
  return M && d.curves.model ? { kind: "sigma", curve: "model", mu: "model" } : { kind: "sigma", curve: "market", mu: "capm" };
}

/* The model at a horizon, for the window's toggle: μ and S0·e^(μ·t) at
 * `days` (default the expiry). One formula with the server's
 * capm.model_price, so the pill, the readout and the grid agree. */
function fcModelAt(d, days) {
  const m = d.model;
  if (!m) return null;
  const mu = DETAIL.showMu ? m.mu : m.mu_capm;
  const T = days == null ? d.T : days / 365;
  return { mu, price: d.s0 * Math.exp(mu * T), on: DETAIL.showMu };
}

function fcRng(seedStr) {
  let s = 2166136261;
  for (const ch of seedStr) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {   // mulberry32
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* The simulation for one (symbol, horizon, curve). Seeded, so a redraw is the
 * same picture; cached on DETAIL until the payload or the mode changes. */
function fcSimulate(d, mode) {
  const key = `${d.symbol}|${d.horizon}|${mode.kind}|${mode.curve || ""}|${d.measure}|${d.erp}|${d.kappa}|${d.model?.mu ?? ""}`;
  if (DETAIL.fcSim && DETAIL.fcSim.key === key) return DETAIL.fcSim;
  const sim = { key, d, mode, s0: d.s0, days: d.days, steps: FC_ZONE.steps };
  if (mode.kind === "mu") {
    DETAIL.fcSim = sim;
    return sim;
  }
  const c = d.curves[mode.curve];
  const x = c.x, n = x.length, dx = x[1] - x[0];
  const px = x.map(v => d.forward * Math.exp(v));
  let tot = 0; for (const v of c.p) tot += v * dx;
  const p = c.p.map(v => v / tot);
  const cdf = new Float64Array(n); let acc = 0;
  for (let i = 0; i < n; i++) { acc += p[i] * dx; cdf[i] = acc; }
  let m1 = 0, m2 = 0; for (let i = 0; i < n; i++) { m1 += p[i] * x[i] * dx; m2 += p[i] * x[i] * x[i] * dx; }
  const V = Math.max(m2 - m1 * m1, 1e-8);
  // Variance clock: diffusion plus the options' earnings jumps (capped so the
  // diffusion keeps at least a quarter of the variance).
  const ev = (d.earnings || []).filter(e => e.days > 0 && e.days < d.days);
  let jumps = ev.reduce((s, e) => s + e.var, 0);
  const jscale = jumps > 0.75 * V ? 0.75 * V / jumps : 1;
  jumps *= jscale;
  const sd = (V - jumps) / d.days, S = sim.steps;
  const v = new Float64Array(S + 1);
  for (let j = 1; j <= S; j++) {
    const a = d.days * (j - 1) / S, b = d.days * j / S;
    let dv = sd * (b - a);
    for (const e of ev) if (e.days > a && e.days <= b) dv += e.var * jscale;
    v[j] = v[j - 1] + dv;
  }
  const inv = (u) => {
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u * acc) lo = m + 1; else hi = m; }
    return px[lo];
  };
  const rnd = fcRng(key), gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const NP = FC_ZONE.paths, l0 = Math.log(d.s0), VT = v[S];
  const P = new Float64Array(NP * (S + 1)), X = new Float64Array(S + 1);
  // Stratified ends, then shuffled so the first `draw` paths are a fair sample.
  const order = Array.from({ length: NP }, (_, k) => k);
  for (let i = NP - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let r = 0; r < NP; r++) {
    const end = Math.log(inv((order[r] + 0.5) / NP));
    X[0] = 0;
    for (let j = 1; j <= S; j++) X[j] = X[j - 1] + gauss() * Math.sqrt(v[j] - v[j - 1]);
    for (let j = 0; j <= S; j++) P[r * (S + 1) + j] = l0 + X[j] - v[j] / VT * X[S] + v[j] / VT * (end - l0);
  }
  const cols = [];
  for (let j = 0; j <= S; j++) {
    const col = new Float64Array(NP);
    for (let r = 0; r < NP; r++) col[r] = P[r * (S + 1) + j];
    col.sort();
    cols.push(col);
  }
  let mean = 0; for (let i = 0; i < n; i++) mean += p[i] * px[i] * dx;
  // The mean path E[S_t]: the paths' average at each step, pinned so it ends
  // exactly on the curve's mean (the stratified ends leave a sliver of
  // sampling error; it is spread along the variance clock, so today stays
  // put). It replaced the median line, which ends at the curve's median and
  // so could never reach the analysts' diamond (2026-10-20).
  const meanPath = new Float64Array(S + 1);
  for (let j = 0; j <= S; j++) { let m = 0; for (let r = 0; r < NP; r++) m += Math.exp(P[r * (S + 1) + j]); meanPath[j] = m / NP; }
  const pin = mean / meanPath[S];
  for (let j = 0; j <= S; j++) meanPath[j] *= Math.pow(pin, v[j] / VT);
  // Density per unit price: the linear axis's honest shape (c.p is per log price).
  const pp = p.map((v, i) => v / px[i]);
  Object.assign(sim, { x, px, p, pp, cdf, total: acc, dx, V, v, P, cols, ev, mean, meanPath, method: c.method });
  DETAIL.fcSim = sim;
  return sim;
}

const fcQ = (col, q) => col[Math.min(col.length - 1, Math.max(0, Math.floor(q * col.length)))];
/* The curve's own quantile (the end date reads the curve, not the paths). */
function fcCurveQ(sim, q) {
  const t = q * sim.total;
  for (let i = 0; i < sim.cdf.length; i++) if (sim.cdf[i] >= t) return sim.px[i];
  return sim.px[sim.px.length - 1];
}
/* The curve's density per unit price at K (sim.pp), interpolated on its grid. */
function fcCurveAt(sim, K) {
  const px = sim.px;
  if (K <= px[0] || K >= px[px.length - 1]) return 0;
  let lo = 0, hi = px.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (px[m] <= K) lo = m; else hi = m; }
  return sim.pp[lo] + (sim.pp[hi] - sim.pp[lo]) * (K - px[lo]) / (px[hi] - px[lo]);
}
function fcCurveAbove(sim, K) {
  let s = 0; for (let i = 0; i < sim.px.length; i++) if (sim.px[i] >= K) s += sim.p[i] * sim.dx;
  return s / sim.total;
}
/* Chance of ending beyond K at step j, and of touching K first: the paths,
 * plus the Brownian-bridge crossing chance between steps (without it the
 * touches between steps are missed and the chance comes out too low). */
function fcStats(sim, K, j) {
  const S = sim.steps, NP = FC_ZONE.paths, lk = Math.log(K), up = K >= sim.s0, P = sim.P, v = sim.v;
  let beyond = 0, touch = 0;
  for (let r = 0; r < NP; r++) {
    const o = r * (S + 1);
    if (up ? P[o + j] >= lk : P[o + j] <= lk) beyond++;
    let surv = 1, hit = false;
    for (let i = 1; i <= j; i++) {
      const a = P[o + i - 1], b = P[o + i];
      if (up ? b >= lk : b <= lk) { hit = true; break; }
      surv *= 1 - Math.exp(-2 * (lk - a) * (lk - b) / Math.max(v[i] - v[i - 1], 1e-12));
    }
    touch += hit ? 1 : 1 - surv;
  }
  return { up, beyond: beyond / NP, touch: touch / NP };
}


/* The Street's reference (1.29): the firms' mean 12-month target in the
 * window's currency (targets are in the chain's), drawn at its own date as a
 * hollow diamond. It is not a forecast and nothing moves it to the expiry:
 * the model price is the window's one expected value. */
function fcMarks(d) {
  const a = d.analysts;
  if (!a || !(a.mean ?? a.consensus)) return null;
  const k = d.ratio;
  return {
    mean: (a.mean ?? a.consensus) * k, n: a.n || (a.firms || []).length || null,
    low12: a.low != null ? a.low * k : null, high12: a.high != null ? a.high * k : null,
  };
}

/* The y range the forecast needs (owner's rule "B · Balanced", 2026-10-18):
 * the window's history ∪ the end curve's 5%..95%, i.e. the fan's 90% band.
 * History drives the axis, so every range tab rescales; the curve's tails past
 * the frame are clipped and fcDraw labels the mass that lies beyond. (It was
 * 3%..97%, which on a 12M curve set both limits: 1Y and 5Y looked identical.)
 * The analysts' low..high, when shown, is in too: a High past the 95% point
 * was drawn off the plot. */
function fcYRange(lo, hi) {
  const d = DETAIL.fc[DETAIL.fcH];
  if (!d || !d.ok) return [lo, hi];
  const mode = fcMode(d);
  if (!mode) return [lo, hi];
  const mk = fcMarks(d), street12 = d.horizon === 365 && mk ? mk.mean : null;
  if (mode.kind === "mu") {
    const m = fcModelAt(d);
    lo = Math.min(lo, d.s0, m ? m.price : Infinity); hi = Math.max(hi, d.s0, m ? m.price : -Infinity, street12 ?? -Infinity);
    return [lo, hi];
  }
  const sim = fcSimulate(d, mode);
  lo = Math.min(lo, fcCurveQ(sim, 0.05));
  // The Street's 12-month mark only on 12M: 3M puts the year in the inset,
  // and an axis stretched to a level nothing on the plot reaches squashed the fan.
  hi = Math.max(hi, fcCurveQ(sim, 0.95), street12 ?? -Infinity);
  return [lo, hi];
}

const fcPctTxt = (p) => (p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);

/* Headroom over the price for the E/D flag lanes (EV_LANE: E at +3, D at +22,
   17 px each), so a flag never sits on the line. */
const FC_LANE = 42;

/* Eases the y-domain from the last one drawn to the new one over ~280 ms,
 * redrawing the finished chart each frame (fcPlay keys on symbol/horizon/
 * mode, so a frame never restarts the animation). A frame slower than 12 ms
 * snaps to the end instead; reduced motion and a new window never tween. */
function fcTweenDomain(lo, hi) {
  const tw = DETAIL.yTw, sym = DETAIL.row && DETAIL.row.symbol;
  if (tw && tw.frame) return [tw.cur.lo, tw.cur.hi];
  const near = (a, b) => (Math.abs(a.lo - b.lo) + Math.abs(a.hi - b.hi)) / Math.max(b.hi - b.lo, 1e-9) < 0.005;
  if (tw && near(tw.to, { lo, hi })) return [tw.cur.lo, tw.cur.hi];
  const prev = DETAIL.yDom;
  DETAIL.yDom = { lo, hi, sym };
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!prev || prev.sym !== sym || reduce || near(prev, { lo, hi })) {
    if (tw) { cancelAnimationFrame(tw.raf); DETAIL.yTw = null; }
    return [lo, hi];
  }
  if (tw) cancelAnimationFrame(tw.raf);
  const from = tw ? tw.cur : prev, to = { lo, hi }, t0 = performance.now();
  const T = { from, to, cur: from, frame: false, raf: 0 };
  DETAIL.yTw = T;
  const mix = (a, b, e) => a + (b - a) * e;
  const step = (now) => {
    if (DETAIL.yTw !== T || !$("#m-chart")) return;
    const k = Math.min(1, (now - t0) / 280), e = 1 - Math.pow(1 - k, 3);
    if (k >= 1) { DETAIL.yTw = null; renderChart(); return; }
    T.cur = { lo: mix(from.lo, to.lo, e), hi: mix(from.hi, to.hi, e) };
    const s0 = performance.now();
    T.frame = true; renderChart(); T.frame = false;
    if (performance.now() - s0 > 12) { DETAIL.yTw = null; renderChart(); return; }
    T.raf = requestAnimationFrame(step);
  };
  T.raf = requestAnimationFrame(step);
  return [from.lo, from.hi];
}

/* The date `days` into the zone. `d.days` counts from the options' session
 * (Friday's close on a weekend), so the zone is anchored on the expiry and
 * counted back, not on today: the hover read "19 Sep" under an axis saying
 * "17 Sep" (2026-10-23). Without a payload, from today. */
function fcDateAt(days, d) {
  if (d && d.expiry && isFinite(d.days)) {
    const t = new Date(d.expiry + "T12:00:00"); t.setDate(t.getDate() - Math.round(d.days - days));
    return t;
  }
  const t = new Date(); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() + Math.round(days));
  return t;
}
const FC_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fcFmtDate = (t) => `${t.getDate()} ${FC_MON[t.getMonth()]} ${t.getFullYear()}`;

const fcHLabel = (h) => (h === 365 ? "12M" : "3M");
/* "17 Oct 27": the date under the density, after the bold horizon. */
const fcFmtShort = (t) => `${t.getDate()} ${FC_MON[t.getMonth()]} ${String(t.getFullYear()).slice(2)}`;

/* Mounts the forecast layer over the chart (called by renderChart). */
function mountForecast(wrap, g) {
  const d = DETAIL.fc[DETAIL.fcH];
  const f = g.fc;
  const mk = (h) => `<button data-fc-h="${h}" class="${DETAIL.fcH === h ? "on" : ""}">${fcHLabel(h)}</button>`;
  wrap.insertAdjacentHTML("beforeend", `
    <canvas class="m-fc-cv" id="m-fc-cv" style="left:${f.xT - f.ox}px;width:${g.W - f.xT + f.ox}px;height:${g.H}px"></canvas>
    <div class="m-fc-hit" id="m-fc-hit" style="left:${f.xT}px;top:${g.padT}px;width:${g.W - f.xT}px;height:${g.chartH}px"></div>
    <div class="m-fc-ctl"><span class="m-fc-seg" id="m-fc-h">${mk(91)}${mk(365)}</span></div>
    <div class="m-fc-tt" id="m-fc-tt"></div>`);
  const cv = $("#m-fc-cv"), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round((g.W - f.xT + f.ox) * dpr); cv.height = Math.round(g.H * dpr);
  $("#m-fc-h").addEventListener("click", (e) => {
    const b = e.target.closest("[data-fc-h]"); if (!b) return;
    const h = +b.dataset.fcH; if (h === DETAIL.fcH) return;
    DETAIL.fcH = h; DETAIL.fcAuto = false; ensureDensity(h); renderChart();
  });
  const hit = $("#m-fc-hit");
  hit.addEventListener("mousemove", (e) => {
    const r = hit.getBoundingClientRect();
    fcHover(f.xT + (e.clientX - r.left) * ((g.W - f.xT) / r.width), g.padT + (e.clientY - r.top));
  });
  hit.addEventListener("mouseleave", () => { DETAIL.fcHov = null; $("#m-fc-tt").classList.remove("show"); fcDraw(); });
  DETAIL.fcHov = null;
  mountFcInset(wrap, g);
  if (d && d.ok && fcMode(d)) fcPlay(); else fcDraw();
}

/* The year ahead, to scale (owner's pick "1C", 2026-10-23): on 3M the zone
 * spans one quarter, so the 12-month target cannot be placed at its own date
 * without bending the time axis. A small inset in the history area draws the
 * whole year on a true clock instead: the model (S0·e^(μt), through the main
 * chart's model price to its 12-month value), the Street's 12-month target as
 * a hollow reference, and the 12M curve's 90% band when that payload is loaded. Its own canvas: the forecast
 * canvas starts at the zone. It sits in whichever free corner of the history
 * the price crosses least, below the event-flag lanes. */
function mountFcInset(wrap, g) {
  const d = DETAIL.fc[DETAIL.fcH], f = g.fc;
  if (!d || !d.ok || d.horizon === 365) return;
  const mode = fcMode(d), mk = fcMarks(d);
  // The model's year needs no targets; the Street's line is drawn when there are some.
  if (!mode || (!mk && !d.model) || (!mk && mode.mu === "options")) return;
  const iw = Math.min(310, Math.round((f.xT - g.padL) * 0.55)), ih = 136;
  if (iw < 220 || g.chartH < ih + FC_LANE + 40) return;
  // The corner the price line crosses least.
  const L = g.padL + 10, R = f.xT - 14 - iw, T = g.padT + FC_LANE + 4, B = g.padT + g.chartH - ih - 8;
  const pts = (g.stock || []).map(([t, v]) => [g.xScale(t), g.yScale(v)]);
  const hits = (x, y) => pts.filter(([px, py]) => px >= x - 6 && px <= x + iw + 6 && py >= y - 6 && py <= y + ih + 6).length;
  const [x0, y0] = [[L, T], [R, T], [L, B], [R, B]].map(c => [c, hits(...c)]).sort((a, b) => a[1] - b[1])[0][0];
  wrap.insertAdjacentHTML("beforeend", `<canvas class="m-fc-in" id="m-fc-in" style="left:${x0}px;top:${y0}px;width:${iw}px;height:${ih}px"
    role="img" aria-label="The year ahead to scale: the model price to 12 months and the Street's 12-month target"></canvas>`);
  fcDrawInset($("#m-fc-in"), iw, ih, d, mode, mk);
}

function fcDrawInset(cv, W, H, d, mode, mk) {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const ctx = cv.getContext("2d"); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement), cvar = (k) => css.getPropertyValue(k).trim();
  const col = { text: cvar("--text"), muted: cvar("--muted"), acc: cvar("--accent-rgb"), accent: cvar("--accent"),
    amber: cvar("--amber"), bg: cvar("--bg-canvas") };
  const font = (w, s) => `${w} ${s}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const ccy = DETAIL.data.currency, s0 = d.s0, d3 = d.days, YR = 365;
  // The model on a true clock: S0·e^(μt), through the main chart's model
  // price at the expiry to its 12-month value, and the 12M payload's curve
  // (the same μ) for the 90% band. Risk-neutral has no model line.
  const mdl = mode.kind === "sigma" && mode.mu === "options" ? null : fcModelAt(d);
  const m12 = mdl ? s0 * Math.exp(mdl.mu) : null, m3 = mdl ? mdl.price : null;
  const d12 = DETAIL.fc[365];
  let band = null;
  if (d12 && d12.ok && mdl && d12.measure !== "Q") {
    const c = d12.curves[mdl.on ? "model" : "market"];
    if (c && c.x && c.p) {
      const dx = c.x[1] - c.x[0], tot = c.p.reduce((a, v) => a + v * dx, 0);
      const q = (u) => { let a = 0; for (let i = 0; i < c.x.length; i++) { a += c.p[i] * dx / tot; if (a >= u) return d12.forward * Math.exp(c.x[i]); } return d12.forward * Math.exp(c.x[c.x.length - 1]); };
      band = { lo: q(0.05), mid: q(0.5), hi: q(0.95), days: d12.days };
    }
  }
  const vals = [s0, ...(mk ? [mk.mean] : []), ...(m12 ? [m12] : []), ...(band ? [band.lo, band.hi] : [])];
  const lo = Math.log(Math.min(...vals)), hi = Math.log(Math.max(...vals)), padY = (hi - lo) * 0.12 || 0.05;
  const px0 = 14, px1 = W - 48, py0 = 30, py1 = H - 22;   // a label column right of 12M
  const X = (days) => px0 + (px1 - px0) * days / YR;
  const Y = (v) => py1 - (Math.log(v) - lo + padY) / (hi - lo + 2 * padY) * (py1 - py0);

  ctx.fillStyle = col.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = `rgba(${col.acc},0.13)`; ctx.fillRect(px0, py0 - 4, X(d3) - px0, py1 - py0 + 8);
  ctx.font = font(600, 10.5); ctx.fillStyle = col.accent; ctx.fillText("this chart", px0 + 4, py0 + 8);
  if (band) {
    const lb = (t, side) => Math.log(s0) + t * (Math.log(band.mid) - Math.log(s0)) + Math.sqrt(t) * (Math.log(side) - Math.log(band.mid));
    ctx.fillStyle = `rgba(${col.acc},0.16)`; ctx.beginPath();
    for (let k = 0; k <= 40; k++) { const t = k / 40; ctx.lineTo(X(t * band.days), Y(Math.exp(lb(t, band.hi)))); }
    for (let k = 40; k >= 0; k--) { const t = k / 40; ctx.lineTo(X(t * band.days), Y(Math.exp(lb(t, band.lo)))); }
    ctx.fill();
    ctx.font = font(500, 10); ctx.fillStyle = col.muted; ctx.textAlign = "left";
    ctx.fillText("90%", X(band.days) + 6, Y(band.lo) + 3);
  }
  const line = (f, stroke, dash, lw) => {
    ctx.strokeStyle = stroke; ctx.setLineDash(dash); ctx.lineWidth = lw; ctx.beginPath();
    for (let k = 0; k <= 60; k++) { const t = YR * k / 60, v = f(t); k ? ctx.lineTo(X(t), Y(v)) : ctx.moveTo(X(t), Y(v)); }
    ctx.stroke(); ctx.setLineDash([]);
  };
  // The Street: a straight pace to its 12-month mean, a reference (hollow).
  if (mk) line((t) => s0 * Math.pow(mk.mean / s0, t / YR), col.amber, [2, 3], 1.5);
  if (m12 != null) line((t) => s0 * Math.exp(mdl.mu * t / 365), col.text, [5, 3], 1.5);
  ctx.fillStyle = col.text; ctx.beginPath(); ctx.arc(px0, Y(s0), 2.5, 0, 7); ctx.fill();
  if (m12 != null) {
    ctx.beginPath(); ctx.arc(X(d3), Y(m3), 2.8, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(px1, Y(m12), 3.2, 0, 7); ctx.fill();
  }
  if (mk) {
    ctx.beginPath(); ctx.moveTo(px1, Y(mk.mean) - 5); ctx.lineTo(px1 + 5, Y(mk.mean)); ctx.lineTo(px1, Y(mk.mean) + 5); ctx.lineTo(px1 - 5, Y(mk.mean)); ctx.closePath();
    ctx.lineWidth = 1.6; ctx.fillStyle = col.bg; ctx.strokeStyle = col.amber; ctx.fill(); ctx.stroke();
  }
  // End labels in the column right of the 12M mark, kept 12 px apart.
  const short = (v) => fmtMoney(v, ccy).replace(/\.\d+$/, "");
  const ends = [...(mk ? [[Y(mk.mean), short(mk.mean), col.amber]] : []), ...(m12 != null ? [[Y(m12), short(m12), col.text]] : [])].sort((a, b) => a[0] - b[0]);
  if (ends.length === 2 && ends[1][0] - ends[0][0] < 12) { const m = (ends[0][0] + ends[1][0]) / 2; ends[0][0] = m - 6; ends[1][0] = m + 6; }
  ctx.font = font(600, 10.5); ctx.textAlign = "left";
  for (const [yy, t, c] of ends) { ctx.fillStyle = c; ctx.fillText(t, px1 + 9, yy + 4); }
  // Title, legend, and the clock.
  ctx.font = font(600, 11.5); ctx.fillStyle = col.text; ctx.fillText("The year ahead, to scale", 10, 17);
  ctx.font = font(500, 10.5);
  let lx = W - 10;
  const leg = [...(mk ? [["Street", col.amber, [2, 3]]] : []), ...(m12 != null ? [["Model", col.text, [5, 3]]] : [])];
  for (const [t, c, dash] of leg.reverse()) {
    const tw = ctx.measureText(t).width; lx -= tw;
    ctx.fillStyle = c; ctx.fillText(t, lx, 17);
    ctx.strokeStyle = c; ctx.lineWidth = 1.4; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(lx - 22, 13); ctx.lineTo(lx - 4, 13); ctx.stroke(); ctx.setLineDash([]);
    lx -= 32;
  }
  ctx.font = font(500, 10); ctx.fillStyle = col.muted;
  [["Today", 0], ["3M", 91], ["6M", 182], ["9M", 274], ["12M", YR]].forEach(([t, dd]) => {
    ctx.textAlign = dd === 0 ? "left" : "center"; ctx.fillText(t, X(dd), H - 7);
  });
  ctx.textAlign = "left";
}

/* Animate when the picture is new (open, horizon, toggles, settings);
 * otherwise (a resize, a range tab) draw the finished state at once. */
function fcPlay() {
  const d = DETAIL.fc[DETAIL.fcH];
  const mode = d && d.ok ? fcMode(d) : null;
  const key = mode ? `${d.symbol}|${d.horizon}|${mode.kind}|${mode.curve || ""}|${d.measure}|${d.erp}|${d.kappa}|${DETAIL.showMu}` : null;
  cancelAnimationFrame(DETAIL.fcRaf || 0);
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!key || key === DETAIL.fcAnimKey || reduce) { DETAIL.fcAnimKey = key; DETAIL.fcT = 2; fcDraw(); return; }
  DETAIL.fcAnimKey = key;
  const t0 = performance.now();
  const step = (now) => {
    const dt = now - t0;
    DETAIL.fcT = dt < FC_ANIM.paths ? dt / FC_ANIM.paths : 1 + Math.min(1, (dt - FC_ANIM.paths) / FC_ANIM.pdf);
    fcDraw();
    if (DETAIL.fcT < 2 && $("#m-fc-cv")) DETAIL.fcRaf = requestAnimationFrame(step);
  };
  DETAIL.fcRaf = requestAnimationFrame(step);
}

function fcRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function fcDraw() {
  const cv = $("#m-fc-cv"), g = DETAIL.geom;
  if (!cv || !g || !g.fc) return;
  const f = g.fc, ctx = cv.getContext("2d"), dpr = cv.width / (g.W - f.xT + f.ox);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(f.ox - f.xT, 0);         // draw in chart coordinates
  ctx.clearRect(f.xT - f.ox, 0, g.W, g.H);
  const css = getComputedStyle(document.documentElement), cvar = (k) => css.getPropertyValue(k).trim();
  const col = { text: cvar("--text"), muted: cvar("--muted"), border: cvar("--border"), bg: cvar("--bg-canvas"),
    acc: cvar("--accent-rgb"), pos: cvar("--pos"), neg: cvar("--neg"), posRgb: cvar("--pos-rgb"), negRgb: cvar("--neg-rgb"),
    amber: cvar("--amber"), amberRgb: cvar("--amber-rgb"), onAmber: cvar("--on-amber") };
  const font = (w, s) => `${w} ${s}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const top = g.padT, bot = g.padT + g.chartH, y = g.yScale, { xT, xH, xR } = f;
  const d = DETAIL.fc[DETAIL.fcH];
  const mode = d && d.ok ? fcMode(d) : null;

  // The zone, Today's rule, the axis labels.
  ctx.fillStyle = `rgba(${col.acc},0.04)`; ctx.fillRect(xT, top, xR - xT, bot - top);
  ctx.strokeStyle = col.border; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(xT, top); ctx.lineTo(xT, bot); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = col.text; ctx.font = font(600, 12); ctx.textAlign = "center";
  ctx.fillText("Today", xT, g.H - 7);
  ctx.textAlign = "left";
  if (d && d.expiry) {
    const hl = fcHLabel(d.horizon), rest = `  ·  ${fcFmtShort(new Date(d.expiry + "T12:00:00"))}`;
    ctx.font = font(700, 12); const w1 = ctx.measureText(hl).width;
    ctx.font = font(400, 12); const w2 = ctx.measureText(rest).width;
    const x0 = Math.min(xH - (w1 + w2) / 2, xR - w1 - w2 - 4);
    ctx.font = font(700, 12); ctx.fillText(hl, x0, g.H - 7);
    ctx.font = font(400, 12); ctx.fillStyle = col.muted; ctx.fillText(rest, x0 + w1, g.H - 7);
  }

  const note = (msg) => {
    ctx.fillStyle = col.muted; ctx.font = font(500, 14); ctx.textAlign = "center";
    ctx.fillText(msg, (xT + xR) / 2, (top + bot) / 2); ctx.textAlign = "left";
  };
  if (!d) { note("Pricing the options…"); return; }
  if (!d.ok) {
    note(d.reason === "no_options" ? "No listed options"
      : d.reason === "no_expiry" ? `No options expiry near ${d.horizon === 365 ? "12" : "3"} months`
      : d.reason === "thin" ? `Thin options data${d.quality ? ` (${d.quality.quotes} quotes${d.quality.why ? ", " + d.quality.why : ""})` : ""}`
      : "Couldn't price the options. Try again later.");
    return;
  }
  if (!mode) return;

  const t = DETAIL.fcT ?? 2, S = FC_ZONE.steps, n = Math.floor(Math.min(1, t) * S);
  const X = (j) => xT + (xH - xT) * j / S;
  const grow = t >= 1 ? 1 - Math.pow(1 - Math.min(1, t - 1), 3) : 0;
  const mk = fcMarks(d);
  ctx.save(); ctx.beginPath(); ctx.rect(xT, top - 1, g.W - xT, bot - top + 2); ctx.clip();

  if (mode.kind === "mu") {
    // σ off: the model path alone, today to the model price, no randomness.
    const m = fcModelAt(d);
    if (!m) { ctx.restore(); note("No model price"); return; }
    ctx.strokeStyle = col.text; ctx.lineWidth = 1.8; ctx.setLineDash([6, 4]); ctx.beginPath();
    for (let j = 0; j <= n; j++) ctx.lineTo(X(j), y(d.s0 * Math.exp(m.mu * d.T * j / S)));
    ctx.stroke(); ctx.setLineDash([]);
  } else {
    const sim = fcSimulate(d, mode);
    (sim.ev || []).forEach((e) => {
      const xe = xT + (xH - xT) * e.days / d.days;
      ctx.strokeStyle = col.border; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(xe, top + 18); ctx.lineTo(xe, bot); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = font(700, 11); ctx.fillStyle = e.estimated ? col.muted : col.text; ctx.globalAlpha = e.estimated ? 0.6 : 1;
      ctx.fillText("E", xe - 3.5, top + 13); ctx.globalAlpha = 1;
    });
    // The strip's hovered cell (renderFcReadouts): [from, to] in price, null
    // = the edge. It spotlights the paths that end there and that slice of
    // the curve (option A, owner 2026-10-30).
    const hb = DETAIL.fcBand;
    const bands = {
      "50": [fcCurveQ(sim, 0.25), fcCurveQ(sim, 0.75), col.acc],
      "90": [fcCurveQ(sim, 0.05), fcCurveQ(sim, 0.95), col.acc],
      "20": [null, d.s0 * 0.8, col.negRgb],
      up: [d.s0, null, col.posRgb],
      p20: [d.s0 * 1.2, null, col.posRgb],
      cons: mk ? [mk.mean, null, col.amberRgb] : null,
    };
    const bd = hb && bands[hb];
    if (n > 0) {
      const band = (a, b, al) => {
        ctx.fillStyle = `rgba(${col.acc},${al})`; ctx.beginPath();
        for (let j = 0; j <= n; j++) ctx.lineTo(X(j), y(Math.exp(fcQ(sim.cols[j], a))));
        for (let j = n; j >= 0; j--) ctx.lineTo(X(j), y(Math.exp(fcQ(sim.cols[j], b))));
        ctx.fill();
      };
      if (!bd) { band(0.05, 0.95, 0.06); band(0.25, 0.75, 0.09); }
      const path = (r) => {
        const o = r * (S + 1); ctx.beginPath();
        for (let j = 0; j <= n; j++) { const yy = y(Math.exp(sim.P[o + j])); j ? ctx.lineTo(X(j), yy) : ctx.moveTo(X(j), yy); }
        ctx.stroke();
      };
      ctx.lineWidth = 0.8;
      if (!bd) {
        ctx.strokeStyle = `rgba(${col.acc},0.16)`;
        for (let r = 0; r < FC_ZONE.draw; r++) path(r);
      } else {
        // Paths ending in the band in its colour, the rest a faint grey. On
        // the −20% band, a path that traded there and recovered shows faintly
        // (the readout's "at some point").
        const [a, b, rgb] = bd, la = a == null ? -Infinity : Math.log(a), lb = b == null ? Infinity : Math.log(b);
        const kind = new Uint8Array(FC_ZONE.draw);
        for (let r = 0; r < FC_ZONE.draw; r++) {
          const o = r * (S + 1), e = sim.P[o + S];
          if (e >= la && e <= lb) kind[r] = 2;
          else if (hb === "20") { for (let j = 1; j < S; j++) if (sim.P[o + j] <= lb) { kind[r] = 1; break; } }
        }
        ctx.strokeStyle = col.muted; ctx.globalAlpha = 0.09;
        for (let r = 0; r < FC_ZONE.draw; r++) if (!kind[r]) path(r);
        ctx.strokeStyle = `rgb(${rgb})`; ctx.globalAlpha = 0.22;
        for (let r = 0; r < FC_ZONE.draw; r++) if (kind[r] === 1) path(r);
        ctx.globalAlpha = 0.5;
        for (let r = 0; r < FC_ZONE.draw; r++) if (kind[r] === 2) path(r);
        ctx.globalAlpha = 1;
      }
      // The mean path, today → the curve's mean (with μ on at 100% trust,
      // the analysts' target at expiry: the solid diamond it lands on).
      const hiM = DETAIL.fcBand === "mean";
      ctx.strokeStyle = col.text; ctx.globalAlpha = hiM ? 1 : bd ? 0.35 : 0.85; ctx.lineWidth = hiM ? 2.2 : 1.6; ctx.setLineDash([6, 4]); ctx.beginPath();
      for (let j = 0; j <= n; j++) ctx.lineTo(X(j), y(sim.meanPath[j]));
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    if (grow > 0) {
      const Wd = xR - xH - 6;
      let mx = 0; for (const v of sim.pp) if (v > mx) mx = v;
      // Density per unit price: the shape a linear axis shows honestly (its
      // right skew is real: a price can rise more than it can fall).
      const curve = (fill, stroke) => {
        ctx.beginPath(); ctx.moveTo(xH, bot);
        for (let i = 0; i < sim.px.length; i++) ctx.lineTo(xH + sim.pp[i] / mx * Wd * grow, y(sim.px[i]));
        ctx.lineTo(xH, top); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = 1.8;
        ctx.setLineDash(mode.curve === "rn" ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
      };
      const ys0 = y(d.s0);
      if (!bd) {
        ctx.save(); ctx.beginPath(); ctx.rect(xH, top, Wd + 8, ys0 - top); ctx.clip(); curve(`rgba(${col.posRgb},0.2)`, col.pos); ctx.restore();
        ctx.save(); ctx.beginPath(); ctx.rect(xH, ys0, Wd + 8, bot - ys0); ctx.clip(); curve(`rgba(${col.negRgb},0.2)`, col.neg); ctx.restore();
      } else {
        // The band's slice in its colour, the rest of the curve neutral, and
        // its levels drawn only from the spine to the curve.
        const [a, b, rgb] = bd;
        ctx.globalAlpha = 0.1; curve(col.muted, "transparent");
        ctx.globalAlpha = 0.5; curve("transparent", col.muted); ctx.globalAlpha = 1;
        // Clamped to the plot: a level past the axis (a -20% below a calm
        // 3M range) painted over the volume and date rows.
        const cl = (v) => Math.min(bot, Math.max(top, v));
        const yt = b == null ? top : cl(y(b)), yb = a == null ? bot : cl(y(a));
        if (yb > yt) {
          ctx.save(); ctx.beginPath(); ctx.rect(xH, yt, Wd + 8, yb - yt); ctx.clip(); curve(`rgba(${rgb},0.42)`, `rgb(${rgb})`); ctx.restore();
          ctx.strokeStyle = `rgb(${rgb})`; ctx.lineWidth = 1.2; ctx.beginPath();
          for (const v of [a, b]) {
            if (v == null) continue;
            const yy = y(v);
            if (yy < top || yy > bot) continue;
            ctx.moveTo(xH, yy); ctx.lineTo(xH + fcCurveAt(sim, v) / mx * Wd * grow, yy);
          }
          ctx.stroke();
        }
      }
      // The axis shows the fan's 90% band (fcYRange), so the tails run past
      // the frame: say how much of the curve lies beyond each edge. The left
      // of the density's top is free (the 3M | 12M pill sits on the right).
      const above = fcCurveAbove(sim, f.hi), below = 1 - fcCurveAbove(sim, f.lo);
      ctx.globalAlpha = grow; ctx.font = font(600, 11); ctx.textAlign = "left";
      if (above > 0.005) { ctx.fillStyle = col.pos; ctx.fillText(`▲ ${fcPctTxt(above)} above`, xH + 6, top + 14); }
      if (below > 0.005) { ctx.fillStyle = col.neg; ctx.fillText(`▼ ${fcPctTxt(below)} below`, xH + 6, bot - 6); }
      ctx.globalAlpha = 1;
    }
  }
  ctx.strokeStyle = col.border; ctx.beginPath(); ctx.moveTo(xH, top); ctx.lineTo(xH, bot); ctx.stroke();

  // The Street's reference (1.29): on 12M a hollow amber diamond at the
  // 12-month mean target's own date (just past the spine), labelled as what it
  // is, not a forecast. 3M puts the year in the inset (fcDrawInset). The old
  // solid "At expiry" diamond, low/high bar and pace line are gone: the model
  // price is the window's one expected value.
  const long = d.horizon === 365;
  if (mk && long && grow > 0) {
    const ym = y(mk.mean), x12 = Math.min(xR - 12, Math.max(xT + 12, xT + (xH - xT) * 365 / d.days));
    const hiT = DETAIL.fcBand === "cons";
    // One label line (key quiet, price bold) right-aligned on the spine, and
    // a dotted hairline leading to the diamond (option A, owner 2026-10-30).
    const ccy = DETAIL.data.currency, yl = Math.min(bot - 20, Math.max(top + 14, ym));
    const lr = Math.min(xH, x12 - 9) - 10;   // the label's right edge, clear of the diamond
    ctx.globalAlpha = grow;
    if (x12 - 8 > lr + 4) {
      ctx.strokeStyle = `rgba(${col.amberRgb},0.55)`; ctx.lineWidth = 1; ctx.setLineDash([1, 3]);
      ctx.beginPath(); ctx.moveTo(lr + 4, ym); ctx.lineTo(x12 - 8, ym); ctx.stroke(); ctx.setLineDash([]);
    }
    const r = hiT ? 6.5 : 5.5;
    ctx.beginPath(); ctx.moveTo(x12, ym - r); ctx.lineTo(x12 + r, ym); ctx.lineTo(x12, ym + r); ctx.lineTo(x12 - r, ym); ctx.closePath();
    ctx.fillStyle = col.bg; ctx.strokeStyle = col.amber; ctx.lineWidth = hiT ? 2.2 : 1.6; ctx.fill(); ctx.stroke();
    // A canvas-coloured halo: the label sits over the paths.
    const halo = (t, x, yy) => { ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.strokeStyle = col.bg; ctx.strokeText(t, x, yy); ctx.fillText(t, x, yy); };
    ctx.textAlign = "right"; ctx.fillStyle = col.amber;
    const v = fmtMoney(mk.mean, ccy);
    ctx.font = font(700, 13); const vw = ctx.measureText(v).width; halo(v, lr, yl + 4.5);
    ctx.font = font(500, 11.5); ctx.globalAlpha = grow * 0.75; halo("Street target 12M", lr - vw - 6, yl + 4);
    ctx.fillStyle = col.muted; ctx.globalAlpha = grow; ctx.font = font(500, 10.5); halo("not a forecast", lr, yl + 18);
    ctx.textAlign = "left"; ctx.globalAlpha = 1;
  }
  // The model price, named: one pill where the mean path ends, right of the
  // spine (option A, owner 2026-10-23). It is the curve's mean by construction
  // (the server tilts the options' curve to S0·e^(μT)); under Q the forward.
  if (grow > 0) {
    const m = fcModelAt(d), ccy = DETAIL.data.currency;
    // The model price itself (S0·e^(μT), the server's number), not the
    // discretised curve's mean, which differs in the 4th digit.
    const v0 = mode.mu === "options" ? fcSimulate(d, mode).mean : m ? m.price : null;
    if (v0 != null) {
      const ym = y(v0);
      ctx.globalAlpha = grow;
      ctx.fillStyle = col.text; ctx.beginPath(); ctx.arc(xH, ym, 3.5, 0, 7); ctx.fill();
      const k = mode.mu === "options" ? "Forward" : DETAIL.showMu ? "Model price" : "Model price · CAPM", v = fmtMoney(v0, ccy);
      ctx.font = font(500, 12); const kw = ctx.measureText(k).width;
      ctx.font = font(600, 13); const vw = ctx.measureText(v).width;
      const w = kw + vw + 22, x0 = xH + 12, yy = Math.min(bot - 14, Math.max(top + 30, ym));
      const hiM = DETAIL.fcBand === "mean";
      fcRoundRect(ctx, x0, yy - 11, w, 22, 6); ctx.fillStyle = col.bg; ctx.fill();
      ctx.strokeStyle = col.text; ctx.globalAlpha = grow * (hiM ? 1 : 0.7); ctx.lineWidth = hiM ? 1.6 : 1; ctx.stroke(); ctx.globalAlpha = grow;
      ctx.fillStyle = col.text; ctx.font = font(500, 12); ctx.globalAlpha = grow * 0.75; ctx.fillText(k, x0 + 8, yy + 4);
      ctx.globalAlpha = grow; ctx.font = font(600, 13); ctx.fillText(v, x0 + 14 + kw, yy + 5);
      ctx.globalAlpha = 1;
    }
  }

  // Today's dot (its level is the SVG gauge line, across the whole plot).
  ctx.fillStyle = col.text; ctx.beginPath(); ctx.arc(xT, y(d.s0), 4, 0, 7); ctx.fill();

  const hov = DETAIL.fcHov;
  if (hov) {
    const yy = y(hov.K);
    ctx.strokeStyle = col.text; ctx.globalAlpha = 0.6; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(hov.x, top); ctx.lineTo(hov.x, bot); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    ctx.fillStyle = col.text; ctx.beginPath(); ctx.arc(hov.x, yy, 4.5, 0, 7); ctx.fill();
    if (hov.snap) { ctx.strokeStyle = col.amber; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(hov.x, yy, 8, 0, 7); ctx.stroke(); }
  }
  ctx.restore();

  // The hover level: a line across the plot and a tag on the left axis.
  const ht = document.getElementById("m-ytag-hov");
  if (ht) {
    ht.style.display = hov ? "" : "none";
    if (hov) {
      const yy = y(hov.K);
      ht.querySelector("line").setAttribute("y1", yy); ht.querySelector("line").setAttribute("y2", yy);
      const tg = ht.querySelector(".m-ytag");
      tg.setAttribute("transform", `translate(0,${yy.toFixed(1)})`);
      tg.querySelector("text").textContent = g.fmtTickVal(hov.K);
    }
  }
}

/* Hover in the future zone: a date × price crosshair. On the density the date
 * locks to the expiry and snaps to the analysts' marks. The box sits LEFT of
 * the density (and of the marks' labels), so it never covers the curve. */
function fcHover(cx, cy) {
  const g = DETAIL.geom, f = g && g.fc, d = DETAIL.fc[DETAIL.fcH], tt = $("#m-fc-tt");
  if (!f || !d || !d.ok || (DETAIL.fcT ?? 2) < 2) return;
  const mode = fcMode(d);
  if (!mode || cy < g.padT || cy > g.padT + g.chartH) { DETAIL.fcHov = null; tt.classList.remove("show"); fcDraw(); return; }
  const S = FC_ZONE.steps, inPdf = cx >= f.xH - 14;
  const x = inPdf ? f.xH : Math.max(f.xT, Math.min(cx, f.xH));
  const j = inPdf ? S : Math.round((x - f.xT) / (f.xH - f.xT) * S);
  let K = f.lo + (g.padT + g.chartH - cy) / g.chartH * (f.hi - f.lo);
  const mk = fcMarks(d), mdl = fcModelAt(d);
  let snap = null;
  if (inPdf) {
    const marks = [[DETAIL.showMu ? "Model price" : "Model price · CAPM", mdl?.price, "S₀·e^(μT)", ""],
      ...(mk && d.horizon === 365 ? [["Street target (12M)", mk.mean, `${mk.n || 1} firms · not a forecast`, "amb"]] : [])];
    for (const [k, v, who, cls] of marks) {
      if (v != null && mode.mu !== "options" && Math.abs(g.yScale(v) - cy) < 8) { K = v; snap = { k, who, cls }; break; }
    }
  }
  DETAIL.fcHov = { K, x, snap };
  const ccy = DETAIL.data.currency, ret = (K / d.s0 - 1) * 100, date = fcDateAt(d.days * j / S, d);
  let h = `<div class="r"><span class="p">${fmtMoney(K, ccy)}</span><span class="m">${ret >= 0 ? "+" : ""}${ret.toFixed(1)}%</span></div>
    <div class="m">${j === S ? "At expiry · " : ""}${fcFmtDate(date)}</div><hr>`;
  if (mode.kind === "mu") {
    const mp = mdl ? d.s0 * Math.exp(mdl.mu * d.T * j / S) : null;
    if (mp != null) h += `<div class="r"><span>Model path</span><b>${fmtMoney(mp, ccy)}</b></div>`;
  } else {
    const sim = fcSimulate(d, mode), s = fcStats(sim, K, j), col = sim.cols[j];
    let below = 0; const lk = Math.log(K); for (const v of col) if (v <= lk) below++;
    const side = j === S ? (s.up ? fcCurveAbove(sim, K) : 1 - fcCurveAbove(sim, K)) : s.beyond;
    h += `<div class="r"><span>Chance ${s.up ? "above" : "below"}</span><b class="${s.up ? "pos" : "neg"}">${(side * 100).toFixed(0)}%</b></div>
      <div class="r"><span>Chance of touching first</span><b>${(s.touch * 100).toFixed(0)}%</b></div>
      <div class="r m"><span>Percentile</span><span>${Math.round(below / col.length * 100)}th</span></div>`;
    if (snap) h += `<hr><div class="${snap.cls}"><b>${snap.k}</b> <span class="m">· ${escapeHtml(snap.who)}</span></div>`;
  }
  tt.innerHTML = h;
  tt.classList.add("show");
  const host = tt.parentElement, w = tt.offsetWidth, hh = tt.offsetHeight;
  const anchor = inPdf && mk ? f.xH - 170 : Math.min(x, f.xH) - 18;
  const scale = host.clientWidth / g.W;
  tt.style.left = Math.max(8, anchor * scale - w) + "px";
  tt.style.top = Math.min(Math.max(8, g.yScale(K) - hh / 2), host.clientHeight - hh - 8) + "px";
  fcDraw();
}

/* Where a model block's equity premium came from (capm.erp_for): "assumed",
 * or the market and years of its history. Plain text, for tips. */
function erpSourceTxt(m) {
  const em = m?.erp_meta || {};
  if (em.mode !== "historical") return "assumed, Settings";
  return `${em.pooled ? `${em.market} pooled` : `${em.market}’s history`}, ${em.from}–${em.to}`
    + (em.fallback ? `; ${em.proxy_name || "this market"} has no long record of its own` : "");
}

/* ---------------------------------------------------------------------------
 * The model price card: the hover on the window's "Model price" readout
 * (owner's design, 2026-10-28, after four rounds of first-time-user critique).
 * Both equations filled in, a sentence and a bar that build μ from its parts
 * (in % a year and in money), then one card per input of μ, each with the
 * picture of how it is measured and three rows: Why / Used / What if.
 *
 * Its charts read three small side payloads, fetched once per window after
 * the density lands (loadModelAux): the US bill's past year, the 16 markets'
 * premium history, and the return pairs behind the beta (/api/beta-scatter).
 * A chart whose data has not arrived is simply left out; the numbers never
 * depend on them. The parts are rounded so the equation adds up as written;
 * the price is computed from the unrounded μ, like everywhere else.
 * --------------------------------------------------------------------------- */
const MODEL_AUX = { erp: null, erpPending: null, rf: null, rfPending: null, scatter: {} };

function loadModelAux(d) {
  const m = d?.model;
  if (!m) return;
  if (!MODEL_AUX.erp && !MODEL_AUX.erpPending) {
    MODEL_AUX.erpPending = fetch("/api/erp-history").then(r => (r.ok ? r.json() : null))
      .then(j => { MODEL_AUX.erp = j; }).catch(() => {}).finally(() => { MODEL_AUX.erpPending = null; _RICH_TIP.warm("model-price"); });
  }
  if (/^US 3-month bill$/.test(m.rf_source || "") && !MODEL_AUX.rf && !MODEL_AUX.rfPending) {
    MODEL_AUX.rfPending = fetch("/api/risk-free-history?ccy=USD&lookback=1Y").then(r => (r.ok ? r.json() : null))
      .then(j => { MODEL_AUX.rf = j; }).catch(() => {}).finally(() => { MODEL_AUX.rfPending = null; _RICH_TIP.warm("model-price"); });
  }
  const sym = d.symbol, bm = m.beta_meta || {};
  if (sym && bm.method !== "prior" && !(sym in MODEL_AUX.scatter)) {
    MODEL_AUX.scatter[sym] = null;   // one request per symbol per page
    const ccy = DETAIL.data?.currency || "";
    fetch(`/api/beta-scatter?symbol=${encodeURIComponent(sym)}&ccy=${encodeURIComponent(ccy)}`)
      .then(r => (r.ok ? r.json() : null)).then(j => { if (j && j.x && j.x.length) MODEL_AUX.scatter[sym] = j; _RICH_TIP.warm("model-price"); })
      .catch(() => { delete MODEL_AUX.scatter[sym]; });
  }
}

/* The theme's colour for one input, for SVG fills and KaTeX \color (which
 * needs a literal). Read at hover time, so a theme switch is picked up. */
function mpColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--mp-${name}`).trim() || "#888";
}

function modelCardHtml(d) {
  const m = d?.model;
  if (!m) return "";
  const ccy = DETAIL.data?.currency, money = (v) => fmtMoney(v, ccy);
  const on = DETAIL.showMu, T = d.T, s0 = d.s0;
  const bm = m.beta_meta || {}, am = m.alpha_meta || {}, em = m.erp_meta || {};
  const r2 = (v) => Math.round(v * 10000) / 100;   // a fraction as % to 2 dp
  const f2 = (v) => v.toFixed(2);
  const pc = (v) => `${f2(v)}%`;
  // Rounded parts that add up as written; the price uses the unrounded μ.
  const rfP = r2(m.rf), bP = r2(m.beta * m.erp), aP = on ? r2(m.alpha) : 0;
  const muP = Math.round((rfP + bP + aP) * 100) / 100;
  const mu = on ? m.mu : m.mu_capm, price = s0 * Math.exp(mu * T), gain = price - s0;
  const at = (muX) => s0 * Math.exp(muX * T);
  const share = (x) => (Math.abs(mu) > 1e-9 ? gain * x / mu : 0);
  const gRf = share(m.rf), gB = share(m.beta * m.erp), gA = on ? share(m.alpha) : 0;
  const sgnM = (v) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`;
  const sgnP = (v) => `${v >= 0 ? "" : "−"}${pc(Math.abs(v))}`;
  const col = { rf: mpColor("rf-ink"), beta: mpColor("beta-ink"), erp: mpColor("erp-ink"), alpha: mpColor("alpha-ink") };
  // TeX-escape a money or percent string ("$217.94" would open math mode).
  const kx = (t) => String(t).replace(/[\\{}$%&#_^~]/g, (c) => (c === "\\" || c === "~" || c === "^" ? "" : "\\" + c));
  const tx = (src, plain) => (window.katex ? katex.renderToString(src, { throwOnError: false, strict: false }) : escapeHtml(plain));
  const surface = !!d.quality?.anchors;
  const when = fcFmtDate(new Date(d.expiry + "T12:00:00"));
  const whenWhy = surface ? `${f2(T)} years from now, read off the options’ surface`
    : `the day the stock’s options expire, ${f2(T)} years from now`;
  const chg = (price / s0 - 1) * 100;

  // --- header: the date, the price, both equations -------------------------
  const termA = on ? String.raw` + {\color{${col.alpha}}\alpha}` : "";
  const valA = on ? String.raw` ${aP >= 0 ? "+" : "-"} {\color{${col.alpha}}${kx(pc(Math.abs(aP)))}}` : "";
  const eqP = String.raw`P_T = S_0\,e^{\mu T} = \text{${kx(money(s0))}} \times e^{\,${kx(pc(muP))} \times ${f2(T)}} = \textbf{${kx(money(price))}}`;
  const eqMu = String.raw`\mu = {\color{${col.rf}}r_f} + {\color{${col.beta}}\beta}\cdot{\color{${col.erp}}\text{ERP}}${termA} = {\color{${col.rf}}${kx(pc(rfP))}} + {\color{${col.beta}}${m.beta < 0 ? `(${f2(m.beta)})` : f2(m.beta)}}\times{\color{${col.erp}}${kx(pc(r2(m.erp)))}}${valA} = \textbf{${kx(pc(muP))}}`;
  const head = `<div class="mp-hero"><div class="mp-when">Model price on ${when}${on ? "" : " · CAPM"}<small>${whenWhy}</small></div>
    <div><span class="mp-big" data-from="${s0}" data-to="${price}" data-ccy="${escapeHtml(ccy || "")}">${money(price)}</span> <span class="${chg >= 0 ? "pos" : "neg"}">${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%</span></div><button type="button" class="x-close mp-x" aria-label="Close" onclick="_RICH_TIP.hide()"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button></div>
    <div class="mp-eqs">
      <div class="mp-eqr"><div class="mp-eq">${tx(eqP, `P_T = S0·e^(μT) = ${money(price)}`)}</div><div class="mp-eqn">${pc(muP)} a year for ${f2(T)} years: ${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%</div></div>
      <div class="mp-eqr"><div class="mp-eq">${tx(eqMu, `μ = ${pc(muP)}`)}</div><div class="mp-eqn">μ: the yearly return assumed</div></div>
    </div>`;

  // --- the sentence and the bar ---------------------------------------------
  const verb = (v, up, down) => (v >= 0 ? up : down);
  const aClause = !on ? ` and the analysts’ view is left out (μ off)`
    : am.reason === "no_targets" ? ` and there are no analyst targets to add`
    : ` and analysts ${verb(aP, "add", "take off")} <b class="mp-c-alpha">${pc(Math.abs(aP))}</b>`;
  const sentence = `Cash pays <b class="mp-c-rf">${sgnP(rfP)}</b>, market risk ${verb(bP, "adds", "takes off")} <b class="mp-c-beta">${pc(Math.abs(bP))}</b> <span class="mp-m">(${f2(m.beta)} × ${pc(r2(m.erp))})</span>${aClause}: <b>${pc(muP)} a year</b>, which over the ${f2(T)} years to ${when} takes ${money(s0)} to <b>${money(price)}</b>.`;
  const parts = [["rf", "cash", rfP, gRf], ["beta", "market risk (β · ERP)", bP, gB]];
  if (on && aP !== 0) parts.push(["alpha", "analysts", aP, gA]);
  const bar = mpBarHtml(parts, muP, gain, sgnM, pc);

  // --- the four cards ---------------------------------------------------------
  const row = (k, v) => `<span>${k}</span><span>${v}</span>`;
  const rfCard = (() => {
    const src = m.rf_source || "";
    const usBill = /^US 3-month bill$/.test(src);
    const chart = usBill ? mpRfSvg(MODEL_AUX.rf, m.rf) : mpRateLadder(src);
    const rCcy = m.rf_ccy || ccy || "";
    const home = m.rf_line && rCcy !== (ccy || "");
    const why = `Every investment has to beat it, risk or not.${/no local/.test(src) ? ` <span class="mp-m">No local rate for ${escapeHtml(rCcy || "this currency")}, so the US bill stands in.</span>` : home ? ` <span class="mp-m">This line trades in ${escapeHtml(ccy)}, but β, the premium and the FX risk all describe the company on ${escapeHtml(m.rf_line)} with no expected currency move, so the cash rate is ${escapeHtml(rCcy)} too.</span>` : usBill ? ` <span class="mp-m">A euro stock would use euro rates.</span>` : ""}`;
    return mpCard("rf", "r<sub>f</sub> · risk-free rate", pc(rfP),
      home ? `What you earn with no risk, in the company’s home currency (${escapeHtml(rCcy)}, ${escapeHtml(m.rf_line)}).`
        : `What you earn with no risk, in the stock’s currency (${escapeHtml(rCcy)}).`, chart,
      row("Why", why) + row("Used", `${escapeHtml(src)}: <b>${pc(rfP)}</b>`)
      + row("What if", `1 point higher (${pc(rfP + 1)}) → ${money(at(mu + 0.01))}`));
  })();
  const betaCard = (() => {
    const prior = bm.method === "prior";
    const freq = bm.method === "weekly" ? "weekly" : "daily";
    const yrs = bm.method === "weekly" ? Math.max(bm.years || 3, 2) : bm.method === "ols1y" ? 1 : (bm.years || 3);
    const w = bm.shrink_eff ?? bm.shrink ?? 0.9;
    const def = prior ? `Too little history against ${escapeHtml(bm.proxy_name || "its market")} (under 151 trading days), so the prior: β = 1.`
      : `Moves per 1% of the ${escapeHtml(bm.proxy_name || "market")}, from ${yrs} year${yrs > 1 ? "s" : ""} of ${freq} returns${bm.via ? ` (on ${escapeHtml(bm.via)}, the company’s home line)` : ""}.`;
    const chart = prior ? "" : mpBetaSvg(MODEL_AUX.scatter[d.symbol], +bm.raw, m.beta, freq, bm.proxy_name);
    let why = "Swings you can’t diversify away are paid for; extreme betas drift back toward 1.";
    if (bm.zero > 0.01 && w < (bm.shrink ?? 0.9) - 0.005) why += ` <span class="mp-m">Unchanged on ${(bm.zero * 100).toFixed(0)}% of days, which reads low, so it is pulled harder.</span>`;
    else if (bm.method === "weekly" && bm.fit_r2 == null) why += ` <span class="mp-m">No home index here: the S&amp;P 500 on weekly returns, pulled harder.</span>`;
    else if (bm.fit_r2 != null) why += ` <span class="mp-m">A fund: measured against the index that explains it best.</span>`;
    const used = prior ? "β = 1 (prior)" : `1 + ${f2(w)} × (${f2(+bm.raw)} − 1) = <b>${f2(m.beta)}</b>`;
    const wi = `β = 1${on && aP ? ", analysts kept" : ""} → ${money(at(mu - (m.beta - 1) * m.erp))}`;
    return mpCard("beta", "β · market beta", f2(m.beta), def, chart, row("Why", why) + row("Used", used) + row("What if", wi));
  })();
  const erpCard = (() => {
    const hist = em.mode === "historical";
    const chart = mpErpSvg(MODEL_AUX.erp, m.erp, hist ? em.market : null);
    const why = hist ? `The long-run premium of ${escapeHtml(em.pooled ? (em.proxy_name || "these markets") : em.market)}${em.fallback ? " (no long record of its own: the pooled one)" : ""}, the choice in Settings.`
      : "A flat 5% beat each market’s own history at forecasting its next 10–20 years.";
    const used = hist ? `${escapeHtml(erpSourceTxt(m))}: <b>${pc(r2(m.erp))}</b>` : `Assumed <b>${pc(r2(m.erp))}</b> (Settings)`;
    const lo = Math.max(0, m.erp - 0.01), hi = m.erp + 0.01;
    const wi = `${pc(r2(lo))} → ${money(at(mu - m.beta * (m.erp - lo)))} · ${pc(r2(hi))} → ${money(at(mu + m.beta * (hi - m.erp)))}`;
    return mpCard("erp", "ERP · equity premium", pc(r2(m.erp)), "What stocks as a whole earn a year above cash.", chart,
      row("Why", why) + row("Used", used) + row("What if", wi));
  })();
  const alphaCard = (() => {
    if (!on) return mpCard("alpha", "α · analyst tilt", "off", "Left out: μ is off, so this is pure CAPM.", "",
      row("Used", `0 (the analysts’ tilt would add ${sgnP(r2(m.alpha))})`) + row("What if", `μ on → ${money(at(m.mu))}`));
    if (am.reason === "no_targets") return mpCard("alpha", "α · analyst tilt", "0", "No analyst targets for this listing, so no tilt.", "",
      row("Why", "Only analysts’ relative optimism enters, and there is none to measure."));
    const z = +am.z, ic = +am.ic, sx = +(am.sigma_xs ?? 0.42), cap = +(am.z_cap ?? 3);
    const chart = mpUpsideSvg(z, cap, +am.upside, +am.ref_upside, +(am.upside_sd ?? 0.125), d.symbol || "this stock");
    const icTxt = am.ic_source === "measured" ? "the app’s own record" : am.ic_source === "set" ? "set in Settings" : "published studies, until the app has its own";
    const n = Math.round(mpNormCdf(z) * 100), rank = z >= 0 ? `above ${Math.min(n, 99)} in 100` : `below ${Math.min(100 - n, 99)} in 100`;
    const perSd = r2(ic * sx);
    return mpCard("alpha", "α · analyst tilt", sgnP(aP), `Where ${escapeHtml(d.symbol || "this stock")}’s target sits among large caps’ targets.`, chart
      + `<div class="mp-m mp-note">Upside to target across US large caps: ${escapeHtml(d.symbol || "this stock")}’s is ${rank}.${Math.abs(z) >= cap ? ` Capped at ±${cap} sd.` : ""}</div>`
      + `<div class="mp-eq">α = IC × spread × z = ${ic.toFixed(3)} × ${Math.round(sx * 100)}% × <span class="mp-c-alpha">${z.toFixed(2)}</span> = <b class="mp-c-alpha">${sgnP(aP)}</b></div>`,
      row("Why", `A forecast counts as much as its record. IC (information coefficient): the correlation of target upside with the next year’s return, ${ic.toFixed(3)} (${icTxt}). Returns spread ±${Math.round(sx * 100)}% a year: each sd adds ${pc(perSd)}.`)
      + row("What if", `no analyst view → ${money(at(m.mu_capm))}`));
  })();

  // --- footer ---------------------------------------------------------------
  const via = d.chain_symbol && d.chain_symbol !== d.symbol ? ` The options are ${escapeHtml(d.chain_symbol)}’s, scaled to this listing.` : "";
  const foot = `<div class="mp-facts">
    <span>Prices</span><span>${ccy && FX_QUOTE !== ccy ? `The stock trades in ${escapeHtml(ccy)}; every price here is in ${escapeHtml(FX_QUOTE)} at today’s rate.` : `In ${escapeHtml(ccy || "the listing’s currency")}, the stock’s own currency.`} r<sub>f</sub> is the ${escapeHtml(m.rf_ccy || ccy || "listing’s")} rate${m.rf_line && (m.rf_ccy || "") !== (ccy || "") ? ` (the company’s home line, ${escapeHtml(m.rf_line)})` : ""}.${via}</span>
    <span>Not a forecast</span><span>One yardstick for every stock, not a prediction: it isn’t shown to beat the market. Inputs: Settings → Model price.</span>
  </div>`;
  return `<div class="mp-card">
    <div class="mp-sec">${head}</div>
    <div class="mp-sec"><div class="mp-sent">${sentence}</div>${bar}</div>
    <div class="mp-sec"><div class="mp-cards">${rfCard}${betaCard}${erpCard}${alphaCard}</div></div>
    <div class="mp-sec mp-foot">${foot}</div>
  </div>`;
}

function mpCard(key, title, value, def, chart, rows) {
  return `<div class="mp-in"><div class="mp-t"><b class="mp-c-${key}">${title}</b><span class="mp-c-${key}">${value}</span></div>
    <div class="mp-d">${def}</div>${chart || ""}<div class="mp-rows">${rows}</div></div>`;
}

const _mpSvg = (w, h, body) => `<svg class="mp-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const _mpT = (x, y, s, o = {}) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${o.fs || 10}" text-anchor="${o.a || "start"}"${o.w ? ` font-weight="${o.w}"` : ""} class="${o.c || "mp-fm"}">${s}</text>`;

/* μ as one bar across the card's width: positive parts stack right of zero,
 * negative parts left of it (a stock with a negative beta), each labelled
 * with its % and its share of the money gain. HTML, not SVG, so the bar
 * fills whatever width the card has; it ends in "=" and the total as a
 * solid capsule, μ in it and the money below (the owner's pick A, 2026-10-30). */
function mpBarHtml(parts, muP, gain, sgnM, pc) {
  const shown = parts.filter(p => p[2]);
  const pos = shown.filter(p => p[2] > 0).reduce((s, p) => s + p[2], 0);
  const neg = shown.filter(p => p[2] < 0).reduce((s, p) => s - p[2], 0);
  const span = pos + neg || 1;
  // Negative parts stack leftwards from zero, the first one nearest it.
  const ord = [...shown.filter(p => p[2] < 0).reverse(), ...shown.filter(p => p[2] > 0)];
  const segs = ord.map(([k, label, v, g]) => {
    const w = Math.abs(v) / span;
    return `<div class="mp-seg${v < 0 ? " mp-neg" : ""}" style="flex:${w.toFixed(4)} 1 0">`
      + `<span class="mp-seg-l mp-c-${k}">${label}</span>`
      + `<div class="mp-seg-b mp-bg-${k}">${w > 0.07 ? `<span>${v < 0 ? "−" : ""}${pc(Math.abs(v))}</span>` : ""}</div>`
      + `<span class="mp-seg-l mp-seg-g mp-c-${k}">${sgnM(g)}</span></div>`;
  }).join("");
  // With a negative part, zero and the net μ are marked on the bar.
  const at = (v) => `${((v + neg) / span * 100).toFixed(2)}%`;
  const marks = neg ? `<i class="mp-zero" style="left:${at(0)}"></i><i class="mp-netm" style="left:${at(muP)}"></i>` : "";
  const sum = `<span class="mp-eqsign">=</span><div class="mp-sum"><span class="mp-seg-l">μ a year</span>`
    + `<div class="mp-sum-b"><span>${muP < 0 ? "−" : ""}${pc(Math.abs(muP))}</span></div><span class="mp-seg-l mp-seg-g">${sgnM(gain)}</span></div>`;
  return `<div class="mp-bar"><div class="mp-parts">${segs}${marks}</div>${sum}</div>`;
}

/* The US bill's past year (frontier._risk_free_history), today's dot. */
function mpRfSvg(hist, rf) {
  const W = 296, H = 52;
  // ^IRX is quoted in percent: [date, 4.03].
  const pts = (hist?.series || []).map(p => +(Array.isArray(p) ? p[1] : p) / 100).filter(Number.isFinite);
  if (pts.length < 10) return "";
  const vals = pts.concat([rf]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(0.0015, (hi - lo) * 0.15); lo -= pad; hi += pad;
  const X = (i) => 34 + (W - 120) * i / (vals.length - 1), Y = (v) => 4 + (H - 18) * (hi - v) / (hi - lo);
  const path = vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const g = [hi - pad, lo + pad].map(v => `<line x1="34" y1="${Y(v).toFixed(1)}" x2="${W - 86}" y2="${Y(v).toFixed(1)}" class="mp-grid"/>` + _mpT(30, Y(v) + 3, `${(v * 100).toFixed(1)}%`, { a: "end", fs: 9.5 })).join("");
  return _mpSvg(W, H, g + `<polyline points="${path}" class="mp-l-rf" fill="none" pathLength="1"/>`
    + `<circle cx="${X(vals.length - 1).toFixed(1)}" cy="${Y(rf).toFixed(1)}" r="3.2" class="mp-f-rf"/>`
    + _mpT(X(vals.length - 1) + 7, Y(rf) + 4, `today ${(rf * 100).toFixed(2)}%`, { c: "mp-c-rf", w: 600, fs: 10.5 })
    + _mpT(34, H - 2, "US 3-month Treasury bill yield, past 12 months", { fs: 9.5 }));
}

/* Where a non-USD rate comes from: the app's chain, the used step lit. */
function mpRateLadder(src) {
  const steps = [["CME futures", /CME/], ["central bank policy rate", /policy rate/], ["euro rate", /euro rate/], ["US bill, said so", /US 3-month bill/]];
  return `<div class="mp-ladder">${steps.map(([l, re]) => `<span class="${re.test(src) ? "on" : ""}">${l}</span>`).join("<i>→</i>")}</div>`;
}

/* The beta: the return pairs it was measured on with its fitted slope and a
 * β = 1 guide, then the shrink on a number line (raw → used, market = 1). */
function mpBetaSvg(sc, raw, beta, freq, proxyName) {
  const W = 296, H = 72, gx = 150, gy = 58;
  let out = "";
  if (sc && sc.x?.length) {
    const xs = sc.x, ys = sc.y;
    const q = (a, p) => { const s = [...a].map(Math.abs).sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))] || 0.01; };
    const ax = q(xs, 0.97) * 1.1 || 0.02, ay = q(ys, 0.97) * 1.1 || 0.02;
    const X = (v) => gx / 2 + (gx / 2 - 4) * Math.max(-1, Math.min(1, v / ax)), Y = (v) => gy / 2 + (gy / 2 - 4) * Math.max(-1, Math.min(1, -v / ay));
    out += `<line x1="0" y1="${gy / 2}" x2="${gx}" y2="${gy / 2}" class="mp-grid"/><line x1="${gx / 2}" y1="2" x2="${gx / 2}" y2="${gy - 2}" class="mp-grid"/>`;
    // Six interleaved layers, each scaled out of the origin on open (mpOpen):
    // a burst in waves for the price of six animations, not one per day.
    const origin = `style="transform-origin:${gx / 2}px ${gy / 2}px"`, layers = [[], [], [], [], [], []];
    xs.forEach((x, i) => { layers[i % 6].push(`<circle cx="${X(x).toFixed(1)}" cy="${Y(ys[i]).toFixed(1)}" r="1.2" class="mp-dot"/>`); });
    out += `<g class="mpa-dots">${layers.map(l => `<g ${origin}>${l.join("")}</g>`).join("")}</g>`;
    const L = (b, cls, extra = "") => `<line x1="${X(-ax).toFixed(1)}" y1="${Y(-ax * b).toFixed(1)}" x2="${X(ax).toFixed(1)}" y2="${Y(ax * b).toFixed(1)}" class="${cls}" ${extra}/>`;
    out += L(1, "mp-guide") + L(raw, "mp-l-beta mpa-fit", origin);
    out += _mpT(2, 9, "stock ↑", { fs: 9.5 }) + _mpT(gx - 2, gy / 2 + 11, `${escapeHtml(proxyName || "market")} →`, { a: "end", fs: 9.5 });
    out += _mpT(0, H - 2, `dot = one ${freq === "weekly" ? "week" : "day"} · dashed = β 1`, { fs: 9.5 });
  }
  const x0 = sc && sc.x?.length ? gx + 14 : 10, x1 = W - 8;
  const lo = Math.min(0, raw, beta, 1) - 0.15, hi = Math.max(2, raw, beta, 1) + 0.15;
  const N = (v) => x0 + (x1 - x0) * (v - lo) / (hi - lo), y = 30;
  out += `<line x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" class="mp-axis"/>`;
  out += `<line x1="${N(1).toFixed(1)}" y1="${y - 6}" x2="${N(1).toFixed(1)}" y2="${y + 6}" class="mp-tick"/>` + _mpT(N(1), y - 10, "market = 1", { a: "middle", fs: 9.5 });
  out += `<line x1="${N(raw).toFixed(1)}" y1="${y - 6}" x2="${N(raw).toFixed(1)}" y2="${y + 6}" class="mp-tick"/>` + _mpT(N(raw), y - 10 - (Math.abs(N(raw) - N(1)) < 52 ? 10 : 0), `raw ${raw.toFixed(2)}`, { a: "middle", fs: 9.5 });
  out += `<g class="mpa-used"><line x1="${N(beta).toFixed(1)}" y1="${y - 7}" x2="${N(beta).toFixed(1)}" y2="${y + 7}" class="mp-l-beta" stroke-width="2.6"/>` + _mpT(N(beta), y + 19, `used ${beta.toFixed(2)}`, { a: "middle", c: "mp-c-beta", w: 600, fs: 10 }) + "</g>";
  out += _mpT(x0, H - 2, `pulled ${Math.round((1 - (raw === 1 ? 1 : (beta - 1) / (raw - 1))) * 100)}% toward 1`, { fs: 9.5 });
  return _mpSvg(W, H, out);
}

/* The premium: each market's 1870-2020 average (data/erp_history.json) as a
 * dot, the one in use as a tick; in historical mode, its market lit. */
function mpErpSvg(h, erp, market) {
  const mk = h?.markets;
  if (!mk) return "";
  const W = 296, H = 54, vals = Object.entries(mk).map(([k, v]) => [k, +v.erp]);
  const lo = 0.03, hi = Math.max(0.10, ...vals.map(v => v[1]), erp) + 0.003, X = (v) => 8 + (W - 16) * (Math.max(lo, v) - lo) / (hi - lo), y = 26;
  let out = `<line x1="${X(lo)}" y1="${y}" x2="${X(hi)}" y2="${y}" class="mp-axis"/>`;
  // Axis labels below, except where the "in use" label goes.
  for (const t of [3, 5, 7, 9]) {
    out += `<line x1="${X(t / 100).toFixed(1)}" y1="${y + 3}" x2="${X(t / 100).toFixed(1)}" y2="${y + 6}" class="mp-tick"/>`;
    if (Math.abs(t / 100 - erp) > 0.011) out += _mpT(X(t / 100), y + 16, `${t}%`, { a: "middle", fs: 9 });
  }
  // dots that would sit on top of each other stack upward
  const seen = [];
  vals.sort((a, b) => a[1] - b[1]).forEach(([k, v]) => {
    const x = X(v); let lvl = 0;
    while (seen.some(s => Math.abs(s[0] - x) < 5 && s[1] === lvl)) lvl++;
    seen.push([x, lvl]);
    const lit = k === market || (!market && k === "USA");
    out += `<circle cx="${x.toFixed(1)}" cy="${(y - lvl * 5).toFixed(1)}" r="${lit ? 3.4 : 2.3}" class="${lit ? "mp-dot-lit" : "mp-dot"}"/>`;
  });
  const first = vals[0], last = vals[vals.length - 1], hl = market && mk[market] ? [market, +mk[market].erp] : mk.USA ? ["US", +mk.USA.erp] : null;
  out += _mpT(X(first[1]), y - 14, `${first[0]} ${(first[1] * 100).toFixed(1)}`, { a: "start", fs: 9.5 });
  out += _mpT(X(last[1]), y - 14, `${last[0]} ${(last[1] * 100).toFixed(1)}`, { a: "end", fs: 9.5 });
  if (hl) out += _mpT(X(hl[1]), y - 20, `${hl[0] === "USA" ? "US" : hl[0]} ${(hl[1] * 100).toFixed(2)}%`, { a: "middle", c: "mp-ft", fs: 9.5 });
  // The marker slides in from the axis's start on open (mpOpen): data-from is that distance.
  out += `<g class="mpa-tick" data-from="${(X(lo) - X(erp)).toFixed(1)}" data-x="${X(erp).toFixed(1)}" data-y="${y}"><line x1="${X(erp).toFixed(1)}" y1="${y - 9}" x2="${X(erp).toFixed(1)}" y2="${y + 9}" class="mp-l-erp" stroke-width="2.4"/></g>`;
  out += _mpT(X(erp), y + 16, `${+(erp * 100).toFixed(2)}% in use`, { a: "middle", c: "mp-c-erp mpa-inuse", w: 600, fs: 9.5 });
  out += _mpT(8, H - 1, "dot = one of 16 markets’ 1870–2020 average premium", { fs: 9.5 });
  return _mpSvg(W, H, out);
}

/* Where this target sits among large caps' (owner, 2026-10-28): the
 * cross-section of target upside is about normal in log terms (centre `ref`,
 * sd `usd`, analyst_targets.UPSIDE_SD), so the curve is drawn in sd and
 * labelled in upside %. The tail past the stock is shaded: z is read off it. */
function mpUpsideSvg(z, cap, upside, ref, usd, label) {
  const W = 296, H = 80, base = 54, h = 40, lo = -3.4, hi = 3.4;
  const X = (v) => 10 + (W - 20) * (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo);
  const Y = (v) => base - Math.exp(-v * v / 2) * h;
  const path = (a, b) => { let d = ""; for (let v = a; v <= b + 1e-9; v += 0.05) d += `${d ? "L" : "M"}${X(v).toFixed(1)} ${Y(v).toFixed(1)}`; return d; };
  const zc = Math.max(-cap, Math.min(cap, z)), up = z >= 0;
  const pctOf = (k) => { const v = (Math.exp(Math.log1p(ref) + k * usd) - 1) * 100; return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(0)}%`; };
  // The shaded tail: past the stock on the side it leans to.
  const [a, b] = up ? [zc, hi] : [lo, zc];
  // The curve and its tail grow out of the baseline on open (mpOpen).
  let out = `<g class="mpa-bloom" style="transform-origin:0 ${base}px"><path d="${path(a, b)}L${X(b).toFixed(1)} ${base}L${X(a).toFixed(1)} ${base}Z" class="mp-f-alpha mp-soft"/>`;
  out += `<path d="${path(lo, hi)}" fill="none" class="mp-tick"/></g><line x1="${X(lo)}" y1="${base}" x2="${X(hi)}" y2="${base}" class="mp-grid"/>`;
  out += `<line x1="${X(0).toFixed(1)}" y1="12" x2="${X(0).toFixed(1)}" y2="${base}" class="mp-guide"/>`
    + (Math.abs(X(zc) - X(0)) > 70 ? _mpT(X(0), 9, "usual", { a: "middle", fs: 9.5 }) : "");
  for (let k = -2; k <= 3; k++) {
    if (k !== 0 && Math.abs(X(k) - X(zc)) < 16) continue;   // keep the stock's own label readable
    out += `<line x1="${X(k).toFixed(1)}" y1="${base}" x2="${X(k).toFixed(1)}" y2="${base + 3}" class="mp-tick"/>` + _mpT(X(k), base + 14, pctOf(k), { a: "middle", fs: 9.5, c: k === 0 ? "mp-ft" : "mp-fm" });
  }
  out += `<g class="mpa-mark"><line x1="${X(zc).toFixed(1)}" y1="14" x2="${X(zc).toFixed(1)}" y2="${base}" class="mp-l-alpha" stroke-width="2"/>`;
  const ax = Math.max(40, Math.min(W - 40, X(zc)));
  out += _mpT(ax, 9, `${escapeHtml(label)} ${upside >= 0 ? "+" : "−"}${Math.abs(upside * 100).toFixed(0)}%`, { a: "middle", fs: 10, w: 600, c: "mp-c-alpha" });
  out += _mpT(X(zc), base + 27, `${Math.abs(z).toFixed(2)} sd`, { a: "middle", fs: 9.5, w: 600, c: "mp-c-alpha" }) + "</g>";
  return _mpSvg(W, H, out);
}
/* The share of a normal below z, for "above N in 100". */
function mpNormCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
  return 0.5 * (1 + (z >= 0 ? e : -e));
}

RICH_TIPS["model-price"] = () => {
  const d = DETAIL.fc[DETAIL.fcH];
  return d && d.ok && d.model ? modelCardHtml(d) : "";
};

/* The model price card's motion (the owner's picks, 2026-10-29). The window
 * unfolds from the edge next to the price and folds back into it. Inside,
 * the μ bar assembles part by part while the price counts up from today's to
 * the model's, then each input plays in turn: r_f's year draws itself to
 * today's dot (which ripples) as its value counts up, β's days burst out of
 * the origin before the slope grows and the used β drops onto its line, the
 * premium's marker slides in from 3% and snaps onto the one in use (pulsing
 * each market it passes), and α's distribution blooms out of its baseline.
 *
 * Web Animations only, mostly fill "backwards": when they end, the card is
 * exactly the static markup, so a selection, a re-render or a close never
 * meets a half-animated state. The hooks are mpa-* classes and data-* in the
 * SVG builders above. prefers-reduced-motion keeps the plain fade. */
const MP_EASE = (() => {
  const ok = window.CSS?.supports?.("transition-timing-function", "linear(0, 1)");
  // A damped spring sampled into CSS linear(): z = damping ratio, w = stiffness.
  const spring = (z, w) => {
    const wd = w * Math.sqrt(1 - z * z), pts = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      pts.push((1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t))).toFixed(3));
    }
    return `linear(${pts.join(",")})`;
  };
  return {
    spring: ok ? spring(0.45, 13) : "cubic-bezier(.34,1.56,.64,1)",
    soft: ok ? spring(0.62, 11) : "cubic-bezier(.34,1.3,.64,1)",
    out: "cubic-bezier(.2,.8,.2,1)",
    in: "cubic-bezier(.6,0,.8,.4)",
  };
})();
const mpReduced = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// Clip boxes 30px outside the card so its shadow shows while it unfolds.
const MP_CLIP = { open: "inset(-30px -30px -30px -30px)", top: "inset(-30px -30px 100% -30px)", bottom: "inset(100% -30px -30px -30px)" };

/* Count a number up inside its own text ("4.00%", "$124.78"), then put the
 * exact text back. fmt turns a value into the text; the default keeps the
 * prefix, suffix and decimals of the original. */
function mpCount(node, from, to, dur, delay, fmt) {
  if (!node) return;
  const orig = node.textContent;
  if (!fmt) {
    const m = orig.match(/^([^\d−-]*)([−-]?)(\d+(?:\.(\d+))?)(.*)$/);
    if (!m) return;
    const dec = (m[4] || "").length, sign = m[2] ? -1 : 1;
    to = sign * +m[3];
    fmt = (v) => `${m[1]}${v < 0 ? "−" : ""}${Math.abs(v).toFixed(dec)}${m[5]}`;
  }
  const t0 = performance.now() + delay;
  node.textContent = fmt(from);
  const step = (now) => {
    if (!node.isConnected) return;
    const p = Math.min(1, Math.max(0, (now - t0) / dur));
    if (p >= 1) { node.textContent = orig; return; }
    node.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - p, 3)));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// A circle drawn over an SVG point that grows and fades, then removes itself.
function mpRing(svg, x, y, r, cls, delay, scale) {
  const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", r);
  c.setAttribute("class", cls);
  Object.assign(c.style, { fill: "none", strokeWidth: 1.4, opacity: 0, transformBox: "fill-box", transformOrigin: "center" });
  svg.appendChild(c);
  c.animate([{ transform: "scale(1)", opacity: 0.75 }, { transform: `scale(${scale})`, opacity: 0 }], { duration: 850, delay, easing: MP_EASE.out })
    .finished.then(() => c.remove(), () => c.remove());
}

function mpOpen(tip, host) {
  const card = tip.querySelector(".mp-card");
  if (!card || mpReduced()) return;
  const E = MP_EASE, B = { fill: "backwards" };
  // Unfold from the edge nearest the price: down when the card sits below it.
  const below = tip.getBoundingClientRect().top >= host.getBoundingClientRect().top;
  card.dataset.from = below ? "top" : "bottom";
  card.animate([{ clipPath: MP_CLIP[card.dataset.from], transform: `translateY(${below ? -6 : 6}px)` }, { clipPath: MP_CLIP.open, transform: "none" }],
    { duration: 440, easing: E.out });
  card.querySelectorAll(":scope > .mp-sec").forEach((s, i) => s.animate(
    [{ opacity: 0, transform: `translateY(${below ? 10 : -10}px)` }, { opacity: 1, transform: "none" }],
    { ...B, duration: 420, delay: 90 + i * 75, easing: E.out }));

  // Assemble: the bar's parts grow one after another while the price counts.
  const segs = [...card.querySelectorAll(".mp-bar .mp-seg-b")];
  segs.forEach((r, i) => {
    r.style.transformOrigin = r.parentElement.classList.contains("mp-neg") ? "right center" : "left center";
    r.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { ...B, duration: 560, delay: 180 + i * 230, easing: E.spring });
  });
  card.querySelectorAll(".mp-bar .mp-seg-l, .mp-bar .mp-seg-b > span, .mp-bar i, .mp-eqsign, .mp-sum-b").forEach((t) => t.animate([{ opacity: 0 }, { opacity: 1 }], { ...B, duration: 300, delay: 260 + segs.length * 230 }));
  const big = card.querySelector(".mp-big");
  if (big?.dataset.to) {
    const ccy = big.dataset.ccy || undefined;
    mpCount(big, +big.dataset.from, +big.dataset.to, 260 + segs.length * 230, 180, (v) => fmtMoney(v, ccy));
  }

  const [rf, beta, erp, alpha] = card.querySelectorAll(".mp-in");
  // r_f: the year draws itself, today's dot pops and ripples, the value counts.
  if (rf) {
    const d = 380, line = rf.querySelector("polyline"), dot = rf.querySelector("circle.mp-f-rf");
    mpCount(rf.querySelector(".mp-t > span"), 0, 0, 800, d);
    if (line && dot) {
      line.animate([{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }],
        { ...B, duration: 800, delay: d, easing: "cubic-bezier(.65,0,.35,1)" });
      Object.assign(dot.style, { transformBox: "fill-box", transformOrigin: "center" });
      dot.animate([{ transform: "scale(0)" }, { transform: "scale(1)" }], { ...B, duration: 520, delay: d + 740, easing: E.spring });
      [0, 220].forEach((k) => mpRing(dot.ownerSVGElement, dot.getAttribute("cx"), dot.getAttribute("cy"), 3.2, "mp-l-rf", d + 780 + k, 5.5));
      rf.querySelector("text.mp-c-rf")?.animate([{ opacity: 0, transform: "translateX(-6px)" }, { opacity: 1, transform: "none" }],
        { ...B, duration: 380, delay: d + 820, easing: E.out });
    }
    rf.querySelectorAll(".mp-ladder > *").forEach((s, i) => s.animate([{ opacity: 0 }, { opacity: 1 }], { ...B, duration: 260, delay: d + i * 90 }));
  }
  // β: the days burst out of the origin in six waves, the slope grows out of
  // it, then the used β drops onto the number line.
  if (beta) {
    const d = 460;
    beta.querySelectorAll(".mpa-dots > g").forEach((g, i) => g.animate(
      [{ transform: "scale(0)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }],
      { ...B, duration: 640, delay: d + i * 60, easing: E.spring }));
    beta.querySelector(".mpa-fit")?.animate([{ transform: "scale(0)" }, { transform: "scale(1)" }], { ...B, duration: 560, delay: d + 420, easing: E.spring });
    beta.querySelector(".mpa-used")?.animate([{ transform: "translateY(-16px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { ...B, duration: 560, delay: d + 760, easing: E.spring });
  }
  // ERP: the marker slides in from 3% and springs onto the premium in use;
  // each market it passes pulses, and a ring marks where it lands.
  const tick = erp?.querySelector(".mpa-tick");
  if (tick) {
    const d = 540, from = +tick.dataset.from, x = +tick.dataset.x, y = +tick.dataset.y;
    tick.animate([{ transform: `translateX(${from}px)` }, { transform: "none" }], { ...B, duration: 1150, delay: d, easing: E.spring });
    erp.querySelectorAll("circle.mp-dot, circle.mp-dot-lit").forEach((c) => {
      const f = 1 - (x - +c.getAttribute("cx")) / -from;
      if (!(f >= 0 && f <= 1.02)) return;
      Object.assign(c.style, { transformBox: "fill-box", transformOrigin: "center" });
      c.animate([{ transform: "scale(1)" }, { transform: "scale(1.9)" }, { transform: "scale(1)" }], { duration: 320, delay: d + f * 300 });
    });
    mpRing(tick.ownerSVGElement, x, y, 5, "mp-l-erp", d + 370, 4);
    erp.querySelector(".mpa-inuse")?.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
      { ...B, duration: 320, delay: d + 400, easing: E.out });
  }
  // α: the distribution blooms out of its baseline, then the stock's marker drops in.
  if (alpha) {
    const d = 620;
    alpha.querySelector(".mpa-bloom")?.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { ...B, duration: 760, delay: d, easing: E.soft });
    alpha.querySelector(".mpa-mark")?.animate([{ transform: "translateY(-14px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { ...B, duration: 520, delay: d + 480, easing: E.spring });
  }
}

// Fold back into the price: everything inside jumps to rest, the clip closes.
function mpClose(tip) {
  const card = tip.querySelector(".mp-card");
  if (!card || mpReduced()) return null;
  card.getAnimations({ subtree: true }).forEach((a) => a.finish());
  return card.animate([{ clipPath: MP_CLIP.open, opacity: 1 }, { clipPath: MP_CLIP[card.dataset.from || "top"], opacity: 0.6 }],
    { duration: 240, easing: MP_EASE.in, fill: "forwards" });
}
TIP_MOTION["model-price"] = { open: mpOpen, close: mpClose };

/* The readouts box under the chart (it replaces the range strip while σ or μ
 * is on) and the assumptions footnote. */
function renderFcReadouts() {
  const el = $("#m-fc-ro");
  if (!el) return;
  if (!fcOn()) { el.style.display = "none"; return; }
  el.style.display = "";
  const d = DETAIL.fc[DETAIL.fcH], ccy = DETAIL.data.currency;
  // Hovering a cell with a band lights that part of the curve (fcDraw); its
  // tip leads with the formula (`texSrc`, typeset by the shared tooltip).
  // A `{rich}` tip is a RICH_TIPS card (the model price's), not text.
  const cell = (k, v, cls, tip, band, texSrc) => `<div${tip?.rich ? ` data-rich-tip="${tip.rich}"${CLICK_TIPS.has(tip.rich) ? ` role="button"${clickHinted() ? ' class="click-hint"' : ""}` : ""}` : tip ? ` data-tip="${escapeHtml(tip)}"` : ""}${texSrc ? ` data-tip-tex="${escapeHtml(texSrc)}"` : ""}${band ? ` data-fc-band="${band}" tabindex="0"` : ""}>` +
    `<span>${k}</span><b${cls ? ` class="${cls}"` : ""}>${v}</b></div>`;
  const pct = (v) => (v * 100).toFixed(0) + "%";
  const sgn = (v) => (v >= 0 ? "+" : "") + v.toFixed(0) + "%";
  const money = (v) => fmtMoney(v, ccy);
  const link = ` · <a href="#" data-fc-settings>Model &amp; assumptions</a>`;
  if (!d) { el.innerHTML = `<div class="m-fc-grid"><div class="m-fc-wait">Pricing ${escapeHtml(DETAIL.row.symbol)}’s options…</div></div>`; return; }
  if (!d.ok) {
    const why = d.reason === "no_options" ? `No listed options for ${escapeHtml(d.symbol)} or a US line of the same company.`
      : d.reason === "no_expiry" ? `No options expiry near ${d.horizon === 365 ? "12" : "3"} months for ${escapeHtml(d.symbol)} (${escapeHtml(d.detail || "")}).`
      : d.reason === "thin" ? `The ${escapeHtml(d.chain_symbol || d.symbol)} chain for ${escapeHtml(d.expiry || "this horizon")} is too thin to trust its tails: ${escapeHtml(d.quality?.why || "")}.`
      : "Couldn't reach the options data. Try again in a minute.";
    el.innerHTML = `<div class="m-fc-foot">${why}${link}</div>`;
    return;
  }
  const mode = fcMode(d);
  const hist = d.source === "history";
  const fx = d.fx;
  const via = d.chain_symbol !== d.symbol
    ? ` Priced on ${escapeHtml(d.chain_symbol)} (US), shown in ${escapeHtml(ccy || "")}${fx
      ? `: ${escapeHtml(fx.pair)} risk added (σ ${(fx.sigma * 100).toFixed(1)}% from ${escapeHtml(fx.source)}, ρ ${fx.rho.toFixed(2)}, no expected FX move).`
      : " at today’s ratio; FX risk not modelled."}` : "";
  const q = d.quality;
  const qual = hist ? ""
    : q.smile === "ssvi" ? ` ✓ ${q.quotes} quotes at this expiry, ${q.surface_quotes} over ${q.surface_slices} expiries · surface fit ${q.surface_rmse_volpts.toFixed(2)} vol pts.`
    : ` ✓ ${q.quotes} quotes · smile fit ${q.svi_rmse_volpts.toFixed(2)} vol pts.`;
  const fb = d.fallback;
  const fbWhy = !fb ? "" : fb.reason === "no_options" ? "No listed options"
    : fb.reason === "no_expiry" ? `No options expiry near ${d.horizon === 365 ? "12" : "3"} months`
    : `The ${escapeHtml(fb.chain_symbol || d.symbol)} options are too thin${fb.why ? ` (${escapeHtml(fb.why)})` : ""}`;
  const srcTxt = hist
    ? `${fbWhy}, so this is estimated from history: β ${q.beta_market.toFixed(2)} × the market (${escapeHtml(q.proxy)}, ${escapeHtml(q.market_source)}) plus its own ${(q.own_vol * 100).toFixed(0)}% volatility, from ${q.weeks} weeks of ${escapeHtml(q.series || d.symbol)}, reverting from the last quarter to the 3-year level. Rate ${(d.rf * 100).toFixed(1)}% (${escapeHtml(d.rate_source)}).`
    : q.anchors
      ? `σ from ${escapeHtml(d.chain_symbol)} options, read at exactly ${d.horizon === 365 ? "12" : "3"} months off a surface fitted across all its expiries, between the most liquid ones either side (${q.anchors[0]} and ${q.anchors[1]} days out);`
      : `σ from ${escapeHtml(d.chain_symbol)} options, expiring ${fcFmtDate(new Date(d.expiry + "T12:00:00"))}${q.smile === "ssvi" ? " (a surface fitted across all its expiries: too few strikes for one)" : ""};`;
  // Quotes belong to a session: on a weekend or holiday, Friday's close
  // (options_density._session). Say so, and when the chain is a stand-in.
  const asofD = q.asof ? new Date(q.asof + "T12:00:00") : null;
  const todayIso = (() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; })();
  const asofTxt = !asofD || hist ? ""
    : q.snapshot ? ` Options as of the ${asofD.toLocaleDateString(undefined, { weekday: "short" })} ${fcFmtDate(asofD)} close: Yahoo's quotes are blank right now, so the last chain that passed is used.`
    : q.asof !== todayIso ? ` Options as of the ${asofD.toLocaleDateString(undefined, { weekday: "short" })} ${fcFmtDate(asofD)} close.` : "";
  const mk = fcMarks(d), m = d.model, mdl = fcModelAt(d);
  const ev = DETAIL.events;
  const dyTxt = !ev || ev.div_yield_ttm == null ? "" : ` Dividend yield ${ev.div_yield_ttm > 0 ? (ev.div_yield_ttm * 100).toFixed(2) + "%" : "none"} (last 12 months).`;
  const tex = (src, txt) => window.katex ? katex.renderToString(src, { throwOnError: false, strict: false }) : txt;
  const hl = fcHLabel(d.horizon);
  const kx = (t) => String(t).replace(/[\\{}$%&#_^~]/g, (c) => (c === "\\" ? "" : c === "~" || c === "^" ? "" : "\\" + c));
  const pp = (v, k = 2) => `${(v * 100).toFixed(k)}%`;
  const expTxt = fcFmtDate(new Date(d.expiry + "T12:00:00"));
  // The app's one model (capm.py): its decomposition, its beta, its words.
  const bm = m ? m.beta_meta || {} : {};
  const bHow = bm.method === "bswa" ? `${bm.years || 3}Y daily` : bm.method === "ols1y" ? "1Y daily OLS" : bm.method === "ols" ? `${bm.years || 3}Y daily OLS` : bm.method === "weekly" ? `${Math.max(bm.years || 3, 2)}Y weekly` : "prior";
  const fitTxt = bm.fit_r2 != null ? `A fund: measured against the index that explains it best, ${bm.proxy_name} (R² ${(+bm.fit_r2).toFixed(2)} of weekly returns), out of its home market, the S&P 500, STOXX Europe 600, MSCI ACWI and Emerging Markets. `
    : bm.fit_best_r2 != null ? `A fund no market index explains (best R² ${(+bm.fit_best_r2).toFixed(2)} of weekly returns), like gold or bonds: measured against its home market with plain OLS — Welch’s winsorising is built for stocks and pulls a weakly correlated asset toward 1. ` : "";
  const viaTxt = bm.via ? ` · via ${escapeHtml(bm.via)}` : "";
  const bW = bm.shrink_eff ?? bm.shrink ?? 0.9;
  const zeroTxt = bm.zero > 0.01 && bW < (bm.shrink ?? 0.9) - 0.005 ? ` It closed unchanged on ${(bm.zero * 100).toFixed(1)}% of days (thin trading or a coarse tick), which reads a daily beta too low, so the shrink is ${Math.round((1 - bW / (bm.shrink ?? 0.9)) * 100)}% stronger than usual.` : "";
  const betaCell = !m ? "" : cell("Beta", `${m.beta.toFixed(2)} <small>${bm.method === "prior" ? "prior · too little history" : `vs ${escapeHtml(bm.proxy_name || "")} · ${bHow}`}${viaTxt}</small>`, "",
    (bm.via ? `Measured on ${bm.via}, the company’s home line: a secondary listing trades the same company, and its venue’s index is not its market. ` : "") + fitTxt + (bm.method === "prior"
      ? `Under 151 trading days of history against ${bm.proxy_name || "its market"}, so the prior: β = 1.`
      : bm.method === "weekly" && bm.fit_r2 != null
      ? `Friday-to-Friday returns in the index’s currency over ${Math.max(bm.years || 3, 2)} years, with one week’s lag (the fund closes hours from that market, which makes daily returns read a beta too low), raw ${(+bm.raw).toFixed(2)}, shrunk ${Math.round((1 - bW) * 100)}% toward 1.`
      : bm.method === "weekly"
      ? `No home index for this exchange, so the S&P 500 stands in: Friday-to-Friday returns in USD over ${Math.max(bm.years || 3, 2)} years (its close is hours from New York’s, which makes daily returns read a beta near zero), raw ${(+bm.raw).toFixed(2)}, shrunk ${Math.round((1 - bW) * 100)}% toward 1, harder than a daily beta: the fit to a market in another session is weak.`
      : bm.method === "ols" ? `${bm.n_days} joint trading days of daily returns against ${bm.proxy_name}, plain OLS, raw ${(+bm.raw).toFixed(2)}, shrunk ${Math.round((1 - bW) * 100)}% toward 1.`
      : `The app’s beta: ${bm.n_days} joint trading days of daily returns against ${bm.proxy_name} in local currency, slope-winsorised and age-weighted (Welch’s BSWA)${bm.method === "ols1y" ? " — under a year of history, so a plain 1-year OLS" : ""}, raw ${(+bm.raw).toFixed(2)}, shrunk ${Math.round((1 - bW) * 100)}% toward 1.${bm.backtested === false ? " This market's index was not in the backtest." : ""}${zeroTxt}`),
    null, String.raw`\beta = 1 + ${bW.toFixed(2)}\,(\hat\beta - 1) = ${m.beta.toFixed(2)}`);
  const am = m ? m.alpha_meta || {} : {};
  const muTxt = mode.mu === "options" ? "μ from the options: the risk-neutral curve, mean = forward (it includes the risk premium)."
    : !m ? ""
    : DETAIL.showMu ? ` Model price: CAPM in ${escapeHtml(m.rf_ccy || ccy || "")}, ${pp(m.rf)} (${escapeHtml(m.rf_source)}) + β ${m.beta.toFixed(2)} × ${pp(m.erp, 1)} premium${am.reason === "no_targets" ? "; no analyst targets, so no tilt" : `, plus the analysts’ tilt α ${m.alpha >= 0 ? "+" : ""}${pp(m.alpha)}`}; S₀·e^(μT) at the expiry.`
    : ` μ off: pure CAPM, ${pp(m.rf)} (${escapeHtml(m.rf_source)}) + β ${m.beta.toFixed(2)} × ${pp(m.erp, 1)} premium = ${pp(m.mu_capm)} a year${am.reason === "no_targets" ? "" : `; the analysts’ tilt (α ${m.alpha >= 0 ? "+" : ""}${pp(m.alpha)}) is left out`}.`;
  // Named by its date: the expiry is rarely exactly 3 or 12 months out, and
  // the grid's "Model 12M" is the same μ over exactly one year.
  const modelLabel = () => `Model price · ${fcFmtShort(new Date(d.expiry + "T12:00:00"))}${DETAIL.showMu ? "" : " · CAPM"}`;
  if (mode.kind === "mu") {
    if (!mdl) { el.innerHTML = `<div class="m-fc-foot">No model price for this listing.${link}</div>`; return; }
    el.innerHTML = `<div class="m-fc-grid">
      ${cell(modelLabel(), `${money(mdl.price)} <small>${sgn((mdl.price / d.s0 - 1) * 100)} · μ ${pp(mdl.mu, 1)}</small>`, "", { rich: "model-price" }, "mean")}
      ${cell("Model price · 1 year", `${money(d.s0 * Math.exp(mdl.mu))} <small>${sgn((Math.exp(mdl.mu) - 1) * 100)}</small>`, "", "The same μ over exactly one year: S₀·e^μ, the grid’s and the export’s Model 12M.")}
      ${betaCell}
      ${cell("Street target (12M)", mk ? `${money(mk.mean)} <small>${mk.n ? `${mk.n} firms · ` : ""}not a forecast</small>` : "—", "amb",
        mk ? `The firms’ mean 12-month target${mk.low12 != null ? `, range ${money(mk.low12)} – ${money(mk.high12)}` : ""}. A reference: targets have not ranked 12-month returns (IC 0.01–0.03), so only their relative optimism enters the model, as α.` : "")}
    </div><div class="m-fc-foot">σ off: the model path alone, from today’s price to the model price, no randomness.${muTxt}${dyTxt}${hist ? " " + srcTxt : ""}${via}${link}</div>`;
    return;
  }
  const sim = fcSimulate(d, mode);
  const s20 = fcStats(sim, d.s0 * 0.8, FC_ZONE.steps);
  // Hist./Imp.: both annualised vols of log returns, on the same listing
  // (the chain's, in its currency), so they compare directly.
  const vo = d.vol || {};
  const vpct = (v) => (v != null && isFinite(v) ? (v * 100).toFixed(0) + "%" : "—");
  const volTip = `Hist.: the last year’s daily log returns of ${vo.symbol || d.symbol}, annualised (sample sd × √252). `
    + (vo.implied != null ? `Imp.: the at-the-money implied vol of the ${vo.implied_symbol || d.chain_symbol} options${vo.implied_days ? ` ${Math.round(vo.implied_days)} days out` : ""}, per year. Both on the same listing and currency, so they compare directly: Imp. above Hist. means the options price more movement than the last year had.`
      : "Imp.: no usable options, so none.");
  // "Pr[S_12M > €35]": the horizon names S_T and the threshold is a price in
  // the display currency (fmtMoneyThreshold), escaped for KaTeX's text mode.
  const prTex = (op, v) => tex(String.raw`\Pr[S_{\text{${hl}}} ${op === ">" ? ">" : "\\ge"} \text{${kx(fmtMoneyThreshold(v, ccy))}}]`,
    `Pr[S_${hl} ${op === ">" ? ">" : "≥"} ${fmtMoneyThreshold(v, ccy)}]`);
  const d12 = DETAIL.fc[365];
  const auto = d.horizon === 91 && d12 && !d12.ok
    ? d12.reason === "thin" ? ` The 12-month chain is too thin to trust its tails (${escapeHtml(d12.quality?.why || "")}), so this shows 3 months.`
      : d12.reason === "no_expiry" ? ` No options expiry near 12 months (${escapeHtml(d12.detail || "")}), so this shows 3 months.` : ""
    : "";
  // The σ that drew the curve: kappa x implied (plus FX), or history's.
  const cvq = d.curves[mode.curve];
  const sigNow = Math.sqrt(cvq.var_x / d.T);
  const sigTxt = hist ? "" : ` Curve σ ${(sigNow * 100).toFixed(0)}%${mode.curve === "rn" ? " (implied" : ` (κ ${d.kappa.toFixed(2)} × implied ${(d.sigma_q * 100).toFixed(0)}%`}${fx ? " + FX" : ""}).`;
  // Each tip leads with its formula; S_T is the price at the options' expiry.
  const S_ = String.raw`S_{\text{${hl}}}`, M = (v) => String.raw`\text{${kx(money(v))}}`;
  const pUp = fcCurveAbove(sim, d.s0), p20 = 1 - fcCurveAbove(sim, d.s0 * 0.8);
  const q05 = fcCurveQ(sim, 0.05), q25 = fcCurveQ(sim, 0.25), q50 = fcCurveQ(sim, 0.5), q75 = fcCurveQ(sim, 0.75), q95 = fcCurveQ(sim, 0.95);
  const P = (v) => kx(pct(v));
  // The Street's 12-month target is a reference level: the chance of ending
  // at or above it on the expiry, said as such. Without targets, +20%.
  const consCell = mk
    ? cell(prTex(">=", mk.mean), `${pct(fcCurveAbove(sim, mk.mean))} <small>Street target${d.horizon === 365 ? "" : " (12M)"}</small>`, "amb",
      `The chance the price ends at or above the Street’s mean 12-month target (${money(mk.mean)}${mk.n ? `, ${mk.n} firms` : ""}) on ${expTxt}. The target is a reference, not a forecast: only the analysts’ relative optimism enters the model, as α. Shaded amber on the chart.`,
      "cons", String.raw`\Pr[${S_} \ge ${M(mk.mean)}] = ${P(fcCurveAbove(sim, mk.mean))}`)
    : cell(prTex(">=", d.s0 * 1.2), `${pct(fcCurveAbove(sim, d.s0 * 1.2))} <small>+20%</small>`, "",
      `The chance the price ends 20% or more above today’s (${money(d.s0 * 1.2)} or more) on ${expTxt}. Shaded green on the chart.`,
      "p20", String.raw`\Pr[${S_} \ge 1.2\,S_0] = ${P(fcCurveAbove(sim, d.s0 * 1.2))}`);
  const meanCell = mode.mu === "options"
    ? cell("Forward · risk-neutral mean", `${money(sim.mean)} <small>${sgn((sim.mean / d.s0 - 1) * 100)}</small>`, "",
      "The mean under the options’ own (risk-neutral) measure: the forward price.", "mean", String.raw`\mathbb{E}^{Q}[${S_}] = ${M(sim.mean)}`)
    : cell(modelLabel(), `${money(mdl ? mdl.price : sim.mean)} <small>${sgn(((mdl ? mdl.price : sim.mean) / d.s0 - 1) * 100)}${mdl ? ` · μ ${pp(mdl.mu, 1)}` : ""}</small>`, "",
      { rich: "model-price" }, "mean");
  el.innerHTML = `<div class="m-fc-grid">
    ${cell(prTex(">", d.s0), pct(pUp), "pos", `The chance the price is above today’s (${money(d.s0)}) on ${expTxt}. Shaded green on the chart.`,
      "up", String.raw`\Pr[${S_} > S_0] = ${P(pUp)}`)}
    ${meanCell}
    ${cell("Median · 50% range", `${money(q50)} · ${money(q25)} – ${money(q75)}`, "",
      `The middle half of outcomes: on ${expTxt} the price ends inside this range half the time, a quarter of the time below it and a quarter above. The median is ${money(q50)}. Highlighted on the chart.`,
      "50", String.raw`\Pr[${M(q25)} \le ${S_} \le ${M(q75)}] = 50\%`)}
    ${cell("90% range", `${money(q05)} – ${money(q95)}`, "",
      `A wide but likely range: on ${expTxt} the price ends inside it nine times in ten, below it one time in twenty and above it one time in twenty. Highlighted on the chart.`,
      "90", String.raw`\Pr[${M(q05)} \le ${S_} \le ${M(q95)}] = 90\%`)}
    ${cell("Falls 20% or more", `${(p20 * 100).toFixed(1)}% <small>by the end · ${pct(s20.touch)} at some point</small>`, "neg",
      `The chance of ending at least 20% below today (${money(d.s0 * 0.8)} or less) on ${expTxt}, and of trading there at any time before, even if it recovers. Shaded red on the chart.`,
      "20", String.raw`\Pr[${S_} \le 0.8\,S_0] = ${kx((p20 * 100).toFixed(1) + "%")}`)}
    ${consCell}
    ${betaCell || cell("Beta", "—")}
    ${cell("Hist. / Imp. Volatility", `${vpct(vo.hist)} / ${vpct(vo.implied)}`, "", volTip, null,
      String.raw`\sigma_{\text{hist}} = ${kx(vpct(vo.hist))} \quad \sigma_{\text{imp}} = ${kx(vpct(vo.implied))}`)}
  </div><div class="m-fc-foot">${srcTxt}${sigTxt}${muTxt}${auto}
    Paths: bridges to this curve${hist ? "" : " with earnings jumps"}.${via}${asofTxt} A chance, not a prediction.${qual}${dyTxt}${link}</div>`;
  if (mode.mu !== "options") _RICH_TIP.warm("model-price");
}

/* The chart's own summary line: range return, benchmark returns, bar frequency,
 * MA legend. */
function renderChartInfoDefault() {
  const g = DETAIL.geom;
  if (!g) return;
  renderFcReadouts();
  if (fcOn()) { $("#m-range-info").style.display = "none"; return; }
  const { stock, spy, sec, t0, t1, interval } = g;
  const range = DETAIL.range;
  const sPct = ((stock[stock.length - 1][1] / stock[0][1] - 1) * 100);
  const sCls = sPct >= 0 ? "pos" : "neg";
  const parts = [`<span><b class="${sCls}">${(sPct>=0?"+":"")+sPct.toFixed(2)}%</b> · ${range} (${DETAIL.data.symbol})</span>`];
  if (spy) {
    const p = (spy[spy.length-1][1] / spy[0][1] - 1) * 100;
    parts.push(`<span><b class="${p>=0?"pos":"neg"}">${(p>=0?"+":"")+p.toFixed(2)}%</b> · S&amp;P 500</span>`);
  }
  if (sec) {
    const p = (sec[sec.length-1][1] / sec[0][1] - 1) * 100;
    parts.push(`<span><b class="${p>=0?"pos":"neg"}">${(p>=0?"+":"")+p.toFixed(2)}%</b> · ${DETAIL.data.sector_etf || "Sector"}</span>`);
  }
  for (const n of SMA_PERIODS) {
    if (!DETAIL.sma[n]) continue;
    parts.push(`<span class="m-sma-key"><i style="background:${SMA_COLORS[n]}"></i>SMA ${n} · ${barLabel(interval)}</span>`);
  }
  parts.push(`<span style="margin-left:auto">${fmtDateMDY(t0)} → ${fmtDateMDY(t1)} · ${barLabel(interval)}</span>`);
  const info = $("#m-range-info");
  info.innerHTML = parts.join("");
  info.style.display = "flex";
}

function attachChartInteraction() {
  const g = DETAIL.geom;
  const lines = [
    { label: DETAIL.data.symbol, pts: g.stock, dot: $("#m-dot") },
    g.spy && { label: "S&P 500", pts: g.spy, dot: $("#m-dot-sp") },
    g.sec && { label: DETAIL.data.sector_etf || "Sector", pts: g.sec, dot: $("#m-dot-sec") },
  ].filter(Boolean);
  const common = { svg: $("#m-svg"), overlay: $("#m-overlay"), geom: g, lines };
  const tipBars = chartTypeUsesRange(g.type) ? g.bars : g.volBars;
  attachChartHover({
    ...common, tt: $("#m-tt"), cv: $("#m-cross-v"), ch: $("#m-cross-h"),
    head: (p) => {
      // The bar under the crosshair (bucketed on long ranges): O/H/L/C for the
      // range types and its volume; the Line/Area types show the close.
      const bar = barAtTime(tipBars, p[0]);
      const money = (v) => fmtMoney(v, DETAIL.data.currency);
      const price = chartTypeUsesRange(g.type) ? "" : `<div class="tt-row"><span>Price</span><b>${money(p[1])}</b></div>`;
      return price + barTipRows(bar, g.type, money, fmtCompactNum);
    },
  });
  attachRangeBrush({ ...common, selRect: $("#m-sel"), badge: $("#m-measure"), onUpdate: renderModalPriceBlock });
}

/* Crosshair + tooltip, shared by both charts. lines[0] is the main series (the
 * crosshair follows it); every line gets a dot and its return since the
 * window's first bar. `head(point)` adds rows above them (e.g. price). */
function attachChartHover({ svg, overlay, tt, cv, ch, geom: g, lines, head }) {
  const host = tt.parentElement;
  const main = lines[0].pts;
  overlay.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect();
    const px = Math.max(g.padL, Math.min(g.W - g.padR, (e.clientX - r.left) * (g.W / r.width)));
    const i = nearestPointIdx(main, g.xInv ? g.xInv(px) : g.t0 + (px - g.padL) / (g.W - g.padL - g.padR) * (g.t1 - g.t0));
    if (i < 0) return;
    const t = main[i][0], x = g.xScale(t), y = g.yScale(main[i][1]);
    cv.setAttribute("x1", x); cv.setAttribute("x2", x);
    ch.setAttribute("y1", y); ch.setAttribute("y2", y);
    cv.style.opacity = ch.style.opacity = 1;
    let rows = head ? head(main[i]) : "";
    for (const { label, pts, dot } of lines) {
      const j = nearestPointIdx(pts, t);
      if (j < 0) continue;
      dot.setAttribute("cx", g.xScale(pts[j][0]));
      dot.setAttribute("cy", g.yScale(pts[j][1]));
      dot.style.opacity = 1;
      const p = (pts[j][1] / pts[0][1] - 1) * 100;
      rows += `<div class="tt-row"><span>${escapeHtml(label)}</span><b class="${p >= 0 ? "pos" : "neg"}">${fmtPctSigned(p)}</b></div>`;
    }
    tt.innerHTML = `<div class="tt-date">${fmtDateMDY(t)}</div>${rows}`;
    tt.classList.add("show");
    const hr = host.getBoundingClientRect();
    tt.style.left = Math.min(e.clientX - hr.left + 12, Math.max(6, host.clientWidth - tt.offsetWidth - 6)) + "px";
    tt.style.top = Math.max(6, e.clientY - hr.top - 8) + "px";
  });
  overlay.addEventListener("mouseleave", () => {
    for (const el of [cv, ch, ...lines.map(l => l.dot)]) el.style.opacity = 0;
    tt.classList.remove("show");
  });
}
