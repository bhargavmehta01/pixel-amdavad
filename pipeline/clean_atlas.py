"""Remove duplicate extrusions and repair invalid shells after fit_heights.py.

Only edits building records. A clipped polygon stays inside its previous cell
index. No source pixel, road, route, height, or station is reinterpreted.
Run before baking overview tiles and place art.
"""

import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import sys

import shapely as s
from shapely.geometry.polygon import orient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from audit_geometry import PUBLIC, cell, coords, identity, scan

# Explicit OSM compound outlines. Their child buildings are already in
# the atlas. Only remove if there are several independently mapped parts.
# The numbers are stable object seeds from build_atlas.py.
COMPOUNDS = {
    3789842707,  # OSM 875814184 Dadanagar convention grounds (6 buildings)
    3445791930,  # OSM 1387867132 SSIT campus, including workshop
    184518093,  # OSM 314448237 AMC campus, Sardar Patel Bhavan blocks
    2210646339,  # OSM 1106939532 Sidhhi Vinayak Residency, seven blocks
    1577450466,  # OSM 521046868 Yoeshwar Residency, seven blocks
}
# Preserve OSM 257623633, the detailed four-floor Nexus Ahmedabad One
# outline, over the coarse eight-vertex parcel and interior tenant polygon.
MALL = 3934874502
MALL_ALTERNATIVES = {2367202715, 1339723332}
PROTECTED = {1099545035, 2814565240, 3063038838, 3729848453}


def reference(row):
    return (round(row["depth"] * 100) << 32) | row["seed"]


def polygon(o):
    p = s.Polygon(coords(o[6]))
    if not p.is_valid:
        p = p.buffer(0)
    # A relation can contain disjoint buildings. A courtyard of one
    # building must never be cut from every sibling sharing its seed.
    for raw in o[7] if len(o) > 7 else []:
        hole = s.Polygon(coords(raw))
        if hole.is_valid and p.covers(hole):
            p = p.difference(hole)
    return p


def parts(p):
    return [
        piece
        for piece in s.get_parts(s.set_precision(p, 0.125))
        if piece.geom_type == "Polygon" and piece.area > 0
    ]


def write_polygon(o, p):
    def ring(r):
        return [float(n) for point in r.coords for n in point]

    p = orient(p)
    assert p.is_valid and not p.is_empty
    out = [*o[:4], round(p.area / 4), o[5], ring(p.exterior)]
    if p.interiors:
        out.append([ring(r) for r in p.interiors])
    return out


def clean(root, report):
    candidates = {reference(row) for row in report["invalid"]}
    pairs = [tuple(map(reference, row["buildings"])) for row in report["overlaps"]]
    for pair in pairs:
        candidates.update(pair)
    if not candidates:
        print("No overlapping or invalid shells")
        return
    cells = set()
    objects = {}
    for path in sorted(root.glob("*.bin")):
        ij = tuple(map(int, path.stem.split("_")))
        for o in cell(root, *ij).get("objects", []):
            if o[1] == "b" and identity(o) in candidates:
                cells.add(ij)
                objects[identity(o)] = o
    if objects.keys() != candidates:
        raise ValueError("The report is out of date. Run again without --report.")
    original = {k: polygon(o) for k, o in objects.items()}
    current = {k: max(parts(p), key=lambda g: g.area) for k, p in original.items()}
    links = Counter(a for pair in pairs for a in pair)
    removed = Counter()
    corrected = {reference(row) for row in report["invalid"]}

    for k, o in objects.items():
        if o[2] in COMPOUNDS and links[k] >= 3:
            del current[k]
            removed["compound"] += 1
        if o[2] in MALL_ALTERNATIVES and any(v[2] == MALL for v in objects.values()):
            del current[k]
            removed["mall_duplicate"] += 1

    def rank(k):
        o = objects[k]
        return (
            o[2] in PROTECTED or o[2] == MALL,
            bool(o[5] & 1),
            current[k].area,
            len(o[6]),
            -o[2],
        )

    for a, b in pairs:
        if a not in current or b not in current:
            continue
        win, other = sorted((a, b), key=rank, reverse=True)
        patch, base = current[other], current[win]
        overlap = patch.intersection(base).area
        if overlap < 0.5 * min(patch.area, base.area):
            continue
        # Buildings with identical walls include OSM relation/way pairs.
        # Preserve outside portions of a partial overlap when they remain
        # large enough to meet the original 10 sq m import threshold.
        remainder = parts(patch.difference(base))
        largest = max(remainder, key=lambda g: g.area, default=None)
        if largest is None or largest.area < 40 or overlap >= 0.9 * patch.area:
            del current[other]
            removed["redundant"] += 1
        else:
            current[other] = largest
            corrected.add(other)
    changed = {k for k in objects if k not in current or k in corrected}
    assert not any(objects[k][2] in PROTECTED for k in changed)
    output = {k: write_polygon(objects[k], current[k]) for k in changed if k in current}
    count = 0
    for i, j in sorted(cells):
        data = cell(root, i, j)
        rows = []
        for o in data["objects"]:
            key = identity(o) if o[1] == "b" else None
            if key not in changed:
                rows.append(o)
            elif key in output:
                rows.append(output[key])
        if rows == data["objects"]:
            continue
        data["objects"] = rows
        path = root / f"{i}_{j}.bin"
        tmp = path.with_suffix(".tmp")
        raw = json.dumps(data, separators=(",", ":")).encode()
        tmp.write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))
        tmp.replace(path)
        count += 1
    print(
        f"Updated {count} cells, repaired {len(output)} outlines, removed {dict(removed)}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atlas", type=Path, default=PUBLIC / "atlas")
    parser.add_argument(
        "--report", type=Path, help="Fresh JSON from scripts/audit_geometry.py"
    )
    args = parser.parse_args()
    report = (
        json.loads(args.report.read_text()) if args.report else scan(args.atlas, False)
    )
    clean(args.atlas, report)
