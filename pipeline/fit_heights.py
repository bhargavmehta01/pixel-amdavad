"""Attach Google Open Buildings Temporal V1 height estimates to the atlas.

Uses the 2023 4m overviews in .cache/height, prepared by fetch_heights.py.
Keeps explicit OSM or Overture height and floor tags. Run on fresh atlas files.
"""

from collections import defaultdict
from pathlib import Path
import gzip, hashlib, json, math
import numpy as np
import pyarrow.parquet as pq
import pyarrow.compute as pc
from shapely.geometry import Polygon
from rasterio.features import rasterize
from rasterio.transform import from_origin
from proj import compute_meta, px_to_en, ll_to_px

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
ATLAS = ROOT / "web/public/atlas"
geo = compute_meta()


def identity(id):
    return int(hashlib.md5(str(id).encode()).hexdigest()[:8], 16)


def key(o):
    return (o[0], o[2])


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def write(path, data):
    encoded = json.dumps(data, separators=(",", ":")).encode()
    path.write_bytes(gzip.compress(encoded, compresslevel=5, mtime=0))


def bounds(p):
    return min(p[::2]), min(p[1::2]), max(p[::2]), max(p[1::2])


def samples():
    buildings = {}
    cells = sorted(ATLAS.glob("*.bin"))
    for f in cells:
        for o in read(f).get("objects", []):
            if o[1] != "b" or key(o) in buildings:
                continue
            buildings[key(o)] = o[6]
    print(len(buildings), "footprints")
    # Only the ring is needed, and each cell contains copies of its neighbours.
    tiles = defaultdict(list)
    for path in sorted((CACHE / "height").glob("*.npz")):
        with np.load(path) as tile:
            x, y = float(tile["ox"]), float(tile["oy"])
        for i in range(math.floor(x / 10000), math.floor((x + 12500) / 10000) + 1):
            for j in range(math.floor((y - 12500) / 10000), math.floor(y / 10000) + 1):
                tiles[i, j].append((x, y, path))
    candidates = defaultdict(list)
    for k, p in buildings.items():
        x, y = px_to_en(geo, p[0] * 0.5, p[1] * 0.5)
        for left, top, path in tiles[int(x // 10000), int(y // 10000)]:
            if left <= x < left + 12500 and top - 12500 < y <= top:
                candidates[path].append(k)
    values = {}
    for path, keys in sorted(candidates.items(), key=lambda t: -len(t[1])):
        with np.load(path) as tile:
            h = tile["h"]
            w = tile["p"]
            left = float(tile["ox"])
            top = float(tile["oy"])

        def shapes():
            for idx, k in enumerate(keys):
                p = buildings[k]
                yield (
                    Polygon(
                        [px_to_en(geo, x / 2, y / 2) for x, y in zip(p[::2], p[1::2])]
                    ),
                    idx + 1,
                )

        ids = rasterize(
            shapes(),
            out_shape=h.shape,
            transform=from_origin(left, top, 4, 4),
            dtype="int32",
        )
        ok = (w >= 40) & (h >= 20) & (ids > 0)
        weight = np.bincount(ids[ok], weights=w[ok], minlength=len(keys) + 1)
        height = np.bincount(
            ids[ok], weights=h[ok].astype(float) * w[ok], minlength=len(keys) + 1
        )
        for idx in np.flatnonzero(weight > 0):
            k = keys[idx - 1]
            if k not in values or weight[idx] > values[k][0]:
                values[k] = (weight[idx], height[idx] / weight[idx] / 10)
        print(path.stem, len(keys), len(values), flush=True)
    return {k: v for k, (_, v) in values.items()}


def apply():
    values = samples()
    existing = set()
    holes = {}
    special = {}
    for b in json.loads((CACHE / "osm/buildings.json").read_text()):
        t = b["tags"]
        i = identity(b["id"])
        if t.get("height") or t.get("building:levels"):
            existing.add(i)
        if b.get("holes"):
            holes[i] = [
                [round(v * 16) / 8 for pt in ring for v in ll_to_px(geo, *pt)]
                for ring in b["holes"]
                if len(ring) >= 4
            ]
        if t.get("building") in (
            "warehouse",
            "industrial",
            "factory",
            "shed",
            "hangar",
        ):
            special[i] = 32
    t = pq.read_table(CACHE / "greater.parquet", columns=["id", "height", "num_floors"])
    for row in t.filter(
        pc.or_(t["height"].is_valid(), t["num_floors"].is_valid())
    ).to_pylist():
        existing.add(identity("ov_" + row["id"] + "_0"))
    # Derive a local monotone calibration from buildings with floor/height tags.
    fit = []
    paths = sorted(ATLAS.glob("*.bin"))
    known = set()
    for f in paths:
        for o in read(f).get("objects", []):
            if o[1] != "b" or o[2] not in existing or key(o) in known:
                continue
            known.add(key(o))
            if key(o) in values and 3 <= o[3] / 2.7 <= 100:
                fit.append((values[key(o)], o[3] / 2.7))
    a = np.array(fit)
    xp = []
    yp = []
    for lo, hi in zip(
        [0, 4, 6, 8, 10, 13, 17, 22, 30, 45], [4, 6, 8, 10, 13, 17, 22, 30, 45, 100]
    ):
        m = a[(a[:, 0] >= lo) & (a[:, 0] < hi)]
        if len(m) < 25:
            continue
        x, y = np.median(m, axis=0)
        xp.append(x)
        yp.append(max(yp[-1] if yp else 0, y))
        print("height bin", len(m), x, y)
    if len(xp) < 3:
        raise ValueError("Insufficient calibration sample")
    raw = np.arange(1001) / 10
    mapped = np.clip(
        np.where(raw > xp[-1], raw * yp[-1] / xp[-1], np.interp(raw, xp, yp)), 3.2, 100
    )
    sampled = set()
    courts = set()
    # Rebuild the spatial index of the changed buildings to avoid cutting
    # off roofs or shadows when a taller building reaches a neighbouring tile.
    output = defaultdict(list)
    seen = set()
    for f in paths:
        for o in read(f).get("objects", []):
            k = key(o)
            if o[1] != "b" or k in seen:
                continue
            seen.add(k)
            if k in values and o[2] not in existing:
                o[3] = round(2.7 * mapped[min(1000, round(values[k] * 10))], 1)
                sampled.add(k)
            if o[3] >= 48.5 and not o[5] & 11:
                o[5] |= 4
            else:
                o[5] &= ~4
            o[5] |= special.get(o[2], 0)
            if holes.get(o[2]):
                o[7:] = [holes[o[2]]]
                courts.add(k)
            elif len(o) > 7:
                o[7:] = []
            x, y, r, b = bounds(o[6])
            height = o[3]
            for i in range(
                max(-32, math.floor((x - 25) / 1024)),
                min(96, math.floor((r + 0.66 * height + 25) / 1024) + 1),
            ):
                for j in range(
                    max(-16, math.floor((y - height - 25) / 1024)),
                    min(48, math.floor((b + 25) / 1024) + 1),
                ):
                    output[i, j].append(o)
    print(
        "measured or floor tags",
        len(known),
        "satellite estimates",
        len(sampled),
        "other",
        len(seen) - len(known) - len(sampled),
        "courtyards",
        len(courts),
    )
    for f in paths:
        d = read(f)
        i, j = map(int, f.stem.split("_"))
        obj = [o for o in d.get("objects", []) if o[1] != "b"] + output.pop((i, j), [])
        if obj:
            d["objects"] = sorted(obj, key=lambda o: (o[0], o[2]))
        else:
            d.pop("objects", None)
        write(f, d)


if __name__ == "__main__":
    apply()
