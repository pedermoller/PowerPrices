/* Værktøjssiden: periodevælger, nøgletal, diagrammer og årstabel. */
"use strict";

const state = { price: "spot", unit: "pct", marea: "DK", i0: 0, i1: 0 };
let S = null, META = null;

const $ = (id) => document.getElementById(id);

async function init() {
  const [daily, meta] = await Promise.all([loadJSON("data/daily.json"), loadJSON("data/meta.json")]);
  META = meta;
  S = buildStore(daily);
  $("stamp").textContent = `Data til og med ${fmtDate(S.dates[S.n - 1])} · opdateret ${new Date(meta.genereret).toLocaleString("da-DK", { dateStyle: "medium", timeStyle: "short" })}`;

  const years = [...new Set(S.dates.map((d) => d.slice(0, 4)))].reverse();
  for (const y of years) $("yearSel").append(el("option", { value: y }, y));

  setupSlider();
  bindControls();
  applyPreset("5y");
  window.addEventListener("resize", debounce(renderCharts, 150));
  $("app").classList.remove("loading");
}

function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }
const minIndex = () => (state.price === "total" ? S.firstTotal : 0);
const idxOf = (dateStr) => {
  // første indeks med dato >= dateStr
  let lo = 0, hi = S.n - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (S.dates[m] < dateStr) lo = m + 1; else hi = m; }
  return lo;
};

// ------------------------------------------------------------------ kontroller
function setupSlider() {
  for (const id of ["rFrom", "rTo"]) { $(id).min = 0; $(id).max = S.n - 1; $(id).step = 1; }
  $("dFrom").min = $("dTo").min = S.dates[0];
  $("dFrom").max = $("dTo").max = S.dates[S.n - 1];
  // årstal under slideren
  const ticks = $("ticks"); ticks.textContent = "";
  const years = groups(S, 0, S.n - 1, (d) => d.slice(0, 4));
  const every = years.length > 14 ? 3 : years.length > 7 ? 2 : 1;
  years.forEach((g, k) => {
    if (k % every) return;
    const s = el("span", {}, g.key);
    s.style.left = `${(g.i0 / (S.n - 1)) * 100}%`;
    ticks.append(s);
  });
  const onRange = (which) => () => {
    let a = +$("rFrom").value, b = +$("rTo").value;
    if (a > b) { if (which === "from") a = b; else b = a; }
    setRange(a, b);
  };
  $("rFrom").addEventListener("input", onRange("from"));
  $("rTo").addEventListener("input", onRange("to"));
  $("dFrom").addEventListener("change", () => { if ($("dFrom").value) setRange(idxOf($("dFrom").value), state.i1); });
  $("dTo").addEventListener("change", () => {
    if (!$("dTo").value) return;
    let j = idxOf($("dTo").value); if (S.dates[j] > $("dTo").value) j--;
    setRange(state.i0, j);
  });
}

function bindControls() {
  document.querySelectorAll("[data-price]").forEach((b) => b.addEventListener("click", () => {
    state.price = b.dataset.price;
    document.querySelectorAll("[data-price]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    $("totalNote").hidden = state.price !== "total";
    setRange(state.i0, state.i1);
  }));
  document.querySelectorAll("[data-unit]").forEach((b) => b.addEventListener("click", () => {
    state.unit = b.dataset.unit;
    document.querySelectorAll("[data-unit]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    renderYearChart();
  }));
  document.querySelectorAll("[data-marea]").forEach((b) => b.addEventListener("click", () => {
    state.marea = b.dataset.marea;
    document.querySelectorAll("[data-marea]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    renderMonthChart();
  }));
  document.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => applyPreset(b.dataset.preset)));
  $("yearSel").addEventListener("change", (e) => { if (e.target.value) applyPreset("year:" + e.target.value); });
}

function applyPreset(p) {
  const last = S.n - 1, lastDate = S.dates[last];
  const shift = (years, months = 0) => {
    const d = new Date(lastDate + "T12:00:00Z");
    d.setUTCFullYear(d.getUTCFullYear() - years); d.setUTCMonth(d.getUTCMonth() - months); d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  if (p === "all") setRange(0, last);
  else if (p === "5y") setRange(idxOf(`${+lastDate.slice(0, 4) - 4}-01-01`), last);
  else if (p === "12m") setRange(idxOf(shift(1)), last);
  else if (p === "ytd") setRange(idxOf(`${lastDate.slice(0, 4)}-01-01`), last);
  else if (p.startsWith("year:")) {
    const y = p.slice(5);
    const a = idxOf(`${y}-01-01`); let b = idxOf(`${+y + 1}-01-01`);
    if (S.dates[b] >= `${+y + 1}-01-01`) b--;
    setRange(a, b);
  }
  if (!p.startsWith("year:")) $("yearSel").value = "";
}

function setRange(a, b) {
  const m = minIndex();
  a = Math.max(m, Math.min(a, S.n - 1)); b = Math.max(m, Math.min(b, S.n - 1));
  if (a > b) [a, b] = [b, a];
  state.i0 = a; state.i1 = b;
  $("rFrom").value = a; $("rTo").value = b;
  $("dFrom").value = S.dates[a]; $("dTo").value = S.dates[b];
  const L = (a / (S.n - 1)) * 100, R = (b / (S.n - 1)) * 100;
  $("fill").style.left = `${L}%`; $("fill").style.width = `${R - L}%`;
  // lad den nederste slider ligge øverst når begge håndtag mødes ved højre kant
  $("rFrom").style.zIndex = a > S.n - 10 ? 3 : 1;
  const days = b - a + 1;
  $("lenTxt").textContent = days >= 365 ? `${nf(1).format(days / 365.25)} år` : `${days} dage`;
  render();
}

// ------------------------------------------------------------------ rendering
function render() {
  renderKPIs();
  renderCharts();
  renderTable();
}
function renderCharts() { renderYearChart(); renderMonthChart(); }

function renderKPIs() {
  const r = aggregate(S, state.i0, state.i1, state.price);
  $("kpiSub").textContent = `${fmtDate(S.dates[state.i0])} – ${fmtDate(S.dates[state.i1])} · ` +
    (state.price === "spot" ? "Day-ahead spotpris, ekskl. moms" : "Spotpris + nettariffer + elafgift, inkl. 25 % moms") + " · DKK/kWh";
  const box = $("kpis"); box.textContent = "";
  for (const z of ZONES) {
    const m = r[z];
    const card = el("div", { class: "kpi" });
    const name = el("div", { class: "name" });
    const sw = el("span", { class: "swatch" }); sw.style.background = zoneColor(z);
    name.append(sw, document.createTextNode(ZONE_LABEL[z]));
    card.append(name);
    if (!m) { card.append(el("p", { class: "muted" }, "Ingen data")); box.append(card); continue; }
    const hero = el("div", { class: "hero " + (m.pct >= 0 ? "pos" : "neg") });
    hero.append(document.createTextNode(fmtSigned(m.pct, 1) + " %"));
    card.append(hero, el("div", { class: "heroSub" }, "VWAP i forhold til TWAP"));
    const dl = el("dl");
    const row = (k, v, cls) => { dl.append(el("dt", {}, k)); const dd = el("dd", cls ? { class: cls } : {}, v); dl.append(dd); };
    row("VWAP (forbrugsvægtet)", fmt(m.vwap, 4));
    row("TWAP (tidsgennemsnit)", fmt(m.twap, 4));
    row("Forskel, DKK/kWh", fmtSigned(m.diff, 4), m.diff >= 0 ? "pos" : "neg");
    row("Forskel, øre/kWh", fmtSigned(m.diff * 100, 2), m.diff >= 0 ? "pos" : "neg");
    row("Forbrug, TWh", fmt(m.q / 1e6, 2));
    card.append(dl);
    box.append(card);
  }
}

function yearRows() {
  const gs = groups(S, minIndex(), S.n - 1, (d) => d.slice(0, 4));
  return gs.map((g) => ({ year: g.key, i0: g.i0, i1: g.i1, partial: g.i1 - g.i0 + 1 < 365, r: aggregate(S, g.i0, g.i1, state.price) }))
    .filter((y) => y.r.DK);
}

function legend(box, items, kind = "rect") {
  box.textContent = "";
  for (const it of items) {
    const s = el("span"); const i = el("i", kind === "line" || it.line ? { class: "line" } : {});
    i.style.background = it.color; s.append(i, document.createTextNode(it.label)); box.append(s);
  }
}

function barPath(x, y0, y1, w, r) {
  // Rektangel fra baseline y0 til dataende y1 med afrundede hjørner ved dataenden
  const h = Math.abs(y1 - y0); r = Math.min(r, h, w / 2);
  if (y1 <= y0) // positiv: op
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

function tooltipFor(container) {
  let tip = container.querySelector(".tooltip");
  if (!tip) { tip = el("div", { class: "tooltip", role: "status" }); container.append(tip); }
  return tip;
}
function showTip(container, tip, title, rows, px, py) {
  tip.textContent = "";
  tip.append(el("div", { class: "t" }, title));
  for (const r of rows) {
    const row = el("div", { class: "row" });
    const i = el("i"); i.style.background = r.color;
    row.append(i, el("b", {}, r.value), el("span", {}, r.label));
    tip.append(row);
  }
  tip.style.display = "block";
  const W = container.clientWidth, tw = tip.offsetWidth;
  tip.style.left = `${Math.min(Math.max(px + 14, 0), W - tw - 4)}px`;
  tip.style.top = `${py - 10}px`;
}

function renderYearChart() {
  const box = $("yChart"); box.textContent = "";
  const rows = yearRows();
  const unit = state.unit;
  const val = (m) => (unit === "pct" ? m.pct : m.diff * 100); // abs vises i øre for læsbarhed
  legend($("yLegend"), ZONES.map((z) => ({ label: ZONE_LABEL[z], color: zoneColor(z) })));
  const W = Math.max(box.clientWidth, 320), H = 300;
  const m = { l: 52, r: 8, t: 12, b: 28 };
  const vals = rows.flatMap((y) => ZONES.map((z) => val(y.r[z])));
  const nt = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 6);
  const ys = (v) => m.t + (H - m.t - m.b) * (1 - (v - nt.lo) / (nt.hi - nt.lo));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `Forskel mellem VWAP og TWAP pr. år i ${unit === "pct" ? "procent" : "øre pr. kWh"}` });
  const g = sv("g", { class: "grid" });
  const dec = decimalsFor(nt.step);
  for (const t of nt.ticks) {
    g.append(sv("line", { x1: m.l, x2: W - m.r, y1: ys(t), y2: ys(t) }));
    svg.append(sv("text", { x: m.l - 6, y: ys(t) + 3.5, "text-anchor": "end" }, fmt(t, dec) + (unit === "pct" ? " %" : "")));
  }
  svg.prepend(g);
  svg.append(sv("text", { x: 4, y: 10, "text-anchor": "start" }, unit === "pct" ? "%" : "øre/kWh"));
  const band = (W - m.l - m.r) / Math.max(rows.length, 1);
  const gap = 2, bw = Math.max(2, Math.min(18, (band * 0.78 - gap * 2) / 3));
  const tip = tooltipFor(box);
  const sel0 = S.dates[state.i0].slice(0, 4), sel1 = S.dates[state.i1].slice(0, 4);
  const labelEvery = band < 26 ? 3 : band < 38 ? 2 : 1;
  rows.forEach((y, k) => {
    const cx = m.l + band * (k + 0.5);
    const inSel = y.year >= sel0 && y.year <= sel1;
    const x0 = cx - (3 * bw + 2 * gap) / 2;
    const grp = sv("g", { tabindex: 0, class: "bar", "aria-label": `${y.year}: ` +
      ZONES.map((z) => `${z} ${fmtSigned(val(y.r[z]), 2)}`).join(", ") });
    grp.style.opacity = inSel ? 1 : 0.35;
    ZONES.forEach((z, j) => {
      const v = val(y.r[z]);
      grp.append(sv("path", { d: barPath(x0 + j * (bw + gap), ys(0), ys(v), bw, 4), fill: zoneColor(z) }));
    });
    // stor usynlig hit-flade
    grp.append(sv("rect", { x: cx - band / 2, y: m.t, width: band, height: H - m.t - m.b, fill: "transparent" }));
    const show = (ev) => {
      const rect = box.getBoundingClientRect();
      const px = ev.clientX != null ? ev.clientX - rect.left : cx * rect.width / W;
      const py = ev.clientY != null ? ev.clientY - rect.top : 20;
      showTip(box, tip, `${y.year}${y.partial ? " (delår)" : ""}`, ZONES.map((z) => ({
        color: zoneColor(z), label: `${z}  VWAP ${fmt(y.r[z].vwap, 3)} · TWAP ${fmt(y.r[z].twap, 3)}`,
        value: unit === "pct" ? fmtSigned(y.r[z].pct, 2) + " %" : fmtSigned(y.r[z].diff * 100, 2) + " øre" })), px, py);
    };
    grp.addEventListener("pointermove", show);
    grp.addEventListener("focus", show);
    grp.addEventListener("pointerleave", () => (tip.style.display = "none"));
    grp.addEventListener("blur", () => (tip.style.display = "none"));
    grp.addEventListener("click", () => applyPreset("year:" + y.year));
    svg.append(grp);
    if (k % labelEvery === 0 || k === rows.length - 1)
      svg.append(sv("text", { x: cx, y: H - m.b + 16, "text-anchor": "middle" }, labelEvery > 1 ? "'" + y.year.slice(2) : y.year));
  });
  svg.append(sv("line", { class: "baseline", x1: m.l, x2: W - m.r, y1: ys(0), y2: ys(0) }));
  box.prepend(svg);
}

function renderMonthChart() {
  const box = $("mChart"); box.textContent = "";
  const z = state.marea;
  const gs = groups(S, state.i0, state.i1, (d) => d.slice(0, 7));
  const pts = gs.map((g) => ({ key: g.key, r: aggregate(S, g.i0, g.i1, state.price)[z] })).filter((p) => p.r);
  const cV = zoneColor(z), cT = cssVar("--text-secondary");
  legend($("mLegend"), [{ label: `VWAP ${z === "DK" ? "DK samlet" : z}`, color: cV, line: true },
                        { label: "TWAP (tidsgennemsnit)", color: cT, line: true }]);
  if (pts.length < 2) { box.append(el("p", { class: "muted" }, "Vælg en periode på mindst to måneder for at se månedsforløbet.")); return; }
  const W = Math.max(box.clientWidth, 320), H = 280, m = { l: 52, r: 54, t: 12, b: 28 };
  const all = pts.flatMap((p) => [p.r.vwap, p.r.twap]);
  const nt = niceTicks(Math.min(0, ...all), Math.max(...all), 5);
  const xs = (k) => m.l + (W - m.l - m.r) * (k / (pts.length - 1));
  const ys = (v) => m.t + (H - m.t - m.b) * (1 - (v - nt.lo) / (nt.hi - nt.lo));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Månedlig VWAP og TWAP for ${z}` });
  const g = sv("g", { class: "grid" }); const dec = decimalsFor(nt.step);
  for (const t of nt.ticks) {
    g.append(sv("line", { x1: m.l, x2: W - m.r, y1: ys(t), y2: ys(t) }));
    svg.append(sv("text", { x: m.l - 6, y: ys(t) + 3.5, "text-anchor": "end" }, fmt(t, dec)));
  }
  svg.append(g);
  svg.append(sv("line", { class: "baseline", x1: m.l, x2: W - m.r, y1: ys(Math.max(0, nt.lo)), y2: ys(Math.max(0, nt.lo)) }));
  // x-akse: årstal ved januar, ellers måneder hvis kort periode
  const short = pts.length <= 18;
  const MON = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const yearsN = new Set(pts.map((p) => p.key.slice(0, 4))).size;
  const yEvery = yearsN > 12 ? 2 : 1;
  pts.forEach((p, k) => {
    const mo = +p.key.slice(5, 7);
    let lab = null;
    if (short) { if (k % (pts.length > 12 ? 2 : 1) === 0) lab = MON[mo - 1] + (mo === 1 || k === 0 ? " " + p.key.slice(2, 4) : ""); }
    else if (mo === 1 && (+p.key.slice(0, 4)) % yEvery === 0) lab = p.key.slice(0, 4);
    if (lab) svg.append(sv("text", { x: xs(k), y: H - m.b + 16, "text-anchor": "middle" }, lab));
  });
  const line = (acc, color) => sv("path", {
    d: pts.map((p, k) => `${k ? "L" : "M"}${xs(k).toFixed(1)},${ys(acc(p)).toFixed(1)}`).join(""),
    fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round" });
  svg.append(line((p) => p.r.twap, cT), line((p) => p.r.vwap, cV));
  // direkte labels ved enden
  const lastP = pts[pts.length - 1];
  let yV = ys(lastP.r.vwap), yT = ys(lastP.r.twap);
  if (Math.abs(yV - yT) < 13) { const mid = (yV + yT) / 2; const s = yV < yT ? -1 : 1; yV = mid + s * 6.5; yT = mid - s * 6.5; }
  svg.append(sv("text", { x: W - m.r + 6, y: yV + 4, style: `fill:${cssVar("--text-primary")}` }, "VWAP"));
  svg.append(sv("text", { x: W - m.r + 6, y: yT + 4 }, "TWAP"));
  // crosshair
  const cross = sv("line", { x1: 0, x2: 0, y1: m.t, y2: H - m.b, stroke: cssVar("--axis"), "stroke-width": 1, visibility: "hidden" });
  const dotV = sv("circle", { r: 4, fill: cV, stroke: cssVar("--surface-1"), "stroke-width": 2, visibility: "hidden" });
  const dotT = sv("circle", { r: 4, fill: cT, stroke: cssVar("--surface-1"), "stroke-width": 2, visibility: "hidden" });
  svg.append(cross, dotT, dotV);
  const hit = sv("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent", tabindex: 0 });
  svg.append(hit);
  const tip = tooltipFor(box);
  let focusK = pts.length - 1;
  const showK = (k, px, py) => {
    const p = pts[k]; const x = xs(k);
    for (const [e, v] of [[cross, null], [dotV, p.r.vwap], [dotT, p.r.twap]]) {
      e.setAttribute("visibility", "visible");
      if (v == null) { e.setAttribute("x1", x); e.setAttribute("x2", x); } else { e.setAttribute("cx", x); e.setAttribute("cy", ys(v)); }
    }
    const [yy, mm] = p.key.split("-");
    showTip(box, tip, `${MON[+mm - 1]} ${yy}`, [
      { color: cV, value: fmt(p.r.vwap, 3), label: "VWAP" },
      { color: cT, value: fmt(p.r.twap, 3), label: "TWAP" },
      { color: "transparent", value: fmtSigned(p.r.pct, 1) + " %", label: `forskel (${fmtSigned(p.r.diff * 100, 1)} øre)` }], px, py);
  };
  hit.addEventListener("pointermove", (ev) => {
    const rect = box.getBoundingClientRect(); const sx = W / rect.width;
    const x = (ev.clientX - rect.left) * sx;
    const k = Math.round(((x - m.l) / (W - m.l - m.r)) * (pts.length - 1));
    focusK = Math.max(0, Math.min(pts.length - 1, k));
    showK(focusK, ev.clientX - rect.left, ev.clientY - rect.top);
  });
  const hide = () => { tip.style.display = "none"; [cross, dotV, dotT].forEach((e) => e.setAttribute("visibility", "hidden")); };
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    focusK = Math.max(0, Math.min(pts.length - 1, focusK + (ev.key === "ArrowRight" ? 1 : -1)));
    const rect = box.getBoundingClientRect();
    showK(focusK, xs(focusK) * rect.width / W, 30); ev.preventDefault();
  });
  hit.addEventListener("focus", () => { const rect = box.getBoundingClientRect(); showK(focusK, xs(focusK) * rect.width / W, 30); });
  box.prepend(svg);
}

function renderTable() {
  const t = $("yTable"); t.textContent = "";
  const rows = yearRows();
  const thead = el("thead");
  const g = el("tr", { class: "group" }); g.append(el("th"));
  for (const z of ZONES) { const th = el("th", { colspan: 4 }, ZONE_LABEL[z]); g.append(th); }
  const h = el("tr"); h.append(el("th", {}, "År"));
  for (const _ of ZONES) for (const s of ["VWAP", "TWAP", "Forskel", "%"]) h.append(el("th", {}, s));
  thead.append(g, h); t.append(thead);
  const tb = el("tbody");
  const sel0 = S.dates[state.i0].slice(0, 4), sel1 = S.dates[state.i1].slice(0, 4);
  for (const y of rows.slice().reverse()) {
    const tr = el("tr", y.year >= sel0 && y.year <= sel1 ? { class: "sel" } : {});
    tr.append(el("td", {}, y.year + (y.partial ? "*" : "")));
    for (const z of ZONES) {
      const m = y.r[z];
      tr.append(el("td", {}, fmt(m.vwap, 3)), el("td", {}, fmt(m.twap, 3)),
        el("td", { class: m.diff >= 0 ? "pos" : "neg" }, fmtSigned(m.diff, 3)),
        el("td", { class: m.pct >= 0 ? "pos" : "neg" }, fmtSigned(m.pct, 1)));
    }
    tb.append(tr);
  }
  // hele perioden
  const all = aggregate(S, minIndex(), S.n - 1, state.price);
  const tr = el("tr"); tr.append(el("td", {}, `Hele perioden ${S.dates[minIndex()].slice(0, 4)}–${S.dates[S.n - 1].slice(0, 4)}`));
  tr.style.borderTop = "2px solid var(--axis)";
  for (const z of ZONES) {
    const m = all[z];
    tr.append(el("td", {}, fmt(m.vwap, 3)), el("td", {}, fmt(m.twap, 3)),
      el("td", { class: m.diff >= 0 ? "pos" : "neg" }, fmtSigned(m.diff, 3)),
      el("td", { class: m.pct >= 0 ? "pos" : "neg" }, fmtSigned(m.pct, 1)));
  }
  tb.append(tr);
  t.append(tb);
  const cap = el("caption", { class: "note", style: "caption-side:bottom;text-align:left;padding-top:6px" },
    "* Delår. Fed = år i den valgte periode. DK samlet: VWAP er den samlede forbrugsvægtede pris; TWAP er DK1- og DK2-tidsgennemsnittet vægtet med områdernes forbrug.");
  t.append(cap);
}

init().catch((e) => { document.getElementById("app").prepend(el("p", { class: "neg" }, "Kunne ikke indlæse data: " + e.message)); });
