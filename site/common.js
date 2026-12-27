/* Fælles: dataindlæsning, aggregering og formatering. */
"use strict";

const AREAS = ["DK1", "DK2"];
const ZONES = ["DK1", "DK2", "DK"];
const ZONE_LABEL = { DK1: "DK1 (Vestdanmark)", DK2: "DK2 (Østdanmark)", DK: "DK samlet" };
const ZONE_VAR = { DK1: "--series-1", DK2: "--series-2", DK: "--series-3" };
const FIELDS = ["q", "t", "spot_pq", "spot_pt", "total_pq", "total_pt",
                "energinet_pq", "energinet_pt", "dso_pq", "dso_pt", "elafgift_pq", "elafgift_pt"];

const nf = (d) => new Intl.NumberFormat("da-DK", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 3) => (v == null || !isFinite(v)) ? "–" : nf(d).format(v);
const fmtSigned = (v, d = 3) => {
  if (v == null || !isFinite(v)) return "–";
  const r = Math.round(v * 10 ** d) / 10 ** d; // fortegn efter afrunding (undgå "−0,0")
  return (r > 0 ? "+" : r < 0 ? "−" : "") + nf(d).format(Math.abs(r));
};
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const zoneColor = (z) => cssVar(ZONE_VAR[z]);
const fmtDate = (s) => { const [y, m, d] = s.split("-"); return `${+d}.${+m}.${y}`; };

async function loadJSON(path) {
  const r = await fetch(path, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Bygger præfiks-summer så enhver periode kan aggregeres i O(1). */
function buildStore(daily) {
  const n = daily.dates.length;
  const cum = {}, nulls = {};
  for (const a of AREAS) {
    cum[a] = {}; nulls[a] = {};
    for (const f of FIELDS) {
      const src = daily.areas[a][f] || [];
      const c = new Float64Array(n + 1), z = new Int32Array(n + 1);
      for (let i = 0; i < n; i++) {
        const v = src[i];
        c[i + 1] = c[i] + (v == null ? 0 : v);
        z[i + 1] = z[i] + (v == null ? 1 : 0);
      }
      cum[a][f] = c; nulls[a][f] = z;
    }
  }
  const firstTotal = daily.dates.findIndex((_, i) => daily.areas.DK1.total_pq[i] != null);
  return { dates: daily.dates, n, cum, nulls, firstTotal };
}

/** Nøgletal for dagindeks [i0, i1] (inkl.) og prisbegreb key ('spot'|'total'|...). */
function aggregate(S, i0, i1, key) {
  const out = {};
  const sum = (a, f) => S.cum[a][f][i1 + 1] - S.cum[a][f][i0];
  const hasNull = (a, f) => S.nulls[a][f][i1 + 1] - S.nulls[a][f][i0] > 0;
  let Q = 0, PQ = 0, QT = 0, ok = true;
  for (const a of AREAS) {
    if (hasNull(a, `${key}_pq`) || hasNull(a, "q")) { out[a] = null; ok = false; continue; }
    const q = sum(a, "q"), t = sum(a, "t");
    const pq = sum(a, `${key}_pq`), pt = sum(a, `${key}_pt`);
    const vwap = pq / q, twap = pt / t;
    out[a] = { vwap, twap, diff: vwap - twap, pct: (vwap / twap - 1) * 100, q };
    Q += q; PQ += pq; QT += q * twap;
  }
  if (ok) {
    // DK samlet: VWAP = samlet forbrugsvægtet pris; TWAP = områdernes TWAP vægtet med deres forbrug
    const vwap = PQ / Q, twap = QT / Q;
    out.DK = { vwap, twap, diff: vwap - twap, pct: (vwap / twap - 1) * 100, q: Q };
  } else out.DK = null;
  return out;
}

/** Grupperer dagindeks i [i0, i1] efter nøgle (fx år eller måned). */
function groups(S, i0, i1, keyFn) {
  const res = [];
  let cur = null;
  for (let i = i0; i <= i1; i++) {
    const k = keyFn(S.dates[i]);
    if (!cur || cur.key !== k) { cur = { key: k, i0: i, i1: i }; res.push(cur); }
    else cur.i1 = i;
  }
  return res;
}

function el(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs = {}, text) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

/** "Pæne" akseværdier. */
function niceTicks(min, max, count = 5) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { ticks, lo, hi, step };
}
const decimalsFor = (step) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
