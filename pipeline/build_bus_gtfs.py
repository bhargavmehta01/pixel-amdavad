"""Compile official Ahmedabad BRTS (AJL) + AMTS GTFS (.cache/amd_gtfs.zip) into
Pixel Chennai-compatible chunked bus data in ../site-tiles/:
  - bus_amd.json       (stops, routes, ends, shapes index)
  - bus_tt_amd.json    (timetable knots & trip start seconds in IST)
  - bus_far_amd.json   (coarsened far-view polylines, q=2 px)
  - bus_amd/{chunk}.json  (detailed full-resolution route shapes & stops)
"""
from __future__ import annotations

import csv
import io
import json
import math
import shutil
import time
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

from proj import UTM, en_to_px as proj_en_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
GTFS_ZIP = CACHE / "amd_gtfs.zip"
OSM_DIR = CACHE / "osm"
OUT_DIR = ROOT / "out"
TILES_ROOT = ROOT / "site-tiles"


def parse_gtfs_time(s: str) -> int:
    s = (s or "").strip()
    if not s:
        return -1
    parts = s.split(":")
    if len(parts) != 3:
        return -1
    try:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    except ValueError:
        return -1


def rdp(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return pts
    arr = np.asarray(pts, dtype=np.float64)
    a, b = arr[0], arr[-1]
    ab = b - a
    lab = np.hypot(ab[0], ab[1])
    if lab < 1e-6:
        dists = np.hypot(arr[:, 0] - a[0], arr[:, 1] - a[1])
    else:
        dists = np.abs(ab[0] * (arr[:, 1] - a[1]) - ab[1] * (arr[:, 0] - a[0])) / lab
    idx = int(np.argmax(dists))
    if dists[idx] > eps:
        left = rdp(pts[: idx + 1], eps)
        right = rdp(pts[idx:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def clean_polyline(pts_en: list[tuple[float, float]], min_step: float = 4.0) -> list[tuple[float, float]]:
    if not pts_en:
        return []
    out = [pts_en[0]]
    for p in pts_en[1:]:
        if math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) >= min_step:
            out.append(p)
    if len(out) == 1 and len(pts_en) > 1:
        out.append(pts_en[-1])
    elif len(out) >= 2 and pts_en[-1] != out[-1] and math.hypot(pts_en[-1][0] - out[-1][0], pts_en[-1][1] - out[-1][1]) > 1.0:
        out.append(pts_en[-1])
    return out


def match_stop_pattern_to_shape(
    stop_coords_en: list[tuple[float, float]],
    candidate_lines: list[tuple[str, LineString, list[tuple[float, float]]]],
    tree: STRtree,
    line_to_idx: dict[int, int],
) -> list[tuple[float, float]] | None:
    """Match an ordered sequence of stop UTM coordinates to the best corridor polyline
    in shapes.txt (checking both forward and reverse traversal) and slice between
    first & last stops."""
    s0 = Point(stop_coords_en[0])
    s1 = Point(stop_coords_en[-1])
    mid = Point(stop_coords_en[len(stop_coords_en) // 2])
    # Gather candidate shape indices near start, mid, or end stops (within 350m)
    cand_idxs = set()
    for pt in (s0, mid, s1):
        for g in tree.query(pt.buffer(350.0)):
            cand_idxs.add(int(g))
    if not cand_idxs:
        return None

    sample_stops = stop_coords_en
    if len(sample_stops) > 16:
        step = max(1, len(sample_stops) // 16)
        sample_stops = sample_stops[::step]
        if sample_stops[-1] != stop_coords_en[-1]:
            sample_stops.append(stop_coords_en[-1])
    pts_objs = [Point(p) for p in sample_stops]

    best_score = 1e18
    best_match = None

    for idx in cand_idxs:
        sid, ls, coords = candidate_lines[idx]
        total_len = ls.length
        if total_len < 50.0:
            continue
        dists = [ls.distance(pt) for pt in pts_objs]
        mean_d = sum(dists) / len(dists)
        if mean_d > 220.0:
            continue
        max_d = max(dists)
        if max_d > 650.0:
            continue
        projs = [ls.project(pt) for pt in pts_objs]
        fwd_ok = sum(1 for a, b in zip(projs, projs[1:]) if b >= a - 40.0)
        rev_ok = sum(1 for a, b in zip(projs, projs[1:]) if a >= b - 40.0)
        forward = fwd_ok >= rev_ok
        mono_bad = (len(projs) - 1) - (fwd_ok if forward else rev_ok)
        span = abs(projs[-1] - projs[0])
        if span < 50.0:
            continue
        score = mean_d + mono_bad * 80.0 + abs(dists[0]) * 0.25 + abs(dists[-1]) * 0.25
        if score < best_score:
            best_score = score
            best_match = (ls, projs[0], projs[-1], forward)

    if best_match is None or best_score > 250.0:
        return None

    ls, p_start, p_end, forward = best_match
    coords = list(ls.coords)
    # Build cumulative length along ls
    cum = [0.0]
    for a, b in zip(coords, coords[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))

    if not forward:
        # Reverse ls distances
        total = cum[-1]
        p_start = total - p_start
        p_end = total - p_end
        coords = list(reversed(coords))
        cum = [total - c for c in reversed(cum)]

    if p_end <= p_start + 20.0:
        return None

    # Slice coords strictly between p_start and p_end
    def interp_at(d: float) -> tuple[float, float]:
        if d <= 0:
            return coords[0]
        if d >= cum[-1]:
            return coords[-1]
        lo, hi = 0, len(cum) - 2
        while lo < hi:
            mid_i = (lo + hi + 1) >> 1
            if cum[mid_i] <= d:
                lo = mid_i
            else:
                hi = mid_i - 1
        span = cum[lo + 1] - cum[lo] or 1.0
        f = max(0.0, min(1.0, (d - cum[lo]) / span))
        return (
            coords[lo][0] + (coords[lo + 1][0] - coords[lo][0]) * f,
            coords[lo][1] + (coords[lo + 1][1] - coords[lo][1]) * f,
        )

    sliced = [interp_at(p_start)]
    for c_i, pt in zip(cum, coords):
        if p_start + 5.0 < c_i < p_end - 5.0:
            sliced.append(pt)
    sliced.append(interp_at(p_end))
    return clean_polyline(sliced, min_step=6.0)


def main():
    t0 = time.time()
    meta = load_meta(OUT_DIR / "meta.json")
    W, H = meta["width"], meta["height"]

    def en_to_px(e: float, n: float) -> tuple[float, float]:
        return proj_en_to_px(meta, e, n)

    def en_to_px_rounded(pts_en: list[tuple[float, float]]) -> tuple[list[int], list[int]]:
        xs, ys = [], []
        lx, ly = 0, 0
        for i, (e, n) in enumerate(pts_en):
            px, py = en_to_px(e, n)
            ix, iy = int(round(px)), int(round(py))
            if i == 0:
                xs.append(ix)
                ys.append(iy)
            else:
                xs.append(ix - lx)
                ys.append(iy - ly)
            lx, ly = ix, iy
        return xs, ys

    print(f"Reading GTFS from {GTFS_ZIP}...")
    with zipfile.ZipFile(GTFS_ZIP) as z:
        routes_raw = list(csv.DictReader(io.TextIOWrapper(z.open("routes.txt"), encoding="utf-8")))
        stops_raw = list(csv.DictReader(io.TextIOWrapper(z.open("stops.txt"), encoding="utf-8")))
        trips_raw = list(csv.DictReader(io.TextIOWrapper(z.open("trips.txt"), encoding="utf-8")))

        shapes_raw: dict[str, list[tuple[int, float, float]]] = defaultdict(list)
        for r in csv.DictReader(io.TextIOWrapper(z.open("shapes.txt"), encoding="utf-8")):
            shapes_raw[r["shape_id"]].append((int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])))

        st_by_trip: dict[str, list[tuple[int, str, int, int]]] = defaultdict(list)
        for r in csv.DictReader(io.TextIOWrapper(z.open("stop_times.txt"), encoding="utf-8")):
            arr = parse_gtfs_time(r["arrival_time"])
            dep = parse_gtfs_time(r["departure_time"])
            if arr < 0:
                arr = dep
            if dep < 0:
                dep = arr
            if arr >= 0:
                st_by_trip[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], arr, dep))

    # Build stop UTM & px lookup
    stop_info: dict[str, dict] = {}
    for s in stops_raw:
        lat, lon = float(s["stop_lat"]), float(s["stop_lon"])
        e, n = UTM.transform(lon, lat)
        px, py = en_to_px(e, n)
        in_map = (-400 <= px <= W + 400) and (-400 <= py <= H + 400)
        stop_info[s["stop_id"]] = {
            "id": s["stop_id"],
            "name": s["stop_name"].strip(),
            "e": e,
            "n": n,
            "px": px,
            "py": py,
            "in_map": in_map,
        }

    # Build LineString pools & STRtrees for brts and amts shapes
    brts_lines, brts_geoms = [], []
    amts_lines, amts_geoms = [], []
    for sid, seq in shapes_raw.items():
        seq.sort()
        coords_en = clean_polyline([UTM.transform(lon, lat) for _, lat, lon in seq], min_step=4.0)
        if len(coords_en) < 2:
            continue
        ls = LineString(coords_en)
        if sid.startswith("brts_"):
            brts_lines.append((sid, ls, coords_en))
            brts_geoms.append(ls)
        else:
            amts_lines.append((sid, ls, coords_en))
            amts_geoms.append(ls)

    brts_tree = STRtree(brts_geoms)
    amts_tree = STRtree(amts_geoms)
    all_lines = brts_lines + amts_lines
    all_tree = STRtree([g for _, g, _ in all_lines])

    # Load major bridge/flyover geometries from OSM roads for `up` elevation decks
    flyover_geoms = []
    roads_path = OSM_DIR / "roads.json"
    if roads_path.exists():
        for rd in json.load(open(roads_path)):
            if rd.get("bridge") and rd.get("hw") in {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified"}:
                pts_en = [UTM.transform(p[0], p[1]) for p in rd["pts"]]
                if len(pts_en) >= 2:
                    flyover_geoms.append(LineString(pts_en).buffer(14.0))
    fly_tree = STRtree(flyover_geoms) if flyover_geoms else None

    # Deduplicate routes by display key (agency prefix only for GTSL, else short_name)
    route_meta = {r["route_id"]: r for r in routes_raw}

    # Group trips by (route_num, tuple(stop_ids))
    pat_trips: dict[tuple[str, tuple[str, ...]], list[tuple[str, list[tuple[int, str, int, int]]]]] = defaultdict(list)
    route_agency: dict[str, str] = {}
    for tr in trips_raw:
        rm = route_meta.get(tr["route_id"])
        if not rm:
            continue
        aid = rm["agency_id"]
        if aid == "GTSL":
            continue  # Gandhinagar city internal routes mostly off map
        num = (rm["route_short_name"] or tr["route_id"]).strip()
        if aid == "AJL" and not num.startswith("BRTS "):
            route_agency[num] = "AJL"
        elif num not in route_agency:
            route_agency[num] = aid
        seq = st_by_trip.get(tr["trip_id"])
        if not seq or len(seq) < 3:
            continue
        seq.sort(key=lambda x: x[0])
        stop_ids = tuple(x[1] for x in seq)
        if not all(sid in stop_info for sid in stop_ids):
            continue
        in_count = sum(1 for sid in stop_ids if stop_info[sid]["in_map"])
        if in_count < 3 or in_count / len(stop_ids) < 0.35:
            continue
        pat_trips[(num, stop_ids)].append((tr["route_id"], seq))

    print(f"Found {len(pat_trips)} unique in-map bus route patterns across AJL & AMTS...")

    # Match each unique pattern to a geometry (shapes.txt or fallback stop-to-stop)
    matched_shapes, fallback_shapes = 0, 0
    # Build indexed structures
    stop_name_to_idx: dict[str, int] = {}
    stops_list: list[str] = []

    def get_stop_idx(sid: str) -> int:
        nm = stop_info[sid]["name"]
        if nm not in stop_name_to_idx:
            stop_name_to_idx[nm] = len(stops_list)
            stops_list.append(nm)
        return stop_name_to_idx[nm]

    route_num_to_idx: dict[str, int] = {}
    routes_list: list[str] = []
    route_end_counts: dict[int, defaultdict[tuple[int, int], int]] = defaultdict(lambda: defaultdict(int))

    # Temporary collect shapes and timetable lines
    shapes_meta: list[list[int]] = []  # [chunk_id, route_idx, to_stop_idx, len_m]
    shape_details: list[dict] = []
    far_shapes: list[list[list[int]]] = []
    tt_lines_raw: list[tuple[int, list[int], list[int], list[int]]] = []  # (shape_idx, D_knots_m, T_knots_s, starts)

    def sort_route_key(num: str):
        is_brts = route_agency.get(num) == "AJL"
        digits = "".join(c for c in num if c.isdigit())
        return (0 if is_brts else 1, int(digits) if digits else 9999, num)

    ordered_nums = sorted({num for num, _ in pat_trips}, key=sort_route_key)
    for num in ordered_nums:
        ridx = len(routes_list)
        route_num_to_idx[num] = ridx
        # Format BRTS routes cleanly or keep official AJL/AMTS route number
        routes_list.append(num)

    # Sort patterns by route_idx so chunk assignment is grouped by route
    sorted_pats = sorted(pat_trips.items(), key=lambda kv: (route_num_to_idx[kv[0][0]], -len(kv[1])))

    for (num, stop_ids), trip_list in sorted_pats:
        ridx = route_num_to_idx[num]
        aid = route_agency.get(num, "AMTS")
        pts_en = [(stop_info[sid]["e"], stop_info[sid]["n"]) for sid in stop_ids]
        if aid == "AJL":
            poly = match_stop_pattern_to_shape(pts_en, brts_lines, brts_tree, {})
            if poly is None:
                poly = match_stop_pattern_to_shape(pts_en, all_lines, all_tree, {})
        else:
            poly = match_stop_pattern_to_shape(pts_en, amts_lines, amts_tree, {})
            if poly is None:
                poly = match_stop_pattern_to_shape(pts_en, all_lines, all_tree, {})

        if poly is not None and len(poly) >= 2:
            matched_shapes += 1
        else:
            fallback_shapes += 1
            poly = clean_polyline(pts_en, min_step=8.0)
            if len(poly) < 2:
                continue

        # Cumulative distance along poly in metres
        ls = LineString(poly)
        total_len = ls.length
        if total_len < 150.0:
            continue

        # Map each stop onto monotonic distance d along poly
        raw_projs = [ls.project(Point(stop_info[sid]["e"], stop_info[sid]["n"])) for sid in stop_ids]
        st_dists: list[float] = []
        last_d = 0.0
        for i, pd in enumerate(raw_projs):
            if i == 0:
                d_clamped = 0.0 if pd < 120.0 else pd
            elif i == len(raw_projs) - 1:
                d_clamped = total_len if total_len - pd < 120.0 else max(last_d + 20.0, pd)
            else:
                d_clamped = max(last_d + 15.0, min(total_len - 10.0, pd))
            d_clamped = min(total_len, d_clamped)
            st_dists.append(d_clamped)
            last_d = d_clamped

        from_sidx = get_stop_idx(stop_ids[0])
        to_sidx = get_stop_idx(stop_ids[-1])
        route_end_counts[ridx][(from_sidx, to_sidx)] += len(trip_list)

        st_entries = [[int(round(d)), get_stop_idx(sid)] for d, sid in zip(st_dists, stop_ids)]

        # Optional flyover `up` deck height (10cm units): check sample distances against bridges
        up_list: list[int] = []
        if fly_tree is not None:
            on_bridge = []
            samp_d = 0.0
            while samp_d <= total_len:
                pt = ls.interpolate(samp_d)
                hits = fly_tree.query(pt)
                is_br = any(flyover_geoms[int(h)].contains(pt) for h in hits)
                on_bridge.append((samp_d, is_br))
                samp_d += 40.0
            # Extract stretches >= 80m on bridges and emit ramp 0 -> 55 (5.5m) -> 0
            i = 0
            while i < len(on_bridge):
                if on_bridge[i][1]:
                    j = i
                    while j + 1 < len(on_bridge) and on_bridge[j + 1][1]:
                        j += 1
                    d_a, d_b = on_bridge[i][0], on_bridge[j][0]
                    if d_b - d_a >= 80.0:
                        ramp = min(60.0, (d_b - d_a) * 0.25)
                        up_list.extend([round(max(0.0, d_a - ramp), 1), 0, round(d_a, 1), 55, round(d_b, 1), 55, round(min(total_len, d_b + ramp), 1), 0])
                    i = j + 1
                else:
                    i += 1

        # Group trips by timing profile (relative arrival seconds at each stop)
        by_profile: dict[tuple[tuple[int, int], ...], list[int]] = defaultdict(list)
        for _, seq in trip_list:
            t_start = seq[0][3]  # departure time from first stop
            knots = []
            prev_t = 0
            valid = True
            for idx_s, (_, _, arr, dep) in enumerate(seq):
                dt = max(prev_t, (arr - t_start) if idx_s > 0 else 0)
                if dt > 14400:  # ignore malformed >4h single trip
                    valid = False
                    break
                knots.append((int(round(st_dists[idx_s] / 10.0)), int(dt)))
                prev_t = max(dt, dep - t_start)
            if valid and len(knots) >= 2 and knots[-1][1] >= 60:
                by_profile[tuple(knots)].append(t_start)

        if not by_profile:
            continue

        sidx = len(shapes_meta)
        chunk_id = ridx // 8
        shapes_meta.append([chunk_id, ridx, to_sidx, int(round(total_len))])

        # Encode detailed polyline in 1px deltas
        dx, dy = en_to_px_rounded(poly)
        det = {"x": dx, "y": dy, "st": st_entries, "hid": []}
        if up_list:
            det["up"] = up_list
        shape_details.append(det)

        # Encode coarsened far shape in q=2px deltas (rdp eps=18m)
        poly_far = rdp(poly, 18.0)
        fq = 2
        fx, fy = [], []
        flx, fly = 0, 0
        for i, (e, n) in enumerate(poly_far):
            px, py = en_to_px(e, n)
            ix, iy = int(round(px / fq)), int(round(py / fq))
            if i == 0:
                fx.append(ix)
                fy.append(iy)
            else:
                fx.append(ix - flx)
                fy.append(iy - fly)
            flx, fly = ix, iy
        far_shapes.append([fx, fy])

        # Encode timetable lines
        for knots, starts in by_profile.items():
            starts_sorted = sorted(starts)
            # Compress sparse/near-monotone knots (keep start, end, and >= 200m or >= 60s steps)
            d_deltas, t_deltas = [0], [0]
            ld, lt = knots[0]
            # Wait: knots[0] is (0, 0) usually
            if ld != 0 or lt != 0:
                d_deltas = [ld]
                t_deltas = [lt]
            for kd, kt in knots[1:-1]:
                if kt > lt and kd >= ld + 10:
                    d_deltas.append(kd - ld)
                    t_deltas.append(kt - lt)
                    ld, lt = kd, kt
            kd_last, kt_last = knots[-1]
            if kt_last <= lt:
                kt_last = lt + 30
            if kd_last < ld:
                kd_last = ld
            d_deltas.append(kd_last - ld)
            t_deltas.append(kt_last - lt)

            s_deltas = [starts_sorted[0]]
            for a, b in zip(starts_sorted, starts_sorted[1:]):
                s_deltas.append(b - a)
            tt_lines_raw.append((sidx, d_deltas, t_deltas, s_deltas))

    # Build ends[[from_name, to_name]] per route
    ends_list = []
    for ridx in range(len(routes_list)):
        counts = route_end_counts.get(ridx)
        if counts:
            (fs, ts), _ = max(counts.items(), key=lambda kv: kv[1])
            ends_list.append([stops_list[fs], stops_list[ts]])
        else:
            ends_list.append(["", ""])

    made = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    # Write site-tiles outputs
    TILES_ROOT.mkdir(parents=True, exist_ok=True)
    chunks_dir = TILES_ROOT / "bus_amd"
    if chunks_dir.exists():
        shutil.rmtree(chunks_dir)
    chunks_dir.mkdir(parents=True, exist_ok=True)

    by_chunk: dict[int, dict[str, dict]] = defaultdict(dict)
    for sidx, (meta_row, det) in enumerate(zip(shapes_meta, shape_details)):
        by_chunk[meta_row[0]][str(sidx)] = det
    for cid, sh_dict in by_chunk.items():
        with open(chunks_dir / f"{cid}.json", "w") as f:
            json.dump({"v": 1, "shapes": sh_dict}, f, separators=(",", ":"))

    with open(TILES_ROOT / "bus_amd.json", "w") as f:
        json.dump(
            {
                "v": 1,
                "made": made,
                "agency": route_agency,
                "stops": stops_list,
                "routes": routes_list,
                "ends": ends_list,
                "shapes": shapes_meta,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )

    with open(TILES_ROOT / "bus_tt_amd.json", "w") as f:
        json.dump(
            {
                "v": 1,
                "made": made,
                "dq": 10,
                "lines": [list(x) for x in tt_lines_raw],
            },
            f,
            separators=(",", ":"),
        )

    with open(TILES_ROOT / "bus_far_amd.json", "w") as f:
        json.dump(
            {
                "v": 1,
                "q": 2,
                "shapes": far_shapes,
            },
            f,
            separators=(",", ":"),
        )

    total_trips = sum(len(x[3]) for x in tt_lines_raw)
    print(f"Done in {time.time() - t0:.1f}s:")
    print(f"  Routes: {len(routes_list)} (AJL BRTS: {sum(1 for r in routes_list if route_agency.get(r)=='AJL')}, AMTS: {sum(1 for r in routes_list if route_agency.get(r)!='AJL')})")
    print(f"  Stops:  {len(stops_list)}")
    print(f"  Shapes: {len(shapes_meta)} ({matched_shapes} matched GTFS shapes.txt, {fallback_shapes} stop-polyline fallback), {len(by_chunk)} chunks")
    print(f"  TT lines: {len(tt_lines_raw)}, Total daily scheduled trips: {total_trips}")


if __name__ == "__main__":
    main()
