"""Attach Google Open Buildings Temporal V1 height estimates to the atlas.

Use the 2023 2m cells and fall back to 4m when no 2m sample survives.
Keeps explicit OSM or Overture height and floor tags. Run on fresh atlas files.
"""

from collections import defaultdict
from pathlib import Path
import gzip, hashlib, json, math
import numpy as np
from scipy.spatial import cKDTree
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


def samples(step):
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
    folder = CACHE / ("height2" if step == 2 else "height")
    files = sorted(folder.glob("*.npz"))
    required = {Path(t["name"]).name+".npz" for t in json.loads(Path(__file__).with_name("height_tiles.json").read_text())}
    if not required.issubset({file.name for file in files}):
        raise ValueError("Missing satellite data, run fetch_heights.py first")
    for path in files:
        if path.name not in required:
            continue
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
            transform=from_origin(left, top, step, step),
            dtype="int32",
        )
        if step == 2:
            ok = (w > 30) & (h > 0) & (ids > 0)
        else:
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


def physical(value, low, high):
    try:
        n = float(value)
    except (TypeError, ValueError):
        return 0
    return n if low <= n <= high else 0


def features(a):
    # Match similar satellite readings and sizes in the same part of town.
    # The drawing compresses the vertical ground axis by half.
    return np.column_stack((6*np.log(a[:,0].clip(1)), .75*np.log(a[:,1].clip(15)),
                            a[:,2]/3200, a[:,3]/1600))


def calibrate(train, queries):
    """Rows: satellite height, area, projected x and y, tagged metres (train)."""
    if len(train) < 36:
        raise ValueError("Insufficient tagged buildings")
    tree = cKDTree(features(train))
    out = np.empty(len(queries))
    # Keep the middle half of 36 predictions. Correct modest differences
    # in raw height without allowing very low satellite readings to dominate.
    for first in range(0, len(queries), 24000):
        q = queries[first:first+24000]
        _, idx = tree.query(features(q), k=36, workers=3)
        ratio = ((q[:,0,None]+3)/(train[idx,0]+3))**.6
        h = np.sort(train[idx,4]*ratio, axis=1)[:,9:27].mean(axis=1)
        out[first:first+len(q)] = np.clip(h, 3.2, 100)
    return out


def apply(values=None, preserve_holes=False):
    if values is None:
        values = samples(4)
        values.update(samples(2))
    existing = {}
    holes = {}
    special = {}
    for b in json.loads((CACHE / "osm/buildings.json").read_text()):
        t = b["tags"]
        i = identity(b["id"])
        h = physical(t.get("height"), 2, 180)
        levels = physical(t.get("building:levels"), 1, 45)
        if h or levels:
            existing[i] = (h, levels)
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
        h = physical(row["height"], 2, 180)
        levels = physical(row["num_floors"], 1, 45)
        if h or levels:
            existing[identity("ov_" + row["id"] + "_0")] = (h, levels)
    # The style seed is a truncated hash shared by unrelated footprints
    # occasionally. Accept a tag only when it agrees with the height packed
    # from the actual source record before the join.
    def matches(o):
        h, floors = existing.get(o[2], (0, 0))
        return (h or floors) and abs(o[3]/2.7 - (h or 3.3*floors+1.2)) < .01

    fit, queries, missing_small = [], {}, []
    paths = sorted(ATLAS.glob("*.bin"))
    known = set()
    for f in paths:
        for o in read(f).get("objects", []):
            if o[1] != "b":
                continue
            k = key(o)
            row = (values.get(k, 0), o[4], o[6][0], o[6][1])
            if matches(o):
                if k in known:
                    continue
                known.add(k)
                h, levels = existing[o[2]]
                measured = h or 3.3 * levels + 1.2
                if k in values and 3 <= measured <= 100:
                    fit.append((*row, measured))
                elif k not in values and o[4] < 125:
                    missing_small.append(measured)
            elif k in values:
                queries[k] = row
    train = np.asarray(fit)
    estimates = calibrate(train, np.array(list(queries.values())))
    predictions = dict(zip(queries, estimates.tolist()))
    del queries
    # Small structures that have no raster support used to inherit the
    # two-storey citywide default even for small outbuildings.
    small = float(np.median(missing_small)) if len(missing_small) >= 50 else 7.2
    print("Calibration records",len(fit),"small fallback sample",len(missing_small),"median",small)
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
            # Low six bits hold the architectural style. Bits 6–7 store
            # provenance (fallback, raster, levels, explicit height). The
            # remaining bits preserve the mapped number of storeys.
            o[5] &= 63
            if matches(o):
                h, levels = existing[o[2]]
                o[3] = round(2.7 * (h or 3.3*levels+1.2), 2)
                o[5] |= ((3 if h else 2) << 6) | (round(levels) << 8)
            elif k in predictions:
                o[3] = round(2.7 * predictions[k], 1)
                o[5] |= 1 << 6
                sampled.add(k)
            elif o[4] < 125 and not (o[5] & 27) and o[3] == 19.44:
                o[3] = round(2.7 * small, 2)
            if o[3] >= 48.5 and not o[5] & 11:
                o[5] |= 4
            else:
                o[5] &= ~4
            o[5] |= special.get(o[2], 0)
            if preserve_holes:
                if len(o) > 7 and o[7]:
                    courts.add(k)
            elif holes.get(o[2]):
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
    from guide_atlas import update
    update()
