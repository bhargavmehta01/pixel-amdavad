"""Render Pixel Amdavad dual isometric layers (amdavad_art + amdavad_plan) from OSM extracts.

Outputs:
  - ../out/amdavad_art.png   (20480 x 10240 RGB)
  - ../out/amdavad_plan.png  (20480 x 10240 RGB)
  - ../out/meta.json
  - ../.cache/qa/*.png       (4 inspection crops for visual verification)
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
from PIL import Image

from proj import DEFAULT_BBOX, UTM, compute_meta, en_to_px, ll_to_px, save_meta

ROOT = Path(__file__).resolve().parent.parent
OSM_DIR = ROOT / ".cache" / "osm"
OUT_DIR = ROOT / "out"
QA_DIR = ROOT / ".cache" / "qa"

# Walled City approximate polygon (lon, lat) for warm heritage district tinting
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
ASHRAM_ROAD_BBOX = (72.565, 23.018, 72.575, 23.052)


def hex_bgr(s: str) -> tuple[int, int, int]:
    """Convert #RRGGBB to OpenCV BGR tuple."""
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


# Palettes (BGR for OpenCV)
GROUND_BASE = hex_bgr("#dfd7c6")
WALLED_GROUND = hex_bgr("#d6c4aa")
WATER_DEEP = hex_bgr("#4795b8")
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

# Building palettes
OLD_CITY_WALLS = [("#f0dec4", 5), ("#e8c298", 5), ("#dc9a74", 4), ("#ca7858", 3), ("#e7cf98", 3), ("#d3e0cd", 2), ("#c8d9e6", 1)]
OLD_CITY_ROOFS = [("#bd6b4b", 4), ("#b35e40", 3), ("#c8b79f", 3), ("#d39e74", 2), ("#a89d8e", 2)]
WEST_WALLS = [("#f3ebdb", 6), ("#efe2c8", 4), ("#e5d6bd", 4), ("#d8e2d6", 2), ("#cddbe6", 2), ("#f0cdb9", 2)]
WEST_ROOFS = [("#c7bfb1", 5), ("#b8b0a3", 4), ("#d7d0c4", 3), ("#e6e2da", 2), ("#b99a80", 2)]
TOWER_WALLS = [("#3d5064", 4), ("#4c6278", 3), ("#dad6ce", 3), ("#2f3e4e", 2), ("#5b7388", 2)]
TOWER_ROOFS = [("#b2b7be", 4), ("#9ca3ac", 3), ("#c9cdd2", 3)]
HERITAGE_SANDSTONE = (hex_bgr("#d8b67b"), hex_bgr("#e7ca94"))
BRICK_IIMA = (hex_bgr("#b4583f"), hex_bgr("#c76b4f"))

# Blueprint palette (BGR)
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


def project_ring_en(pts: list[list[float]]) -> tuple[np.ndarray, np.ndarray]:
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
    h_str = tags.get("height", "")
    if h_str:
        try:
            val = float("".join(ch for ch in str(h_str) if ch.isdigit() or ch == "."))
            if 2.0 <= val <= 160.0:
                return val
        except ValueError:
            pass
    lvl_str = tags.get("building:levels", "")
    if lvl_str:
        try:
            lvls = float("".join(ch for ch in str(lvl_str) if ch.isdigit() or ch == "."))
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
        return 7.5 if area_m2 < 120 else 9.5
    if area_m2 > 1400:
        return 14.0
    if area_m2 > 450:
        return 10.5
    return 7.2


def signed_area_2d(pts: np.ndarray) -> float:
    x = pts[:, 0]
    y = pts[:, 1]
    return float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def draw_iso_building(
    art: np.ndarray,
    plan: np.ndarray,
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
    # Cast directional shadow on art layer
    sh_e = e + 0.55 * h
    sh_n = n - 0.32 * h
    sh_px = np.round(en_ring_to_px(meta, sh_e, sh_n, 0.0)).astype(np.int32)
    sx0, sy0 = max(0, int(sh_px[:, 0].min())), max(0, int(sh_px[:, 1].min()))
    sx1, sy1 = min(w, int(sh_px[:, 0].max()) + 1), min(H_img, int(sh_px[:, 1].max()) + 1)
    if sx1 > sx0 and sy1 > sy0:
        mask = np.zeros((sy1 - sy0, sx1 - sx0), dtype=np.uint8)
        cv2.fillPoly(mask, [sh_px - np.array([sx0, sy0], dtype=np.int32)], 255)
        roi = art[sy0:sy1, sx0:sx1]
        m = mask > 0
        roi[m] = (roi[m].astype(np.float32) * np.array([0.78, 0.72, 0.69], dtype=np.float32)).astype(np.uint8)

    # Ensure clockwise orientation in screen coords (area2 > 0)
    if signed_area_2d(base_px) < 0:
        base_px = base_px[::-1]
        roof_px = roof_px[::-1]

    wall_lit = shade_bgr(wall_col, 0.94)
    wall_sh = shade_bgr(wall_col, 0.72)
    outline = shade_bgr(wall_col, 0.42)

    bp_wl = BP_GOLD_WALL_L if is_heritage else BP_WALL_L
    bp_wr = BP_GOLD_WALL_R if is_heritage else BP_WALL_R
    bp_rf = BP_GOLD_ROOF if is_heritage else BP_ROOF
    bp_ln = BP_GOLD_LINE if is_heritage else BP_LINE

    n_pts = len(base_px)
    b_int = np.round(base_px).astype(np.int32)
    r_int = np.round(roof_px).astype(np.int32)

    # Front-facing wall quads
    for i in range(n_pts - 1):
        x1, y1 = base_px[i]
        x2, y2 = base_px[i + 1]
        dx, dy = x2 - x1, y2 - y1
        if -dx <= 0.15:  # back-facing (ny <= 0)
            continue
        quad = np.array([b_int[i], b_int[i + 1], r_int[i + 1], r_int[i]], dtype=np.int32)
        is_left = dy < 0
        wcol = wall_lit if is_left else wall_sh
        cv2.fillPoly(art, [quad], wcol)
        cv2.polylines(art, [quad], True, outline, 1, cv2.LINE_AA)

        cv2.fillPoly(plan, [quad], bp_wl if is_left else bp_wr)
        cv2.polylines(plan, [quad], True, bp_ln, 1, cv2.LINE_AA)

        # Window pixel grid on tall buildings
        edge_len = math.hypot(dx, dy)
        wall_h = h * meta["height_scale"]
        if wall_h >= 9 and edge_len >= 8:
            floors = max(2, min(14, int(wall_h // 4)))
            cols = max(1, min(10, int(edge_len // 5)))
            win_col = hex_bgr("#b8d7eb") if is_tower else shade_bgr(wcol, 0.56)
            for fl in range(1, floors):
                vf = fl / floors
                for cl in range(1, cols + 1):
                    uf = (cl - 0.5) / cols
                    wx = int(round((1 - uf) * x1 + uf * x2))
                    wy = int(round((1 - uf) * y1 + uf * y2 - vf * wall_h))
                    if 1 <= wx < w - 1 and 1 <= wy < H_img - 1:
                        art[wy, wx] = win_col
                        if wall_h > 16:
                            art[wy, wx + 1] = win_col

    # Roof polygon
    cv2.fillPoly(art, [r_int], roof_col)
    cv2.polylines(art, [r_int], True, shade_bgr(roof_col, 0.62), 1, cv2.LINE_AA)

    cv2.fillPoly(plan, [r_int], bp_rf)
    cv2.polylines(plan, [r_int], True, bp_ln, 1, cv2.LINE_AA)

    # Rooftop water tank / AC box detail on mid/large flat roofs
    rw_px = maxx - minx
    rh_px = maxy - miny
    if rw_px >= 12 and rh_px >= 8 and rng.random() < 0.55:
        rc = np.mean(r_int[:-1], axis=0).astype(np.int32)
        bw, bh = max(2, int(min(5, rw_px * 0.16))), max(2, int(min(3, rh_px * 0.16)))
        bx0, by0 = int(rc[0] - bw), int(rc[1] - bh)
        if 2 <= bx0 < w - 10 and 2 <= by0 < H_img - 10:
            box_pts = np.array([[bx0, by0], [bx0 + bw, by0], [bx0 + bw, by0 + bh], [bx0, by0 + bh]], dtype=np.int32)
            cv2.fillPoly(art, [box_pts], shade_bgr(roof_col, 1.12))
            cv2.polylines(art, [box_pts], True, shade_bgr(roof_col, 0.68), 1)


def draw_tree(art: np.ndarray, px: int, py: int, rad: int, rng: random.Random):
    h_img, w_img = art.shape[:2]
    if px < rad + 4 or px >= w_img - rad - 4 or py < rad + 6 or py >= h_img - rad - 4:
        return
    # Shadow
    cv2.ellipse(art, (px + max(2, rad // 2), py + 1), (rad, max(2, rad // 2)), 0, 0, 360, hex_bgr("#7a8a63"), -1)
    # Canopy base
    c_dark = rng.choice([hex_bgr("#477537"), hex_bgr("#528240"), hex_bgr("#3e6a30")])
    c_lit = rng.choice([hex_bgr("#73ad54"), hex_bgr("#82bd60"), hex_bgr("#6ba14b")])
    cv2.circle(art, (px, py - max(2, rad // 2)), rad, c_dark, -1)
    cv2.circle(art, (px - max(1, rad // 3), py - max(2, rad // 2) - max(1, rad // 3)), max(1, int(rad * 0.72)), c_lit, -1)


def draw_landmarks(art: np.ndarray, plan: np.ndarray, meta: dict):
    """Draw unmistakable hand-crafted isometric pixel-art landmarks at exact geo coordinates."""

    # 1. Atal Foot Overbridge (colorful triangular/diamond truss spanning Sabarmati)
    p1 = ll_to_px(meta, 72.5734, 23.0158, 4.0)
    p2 = ll_to_px(meta, 72.5770, 23.0152, 4.0)
    p1b = ll_to_px(meta, 72.5734, 23.0158, 0.0)
    p2b = ll_to_px(meta, 72.5770, 23.0152, 0.0)
    steps = 16
    kite_cols = [hex_bgr("#e63946"), hex_bgr("#f4a261"), hex_bgr("#e9c46a"), hex_bgr("#2a9d8f"), hex_bgr("#3a86ff")]
    # Deck
    cv2.line(art, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#ebe5d8"), 9, cv2.LINE_AA)
    cv2.line(art, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), hex_bgr("#c7bcaa"), 5, cv2.LINE_AA)
    cv2.line(plan, (int(p1b[0]), int(p1b[1])), (int(p2b[0]), int(p2b[1])), BP_GOLD_ROOF, 6, cv2.LINE_AA)
    # Colored kite truss ribs
    for i in range(steps):
        t0, t1 = i / steps, (i + 1) / steps
        ax = int(p1b[0] * (1 - t0) + p2b[0] * t0)
        ay = int(p1b[1] * (1 - t0) + p2b[1] * t0)
        bx = int(p1b[0] * (1 - t1) + p2b[0] * t1)
        by = int(p1b[1] * (1 - t1) + p2b[1] * t1)
        arch = int(12 * math.sin(math.pi * (t0 + t1) * 0.5) + 4)
        mx, my = (ax + bx) // 2, (ay + by) // 2 - arch
        tri = np.array([[ax, ay - 2], [bx, by - 2], [mx, my]], dtype=np.int32)
        cv2.fillPoly(art, [tri], kite_cols[i % len(kite_cols)])
        cv2.polylines(art, [tri], True, hex_bgr("#f5f5f5"), 1, cv2.LINE_AA)
        cv2.polylines(plan, [tri], True, BP_GOLD_LINE, 1, cv2.LINE_AA)

    # 2. Narendra Modi Stadium (Motera)
    sx, sy = [int(v) for v in ll_to_px(meta, 72.5975, 23.0919)]
    # Outer white canopy & shadow
    cv2.ellipse(art, (sx + 10, sy + 6), (112, 58), 0, 0, 360, hex_bgr("#8f8a7f"), -1)
    cv2.ellipse(art, (sx, sy - 6), (112, 58), 0, 0, 360, hex_bgr("#e7e4dc"), -1)
    cv2.ellipse(art, (sx, sy - 6), (112, 58), 0, 0, 360, hex_bgr("#a9a396"), 2)
    # Saffron & Blue seating bowl
    cv2.ellipse(art, (sx, sy - 4), (92, 46), 0, 0, 360, hex_bgr("#d96f32"), -1)
    cv2.ellipse(art, (sx, sy - 4), (78, 39), 0, 0, 360, hex_bgr("#2c6cb0"), -1)
    # Emerald pitch
    cv2.ellipse(art, (sx, sy - 2), (62, 31), 0, 0, 360, hex_bgr("#5fa849"), -1)
    cv2.ellipse(art, (sx, sy - 2), (32, 16), 0, 0, 360, hex_bgr("#ebe7d8"), 1)
    cv2.line(art, (sx - 10, sy - 2), (sx + 10, sy - 2), hex_bgr("#d8c298"), 3)
    # Canopy ring rim
    cv2.ellipse(art, (sx, sy - 10), (105, 53), 0, 0, 360, hex_bgr("#faf8f2"), 6)
    cv2.ellipse(plan, (sx, sy - 6), (110, 56), 0, 0, 360, BP_GOLD_LINE, 2)
    cv2.ellipse(plan, (sx, sy - 4), (62, 31), 0, 0, 360, BP_LINE, 1)

    # 3. Kankaria Lake Nagina Wadi Pavilion & Causeway
    kx, ky = [int(v) for v in ll_to_px(meta, 72.6012, 23.0063)]
    # Causeway from eastern shore
    cx_end, cy_end = [int(v) for v in ll_to_px(meta, 72.6038, 23.0063)]
    cv2.line(art, (kx, ky), (cx_end, cy_end), hex_bgr("#dfd2b8"), 6, cv2.LINE_AA)
    cv2.circle(art, (kx, ky), 18, hex_bgr("#cfc1a5"), -1)
    cv2.circle(art, (kx, ky), 14, hex_bgr("#74b357"), -1)
    cv2.circle(art, (kx, ky - 3), 7, hex_bgr("#edd5a4"), -1)
    cv2.circle(art, (kx, ky - 6), 4, hex_bgr("#f7e8c4"), -1)
    cv2.circle(plan, (kx, ky), 16, BP_GOLD_LINE, 2)

    # 4. Jama Masjid sandstone domes & courtyard accent
    jx, jy = [int(v) for v in ll_to_px(meta, 72.5811, 23.0270)]
    for dx, dy, r in [(-14, -4, 5), (-4, -8, 6), (6, -6, 5), (0, 2, 4), (-10, 4, 4)]:
        cv2.circle(art, (jx + dx, jy + dy), r, hex_bgr("#e7cb92"), -1)
        cv2.circle(art, (jx + dx, jy + dy), r, hex_bgr("#9b7843"), 1)
    cv2.circle(plan, (jx, jy - 4), 12, BP_GOLD_LINE, 1)

    # 5. Bhadra Fort & Teen Darwaja sandstone bastions
    bx, by = [int(v) for v in ll_to_px(meta, 72.5800, 23.0260)]
    for dx, dy in [(-16, -6), (14, -6), (-14, 8), (14, 8)]:
        cv2.circle(art, (bx + dx, by + dy), 5, hex_bgr("#d4a86e"), -1)
        cv2.circle(art, (bx + dx, by + dy), 5, hex_bgr("#7d582c"), 1)

    # 6. Airport Runway 05/23 markings
    r1 = ll_to_px(meta, 72.6213, 23.0630)
    r2 = ll_to_px(meta, 72.6485, 23.0902)
    cv2.line(art, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#3e4047"), 22, cv2.LINE_AA)
    cv2.line(art, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), hex_bgr("#eae6dc"), 1, cv2.LINE_AA)
    for k in range(1, 28):
        t = k / 28.0
        x = int(r1[0] * (1 - t) + r2[0] * t)
        y = int(r1[1] * (1 - t) + r2[1] * t)
        x2 = int(r1[0] * (1 - t - 0.015) + r2[0] * (t + 0.015))
        y2 = int(r1[1] * (1 - t - 0.015) + r2[1] * (t + 0.015))
        cv2.line(art, (x, y), (x2, y2), hex_bgr("#ffffff"), 2)
    cv2.line(plan, (int(r1[0]), int(r1[1])), (int(r2[0]), int(r2[1])), BP_LINE, 10, cv2.LINE_AA)


def main():
    t0 = time.time()
    meta = compute_meta()
    W, H = meta["width"], meta["height"]
    print(f"Rendering Pixel Amdavad ({W}x{H})...")

    # Allocate base canvases
    art = np.full((H, W, 3), GROUND_BASE, dtype=np.uint8)
    # Subtle deterministic pixel grain
    rng_np = np.random.default_rng(42)
    noise = rng_np.integers(-4, 5, size=(H, W, 1), dtype=np.int16)
    art = np.clip(art.astype(np.int16) + noise, 0, 255).astype(np.uint8)

    plan = np.full((H, W, 3), BP_BG, dtype=np.uint8)
    # Subtle isometric blueprint grid lines
    for gx in range(0, W, 256):
        cv2.line(plan, (gx, 0), (gx, H), BP_GRID, 1)
    for gy in range(0, H, 256):
        cv2.line(plan, (0, gy), (W, gy), BP_GRID, 1)

    # Tint Walled City district floor
    wc_e, wc_n = project_ring_en(WALLED_CITY_LONLAT)
    wc_px = np.round(en_ring_to_px(meta, wc_e, wc_n)).astype(np.int32)
    cv2.fillPoly(art, [wc_px], WALLED_GROUND)
    cv2.polylines(plan, [wc_px], True, BP_GOLD_WALL_R, 2, cv2.LINE_AA)

    # Load OSM layers
    print("Loading OSM JSON caches...")
    landuse = json.load(open(OSM_DIR / "landuse.json"))
    water = json.load(open(OSM_DIR / "water.json"))
    roads = json.load(open(OSM_DIR / "roads.json"))
    rails = json.load(open(OSM_DIR / "rails.json"))
    buildings = json.load(open(OSM_DIR / "buildings.json"))

    # 1. Landuse
    print(f"Drawing {len(landuse)} landuse features...")
    landuse.sort(key=lambda item: LAND_ORDER.get(item["kind"], 0))
    park_polygons = []
    for lu in landuse:
        kind = lu["kind"]
        e, n = project_ring_en(lu["pts"])
        pts = np.round(en_ring_to_px(meta, e, n)).astype(np.int32)
        if lu.get("linear"):
            w_m = 22 if kind == "runway" else 10
            cv2.polylines(art, [pts], False, LAND_ART.get(kind, ASPHALT_MAJOR), max(3, int(w_m * meta["scale"])), cv2.LINE_AA)
            cv2.polylines(plan, [pts], False, BP_ROAD_MAJOR, max(2, int(w_m * meta["scale"] * 0.7)), cv2.LINE_AA)
            continue
        col = LAND_ART.get(kind)
        if col is not None and len(pts) >= 3:
            cv2.fillPoly(art, [pts], col)
            for hole in lu.get("holes", []):
                he, hn = project_ring_en(hole)
                cv2.fillPoly(art, [np.round(en_ring_to_px(meta, he, hn)).astype(np.int32)], GROUND_BASE)
            bp_c = BP_PARK if kind in {"park", "garden", "wood", "forest", "pitch", "stadium"} else BP_LAND
            cv2.fillPoly(plan, [pts], bp_c)
            if kind in {"park", "garden", "wood", "forest", "university", "college"}:
                park_polygons.append(pts)

    # 2. Water (Sabarmati Riverfront stone border -> shallow rim -> deep water -> shimmer)
    print(f"Drawing {len(water)} water features...")
    water_polys = []
    for wt in water:
        e, n = project_ring_en(wt["pts"])
        pts = np.round(en_ring_to_px(meta, e, n)).astype(np.int32)
        if wt.get("closed") and len(pts) >= 3:
            water_polys.append((pts, wt.get("holes", []), wt.get("name", "")))
        else:
            thick = max(4, int(14 * meta["scale"])) if wt.get("kind") == "river" else 3
            cv2.polylines(art, [pts], False, WATER_MID, thick, cv2.LINE_AA)
            cv2.polylines(plan, [pts], False, BP_WATER, thick, cv2.LINE_AA)

    for pts, holes, name in water_polys:
        # Sabarmati promenade embankment rim
        if "sabarmati" in name.lower() or len(pts) > 30:
            cv2.polylines(art, [pts], True, RIVERFRONT_WALK, 16, cv2.LINE_AA)
            cv2.polylines(art, [pts], True, RIVERFRONT_STONE, 8, cv2.LINE_AA)
        cv2.polylines(art, [pts], True, WATER_EDGE, 4, cv2.LINE_AA)
        cv2.fillPoly(art, [pts], WATER_SHALLOW)
        cv2.polylines(art, [pts], True, WATER_EDGE, 2, cv2.LINE_AA)
        cv2.fillPoly(plan, [pts], BP_WATER)
        cv2.polylines(plan, [pts], True, BP_WATER_EDGE, 2, cv2.LINE_AA)
        for hole in holes:
            he, hn = project_ring_en(hole)
            hpts = np.round(en_ring_to_px(meta, he, hn)).astype(np.int32)
            cv2.fillPoly(art, [hpts], GROUND_BASE)
            cv2.fillPoly(plan, [hpts], BP_BG)

    # Water pixel shimmer dashes inside water pixels
    water_mask = np.all(art == np.array(WATER_SHALLOW, dtype=np.uint8), axis=2)
    ys_w, xs_w = np.where(water_mask[::12, ::24])
    for yy, xx in zip(ys_w * 12, xs_w * 24):
        if (yy + xx) % 5 == 0 and xx + 10 < W:
            art[yy, xx:xx + 7] = hex_bgr("#95d4ea")
        elif (yy * 3 + xx) % 7 == 0 and xx + 12 < W:
            art[yy, xx:xx + 9] = WATER_MID

    # 3. Paths & Roads
    print(f"Drawing {len(roads)} roads...")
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
                cv2.polylines(art, [pts], False, PATH_COL, max(1, int(PATH_W[hw] * meta["scale"])), cv2.LINE_AA)
                continue
            w_m = ROAD_W.get(hw, 5.0)
            px_w = max(2, int(round(w_m * meta["scale"])))
            is_maj = hw in {"motorway", "trunk", "primary", "secondary"}
            if r.get("bridge"):
                cv2.polylines(art, [pts], False, BRIDGE_PARAPET, px_w + 4, cv2.LINE_AA)
            elif px_w >= 4:
                cv2.polylines(art, [pts], False, SIDEWALK_COL, px_w + 2, cv2.LINE_AA)
            cv2.polylines(art, [pts], False, ASPHALT_MAJOR if is_maj else ASPHALT_MINOR, px_w, cv2.LINE_AA)
            cv2.polylines(plan, [pts], False, BP_ROAD_MAJOR if is_maj else BP_ROAD_MINOR, max(1, px_w - 1), cv2.LINE_AA)
            if is_maj and hw in {"motorway", "trunk", "primary"}:
                major_roads_drawn.append(pts)

    # Dashed center markings on major roads
    for pts in major_roads_drawn:
        for i in range(len(pts) - 1):
            p1, p2 = pts[i], pts[i + 1]
            dist = float(np.hypot(p2[0] - p1[0], p2[1] - p1[1]))
            if dist < 10:
                continue
            steps = int(dist // 14)
            for s in range(steps):
                t0_s = (s * 14) / dist
                t1_s = min(1.0, (s * 14 + 6) / dist)
                a = (int(p1[0] * (1 - t0_s) + p2[0] * t0_s), int(p1[1] * (1 - t0_s) + p2[1] * t0_s))
                b = (int(p1[0] * (1 - t1_s) + p2[0] * t1_s), int(p1[1] * (1 - t1_s) + p2[1] * t1_s))
                cv2.line(art, a, b, MARK_COL, 1, cv2.LINE_AA)

    # 4. Rails
    print(f"Drawing {len(rails)} railway segments...")
    for rl in rails:
        if rl.get("tunnel"):
            continue
        e, n = project_ring_en(rl["pts"])
        pts = np.round(en_ring_to_px(meta, e, n, 0.5 if rl.get("bridge") else 0.0)).astype(np.int32)
        col = hex_bgr("#547aa5") if rl["rw"] == "subway" else hex_bgr("#7d766b")
        cv2.polylines(art, [pts], False, col, 4, cv2.LINE_AA)
        cv2.polylines(art, [pts], False, hex_bgr("#a7adb3"), 1, cv2.LINE_AA)
        cv2.polylines(plan, [pts], False, BP_LINE, 2, cv2.LINE_AA)

    # 5. Buildings (depth-sorted back-to-front by descending e + n)
    print(f"Preparing {len(buildings)} buildings for painter's sort...")
    b_list = []
    for b in buildings:
        pts = b["pts"]
        if len(pts) < 4:
            continue
        e, n = project_ring_en(pts)
        cx_lon = sum(p[0] for p in pts[:-1]) / (len(pts) - 1)
        cy_lat = sum(p[1] for p in pts[:-1]) / (len(pts) - 1)
        # Approximate shoelace area in sq metres
        area_m2 = 0.5 * abs(float(np.sum(e * np.roll(n, -1) - np.roll(e, -1) * n)))
        if area_m2 < 10:
            continue
        in_w = in_poly(cx_lon, cy_lat, WALLED_CITY_LONLAT)
        tags = b.get("tags", {})
        h = estimate_height(tags, area_m2, in_w)
        depth = float(np.mean(e) + np.mean(n))
        b_list.append((depth, b["id"], e, n, h, tags, in_w, cx_lon, cy_lat))

    b_list.sort(key=lambda x: x[0], reverse=True)
    print(f"Extruding {len(b_list)} buildings...")
    for idx, (_, bid, e, n, h, tags, in_w, lon, lat) in enumerate(b_list):
        if idx % 20000 == 0 and idx > 0:
            print(f"  extruded {idx}/{len(b_list)}...")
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

        draw_iso_building(art, plan, meta, e, n, h, wall_c, roof_c, is_heritage or in_w, is_tower, rng)

    # 6. Hand-crafted iconic landmarks
    print("Drawing iconic Amdavad landmarks...")
    draw_landmarks(art, plan, meta)

    # 7. Canopy trees inside parks & along Sabarmati + major avenues
    print("Planting pixel canopy trees...")
    tree_rng = random.Random(1411)
    for poly in park_polygons:
        x0, y0 = poly.min(axis=0)
        x1, y1 = poly.max(axis=0)
        area = (x1 - x0) * (y1 - y0)
        n_trees = min(65, max(2, int(area // 1100)))
        for _ in range(n_trees):
            tx = tree_rng.randint(int(x0), max(int(x0), int(x1)))
            ty = tree_rng.randint(int(y0), max(int(y0), int(y1)))
            if cv2.pointPolygonTest(poly.astype(np.float32), (float(tx), float(ty)), False) >= 0:
                draw_tree(art, tx, ty, tree_rng.randint(3, 5), tree_rng)

    # Boulevard trees along major roads
    for pts in major_roads_drawn:
        for i in range(len(pts) - 1):
            p1, p2 = pts[i], pts[i + 1]
            dx, dy = float(p2[0] - p1[0]), float(p2[1] - p1[1])
            dist = math.hypot(dx, dy)
            if dist < 24:
                continue
            nx, ny = -dy / dist, dx / dist
            n_t = min(14, int(dist // 42))
            for k in range(1, n_t + 1):
                t = k / (n_t + 1)
                side = 1 if (k % 2 == 0) else -1
                tx = int(p1[0] + dx * t + nx * side * 9)
                ty = int(p1[1] + dy * t + ny * side * 9)
                if 8 <= tx < W - 8 and 8 <= ty < H - 8:
                    # Only plant on ground/sidewalk pixels, never on water or asphalt
                    b, g, r = [int(v) for v in art[ty, tx]]
                    if r > 175 and g > 165 and b > 140:
                        draw_tree(art, tx, ty, tree_rng.randint(2, 4), tree_rng)

    # Save full canvases
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)
    save_meta(meta, OUT_DIR / "meta.json")

    print("Saving amdavad_art.png and amdavad_plan.png...")
    Image.fromarray(cv2.cvtColor(art, cv2.COLOR_BGR2RGB)).save(OUT_DIR / "amdavad_art.png", compress_level=4)
    Image.fromarray(cv2.cvtColor(plan, cv2.COLOR_BGR2RGB)).save(OUT_DIR / "amdavad_plan.png", compress_level=4)

    # Save QA inspection crops
    qa_spots = {
        "walled_city": (72.5811, 23.0265),
        "riverfront_atal": (72.5752, 23.0155),
        "kankaria": (72.6012, 23.0063),
        "motera_stadium": (72.5975, 23.0919),
    }
    for name, (qlon, qlat) in qa_spots.items():
        qx, qy = [int(v) for v in ll_to_px(meta, qlon, qlat)]
        cw, ch = 1200, 800
        x0 = max(0, min(W - cw, qx - cw // 2))
        y0 = max(0, min(H - ch, qy - ch // 2))
        crop_art = cv2.cvtColor(art[y0:y0 + ch, x0:x0 + cw], cv2.COLOR_BGR2RGB)
        Image.fromarray(crop_art).save(QA_DIR / f"{name}.png")
    # Save blueprint sample
    qx, qy = [int(v) for v in ll_to_px(meta, 72.5811, 23.0265)]
    x0, y0 = max(0, min(W - 1200, qx - 600)), max(0, min(H - 800, qy - 400))
    Image.fromarray(cv2.cvtColor(plan[y0:y0 + 800, x0:x0 + 1200], cv2.COLOR_BGR2RGB)).save(QA_DIR / "blueprint_walled.png")

    print(f"Finished rendering in {time.time() - t0:.1f}s!")


if __name__ == "__main__":
    main()
