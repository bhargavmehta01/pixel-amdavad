"""Keep decorative tree crowns and street furniture off bus routes.

The renderer adds scenery after packing the mapped roads. An object can be
clear of one side of a boulevard but project into the central Janmarg lane.
Test the silhouettes in the same projected units as paint.js. Never remove
a real building, station, road or vehicle report to make a route visible.
"""

import argparse
import gzip
import json
from collections import Counter
from pathlib import Path

import numpy as np
import shapely as s

PUBLIC = Path(__file__).resolve().parents[1] / "web/public"


def route_index():
    network = json.loads((PUBLIC / "corridors.json").read_text())
    points = np.asarray(network["points"]) * 2
    segments = set()
    for route in network["routes"].values():
        for run in route[3]:
            segments.update(tuple(sorted(pair)) for pair in zip(run, run[1:]))
    return s.STRtree(s.linestrings(points[sorted(segments)]))


def key(o):
    return o[1], o[3], o[0]


def obstacles(index, objects):
    # The world axes are twice the logical map scale. Include the crown
    # as well as the root: a tree can lean over a route in projection.
    seen = {key(o): o for o in objects if o[1] in ("t", "l", "v")}
    result = set()
    for kind in ("t", "l", "v"):
        rows = [o for o in seen.values() if o[1] == kind]
        if not rows:
            continue
        x, y, param = np.asarray([[o[3], o[0], o[4]] for o in rows]).T

        def mark(shapes, width):
            a, _ = index.query(shapes, predicate="dwithin", distance=width)
            result.update(key(rows[i]) for i in set(a))

        bases = np.stack((x, y), axis=1)
        if kind == "v":
            # Suppress only illustrated vehicles on the matching centreline.
            mark(s.points(bases), 2.5)
        elif kind == "t":
            top = np.stack((x, y - param * 1.4), axis=1)
            mark(s.linestrings(np.stack((bases, top), axis=1)), 2.5)
            mark(s.points(top), param * 1.06 + 1.6)
        else:
            top = np.stack((x, y - 15), axis=1)
            light = np.stack((x + param * 6, y - 16), axis=1)
            mark(s.linestrings(np.stack((bases, top, light), axis=1)), 1.9)
    return result


def clear(check):
    root = PUBLIC / "atlas"
    index = route_index()
    hits = set()
    paths = []
    for f in sorted(root.glob("*.bin")):
        x, y = (int(n) * 1024 for n in f.stem.split("_"))
        if not len(index.query(s.box(x - 130, y - 130, x + 1154, y + 1154))):
            continue
        paths.append(f)
        data = json.loads(gzip.decompress(f.read_bytes()))
        hits.update(obstacles(index, data.get("objects", [])))
    counts = Counter(k[0] for k in hits)
    print("Objects intersecting bus corridors", dict(counts))
    if check:
        if hits:
            raise SystemExit("Run clear_transit.py and rebake the affected views")
        return
    if not hits:
        return
    changed = 0
    for f in paths:
        data = json.loads(gzip.decompress(f.read_bytes()))
        rows = data.get("objects", [])
        kept = [o for o in rows if o[1] not in ("t", "l", "v") or key(o) not in hits]
        if len(kept) == len(rows):
            continue
        if kept:
            data["objects"] = kept
        else:
            data.pop("objects")
        raw = json.dumps(data, separators=(",", ":")).encode()
        tmp = f.with_suffix(".tmp")
        tmp.write_bytes(gzip.compress(raw, compresslevel=5, mtime=0))
        tmp.replace(f)
        changed += 1
    print("Updated", changed, "atlas cells")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    clear(parser.parse_args().check)
