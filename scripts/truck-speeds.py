#!/usr/bin/env python3
"""
Kamionos sebességhatárok országonként → src/data/truck-speeds.json

Forrás: az OpenStreetMap wiki „Default speed limits” táblája, géppel olvasható formában a
westnordost/osm-legal-default-speeds GitHub-tárolóból (CC BY-SA 2.0):
  curl -sL -o speeds.json https://raw.githubusercontent.com/westnordost/osm-legal-default-speeds/master/demo/distribution/legal_default_speeds.json
  python3 scripts/truck-speeds.py speeds.json

Minden országra és úttípusra (autópálya, autóút / osztott pályás főút, országút) nyolc érték készül:
négy tömegsáv (≤3,5 t, ≤7,5 t, ≤12 t, >12 t) × pótkocsi nélkül / pótkocsival (nyerges is).
3,5 t fölött az EU-s sebességkorlátozó miatt legfeljebb 90 km/h.
"""
import json, os, re, sys

EU = "HU DE AT SK CZ PL SI HR RO BG RS IT FR ES PT CH NL BE LU DK SE NO FI GR LT LV EE BA ME MK AL UA TR GB IE MD BY XK LI AD IS CY MT".split()
BANDS = [3.5, 7.5, 12, 40]          # a sáv jellemző tömege (a „> x” feltételekhez)
LIMITER = 90


def num(s):
    m = re.match(r"^\s*([\d.]+)\s*(mph)?\s*$", str(s))
    if not m:
        return None
    v = float(m.group(1)) * (1.609344 if m.group(2) else 1)
    return v if v > 0 else None      # a „0” hibás bejegyzés


def cond(c, V):
    """True / False, vagy None, ha a feltétel nem a járműről szól (eső, évszak, lakókocsi…)"""
    for part in re.split(r"\s+and\s+", c.strip().strip("()"), flags=re.I):
        part = part.strip()
        m = re.match(r"^(\w+)\s*(>=|<=|>|<|=)\s*([\d.]+)$", part)
        if m:
            k, op, x = m.group(1), m.group(2), float(m.group(3))
            if k not in V:
                return None
            v = float(V[k])
            if not {">": v > x, ">=": v >= x, "<": v < x, "<=": v <= x, "=": v == x}[op]:
                return False
        elif part in V:
            if not V[part]:
                return False
        else:
            return None
    return True


def limit(tags, w, trailer, drop=()):
    V = dict(weightrating=w, trailer=trailer, articulated=trailer, trailers=1 if trailer else 0, trailerweight=20 if trailer else 0)
    hgv = w > 3.5

    def conds(key):
        out = []
        for e in tags.get(key, "").split(";"):
            if "@" not in e or e.strip() in drop:
                continue
            v, c = e.split("@", 1)
            if cond(c, V) is True and num(v) is not None:
                out.append(num(v))
        return out

    general = [x for x in [num(tags.get("maxspeed", ""))] if x] + conds("maxspeed:conditional")
    own = ([x for x in [num(tags.get("maxspeed:hgv", ""))] if x] + conds("maxspeed:hgv:conditional")) if hgv else []
    # a tehergépjárműre külön megadott érték felülírja az általánost; mindkettőn belül a legszigorúbb érvényes
    pool = own or general
    # nincs általános korlát (pl. német autópálya): 130 km/h ajánlott sebességgel számolunk
    v = min(pool) if pool else 130
    return round(min(v, LIMITER) if hgv else v)


def pick(rows, tests):
    for t in tests:
        for r in rows:
            if t(r.get("name") or ""):
                return r["tags"]
    return None


def main(path):
    d = json.load(open(path))
    by = d["speedLimitsByCountryCode"]
    out = {}
    for cc in EU:
        rows = by.get(cc) or by.get(cc + "-VLG")
        if not rows:
            continue
        rural = pick(rows, [lambda n: n == "rural", lambda n: n == ""])
        mw = pick(rows, [lambda n: n in ("motorway", "rural motorway"), lambda n: "utostrada" in n, lambda n: "motorway" in n and "urban" not in n]) or rural
        ex = pick(rows, [lambda n: n in ("motorroad", "rural motorroad", "motorroad with dual carriageway", "trunk"), lambda n: n in ("rural dual carriageway", "dual carriageway"),
                         lambda n: "extraurbana principale" in n, lambda n: "drumurile expres" in n, lambda n: "dual carriageway" in n and "urban" not in n]) or rural
        # ismert hibás bejegyzés: Észtországban a „50 @ (trailer)” nem a tehergépjárművekre vonatkozik
        drop = ("50 @ (trailer)",) if cc == "EE" else ()
        rec = {}
        for key, tags in (("mw", mw), ("ex", ex), ("ru", rural)):
            vals = [limit(tags, w, tr, drop) for w in BANDS for tr in (False, True)]
            rec[key] = vals
        # az autóút sosem lassabb az országútnál, az autópálya sosem lassabb az autóútnál
        rec["ex"] = [max(a, b) for a, b in zip(rec["ex"], rec["ru"])]
        rec["mw"] = [max(a, b) for a, b in zip(rec["mw"], rec["ex"])]
        out[cc] = rec
    # Németország: az osztott pályás autóúton (autobahnähnlich, StVO 18. § (5)) a 3,5 t feletti jármű 80-nal mehet,
    # a forrás csak az országúti 60-at adja meg
    if "DE" in out:
        out["DE"]["ex"] = [v if i < 2 else max(v, 80) for i, v in enumerate(out["DE"]["ex"])]
    # Belgium: a forrás csak régiónként és csak az általános korlátot adja; 7,5 t fölött országúton 60 km/h (korábbi táblánk értéke)
    if "BE" in out:
        out["BE"]["ru"] = [v if i < 4 else min(v, 60) for i, v in enumerate(out["BE"]["ru"])]
    meta = {"source": "https://wiki.openstreetmap.org/wiki/Default_speed_limits", "via": "github.com/westnordost/osm-legal-default-speeds", "license": d["meta"]["license"],
            "revision": d["meta"]["revisionId"], "timestamp": d["meta"]["timestamp"], "bands": "≤3.5 t, ≤7.5 t, ≤12 t, >12 t × [szóló, pótkocsis]", "limiter": LIMITER}
    dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "data", "truck-speeds.json")
    with open(dst, "w") as f:
        f.write('{\n  "meta": ' + json.dumps(meta, ensure_ascii=False) + ',\n  "limits": {\n' + ",\n".join(f'    "{cc}": {json.dumps(r)}' for cc, r in out.items()) + "\n  }\n}\n")
    print(len(out), "ország →", os.path.normpath(dst))
    for cc, r in out.items():
        print(cc, "40 t nyerges:", r["mw"][7], r["ex"][7], r["ru"][7], "| 12 t szóló:", r["mw"][4], r["ex"][4], r["ru"][4], "| 3,5 t:", r["mw"][0], r["ru"][0])


if __name__ == "__main__":
    main(sys.argv[1])
