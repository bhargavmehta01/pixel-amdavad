"""Render Pixel Amdavad 32768x16384 dual isometric layers (amdavad_art + amdavad_plan)
by merging OpenStreetMap buildings + Overture Maps buildings via spatial STRtree deduplication.

Outputs:
  - ../out/amdavad_art.png   (32768 x 16384 RGB)
  - ../out/amdavad_plan.png  (32768 x 16384 RGB)
  - ../out/meta.json
  - ../.cache/qa/*_v2.png    (4 inspection crops for visual verification)
"""
from __future__ import annotations

import hashlib
import json
import math
import random
import time
from pathlib import Path

import cv2
import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image
from shapely.geometry import Polygon
from shapely.strtree import STRtree

from proj import UTM, compute_meta, en_to_px, ll_to_px, save_meta

ROOT = Path(__file__).resolve().parent.parent
OSM_DIR = ROOT / ".cache" / "osm"
OV_PATH = ROOT / ".cache" / "overture_buildings.parquet"
OUT_DIR = ROOT / "out"
QA_DIR = ROOT / ".cache" / "qa"

WALLED_CITY_LONLAT = [
    (72.5765, 23.0255),
    (72.5788, 23.0345),
    (72.5865, 23.0382),
    (72.5965, 23.0348),
    (72.6002, 23.0272),
    (72.5988, 23.0195),
    (72.5895, 23.0148),
    (72.5810, 23.0160),
    (72.5772, 23.0205),
]

IIMA_BBOX = (72.529, 23.027, 72.543, 23.039)


def hex_bgr(s: str) -> tuple[int, int, int]:
    r, g, b = int(s[1:3], 16), int(s[3:5], 16), int(s[5:7], 16)
    return (b, g, r)


def shade_bgr(bgr: tuple[int, int, int], f: float) -> tuple[int, int, int]:
    return tuple(max(0, min(255, int(c * f))) for c in bgr)


def rng_for(val) -> random.Random:
    return random.Random(int(hashlib.md5(str(val).encode()).hexdigest()[:12], 16))


def wpick(rng: random.Random, items: list[tuple[str, float]]) -> tuple[int, int, int]:
    cols = [hex_bgr(c) for c, _ in items]
    wts = [w for _, w in items]
    return rng.choices(cols, wts, k=1)[0]


GROUND_BASE = hex_bgr("#dfd7c6")
WALLED_GROUND = hex_bgr("#d6c4aa")
WATER_MID = hex_bgr("#57a6c9")
WATER_SHALLOW = hex_bgr("#72bed9")
WATER_EDGE = hex_bgr("#357491")
RIVERFRONT_STONE = hex_bgr("#cfc4ae")
RIVERFRONT_WALK = hex_bgr("#dfd4be")

LAND_ART = {
    "residential": hex_bgr("#d8cfbd"),
    "commercial": hex_bgr("#d4cec2"),
    "retail": hex_bgr("#d6cec0"),
    "industrial": hex_bgr("#d1cac0"),
    "railway": hex_bgr("#d0c7b7"),
    "religious": hex_bgr("#d6cbb4"),
    "construction": hex_bgr("#d8c8a6"),
    "brownfield": hex_bgr("#d4c3a2"),
    "cemetery": hex_bgr("#a7be8a"),
    "university": hex_bgr("#d6ccb9"),
    "college": hex_bgr("#d6ccb9"),
    "school": hex_bgr("#d8ceb9"),
    "hospital": hex_bgr("#dce2e4"),
    "park": hex_bgr("#95c373"),
    "garden": hex_bgr("#95c373"),
    "playground": hex_bgr("#99c777"),
    "pitch": hex_bgr("#85bf62"),
    "stadium": hex_bgr("#7cb75a"),
    "sports_centre": hex_bgr("#89c167"),
    "golf_course": hex_bgr("#8cc169"),
    "grass": hex_bgr("#97c476"),
    "recreation_ground": hex_bgr("#94c173"),
    "meadow": hex_bgr("#9ec67e"),
    "wood": hex_bgr("#6d9f52"),
    "forest": hex_bgr("#68984e"),
    "scrub": hex_bgr("#8eb56c"),
    "wetland": hex_bgr("#9bc093"),
    "sand": hex_bgr("#ecdcac"),
    "beach": hex_bgr("#ecdcac"),
    "parking": hex_bgr("#a8a49c"),
    "aerodrome": hex_bgr("#c7ccb0"),
    "apron": hex_bgr("#b4b1a9"),
    "runway": hex_bgr("#4b4c53"),
    "taxiway": hex_bgr("#5d5e66"),
}

LAND_ORDER = {
    "residential": 0, "commercial": 0, "retail": 0, "industrial": 0, "railway": 0,
    "religious": 0, "construction": 0, "brownfield": 0, "aerodrome": 0,
    "university": 1, "college": 1, "school": 1, "hospital": 1,
    "park": 2, "garden": 2, "playground": 2, "pitch": 2, "stadium": 2, "sports_centre": 2,
    "golf_course": 2, "grass": 2, "recreation_ground": 2, "meadow": 2, "wood": 2, "forest": 2,
    "scrub": 2, "wetland": 2, "cemetery": 2, "sand": 2, "beach": 2,
    "apron": 3, "runway": 3, "taxiway": 3, "parking": 3,
}

ROAD_W = {
    "motorway": 15, "trunk": 14, "primary": 12, "secondary": 9.5, "tertiary": 7.5,
    "residential": 5.0, "unclassified": 5.2, "living_street": 4.2, "service": 3.2,
    "pedestrian": 3.8, "motorway_link": 7.5, "trunk_link": 7.5, "primary_link": 6.5,
    "secondary_link": 5.5, "tertiary_link": 4.8,
}
PATH_W = {"footway": 2.2, "cycleway": 2.4, "path": 2.0, "track": 2.6}

ASPHALT_MAJOR = hex_bgr("#4c4c54")
ASPHALT_MINOR = hex_bgr("#65646c")
SIDEWALK_COL = hex_bgr("#c8beaa")
PATH_COL = hex_bgr("#d8caac")
MARK_COL = hex_bgr("#eee7d5")
BRIDGE_PARAPET = hex_bgr("#dcd5c7")

OLD_CITY_WALLS = [("#f0dec4", 5), ("#e8c298", 5), ("#dc9a74", 4), ("#ca7858", 3), ("#e7cf98", 3), ("#d3e0cd", 2), ("#c8d9e6", 1)]
OLD_CITY_ROOFS = [("#bd6b4b", 4), ("#b35e40", 3), ("#c8b79f", 3), ("#d39e74", 2), ("#a89d8e", 2)]
WEST_WALLS = [("#f3ebdb", 6), ("#efe2c8", 4), ("#e5d6bd", 4), ("#d8e2d6", 2), ("#cddbe6", 2), ("#f0cdb9", 2)]
WEST_ROOFS = [("#c7bfb1", 5), ("#b8b0a3", 4), ("#d7d0c4", 3), ("#e6e2da", 2), ("#b99a80", 2)]
TOWER_WALLS = [("#3d5064", 4), ("#4c6278", 3), ("#dad6ce", 3), ("#2f3e4e", 2), ("#5b7388", 2)]
TOWER_ROOFS = [("#b2b7be", 4), ("#9ca3ac", 3), ("#c9cdd2", 3)]
HERITAGE_SANDSTONE = (hex_bgr("#d8b67b"), hex_bgr("#e7ca94"))
BRICK_IIMA = (hex_bgr("#b4583f"), hex_bgr("#c76b4f"))

BP_BG = hex_bgr("#101b27")
BP_GRID = hex_bgr("#18293b")
BP_WATER = hex_bgr("#16324a")
BP_WATER_EDGE = hex_bgr("#3d8ec4")
BP_LAND = hex_bgr("#142434")
BP_PARK = hex_bgr("#162c38")
BP_ROAD_MINOR = hex_bgr("#274462")
BP_ROAD_MAJOR = hex_bgr("#396591")
BP_WALL_L = hex_bgr("#3d75a8")
BP_WALL_R = hex_bgr("#2a537a")
BP_ROOF = hex_bgr("#5da2d9")
BP_LINE = hex_bgr("#8ec8f5")
BP_GOLD_WALL_L = hex_bgr("#c9943b")
BP_GOLD_WALL_R = hex_bgr("#966c27")
BP_GOLD_ROOF = hex_bgr("#f0c05a")
BP_GOLD_LINE = hex_bgr("#ffe094")


def project_ring_en(pts: list[list[float]] | np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    arr = np.asarray(pts, dtype=np.float64)
    e, n = UTM.transform(arr[:, 0], arr[:, 1])
    return e, n


def en_ring_to_px(meta: dict, e: np.ndarray, n: np.ndarray, h: float = 0.0) -> np.ndarray:
    x, y = en_to_px(meta, e, n, h)
    return np.column_stack([x, y])


def in_poly(lon: float, lat: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def estimate_height(tags: dict, area_m2: float, in_walled: bool) -> float:
    h_val = tags.get("height")
    if h_val is not None and h_val != "":
        try:
            val = float(h_val) if isinstance(h_val, (int, float)) else float("".join(ch for ch in str(h_val) if ch.isdigit() or ch == "."))
            if 2.0 <= val <= 180.0:
                return val
        except ValueError:
            pass
    lvl_val = tags.get("building:levels") or tags.get("num_floors")
    if lvl_val is not None and lvl_val != "":
        try:
            lvls = float(lvl_val) if isinstance(lvl_val, (int, float)) else float("".join(ch for ch in str(lvl_val) if ch.isdigit() or ch == "."))
            if 1.0 <= lvls <= 45.0:
                return lvls * 3.3 + 1.2
        except ValueError:
            pass
    btype = tags.get("building", "yes")
    if btype in {"mosque", "temple", "church", "cathedral"} or tags.get("amenity") == "place_of_worship":
        return 13.0
    if btype in {"hospital", "hotel", "commercial", "office"}:
        return 18.0 if area_m2 > 450 else 12.0
    if btype in {"apartments"}:
        return 19.0 if area_m2 > 350 else 13.0
    if btype in {"industrial", "warehouse", "manufacture"}:
        return 9.5
    if in_walled:
        return 7.5 if area_m2 < 120 else 9.8
    if area_m2 > 1400:
        return 14.5
    if area_m2 > 450:
        return 10.5
    return 7.2


def signed_area_2d(pts: np.ndarray) -> float:
    x = pts[:, 0]
    y = pts[:, 1]
    return float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def load_merged_buildings(meta: dict) -> list[tuple]:
    """Load OSM buildings and merge non-overlapping Overture Maps buildings via STRtree."""
    osm_raw = json.load(open(OSM_DIR / "buildings.json"))
    print(f"Loaded {len(osm_raw)} OSM buildings...")

    osm_polys = []
    merged = []

    def add_bldg(bid, e, n, h, tags, in_w, lon, lat):
        depth = float(np.mean(e) + np.mean(n))
        merged.append((depth, bid, e, n, h, tags, in_w, lon, lat))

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
        add_bldg(b["id"], e, n, h, tags, in_w, cx_lon, cy_lat)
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

        added_ov = 0
        skipped_dup = 0
        for i, geom in enumerate(geoms):
            if geom is None or geom.is_empty:
                continue
            polys = list(geom.geoms) if geom.geom_type == "MultiPolygon" else ([geom] if geom.geom_type == "Polygon" else [])
            for sub_idx, g in enumerate(polys):
                coords = np.asarray(g.exterior.coords, dtype=np.float64)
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
                # Check spatial overlap against existing OSM buildings
                hits = tree.query(p_en, predicate="intersects")
                is_dup = False
                for idx_h in hits:
                    inter = p_en.intersection(osm_polys[idx_h]).area
                    if inter > 0.25 * min(p_en.area, osm_polys[idx_h].area):
                        is_dup = True
                        break
                if is_dup:
                    skipped_dup += 1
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
                add_bldg(f"ov_{ov_ids[i]}_{sub_idx}", e, n, h, tags, in_w, cx_lon, cy_lat)
                added_ov += 1

        print(f"Overture merge complete: +{added_ov} new buildings, {skipped_dup} OSM duplicates skipped -> {len(merged)} total!")

    merged.sort(key=lambda x: x[0], reverse=True)
    return merged


def draw_iso_building_single(
    img: np.ndarray,
    is_plan: bool,
    meta: dict,
    e: np.ndarray,
    n: np.ndarray,
    h: float,
    wall_col: tuple[int, int, int],
    roof_col: tuple[int, int, int],
    is_heritage: bool,
    is_tower: bool,
    rng: random.Random,
):
    base_px = en_ring_to_px(meta, e, n, 0.0)
    w, H_img = meta["width"], meta["height"]
    minx, miny = base_px.min(axis=0)
    maxx, maxy = base_px.max(axis=0)
    if maxx < -40 or minx > w + 40 or maxy < -40 or miny > H_img + 80:
        return

    roof_px = en_ring_to_px(meta, e, n, h)

    if not is_plan:
        sh_e = e + 0.55 * h
        sh_n = n - 0.32 * h
        sh_px = np.round(en_ring_to_px(meta, sh_e, sh_n, 0.0)).astype(np.int32)
        sx0, sy0 = max(0, int(sh_px[:, 0].min())), max(0, int(sh_px[:, 1].min()))
        sx1, sy1 = min(w, int(sh_px[:, 0].max()) + 1), min(H_img, int(sh_px[:, 1].max()) + 1)
        if sx1 > sx0 and sy1 > sy0:
            mask = np.zeros((sy1 - sy0, sx1 - sx0), dtype=np.uint8)
            cv2.fillPoly(mask, [sh_px - np.array([sx0, sy0], dtype=np.int32)], 255)
            roi = img[sy0:sy1, sx0:sx1]
            m = mask > 0
            roi[m] = (roi[m].astype(np.float32) * np.array([0.78, 0.72, 0.69], dtype=np.float32)).astype(np.uint8)

    if signed_area_2d(base_px) < 0:
        base_px = base_px[::-1]
        roof_px = roof_px[::-1]

    wall_lit = BP_GOLD_WALL_L if (is_plan and is_heritage) else (BP_WALL_L if is_plan else shade_bgr(wall_col, 0.94))
    wall_sh = BP_GOLD_WALL_R if (is_plan and is_heritage) else (BP_WALL_R if is_plan else shade_bgr(wall_col, 0.72))
    outline = BP_GOLD_LINE if (is_plan and is_heritage) else (BP_LINE if is_plan else shade_bgr(wall_col, 0.42))
    rf_col = BP_GOLD_ROOF if (is_plan and is_heritage) else (BP_ROOF if is_plan else roof_col)
    rf_line = outline if is_plan else shade_bgr(roof_col, 0.62)

    n_pts = len(base_px)
    b_int = np.round(base_px).astype(np.int32)
    r_int = np.round(roof_px).astype(np.int32)
    wall_h = h * meta["height_scale"]

    for i in range(n_pts - 1):
        x1, y1 = base_px[i]
        x2, y2 = base_px[i + 1]
        dx, dy = x2 - x1, y2 - y1
        if -dx <= 0.15:
            continue
        quad = np.array([b_int[i], b_int[i + 1], r_int[i + 1], r_int[i]], dtype=np.int32)
        is_left = dy < 0
        wcol = wall_lit if is_left else wall_sh
        cv2.fillPoly(img, [quad], wcol)
        cv2.polylines(img, [quad], True, outline, 1, cv2.LINE_AA)

        if not is_plan and wall_h >= 10:
            edge_len = math.hypot(dx, dy)
            if edge_len >= 8:
                floors = max(2, min(16, int(wall_h // 4.5)))
                cols = max(1, min(12, int(edge_len // 5.5)))
                win_col = hex_bgr("#b8d7eb") if is_tower else shade_bgr(wcol, 0.56)
                for fl in range(1, floors):
                    vf = fl / floors
                    for cl in range(1, cols + 1):
                        uf = (cl - 0.5) / cols
                        wx = int(round((1 - uf) * x1 + uf * x2))
                        wy = int(round((1 - uf) * y1 + uf * y2 - vf * wall_h))
                        if 1 <= wx < w - 2 and 1 <= wy < H_img - 2:
                            img[wy, wx] = win_col
                            if wall_h > 18:
                                img[wy, wx + 1] = win_col

    cv2.fillPoly(img, [r_int], rf_col)
    cv2.polylines(img, [r_int], True, rf_line, 1, cv2.LINE_AA)

    if not is_plan:
        rw_px = maxx - minx
        rh_px = maxy - miny
        if rw_px >= 14 and rh_px >= 9 and rng.random() < 0.55:
            rc = np.mean(r_int[:-1], axis=0).astype(np.int32)
            bw, bh = max(2, int(min(6, rw_px * 0.16))), max(2, int(min(4, rh_px * 0.16)))
            bx0, by0 = int(rc[0] - bw), int(rc[1] - bh)
            if 2 <= bx0 < w - 12 and 2 <= by0 < H_img - 12:
                box_pts = np.array([[bx0, by0], [bx0 + bw, by0], [bx0 + bw, by0 + bh], [bx0, by0 + bh]], dtype=np.int32)
                cv2.fillPoly(img, [box_pts], shade_bgr(roof_col, 1.12))
                cv2.polylines(img, [box_pts], True, shade_bgr(roof_col, 0.68), 1)


def draw_tree(art: np.ndarray, px: int, py: int, rad: int, rng: random.Random):
    h_img, w_img = art.shape[:2]
    if px < rad + 4 or px >= w_img - rad - 4 or py < rad + 6 or py >= h_img - rad - 4:
        return
    cv2.ellipse(art, (px + max(2, rad // 2), py + 1), (rad, max(2, rad // 2)), 0, 0, 360, hex_bgr("#7a8a63"), -1)
    c_dark = rng.choice([hex_bgr("#477537"), hex_bgr("#528240"), hex_bgr("#3e6a30")])
    c_lit = rng.choice([hex_bgr("#73ad54"), hex_bgr("#82bd60"), hex_bgr("#6ba14b")])
    cv2.circle(art, (px, py - max(2, rad // 2)), rad, c_dark, -1)
    cv2.circle(art, (px - max(1, rad // 3), py - max(2, rad // 2) - max(1, rad // 3)), max(1, int(rad * 0.72)), c_lit, -1)


def draw_landmarks(img: np.ndarray, is_plan: bool, meta: dict):
    # 1. Atal Foot Overbridge
    p1b = ll_to_px(meta, 72.5734, 23.0158, 0.0)
    p2b = ll_to_px(meta, 72.5770, 23.0152, 0.0)
    steps = 18
    kite_cols = [hex_bgr("#e63946"), hex_bgr("#f4a261"), hex_bgr("#e9c46a"), hex_bgr("#2a9d8f"), hex_bgr("#3a86ff")]
    if is_plan:
        cv2.line(img, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), BP_GOLD_ROOF, 8, cv2.LINE_AA)
    else:
        cv2.line(img, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#ebe5d8"), 13, cv2.LINE_AA)
        cv2.line(img, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#c7bcaa"), 7, cv2.LINE_AA)
    for i in range(steps):
        t0, t1 = i / steps, (i + 1) / steps
        ax, ay = int(p1b[0] * (1 - t0) + p2b[0] * t0), int(p1b[1] * (1 - t0) + p2b[1] * t0)
        bx, by = int(p1b[0] * (1 - t1) + p2b[0] * t1), int(p1b[1] * (1 - t1) + p2b[1] * t1)
        arch = int(18 * math.sin(math.pi * (t0 + t1) * 0.5) + 6)
        mx, my = (ax + bx) // 2, (ay + by) // 2 - arch
        tri = np.array([[ax, ay - 3], [bx, by - 3], [mx, my]], dtype=np.int32)
        if not is_plan:
            cv2.fillPoly(img, [tri], kite_cols[i % len(kite_cols)])
            cv2.polylines(img, [tri], True, hex_bgr("#f5f5f5"), 1, cv2.LINE_AA)
        else:
            cv2.polylines(img, [tri], True, BP_GOLD_LINE, 1, cv2.LINE_AA)

    # 2. Narendra Modi Stadium
    sx, sy = [int(v) for v in ll_to_px(meta, 72.5975, 23.0919)]
    if not is_plan:
        cv2.ellipse(img, (sx + 15, sy + 9), (175, 90), 0, 0, 360, hex_bgr("#8f8a7f"), -1)
        cv2.ellipse(img, (sx, sy - 9), (175, 90), 0, 0, 360, hex_bgr("#e7e4dc"), -1)
        cv2.ellipse(img, (sx, sy - 9), (175, 90), 0, 0, 360, hex_bgr("#a9a396"), 2)
        cv2.ellipse(img, (sx, sy - 6), (144, 72), 0, 0, 360, hex_bgr("#d96f32"), -1)
        cv2.ellipse(img, (sx, sy - 6), (122, 60), 0, 0, 360, hex_bgr("#2c6cb0"), -1)
        cv2.ellipse(img, (sx, sy - 3), (96, 48), 0, 0, 360, hex_bgr("#5fa849"), -1)
        cv2.ellipse(img, (sx, sy - 3), (50, 25), 0, 0, 360, hex_bgr("#ebe7d8"), 2)
        cv2.line(img, (sx - 15, sy - 3), (sx + 15, sy - 3), hex_bgr("#d8c298"), 4)
        cv2.ellipse(img, (sx, sy - 14), (164, 82), 0, 0, 360, hex_bgr("#faf8f2"), 9)
    else:
        cv2.ellipse(img, (sx, sy - 9), (172, 88), 0, 0, 360, BP_GOLD_LINE, 2)
        cv2.ellipse(img, (sx, sy - 6), (96, 48), 0, 0, 360, BP_LINE, 1)

    # 3. Kankaria Lake Nagina Wadi Pavilion
    kx, ky = [int(v) for v in ll_to_px(meta, 72.6012, 23.0063)]
    cx_end, cy_end = [int(v) for v in ll_to_px(meta, 72.6038, 23.0063)]
    if not is_plan:
        cv2.line(img, (kx, ky), (cx_end, cy_end), hex_bgr("#dfd2b8"), 9, cv2.LINE_AA)
        cv2.circle(img, (kx, ky), 28, hex_bgr("#cfc1a5"), -1)
        cv2.circle(img, (kx, ky), 22, hex_bgr("#74b357"), -1)
        cv2.circle(img, (kx, ky - 5), 11, hex_bgr("#edd5a4"), -1)
        cv2.circle(img, (kx, ky - 9), 6, hex_bgr("#f7e8c4"), -1)
    else:
        cv2.circle(img, (kx, ky), 25, BP_GOLD_LINE, 2)

    # 4. Jama Masjid domes
    jx, jy = [int(v) for v in ll_to_px(meta, 72.5811, 23.0270)]
    if not is_plan:
        for dx, dy, r in [(-22, -6, 8), (-6, -12, 9), (9, -9, 8), (0, 3, 6), (-15, 6, 6)]:
            cv2.circle(img, (jx + dx, jy + dy), r, hex_bgr("#e7cb92"), -1)
            cv2.circle(img, (jx + dx, jy + dy), r, hex_bgr("#9b7843"), 1)
    else:
        cv2.circle(img, (jx, jy - 6), 18, BP_GOLD_LINE, 1)

    # 5. Bhadra Fort bastions
    bx, by = [int(v) for v in ll_to_px(meta, 72.5800, 23.0260)]
    if not is_plan:
        for dx, dy in [(-24, -9), (22, -9), (-22, 12), (22, 12)]:
            cv2.circle(img, (bx + dx, by + dy), 8, hex_bgr("#d4a86e"), -1)
            cv2.circle(img, (bx + dx, by + dy), 8, hex_bgr("#7d582c"), 1)

    # 6. Airport Runway 05/23 markings
    r1 = ll_to_px(meta, 72.6213, 23.0630)
    r2 = ll_to_px(meta, 72.6485, 23.0902)
    if not is_plan:
        cv2.line(img, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#3e4047"), 34, cv2.LINE_AA)
        cv2.line(img, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#eae6dc"), 1, cv2.LINE_AA)
        for k in range(1, 36):
            t = k / 36.0
            x = int(r1[0] * (1 - t) + r2[0] * t)
            y = int(r1[1] * (1 - t) + r2[1] * t)
            x2 = int(r1[0] * (1 - t - 0.012) + r2[0] * (t + 0.012))
            y2 = int(r1[1] * (1 - t - 0.012) + r2[1] * (t + 0.012))
            cv2.line(img, (x, y), (x2, y2), hex_bgr("#ffffff"), 3)
    else:
        cv2.line(img, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), BP_LINE, 16, cv2.LINE_AA)


def render_layer(is_plan: bool, meta: dict, landuse: list, water: list, roads: list, rails: list, buildings: list) -> np.ndarray:
    W, H = meta["width"], meta["height"]
    label = "amdavad_plan" if is_plan else "amdavad_art"
    print(f"Allocating & rendering {label} ({W}x{H})...")

    if is_plan:
        img = np.full((H, W, 3), BP_BG, dtype=np.uint8)
        for gx in range(0, W, 512):
            cv2.line(img, (gx, 0), (gx, H), BP_GRID, 1)
        for gy in range(0, H, 512):
            cv2.line(img, (0, gy), (W, gy), BP_GRID, 1)
    else:
        img = np.full((H, W, 3), GROUND_BASE, dtype=np.uint8)
        rng_np = np.random.default_rng(42)
        noise = rng_np.integers(-4, 5, size=(H, W, 1), dtype=np.int16)
        img = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)

    wc_e, wc_n = project_ring_en(WALLED_CITY_LONLAT)
    wc_px = np.round(en_ring_to_px(meta, wc_e, wc_n)).astype(np.int32)
    if is_plan:
        cv2.polylines(img, [wc_px], True, BP_GOLD_WALL_R, 3, cv2.LINE_AA)
    else:
        cv2.fillPoly(img, [wc_px], WALLED_GROUND)

    # Landuse
    park_polygons = []
    for lu in landuse:
        kind = lu["kind"]
        e, n = project_ring_en(lu["pts"])
        pts = np.round(en_ring_to_px(meta, e, n)).astype(np.int32)
        if lu.get("linear"):
            w_m = 22 if kind == "runway" else 10
            col = BP_ROAD_MAJOR if is_plan else LAND_ART.get(kind, ASPHALT_MAJOR)
            cv2.polylines(img, [pts], False, col, max(3, int(w_m * meta["scale"])), cv2.LINE_AA)
            continue
        col = LAND_ART.get(kind)
        if col is not None and len(pts) >= 3:
            c_draw = (BP_PARK if kind in {"park", "garden", "wood", "forest", "pitch", "stadium"} else BP_LAND) if is_plan else col
            cv2.fillPoly(img, [pts], c_draw)
            for hole in lu.get("holes", []):
                he, hn = project_ring_en(hole)
                cv2.fillPoly(img, [np.round(en_ring_to_px(meta, he, hn)).astype(np.int32)], BP_BG if is_plan else GROUND_BASE)
            if not is_plan and kind in {"park", "garden", "wood", "forest", "university", "college"}:
                park_polygons.append(pts)

    # Water
    water_polys = []
    for wt in water:
        e, n = project_ring_en(wt["pts"])
        pts = np.round(en_ring_to_px(meta, e, n)).astype(np.int32)
        if wt.get("closed") and len(pts) >= 3:
            water_polys.append((pts, wt.get("holes", []), wt.get("name", "")))
        else:
            thick = max(5, int(14 * meta["scale"])) if wt.get("kind") == "river" else 4
            cv2.polylines(img, [pts], False, BP_WATER if is_plan else WATER_MID, thick, cv2.LINE_AA)

    for pts, holes, name in water_polys:
        if not is_plan and ("sabarmati" in name.lower() or len(pts) > 30):
            cv2.polylines(img, [pts], True, RIVERFRONT_WALK, 24, cv2.LINE_AA)
            cv2.polylines(img, [pts], True, RIVERFRONT_STONE, 12, cv2.LINE_AA)
        cv2.fillPoly(img, [pts], BP_WATER if is_plan else WATER_SHALLOW)
        cv2.polylines(img, [pts], True, BP_WATER_EDGE if is_plan else WATER_EDGE, 3, cv2.LINE_AA)
        for hole in holes:
            he, hn = project_ring_en(hole)
            cv2.fillPoly(img, [np.round(en_ring_to_px(meta, he, hn)).astype(np.int32)], BP_BG if is_plan else GROUND_BASE)

    if not is_plan:
        water_mask = np.all(img == np.array(WATER_SHALLOW, dtype=np.uint8), axis=2)
        ys_w, xs_w = np.where(water_mask[::16, ::32])
        for yy, xx in zip(ys_w * 16, xs_w * 32):
            if (yy + xx) % 5 == 0 and xx + 14 < W:
                img[yy, xx:xx + 10] = hex_bgr("#95d4ea")
            elif (yy * 3 + xx) % 7 == 0 and xx + 16 < W:
                img[yy, xx:xx + 12] = WATER_MID

    # Roads
    road_order = {"service": 0, "pedestrian": 1, "living_street": 1, "residential": 2, "unclassified": 2,
                  "tertiary_link": 3, "tertiary": 4, "secondary_link": 4, "secondary": 5,
                  "primary_link": 5, "primary": 6, "trunk_link": 6, "trunk": 7, "motorway_link": 7, "motorway": 8}
    major_roads_drawn = []
    non_bridge = [r for r in roads if not r.get("bridge")]
    bridges = [r for r in roads if r.get("bridge")]
    for pass_roads in (non_bridge, bridges):
        pass_roads.sort(key=lambda r: road_order.get(r["hw"], 0))
        for r in pass_roads:
            hw = r["hw"]
            e, n = project_ring_en(r["pts"])
            pts = np.round(en_ring_to_px(meta, e, n, 1.5 if r.get("bridge") else 0.0)).astype(np.int32)
            if hw in PATH_W:
                if not is_plan:
                    cv2.polylines(img, [pts], False, PATH_COL, max(1, int(PATH_W[hw] * meta["scale"])), cv2.LINE_AA)
                continue
            w_m = ROAD_W.get(hw, 5.0)
            px_w = max(2, int(round(w_m * meta["scale"])))
            is_maj = hw in {"motorway", "trunk", "primary", "secondary"}
            if not is_plan:
                if r.get("bridge"):
                    cv2.polylines(img, [pts], False, BRIDGE_PARAPET, px_w + 5, cv2.LINE_AA)
                elif px_w >= 4:
                    cv2.polylines(img, [pts], False, SIDEWALK_COL, px_w + 3, cv2.LINE_AA)
                cv2.polylines(img, [pts], False, ASPHALT_MAJOR if is_maj else ASPHALT_MINOR, px_w, cv2.LINE_AA)
                if hw in {"motorway", "trunk", "primary"}:
                    major_roads_drawn.append(pts)
            else:
                cv2.polylines(img, [pts], False, BP_ROAD_MAJOR if is_maj else BP_ROAD_MINOR, max(1, px_w - 1), cv2.LINE_AA)

    if not is_plan:
        for pts in major_roads_drawn:
            for i in range(len(pts) - 1):
                p1, p2 = pts[i], pts[i + 1]
                dist = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
                if dist < 14:
                    continue
                steps = int(dist // 20)
                for s in range(steps):
                    t0_s = (s * 20) / dist
                    t1_s = min(1.0, (s * 20 + 9) / dist)
                    a = (int(p1[0] * (1 - t0_s) + p2[0] * t0_s), int(p1[1] * (1 - t0_s) + p2[1] * t0_s))
                    b = (int(p1[0] * (1 - t1_s) + p2[0] * t1_s), int(p1[1] * (1 - t1_s) + p2[1] * t1_s))
                    cv2.line(img, a, b, MARK_COL, 1, cv2.LINE_AA)

    # Rails
    for rl in rails:
        if rl.get("tunnel"):
            continue
        e, n = project_ring_en(rl["pts"])
        pts = np.round(en_ring_to_px(meta, e, n, 0.5 if rl.get("bridge") else 0.0)).astype(np.int32)
        if is_plan:
            cv2.polylines(img, [pts], False, BP_LINE, 2, cv2.LINE_AA)
        else:
            col = hex_bgr("#547aa5") if rl["rw"] == "subway" else hex_bgr("#7d766b")
            cv2.polylines(img, [pts], False, col, 6, cv2.LINE_AA)
            cv2.polylines(img, [pts], False, hex_bgr("#a7adb3"), 2, cv2.LINE_AA)

    # Buildings
    print(f"Extruding {len(buildings)} buildings onto {label}...")
    for idx, (_, bid, e, n, h, tags, in_w, lon, lat) in enumerate(buildings):
        if idx % 50000 == 0 and idx > 0:
            print(f"  {label}: {idx}/{len(buildings)}...")
        rng = rng_for(bid)
        btype = tags.get("building", "")
        is_heritage = bool(
            tags.get("historic")
            or tags.get("amenity") == "place_of_worship"
            or btype in {"mosque", "temple", "church"}
        )
        in_iima = IIMA_BBOX[0] <= lon <= IIMA_BBOX[2] and IIMA_BBOX[1] <= lat <= IIMA_BBOX[3]
        is_tower = h >= 18.0 and not in_w and not is_heritage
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

        draw_iso_building_single(img, is_plan, meta, e, n, h, wall_c, roof_c, is_heritage or in_w, is_tower, rng)

    draw_landmarks(img, is_plan, meta)

    if not is_plan:
        print("Planting pixel canopy trees...")
        tree_rng = random.Random(1411)
        for poly in park_polygons:
            x0, y0 = poly.min(axis=0)
            x1, y1 = poly.max(axis=0)
            area = (x1 - x0) * (y1 - y0)
            n_trees = min(80, max(2, int(area // 1800)))
            for _ in range(n_trees):
                tx = tree_rng.randint(int(x0), max(int(x0), int(x1)))
                ty = tree_rng.randint(int(y0), max(int(y0), int(y1)))
                if cv2.pointPolygonTest(poly.astype(np.float32), (float(tx), float(ty)), False) >= 0:
                    draw_tree(img, tx, ty, tree_rng.randint(4, 7), tree_rng)

        for pts in major_roads_drawn:
            for i in range(len(pts) - 1):
                p1, p2 = pts[i], pts[i + 1]
                dx, dy = float(p2[0] - p1[0]), float(p2[1] - p1[1])
                dist = math.hypot(dx, dy)
                if dist < 36:
                    continue
                nx, ny = -dy / dist, dx / dist
                n_t = min(16, int(dist // 60))
                for k in range(1, n_t + 1):
                    t = k / (n_t + 1)
                    side = 1 if (k % 2 == 0) else -1
                    tx = int(p1[0] + dx * t + nx * side * 13)
                    ty = int(p1[1] + dy * t + ny * side * 13)
                    if 12 <= tx < W - 12 and 12 <= ty < H - 12:
                        b, g, r = [int(v) for v in img[ty, tx]]
                        if r > 175 and g > 165 and b > 140:
                            draw_tree(img, tx, ty, tree_rng.randint(3, 5), tree_rng)

    return img


def main():
    t0 = time.time()
    meta = compute_meta()
    W, H = meta["width"], meta["height"]
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)
    save_meta(meta, OUT_DIR / "meta.json")

    landuse = sorted(json.load(open(OSM_DIR / "landuse.json")), key=lambda item: LAND_ORDER.get(item["kind"], 0))
    water = json.load(open(OSM_DIR / "water.json"))
    roads = json.load(open(OSM_DIR / "roads.json"))
    rails = json.load(open(OSM_DIR / "rails.json"))
    buildings = load_merged_buildings(meta)

    art = render_layer(False, meta, landuse, water, roads, rails, buildings)
    print("Saving amdavad_art.png...")
    Image.fromarray(cv2.cvtColor(art, cv2.COLOR_BGR2RGB)).save(OUT_DIR / "amdavad_art.png", compress_level=4)

    qa_spots = {
        "walled_city_v2": (72.5811, 23.0265),
        "west_amdavad_v2": (72.5364, 23.0329),
        "riverfront_v2": (72.5752, 23.0155),
        "airport_v2": (72.6347, 23.0772),
    }
    for name, (qlon, qlat) in qa_spots.items():
        qx, qy = [int(v) for v in ll_to_px(meta, qlon, qlat)]
        cw, ch = 1400, 900
        x0 = max(0, min(W - cw, qx - cw // 2))
        y0 = max(0, min(H - ch, qy - ch // 2))
        crop_art = cv2.cvtColor(art[y0:y0 + ch, x0:x0 + cw], cv2.COLOR_BGR2RGB)
        Image.fromarray(crop_art).save(QA_DIR / f"{name}.png")
    del art

    plan = render_layer(True, meta, landuse, water, roads, rails, buildings)
    print("Saving amdavad_plan.png...")
    Image.fromarray(cv2.cvtColor(plan, cv2.COLOR_BGR2RGB)).save(OUT_DIR / "amdavad_plan.png", compress_level=4)
    del plan

    print(f"Finished 32K rendering in {time.time() - t0:.1f}s!")


if __name__ == "__main__":
    main()
