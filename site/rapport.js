/* Rapportsiden: indsætter dynamiske tabeller og nøgletal. */
"use strict";

function yearTable(S, table, key) {
  const start = key === "total" ? S.firstTotal : 0;
  const gs = groups(S, start, S.n - 1, (d) => d.slice(0, 4));
  table.textContent = "";
  const thead = el("thead");
  const g = el("tr", { class: "group" }); g.append(el("th"));
  for (const z of ZONES) g.append(el("th", { colspan: 4 }, ZONE_LABEL[z]));
  const h = el("tr"); h.append(el("th", {}, "År"));
  for (const _ of ZONES) for (const s of ["VWAP", "TWAP", "Forskel", "%"]) h.append(el("th", {}, s));
  thead.append(g, h); table.append(thead);
  const tb = el("tbody");
  const addRow = (label, r, strong) => {
    const tr = el("tr", strong ? { class: "sel" } : {});
    tr.append(el("td", {}, label));
    for (const z of ZONES) {
      const m = r[z];
      tr.append(el("td", {}, fmt(m.vwap, 3)), el("td", {}, fmt(m.twap, 3)),
        el("td", { class: m.diff >= 0 ? "pos" : "neg" }, fmtSigned(m.diff, 3)),
        el("td", { class: m.pct >= 0 ? "pos" : "neg" }, fmtSigned(m.pct, 1)));
    }
    tb.append(tr);
  };
  for (const y of gs) addRow(y.key + (y.i1 - y.i0 + 1 < 365 ? "*" : ""), aggregate(S, y.i0, y.i1, key));
  addRow(`Hele perioden`, aggregate(S, start, S.n - 1, key), true);
  table.append(tb);
}

(async () => {
  const [daily, meta, sens] = await Promise.all([
    loadJSON("data/daily.json"), loadJSON("data/meta.json"), loadJSON("data/sensitivity.json")]);
  const S = buildStore(daily);
  const last = S.dates[S.n - 1];
  document.getElementById("stamp").textContent = `Data til og med ${fmtDate(last)}`;
  document.getElementById("cover").textContent =
    `Data ${fmtDate(S.dates[0])} – ${fmtDate(last)} · sidst opdateret ${new Date(meta.genereret).toLocaleString("da-DK", { dateStyle: "long", timeStyle: "short" })}`;
  document.getElementById("dsoNames").textContent = `DK1: ${meta.netselskaber.DK1}; DK2: ${meta.netselskaber.DK2}`;

  yearTable(S, document.getElementById("tSpot"), "spot");
  yearTable(S, document.getElementById("tTotal"), "total");

  const a = aggregate(S, 0, S.n - 1, "spot");
  const t = aggregate(S, S.firstTotal, S.n - 1, "total");
  // seneste hele kalenderår
  const lastFullYear = last.endsWith("12-31") ? +last.slice(0, 4) : +last.slice(0, 4) - 1;
  const gy = groups(S, 0, S.n - 1, (d) => d.slice(0, 4)).find((g) => +g.key === lastFullYear);
  const ly = aggregate(S, gy.i0, gy.i1, "spot");
  const p = document.getElementById("summary"); p.textContent = "";
  p.append(
    `Over hele perioden ${S.dates[0].slice(0, 4)}–${last.slice(0, 4)} er den forbrugsvægtede spotpris for Danmark samlet `,
    el("b", {}, `${fmt(a.DK.vwap, 3)} DKK/kWh`), ` mod et tidsgennemsnit på ${fmt(a.DK.twap, 3)} DKK/kWh, dvs. `,
    el("b", {}, `${fmtSigned(a.DK.diff * 100, 2)} øre/kWh (${fmtSigned(a.DK.pct, 1)} %)`),
    ` (DK1: ${fmtSigned(a.DK1.pct, 1)} %, DK2: ${fmtSigned(a.DK2.pct, 1)} %). I ${lastFullYear} var forskellen `,
    el("b", {}, `${fmtSigned(ly.DK.pct, 1)} %`),
    ` (${fmtSigned(ly.DK.diff * 100, 2)} øre/kWh). For den samlede pris inkl. tariffer, elafgift og moms (fra ${S.dates[S.firstTotal].slice(0, 4)}) er forskellen `,
    el("b", {}, `${fmtSigned(t.DK.diff * 100, 2)} øre/kWh (${fmtSigned(t.DK.pct, 1)} %)`),
    `. Tidsdifferentierede nettariffer, der er højest i spidslasttimerne 17–21, og momsen øger typisk forskellen målt i øre. Faste beløb som elafgiften trækker derimod forskellen i procent ned.`);

  // følsomhed
  const ts = document.getElementById("tSens"); ts.textContent = "";
  const th = el("thead"); const hr = el("tr");
  for (const s of ["Område", "Periode", "TWAP", "(a) spline", "(b) fladt", "(a)−(b), øre", "(a)−(b), %*"]) hr.append(el("th", {}, s));
  th.append(hr); ts.append(th);
  const tb = el("tbody");
  for (const [area, r] of Object.entries(sens)) {
    const tr = el("tr");
    tr.append(el("td", {}, area), el("td", {}, `${fmtDate(r.fra)} – ${fmtDate(r.til)}`), el("td", {}, fmt(r.twap, 4)),
      el("td", {}, fmt(r.vwap_spline, 4)), el("td", {}, fmt(r.vwap_flad, 4)),
      el("td", {}, fmtSigned((r.vwap_spline - r.vwap_flad) * 100, 3)),
      el("td", {}, fmtSigned((r.vwap_spline - r.vwap_flad) / Math.abs(r.vwap_spline - r.twap) * 100, 1)));
    tb.append(tr);
  }
  ts.append(tb);
  document.getElementById("sensNote").textContent =
    "Spotpris i DKK/kWh. * Sidste kolonne: opsamplingens effekt i procent af den samlede VWAP−TWAP-forskel i perioden.";
  document.getElementById("metaNote").textContent =
    `Seneste pris i kilden: ${meta.seneste_pris.slice(0, 16)}. Seneste afregnede forbrug: ${meta.seneste_forbrug.slice(0, 16)}. Genereret ${meta.genereret}.`;
})().catch((e) => { document.getElementById("summary").textContent = "Kunne ikke indlæse data: " + e.message; });
