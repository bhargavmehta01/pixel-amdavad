"""Compile curved 8m-resampled Ahmedabad Metro Blue & Red lines from
.cache/osm/metro_osm.json + amdavad_catalog.METRO_LINES into
../site-tiles/metro_amd.json in Pixel Chennai's metro_x6.json schema.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from shapely.geometry import LineString, Point

from amdavad_catalog import METRO_LINES
from proj import UTM, en_to_px, ll_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
OSM_METRO = CACHE / "osm" / "metro_osm.json"
OUT_DIR = ROOT / "out"
OUT_PATH = ROOT / "site-tiles" / "metro_amd.json"

STEP_M = 8.0
VIADUCT_H_M = 10.5  # elevated viaduct height above ground


def chain_ways(ways: list[dict], start_target_ll: tuple[float, float]) -> list[tuple[float, float, bool]]:
    """Order and orient OSM way segments continuously from start_target_ll -> end.
    Returns list of (e, n, is_tunnel) points in UTM metres."""
    remaining = []
    for w in ways:
        pts = [UTM.transform(lon, lat) for lon, lat in w["pts"]]
        if len(pts) >= 2:
            remaining.append((pts, bool(w.get("tunnel"))))

    sx, sy = UTM.transform(start_target_ll[0], start_target_ll[1])
    # Pick initial way closest to start_target_ll (either start or end)
    best_i, best_rev, best_d = 0, False, 1e18
    for i, (pts, _) in enumerate(remaining):
        d0 = math.hypot(pts[0][0] - sx, pts[0][1] - sy)
        d1 = math.hypot(pts[-1][0] - sx, pts[-1][1] - sy)
        if d0 < best_d:
            best_i, best_rev, best_d = i, False, d0
        if d1 < best_d:
            best_i, best_rev, best_d = i, True, d1

    pts0, tun0 = remaining.pop(best_i)
    if best_rev:
        pts0 = list(reversed(pts0))
    chained = [(e, n, tun0) for e, n in pts0]

    while remaining:
        ce, cn, _ = chained[-1]
        best_i, best_rev, best_d = 0, False, 1e18
        for i, (pts, _) in enumerate(remaining):
            d0 = math.hypot(pts[0][0] - ce, pts[0][1] - cn)
            d1 = math.hypot(pts[-1][0] - ce, pts[-1][1] - cn)
            if d0 < best_d:
                best_i, best_rev, best_d = i, False, d0
            if d1 < best_d:
                best_i, best_rev, best_d = i, True, d1
        pts_next, tun_next = remaining.pop(best_i)
        if best_rev:
            pts_next = list(reversed(pts_next))
        # Avoid duplicate junction point if within 2m
        start_idx = 1 if math.hypot(pts_next[0][0] - ce, pts_next[0][1] - cn) < 2.0 else 0
        for e, n in pts_next[start_idx:]:
            chained.append((e, n, tun_next))

    return chained


def encode_route(
    meta: dict,
    rid: int,
    frm: str,
    to: str,
    chained: list[tuple[float, float, bool]],
    stations_catalog: list[dict],
) -> dict:
    lift = float(meta["height_scale"])
    coords = [(e, n) for e, n, _ in chained]
    cum = [0.0]
    for a, b in zip(coords, coords[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    total_len = cum[-1]

    # Build tunnel intervals from segment flags
    tun_intervals: list[list[float]] = []
    cur_start = None
    for i in range(len(chained) - 1):
        is_tun = chained[i][2] and chained[i + 1][2]
        if is_tun and cur_start is None:
            cur_start = cum[i]
        elif not is_tun and cur_start is not None:
            tun_intervals.append([round(cur_start, 1), round(cum[i], 1)])
            cur_start = None
    if cur_start is not None:
        tun_intervals.append([round(cur_start, 1), round(total_len, 1)])

    def in_tunnel(d: float) -> bool:
        return any(a <= d <= b for a, b in tun_intervals)

    # Resample every STEP_M metres along polyline
    n_samples = int(math.floor(total_len / STEP_M)) + 1
    xs, ys, hs = [], [], []
    lx, ly = 0, 0
    seg_i = 0
    viaduct_h_px = int(round(VIADUCT_H_M * lift))

    for k in range(n_samples):
        d = min(total_len, k * STEP_M)
        while seg_i < len(cum) - 2 and cum[seg_i + 1] < d:
            seg_i += 1
        span = cum[seg_i + 1] - cum[seg_i] or 1.0
        f = max(0.0, min(1.0, (d - cum[seg_i]) / span))
        e = coords[seg_i][0] + (coords[seg_i + 1][0] - coords[seg_i][0]) * f
        n = coords[seg_i][1] + (coords[seg_i + 1][1] - coords[seg_i][1]) * f
        is_tun = in_tunnel(d)
        h_m = 0.0 if is_tun else VIADUCT_H_M
        px, py = en_to_px(meta, e, n, h_m)
        ix, iy = int(round(px)), int(round(py))
        if k == 0:
            xs.append(ix)
            ys.append(iy)
        else:
            xs.append(ix - lx)
            ys.append(iy - ly)
        lx, ly = ix, iy
        hs.append(0 if is_tun else viaduct_h_px)

    # RLE encode h
    h_rle: list[int] = []
    for hv in hs:
        if h_rle and h_rle[-2] == hv:
            h_rle[-1] += 1
        else:
            h_rle.extend([hv, 1])

    # Project stations onto LineString and sort by distance along route
    ls = LineString(coords)
    st_rows = []
    for st in stations_catalog:
        se, sn = UTM.transform(st["lng"], st["lat"])
        d_m = ls.project(Point(se, sn))
        st_rows.append([round(d_m, 1), st["name"], st["gu"]])
    st_rows.sort(key=lambda r: r[0])

    # Ensure strictly monotonic separation
    for i in range(1, len(st_rows)):
        if st_rows[i][0] <= st_rows[i - 1][0]:
            st_rows[i][0] = round(st_rows[i - 1][0] + 10.0, 1)

    return {
        "id": rid,
        "from": frm,
        "to": to,
        "len": round(total_len, 1),
        "step": STEP_M,
        "x": xs,
        "y": ys,
        "h": h_rle,
        "tun": tun_intervals,
        "hid": [],
        "st": st_rows,
    }


def main():
    meta = load_meta(OUT_DIR / "meta.json")
    osm = json.load(open(OSM_METRO))
    way_by_id = {w["id"]: w for w in osm["ways"]}
    rel_by_id = {r["id"]: r for r in osm["rels"]}

    # Catalog lookups
    cat_blue = next(l for l in METRO_LINES if l["id"] == "blue")["stations"]
    cat_red = next(l for l in METRO_LINES if l["id"] == "red")["stations"]

    # Blue Line: routes[0] Thaltej Gam -> Vastral Gam (rel 9521935), routes[1] reverse (rel 8312433)
    # Trim Blue Line east end if beyond Nirant Cross Road (~72.658) only slightly or keep full OSM track to Vastral Gam!
    # Keep Nirant Cross Road as east terminus or add Vastral Gam? Wait: keep catalog stations matching seamlessly,
    # while track extends all the way smoothly to Vastral Gam (`686304392`), which is just outside edge at (x~34100)!
    # Even better: clip at Nirant Cross Road or include Vastral Gam? Checking catalog:
    # METRO_LINES[0] has 17 stations Thaltej Gam .. Nirant Cross Road. Let's check station order:
    # routes[0] MUST match routes[1] stations in EXACT REVERSE order for metro.js plan() & strip!
    blue_r0_ways = [way_by_id[wid] for wid in rel_by_id[9521935]["way_ids"] if wid in way_by_id]
    blue_r1_ways = [way_by_id[wid] for wid in rel_by_id[8312433]["way_ids"] if wid in way_by_id]
    blue_c0 = chain_ways(blue_r0_ways, (cat_blue[0]["lng"], cat_blue[0]["lat"]))
    blue_c1 = chain_ways(blue_r1_ways, (cat_blue[-1]["lng"], cat_blue[-1]["lat"]))

    # Clip/slice Red Line ways 1101058045 (APMC -> Motera Stadium) & 1101028019 (Motera Stadium -> APMC)
    red_r0_ways = [way_by_id[1101058045]]
    red_r1_ways = [way_by_id[1101028019]]
    red_c0 = chain_ways(red_r0_ways, (cat_red[0]["lng"], cat_red[0]["lat"]))
    red_c1 = chain_ways(red_r1_ways, (cat_red[-1]["lng"], cat_red[-1]["lat"]))

    blue_r0 = encode_route(meta, 9521935, cat_blue[0]["name"], cat_blue[-1]["name"], blue_c0, cat_blue)
    blue_r1 = encode_route(meta, 8312433, cat_blue[-1]["name"], cat_blue[0]["name"], blue_c1, list(reversed(cat_blue)))
    # Ensure exact reversed station sequence
    assert [s[1] for s in blue_r0["st"]] == list(reversed([s[1] for s in blue_r1["st"]])), "Blue Line station symmetry mismatch!"

    red_r0 = encode_route(meta, 8312443, cat_red[0]["name"], cat_red[-1]["name"], red_c0, cat_red)
    red_r1 = encode_route(meta, 14658372, cat_red[-1]["name"], cat_red[0]["name"], red_c1, list(reversed(cat_red)))
    assert [s[1] for s in red_r0["st"]] == list(reversed([s[1] for s in red_r1["st"]])), "Red Line station symmetry mismatch!"

    out = {
        "v": 1,
        "lift": float(meta["height_scale"]),
        "lines": [
            {
                "id": "blue",
                "ref": "1",
                "en": "Blue Line",
                "gu": "બ્લુ લાઇન",
                "c": "#2b8cbe",
                "km": round(blue_r0["len"] / 1000, 1),
                "more": [],
                "routes": [blue_r0, blue_r1],
            },
            {
                "id": "red",
                "ref": "2",
                "en": "Red Line",
                "gu": "રેડ લાઇન",
                "c": "#e04f5f",
                "km": round(red_r0["len"] / 1000, 1),
                "more": [],
                "routes": [red_r0, red_r1],
            },
        ],
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_PATH, "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))

    for L in out["lines"]:
        r0 = L["routes"][0]
        print(f"{L['en']} ({L['km']} km): {len(r0['x'])} pts @ {r0['step']}m, {len(r0['st'])} stations, tun={r0['tun']}")
    print(f"Wrote {OUT_PATH} -> {OUT_PATH.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
