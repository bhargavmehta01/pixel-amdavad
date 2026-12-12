"""Isometric projection for Pixel Amdavad (EPSG:32643 / UTM 43N, view='sw').

Camera sits in the south-west looking north-east:
  - Easting + goes up-right  (+x, -y)
  - Northing + goes up-left  (-x, -y)
  - Larger (e + n) is further back (smaller screen y), so painter's order sorts descending by (e + n).
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Iterable

import numpy as np
from pyproj import Transformer

# Ahmedabad bounding box covering Sarkhej Roza & Kankaria (S) to Motera Stadium & Airport (N),
# Vastrapur/SG Hwy (W) to Odhav/Naroda edge (E).
DEFAULT_BBOX = (72.500, 22.982, 72.655, 23.112)  # (W, S, E, N)

CANVAS_W = 20480
CANVAS_H = 10240
SCALE = 0.64        # px per ground metre
HEIGHT_SCALE = 0.90  # px per vertical metre (~1.4 * SCALE)

UTM = Transformer.from_crs("EPSG:4326", "EPSG:32643", always_xy=True)
GEO = Transformer.from_crs("EPSG:32643", "EPSG:4326", always_xy=True)


def compute_meta(
    bbox: tuple[float, float, float, float] = DEFAULT_BBOX,
    width: int = CANVAS_W,
    height: int = CANVAS_H,
    scale: float = SCALE,
    height_scale: float = HEIGHT_SCALE,
) -> dict:
    """Compute centered isometric projection metadata for the given lon/lat bbox."""
    w, s, e, n = bbox
    corners = [(w, s), (e, s), (e, n), (w, n)]
    ens = [UTM.transform(lon, lat) for lon, lat in corners]
    raw_xs = [(ee - nn) * scale for ee, nn in ens]
    raw_ys = [-(ee + nn) * 0.5 * scale for ee, nn in ens]
    cx = 0.5 * (min(raw_xs) + max(raw_xs))
    cy = 0.5 * (min(raw_ys) + max(raw_ys))
    ox = cx - width * 0.5
    oy = cy - height * 0.5
    return {
        "crs": "EPSG:32643",
        "view": "sw",
        "bbox": list(bbox),
        "width": width,
        "height": height,
        "scale": scale,
        "height_scale": height_scale,
        "origin": [ox, oy],
    }


def en_to_px(meta: dict, e: float | np.ndarray, n: float | np.ndarray, h: float | np.ndarray = 0.0):
    s = meta["scale"]
    hs = meta["height_scale"]
    ox, oy = meta["origin"]
    x = (e - n) * s - ox
    y = -(e + n) * 0.5 * s - oy - h * hs
    return x, y


def px_to_en(meta: dict, x: float | np.ndarray, y: float | np.ndarray):
    s = meta["scale"]
    ox, oy = meta["origin"]
    a = (x + ox) / s          # e - n
    b = -2.0 * (y + oy) / s   # e + n
    return (a + b) * 0.5, (b - a) * 0.5


def ll_to_px(meta: dict, lon: float, lat: float, h: float = 0.0) -> tuple[float, float]:
    e, n = UTM.transform(lon, lat)
    return en_to_px(meta, e, n, h)


def px_to_ll(meta: dict, x: float, y: float) -> tuple[float, float]:
    e, n = px_to_en(meta, x, y)
    return GEO.transform(e, n)


def build_geo_fit(meta: dict) -> dict:
    """Build quadratic lon/lat <-> pixel polynomial coefficients matching Pixel Chennai's viewer format."""
    w, s, e, n = meta["bbox"]
    c0 = [0.5 * (w + e), 0.5 * (s + n)]
    p0 = list(ll_to_px(meta, c0[0], c0[1]))

    lons = np.linspace(w, e, 17)
    lats = np.linspace(s, n, 17)
    g_lon, g_lat = np.meshgrid(lons, lats)
    g_lon = g_lon.ravel()
    g_lat = g_lat.ravel()

    dlon = g_lon - c0[0]
    dlat = g_lat - c0[1]
    ee, nn = UTM.transform(g_lon, g_lat)
    px, py = en_to_px(meta, ee, nn)

    A_fwd = np.column_stack([np.ones_like(dlon), dlon, dlat, dlon**2, dlon * dlat, dlat**2])
    fx, _, _, _ = np.linalg.lstsq(A_fwd, px, rcond=None)
    fy, _, _, _ = np.linalg.lstsq(A_fwd, py, rcond=None)

    dx = (px - p0[0]) / 10000.0
    dy = (py - p0[1]) / 10000.0
    A_inv = np.column_stack([np.ones_like(dx), dx, dy, dx**2, dx * dy, dy**2])
    glo, _, _, _ = np.linalg.lstsq(A_inv, g_lon, rcond=None)
    gla, _, _, _ = np.linalg.lstsq(A_inv, g_lat, rcond=None)

    return {
        "c0": c0,
        "p0": p0,
        "fx": fx.tolist(),
        "fy": fy.tolist(),
        "glo": glo.tolist(),
        "gla": gla.tolist(),
        "bbox": [w, s, e, n],
    }


def save_meta(meta: dict, path: str | Path) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as f:
        json.dump(meta, f, indent=2)


def load_meta(path: str | Path) -> dict:
    with open(path) as f:
        return json.load(f)


if __name__ == "__main__":
    meta = compute_meta()
    print("Canvas:", meta["width"], "x", meta["height"])
    pts = {
        "Bhadra Fort": (72.5800, 23.0260),
        "Atal Bridge": (72.5752, 23.0155),
        "Sarkhej Roza": (72.5265, 23.0018),
        "Kankaria Lake": (72.6012, 23.0063),
        "Motera Stadium": (72.5975, 23.0919),
        "SVPI Airport": (72.6347, 23.0772),
        "Sabarmati Ashram": (72.5806, 23.0607),
        "IIM Ahmedabad": (72.5364, 23.0329),
    }
    for name, (lon, lat) in pts.items():
        x, y = ll_to_px(meta, lon, lat)
        lon2, lat2 = px_to_ll(meta, x, y)
        err = math.hypot(lon2 - lon, lat2 - lat)
        print(f"  {name:18s} -> ({x:8.1f}, {y:8.1f}) roundtrip_err={err:.2e}")
