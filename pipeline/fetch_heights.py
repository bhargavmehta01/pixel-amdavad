"""Read 2 m and 4 m height and presence overviews from the 2023 Google
Open Buildings Temporal release. The pinned list covers our UTM 43N extent.
Uses sparse temporary files so Rasterio can read the original GeoTIFF headers.
"""

import requests, concurrent.futures as cf, struct, json
from pathlib import Path
import numpy as np, rasterio

P = Path(__file__).resolve().parents[1] / ".cache/height"
base = "https://storage.googleapis.com/open-buildings-temporal-data/"
tiles = json.loads(Path(__file__).with_name("height_tiles.json").read_text())


def fetch(n, x, y):
    for i in range(3):
        try:
            r = requests.get(base + n, headers={"Range": f"bytes={x}-{y}"}, timeout=50)
            if r.status_code == 206 and len(r.content) == y + 1 - x:
                return r.content
            print(
                "bad",
                n,
                x,
                y,
                r.status_code,
                len(r.content),
                r.headers.get("Content-range"),
            )
        except Exception as e:
            print(str(e)[:75])
    raise ValueError(n)


def get(item, step):
    n = item["name"]
    name = n.split("/")[-1]
    width = 12500 // step
    folder = P if step == 4 else P.with_name("height2")
    folder.mkdir(exist_ok=True, parents=True)
    dst = folder / (name + ".npz")
    if dst.exists():
        return
    buf = fetch(n, 0, 131071)
    x = struct.unpack_from("<I", buf, 4)[0]
    parts = []
    while x:
        k = struct.unpack_from("<H", buf, x)[0]
        d = {}
        for i in range(k):
            c, t, m, o = struct.unpack_from("<HHII", buf, x + 2 + i * 12)
            if c in (256, 257, 322, 323, 284, 259):
                d[c] = o
            if c in (324, 325):
                d[c] = struct.unpack_from("<" + str(m) + "I", buf, o)
        if d[256] == width:
            for offset, length in list(zip(d[324], d[325]))[len(d[324]) // 3 :]:
                if length:
                    parts.append((offset, offset + length - 1))
        x = struct.unpack_from("<I", buf, x + 2 + k * 12)[0]
    if not parts:
        raise ValueError("missing overview")
    slices = []
    for start, end in sorted(parts):
        if slices and start - slices[-1][1] < 32000:
            slices[-1][1] = end
        else:
            slices.append([start, end])
    print(
        name,
        len(slices),
        round(sum(b - a for a, b in slices) / 1e6, 2),
        "MB",
        flush=True,
    )
    if len(slices) > 12 or sum(b - a for a, b in slices) > 175000000:
        raise ValueError("Unexpected tile layout")
    tmp = folder / (name + ".sparse")
    with open(tmp, "wb") as f:
        f.truncate(item["size"])
        f.write(buf)
        for a, b in slices:
            f.seek(a)
            f.write(fetch(n, a, b))
    try:
        with rasterio.open(tmp) as r:
            assert str(r.crs) == "EPSG:32643"
            z = r.read([2, 3], out_shape=(2, width, width))
            h, p = z
            print("good", name, r.bounds, np.nanmin(h), np.nanmax(h), np.sum(p > 0.3))
            np.savez_compressed(
                dst,
                h=(np.clip(h, 0, 200) * 10).astype("uint16"),
                p=(np.clip(p, 0, 1) * 100).astype("uint8"),
                ox=r.bounds.left,
                oy=r.bounds.top,
            )
    finally:
        tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    P.mkdir(exist_ok=True, parents=True)
    with cf.ThreadPoolExecutor(2) as ex:
        for step in (2, 4):
            list(ex.map(lambda item: get(item, step), sorted(tiles, key=lambda t: -t["size"])))
