#!/usr/bin/env python3
"""
Országos átlagos gázolajárak frissítése az EU heti olajpiaci jelentéséből (Weekly Oil Bulletin).
Használat:  python3 scripts/fuel-prices.py
Forrás:     https://energy.ec.europa.eu/data-and-analysis/weekly-oil-bulletin_en  („Prices with taxes latest prices")
Kimenet:    src/data/fuel-prices.json – { date, diesel: { HU: { gross, net } … } }  (€/liter; a nettó az ÁFA nélküli ár)
"""
import io, json, os, re, subprocess, zipfile

PAGE = "https://energy.ec.europa.eu/data-and-analysis/weekly-oil-bulletin_en"
CODES = {"Austria": "AT", "Belgium": "BE", "Bulgaria": "BG", "Croatia": "HR", "Cyprus": "CY", "Czechia": "CZ", "Denmark": "DK", "Estonia": "EE",
         "Finland": "FI", "France": "FR", "Germany": "DE", "Greece": "GR", "Hungary": "HU", "Ireland": "IE", "Italy": "IT", "Latvia": "LV",
         "Lithuania": "LT", "Luxembourg": "LU", "Malta": "MT", "Netherlands": "NL", "Poland": "PL", "Portugal": "PT", "Romania": "RO",
         "Slovakia": "SK", "Slovenia": "SI", "Spain": "ES", "Sweden": "SE"}
# általános ÁFA-kulcsok (%) – a nettó ár számításához; változáskor itt kell frissíteni
VAT = {"AT": 20, "BE": 21, "BG": 20, "HR": 25, "CY": 19, "CZ": 21, "DK": 25, "EE": 24, "FI": 25.5, "FR": 20, "DE": 19, "GR": 24, "HU": 27, "IE": 23,
       "IT": 22, "LV": 21, "LT": 21, "LU": 17, "MT": 18, "NL": 21, "PL": 23, "PT": 23, "RO": 21, "SK": 23, "SI": 22, "ES": 21, "SE": 25}

def get(url):
    # curl-lel (a rendszer tanúsítványaival) – a Python saját tanúsítványtára nem minden gépen van telepítve
    return subprocess.run(["curl", "-sfL", "-m", "60", "-A", "Mozilla/5.0", url], check=True, capture_output=True).stdout

html = get(PAGE).decode("utf-8", "replace")
m = re.search(r'href="(/document/download/[^"]+)"[^>]*data-untranslated-label="Prices with taxes latest prices', html)
if not m:
    raise SystemExit("Nem találom a letöltési linket az oldalon.")
z = zipfile.ZipFile(io.BytesIO(get("https://energy.ec.europa.eu" + m.group(1).replace("&amp;", "&"))))
strings = [re.sub(r"<[^>]+>", "", x) for x in re.findall(r"<si>(.*?)</si>", z.read("xl/sharedStrings.xml").decode(), re.S)]
date, diesel = None, {}
for row in re.findall(r"<row[^>]*>(.*?)</row>", z.read("xl/worksheets/sheet1.xml").decode(), re.S):
    cells = {}
    for col, attr, v in re.findall(r'<c r="([A-Z]+)\d+"([^>]*)>(?:<f>.*?</f>)?(?:<v>(.*?)</v>)?', row, re.S):
        if v:
            cells[col] = strings[int(v)].strip() if 't="s"' in attr else v
    a = cells.get("A", "")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", a):
        date = a
    # C oszlop: „Gas oil automobile" (gázolaj), EUR / 1000 liter, adókkal
    if a in CODES and "C" in cells:
        c = CODES[a]
        gross = float(cells["C"]) / 1000
        if 0.8 < gross < 3.5:
            diesel[c] = {"gross": round(gross, 3), "net": round(gross / (1 + VAT[c] / 100), 3)}
if not date or len(diesel) < 20:
    raise SystemExit(f"Váratlan fájlszerkezet (dátum: {date}, országok: {len(diesel)}).")
out = os.path.join(os.path.dirname(__file__), "..", "src", "data", "fuel-prices.json")
json.dump({"date": date, "source": "EU Weekly Oil Bulletin", "diesel": diesel}, open(out, "w"), indent=1, sort_keys=True)
print(date, len(diesel), "ország;", ", ".join(f"{k} {v['net']}" for k, v in sorted(diesel.items(), key=lambda x: x[1]["net"])[:8]))
