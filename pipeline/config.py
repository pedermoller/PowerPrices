"""Fælles konfiguration."""
import datetime as dt

AREAS = ["DK1", "DK2"]
FIRST_YEAR = 2005                 # første år med timeafregnet forbrug pr. prisområde
QH_START = dt.date(2025, 10, 1)   # SDAC gik over til 15-minutters MTU (levering 1. okt. 2025)
TOTAL_FIRST_YEAR = 2019           # første år med komplette tarif-/afgiftsdata i DataHub
VAT = 0.25

# Energinets forbrugstariffer + elafgift (DataHub, GLN 5790000432752)
ENERGINET_GLN = "5790000432752"
ENERGINET_CODES = {
    "40000": "Transmissionsnettarif",
    "41000": "Systemtarif",
    "42000": "PSO-tarif",
    "45013": "Balancetarif for forbrug",
    "EA-001": "Elafgift",
}

# Repræsentativt netselskab pr. prisområde (største selskab), C-kunde (husstand, timeafregnet).
# Segmenter angiver hvilken tarifkode der gælder i hvilken periode (fra inkl., til ekskl.).
# Rabatkoder ("Rabat på nettarif") lægges oveni (de er negative).
DSO = {
    "DK1": {
        "name": "N1 A/S (net 131)",
        "owner": "N1 A/S - 131",
        "gln": "5790001089030",
        "segments": [
            {"code": "CT", "from": "2018-01-01", "to": "2021-01-01"},
            {"code": "CD", "from": "2021-01-01", "to": "2100-01-01"},
        ],
        "rebates": ["CD R"],
    },
    "DK2": {
        "name": "Radius Elnet A/S",
        "owner": "Radius Elnet A/S",
        "gln": "5790000705689",
        "segments": [
            {"code": "DT_C_01", "from": "2017-09-30", "to": "2100-01-01"},
        ],
        "rebates": [],
    },
}
