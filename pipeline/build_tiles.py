"""Slice amdavad_art.png and amdavad_plan.png into 512x512 WebP DZI pyramids,
generate place thumbnails, and generate the north-up minimap.
"""
from __future__ import annotations

import json
import math
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from amdavad_catalog import PLACES
from proj import DEFAULT_BBOX, UTM, ll_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "out"
OSM_DIR = ROOT / ".cache" / "osm"
TILES_DIR = ROOT / "site-tiles" / "tiles"
PLACES_DIR = ROOT / "site-tiles" / "places"
MINIMAP_OUT = ROOT / "site-tiles" / "minimap.webp"

TILE_SIZE = 512


def save_tile(args):
    img_arr, path = args
    path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(img_arr)
    im.save(path, format="WEBP", quality=74, method=4)


def build_dzi_pyramid(img_path: Path, out_dir: Path, name: str):
    t0 = time.time()
    Image.MAX_IMAGE_PIXELS = None
    print(f"Loading {img_path} for DZI pyramid...")
    im = Image.open(img_path).convert("RGB")
    w, h = im.size
    max_level = math.ceil(math.log2(max(w, h)))
    target_dir = out_dir / f"{name}_files"
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    cur = im
    total_tiles = 0
    for level in range(max_level, -1, -1):
        lw, lh = cur.size
        lvl_dir = target_dir / str(level)
        lvl_dir.mkdir(parents=True, exist_ok=True)
        arr = np.asarray(cur)
        cols = math.ceil(lw / TILE_SIZE)
        rows = math.ceil(lh / TILE_SIZE)
        tasks = []
        for r in range(rows):
            y0 = r * TILE_SIZE
            y1 = min(lh, y0 + TILE_SIZE)
            for c in range(cols):
                x0 = c * TILE_SIZE
                x1 = min(lw, x0 + TILE_SIZE)
                tasks.append((arr[y0:y1, x0:x1], lvl_dir / f"{c}_{r}.webp"))
        with ThreadPoolExecutor(max_workers=8) as ex:
            list(ex.map(save_tile, tasks))
        total_tiles += len(tasks)
        if level > 0:
            nw = max(1, math.ceil(lw / 2))
            nh = max(1, math.ceil(lh / 2))
            cur = cur.resize((nw, nh), Image.Resampling.BILINEAR)

    print(f"  {name}: {total_tiles} tiles built across levels 0..{max_level} in {time.time() - t0:.1f}s")


def build_place_thumbnails(art_path: Path, meta: dict):
    Image.MAX_IMAGE_PIXELS = None
    art = Image.open(art_path).convert("RGB")
    w, h = art.size
    PLACES_DIR.mkdir(parents=True, exist_ok=True)
    for p in PLACES:
        dst = PLACES_DIR / f"{p['slug']}.webp"
        # Use bespoke hero artwork if specified and already generated
        if p.get("hero") and (PLACES_DIR / p["hero"]).exists():
            continue
        px, py = ll_to_px(meta, p["lng"], p["lat"])
        cw, ch = 800, 514
        x0 = max(0, min(w - cw, int(px - cw // 2)))
        y0 = max(0, min(h - ch, int(py - ch // 2)))
        crop = art.crop((x0, y0, x0 + cw, y0 + ch)).resize((320, 206), Image.Resampling.LANCZOS)
        crop.save(dst, format="WEBP", quality=84)
    print(f"  Saved thumbnails for {len(PLACES)} places in {PLACES_DIR}")


def build_minimap(meta: dict):
    """Build a crisp north-up minimap of Ahmedabad matching DEFAULT_BBOX in UTM 43N."""
    w_lon, s_lat, e_lon, n_lat = DEFAULT_BBOX
    e_min, n_min = UTM.transform(w_lon, s_lat)
    e_max, n_max = UTM.transform(e_lon, n_lat)
    mw, mh = 280, 260
    img = np.full((mh, mw, 3), (36, 33, 30), dtype=np.uint8)  # BGR warm dark slate

    def to_mm(lon, lat):
        ee, nn = UTM.transform(lon, lat)
        mx = int(round((ee - e_min) / (e_max - e_min) * (mw - 1)))
        my = int(round((1.0 - (nn - n_min) / (n_max - n_min)) * (mh - 1)))
        return mx, my

    def ring_mm(pts):
        return np.array([to_mm(p[0], p[1]) for p in pts], dtype=np.int32)

    # Parks
    for lu in json.load(open(OSM_DIR / "landuse.json")):
        if lu["kind"] in {"park", "garden", "wood", "forest"} and not lu.get("linear"):
            cv2.fillPoly(img, [ring_mm(lu["pts"])], (54, 78, 52))

    # Water
    for wt in json.load(open(OSM_DIR / "water.json")):
        pts = ring_mm(wt["pts"])
        if wt.get("closed") and len(pts) >= 3:
            cv2.fillPoly(img, [pts], (165, 130, 74))
        else:
            cv2.polylines(img, [pts], False, (150, 118, 66), 2)

    # Major roads
    for rd in json.load(open(OSM_DIR / "roads.json")):
        if rd["hw"] in {"motorway", "trunk", "primary", "secondary"}:
            cv2.polylines(img, [ring_mm(rd["pts"])], False, (105, 98, 88), 1, cv2.LINE_AA)

    # Walled city subtle highlight circle
    bx, by = to_mm(72.586, 23.026)
    cv2.circle(img, (bx, by), 22, (82, 115, 165), 1, cv2.LINE_AA)

    MINIMAP_OUT.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).save(MINIMAP_OUT, format="WEBP", quality=88)
    print(f"  Saved north-up minimap -> {MINIMAP_OUT} (e=[{e_min:.0f},{e_max:.0f}], n=[{n_min:.0f},{n_max:.0f}])")
    return {"img": "/minimap.webp", "w": mw, "h": mh, "e": [e_min, e_max], "n": [n_min, n_max]}


def main():
    meta = load_meta(OUT_DIR / "meta.json")
    build_dzi_pyramid(OUT_DIR / "amdavad_art.png", TILES_DIR, "amdavad_art")
    build_dzi_pyramid(OUT_DIR / "amdavad_plan.png", TILES_DIR, "amdavad_plan")
    build_place_thumbnails(OUT_DIR / "amdavad_art.png", meta)
    mm = build_minimap(meta)
    with open(OUT_DIR / "minimap_meta.json", "w") as f:
        json.dump(mm, f, indent=2)


if __name__ == "__main__":
    main()
