"""Extract real Ahmedabad geometry from Geofabrik Western India .osm.pbf using pyosmium.

Outputs clean JSON files in ../.cache/osm/:
  - buildings.json
  - water.json
  - landuse.json
  - roads.json
  - rails.json
  - places.json
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import osmium

# The larger isometric canvas has corners well outside the original lat/lon box.
DEFAULT_BBOX = (72.25,22.74,72.91,23.35)

ROOT = Path(__file__).resolve().parent.parent
PBF_PATH = ROOT / ".cache" / "western-zone-latest.osm.pbf"
OUT_DIR = ROOT / ".cache" / "osm"

# Slightly padded bbox so rivers, roads, and perimeter buildings render cleanly to edges.
PAD = 0.008
MIN_LON, MIN_LAT, MAX_LON, MAX_LAT = (
    DEFAULT_BBOX[0] - PAD,
    DEFAULT_BBOX[1] - PAD,
    DEFAULT_BBOX[2] + PAD,
    DEFAULT_BBOX[3] + PAD,
)

MAJOR_HIGHWAYS = {
    "busway",
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "residential",
    "unclassified",
    "living_street",
    "service",
    "pedestrian",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
    "footway",
    "cycleway",
    "path",
    "track",
}


def in_bbox(lon: float, lat: float) -> bool:
    return MIN_LON <= lon <= MAX_LON and MIN_LAT <= lat <= MAX_LAT


def ring_from_nodes(nodes) -> list[list[float]]:
    pts = []
    for n in nodes:
        if n.location.valid():
            pts.append([round(n.location.lon, 6), round(n.location.lat, 6)])
    return pts


def any_in_bbox(pts: list[list[float]]) -> bool:
    for lon, lat in pts:
        if in_bbox(lon, lat):
            return True
    return False


class AhmedabadExtractor(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.buildings = []
        self.water = []
        self.landuse = []
        self.roads = []
        self.rails = []
        self.places = []
        self.way_count = 0
        self.rel_count = 0

    def node(self, n):
        if not n.location.valid():
            return
        lon, lat = n.location.lon, n.location.lat
        if not in_bbox(lon, lat):
            return
        if not n.tags:
            return
        tags = dict(n.tags)
        place = tags.get("place")
        name = tags.get("name") or tags.get("name:en")
        amenity = tags.get("amenity")
        historic = tags.get("historic")
        tourism = tags.get("tourism")
        railway = tags.get("railway")
        aeroway = tags.get("aeroway")
        leisure = tags.get("leisure")
        if name and (
            place in {"suburb", "neighbourhood", "quarter", "locality", "town", "village"}
            or historic
            or tourism in {"attraction", "museum", "monument", "viewpoint"}
            or railway in {"station", "halt", "subway_entrance"}
            or amenity in {"place_of_worship", "university", "college", "hospital", "marketplace", "bus_station"}
            or leisure in {"park", "stadium", "garden"}
            or aeroway in {"aerodrome", "terminal"}
        ):
            self.places.append(
                {
                    "id": n.id,
                    "station": tags.get("station",""),
                    "ref": tags.get("ref",""),
                    "name": name,
                    "gu": tags.get("name:gu", ""),
                    "lon": round(lon, 6),
                    "lat": round(lat, 6),
                    "kind": place or historic or tourism or railway or amenity or leisure or aeroway or "poi",
                }
            )

    def way(self, w):
        self.way_count += 1
        if not w.tags:
            return
        tags = dict(w.tags)
        pts = ring_from_nodes(w.nodes)
        if len(pts) < 2 or not any_in_bbox(pts):
            return

        is_closed = len(pts) >= 4 and pts[0] == pts[-1]

        # Buildings
        if "building" in tags and tags["building"] != "no" and is_closed:
            self.buildings.append(
                {
                    "id": w.id,
                    "pts": pts,
                    "tags": {
                        k: tags[k]
                        for k in (
                            "building",
                            "height",
                            "building:levels",
                            "name",
                            "name:gu",
                            "amenity",
                            "historic",
                            "religion",
                            "aeroway",
                            "leisure",
                        )
                        if k in tags
                    },
                }
            )
            return

        # Highways / roads / bridges
        hw = tags.get("highway")
        if hw in MAJOR_HIGHWAYS:
            self.roads.append(
                {
                    "id": w.id,
                    "hw": hw,
                    "name": tags.get("name") or tags.get("name:en") or "",
                    "gu": tags.get("name:gu", ""),
                    "bridge": tags.get("bridge") in {"yes", "viaduct", "cantilever", "aqueduct"},
                    "oneway": tags.get("oneway") == "yes",
                    "lanes": tags.get("lanes", ""),
                    "pts": pts,
                }
            )
            return

        # Railways & Metro
        rw = tags.get("railway")
        if rw in {"rail", "subway", "light_rail", "monorail"}:
            self.rails.append(
                {
                    "id": w.id,
                    "rw": rw,
                    "name": tags.get("name", ""),
                    "tunnel": tags.get("tunnel") == "yes",
                    "bridge": tags.get("bridge") == "yes",
                    "pts": pts,
                }
            )
            return

        # Water features (polygons & linear waterways)
        nat = tags.get("natural")
        ww = tags.get("waterway")
        lu = tags.get("landuse")
        if nat == "water" or ww in {"river", "riverbank", "canal", "stream"} or lu in {"reservoir", "basin"}:
            self.water.append(
                {
                    "id": w.id,
                    "closed": is_closed,
                    "kind": ww or nat or lu,
                    "name": tags.get("name", ""),
                    "pts": pts,
                }
            )
            return

        # Landuse / leisure / aeroway
        leis = tags.get("leisure")
        aero = tags.get("aeroway")
        amen = tags.get("amenity")
        if is_closed and (
            lu in {"farmland","orchard","residential", "commercial", "retail", "industrial", "park", "grass", "recreation_ground", "meadow", "cemetery", "forest", "construction", "brownfield", "religious", "railway"}
            or leis in {"park", "garden", "pitch", "stadium", "sports_centre", "playground", "golf_course"}
            or nat in {"wood", "scrub", "sand", "beach", "wetland"}
            or aero in {"aerodrome", "apron", "runway", "taxiway"}
            or amen in {"university", "college", "school", "hospital", "parking"}
        ):
            self.landuse.append(
                {
                    "id": w.id,
                    "kind": aero or leis or nat or amen or lu,
                    "name": tags.get("name", ""),
                    "pts": pts,
                }
            )
        elif aero in {"runway", "taxiway"} and len(pts) >= 2:
            self.landuse.append(
                {
                    "id": w.id,
                    "kind": aero,
                    "name": tags.get("name", ""),
                    "linear": True,
                    "pts": pts,
                }
            )

    def area(self, a):
        # Capture multipolygon water / parks / large buildings / aeroway
        if a.from_way():
            return
        self.rel_count += 1
        tags = dict(a.tags)
        nat = tags.get("natural")
        ww = tags.get("waterway")
        lu = tags.get("landuse")
        leis = tags.get("leisure")
        aero = tags.get("aeroway")
        is_water = nat == "water" or ww == "riverbank" or lu in {"reservoir", "basin"}
        is_building = "building" in tags and tags["building"] != "no"
        is_land = (
            lu in {"park", "grass", "recreation_ground", "forest", "industrial", "commercial", "residential", "cemetery"}
            or leis in {"park", "garden", "pitch", "stadium", "sports_centre"}
            or nat in {"wood", "scrub", "wetland"}
            or aero in {"aerodrome", "apron"}
        )
        if not (is_water or is_building or is_land):
            return

        rings = []
        for outer in a.outer_rings():
            op = ring_from_nodes(outer)
            if len(op) >= 4 and any_in_bbox(op):
                inners = []
                for inner in a.inner_rings(outer):
                    ip = ring_from_nodes(inner)
                    if len(ip) >= 4:
                        inners.append(ip)
                rings.append((op, inners))
        if not rings:
            return

        for op, inners in rings:
            if is_water:
                self.water.append(
                    {
                        "id": f"rel_{a.id}",
                        "closed": True,
                        "kind": ww or nat or lu or "water",
                        "name": tags.get("name", ""),
                        "pts": op,
                        "holes": inners,
                    }
                )
            elif is_building:
                self.buildings.append(
                    {
                        "id": f"rel_{a.id}",
                        "pts": op,
                        "holes": inners,
                        "tags": {
                            k: tags[k]
                            for k in ("building", "height", "building:levels", "name", "name:gu", "amenity", "historic", "religion")
                            if k in tags
                        },
                    }
                )
            elif is_land:
                self.landuse.append(
                    {
                        "id": f"rel_{a.id}",
                        "kind": aero or leis or nat or lu,
                        "name": tags.get("name", ""),
                        "pts": op,
                        "holes": inners,
                    }
                )


def main():
    if not PBF_PATH.exists():
        raise SystemExit(f"Missing {PBF_PATH}")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    print(f"Extracting Ahmedabad bbox {DEFAULT_BBOX} from {PBF_PATH}...")
    handler = AhmedabadExtractor()
    handler.apply_file(str(PBF_PATH), locations=True, idx="flex_mem")
    dt = time.time() - t0
    print(f"Done in {dt:.1f}s:")
    datasets = {
        "buildings": handler.buildings,
        "water": handler.water,
        "landuse": handler.landuse,
        "roads": handler.roads,
        "rails": handler.rails,
        "places": handler.places,
    }
    for name, items in datasets.items():
        p = OUT_DIR / f"{name}.json"
        with open(p, "w") as f:
            json.dump(items, f)
        print(f"  {name:10s}: {len(items):6d} features -> {p.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
