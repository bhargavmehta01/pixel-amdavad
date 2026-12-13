"""Audit rendered atlas geometry in-place without rewriting source or assets.

Run with the pipeline Python environment. Example:
    python scripts/audit_geometry.py --report /tmp/atlas-geometry.json

Cell overlap is intentional. Deduplicate the painter's (depth, seed) identities,
then check real polygons, including courtyard holes, not screen bounding boxes.
Flagged overlaps are review candidates, e.g. a canopy may legitimately cover
a smaller structure. The tests cannot establish that a source survey is true.
"""

import argparse
from collections import Counter
import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely as s
from shapely import affinity

PUBLIC = Path(__file__).resolve().parents[1] / "web/public"
CELL = 1024
BLOCK = 8


def cell(root, i, j):
    return json.loads(gzip.decompress((root / f"{i}_{j}.bin").read_bytes()))


def coords(ring):
    return list(zip(ring[::2], ring[1::2]))


def identity(o):
    return (round(o[0] * 100) << 32) | o[2]


def polygons(objects):
    # Vectorize work across the block. Missing closing vertices are recorded
    # separately because GEOS closes them implicitly but Canvas walls don't.
    rings = [o[6] for o in objects]
    sizes = [len(r) // 2 for r in rings]
    xy = np.concatenate(rings).reshape(-1, 2)
    index = np.repeat(np.arange(len(rings)), sizes)
    shapes = s.polygons(s.linearrings(xy, indices=index))
    for i, o in enumerate(objects):
        if len(o) > 7 and o[7]:
            shapes[i] = s.Polygon(coords(o[6]), list(map(coords, o[7])))
    return shapes


def details(o):
    p = o[6]
    return dict(
        depth=o[0],
        seed=o[2],
        first=[p[0] / 2, p[1] / 2],
        height_m=round(o[3] / 2.7, 1),
        tagged_area_m2=o[4],
    )


def scan(root, roads):
    seen = {}
    alerts = {}
    invalid = {}
    broken = {}
    repeated, inconsistent = set(), set()
    intrusions = {}
    cells = 0
    # Each building is indexed into every cell touched by its footprint,
    # roof or shadow. Two intersecting footprints therefore share a cell.
    for i in range(-32, 96, BLOCK):
        for j in range(-16, 48, BLOCK):
            block = {}
            lines = set()
            for u in range(i, i + BLOCK):
                for v in range(j, j + BLOCK):
                    data = cell(root, u, v)
                    cells += 1
                    if roads:
                        lines.update(
                            tuple(r)
                            for _, bridge, walk, r in data.get("roads", [])
                            if not bridge and not walk and len(r) >= 4
                        )
                    local = set()
                    for o in data.get("objects", []):
                        if o[1] != "b":
                            continue
                        key = identity(o)
                        if key in local:
                            repeated.add(key)
                        local.add(key)
                        ring = o[6]
                        if len(ring) < 8 or len(ring) % 2 or o[3] <= 0:
                            raise ValueError(f"Unusable building at {u},{v}: {o[:6]}")
                        if ring[:2] != ring[-2:]:
                            broken[key] = details(o)
                        signature = hash(
                            (
                                o[3],
                                o[4],
                                o[5],
                                tuple(ring),
                                tuple(map(tuple, o[7])) if len(o) > 7 else (),
                            )
                        )
                        if seen.setdefault(key, signature) != signature:
                            inconsistent.add(key)
                        block[key] = o
            if not block:
                continue
            objects = list(block.values())
            shapes = polygons(objects)
            bad = ~s.is_valid(shapes)
            for k in np.flatnonzero(bad):
                o = objects[k]
                invalid[identity(o)] = dict(
                    **details(o), issue=s.is_valid_reason(shapes[k])
                )
            # Confine repair to this analysis. Never change exported geometry.
            shapes[bad] = s.buffer(shapes[bad], 0)
            # 2x isometric x,y coordinates have an area factor of four.
            areas = s.area(shapes) / 4
            tree = s.STRtree(shapes)
            a, b = tree.query(shapes, predicate="intersects")
            keep = a < b
            a, b = a[keep], b[keep]
            if len(a):
                overlap = s.area(s.intersection(shapes[a], shapes[b])) / 4
                minimum = np.minimum(areas[a], areas[b])
                maximum = np.maximum(areas[a], areas[b])
                review = (overlap >= 12) & (overlap >= minimum * 0.5)
                duplicate = (maximum > 0) & (overlap >= maximum * 0.9)
                for k in np.flatnonzero(review | duplicate):
                    left, right = objects[a[k]], objects[b[k]]
                    key = tuple(sorted((identity(left), identity(right))))
                    exact = s.equals(shapes[a[k]], shapes[b[k]])
                    kind = (
                        "exact" if exact else "near" if duplicate[k] else "substantial"
                    )
                    alerts[key] = dict(
                        kind=kind,
                        area_m2=round(float(overlap[k]), 2),
                        smaller_pct=round(float(100 * overlap[k] / minimum[k]), 2),
                        larger_pct=round(float(100 * overlap[k] / maximum[k]), 2),
                        buildings=[details(left), details(right)],
                    )
            if lines:
                streets = np.array([s.LineString(coords(p)) for p in sorted(lines)])
                a, b = tree.query(streets, predicate="intersects")
                # Convert each intersection to isotropic ground metres.
                inside = s.intersection(streets[a], shapes[b])
                length = s.length(
                    s.transform(inside, lambda xy: xy * [1, 2] / math.sqrt(8))
                )
                for k in np.flatnonzero(length > 6):
                    o = objects[b[k]]
                    key = identity(o)
                    if key not in intrusions or length[k] > intrusions[key]["length_m"]:
                        intrusions[key] = dict(
                            **details(o), length_m=round(float(length[k]), 2)
                        )
    overlaps = sorted(
        alerts.values(), key=lambda r: (-r["area_m2"], r["buildings"][0]["seed"])
    )
    counts = Counter(row["kind"] for row in overlaps)
    summary = dict(
        cells=cells,
        buildings=len(seen),
        invalid=len(invalid),
        open_rings=len(broken),
        repeated_in_cell=len(repeated),
        inconsistent_copies=len(inconsistent),
        exact_pairs=counts["exact"],
        near_pairs=counts["near"],
        substantial_pairs=counts["substantial"],
        street_crossings=len(intrusions) if roads else None,
    )
    return dict(
        summary=summary,
        overlaps=overlaps,
        invalid=list(invalid.values()),
        open_rings=list(broken.values()),
        repeated=sorted(repeated),
        inconsistent=sorted(inconsistent),
        street_crossings=sorted(intrusions.values(), key=lambda r: -r["length_m"]),
    )


def projected(o):
    p = coords(o[6])
    h = o[3]
    roof = affinity.translate(s.Polygon(p), yoff=-h)
    walls = [
        s.Polygon([(x, y), (u, v), (u, v - h), (x, y - h)])
        for (x, y), (u, v) in zip(p, p[1:])
        if x > u
    ]
    return s.union_all([roof, *walls])


def bridge(root):
    # Use the same 36 linear sections as paint.js. The canopy stops twelve
    # atlas units before the east walkway, which continues to the endpoint.
    icon = next(o for o in cell(root, 38, 19)["icons"] if o[0] == "atal-bridge")
    ax, ay, bx, by = icon[3]
    t = np.linspace(0, 1, 37)
    x = ax + (bx - ax - 12) * t
    y = ay + (by - ay) * (x - ax) / (bx - ax)
    top = y - 15 - 45 * np.sin(math.pi * t) ** 2 - 14 * np.sin(3 * math.pi * t) ** 2
    bottom = y + 12 + 4 * np.sin(math.pi * t) ** 2
    span = s.Polygon(list(zip(x, top)) + list(zip(x, bottom))[::-1])
    nearby = {}
    for i in range(math.floor((ax - 100) / CELL), math.floor((bx + 100) / CELL) + 1):
        for j in range(
            math.floor((by - 180) / CELL), math.floor((ay + 100) / CELL) + 1
        ):
            for o in cell(root, i, j).get("objects", []):
                if o[1] == "b":
                    nearby[identity(o)] = o
    output = {}
    mid = (ax + bx) * 0.5
    for label, box in [
        ("west", s.box(ax, by - 1000, mid, ay + 1000)),
        ("east", s.box(mid, by - 1000, bx, ay + 1000)),
    ]:
        shape = span.intersection(box)
        distance, seed = min(
            (shape.distance(projected(o)), o[2]) for o in nearby.values()
        )
        output[label] = dict(gap_atlas=round(distance, 2), nearest=seed)
    return output


def check_landmarks(root):
    targets = {
        "sarkhej-roza": 458701046,
        "kalupur-railway-station": 1807800676,
        "hutheesing-jain-temple": 4143270621,
        "dada-harir-vav": 2787014643,
        "moti-shahi-mahal": 3365465342,
        "swaminarayan-kalupur": 1099545035,
        "isro-sac": 2814565240,
        "tagore-memorial-hall": 3063038838,
        "badshah-no-hajiro": 3729848453,
        "bhadra-fort": 4022505316,
        "jama-masjid": 3859228289,
        "sidi-saiyyed-mosque": 901603698,
        "sidi-bashir-minars": 878541260,
        "kankaria-lake": 3889319168,
        "narendra-modi-stadium": 112960878,
    }
    places = json.loads((PUBLIC / "viewer_data.json").read_text())["places"]
    pins = {}
    for p in places:
        name = p["slug"]
        if name not in targets:
            continue
        point = s.Point(p["x"] * 2, p["y"] * 2)
        local = cell(root, math.floor(point.x / CELL), math.floor(point.y / CELL))
        # Interior courtyards are valid pin locations. Check the exterior.
        pins[name] = min(
            (
                round(point.distance(s.Polygon(coords(o[6]))), 2)
                for o in local.get("objects", [])
                if o[1] == "b" and o[2] == targets[name]
            ),
            default=None,
        )
    return dict(bridge=bridge(root), pin_offsets_atlas=pins)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atlas", type=Path, default=PUBLIC / "atlas")
    parser.add_argument(
        "--report",
        type=Path,
        help="Optional detailed JSON, including both building IDs",
    )
    parser.add_argument(
        "--roads", action="store_true", help="Also check grade-level road centrelines"
    )
    parser.add_argument(
        "--check", action="store_true", help="Fail on structural regressions"
    )
    args = parser.parse_args()
    report = scan(args.atlas, args.roads)
    report["landmarks"] = check_landmarks(args.atlas)
    if args.report:
        args.report.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(dict(**report["summary"], **report["landmarks"]), indent=2))
    if args.check:
        counts = report["summary"]
        if counts["cells"] != 8192 or counts["buildings"] <= 800000:
            raise SystemExit("Unexpectedly sparse geometry")
        for field in (
            "invalid",
            "open_rings",
            "inconsistent_copies",
            "repeated_in_cell",
            "exact_pairs",
            "near_pairs",
            "substantial_pairs",
        ):
            if counts[field]:
                raise SystemExit(f"Geometry needs attention. {field} = {counts[field]}")
        pins = report["landmarks"]["pin_offsets_atlas"]
        if len(pins) != 15 or any(d is None or d > 1 for d in pins.values()):
            raise SystemExit("Check landmark alignment")
        painter = "".join((PUBLIC / "paint.js").read_text().split())
        if "w=bx-ax-12" not in painter:
            raise SystemExit(
                "Recheck the east landing against the modified bridge profile"
            )
        if any(v["gap_atlas"] <= 2 for v in report["landmarks"]["bridge"].values()):
            raise SystemExit("Bridge canopy conflicts with a neighbouring building")


if __name__ == "__main__":
    main()
