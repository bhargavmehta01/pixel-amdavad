"""Generate SVPI Airport (VAAH / AMD) night lighting & city main street lights:
  - ../site-tiles/flights/lights.json   ({ pts, areas, pools })
  - ../site-tiles/flights/streets.json  ({ lines })
Also prints exact SVPI Airport & Runway 05/23 pixel geometry for Worker & flights.js.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from proj import UTM, en_to_px, ll_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
OSM_DIR = ROOT / ".cache" / "osm"
OUT_DIR = ROOT / "out"
FLIGHTS_DIR = ROOT / "site-tiles" / "flights"


def resample_line_m(pts_en: list[tuple[float, float]], spacing_m: float) -> list[tuple[float, float]]:
    if len(pts_en) < 2:
        return pts_en
    out = []
    acc = 0.0
    for (e0, n0), (e1, n1) in zip(pts_en, pts_en[1:]):
        d = math.hypot(e1 - e0, n1 - n0)
        if d < 0.5:
            continue
        while acc <= d:
            f = acc / d
            out.append((e0 + (e1 - e0) * f, n0 + (n1 - n0) * f))
            acc += spacing_m
        acc -= d
    out.append(pts_en[-1])
    return out


def rdp_en(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return pts
    (ax, ay), (bx, by) = pts[0], pts[-1]
    dx, dy = bx - ax, by - ay
    lab = math.hypot(dx, dy)
    best_i, best_d = 0, -1.0
    for i in range(1, len(pts) - 1):
        px, py = pts[i]
        d = math.hypot(px - ax, py - ay) if lab < 1e-6 else abs(dx * (py - ay) - dy * (px - ax)) / lab
        if d > best_d:
            best_i, best_d = i, d
    if best_d > eps:
        return rdp_en(pts[: best_i + 1], eps)[:-1] + rdp_en(pts[best_i:], eps)
    return [pts[0], pts[-1]]


def main():
    meta = load_meta(OUT_DIR / "meta.json")
    W, H = meta["width"], meta["height"]
    airport = json.load(open(OSM_DIR / "airport_osm.json"))

    pts: list[list[int]] = []    # [x, y, kind]  kinds match LAMP[] in flights.js
    pools: list[list[int]] = []  # [x, y, radius_m, lv]
    areas: list[list] = []       # [lv, reach_m, [x0, y0, ...]]

    rwy_pts_en: list[tuple[float, float]] = []
    term_centers: list[tuple[float, float]] = []
    park_pts_px: list[tuple[int, int]] = []
    all_airport_px: list[tuple[int, int]] = []

    for item in airport:
        ae = item.get("ae")
        coords = item.get("pts", [])
        if not coords:
            continue
        pts_en = [UTM.transform(lon, lat) for lon, lat in coords]
        pts_px = [(int(round(px)), int(round(py))) for px, py in (en_to_px(meta, e, n) for e, n in pts_en)]
        all_airport_px.extend(pts_px)

        if ae == "runway":
            rwy_pts_en = pts_en
            # Runway centerline lights (kind 1) every 30m + edge lights (kind 0) +/- 22.5m perpendicular
            p0, p1 = pts_en[0], pts_en[-1]
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            L = math.hypot(dx, dy) or 1.0
            ux, uy = dx / L, dy / L
            nx, ny = -uy, ux  # perpendicular unit vector
            # Resample runway axis cleanly
            for e, n in resample_line_m(pts_en, 32.0):
                cx, cy = en_to_px(meta, e, n)
                pts.append([int(round(cx)), int(round(cy)), 1])
            for e, n in resample_line_m(pts_en, 55.0):
                for s in (-23.0, 23.0):
                    ex, ey = en_to_px(meta, e + nx * s, n + ny * s)
                    pts.append([int(round(ex)), int(round(ey)), 0])
            # Threshold green lights (kind 2) & end red lights (kind 3) at both ends
            for end_pt in (pts_en[0], pts_en[-1]):
                for s in (-20, -12, -4, 4, 12, 20):
                    px, py = en_to_px(meta, end_pt[0] + nx * s, end_pt[1] + ny * s)
                    pts.append([int(round(px)), int(round(py)), 2])
            # Approach flashers (kind 5) extending 450m beyond each runway end
            for base, sign in ((pts_en[0], -1.0), (pts_en[-1], 1.0)):
                for d_ext in range(60, 480, 60):
                    ax, ay = en_to_px(meta, base[0] + sign * ux * d_ext, base[1] + sign * uy * d_ext)
                    pts.append([int(round(ax)), int(round(ay)), 5])
                # PAPI 4 red/white pair beside threshold
                for j in range(4):
                    px, py = en_to_px(meta, base[0] - sign * ux * 280.0 + nx * (32.0 + j * 9.0), base[1] - sign * uy * 280.0 + ny * (32.0 + j * 9.0))
                    pts.append([int(round(px)), int(round(py)), 6 if j < 2 else 4])

        elif ae == "taxiway":
            for e, n in resample_line_m(pts_en, 40.0):
                px, py = en_to_px(meta, e, n)
                pts.append([int(round(px)), int(round(py)), 7])

        elif ae == "parking_position":
            mx = int(round(sum(x for x, _ in pts_px) / len(pts_px)))
            my = int(round(sum(y for _, y in pts_px) / len(pts_px)))
            park_pts_px.append((mx, my))
            pools.append([mx, my, 45, 3])
            pts.append([mx, my, 8])

        elif ae == "apron":
            mx = int(round(sum(x for x, _ in pts_px) / len(pts_px)))
            my = int(round(sum(y for _, y in pts_px) / len(pts_px)))
            pools.append([mx, my, 140, 4])

        elif ae == "terminal":
            mx = sum(e for e, _ in pts_en) / len(pts_en)
            my = sum(n for _, n in pts_en) / len(pts_en)
            term_centers.append((mx, my))
            flat = []
            for px, py in pts_px:
                flat.extend([px, py])
            areas.append([3, 35, flat])

    # Major lit city streets for night lighting (`streets.json`)
    roads_path = OSM_DIR / "roads.json"
    street_lines = []
    if roads_path.exists():
        roads = json.load(open(roads_path))
        reach_by_hw = {"motorway": (3, 18), "trunk": (3, 16), "primary": (3, 14), "secondary": (2, 10)}
        for rd in roads:
            cfg = reach_by_hw.get(rd.get("hw"))
            if not cfg:
                continue
            pts_en = [UTM.transform(p[0], p[1]) for p in rd["pts"]]
            if len(pts_en) < 2:
                continue
            simp = rdp_en(pts_en, 24.0)
            flat = []
            in_bounds = False
            for e, n in simp:
                px, py = en_to_px(meta, e, n)
                ix, iy = int(round(px)), int(round(py))
                if -200 <= ix <= W + 200 and -200 <= iy <= H + 200:
                    in_bounds = True
                flat.extend([ix, iy])
            if in_bounds and len(flat) >= 4:
                street_lines.append([cfg[0], cfg[1], flat])

    FLIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    with open(FLIGHTS_DIR / "lights.json", "w") as f:
        json.dump({"pts": pts, "areas": areas, "pools": pools}, f, separators=(",", ":"))
    with open(FLIGHTS_DIR / "streets.json", "w") as f:
        json.dump({"lines": street_lines}, f, separators=(",", ":"))

    # Print exact pixel geometry for Worker & flights.js
    ax0 = min(x for x, _ in all_airport_px)
    ay0 = min(y for _, y in all_airport_px)
    ax1 = max(x for x, _ in all_airport_px)
    ay1 = max(y for _, y in all_airport_px)
    tcx, tcy = en_to_px(meta, sum(e for e, _ in term_centers) / len(term_centers), sum(n for _, n in term_centers) / len(term_centers)) if term_centers else (24650, 2900)

    print(f"lights.json -> {len(pts)} pts, {len(pools)} pools, {len(areas)} areas ({(FLIGHTS_DIR / 'lights.json').stat().st_size / 1024:.1f} KB)")
    print(f"streets.json -> {len(street_lines)} lit major streets ({(FLIGHTS_DIR / 'streets.json').stat().st_size / 1024:.1f} KB)")
    print(f"AIRPORT bbox px: [{ax0}, {ay0}, {ax1}, {ay1}]")
    print(f"TERMINALS center px: [{round(tcx)}, {round(tcy)}, 2200]")
    if rwy_pts_en:
        r0x, r0y = en_to_px(meta, *rwy_pts_en[0])
        r1x, r1y = en_to_px(meta, *rwy_pts_en[-1])
        r0ll = ll_to_px(meta, 72.6248, 23.0650)
        print(f"Runway 05/23 OSM ends px: [{round(r0x)}, {round(r0y)}] -> [{round(r1x)}, {round(r1y)}]")
        print("Sample parking positions px:", park_pts_px[:8])


if __name__ == "__main__":
    main()
