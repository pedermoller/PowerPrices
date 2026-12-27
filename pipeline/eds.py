"""Minimal klient til Energi Data Service (Energinet), https://www.energidataservice.dk/

API'et er gratis og kræver ingen nøgle, men har en ret stram rate-limit.
Ved HTTP 429 venter vi det antal sekunder serveren beder om og prøver igen.
"""
from __future__ import annotations

import json
import re
import time

import pandas as pd
import requests

BASE = "https://api.energidataservice.dk/dataset"
_session = requests.Session()
_session.headers["User-Agent"] = "powerprices-vwap/1.0"


def get(dataset: str, *, start: str | None = None, end: str | None = None,
        filter: dict | None = None, columns: list[str] | None = None,
        sort: str | None = None, limit: int = 0, max_tries: int = 12) -> pd.DataFrame:
    """Hent et datasæt som DataFrame. start/end er ISO-datoer (dansk tid, end eksklusiv)."""
    params: dict[str, str | int] = {"limit": limit}
    if start:
        params["start"] = start
    if end:
        params["end"] = end
    if filter:
        params["filter"] = json.dumps(filter)
    if columns:
        params["columns"] = ",".join(columns)
    if sort:
        params["sort"] = sort
    for attempt in range(max_tries):
        try:
            r = _session.get(f"{BASE}/{dataset}", params=params, timeout=300)
        except requests.RequestException as e:  # netværksfejl: backoff
            wait = min(30 * (attempt + 1), 300)
            print(f"  {dataset}: netværksfejl {e!r}, venter {wait}s")
            time.sleep(wait)
            continue
        if r.status_code == 429:
            m = re.search(r"(\d+) seconds", r.text)
            wait = int(m.group(1)) + 2 if m else 60
            print(f"  {dataset}: rate-limit, venter {wait}s")
            time.sleep(wait)
            continue
        if r.status_code >= 500:
            wait = min(30 * (attempt + 1), 300)
            print(f"  {dataset}: HTTP {r.status_code}, venter {wait}s")
            time.sleep(wait)
            continue
        r.raise_for_status()
        return pd.DataFrame(r.json().get("records", []))
    raise RuntimeError(f"Kunne ikke hente {dataset} efter {max_tries} forsøg")
