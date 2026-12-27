"""Hent rådata fra Energi Data Service til data/raw/.

Kør:  python pipeline/fetch.py            (inkrementel: henter manglende år + de 2 seneste år)
      python pipeline/fetch.py --full     (henter alt igen)

Datasæt:
  * Elspotprices          day-ahead timepriser DK1/DK2 (til og med 30-09-2025)
  * DayAheadPrices        day-ahead kvartersprise DK1/DK2 (fra 01-10-2025)
  * ProductionConsumptionSettlement  afregnet bruttoforbrug pr. time (fra 2005)
  * DatahubPricelist      tariffer og elafgift (Energinet + valgte netselskaber)
"""
from __future__ import annotations

import argparse
import datetime as dt
from pathlib import Path

import pandas as pd

import eds
from config import AREAS, DSO, ENERGINET_CODES, ENERGINET_GLN, FIRST_YEAR, QH_START

RAW = Path(__file__).resolve().parent.parent / "data" / "raw"
RAW.mkdir(parents=True, exist_ok=True)


def _year_file(kind: str, year: int) -> Path:
    return RAW / f"{kind}_{year}.parquet"


def _fetch_years(kind: str, years: list[int], fetch_fn, refresh: set[int]) -> None:
    todo = [y for y in years if y in refresh or not _year_file(kind, y).exists()]
    # Saml sammenhængende år i ét kald (API'ets rate-limit tæller kald, ikke datamængde)
    chunks, cur = [], []
    for y in todo:
        if cur and y != cur[-1] + 1:
            chunks.append(cur); cur = []
        cur.append(y)
    if cur:
        chunks.append(cur)
    for ch in chunks:
        print(f"{kind}: henter {ch[0]}-{ch[-1]}")
        df = fetch_fn(f"{ch[0]}-01-01", f"{ch[-1] + 1}-01-01")
        for y in ch:
            part = df[df["year"] == y].drop(columns="year")
            if len(part):
                part.reset_index(drop=True).to_parquet(_year_file(kind, y))


def fetch_prices(start: str, end: str) -> pd.DataFrame:
    frames = []
    qh = QH_START.isoformat()
    if start < qh:  # timepriser
        df = eds.get("Elspotprices", start=start, end=min(end, qh),
                     filter={"PriceArea": AREAS},
                     columns=["HourUTC", "PriceArea", "SpotPriceDKK", "SpotPriceEUR"])
        if len(df):
            frames.append(pd.DataFrame({
                "start_utc": pd.to_datetime(df["HourUTC"]), "area": df["PriceArea"],
                "minutes": 60, "price_dkk_mwh": df["SpotPriceDKK"],
                "price_eur_mwh": df["SpotPriceEUR"]}))
    if end > qh:  # kvarterspriser
        df = eds.get("DayAheadPrices", start=max(start, qh), end=end,
                     filter={"PriceArea": AREAS},
                     columns=["TimeUTC", "PriceArea", "DayAheadPriceDKK", "DayAheadPriceEUR"])
        if len(df):
            frames.append(pd.DataFrame({
                "start_utc": pd.to_datetime(df["TimeUTC"]), "area": df["PriceArea"],
                "minutes": 15, "price_dkk_mwh": df["DayAheadPriceDKK"],
                "price_eur_mwh": df["DayAheadPriceEUR"]}))
    out = pd.concat(frames, ignore_index=True).sort_values(["area", "start_utc"])
    out["year"] = out["start_utc"].dt.tz_localize("UTC").dt.tz_convert("Europe/Copenhagen").dt.year
    return out


def fetch_consumption(start: str, end: str) -> pd.DataFrame:
    df = eds.get("ProductionConsumptionSettlement", start=start, end=end,
                 filter={"PriceArea": AREAS},
                 columns=["HourUTC", "PriceArea", "GrossConsumptionMWh"])
    out = pd.DataFrame({"start_utc": pd.to_datetime(df["HourUTC"]), "area": df["PriceArea"],
                        "consumption_mwh": df["GrossConsumptionMWh"]})
    out = out.sort_values(["area", "start_utc"])
    out["year"] = out["start_utc"].dt.tz_localize("UTC").dt.tz_convert("Europe/Copenhagen").dt.year
    return out


def fetch_tariffs() -> None:
    """Ét samlet kald: Energinets koder + de valgte netselskabers koder (filtreret på GLN)."""
    print("tariffer: Energinet + netselskaber")
    glns = [ENERGINET_GLN] + [d["gln"] for d in DSO.values()]
    codes = set(ENERGINET_CODES)
    for d in DSO.values():
        codes |= {seg["code"] for seg in d["segments"]} | set(d.get("rebates", []))
    df = eds.get("DatahubPricelist", filter={"GLN_Number": glns, "ChargeTypeCode": sorted(codes)})
    # Behold kun hver ejers egne koder
    keep = df["GLN_Number"].eq(ENERGINET_GLN) & df["ChargeTypeCode"].isin(list(ENERGINET_CODES))
    for d in DSO.values():
        own = {seg["code"] for seg in d["segments"]} | set(d.get("rebates", []))
        keep |= df["GLN_Number"].eq(d["gln"]) & df["ChargeTypeCode"].isin(list(own))
    df[keep].reset_index(drop=True).to_parquet(RAW / "tariffs.parquet")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true", help="hent alt forfra")
    args = ap.parse_args()
    this_year = dt.date.today().year
    years = list(range(FIRST_YEAR, this_year + 1))
    refresh = set(years) if args.full else {this_year - 1, this_year}
    _fetch_years("prices", years, fetch_prices, refresh)
    _fetch_years("consumption", years, fetch_consumption, refresh)
    fetch_tariffs()
    print("færdig")


if __name__ == "__main__":
    main()
