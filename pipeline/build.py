"""Byg datasæt til webappen fra data/raw/.

Output (site/data/):
  daily.json        daglige summer pr. prisområde, så browseren kan beregne VWAP/TWAP
                    for vilkårlige perioder
  sensitivity.json  effekt af opsamplingsmetoden i kvartersperioden
  meta.json         datadækning, opdateringstidspunkt, netselskaber
  aarstal.csv       årstabel (til download / rapport)

Definitioner pr. prisområde og periode (p = pris i DKK/kWh, q = forbrug i MWh,
d = intervallængde i timer):
  VWAP = sum(p*q) / sum(q)      (forbrugsvægtet gennemsnitspris)
  TWAP = sum(p*d) / sum(d)      (simpelt tidsgennemsnit)
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import numpy as np
import pandas as pd

from config import AREAS, DSO, ENERGINET_GLN, QH_START, TOTAL_FIRST_YEAR, VAT
from upsample import upsample

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "site" / "data"
OUT.mkdir(parents=True, exist_ok=True)
TZ = "Europe/Copenhagen"
QH_START_UTC = pd.Timestamp(QH_START, tz=TZ).tz_convert("UTC")


def load(kind: str) -> pd.DataFrame:
    files = sorted(RAW.glob(f"{kind}_*.parquet"))
    df = pd.concat([pd.read_parquet(f) for f in files], ignore_index=True)
    df["start_utc"] = pd.to_datetime(df["start_utc"]).dt.tz_localize("UTC")
    return df.drop_duplicates(["area", "start_utc"], keep="last").sort_values(["area", "start_utc"])


# ---------------------------------------------------------------- forbrug
def consumption_intervals(cons: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """Timeforbrug før kvartersskiftet; spline-opsamplet kvartersforbrug efter."""
    hourly = cons[cons.start_utc < QH_START_UTC].copy()
    hourly["minutes"] = 60
    quarters, flat, info = [], [], {}
    for area in AREAS:
        h = cons[(cons.area == area) & (cons.start_utc >= QH_START_UTC)].set_index("start_utc")
        if h.empty:
            continue
        idx = pd.date_range(h.index.min(), h.index.max(), freq="h")
        s = h["consumption_mwh"].reindex(idx)
        info[area] = int(s.isna().sum())
        s = s.interpolate(limit_direction="both")
        q_mw = upsample(s.to_numpy(), sub=4)  # gennemsnitlig effekt (MW) pr. kvarter
        qidx = pd.date_range(idx[0], periods=len(q_mw), freq="15min")
        quarters.append(pd.DataFrame({"start_utc": qidx, "area": area, "minutes": 15,
                                      "consumption_mwh": q_mw * 0.25}))
        flat.append(pd.DataFrame({"start_utc": qidx, "area": area, "minutes": 15,
                                  "consumption_mwh": np.repeat(s.to_numpy(), 4) * 0.25}))
        if (q_mw <= 0).any():
            print(f"  ADVARSEL: {area} har {(q_mw <= 0).sum()} ikke-positive kvarterer efter opsampling")
    q = pd.concat([hourly] + quarters, ignore_index=True)
    return q, {"missing_hours_interpolated": info, "flat": pd.concat(flat, ignore_index=True) if flat else None}


# ---------------------------------------------------------------- tariffer
def _lookup(rows: pd.DataFrame, local: pd.Series) -> np.ndarray:
    """Pris (DKK/kWh) for hvert lokalt tidspunkt ud fra DataHub-rækker for én tarifkode.

    Abonnementer (P1M) ignoreres. Overlappende rækker: senest startende vinder.
    PT1H/PT15M: Price1..Price24 er pris for time 0..23 (lokal tid); tomme timer = Price1.
    """
    rows = rows[rows["ResolutionDuration"] != "P1M"].copy()
    out = np.full(len(local), np.nan)
    if rows.empty:
        return out
    rows["vf"] = pd.to_datetime(rows["ValidFrom"]).dt.tz_localize(TZ, ambiguous=False, nonexistent="shift_forward")
    rows["vt"] = pd.to_datetime(rows["ValidTo"].fillna("2100-01-01")).dt.tz_localize(TZ, ambiguous=False, nonexistent="shift_forward")
    rows = rows.sort_values("vf").reset_index(drop=True)
    P = rows[[f"Price{i}" for i in range(1, 25)]].to_numpy(dtype=float)
    P = np.where(np.isnan(P), P[:, :1], P)
    vf = rows["vf"].to_numpy(); vt = rows["vt"].to_numpy()
    t = local.to_numpy()
    i = np.searchsorted(vf, t, side="right") - 1
    ok = (i >= 0)
    ok[ok] = t[ok] < vt[i[ok]]
    hour = local.dt.hour.to_numpy()
    out[ok] = P[i[ok], hour[ok]]
    return out


def tariff_components(iv: pd.DataFrame, tariffs: pd.DataFrame) -> pd.DataFrame:
    local = iv["start_utc"].dt.tz_convert(TZ)
    local_naive = local  # tz-aware sammenligning
    en = tariffs[tariffs["GLN_Number"] == ENERGINET_GLN]
    comp = pd.DataFrame(index=iv.index)

    def code(c):
        return _lookup(en[en["ChargeTypeCode"] == c], local_naive)

    comp["energinet"] = (np.nan_to_num(code("40000")) + np.nan_to_num(code("41000"))
                         + np.nan_to_num(code("42000")) + np.nan_to_num(code("45013")))
    comp["elafgift"] = code("EA-001")
    comp["dso"] = np.nan
    for area, d in DSO.items():
        m = (iv["area"] == area).to_numpy()
        own = tariffs[tariffs["GLN_Number"] == d["gln"]]
        val = np.full(m.sum(), np.nan)
        loc = local_naive[m]
        for seg in d["segments"]:
            a = pd.Timestamp(seg["from"], tz=TZ); b = pd.Timestamp(seg["to"], tz=TZ)
            sel = ((loc >= a) & (loc < b)).to_numpy()
            v = _lookup(own[own["ChargeTypeCode"] == seg["code"]], loc[sel])
            val[sel] = v
        for rc in d.get("rebates", []):
            val = val + np.nan_to_num(_lookup(own[own["ChargeTypeCode"] == rc], loc))
        comp.loc[m, "dso"] = val
    return comp


# ---------------------------------------------------------------- aggregering
def daily_sums(df: pd.DataFrame) -> pd.DataFrame:
    d = df.copy()
    d["date"] = d["start_utc"].dt.tz_convert(TZ).dt.date
    d["h"] = d["minutes"] / 60
    cols = {"q": d["q"], "t": d["h"]}
    for k in ["spot", "energinet", "dso", "elafgift", "total"]:
        cols[f"{k}_pq"] = d[k] * d["q"]
        cols[f"{k}_pt"] = d[k] * d["h"]
    g = pd.DataFrame(cols)
    g["area"] = d["area"]; g["date"] = d["date"]
    # min_count=1: dage uden totalpris forbliver NaN
    return g.groupby(["area", "date"]).sum(min_count=1).reset_index()


def metrics(g: pd.DataFrame, key: str) -> dict:
    q, t = g["q"].sum(), g["t"].sum()
    vwap = g[f"{key}_pq"].sum() / q
    twap = g[f"{key}_pt"].sum() / t
    return {"vwap": vwap, "twap": twap, "diff": vwap - twap, "pct": (vwap / twap - 1) * 100, "q": q}


def yearly_table(daily: pd.DataFrame) -> pd.DataFrame:
    rows = []
    daily = daily.copy()
    daily["year"] = pd.to_datetime(daily["date"]).dt.year
    for year, gy in daily.groupby("year"):
        for key in ["spot", "total"]:
            per = {}
            for area in AREAS:
                g = gy[gy.area == area]
                if key == "total" and g["total_pq"].isna().any():
                    continue
                per[area] = metrics(g, key)
            if len(per) < len(AREAS):
                continue
            Q = sum(m["q"] for m in per.values())
            dk = {"vwap": sum(m["vwap"] * m["q"] for m in per.values()) / Q,
                  "twap": sum(m["twap"] * m["q"] for m in per.values()) / Q}
            dk["diff"] = dk["vwap"] - dk["twap"]; dk["pct"] = (dk["vwap"] / dk["twap"] - 1) * 100
            per["DK"] = dk
            for area, m in per.items():
                rows.append({"år": year, "pris": key, "område": area,
                             "dage": gy[gy.area == AREAS[0]]["date"].nunique(),
                             "vwap_dkk_kwh": m["vwap"], "twap_dkk_kwh": m["twap"],
                             "forskel_dkk_kwh": m["diff"], "forskel_pct": m["pct"]})
    return pd.DataFrame(rows)


def sensitivity(iv: pd.DataFrame, flat: pd.DataFrame | None) -> dict:
    """Sammenlign VWAP i kvartersperioden med tre forbrugsantagelser."""
    if flat is None:
        return {}
    res = {}
    q15 = iv[iv.start_utc >= QH_START_UTC]
    for area in AREAS:
        a = q15[q15.area == area]
        f = flat[flat.area == area].set_index("start_utc")["consumption_mwh"].reindex(a["start_utc"]).to_numpy()
        p = a["spot"].to_numpy(); qs = a["q"].to_numpy()
        res[area] = {
            "fra": str(a["start_utc"].min().tz_convert(TZ).date()),
            "til": str(a["start_utc"].max().tz_convert(TZ).date()),
            "twap": float(p.mean()),
            "vwap_spline": float((p * qs).sum() / qs.sum()),
            "vwap_flad": float((p * f).sum() / f.sum()),  # = timegennemsnitspris × timeforbrug
        }
    return res


def main() -> None:
    prices = load("prices")
    cons = load("consumption")
    tariffs = pd.read_parquet(RAW / "tariffs.parquet")

    civ, info = consumption_intervals(cons)
    iv = prices.merge(civ[["start_utc", "area", "minutes", "consumption_mwh"]],
                      on=["start_utc", "area", "minutes"], how="inner")
    # Kun komplette perioder: til og med seneste tidspunkt hvor begge områder har data
    end = iv.groupby("area")["start_utc"].max().min()
    iv = iv[iv.start_utc <= end]
    # ... og kun hele dage (dansk tid)
    last_end_local = (end + pd.to_timedelta(iv.loc[iv.start_utc == end, "minutes"].iloc[0], "min")).tz_convert(TZ)
    cutoff = last_end_local.normalize().tz_convert("UTC")
    iv = iv[iv.start_utc < cutoff].reset_index(drop=True)
    iv["spot"] = iv["price_dkk_mwh"] / 1000.0
    iv["q"] = iv["consumption_mwh"]

    comp = tariff_components(iv, tariffs)
    iv = pd.concat([iv, comp], axis=1)
    local_year = iv["start_utc"].dt.tz_convert(TZ).dt.year
    has_total = (local_year >= TOTAL_FIRST_YEAR).to_numpy()
    missing = has_total & (np.isnan(iv["dso"]) | np.isnan(iv["elafgift"])).to_numpy()
    if missing.any():
        bad = iv.loc[missing, ["area", "start_utc"]]
        print(f"  ADVARSEL: {missing.sum()} intervaller mangler tarif/afgift, fx:\n{bad.head()}")
    total = (iv["spot"] + iv["energinet"] + iv["dso"] + iv["elafgift"]) * (1 + VAT)
    iv["total"] = np.where(has_total, total, np.nan)
    for k in ["energinet", "dso", "elafgift"]:
        iv.loc[~has_total, k] = np.nan

    daily = daily_sums(iv)

    # Kompakt kolonneformat til browseren
    dates = sorted(daily["date"].unique())
    out = {"dates": [str(d) for d in dates], "areas": {}}
    rnd = {"q": 1, "t": 2}
    for area in AREAS:
        g = daily[daily.area == area].set_index("date").reindex(dates)
        cols = {}
        for c in [c for c in g.columns if c != "area"]:
            nd = rnd.get(c, 2 if c.endswith("_pq") else 5)
            cols[c] = [None if pd.isna(v) else round(float(v), nd) for v in g[c]]
        out["areas"][area] = cols
    (OUT / "daily.json").write_text(json.dumps(out, separators=(",", ":")))

    yt = yearly_table(daily)
    yt.round(5).to_csv(OUT / "aarstal.csv", index=False)
    sens = sensitivity(iv, info["flat"])
    (OUT / "sensitivity.json").write_text(json.dumps(sens, indent=1))

    meta = {
        "genereret": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
        "fra": out["dates"][0], "til": out["dates"][-1],
        "total_fra": f"{TOTAL_FIRST_YEAR}-01-01",
        "kvarter_fra": QH_START.isoformat(),
        "netselskaber": {a: d["name"] for a, d in DSO.items()},
        "manglende_forbrugstimer_interpoleret": info["missing_hours_interpolated"],
        "seneste_pris": str(prices["start_utc"].max().tz_convert(TZ)),
        "seneste_forbrug": str(cons["start_utc"].max().tz_convert(TZ)),
        "vat": VAT,
    }
    (OUT / "meta.json").write_text(json.dumps(meta, indent=1, ensure_ascii=False))
    print(f"daily.json: {len(dates)} dage ({out['dates'][0]} – {out['dates'][-1]}), "
          f"{(OUT / 'daily.json').stat().st_size / 1e6:.1f} MB")
    with pd.option_context("display.width", 200, "display.max_rows", 200):
        print(yt[yt["område"] == "DK"].round(4).to_string(index=False))
    print(json.dumps(sens, indent=1))


if __name__ == "__main__":
    main()
