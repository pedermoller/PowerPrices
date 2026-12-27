# Elpriser: VWAP vs. tidsgennemsnit (DK1/DK2)

Sammenligner den forbrugsvægtede day-ahead-elpris (VWAP) med det simple tidsgennemsnit (TWAP) i Danmark,
for DK1, DK2 og Danmark samlet. Spotpris fra 2005, samlet pris inkl. tariffer, elafgift og moms fra 2019.
Webappen er en statisk side (GitHub Pages) med periodevælger; en natlig GitHub Actions-workflow henter nye data.

## Struktur

```
pipeline/
  config.py     prisområder, netselskaber/tarifkoder, datoer
  eds.py        klient til Energi Data Service (håndterer rate-limit)
  fetch.py      henter rådata til data/raw/ (inkrementelt; --full for alt)
  upsample.py   maksimal-glathedsspline (Benth, Koekebakker & Ollmar) til time→kvarter
  build.py      beregner intervaller, tariffer og daglige summer → site/data/
site/
  index.html    værktøjet (slider, nøgletal, diagrammer, årstabel)
  rapport.html  rapport med metode og datakilder
  data/         genererede JSON/CSV
.github/workflows/update.yml   natlig opdatering + udgivelse på Pages
```

## Lokalt

```bash
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python pipeline/fetch.py      # første gang: tager en del minutter pga. API'ets rate-limit
.venv/bin/python pipeline/build.py
python3 -m http.server -d site 8000     # åbn http://localhost:8000
```

## Udgivelse på GitHub Pages

1. Opret et repository på GitHub og push koden (inkl. `data/raw` og `site/data`).
2. Settings → Pages → Source: **GitHub Actions**.
3. Actions → "Opdater data og udgiv side" → Run workflow. Derefter kører den hver nat.

## Netselskab

Den samlede pris bruger husstandstariffen (C-kunde) hos N1 (DK1) og Radius (DK2). Andre netselskaber kan vælges i
`pipeline/config.py` (`DSO`); tarifkoder kan slås op i DataHub-prislisten på Energi Data Service.
