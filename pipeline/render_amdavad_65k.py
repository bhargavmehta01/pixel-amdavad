"""Render Pixel Amdavad 65536x32768 (2.0 px/m) Ultra-Detailed Isometric Map
and stream directly to DZI level 0..16 WebP tiles + 65K QA crops + place thumbnails.

Combines Pixel Chennai's architectural & street-life detail engine (directional cast
shadows, roof parapets, mumty rooms, Sintex water tanks, solar panels, AC units,
pitches roofs, framed chhajja windows, glass curtain walls, shopfront awnings,
vehicles, lamps, market umbrellas, shaded multi-lobed trees) with upgraded hand-crafted
3D Ahmedabad landmarks.

Outputs:
  - ../out/meta_65k.json
  - ../site-tiles/tiles/amdavad_art_files/{0..16}/*.webp  (512x512 WebP DZI pyramid)
  - ../site-tiles/places/*.webp                           (77 crisp place thumbnails)
  - ../.cache/qa/*_65k.png                                (4 full-res inspection crops)
"""
from __future__ import annotations

import gc
import hashlib
import json
import math
import random
import shutil
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import cv2
import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image
from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree

from amdavad_catalog import PLACES
from proj import UTM, compute_meta, en_to_px, ll_to_px, save_meta
from render_amdavad import (
    ASPHALT_MAJOR,
    ASPHALT_MINOR,
    BRICK_IIMA,
    BRIDGE_PARAPET,
    GROUND_BASE,
    HERITAGE_SANDSTONE,
    IIMA_BBOX,
    LAND_ART,
    LAND_ORDER,
    MARK_COL,
    OLD_CITY_ROOFS,
    OLD_CITY_WALLS,
    PATH_COL,
    PATH_W,
    RIVERFRONT_STONE,
    RIVERFRONT_WALK,
    ROAD_W,
    SIDEWALK_COL,
    TOWER_ROOFS,
    TOWER_WALLS,
    WALLED_CITY_LONLAT,
    WALLED_GROUND,
    WATER_EDGE,
    WATER_MID,
    WATER_SHALLOW,
    WEST_ROOFS,
    WEST_WALLS,
    estimate_height,
    hex_bgr,
    in_poly,
    project_ring_en,
    rng_for,
    shade_bgr,
    signed_area_2d,
    wpick,
)

ROOT = Path(__file__).resolve().parent.parent
OSM_DIR = ROOT / ".cache" / "osm"
OV_PATH = ROOT / ".cache" / "greater.parquet"
if not OV_PATH.exists():
    OV_PATH = ROOT / ".cache" / "overture_buildings.parquet"
OUT_DIR = ROOT / "out"
QA_DIR = ROOT / ".cache" / "qa"
TILES_DIR = ROOT / "site-tiles" / "tiles"
PLACES_DIR = ROOT / "site-tiles" / "places"

W_65K = 65536
H_65K = 32768
SCALE_65K = 2.0
HS_65K = 2.70
CH = 4096
BLEED = 320
NCOLS = W_65K // CH   # 16
NROWS = H_65K // CH   # 8
TILE_SIZE = 512

SHADOW_MUL = np.array([0.70, 0.72, 0.80], dtype=np.float32)  # BGR cool shadow tint

AWNING_COLS = [
    hex_bgr("#d95b38"),
    hex_bgr("#2c8c7c"),
    hex_bgr("#df9a34"),
    hex_bgr("#47699c"),
    hex_bgr("#c4453d"),
    hex_bgr("#e4d8c0"),
]
SHIRT_COLS = [
    hex_bgr("#e85d4a"),
    hex_bgr("#f2c14e"),
    hex_bgr("#3e89c9"),
    hex_bgr("#f6f2e8"),
    hex_bgr("#57a773"),
    hex_bgr("#d96b98"),
]
CAR_COLS = [
    ("#f2f1ec", 32),
    ("#b8bcc2", 24),
    ("#585d64", 12),
    ("#be3b2e", 10),
    ("#2d5a94", 9),
    ("#282a2e", 7),
    ("#ba7a3e", 6),
]

# Precompute a seamless 512x512 RGB architectural grain tile (BGR int16 in [-3, +3])
_grain_rng = np.random.default_rng(1411)
GRAIN_512 = _grain_rng.integers(-3, 4, size=(512, 512, 1), dtype=np.int16)

# Globals populated once before forking workers (read-only via copy-on-write)
G_META = None
G_WC_PX = None
G_LANDUSE = []
G_WATER = []
G_ROADS = []
G_RAILS = []
G_BUILDINGS = []
G_TREES = []
G_VEHICLES = []
G_LAMPS = []
G_UMBRELLAS = []
G_BINS = {}  # (cx, cy) -> dict of index lists


def save_tile_rgb(args):
    arr_rgb, path = args
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr_rgb).save(path, format="WEBP", quality=72, method=4)


def build_buildings_65k(meta: dict):
    """Load OSM + Overture deduplicated buildings and precompute compact attributes."""
    osm_raw = json.load(open(OSM_DIR / "buildings.json"))
    print(f"Loading {len(osm_raw)} OSM buildings for 65K merge...")

    osm_polys = []
    raw_list = []

    def push(depth, bid, e, n, h, area_m2, tags, in_w, lon, lat):
        x0, y0 = en_to_px(meta,e[0],n[0])
        if not (-33050 < x0 < 98600 and -16660 < y0 < 49450):
            return
        btype = tags.get("building", "")
        is_heritage = bool(
            tags.get("historic")
            or tags.get("amenity") == "place_of_worship"
            or btype in {"mosque", "temple", "church"}
        )
        in_iima = IIMA_BBOX[0] <= lon <= IIMA_BBOX[2] and IIMA_BBOX[1] <= lat <= IIMA_BBOX[3]
        is_comm = bool(
            btype in {"commercial", "retail", "shop", "market"}
            or tags.get("shop")
            or tags.get("amenity") in {"restaurant", "cafe", "bank", "pharmacy"}
        )
        is_tower = h >= 18.0 and not in_w and not is_heritage and not in_iima
        rng = rng_for(bid)
        if is_heritage:
            wall_c, roof_c = HERITAGE_SANDSTONE
        elif in_iima:
            wall_c, roof_c = BRICK_IIMA
        elif is_tower:
            wall_c = wpick(rng, TOWER_WALLS)
            roof_c = wpick(rng, TOWER_ROOFS)
        elif in_w:
            wall_c = wpick(rng, OLD_CITY_WALLS)
            roof_c = wpick(rng, OLD_CITY_ROOFS)
        else:
            wall_c = wpick(rng, WEST_WALLS)
            roof_c = wpick(rng, WEST_ROOFS)

        bx, by = en_to_px(meta, e, n, 0.0)
        base_px = np.column_stack([bx, by])
        rx, ry = en_to_px(meta, e, n, h)
        roof_px = np.column_stack([rx, ry])
        if signed_area_2d(base_px) < 0:
            e = e[::-1]
            n = n[::-1]
            base_px = base_px[::-1]
            roof_px = roof_px[::-1]

        sh_e = e + 0.55 * h
        sh_n = n - 0.30 * h
        sx, sy = en_to_px(meta, sh_e, sh_n, 0.0)
        sh_px = np.column_stack([sx, sy])

        minx = float(min(base_px[:, 0].min(), roof_px[:, 0].min(), sh_px[:, 0].min())) - 6.0
        miny = float(min(base_px[:, 1].min(), roof_px[:, 1].min(), sh_px[:, 1].min())) - 12.0
        maxx = float(max(base_px[:, 0].max(), roof_px[:, 0].max(), sh_px[:, 0].max())) + 6.0
        maxy = float(max(base_px[:, 1].max(), roof_px[:, 1].max(), sh_px[:, 1].max())) + 6.0

        flags = (
            (1 if is_heritage else 0)
            | (2 if in_iima else 0)
            | (4 if is_tower else 0)
            | (8 if in_w else 0)
            | (16 if is_comm else 0)
        )
        seed = int(hashlib.md5(str(bid).encode()).hexdigest()[:8], 16)
        raw_list.append((
            depth,
            e.astype(np.float64),
            n.astype(np.float64),
            base_px.astype(np.float32),
            roof_px.astype(np.float32),
            sh_px.astype(np.float32),
            float(h),
            float(area_m2),
            wall_c,
            roof_c,
            flags,
            seed,
            (minx, miny, maxx, maxy),
        ))

    for b in osm_raw:
        pts = b["pts"]
        if len(pts) < 4:
            continue
        e, n = project_ring_en(pts)
        area_m2 = 0.5 * abs(float(np.sum(e * np.roll(n, -1) - np.roll(e, -1) * n)))
        if area_m2 < 10:
            continue
        cx_lon = sum(p[0] for p in pts[:-1]) / (len(pts) - 1)
        cy_lat = sum(p[1] for p in pts[:-1]) / (len(pts) - 1)
        in_w = in_poly(cx_lon, cy_lat, WALLED_CITY_LONLAT)
        tags = b.get("tags", {})
        h = estimate_height(tags, area_m2, in_w)
        push(float(np.mean(e) + np.mean(n)), b["id"], e, n, h, area_m2, tags, in_w, cx_lon, cy_lat)
        try:
            p_en = Polygon(np.column_stack([e, n]))
            if not p_en.is_valid:
                p_en = p_en.buffer(0)
            if not p_en.is_empty:
                osm_polys.append(p_en)
        except Exception:
            pass

    if OV_PATH.exists():
        print(f"Merging Overture Maps buildings from {OV_PATH}...")
        tree = STRtree(osm_polys)
        tbl = pq.read_table(OV_PATH, columns=["id", "height", "num_floors", "subtype", "class", "geometry"])
        geoms = shapely.from_wkb(tbl["geometry"].to_pylist())
        ov_ids = tbl["id"].to_pylist()
        ov_h = tbl["height"].to_pylist()
        ov_fl = tbl["num_floors"].to_pylist()
        ov_sub = tbl["subtype"].to_pylist()
        ov_cls = tbl["class"].to_pylist()

        added = 0
        skipped = 0
        for i, geom in enumerate(geoms):
            if geom is None or geom.is_empty:
                continue
            polys = list(geom.geoms) if geom.geom_type == "MultiPolygon" else ([geom] if geom.geom_type == "Polygon" else [])
            for sub_idx, g in enumerate(polys):
                coords = np.asarray(g.exterior.coords, dtype=np.float64)
                x0, y0 = en_to_px(meta,*UTM.transform(*coords[0,:2]))
                if not (-33050 < x0 < 98600 and -16660 < y0 < 49450):
                    continue
                if len(coords) < 4:
                    continue
                e, n = UTM.transform(coords[:, 0], coords[:, 1])
                area_m2 = 0.5 * abs(float(np.sum(e * np.roll(n, -1) - np.roll(e, -1) * n)))
                if area_m2 < 10:
                    continue
                p_en = Polygon(np.column_stack([e, n]))
                if not p_en.is_valid:
                    p_en = p_en.buffer(0)
                if p_en.is_empty:
                    continue
                hits = tree.query(p_en, predicate="intersects")
                is_dup = False
                for idx_h in hits:
                    if p_en.intersection(osm_polys[idx_h]).area > 0.25 * min(p_en.area, osm_polys[idx_h].area):
                        is_dup = True
                        break
                if is_dup:
                    skipped += 1
                    continue
                cx_lon = float(np.mean(coords[:-1, 0]))
                cy_lat = float(np.mean(coords[:-1, 1]))
                in_w = in_poly(cx_lon, cy_lat, WALLED_CITY_LONLAT)
                tags = {"building": ov_cls[i] or ov_sub[i] or "yes"}
                if ov_h[i] is not None:
                    tags["height"] = ov_h[i]
                if ov_fl[i] is not None:
                    tags["num_floors"] = ov_fl[i]
                h = estimate_height(tags, area_m2, in_w)
                push(float(np.mean(e) + np.mean(n)), f"ov_{ov_ids[i]}_{sub_idx}", e, n, h, area_m2, tags, in_w, cx_lon, cy_lat)
                added += 1
        print(f"Overture merge: +{added} added, {skipped} duplicates skipped -> {len(raw_list)} total buildings")

    # Back-to-front isometric painter's order (descending e + n)
    raw_list.sort(key=lambda x: x[0], reverse=True)
    return raw_list


def orect_en(c: tuple[float, float], u: tuple[float, float], hl: float, hs: float):
    """Oriented rectangle in (e, n) centered at c with unit axis u=(ue, un)."""
    ue, un = u
    ve, vn = -un, ue
    return np.array([
        [c[0] - ue * hl - ve * hs, c[1] - un * hl - vn * hs],
        [c[0] + ue * hl - ve * hs, c[1] + un * hl - vn * hs],
        [c[0] + ue * hl + ve * hs, c[1] + un * hl + vn * hs],
        [c[0] - ue * hl + ve * hs, c[1] - un * hl + vn * hs],
        [c[0] - ue * hl - ve * hs, c[1] - un * hl - vn * hs],
    ], dtype=np.float64)


def draw_prism_local(img: np.ndarray, meta: dict, ox: float, oy: float, ring_en: np.ndarray, h0: float, h1: float, wall_col, roof_col, line_col=None):
    bx, by = en_to_px(meta, ring_en[:, 0], ring_en[:, 1], h0)
    rx, ry = en_to_px(meta, ring_en[:, 0], ring_en[:, 1], h1)
    bx -= ox
    by -= oy
    rx -= ox
    ry -= oy
    base_px = np.column_stack([bx, by])
    roof_px = np.column_stack([rx, ry])
    if signed_area_2d(base_px) < 0:
        base_px = base_px[::-1]
        roof_px = roof_px[::-1]
    b_i = np.round(base_px).astype(np.int32)
    r_i = np.round(roof_px).astype(np.int32)
    outline = line_col or shade_bgr(wall_col, 0.45)
    for i in range(len(base_px) - 1):
        dx = base_px[i + 1, 0] - base_px[i, 0]
        dy = base_px[i + 1, 1] - base_px[i, 1]
        if -dx <= 0.15:
            continue
        wcol = shade_bgr(wall_col, 0.94 if dy < 0 else 0.72)
        quad = np.array([b_i[i], b_i[i + 1], r_i[i + 1], r_i[i]], dtype=np.int32)
        cv2.fillPoly(img, [quad], wcol)
        cv2.polylines(img, [quad], True, outline, 1, cv2.LINE_AA)
    cv2.fillPoly(img, [r_i], roof_col)
    cv2.polylines(img, [r_i], True, shade_bgr(roof_col, 0.62), 1, cv2.LINE_AA)


def draw_building_65k(img: np.ndarray, meta: dict, ox: float, oy: float, bld_tuple):
    (_, e, n, base_px_g, roof_px_g, _, h, area_m2, wall_c, roof_c, flags, seed, _) = bld_tuple
    is_heritage = bool(flags & 1)
    in_iima = bool(flags & 2)
    is_tower = bool(flags & 4)
    in_w = bool(flags & 8)
    is_comm = bool(flags & 16)

    rng = random.Random(seed)
    base_px = base_px_g - np.array([ox, oy], dtype=np.float32)
    roof_px = roof_px_g - np.array([ox, oy], dtype=np.float32)
    b_int = np.round(base_px).astype(np.int32)
    r_int = np.round(roof_px).astype(np.int32)

    bw_img, bh_img = img.shape[1], img.shape[0]
    wall_lit = shade_bgr(wall_c, 0.96)
    wall_sh = shade_bgr(wall_c, 0.72)
    outline = shade_bgr(wall_c, 0.42)
    rf_line = shade_bgr(roof_c, 0.60)
    wall_h = h * meta["height_scale"]
    px_per_floor = 3.2 * meta["height_scale"]  # ~8.6 px per floor at 65K

    # Facades
    for i in range(len(base_px) - 1):
        x1, y1 = float(base_px[i, 0]), float(base_px[i, 1])
        x2, y2 = float(base_px[i + 1, 0]), float(base_px[i + 1, 1])
        dx, dy = x2 - x1, y2 - y1
        if -dx <= 0.15:
            continue
        quad = np.array([b_int[i], b_int[i + 1], r_int[i + 1], r_int[i]], dtype=np.int32)
        is_left = dy < 0
        wcol = wall_lit if is_left else wall_sh
        cv2.fillPoly(img, [quad], wcol)

        edge_len = math.hypot(dx, dy)
        if wall_h >= 7.0 and edge_len >= 6.0:
            if is_tower:
                # Curtain glass bands with horizontal spandrels & vertical mullions
                floors = max(2, min(28, int(wall_h / px_per_floor)))
                glass_c = shade_bgr(hex_bgr("#47627d"), 1.08 if is_left else 0.78)
                spandrel_c = shade_bgr(wcol, 0.85)
                for fl in range(floors):
                    f0 = (fl + 0.18) / floors
                    f1 = (fl + 0.82) / floors
                    pad = 0.08 if edge_len >= 18 else 0.14
                    p_bl = [int(round(x1 + dx * pad)), int(round(y1 + dy * pad - f0 * wall_h))]
                    p_br = [int(round(x2 - dx * pad)), int(round(y2 - dy * pad - f0 * wall_h))]
                    p_tr = [int(round(x2 - dx * pad)), int(round(y2 - dy * pad - f1 * wall_h))]
                    p_tl = [int(round(x1 + dx * pad)), int(round(y1 + dy * pad - f1 * wall_h))]
                    cv2.fillPoly(img, [np.array([p_bl, p_br, p_tr, p_tl], dtype=np.int32)], glass_c)
                    if fl > 0:
                        s_y1 = int(round(y1 - (fl / floors) * wall_h))
                        s_y2 = int(round(y2 - (fl / floors) * wall_h))
                        cv2.line(img, (int(x1), s_y1), (int(x2), s_y2), spandrel_c, 1)
                # Vertical mullions
                if edge_len >= 16:
                    m_cnt = min(14, int(edge_len // 5))
                    mul_c = shade_bgr(wcol, 0.90)
                    for mc in range(1, m_cnt):
                        u = mc / m_cnt
                        mx = int(round(x1 + dx * u))
                        my0 = int(round(y1 + dy * u))
                        cv2.line(img, (mx, my0), (mx, int(round(my0 - wall_h))), mul_c, 1)
            else:
                # Residential / Pol / Commercial / IIMA framed windows & floor trim
                floors = max(1, min(18, int(wall_h / px_per_floor)))
                cols = max(1, min(14, int(edge_len // 7.0)))
                win_c = hex_bgr("#2c3846") if not in_iima else hex_bgr("#292422")
                chhajja_c = shade_bgr(wcol, 1.08)
                slab_c = shade_bgr(wcol, 0.86)
                for fl in range(floors):
                    vf = (fl + 0.50) / floors
                    if fl > 0:
                        sy1 = int(round(y1 - (fl / floors) * wall_h))
                        sy2 = int(round(y2 - (fl / floors) * wall_h))
                        cv2.line(img, (int(x1), sy1), (int(x2), sy2), slab_c, 1)
                    if fl == 0 and (is_comm or (in_w and edge_len >= 16)) and rng.random() < 0.65:
                        # Colorful ground-floor shopfront awning
                        aw_c = rng.choice(AWNING_COLS)
                        a_h0, a_h1 = 2.0, 4.5
                        pa = np.array([
                            [int(round(x1 + dx * 0.08)), int(round(y1 + dy * 0.08 - a_h0))],
                            [int(round(x2 - dx * 0.08)), int(round(y2 - dy * 0.08 - a_h0))],
                            [int(round(x2 - dx * 0.08)), int(round(y2 - dy * 0.08 - a_h1))],
                            [int(round(x1 + dx * 0.08)), int(round(y1 + dy * 0.08 - a_h1))],
                        ], dtype=np.int32)
                        cv2.fillPoly(img, [pa], shade_bgr(aw_c, 1.0 if is_left else 0.80))
                        continue
                    for cl in range(1, cols + 1):
                        uf = (cl - 0.5) / cols
                        wx = int(round(x1 + dx * uf))
                        wy = int(round(y1 + dy * uf - vf * wall_h))
                        if 2 <= wx < bw_img - 3 and 2 <= wy < bh_img - 3:
                            if in_iima and rng.random() < 0.45:
                                cv2.circle(img, (wx, wy), 2, win_c, -1)
                            else:
                                cv2.rectangle(img, (wx - 1, wy - 1), (wx + 1, wy + 1), win_c, -1)
                                img[max(0, wy - 2), max(0, wx - 1):min(bw_img, wx + 2)] = chhajja_c

        cv2.polylines(img, [quad], True, outline, 1, cv2.LINE_AA)

    # Pitched terracotta roof for smaller Walled City Pol houses
    is_pitched = in_w and not is_heritage and h <= 8.8 and 4 <= len(e) - 1 <= 6 and area_m2 <= 180 and (seed % 3 != 0)
    if is_pitched:
        apex_px = np.mean(roof_px[:-1], axis=0)
        apex_px[1] -= max(4.0, min(9.0, math.sqrt(area_m2) * 0.7))
        ap_i = np.round(apex_px).astype(np.int32)
        pitch_roof_col = rng.choice([hex_bgr("#bd6243"), hex_bgr("#c8724c"), hex_bgr("#b0563c")])
        for i in range(len(roof_px) - 1):
            p1 = roof_px[i]
            p2 = roof_px[i + 1]
            # Shade triangle slope by normal towards viewer/sun
            slope_light = 1.04 if (p2[0] - p1[0]) < 0 else 0.78
            tri = np.array([r_int[i], r_int[i + 1], ap_i], dtype=np.int32)
            cv2.fillPoly(img, [tri], shade_bgr(pitch_roof_col, slope_light))
            cv2.polylines(img, [tri], True, rf_line, 1, cv2.LINE_AA)
        return

    # Flat terrace roof
    cv2.fillPoly(img, [r_int], roof_c)

    # Parapet inner recessed terrace
    cx, cy = float(roof_px[:-1, 0].mean()), float(roof_px[:-1, 1].mean())
    rw = float(roof_px[:, 0].max() - roof_px[:, 0].min())
    rh = float(roof_px[:, 1].max() - roof_px[:, 1].min())
    if area_m2 >= 24.0 and rw >= 11.0 and rh >= 7.0:
        scale_in = max(0.55, 1.0 - 2.6 / max(rw, 1.0))
        inner = np.column_stack([
            np.round(cx + (roof_px[:, 0] - cx) * scale_in),
            np.round(cy + (roof_px[:, 1] - cy) * scale_in),
        ]).astype(np.int32)
        inner_col = shade_bgr(roof_c, 0.90)
        cv2.fillPoly(img, [inner], inner_col)
        cv2.polylines(img, [inner], True, shade_bgr(roof_c, 0.72), 1, cv2.LINE_AA)

    cv2.polylines(img, [r_int], True, rf_line, 1, cv2.LINE_AA)

    # Rooftop items: Mumty staircase room, black cylindrical Sintex tanks, solar panels, AC units
    if not is_heritage and area_m2 >= 35.0 and rw >= 14.0 and rh >= 9.0:
        c_e = float(np.mean(e[:-1]))
        c_n = float(np.mean(n[:-1]))
        u_dir = (float(e[1] - e[0]), float(n[1] - n[0]))
        ul = math.hypot(u_dir[0], u_dir[1]) or 1.0
        u_unit = (u_dir[0] / ul, u_dir[1] / ul)

        # Mumty (staircase headhouse) on larger/taller buildings
        if h >= 6.8 and area_m2 >= 55.0 and rng.random() < 0.72:
            m_off = (rng.uniform(-1.5, 1.5), rng.uniform(-1.5, 1.5))
            m_ring = orect_en((c_e + m_off[0], c_n + m_off[1]), u_unit, 1.4, 1.1)
            draw_prism_local(img, meta, ox, oy, m_ring, h, h + 2.3, wall_c, shade_bgr(roof_c, 1.04))

        # Black Sintex water tank(s)
        if area_m2 >= 45.0 and rng.random() < 0.78:
            n_tanks = 2 if (area_m2 > 320 and rng.random() < 0.6) else 1
            for tk in range(n_tanks):
                tx_p = int(round(cx + rng.uniform(-rw * 0.18, rw * 0.18)))
                ty_p = int(round(cy + rng.uniform(-rh * 0.16, rh * 0.16)))
                if 4 <= tx_p < bw_img - 4 and 6 <= ty_p < bh_img - 4:
                    cv2.rectangle(img, (tx_p - 2, ty_p - 4), (tx_p + 2, ty_p + 1), hex_bgr("#272b30"), -1)
                    cv2.ellipse(img, (tx_p, ty_p - 4), (2, 1), 0, 0, 360, hex_bgr("#474d56"), -1)

        # Solar panels or AC condensers on big roofs
        if area_m2 >= 260.0 and rng.random() < 0.55:
            is_solar = rng.random() < 0.45
            n_items = min(5, int(area_m2 // 180))
            for _ in range(n_items):
                se = c_e + rng.uniform(-5.5, 5.5)
                sn = c_n + rng.uniform(-5.5, 5.5)
                if is_solar:
                    s_ring = orect_en((se, sn), u_unit, 1.0, 0.75)
                    draw_prism_local(img, meta, ox, oy, s_ring, h, h + 0.35, hex_bgr("#2c3f68"), hex_bgr("#3c5d99"))
                else:
                    s_ring = orect_en((se, sn), u_unit, 0.55, 0.42)
                    draw_prism_local(img, meta, ox, oy, s_ring, h, h + 0.75, hex_bgr("#d8dcdf"), hex_bgr("#edf0f2"))


def draw_tree_65k(img: np.ndarray, px: int, py: int, rad: int, species: int, seed: int):
    h_img, w_img = img.shape[:2]
    if px < rad + 4 or px >= w_img - rad - 4 or py < rad + 12 or py >= h_img - rad - 4:
        return
    rng = random.Random(seed)
    if species == 2:
        # Palm tree
        top_y = py - int(rad * 1.9)
        top_x = px + rng.randint(-2, 2)
        cv2.line(img, (px, py), (top_x, top_y), hex_bgr("#6c5947"), 2, cv2.LINE_AA)
        frond_c = hex_bgr("#5f9a44")
        lit_c = hex_bgr("#7ec15c")
        for ang in (-145, -100, -45, 10, 45, 130):
            r_a = math.radians(ang)
            fx = int(top_x + math.cos(r_a) * (rad * 1.15))
            fy = int(top_y + math.sin(r_a) * (rad * 0.65) + 2)
            cv2.line(img, (top_x, top_y), (fx, fy), frond_c, 2, cv2.LINE_AA)
            cv2.line(img, (top_x, top_y - 1), (fx, fy - 1), lit_c, 1, cv2.LINE_AA)
        return

    # Trunk
    cv2.line(img, (px, py + 1), (px, py - max(3, rad // 2)), hex_bgr("#5c4838"), max(1, rad // 4))
    cy = py - max(4, int(rad * 0.72))
    if species == 1:
        # Gulmohar flame tree
        c_dark = hex_bgr("#b03224")
        c_mid = hex_bgr("#dc4b2a")
        c_lit = hex_bgr("#f27935")
    else:
        c_dark = rng.choice([hex_bgr("#3e6a30"), hex_bgr("#477537")])
        c_mid = rng.choice([hex_bgr("#5b9445"), hex_bgr("#669f4d")])
        c_lit = rng.choice([hex_bgr("#7ebe5c"), hex_bgr("#89c964")])

    cv2.circle(img, (px, cy), rad, c_dark, -1)
    cv2.circle(img, (px - max(1, rad // 4), cy - max(1, rad // 4)), max(2, int(rad * 0.85)), c_mid, -1)
    cv2.circle(img, (px - max(2, rad // 3), cy - max(2, rad // 2)), max(1, int(rad * 0.55)), c_lit, -1)


def draw_vehicle_65k(img: np.ndarray, meta: dict, ox: float, oy: float, vtuple):
    (_, ce, cn, h0, ue, un, kind, seed) = vtuple
    rng = random.Random(seed)
    u = (ue, un)
    if kind == "bike":
        shirt = SHIRT_COLS[seed % len(SHIRT_COLS)]
        draw_prism_local(img, meta, ox, oy, orect_en((ce, cn), u, 0.9, 0.30), h0 + 0.25, h0 + 0.9, hex_bgr("#2c2d32"), hex_bgr("#3d3e44"))
        draw_prism_local(img, meta, ox, oy, orect_en((ce - ue * 0.15, cn - un * 0.15), u, 0.28, 0.25), h0 + 0.9, h0 + 1.65, shirt, shirt)
    elif kind == "auto":
        # Ahmedabad green-and-yellow auto-rickshaw
        draw_prism_local(img, meta, ox, oy, orect_en((ce, cn), u, 1.35, 0.68), h0 + 0.25, h0 + 1.0, hex_bgr("#1b7a43"), hex_bgr("#f2c22b"))
        draw_prism_local(img, meta, ox, oy, orect_en((ce - ue * 0.22, cn - un * 0.22), u, 0.90, 0.66), h0 + 1.0, h0 + 1.78, hex_bgr("#27292e"), hex_bgr("#1b1c20"))
    elif kind == "car":
        col = wpick(rng, CAR_COLS)
        draw_prism_local(img, meta, ox, oy, orect_en((ce, cn), u, 2.1, 0.90), h0 + 0.28, h0 + 0.98, col, shade_bgr(col, 1.03))
        draw_prism_local(img, meta, ox, oy, orect_en((ce - ue * 0.18, cn - un * 0.18), u, 1.08, 0.78), h0 + 0.98, h0 + 1.52, hex_bgr("#384452"), shade_bgr(col, 0.95))
    elif kind == "bus":
        col = rng.choice([hex_bgr("#c2382c"), hex_bgr("#1f6ea8"), hex_bgr("#d05424")])
        draw_prism_local(img, meta, ox, oy, orect_en((ce, cn), u, 5.4, 1.25), h0 + 0.35, h0 + 3.1, col, hex_bgr("#e4e2dc"))
    else:
        draw_prism_local(img, meta, ox, oy, orect_en((ce - ue * 1.1, cn - un * 1.1), u, 2.8, 1.2), h0 + 0.7, h0 + 3.1, hex_bgr("#b86428"), rng.choice([hex_bgr("#2d68a6"), hex_bgr("#3c8046")]))
        draw_prism_local(img, meta, ox, oy, orect_en((ce + ue * 2.6, cn + un * 2.6), u, 1.0, 1.15), h0 + 0.4, h0 + 2.7, hex_bgr("#e48426"), hex_bgr("#e8e2d4"))


def draw_lamp_65k(img: np.ndarray, meta: dict, ox: float, oy: float, ltuple):
    (_, le, ln, ae, an) = ltuple
    x0, y0 = en_to_px(meta, le, ln, 0.0)
    x1, y1 = en_to_px(meta, le, ln, 8.0)
    ax, ay = en_to_px(meta, le + ae * 1.5, ln + an * 1.5, 8.0)
    ix0, iy0 = int(round(x0 - ox)), int(round(y0 - oy))
    ix1, iy1 = int(round(x1 - ox)), int(round(y1 - oy))
    iax, iay = int(round(ax - ox)), int(round(ay - oy))
    h_img, w_img = img.shape[:2]
    if 0 <= ix0 < w_img and 0 <= iy1 < h_img and 0 <= iy0 < h_img:
        cv2.line(img, (ix0, iy0), (ix1, iy1), hex_bgr("#575c62"), 1, cv2.LINE_AA)
        cv2.line(img, (ix1, iy1), (iax, iay), hex_bgr("#575c62"), 1, cv2.LINE_AA)
        if 1 <= iax < w_img - 1 and 1 <= iay < h_img - 1:
            img[iay - 1:iay + 1, iax - 1:iax + 2] = hex_bgr("#fff3be")


def draw_umbrella_65k(img: np.ndarray, ox: float, oy: float, utuple):
    (_, px_g, py_g, col, seed) = utuple
    px, py = int(round(px_g - ox)), int(round(py_g - oy))
    h_img, w_img = img.shape[:2]
    if not (6 <= px < w_img - 6 and 10 <= py < h_img - 6):
        return
    cv2.line(img, (px, py), (px, py - 6), hex_bgr("#6a645d"), 1)
    cv2.ellipse(img, (px, py - 6), (5, 3), 0, 0, 360, col, -1)
    cv2.ellipse(img, (px, py - 6), (5, 3), 0, 0, 360, shade_bgr(col, 0.6), 1, cv2.LINE_AA)
    # Tiny pedestrian nearby
    rng = random.Random(seed)
    for _ in range(rng.randint(1, 3)):
        vx = px + rng.randint(-6, 6)
        vy = py + rng.randint(1, 5)
        if 1 <= vx < w_img - 1 and 2 <= vy < h_img - 1:
            cv2.rectangle(img, (vx, vy - 3), (vx + 1, vy), SHIRT_COLS[rng.randrange(len(SHIRT_COLS))], -1)


def draw_landmarks_65k(img: np.ndarray, meta: dict, ox: float, oy: float):
    """Hand-crafted 2.0 px/m isometric Ahmedabad landmarks (clipped naturally by chunk buffer)."""
    # 1. Atal Foot Overbridge — swooping white tubular truss arches & refined kite-inspired panels
    p1b = np.array(ll_to_px(meta, 72.5734, 23.0158, 0.0)) - np.array([ox, oy])
    p2b = np.array(ll_to_px(meta, 72.5770, 23.0152, 0.0)) - np.array([ox, oy])
    w_img, h_img = img.shape[1], img.shape[0]
    min_bx, max_bx = min(p1b[0], p2b[0]), max(p1b[0], p2b[0])
    min_by, max_by = min(p1b[1], p2b[1]), max(p1b[1], p2b[1])
    if not (max_bx < -120 or min_bx > w_img + 120 or max_by < -120 or min_by > h_img + 120):
        # River shadow under deck
        cv2.line(img, (int(p1b[0]) + 8, int(p1b[1]) + 10), (int(p2b[0]) + 8, int(p2b[1]) + 10), hex_bgr("#356d88"), 20, cv2.LINE_AA)
        # Piers
        for frac in (0.18, 0.50, 0.82):
            px_p = int(p1b[0] * (1 - frac) + p2b[0] * frac)
            py_p = int(p1b[1] * (1 - frac) + p2b[1] * frac)
            cv2.rectangle(img, (px_p - 4, py_p - 2), (px_p + 4, py_p + 10), hex_bgr("#b8ae9e"), -1)
        # Main deck + stone promenade approach
        cv2.line(img, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#e6dfd2"), 20, cv2.LINE_AA)
        cv2.line(img, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#c7bcaa"), 12, cv2.LINE_AA)
        # Swooping tubular white truss rings + tasteful kite-accent panels
        truss_pts_top = []
        truss_pts_front = []
        kite_accents = [hex_bgr("#d84c3e"), hex_bgr("#e88f38"), hex_bgr("#e4bf58"), hex_bgr("#2c8e82"), hex_bgr("#3672b8")]
        steps = 26
        for i in range(steps + 1):
            t = i / steps
            bx_i = p1b[0] * (1 - t) + p2b[0] * t
            by_i = p1b[1] * (1 - t) + p2b[1] * t
            arch_h = 34.0 * math.sin(math.pi * t) + 12.0 * math.sin(2 * math.pi * t) ** 2 + 8.0
            truss_pts_top.append((int(bx_i), int(by_i - arch_h)))
            truss_pts_front.append((int(bx_i - 3), int(by_i - arch_h * 0.55)))
        for i in range(steps):
            col = kite_accents[(i // 2) % len(kite_accents)]
            # Delicate structural ribs
            cv2.line(img, truss_pts_top[i], truss_pts_front[i], hex_bgr("#f4f1ea"), 2, cv2.LINE_AA)
            if i % 2 == 0 and i + 1 < len(truss_pts_top):
                poly_panel = np.array([
                    truss_pts_front[i],
                    truss_pts_top[i + 1],
                    truss_pts_front[i + 1],
                ], dtype=np.int32)
                cv2.polylines(img, [poly_panel], True, col, 1, cv2.LINE_AA)
                cv2.line(img, truss_pts_front[i], truss_pts_top[i + 1], col, 2, cv2.LINE_AA)
        cv2.polylines(img, [np.array(truss_pts_top, dtype=np.int32)], False, hex_bgr("#faf8f2"), 3, cv2.LINE_AA)
        cv2.polylines(img, [np.array(truss_pts_front, dtype=np.int32)], False, hex_bgr("#dfd9cc"), 2, cv2.LINE_AA)

    # 2. Narendra Modi Stadium (Motera) — multi-tier bowl, PTFE tensile roof ribs, floodlights, lush pitch
    sx, sy = [int(v) - o for v, o in zip(ll_to_px(meta, 72.5975, 23.0919), (ox, oy))]
    if -420 <= sx <= w_img + 420 and -260 <= sy <= h_img + 260:
        # Outer podium shadow & base
        cv2.ellipse(img, (sx + 26, sy + 16), (355, 182), 0, 0, 360, hex_bgr("#8c867a"), -1)
        cv2.ellipse(img, (sx, sy - 16), (350, 180), 0, 0, 360, hex_bgr("#dcd7cc"), -1)
        cv2.ellipse(img, (sx, sy - 16), (350, 180), 0, 0, 360, hex_bgr("#9b9589"), 2, cv2.LINE_AA)
        # Saffron & royal blue spectator bowls
        cv2.ellipse(img, (sx, sy - 10), (294, 148), 0, 0, 360, hex_bgr("#d96f32"), -1)
        cv2.ellipse(img, (sx, sy - 8), (248, 124), 0, 0, 360, hex_bgr("#2c6cb0"), -1)
        # Mowed cricket ground & inner 30-yard oval
        cv2.ellipse(img, (sx, sy - 4), (196, 98), 0, 0, 360, hex_bgr("#5aa445"), -1)
        cv2.ellipse(img, (sx, sy - 4), (168, 84), 0, 0, 360, hex_bgr("#68b451"), -1)
        cv2.ellipse(img, (sx, sy - 4), (104, 52), 0, 0, 360, hex_bgr("#ebe7d8"), 2, cv2.LINE_AA)
        cv2.line(img, (sx - 28, sy - 4), (sx + 28, sy - 4), hex_bgr("#d8c298"), 7, cv2.LINE_AA)
        # White PTFE tensile membrane roof + 32 radial ribs
        cv2.ellipse(img, (sx, sy - 24), (332, 168), 0, 0, 360, hex_bgr("#f8f6ef"), 18, cv2.LINE_AA)
        cv2.ellipse(img, (sx, sy - 24), (314, 158), 0, 0, 360, hex_bgr("#d2ccc0"), 2, cv2.LINE_AA)
        for k in range(32):
            ang = 2 * math.pi * k / 32.0
            rx1, ry1 = int(sx + 340 * math.cos(ang)), int(sy - 24 + 172 * math.sin(ang))
            rx2, ry2 = int(sx + 296 * math.cos(ang)), int(sy - 24 + 148 * math.sin(ang))
            cv2.line(img, (rx1, ry1), (rx2, ry2), hex_bgr("#c7c1b4"), 2, cv2.LINE_AA)

    # 3. Kankaria Lake Nagina Wadi Island Pavilion & Causeway
    kx, ky = [int(v) - o for v, o in zip(ll_to_px(meta, 72.6012, 23.0063), (ox, oy))]
    cx_end, cy_end = [int(v) - o for v, o in zip(ll_to_px(meta, 72.6038, 23.0063), (ox, oy))]
    if -140 <= kx <= w_img + 140 and -140 <= ky <= h_img + 140:
        cv2.line(img, (kx, ky + 3), (cx_end, cy_end + 3), hex_bgr("#356d88"), 20, cv2.LINE_AA)
        cv2.line(img, (kx, ky), (cx_end, cy_end), hex_bgr("#dfd2b8"), 16, cv2.LINE_AA)
        cv2.line(img, (kx, ky), (cx_end, cy_end), hex_bgr("#ece1ca"), 10, cv2.LINE_AA)
        cv2.circle(img, (kx, ky), 56, hex_bgr("#cfc1a5"), -1)
        cv2.circle(img, (kx, ky), 46, hex_bgr("#6eb052"), -1)
        cv2.circle(img, (kx, ky - 4), 28, hex_bgr("#dfd0b2"), -1)
        cv2.circle(img, (kx, ky - 10), 20, hex_bgr("#edd5a4"), -1)
        cv2.circle(img, (kx, ky - 16), 11, hex_bgr("#f7e8c4"), -1)
        cv2.circle(img, (kx, ky - 19), 3, hex_bgr("#d4a448"), -1)

    # 4. Jama Masjid Courtyard & Domes
    jx, jy = [int(v) - o for v, o in zip(ll_to_px(meta, 72.5811, 23.0270), (ox, oy))]
    if -120 <= jx <= w_img + 120 and -120 <= jy <= h_img + 120:
        for dx, dy, r in [(-44, -12, 16), (-12, -22, 18), (18, -16, 16), (0, 6, 12), (-28, 10, 12)]:
            cv2.circle(img, (jx + dx, jy + dy), r, hex_bgr("#e7cb92"), -1)
            cv2.circle(img, (jx + dx - 3, jy + dy - 3), max(2, r // 2), hex_bgr("#f3dcb0"), -1)
            cv2.circle(img, (jx + dx, jy + dy), r, hex_bgr("#9b7843"), 1, cv2.LINE_AA)

    # 5. Bhadra Fort Sandstone Bastions & Teen Darwaja
    bx, by = [int(v) - o for v, o in zip(ll_to_px(meta, 72.5800, 23.0260), (ox, oy))]
    if -120 <= bx <= w_img + 120 and -120 <= by <= h_img + 120:
        for dx, dy in [(-46, -18), (44, -18), (-44, 24), (44, 24)]:
            cv2.circle(img, (bx + dx, by + dy), 16, hex_bgr("#d4a86e"), -1)
            cv2.circle(img, (bx + dx, by + dy), 16, hex_bgr("#7d582c"), 1, cv2.LINE_AA)

    tx, ty = [int(v) - o for v, o in zip(ll_to_px(meta, 72.5837, 23.0249), (ox, oy))]
    if -80 <= tx <= w_img + 80 and -80 <= ty <= h_img + 80:
        cv2.rectangle(img, (tx - 24, ty - 14), (tx + 24, ty + 4), hex_bgr("#d8ae74"), -1)
        cv2.rectangle(img, (tx - 24, ty - 14), (tx + 24, ty + 4), hex_bgr("#7d582c"), 1)
        for ax in (-13, 0, 13):
            cv2.rectangle(img, (tx + ax - 4, ty - 6), (tx + ax + 4, ty + 4), hex_bgr("#473626"), -1)

    # 5b. Jhulta Minara (Shaking Minarets) & Hutheesing Jain Temple spires
    jmx, jmy = [int(v) - o for v, o in zip(ll_to_px(meta, 72.6001, 23.0218), (ox, oy))]
    if -80 <= jmx <= w_img + 80 and -80 <= jmy <= h_img + 80:
        for dx in (-11, 11):
            cv2.rectangle(img, (jmx + dx - 4, jmy - 38), (jmx + dx + 4, jmy + 4), hex_bgr("#d8b279"), -1)
            cv2.rectangle(img, (jmx + dx - 4, jmy - 38), (jmx + dx + 4, jmy + 4), hex_bgr("#7a5a2c"), 1)
            for by_b in (jmy - 12, jmy - 24, jmy - 36):
                cv2.line(img, (jmx + dx - 6, by_b), (jmx + dx + 6, by_b), hex_bgr("#7a5a2c"), 2)
            cv2.circle(img, (jmx + dx, jmy - 40), 4, hex_bgr("#e7ca92"), -1)

    hx, hy = [int(v) - o for v, o in zip(ll_to_px(meta, 72.5897, 23.0480), (ox, oy))]
    if -100 <= hx <= w_img + 100 and -100 <= hy <= h_img + 100:
        cv2.rectangle(img, (hx - 24, hy - 14), (hx + 24, hy + 10), hex_bgr("#ede9df"), -1)
        cv2.rectangle(img, (hx - 24, hy - 14), (hx + 24, hy + 10), hex_bgr("#b4ae9f"), 1)
        for sx_d, sy_d, sh in [(0, -4, 24), (-14, 0, 12), (14, 0, 12)]:
            tri = np.array([[hx + sx_d - 8, hy + sy_d], [hx + sx_d + 8, hy + sy_d], [hx + sx_d, hy + sy_d - sh]], dtype=np.int32)
            cv2.fillPoly(img, [tri], hex_bgr("#f7f4eb"))
            cv2.polylines(img, [tri], True, hex_bgr("#c7a24a"), 1, cv2.LINE_AA)

    # 6. Airport Runway 05/23 markings, threshold piano keys & blast pads
    r1 = np.array(ll_to_px(meta, 72.6213, 23.0630)) - np.array([ox, oy])
    r2 = np.array(ll_to_px(meta, 72.6485, 23.0902)) - np.array([ox, oy])
    if not (max(r1[0], r2[0]) < -120 or min(r1[0], r2[0]) > w_img + 120 or max(r1[1], r2[1]) < -120 or min(r1[1], r2[1]) > h_img + 120):
        cv2.line(img, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#3e4047"), 68, cv2.LINE_AA)
        cv2.line(img, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#eae6dc"), 2, cv2.LINE_AA)
        rv = r2 - r1
        rl = float(np.hypot(rv[0], rv[1])) or 1.0
        ru, rp = rv / rl, np.array([-rv[1], rv[0]]) / rl
        for end_pt, sgn in ((r1, 1.0), (r2, -1.0)):
            for pk in range(-4, 5):
                if pk == 0:
                    continue
                p_a = end_pt + ru * (sgn * 18.0) + rp * (pk * 6.0)
                p_b = end_pt + ru * (sgn * 48.0) + rp * (pk * 6.0)
                cv2.line(img, (int(p_a[0]), int(p_a[1])), (int(p_b[0]), int(p_b[1])), hex_bgr("#ffffff"), 3, cv2.LINE_AA)
        for k in range(2, 54):
            t0 = k / 56.0
            t1 = (k + 0.45) / 56.0
            a = (int(r1[0] * (1 - t0) + r2[0] * t0), int(r1[1] * (1 - t0) + r2[1] * t0))
            b = (int(r1[0] * (1 - t1) + r2[0] * t1), int(r1[1] * (1 - t1) + r2[1] * t1))
            cv2.line(img, a, b, hex_bgr("#ffffff"), 5, cv2.LINE_AA)


def render_chunk(args):
    """Render one 4096x4096 chunk (with 320px bleed), write level-16 WebP tiles, return 2048x2048 RGB array."""
    cx, cy = args
    meta = G_META
    gx0 = cx * CH - BLEED
    gy0 = cy * CH - BLEED
    BW = CH + 2 * BLEED

    img = np.full((BW, BW, 3), GROUND_BASE, dtype=np.uint8)
    # Continuous seamless architectural grain across chunks
    rx_idx = (np.arange(gx0, gx0 + BW) % 512)
    ry_idx = (np.arange(gy0, gy0 + BW) % 512)
    grain_patch = GRAIN_512[np.ix_(ry_idx, rx_idx, [0])]
    img = np.clip(img.astype(np.int16) + grain_patch, 0, 255).astype(np.uint8)

    bins = G_BINS.get((cx, cy), {})
    off = np.array([gx0, gy0], dtype=np.int32)

    # Walled City base tint
    wc_loc = np.round(G_WC_PX - np.array([gx0, gy0])).astype(np.int32)
    cv2.fillPoly(img, [wc_loc], WALLED_GROUND)

    # 1. Landuse
    for idx in bins.get("landuse", ()):
        kind, _, pts_px, holes_px = G_LANDUSE[idx]
        pts = np.round(pts_px - off).astype(np.int32)
        if kind.startswith("lin:"):
            rk = kind[4:]
            w_m = 22 if rk == "runway" else 10
            cv2.polylines(img, [pts], False, LAND_ART.get(rk, ASPHALT_MAJOR), max(6, int(w_m * SCALE_65K)), cv2.LINE_AA)
            continue
        col = LAND_ART.get(kind)
        if col is not None and len(pts) >= 3:
            cv2.fillPoly(img, [pts], col)
            for hp in holes_px:
                cv2.fillPoly(img, [np.round(hp - off).astype(np.int32)], GROUND_BASE)

    # 2. Water + Riverfront embankments
    has_water_poly = False
    for idx in bins.get("water", ()):
        is_closed, pts_px, holes_px, name = G_WATER[idx]
        pts = np.round(pts_px - off).astype(np.int32)
        if is_closed and len(pts) >= 3:
            has_water_poly = True
            if "sabarmati" in name.lower() or len(pts) > 30:
                cv2.polylines(img, [pts], True, RIVERFRONT_WALK, 46, cv2.LINE_AA)
                cv2.polylines(img, [pts], True, RIVERFRONT_STONE, 24, cv2.LINE_AA)
            cv2.fillPoly(img, [pts], WATER_SHALLOW)
            cv2.polylines(img, [pts], True, WATER_EDGE, 4, cv2.LINE_AA)
            for hp in holes_px:
                cv2.fillPoly(img, [np.round(hp - off).astype(np.int32)], GROUND_BASE)
        else:
            cv2.polylines(img, [pts], False, WATER_MID, 10, cv2.LINE_AA)

    if has_water_poly:
        wmask = np.all(img == np.array(WATER_SHALLOW, dtype=np.uint8), axis=2)
        ys_w, xs_w = np.where(wmask[::20, ::44])
        for yy, xx in zip(ys_w * 20, xs_w * 44):
            gy_g, gx_g = yy + gy0, xx + gx0
            if (gy_g + gx_g) % 5 == 0 and xx + 24 < BW:
                img[yy, xx:xx + 18] = hex_bgr("#95d4ea")
            elif (gy_g * 3 + gx_g) % 7 == 0 and xx + 26 < BW:
                img[yy, xx:xx + 20] = WATER_MID

    # 3. Roads (non-bridge pass, then bridge pass) + Medians & Lane markings
    road_order = {"service": 0, "pedestrian": 1, "living_street": 1, "residential": 2, "unclassified": 2,
                  "tertiary_link": 3, "tertiary": 4, "secondary_link": 4, "secondary": 5,
                  "primary_link": 5, "primary": 6, "trunk_link": 6, "trunk": 7, "motorway_link": 7, "motorway": 8}
    r_idxs = sorted(bins.get("roads", ()), key=lambda i: (1 if G_ROADS[i][3] else 0, road_order.get(G_ROADS[i][0], 0)))
    maj_dash = []
    for idx in r_idxs:
        hw, _, pts_px, is_bridge, _, _ = G_ROADS[idx]
        pts = np.round(pts_px - off).astype(np.int32)
        if hw in PATH_W:
            cv2.polylines(img, [pts], False, PATH_COL, max(2, int(round(PATH_W[hw] * SCALE_65K))), cv2.LINE_AA)
            continue
        w_m = ROAD_W.get(hw, 5.0)
        px_w = max(4, int(round(w_m * SCALE_65K)))
        is_maj = hw in {"motorway", "trunk", "primary", "secondary"}
        if is_bridge:
            cv2.polylines(img, [pts], False, BRIDGE_PARAPET, px_w + 8, cv2.LINE_AA)
        elif px_w >= 8:
            cv2.polylines(img, [pts], False, SIDEWALK_COL, px_w + 6, cv2.LINE_AA)
        cv2.polylines(img, [pts], False, ASPHALT_MAJOR if is_maj else ASPHALT_MINOR, px_w, cv2.LINE_AA)
        if hw in {"motorway", "trunk", "primary"}:
            maj_dash.append((pts, px_w))

    for pts, _ in maj_dash:
        for i in range(len(pts) - 1):
            p1, p2 = pts[i], pts[i + 1]
            dist = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
            if dist < 24:
                continue
            steps = int(dist // 36)
            for s in range(steps):
                t0_s = (s * 36) / dist
                t1_s = min(1.0, (s * 36 + 16) / dist)
                a = (int(p1[0] * (1 - t0_s) + p2[0] * t0_s), int(p1[1] * (1 - t0_s) + p2[1] * t0_s))
                b = (int(p1[0] * (1 - t1_s) + p2[0] * t1_s), int(p1[1] * (1 - t1_s) + p2[1] * t1_s))
                cv2.line(img, a, b, MARK_COL, 2, cv2.LINE_AA)

    # 4. Rails (ballast, sleepers, twin rails)
    for idx in bins.get("rails", ()):
        rw, pts_px, tunnel = G_RAILS[idx]
        if tunnel:
            continue
        pts = np.round(pts_px - off).astype(np.int32)
        col = hex_bgr("#547aa5") if rw == "subway" else hex_bgr("#8a8275")
        cv2.polylines(img, [pts], False, col, 10, cv2.LINE_AA)
        cv2.polylines(img, [pts], False, hex_bgr("#a7adb3"), 4, cv2.LINE_AA)

    # 5. Cast sun shadow pass (buildings + trees) in ONE vectorized blend (no double-darkening!)
    sh_mask = np.zeros((BW, BW), dtype=np.uint8)
    for b_idx in bins.get("buildings", ()):
        b = G_BUILDINGS[b_idx]
        if b[6] >= 2.5:  # height
            spts = np.round(b[5] - off).astype(np.int32)
            cv2.fillPoly(sh_mask, [spts], 255)
    for t_idx in bins.get("trees", ()):
        _, tx, ty, rad, _, _ = G_TREES[t_idx]
        cv2.ellipse(sh_mask, (int(round(tx - gx0 + rad * 0.55)), int(round(ty - gy0 + 2))), (rad, max(2, rad // 2)), 0, 0, 360, 255, -1)
    sm = sh_mask > 0
    if np.any(sm):
        img[sm] = (img[sm].astype(np.float32) * SHADOW_MUL).astype(np.uint8)

    # 6. Unified depth-sorted 3D objects: buildings + trees + vehicles + lamps + umbrellas
    draw_q = []
    for b_idx in bins.get("buildings", ()):
        draw_q.append((G_BUILDINGS[b_idx][0], 0, b_idx))
    for t_idx in bins.get("trees", ()):
        draw_q.append((G_TREES[t_idx][0], 1, t_idx))
    for v_idx in bins.get("vehicles", ()):
        draw_q.append((G_VEHICLES[v_idx][0], 2, v_idx))
    for l_idx in bins.get("lamps", ()):
        draw_q.append((G_LAMPS[l_idx][0], 3, l_idx))
    for u_idx in bins.get("umbrellas", ()):
        draw_q.append((G_UMBRELLAS[u_idx][0], 4, u_idx))
    draw_q.sort(key=lambda it: it[0], reverse=True)

    for _, kind_id, obj_idx in draw_q:
        if kind_id == 0:
            draw_building_65k(img, meta, gx0, gy0, G_BUILDINGS[obj_idx])
        elif kind_id == 1:
            _, tx, ty, rad, sp, seed = G_TREES[obj_idx]
            draw_tree_65k(img, int(round(tx - gx0)), int(round(ty - gy0)), rad, sp, seed)
        elif kind_id == 2:
            draw_vehicle_65k(img, meta, gx0, gy0, G_VEHICLES[obj_idx])
        elif kind_id == 3:
            draw_lamp_65k(img, meta, gx0, gy0, G_LAMPS[obj_idx])
        else:
            draw_umbrella_65k(img, gx0, gy0, G_UMBRELLAS[obj_idx])

    # 7. Hand-crafted Amdavad Landmarks
    draw_landmarks_65k(img, meta, gx0, gy0)

    # Crop exact inner 4096x4096 and convert BGR -> RGB
    inner_rgb = cv2.cvtColor(img[BLEED:BLEED + CH, BLEED:BLEED + CH], cv2.COLOR_BGR2RGB)

    # Write level-16 512x512 WebP tiles immediately (8x8 = 64 tiles per chunk)
    lvl16_dir = TILES_DIR / "amdavad_art_files" / "16"
    lvl16_dir.mkdir(parents=True, exist_ok=True)
    c_off = cx * 8
    r_off = cy * 8
    for rr in range(8):
        y0 = rr * TILE_SIZE
        for cc in range(8):
            x0 = cc * TILE_SIZE
            tile_im = Image.fromarray(inner_rgb[y0:y0 + TILE_SIZE, x0:x0 + TILE_SIZE])
            tile_im.save(lvl16_dir / f"{c_off + cc}_{r_off + rr}.webp", format="WEBP", quality=72, method=4)

    # 2x LANCZOS downsample -> 2048x2048 RGB for level 15..0 + thumbnails
    half_rgb = np.asarray(Image.fromarray(inner_rgb).resize((CH // 2, CH // 2), Image.Resampling.LANCZOS))

    # Extract 65K full-res QA crop if this chunk hosts one of the 4 inspection anchors
    qa_spots = {
        "walled_city_65k": (72.5811, 23.0265),
        "west_amdavad_65k": (72.5364, 23.0329),
        "riverfront_65k": (72.5752, 23.0155),
        "airport_65k": (72.6347, 23.0772),
    }
    cx0, cy0 = cx * CH, cy * CH
    for qname, (qlon, qlat) in qa_spots.items():
        qx, qy = ll_to_px(meta, qlon, qlat)
        if cx0 <= qx < cx0 + CH and cy0 <= qy < cy0 + CH:
            cw, ch_q = 1600, 1000
            lx = max(0, min(CH - cw, int(qx - cx0) - cw // 2))
            ly = max(0, min(CH - ch_q, int(qy - cy0) - ch_q // 2))
            Image.fromarray(inner_rgb[ly:ly + ch_q, lx:lx + cw]).save(QA_DIR / f"{qname}.png")

    return (cx, cy, half_rgb)


def bin_index(bb: tuple[float, float, float, float], category: str, idx: int):
    x0, y0, x1, y1 = bb
    c0 = max(0, int(math.floor((x0 - BLEED) / CH)))
    c1 = min(NCOLS - 1, int(math.floor((x1 + BLEED) / CH)))
    r0 = max(0, int(math.floor((y0 - BLEED) / CH)))
    r1 = min(NROWS - 1, int(math.floor((y1 + BLEED) / CH)))
    for cy in range(r0, r1 + 1):
        for cx in range(c0, c1 + 1):
            G_BINS.setdefault((cx, cy), {}).setdefault(category, []).append(idx)


def prepare_scene():
    global G_META, G_WC_PX, G_LANDUSE, G_WATER, G_ROADS, G_RAILS, G_BUILDINGS, G_TREES, G_VEHICLES, G_LAMPS, G_UMBRELLAS
    cv2.setNumThreads(1)
    meta = compute_meta(width=W_65K, height=H_65K, scale=SCALE_65K, height_scale=HS_65K)
    G_META = meta
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)
    save_meta(meta, OUT_DIR / "meta_65k.json")

    wc_e, wc_n = project_ring_en(WALLED_CITY_LONLAT)
    wc_x, wc_y = en_to_px(meta, wc_e, wc_n, 0.0)
    G_WC_PX = np.column_stack([wc_x, wc_y])

    # Load landuse
    landuse_for_trees = []
    lu_raw = sorted(json.load(open(OSM_DIR / "landuse.json")), key=lambda item: LAND_ORDER.get(item["kind"], 0))
    for lu in lu_raw:
        kind = lu["kind"]
        e, n = project_ring_en(lu["pts"])
        px, py = en_to_px(meta, e, n, 0.0)
        pts_px = np.column_stack([px, py])
        holes_px = []
        for h_ring in lu.get("holes", []):
            he, hn = project_ring_en(h_ring)
            hx, hy = en_to_px(meta, he, hn, 0.0)
            holes_px.append(np.column_stack([hx, hy]))
        bb = (float(pts_px[:, 0].min()) - 40, float(pts_px[:, 1].min()) - 40, float(pts_px[:, 0].max()) + 40, float(pts_px[:, 1].max()) + 40)
        key = f"lin:{kind}" if lu.get("linear") else kind
        idx = len(G_LANDUSE)
        G_LANDUSE.append((key, None, pts_px, holes_px))
        bin_index(bb, "landuse", idx)
        if not lu.get("linear") and len(e) >= 4:
            try:
                poly_en = Polygon(np.column_stack([e, n]))
                if not poly_en.is_valid:
                    poly_en = poly_en.buffer(0)
                if not poly_en.is_empty:
                    landuse_for_trees.append((kind, poly_en, pts_px, bb))
            except Exception:
                pass

    # Load water
    for wt in json.load(open(OSM_DIR / "water.json")):
        e, n = project_ring_en(wt["pts"])
        px, py = en_to_px(meta, e, n, 0.0)
        pts_px = np.column_stack([px, py])
        holes_px = []
        for h_ring in wt.get("holes", []):
            he, hn = project_ring_en(h_ring)
            hx, hy = en_to_px(meta, he, hn, 0.0)
            holes_px.append(np.column_stack([hx, hy]))
        is_closed = bool(wt.get("closed"))
        bb = (float(pts_px[:, 0].min()) - 60, float(pts_px[:, 1].min()) - 60, float(pts_px[:, 0].max()) + 60, float(pts_px[:, 1].max()) + 60)
        idx = len(G_WATER)
        G_WATER.append((is_closed, pts_px, holes_px, wt.get("name", ""), np.column_stack([e, n])))
        bin_index(bb, "water", idx)

    # Simplify G_WATER tuples cleanly after tree prep uses [4]
    roads_for_life = []
    for r in json.load(open(OSM_DIR / "roads.json")):
        e, n = project_ring_en(r["pts"])
        pts_en = np.column_stack([e, n])
        px, py = en_to_px(meta, e, n, 1.8 if r.get("bridge") else 0.0)
        pts_px = np.column_stack([px, py])
        bb = (float(pts_px[:, 0].min()) - 40, float(pts_px[:, 1].min()) - 40, float(pts_px[:, 0].max()) + 40, float(pts_px[:, 1].max()) + 40)
        idx = len(G_ROADS)
        G_ROADS.append((r["hw"], None, pts_px, bool(r.get("bridge")), bool(r.get("oneway")), bb))
        bin_index(bb, "roads", idx)
        roads_for_life.append((r["hw"], pts_en, pts_px, bool(r.get("bridge")), bool(r.get("oneway")), bb))

    for rl in json.load(open(OSM_DIR / "rails.json")):
        e, n = project_ring_en(rl["pts"])
        px, py = en_to_px(meta, e, n, 0.8 if rl.get("bridge") else 0.0)
        pts_px = np.column_stack([px, py])
        bb = (float(pts_px[:, 0].min()) - 25, float(pts_px[:, 1].min()) - 25, float(pts_px[:, 0].max()) + 25, float(pts_px[:, 1].max()) + 25)
        idx = len(G_RAILS)
        G_RAILS.append((rl["rw"], pts_px, bool(rl.get("tunnel"))))
        bin_index(bb, "rails", idx)

    G_BUILDINGS = build_buildings_65k(meta)
    for b_idx, b in enumerate(G_BUILDINGS):
        bin_index(b[12], "buildings", b_idx)

    # Prepare water list with pts_en for tree/road clearance, then drop extra array
    water_tmp = [(w[0], w[4]) for w in G_WATER]
    G_WATER_ORIG = G_WATER
    G_WATER = [(w[0], w[1], w[2], w[3]) for w in G_WATER_ORIG]
    trees, vehicles, lamps, umbrellas = generate_street_life_data(meta, landuse_for_trees, roads_for_life, water_tmp, G_BUILDINGS)
    del landuse_for_trees, roads_for_life, water_tmp, G_WATER_ORIG
    gc.collect()

    G_TREES = trees
    for i, t in enumerate(G_TREES):
        bin_index((t[1] - 25, t[2] - 25, t[1] + 25, t[2] + 25), "trees", i)
    G_VEHICLES = vehicles
    for i, vh in enumerate(G_VEHICLES):
        vx, vy = en_to_px(meta, vh[1], vh[2], vh[3])
        bin_index((vx - 24, vy - 24, vx + 24, vy + 24), "vehicles", i)
    G_LAMPS = lamps
    for i, lp in enumerate(G_LAMPS):
        lx, ly = en_to_px(meta, lp[1], lp[2], 0.0)
        bin_index((lx - 18, ly - 32, lx + 18, ly + 10), "lamps", i)
    G_UMBRELLAS = umbrellas
    for i, um in enumerate(G_UMBRELLAS):
        bin_index((um[1] - 16, um[2] - 16, um[1] + 16, um[2] + 16), "umbrellas", i)



def main():
    t0 = time.time()
    prepare_scene()
    art_dir = TILES_DIR / "amdavad_art_files"
    if art_dir.exists():
        shutil.rmtree(art_dir)
    art_dir.mkdir(parents=True, exist_ok=True)

    print(f"Rendering {NCOLS * NROWS} chunks (65536x32768 @ 2.0 px/m) across 8 threads...")
    half_art = np.zeros((H_65K // 2, W_65K // 2, 3), dtype=np.uint8)
    tasks = [(cx, cy) for cy in range(NROWS) for cx in range(NCOLS)]
    done = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = [pool.submit(render_chunk, t) for t in tasks]
        for fut in as_completed(futs):
            cx, cy, half_rgb = fut.result()
            x0 = cx * (CH // 2)
            y0 = cy * (CH // 2)
            half_art[y0:y0 + CH // 2, x0:x0 + CH // 2] = half_rgb
            done += 1
            if done % 8 == 0 or done == len(tasks):
                print(f"  Rendered & tiled level 16: {done}/{len(tasks)} chunks ({time.time() - t0:.1f}s)")

    # Release worker-shared geometries before building levels 15..0
    G_BUILDINGS.clear()
    G_TREES.clear()
    G_VEHICLES.clear()
    G_LAMPS.clear()
    G_UMBRELLAS.clear()
    G_BINS.clear()
    gc.collect()

    print("Generating DZI levels 15..0 with LANCZOS resampling...")
    cur = Image.fromarray(half_art)
    del half_art
    gc.collect()

    total_tiles = NCOLS * NROWS * 64
    for level in range(15, -1, -1):
        lw, lh = cur.size
        lvl_dir = art_dir / str(level)
        lvl_dir.mkdir(parents=True, exist_ok=True)
        arr = np.asarray(cur)
        cols = math.ceil(lw / TILE_SIZE)
        rows = math.ceil(lh / TILE_SIZE)
        t_list = []
        for r in range(rows):
            y0 = r * TILE_SIZE
            y1 = min(lh, y0 + TILE_SIZE)
            for c in range(cols):
                x0 = c * TILE_SIZE
                x1 = min(lw, x0 + TILE_SIZE)
                t_list.append((arr[y0:y1, x0:x1], lvl_dir / f"{c}_{r}.webp"))
        with ThreadPoolExecutor(max_workers=8) as ex:
            list(ex.map(save_tile_rgb, t_list))
        total_tiles += len(t_list)
        if level == 15:
            # Update 77 place thumbnails cleanly from the sharp 32K LANCZOS image
            PLACES_DIR.mkdir(parents=True, exist_ok=True)
            meta_32k = compute_meta(width=32768, height=16384, scale=1.0, height_scale=1.35)
            for p in PLACES:
                dst = PLACES_DIR / f"{p['slug']}.webp"
                px_32, py_32 = ll_to_px(meta_32k, p["lng"], p["lat"])
                cw, ch_p = 760, 488
                x0 = max(0, min(lw - cw, int(px_32 - cw // 2)))
                y0 = max(0, min(lh - ch_p, int(py_32 - ch_p // 2)))
                cur.crop((x0, y0, x0 + cw, y0 + ch_p)).resize((320, 206), Image.Resampling.LANCZOS).save(dst, format="WEBP", quality=84)
            print(f"  Updated {len(PLACES)} sharp place thumbnails in {PLACES_DIR}")
        if level > 0:
            nw = max(1, math.ceil(lw / 2))
            nh = max(1, math.ceil(lh / 2))
            cur = cur.resize((nw, nh), Image.Resampling.LANCZOS)

    print(f"Complete! {total_tiles} WebP tiles across levels 0..16 finished in {time.time() - t0:.1f}s!")


def generate_street_life_data(meta, landuse_for_trees, roads_for_life, water_polys_en, bldgs):
    """Pre-generate trees, road vehicles, street lamps, and market umbrellas."""
    road_lines = []
    water_polys = []
    for rd in roads_for_life:
        pts_en = rd[1]
        if len(pts_en) >= 2:
            road_lines.append(LineString(pts_en).buffer(ROAD_W.get(rd[0], 5.0) * 0.65))
    for is_closed, pts_en in water_polys_en:
        if is_closed and len(pts_en) >= 3:
            try:
                p = Polygon(pts_en)
                if not p.is_valid:
                    p = p.buffer(0)
                if not p.is_empty:
                    water_polys.append(p)
            except Exception:
                pass
    bld_grid = {}
    for b in bldgs:
        e, n = b[1], b[2]
        if len(e) < 4:
            continue
        b0e, b1e = float(e.min()), float(e.max())
        b0n, b1n = float(n.min()), float(n.max())
        for gx in range(int(b0e // 20), int(b1e // 20) + 1):
            for gy in range(int(b0n // 20), int(b1n // 20) + 1):
                bld_grid.setdefault((gx, gy), []).append((b0e, b0n, b1e, b1n))
    road_tree = STRtree(road_lines) if road_lines else None
    water_tree = STRtree(water_polys) if water_polys else None

    def blocked_en(ee: float, nn: float) -> bool:
        for b0e, b0n, b1e, b1n in bld_grid.get((int(ee // 20), int(nn // 20)), ()):
            if b0e - 2.0 <= ee <= b1e + 2.0 and b0n - 2.0 <= nn <= b1n + 2.0:
                return True
        pt = Point(ee, nn)
        if water_tree:
            for i in water_tree.query(pt, predicate="intersects"):
                if water_polys[i].contains(pt):
                    return True
        if road_tree:
            for i in road_tree.query(pt, predicate="intersects"):
                if road_lines[i].contains(pt):
                    return True
        return False

    trees = []
    rng = random.Random(1411)
    for kind, poly_en, _, _ in landuse_for_trees:
        if poly_en is None or kind not in {"park", "garden", "wood", "forest", "university", "college", "recreation_ground", "cemetery"}:
            continue
        min_e, min_n, max_e, max_n = poly_en.bounds
        area_m2 = poly_en.area
        target = min(380, max(4, int(area_m2 / (110.0 if kind in {"wood", "forest"} else 215.0))))
        placed = 0
        for _ in range(target * 3):
            if placed >= target:
                break
            ee = rng.uniform(min_e, max_e)
            nn = rng.uniform(min_n, max_n)
            if not poly_en.contains(Point(ee, nn)) or blocked_en(ee, nn):
                continue
            px, py = en_to_px(meta, ee, nn, 0.0)
            rad = rng.randint(6, 12)
            sp_roll = rng.random()
            species = 1 if sp_roll < 0.11 else (2 if sp_roll < 0.21 else 0)
            trees.append((float(ee + nn), float(px), float(py), rad, species, rng.randrange(1 << 24)))
            placed += 1

    for hw, pts_en, _, is_bridge, _, _ in roads_for_life:
        if is_bridge or hw not in {"motorway", "trunk", "primary", "secondary", "residential", "tertiary"}:
            continue
        w_m = ROAD_W.get(hw, 8.0)
        for i in range(len(pts_en) - 1):
            e1, n1 = pts_en[i]
            e2, n2 = pts_en[i + 1]
            de, dn = e2 - e1, n2 - n1
            dist = math.hypot(de, dn)
            if dist < 24:
                continue
            ue, un = de / dist, dn / dist
            n_t = min(14, int(dist // 28))
            for k in range(1, n_t + 1):
                t = k / (n_t + 1)
                side = 1 if (k % 2 == 0) else -1
                ee = e1 + de * t - un * side * (w_m * 0.5 + 3.2)
                nn = n1 + dn * t + ue * side * (w_m * 0.5 + 3.2)
                if blocked_en(ee, nn):
                    continue
                px, py = en_to_px(meta, ee, nn, 0.0)
                if -32768 <= px < 98304 and -16384 <= py < 49152:
                    species = 1 if rng.random() < 0.14 else 0
                    trees.append((float(ee + nn), float(px), float(py), rng.randint(5, 8), species, rng.randrange(1 << 24)))

    VEH_GAP = {
        "motorway": 28.0, "trunk": 22.0, "primary": 22.0, "secondary": 30.0,
        "tertiary": 44.0, "residential": 85.0, "unclassified": 75.0,
    }
    vehicles = []
    lamps = []
    for hw, pts_en, _, is_bridge, oneway, _ in roads_for_life:
        gap = VEH_GAP.get(hw)
        is_maj = hw in {"motorway", "trunk", "primary", "secondary"}
        if not gap and not is_maj:
            continue
        w_m = ROAD_W.get(hw, 6.0)
        for i in range(len(pts_en) - 1):
            e1, n1 = pts_en[i]
            e2, n2 = pts_en[i + 1]
            de, dn = e2 - e1, n2 - n1
            dist = math.hypot(de, dn)
            if dist < 12:
                continue
            ue, un = de / dist, dn / dist
            if is_maj and not is_bridge:
                s = 12.0
                while s < dist - 6.0:
                    for side in (-1, 1):
                        le = e1 + ue * s - un * side * (w_m * 0.5 + 1.4)
                        ln = n1 + un * s + ue * side * (w_m * 0.5 + 1.4)
                        lamps.append((float(le + ln), float(le), float(ln), float(-side * -un), float(-side * ue)))
                    s += 48.0
            if gap:
                s = rng.uniform(4.0, gap)
                while s < dist - 4.0:
                    head = 1 if oneway else rng.choice((-1, 1))
                    off = rng.uniform(-w_m * 0.22, w_m * 0.22) if oneway else head * w_m * 0.25 * rng.uniform(0.7, 1.1)
                    ce = e1 + ue * s - un * off
                    cn = n1 + un * s + ue * off
                    h_base = 1.8 if is_bridge else 0.0
                    if hw in {"motorway", "trunk", "primary"}:
                        vkind = rng.choices(("auto", "car", "bike", "bus", "lorry"), (26, 34, 24, 9, 7))[0]
                    elif hw in {"secondary", "tertiary"}:
                        vkind = rng.choices(("auto", "car", "bike", "bus"), (34, 28, 32, 6))[0]
                    else:
                        vkind = rng.choices(("auto", "car", "bike"), (24, 34, 42))[0]
                    vehicles.append((float(ce + cn), float(ce), float(cn), h_base, float(ue * head), float(un * head), vkind, rng.randrange(1 << 24)))
                    s += gap * rng.uniform(0.65, 1.5)

    umbrellas = []
    market_spots = [
        (72.5836, 23.0258, 24),  # Manek Chowk
        (72.5612, 23.0268, 26),  # Law Garden Khau Gali
        (72.5800, 23.0256, 18),  # Bhadra Plaza
        (72.5742, 23.0160, 20),  # Riverfront Promenade West
        (72.6002, 23.0085, 22),  # Kankaria Promenade
        (72.5625, 23.0385, 16),  # Vastrapur Lake Walk
    ]
    for mlon, mlat, count in market_spots:
        me0, mn0 = UTM.transform(mlon, mlat)
        for k in range(count):
            ang = rng.uniform(0, 2 * math.pi)
            rr = rng.uniform(4.0, 58.0)
            ue_p = me0 + math.cos(ang) * rr
            nn_p = mn0 + math.sin(ang) * rr
            if not blocked_en(ue_p, nn_p):
                px, py = en_to_px(meta, ue_p, nn_p, 0.0)
                col = AWNING_COLS[k % len(AWNING_COLS)]
                umbrellas.append((float(ue_p + nn_p), float(px), float(py), col, rng.randrange(1 << 24)))

    print(f"  Street life: {len(trees)} trees, {len(vehicles)} vehicles, {len(lamps)} lamps, {len(umbrellas)} umbrellas")
    return trees, vehicles, lamps, umbrellas


if __name__ == "__main__":
    main()
