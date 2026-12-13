"""Generate frontend JSON datasets from curated catalog + real OSM geometry:
  - ../web/public/viewer_data.json
  - ../web/public/search_data.json
  - ../web/public/streets.json
  - ../web/public/metro_data.json
  - ../web/public/bus_data.json
  - ../web/public/trails_data.json
"""
from __future__ import annotations

import json
from pathlib import Path

from amdavad_catalog import BUS_ROUTES, CATEGORIES, EPOCHS, METRO_LINES, OUTSIDE_PLACES, PLACES, TRAILS
from build_streets import compile_streets
from proj import DEFAULT_BBOX, build_geo_fit, ll_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "out"
OSM_DIR = ROOT / ".cache" / "osm"
PUB_DIR = ROOT / "web" / "public"


def in_canvas(meta: dict, x: float, y: float, margin: float = 80.0) -> bool:
    return -16384+margin <= x <= 49152-margin and -8192+margin <= y <= 24576-margin


def build_viewer_data(meta: dict) -> dict:
    minimap_meta = json.load(open(OUT_DIR / "minimap_meta.json"))
    sources = json.loads((Path(__file__).parent / "place_sources.json").read_text())
    places_out = []
    for idx, p in enumerate(PLACES, start=1):
        px, py = ll_to_px(meta, p["lng"], p["lat"])
        img_name = f"{p['slug']}.webp"
        places_out.append(
            {
                "n": idx,
                "kind": sources[p["slug"]]["kind"],
                "source": sources[p["slug"]]["link"],
                "heritage": sources[p["slug"]].get("architecture") or sources[p["slug"]].get("heritage"),
                "slug": p["slug"],
                "name": p["name"],
                "gu": p["gu"],
                "area": p["area"],
                "cat": p["cat"],
                "era": p["era"],
                "epoch": p["epoch"],
                "lat": p["lat"],
                "lng": p["lng"],
                "x": round(px, 1),
                "y": round(py, 1),
                "zoom": p["zoom"],
                "openH": p["openH"],
                "closeH": p["closeH"],
                "closedDays": p["closedDays"],
                "highlight": p["highlight"],
                "blurb": p["blurb"],
                "blurbGu": p["blurbGu"],
                "img": f"/overview/places/{img_name}",
            }
        )

    return {
        "cats": CATEGORIES,
        "epochs": EPOCHS,
        "places": places_out,
        "geo": build_geo_fit(meta),
        "mini": minimap_meta,
        "width": meta["width"],
        "height": meta["height"],
    }


def build_search_data(meta: dict, streets: list) -> dict:
    raw_places = json.load(open(OSM_DIR / "places.json"))

    areas = []
    for name,gu,lon,lat in [
        ('Science City','સાયન્સ સિટી',72.4937,23.0799),('Adalaj Stepwell','અડાલજની વાવ',72.5801,23.1667),
        ('South Bopal','સાઉથ બોપલ',72.4702,23.0154),
    ]:
        areas.append([name,gu,'area',*ll_to_px(meta,lon,lat)])
    pois = []
    seen_area = set()
    seen_poi = set()

    for p in raw_places:
        name = (p.get("name") or "").strip()
        if not name:
            continue
        px, py = ll_to_px(meta, p["lon"], p["lat"])
        if not in_canvas(meta, px, py, 100):
            continue
        kind = p.get("kind", "poi")
        if kind in {"suburb", "neighbourhood", "quarter", "locality", "town", "village"}:
            if name.lower() not in seen_area:
                seen_area.add(name.lower())
                areas.append([name, p.get("gu", ""), kind, round(px, 1), round(py, 1)])
        else:
            if name.lower() not in seen_poi:
                seen_poi.add(name.lower())
                pois.append([name, p.get("gu", ""), kind, round(px, 1), round(py, 1)])

    return {
        "areas": areas,
        "streets": streets,
        "pois": pois,
        "outside": [p for p in OUTSIDE_PLACES if not any(w in p[0] for w in ("Adalaj","GIFT","Science City","Akshardham"))],
    }


def build_metro_data(meta: dict) -> dict:
    lines_out = []
    for line in METRO_LINES:
        stations_out = []
        pts_out = []
        for idx, st in enumerate(line["stations"]):
            px, py = ll_to_px(meta, st["lng"], st["lat"], 4.0 if not st["tunnel"] else -2.0)
            stations_out.append(
                {
                    "idx": idx,
                    "name": st["name"],
                    "gu": st["gu"],
                    "lat": st["lat"],
                    "lng": st["lng"],
                    "x": round(px, 1),
                    "y": round(py, 1),
                    "tunnel": st["tunnel"],
                    "interchange": bool(st.get("interchange")),
                }
            )
            pts_out.append([round(px, 1), round(py, 1), 1 if st["tunnel"] else 0])
        lines_out.append(
            {
                "id": line["id"],
                "name": line["name"],
                "gu": line["gu"],
                "color": line["color"],
                "headwaySec": line["headwaySec"],
                "stations": stations_out,
                "pts": pts_out,
            }
        )
    return {"lines": lines_out}


def build_bus_data(meta: dict) -> dict:
    routes_out = []
    for rt in BUS_ROUTES:
        stops_out = []
        for st in rt["stops"]:
            px, py = ll_to_px(meta, st["lng"], st["lat"])
            stops_out.append({"name": st["name"], "lat": st["lat"], "lng": st["lng"], "x": round(px, 1), "y": round(py, 1)})
        routes_out.append(
            {
                "num": rt["num"],
                "name": rt["name"],
                "gu": rt["gu"],
                "color": rt["color"],
                "headwaySec": rt["headwaySec"],
                "stops": stops_out,
            }
        )
    return {"routes": routes_out}


def build_trails_data(viewer_places: list[dict]) -> dict:
    by_slug = {p["slug"]: p for p in viewer_places}
    trails_out = []
    for tr in TRAILS:
        stops_out = []
        for i, st in enumerate(tr["stops"], start=1):
            p = by_slug.get(st["slug"])
            if not p:
                continue
            stops_out.append(
                {
                    "n": i,
                    "slug": p["slug"],
                    "name": p["name"],
                    "gu": p["gu"],
                    "x": p["x"],
                    "y": p["y"],
                    "lat": p["lat"],
                    "lng": p["lng"],
                    "openH": p["openH"],
                    "closeH": p["closeH"],
                    "closedDays": p["closedDays"],
                    "note": st["note"],
                }
            )
        trails_out.append(
            {
                "id": tr["id"],
                "name": tr["name"],
                "gu": tr["gu"],
                "kind": tr["kind"],
                "color": tr["color"],
                "duration": tr["duration"],
                "distance": tr["distance"],
                "bestTime": tr["bestTime"],
                "summary": tr["summary"],
                "summaryGu": tr["summaryGu"],
                "stops": stops_out,
            }
        )
    return {"trails": trails_out}


def main():
    meta = load_meta(OUT_DIR / "meta.json")
    PUB_DIR.mkdir(parents=True, exist_ok=True)

    vd = build_viewer_data(meta)
    streets, street_geometry = compile_streets(meta)
    sd = build_search_data(meta, streets)
    md = build_metro_data(meta)
    bd = build_bus_data(meta)
    td = build_trails_data(vd["places"])

    files = {
        "viewer_data.json": vd,
        "search_data.json": sd,
        "streets.json": street_geometry,
        "metro_data.json": md,
        "bus_data.json": bd,
        "trails_data.json": td,
    }
    for fname, obj in files.items():
        p = PUB_DIR / fname
        with open(p, "w") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        print(f"Wrote {fname:18s} -> {p.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
