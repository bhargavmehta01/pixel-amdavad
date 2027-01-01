"""24/7 Resumable M4 Pro Metal AI Renderer & 8-Shard Publisher for Pixel Amdavad (262K / 8 px/m).

Unified 262,144 x 131,072 Deep-Zoom Pyramid (tileSize=512, levels 11..18, 8 shards tiles-0..7 + tiles-manifest):
  - Phase 1 (6.0 -> 8.0 px/m): 256m x 256m windows from .cache/paintjs_131k (L17, 4.0 px/m)
      -> Flux2KleinEdit 1536x1536 (3 steps, PC_PROMPT_V2, lock_hue_and_water, zero ESRGAN, zero flat blend)
      -> Lanczos 2048x2048 -> stitched into Level 18 (8.0 px/m) + propagated down L17..L11
      -> Priority: Hero Landing Cluster (Atal Bridge, Jama Masjid, Bhadra Fort, Teen Darwaja, Sidi Saiyyed,
         Ellis Bridge, Manek Chowk) -> Central Walled City & Riverfront -> All 77 Landmark Districts
  - Phase 2 (3.0 -> 4.0 px/m): 512m x 512m windows from .cache/paintjs_65k (L16, 2.0 px/m)
      -> Flux2KleinEdit 1536x1536 (3 steps, PC_PROMPT_V2, lock_hue_and_water, zero ESRGAN)
      -> Lanczos 2048x2048 -> stitched into Level 17 (4.0 px/m, with L18 Phase 1 composited ON TOP)
      -> Concentric spiral outward from Bhadra Fort across 100% of populated Greater Ahmedabad

Strict $0.00 cost: runs 100% on local Apple M4 Pro 48 GB Metal GPU via pipeline/.venv-ml and pushes
zero-bloat single-commit orphan GitHub branches (tiles-0..7 FIRST, tiles-manifest LAST).
"""
from __future__ import annotations

import argparse
import gc
import json
import math
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PAINTJS_65K_DIR = ROOT / ".cache" / "paintjs_65k"
PAINTJS_131K_DIR = ROOT / ".cache" / "paintjs_131k"
WORK_DIR = ROOT / ".cache" / "ai_262k"
P1_WIN_DIR = WORK_DIR / "p1_win"
P2_WIN_DIR = WORK_DIR / "p2_win"
STATE_PATH = WORK_DIR / "state.json"
EMPTY_P2_PATH = WORK_DIR / "empty_p2.json"
NEEDED_L17_PATH = WORK_DIR / "needed_l17.json"

SHARDS_ROOT = ROOT / ".cache" / "tile_shards"
MANIFEST_WORKTREE = SHARDS_ROOT / "tiles-manifest"
MANIFEST_PATH = MANIFEST_WORKTREE / "ai_cover.json"
VIEWER_DATA_PATH = ROOT / "web" / "public" / "viewer_data.json"
BAKE_131K_SCRIPT = ROOT / "pipeline" / "bake_paintjs_131k.py"

MODEL_ID = "mflux-community/flux2-klein-4b-mflux-q4"
STEPS = 3
GUIDANCE = 1.0
GEN_SIZE = 1536

TILE_SIZE = 512
OUT_W = 262144
OUT_H = 131072
MIN_LEVEL = 11
MAX_LEVEL = 18
SHARDS = 8

# Source dimensions & window grids
SRC1_W, SRC1_H = 131072, 65536  # Phase 1 reads L17 (4.0 px/m)
SRC2_W, SRC2_H = 65536, 32768   # Phase 2 reads L16 (2.0 px/m)
WIN_SRC = 1024
OVERLAP_SRC = 128
STEP_SRC = WIN_SRC - OVERLAP_SRC  # 896
WIN_OUT = 2048                    # Placed at 2x into target level (L18 for P1, L17 for P2)
OVERLAP_OUT = 256

# Core Walled City & Riverfront (65K cols 72..80, rows 34..40 -> 131K bounds)
CORE_131K_X0, CORE_131K_X1 = 72 * 1024, 81 * 1024  # 73728..82944
CORE_131K_Y0, CORE_131K_Y1 = 34 * 1024, 41 * 1024  # 34816..41984
# Expanded Dense Urban Core (IIMA/Vastrapur/Navrangpura/CG Rd/Paldi/Walled City/Kalupur/Kankaria/Maninagar/Shahibaug)
URBAN_131K_X0, URBAN_131K_X1 = 58000, 88000
URBAN_131K_Y0, URBAN_131K_Y1 = 27000, 46000
BHADRA_65K = (38555.8, 18594.8)
BHADRA_131K = (77111.6, 37189.6)
ATAL_131K = (78054.8, 40046.0)
CORE_CENTER_131K = (0.5 * (BHADRA_131K[0] + ATAL_131K[0]), 0.5 * (BHADRA_131K[1] + ATAL_131K[1]))

HERO_SLUGS = [
    "atal-bridge",
    "jama-masjid",
    "bhadra-fort",
    "teen-darwaja",
    "sidi-saiyyed-mosque",
    "ellis-bridge",
    "manek-chowk",
]

# Verbatim verified V2 prompt (golden-ochre domes, NO "black Sintex water tanks").
PC_PROMPT_V2 = (
    "You are redrawing one tile of a large isometric pixel-art map of Amdavad (Ahmedabad), India. "
    "The input image is a clean procedural render: treat it as the exact layout. Every building footprint, "
    "building height, warm golden sandstone dome, arch, courtyard, bridge, road, tree and water body must stay "
    "in exactly the same position, size, shape and colour family so neighbouring tiles line up. Do not add, "
    "remove, move or resize buildings or roads. Keep all mosque and temple domes warm golden-ochre carved "
    "sandstone, never black or dark grey. "
    "The flat colours and untextured boxes in the input are only placeholders: redraw EVERY part of the tile "
    "in rich hand-made isometric pixel-art detail in the spirit of SimCity 2000 and RollerCoaster Tycoon at "
    "very high detail: recessed window frames and iron window grills, concrete chhajja sunshades, balconies "
    "with railings, carved wooden pol jharokhas, ground-floor shopfronts with colourful signboards, striped "
    "awnings and rolling shutters, weathered warm sandstone and monsoon stains on plaster walls, stair cabins "
    "and laundry lines on flat terraces, compound walls, power poles, green-and-yellow auto-rickshaws, red AMTS "
    "buses, two-wheelers, pedestrians, street vendors and chai stalls. Warm afternoon light from the left, "
    "crisp clean pixels, dark pixel-art outlines, no blur, no text overlays, no border."
)

PC_PROMPT_WATER = (
    "You are redrawing one tile of a large isometric pixel-art map of Amdavad (Ahmedabad), India "
    "featuring open river or lake water and waterfront banks or bridges. The input image is the exact "
    "layout: keep all turquoise water 100% flat, open and empty — NEVER draw buildings, domes, vehicles, "
    "shops, awnings or people on water. Keep every bridge strictly as a clean open-span steel, concrete, "
    "or colourful kite-truss bridge preserving its exact structure and colours — NEVER turn a bridge into "
    "a building wall or add shops or laundry onto a bridge. Redraw ONLY the land buildings, riverfront "
    "promenades, parks, trees, and roads in crisp hand-made isometric pixel-art detail (SimCity 2000 and "
    "RollerCoaster Tycoon style) with warm sandstone and stucco textures, recessed windows, chhajja "
    "sunshades, and crisp dark pixel-art outlines. Warm afternoon light from the left, crisp clean pixels, "
    "no blur, no text overlays, no border."
)

STOP_REQUESTED = False


def _handle_stop(signum, _frame):
    global STOP_REQUESTED
    STOP_REQUESTED = True
    log(f"Received signal {signum}; will publish current progress and exit cleanly after active window.")


def log(msg: str):
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def build_grid_positions(total_span: int, win: int = WIN_SRC, step: int = STEP_SRC) -> list[int]:
    pos = list(range(0, total_span - win + 1, step))
    if pos[-1] != total_span - win:
        pos.append(total_span - win)
    return pos


G1_XS = build_grid_positions(SRC1_W, WIN_SRC, STEP_SRC)  # 146 cols
G1_YS = build_grid_positions(SRC1_H, WIN_SRC, STEP_SRC)  # 73 rows
G2_XS = build_grid_positions(SRC2_W, WIN_SRC, STEP_SRC)  # 73 cols
G2_YS = build_grid_positions(SRC2_H, WIN_SRC, STEP_SRC)  # 37 rows


def _compute_water_mask(src_rgb: np.ndarray) -> np.ndarray:
    """Return a uint8 (0/255) mask of contiguous open river/lake water with small ripple dashes filled."""
    sr = src_rgb[:, :, 0].astype(np.int16)
    sg = src_rgb[:, :, 1].astype(np.int16)
    sb = src_rgb[:, :, 2].astype(np.int16)
    src_water_raw = ((sb - sr > 26) & (sg - sr > 32) & (sg > 150) & (sb > 150) & (sr < 175)).astype(np.uint8)
    nl, labels, stats, _ = cv2.connectedComponentsWithStats(src_water_raw, connectivity=8)
    clean_w = np.zeros_like(src_water_raw)
    for idx in range(1, nl):
        if stats[idx, cv2.CC_STAT_AREA] >= 1800:
            clean_w[labels == idx] = 255
    if clean_w.max() == 0:
        return clean_w
    # Fill tiny 1-3px ripple dashes inside open water without bridging across 80-200px bridges
    return cv2.morphologyEx(clean_w, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))


def _ink_enhance(src_rgb: np.ndarray) -> np.ndarray:
    """Apply subtle unsharp mask + Sobel dark ink outlines matching pixel-art style."""
    f = src_rgb.astype(np.float32)
    blur = cv2.GaussianBlur(f, (3, 3), 0.8)
    sharp = np.clip(f + 0.45 * (f - blur), 0.0, 255.0)
    gray = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad = np.sqrt(gx * gx + gy * gy)
    edge = np.clip((grad - 46.0) / 150.0, 0.0, 0.36)[:, :, None]
    ink_col = np.array([52.0, 38.0, 32.0], dtype=np.float32)[None, None, :]
    return np.clip(sharp * (1.0 - edge) + ink_col * edge, 0, 255).astype(np.uint8)


def lock_hue_and_water(src_rgb: np.ndarray, gen_rgb: np.ndarray, is_atal_bridge: bool = False) -> np.ndarray:
    """Keep 100% of Flux's crisp pixel-art luminance L, fix stone/fake-blue chroma, replace water 100% opaquely, and preserve Atal Bridge truss."""
    sr, sg, sb = src_rgb[:, :, 0].astype(np.int16), src_rgb[:, :, 1].astype(np.int16), src_rgb[:, :, 2].astype(np.int16)
    gr, gg, gb = gen_rgb[:, :, 0].astype(np.int16), gen_rgb[:, :, 1].astype(np.int16), gen_rgb[:, :, 2].astype(np.int16)

    # 1) Warm sandstone/ochre in source (R > B + 35) that turned dark charcoal/grey or green in gen
    src_warm = (sr - sb > 35) & (sr > 160) & (sg > 120)
    gen_lost_warm = (gr - gb < 16) | (gg - gr > 10)
    fix_chroma = (src_warm & gen_lost_warm).astype(np.float32)

    # 2) Non-water in source that turned cyan/blue
    src_water_raw = ((sb - sr > 26) & (sg - sr > 32) & (sg > 150) & (sb > 150) & (sr < 175)).astype(np.uint8)
    gen_fake_blue = (src_water_raw == 0) & (gb - gr > 24) & (gb > 130)
    fix_chroma = np.maximum(fix_chroma, gen_fake_blue.astype(np.float32))

    out = gen_rgb.copy()
    if fix_chroma.max() > 0:
        w = cv2.GaussianBlur(fix_chroma, (9, 9), 2.0)[:, :, None]
        s_lab = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
        g_lab = cv2.cvtColor(out, cv2.COLOR_RGB2LAB).astype(np.float32)
        # Boost L slightly if warm sandstone got crushed pitch-black (black tank hallucination)
        l_lift = np.where((src_warm & (gr < 85))[:, :, None], 0.55 * s_lab[:, :, 0:1] + 0.45 * g_lab[:, :, 0:1], g_lab[:, :, 0:1])
        ab_fix = g_lab[:, :, 1:] * (1.0 - w * 0.90) + s_lab[:, :, 1:] * (w * 0.90)
        merged = np.concatenate([l_lift, ab_fix], axis=2)
        out = cv2.cvtColor(np.clip(merged, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)

    # 3) 100% opaque contiguous river/lake water replacement (zero ghosted underwater buildings/vehicles)
    water_filled = _compute_water_mask(src_rgb)
    if water_filled.max() > 0:
        clean_e = cv2.erode(water_filled, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
        wa = np.clip(cv2.GaussianBlur(clean_e.astype(np.float32) / 255.0, (5, 5), 1.1), 0.0, 1.0)[:, :, None]
        out = np.clip(out.astype(np.float32) * (1.0 - wa) + src_rgb.astype(np.float32) * wa, 0, 255).astype(np.uint8)

        # 4) Preserve Atal Bridge's colourful kite-truss geometry cleanly across open water
        if is_atal_bridge:
            closed_bridge = cv2.morphologyEx(
                water_filled,
                cv2.MORPH_CLOSE,
                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (225, 225)),
            )
            bridge_raw = ((closed_bridge > 0) & (water_filled == 0)).astype(np.uint8) * 255
            if bridge_raw.max() > 0:
                bridge_raw = cv2.dilate(bridge_raw, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)), iterations=1)
                bridge_mask = np.clip(cv2.GaussianBlur(bridge_raw.astype(np.float32) / 255.0, (7, 7), 1.5), 0.0, 1.0)
                ba = (bridge_mask * 0.92)[:, :, None]
                inked = _ink_enhance(src_rgb).astype(np.float32)
                out = np.clip(out.astype(np.float32) * (1.0 - ba) + inked * ba, 0, 255).astype(np.uint8)
    return out


def read_src_crop(src_dir: Path, max_col: int, max_row: int, x0: int, y0: int, w: int = WIN_SRC, h: int = WIN_SRC) -> np.ndarray:
    canvas = np.full((h, w, 3), (0xF1, 0xDD, 0xB9), dtype=np.uint8)
    c0, c1 = max(0, x0 // TILE_SIZE), min(max_col, (x0 + w - 1) // TILE_SIZE)
    r0, r1 = max(0, y0 // TILE_SIZE), min(max_row, (y0 + h - 1) // TILE_SIZE)
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            p = src_dir / f"{c}_{r}.png"
            if not p.exists():
                raise FileNotFoundError(f"Missing source tile {p}")
            tile = np.asarray(Image.open(p).convert("RGB"))
            tx0, ty0 = c * TILE_SIZE, r * TILE_SIZE
            ix0, iy0 = max(x0, tx0), max(y0, ty0)
            ix1, iy1 = min(x0 + w, tx0 + TILE_SIZE), min(y0 + h, ty0 + TILE_SIZE)
            if ix1 > ix0 and iy1 > iy0:
                canvas[iy0 - y0 : iy1 - y0, ix0 - x0 : ix1 - x0] = tile[
                    iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0
                ]
    return canvas


def inject_neighbors_1536(
    inp_1536: np.ndarray,
    gx: int,
    gy: int,
    gxs: list[int],
    gys: list[int],
    win_dir: Path,
    prefix: str,
) -> np.ndarray:
    """Seed overlapping borders from already-rendered orthogonal neighbor windows at 1536px scale."""
    out = inp_1536.astype(np.float32)
    x0, y0 = gxs[gx], gys[gy]
    scale = GEN_SIZE / WIN_SRC  # 1.5
    seed_w, feather = 144, 42
    for ngx, ngy in ((gx - 1, gy), (gx + 1, gy), (gx, gy - 1), (gx, gy + 1)):
        if ngx < 0 or ngy < 0 or ngx >= len(gxs) or ngy >= len(gys):
            continue
        p = win_dir / f"{prefix}_{ngx}_{ngy}.webp"
        if not p.exists():
            continue
        nx0, ny0 = gxs[ngx], gys[ngy]
        ix0, iy0 = max(x0, nx0), max(y0, ny0)
        ix1, iy1 = min(x0 + WIN_SRC, nx0 + WIN_SRC), min(y0 + WIN_SRC, ny0 + WIN_SRC)
        if ix1 <= ix0 or iy1 <= iy0:
            continue
        nb = np.asarray(Image.open(p).convert("RGB").resize((GEN_SIZE, GEN_SIZE), Image.Resampling.LANCZOS), dtype=np.float32)
        sx0 = int(round((ix0 - x0) * scale))
        sy0 = int(round((iy0 - y0) * scale))
        sx1 = int(round((ix1 - x0) * scale))
        sy1 = int(round((iy1 - y0) * scale))
        nsx0 = int(round((ix0 - nx0) * scale))
        nsy0 = int(round((iy0 - ny0) * scale))
        nsx1 = nsx0 + (sx1 - sx0)
        nsy1 = nsy0 + (sy1 - sy0)
        if nsx1 > GEN_SIZE or nsy1 > GEN_SIZE:
            continue
        nb_crop = nb[nsy0:nsy1, nsx0:nsx1]
        oh, ow = sy1 - sy0, sx1 - sx0
        if oh <= 0 or ow <= 0:
            continue
        mask = np.zeros((oh, ow), dtype=np.float32)
        if ngx < gx:
            w_eff = min(seed_w, ow); f = min(feather, w_eff)
            mask[:, :w_eff] = 1.0
            mask[:, w_eff - f : w_eff] = np.linspace(1.0, 0.0, f)[None, :]
        elif ngx > gx:
            w_eff = min(seed_w, ow); f = min(feather, w_eff)
            mask[:, -w_eff:] = 1.0
            mask[:, ow - w_eff : ow - w_eff + f] = np.linspace(0.0, 1.0, f)[None, :]
        elif ngy < gy:
            h_eff = min(seed_w, oh); f = min(feather, h_eff)
            mask[:h_eff, :] = 1.0
            mask[h_eff - f : h_eff, :] = np.linspace(1.0, 0.0, f)[:, None]
        elif ngy > gy:
            h_eff = min(seed_w, oh); f = min(feather, h_eff)
            mask[-h_eff:, :] = 1.0
            mask[oh - h_eff : oh - h_eff + f, :] = np.linspace(0.0, 1.0, f)[:, None]
        m3 = mask[:, :, None]
        out[sy0:sy1, sx0:sx1] = out[sy0:sy1, sx0:sx1] * (1.0 - m3) + nb_crop * m3
    return np.clip(out, 0, 255).astype(np.uint8)


def _containing_window(px: float, py: float, gxs: list[int], gys: list[int]) -> tuple[int, int]:
    gx = min(range(len(gxs)), key=lambda i: abs(gxs[i] + WIN_SRC * 0.5 - px))
    gy = min(range(len(gys)), key=lambda j: abs(gys[j] + WIN_SRC * 0.5 - py))
    return (gx, gy)


def build_p1_priority_windows() -> list[tuple[int, int]]:
    vd = json.loads(VIEWER_DATA_PATH.read_text())
    places = vd.get("places", [])
    by_slug = {p["slug"]: p for p in places}

    ordered: list[tuple[int, int]] = []
    seen: set[tuple[int, int]] = set()

    def push(w: tuple[int, int]):
        if 0 <= w[0] < len(G1_XS) and 0 <= w[1] < len(G1_YS) and w not in seen:
            seen.add(w)
            ordered.append(w)

    # 0. V5 verification hotspot head cluster (first ~24 windows prove every reported fix immediately!)
    # Sardar Patel Stadium 3x3 (center 69,40), IIM Ahmedabad 3x3 (center 60,49), M.J. Library 3x3 (center 81,43)
    for cx, cy in ((69, 40), (60, 49), (81, 43)):
        push((cx, cy))
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)):
            push((cx + dx, cy + dy))

    # 1. Hero landing cluster: exact window for each of the 7 hero landmarks + Atal Bridge span ring
    for slug in HERO_SLUGS:
        p = by_slug.get(slug)
        if p:
            push(_containing_window(float(p["x"]) * 4.0, float(p["y"]) * 4.0, G1_XS, G1_YS))
    atal = by_slug.get("atal-bridge")
    if atal:
        ax, ay = _containing_window(float(atal["x"]) * 4.0, float(atal["y"]) * 4.0, G1_XS, G1_YS)
        for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
            push((ax + dx, ay + dy))

    # 2. Central Walled City & Sabarmati Riverfront Core
    core = [
        (gx, gy)
        for gy, wy0 in enumerate(G1_YS) if wy0 + WIN_SRC > CORE_131K_Y0 and wy0 < CORE_131K_Y1
        for gx, wx0 in enumerate(G1_XS) if wx0 + WIN_SRC > CORE_131K_X0 and wx0 < CORE_131K_X1
    ]
    core.sort(key=lambda g: math.hypot(G1_XS[g[0]] + 512 - CORE_CENTER_131K[0], G1_YS[g[1]] + 512 - CORE_CENTER_131K[1]))
    for w in core:
        push(w)

    # 3. All 77 Landmark Districts (±384 px around each pin in 131K coords)
    lm_wins: set[tuple[int, int]] = set()
    for p in places:
        px, py = float(p["x"]) * 4.0, float(p["y"]) * 4.0
        for gy, wy0 in enumerate(G1_YS):
            if wy0 - 384 <= py <= wy0 + WIN_SRC + 384:
                for gx, wx0 in enumerate(G1_XS):
                    if wx0 - 384 <= px <= wx0 + WIN_SRC + 384:
                        lm_wins.add((gx, gy))
    for w in sorted(lm_wins, key=lambda g: math.hypot(G1_XS[g[0]] + 512 - BHADRA_131K[0], G1_YS[g[1]] + 512 - BHADRA_131K[1])):
        push(w)

    # 4. Expanded Dense Urban Core (keeps first 291 windows in identical order, fills 880 contiguous 8 px/m windows)
    urban = [
        (gx, gy)
        for gy, wy0 in enumerate(G1_YS) if wy0 + WIN_SRC > URBAN_131K_Y0 and wy0 < URBAN_131K_Y1
        for gx, wx0 in enumerate(G1_XS) if wx0 + WIN_SRC > URBAN_131K_X0 and wx0 < URBAN_131K_X1
    ]
    urban.sort(key=lambda g: math.hypot(G1_XS[g[0]] + 512 - BHADRA_131K[0], G1_YS[g[1]] + 512 - BHADRA_131K[1]))
    for w in urban:
        push(w)

    return ordered


def build_p2_priority_windows() -> list[tuple[int, int]]:
    all_wins = [(gx, gy) for gy in range(len(G2_YS)) for gx in range(len(G2_XS))]
    all_wins.sort(key=lambda g: math.hypot(G2_XS[g[0]] + 512 - BHADRA_65K[0], G2_YS[g[1]] + 512 - BHADRA_65K[1]))
    return all_wins


def ensure_l17_tiles_for_windows(windows: list[tuple[int, int]]):
    needed: set[tuple[int, int]] = set()
    for gx, gy in windows:
        x0, y0 = G1_XS[gx], G1_YS[gy]
        c0, c1 = max(0, x0 // TILE_SIZE), min(255, (x0 + WIN_SRC - 1) // TILE_SIZE)
        r0, r1 = max(0, y0 // TILE_SIZE), min(127, (y0 + WIN_SRC - 1) // TILE_SIZE)
        for r in range(r0, r1 + 1):
            for c in range(c0, c1 + 1):
                dst = PAINTJS_131K_DIR / f"{c}_{r}.png"
                if not (dst.exists() and dst.stat().st_size > 200):
                    needed.add((c, r))
    if not needed:
        return
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    NEEDED_L17_PATH.write_text(json.dumps(sorted([c, r] for c, r in needed)))
    log(f"Auto-baking {len(needed)} missing L17 (4.0 px/m) paint.js source tiles via Chrome...")
    subprocess.run(
        ["python3", "-u", str(BAKE_131K_SCRIPT), "--tiles-file", str(NEEDED_L17_PATH), "--skip-existing"],
        check=True,
    )


def load_mlx_model():
    from mflux.models.common.config.model_config import ModelConfig
    from mflux.models.flux2.variants.edit.flux2_klein_edit import Flux2KleinEdit

    log(f"Loading MLX model {MODEL_ID}...")
    t0 = time.time()
    m = Flux2KleinEdit(quantize=None, model_path=MODEL_ID, model_config=ModelConfig.flux2_klein_4b())
    log(f"MLX model loaded in {time.time() - t0:.2f}s")
    return m


def generate_1536_v2(model, inp_1536: np.ndarray, seed: int, prompt: str = PC_PROMPT_V2) -> np.ndarray:
    import mlx.core as mx

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        in_path = tf.name
    try:
        Image.fromarray(inp_1536).save(in_path)
        out = model.generate_image(
            seed=seed,
            prompt=prompt,
            num_inference_steps=STEPS,
            height=GEN_SIZE,
            width=GEN_SIZE,
            guidance=GUIDANCE,
            image_paths=[in_path],
        )
        gen = np.asarray(out.image.convert("RGB"))
    finally:
        try:
            os.unlink(in_path)
        except OSError:
            pass
        mx.clear_cache()
        gc.collect()
    return gen


def _feather_weight(gx: int, gy: int, nx: int, ny: int) -> np.ndarray:
    """Tight 48px smoothstep ramp centered at the midpoint (104..152 inside the 256px overlap)."""
    wx = np.ones(WIN_OUT, dtype=np.float32)
    wy = np.ones(WIN_OUT, dtype=np.float32)
    ramp = np.sin(np.linspace(0.0, math.pi / 2, 48)) ** 2
    if gx > 0:
        wx[:104] = 0.0
        wx[104:152] = ramp
    if gx < nx - 1:
        wx[-104:] = 0.0
        wx[-152:-104] = ramp[::-1]
    if gy > 0:
        wy[:104] = 0.0
        wy[104:152] = ramp
    if gy < ny - 1:
        wy[-104:] = 0.0
        wy[-152:-104] = ramp[::-1]
    return np.outer(wy, wx)


def _window_alpha(gx: int, gy: int, win_set: set[tuple[int, int]], nx: int, ny: int, fade: int = 96) -> np.ndarray:
    ax = np.ones(WIN_OUT, dtype=np.float32)
    ay = np.ones(WIN_OUT, dtype=np.float32)
    if gx > 0 and (gx - 1, gy) not in win_set:
        ax[:fade] = np.sin(np.linspace(0.0, math.pi / 2, fade)) ** 2
    if gx < nx - 1 and (gx + 1, gy) not in win_set:
        ax[-fade:] = np.sin(np.linspace(math.pi / 2, 0.0, fade)) ** 2
    if gy > 0 and (gx, gy - 1) not in win_set:
        ay[:fade] = np.sin(np.linspace(0.0, math.pi / 2, fade)) ** 2
    if gy < ny - 1 and (gx, gy + 1) not in win_set:
        ay[-fade:] = np.sin(np.linspace(math.pi / 2, 0.0, fade)) ** 2
    return np.outer(ay, ax)


def _existing_windows(win_dir: Path, prefix: str) -> set[tuple[int, int]]:
    out: set[tuple[int, int]] = set()
    if not win_dir.exists():
        return out
    for p in win_dir.glob(f"{prefix}_*_*.webp"):
        parts = p.stem.split("_")
        if len(parts) == 3:
            out.add((int(parts[1]), int(parts[2])))
    return out


def _shard_tile_path(level: int, col: int, row: int) -> Path:
    return SHARDS_ROOT / f"tiles-{col % SHARDS}" / "tiles" / str(level) / f"{col}_{row}.webp"


def _save_webp_tile(dst: Path, rgb: np.ndarray, alpha_u8: np.ndarray, quality: int = 88):
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".webp.tmp")
    if int(alpha_u8.min()) >= 250:
        Image.fromarray(rgb, mode="RGB").save(tmp, format="WEBP", quality=quality, method=4)
    else:
        Image.fromarray(np.dstack([rgb, alpha_u8]), mode="RGBA").save(tmp, format="WEBP", quality=quality, method=4)
    tmp.replace(dst)


def _load_state() -> dict:
    if STATE_PATH.exists():
        try:
            d = json.loads(STATE_PATH.read_text())
            d.setdefault("rev", 0)
            d.setdefault("seen", [])
            d.setdefault("rv", {})
            d.setdefault("p1_total_target", 0)
            d.setdefault("p2_total_target", 0)
            return d
        except Exception:
            pass
    return {"rev": 0, "seen": [], "rv": {}, "p1_total_target": 0, "p2_total_target": 0}


def _save_state(state: dict):
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(state, separators=(",", ":")))
    tmp.replace(STATE_PATH)


def _tiles_touched_by_win(gx: int, gy: int, gxs: list[int], gys: list[int]) -> list[tuple[int, int]]:
    x0, y0 = gxs[gx] * 2, gys[gy] * 2
    tc0, tc1 = x0 // TILE_SIZE, (x0 + WIN_OUT - 1) // TILE_SIZE
    tr0, tr1 = y0 // TILE_SIZE, (y0 + WIN_OUT - 1) // TILE_SIZE
    return [(tc, tr) for tr in range(tr0, tr1 + 1) for tc in range(tc0, tc1 + 1)]


def _blend_windows_into_tile(
    tc: int,
    tr: int,
    touching_wins: list[tuple[int, int]],
    gxs: list[int],
    gys: list[int],
    win_set: set[tuple[int, int]],
    win_dir: Path,
    prefix: str,
    lru: dict[tuple[str, int, int], np.ndarray],
) -> tuple[np.ndarray, np.ndarray] | None:
    tx0, ty0 = tc * TILE_SIZE, tr * TILE_SIZE
    acc = np.zeros((TILE_SIZE, TILE_SIZE, 3), dtype=np.float32)
    wsum = np.zeros((TILE_SIZE, TILE_SIZE, 1), dtype=np.float32)
    amax = np.zeros((TILE_SIZE, TILE_SIZE), dtype=np.float32)
    nx, ny = len(gxs), len(gys)

    for gx, gy in touching_wins:
        p = win_dir / f"{prefix}_{gx}_{gy}.webp"
        if not p.exists():
            continue
        wx0, wy0 = gxs[gx] * 2, gys[gy] * 2
        ix0, iy0 = max(tx0, wx0), max(ty0, wy0)
        ix1, iy1 = min(tx0 + TILE_SIZE, wx0 + WIN_OUT), min(ty0 + TILE_SIZE, wy0 + WIN_OUT)
        if ix1 <= ix0 or iy1 <= iy0:
            continue
        ck = (prefix, gx, gy)
        if ck not in lru:
            if len(lru) >= 24:
                lru.pop(next(iter(lru)))
            lru[ck] = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32)
        w_arr = lru[ck]
        wt = _feather_weight(gx, gy, nx, ny)
        wa = _window_alpha(gx, gy, win_set, nx, ny, fade=96)
        sub_rgb = w_arr[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0]
        sub_wa = wa[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0]
        sub_wt = (wt[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0] * np.maximum(sub_wa, 1e-3))[:, :, None]
        acc[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] += sub_rgb * sub_wt
        wsum[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] += sub_wt
        amax[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] = np.maximum(
            amax[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0],
            sub_wa,
        )

    if float(amax.max()) < 0.02:
        return None
    rgb = np.clip(acc / np.maximum(wsum, 1e-5), 0, 255).astype(np.uint8)
    alpha_u8 = np.clip(amax * 255.0, 0, 255).astype(np.uint8)
    return rgb, alpha_u8


def _git_push_shard(wt: Path, branch: str, msg: str, retries: int = 3):
    st = subprocess.run(["git", "-C", str(wt), "status", "--porcelain"], capture_output=True, text=True, check=True)
    if not st.stdout.strip():
        return False
    subprocess.run(["git", "-C", str(wt), "add", "-A"], check=True)
    subprocess.run(["git", "-C", str(wt), "commit", "--amend", "--no-edit", "-m", msg], check=True)
    last_err = None
    for attempt in range(1, retries + 1):
        res = subprocess.run(
            ["git", "-C", str(wt), "push", "--force", "origin", branch],
            capture_output=True,
            text=True,
        )
        if res.returncode == 0:
            return True
        last_err = res.stderr.strip() or res.stdout.strip()
        wait_s = 5 * attempt
        log(f"  WARN push {branch} attempt {attempt}/{retries} failed: {last_err}; retrying in {wait_s}s")
        time.sleep(wait_s)
    raise RuntimeError(f"Failed to push {branch} after {retries} attempts: {last_err}")


# Bespoke paint.js?v=17 cricket stadiums locked cleanly into stitched L18/L17 tiles (65K world coords)
# Each entry: (name, cx65, cy65, rx65, ry65, pylons_65k_abs)
_BESPOKE_STADIUMS = [
    (
        "sardar-patel-stadium",
        31086.0,
        18235.0,
        330.0,
        175.0,
        [
            (31086.0 - 255.0 - 14.0, 18247.0 - 118.0 - 82.0, 31086.0 - 255.0 + 14.0, 18247.0 - 118.0 + 6.0),
            (31086.0 + 255.0 - 14.0, 18247.0 - 118.0 - 82.0, 31086.0 + 255.0 + 14.0, 18247.0 - 118.0 + 6.0),
            (31086.0 - 255.0 - 14.0, 18247.0 + 112.0 - 82.0, 31086.0 - 255.0 + 14.0, 18247.0 + 112.0 + 6.0),
            (31086.0 + 255.0 - 14.0, 18247.0 + 112.0 - 82.0, 31086.0 + 255.0 + 14.0, 18247.0 + 112.0 + 6.0),
        ],
    ),
    (
        "narendra-modi-stadium",
        27138.0,
        9338.0,
        422.0,
        216.0,
        [],
    ),
]


def _apply_bespoke_stadium_lock(level: int, tc: int, tr: int, rgb: np.ndarray) -> np.ndarray:
    """Composite crisp paint.js?v=17 bespoke stadium geometry over stitched L18/L17 tiles."""
    if level == 18:
        scale = 4.0  # 262K / 65K
        src_dir = PAINTJS_131K_DIR
        blur_k, blur_s = (21, 21), 4.0
    elif level == 17:
        scale = 2.0  # 131K / 65K
        src_dir = PAINTJS_65K_DIR
        blur_k, blur_s = (11, 11), 2.0
    else:
        return rgb

    tx0_65 = (tc * TILE_SIZE) / scale
    ty0_65 = (tr * TILE_SIZE) / scale
    span_65 = TILE_SIZE / scale
    tx1_65 = tx0_65 + span_65
    ty1_65 = ty0_65 + span_65

    pad = 16.0
    hits = []
    for st in _BESPOKE_STADIUMS:
        _name, cx, cy, rx, ry, pylons = st
        bx0, bx1 = cx - rx - pad, cx + rx + pad
        by0, by1 = cy - ry - pad, cy + ry + pad
        for px0, py0, px1, py1 in pylons:
            bx0, bx1 = min(bx0, px0 - pad), max(bx1, px1 + pad)
            by0, by1 = min(by0, py0 - pad), max(by1, py1 + pad)
        if tx1_65 > bx0 and tx0_65 < bx1 and ty1_65 > by0 and ty0_65 < by1:
            hits.append(st)
    if not hits:
        return rgb

    src_path = src_dir / f"{tc // 2}_{tr // 2}.png"
    if not src_path.exists():
        return rgb
    src_full = Image.open(src_path).convert("RGB")
    ox = (tc % 2) * (TILE_SIZE // 2)
    oy = (tr % 2) * (TILE_SIZE // 2)
    src_up = np.asarray(
        src_full.crop((ox, oy, ox + TILE_SIZE // 2, oy + TILE_SIZE // 2)).resize(
            (TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS
        ),
        dtype=np.float32,
    )
    blur = cv2.GaussianBlur(src_up, (3, 3), 0.8)
    src_sharp = np.clip(src_up + 0.35 * (src_up - blur), 0.0, 255.0)

    mask = np.zeros((TILE_SIZE, TILE_SIZE), dtype=np.float32)
    yy, xx = np.mgrid[0:TILE_SIZE, 0:TILE_SIZE]
    for _name, cx, cy, rx, ry, pylons in hits:
        lcx = cx * scale - tc * TILE_SIZE
        lcy = cy * scale - tr * TILE_SIZE
        lrx = rx * scale
        lry = ry * scale
        inside = (((xx - lcx) / lrx) ** 2 + ((yy - lcy) / lry) ** 2) <= 1.0
        mask[inside] = 1.0
        for px0, py0, px1, py1 in pylons:
            ix0 = max(0, int(math.floor(px0 * scale - tc * TILE_SIZE)))
            iy0 = max(0, int(math.floor(py0 * scale - tr * TILE_SIZE)))
            ix1 = min(TILE_SIZE, int(math.ceil(px1 * scale - tc * TILE_SIZE)))
            iy1 = min(TILE_SIZE, int(math.ceil(py1 * scale - tr * TILE_SIZE)))
            if ix1 > ix0 and iy1 > iy0:
                mask[iy0:iy1, ix0:ix1] = 1.0

    if float(mask.max()) <= 0.0:
        return rgb
    alpha = np.clip(cv2.GaussianBlur(mask, blur_k, blur_s), 0.0, 1.0)[:, :, None]
    out = rgb.astype(np.float32) * (1.0 - alpha) + src_sharp * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def _scan_all_shard_tiles() -> dict[str, list[str]]:
    by_level: dict[str, set[str]] = {str(l): set() for l in range(MIN_LEVEL, MAX_LEVEL + 1)}
    for i in range(SHARDS):
        base = SHARDS_ROOT / f"tiles-{i}" / "tiles"
        if not base.exists():
            continue
        for lvl in range(MIN_LEVEL, MAX_LEVEL + 1):
            ldir = base / str(lvl)
            if not ldir.exists():
                continue
            s = by_level[str(lvl)]
            for p in ldir.glob("*.webp"):
                s.add(p.stem)
    return {str(l): sorted(by_level[str(l)]) for l in range(MAX_LEVEL, MIN_LEVEL - 1, -1) if by_level[str(l)]}


def publish_batch(
    dirty_p1: set[tuple[int, int]],
    dirty_p2: set[tuple[int, int]],
    rebuild_all: bool = False,
    push: bool = True,
    p1_target_count: int = 0,
    p2_target_count: int = 0,
):
    t0 = time.time()
    p1_set = _existing_windows(P1_WIN_DIR, "p1")
    p2_set = _existing_windows(P2_WIN_DIR, "p2")
    if not p1_set and not p2_set:
        log("No rendered windows to publish yet.")
        return

    if rebuild_all:
        dirty_p1 = set(p1_set)
        dirty_p2 = set(p2_set)

    # Expand dirty windows to include existing 8-neighbors (for border alpha feather changes)
    def expand(dirty: set[tuple[int, int]], full: set[tuple[int, int]]) -> set[tuple[int, int]]:
        out = set(dirty)
        for gx, gy in dirty:
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    nb = (gx + dx, gy + dy)
                    if nb in full:
                        out.add(nb)
        return out

    p1_exp = expand(dirty_p1, p1_set)
    p2_exp = expand(dirty_p2, p2_set)

    # Index all existing windows to L18/L17 tiles for constant-memory tile blending
    p1_by_tile: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for gx, gy in p1_set:
        for tcoord in _tiles_touched_by_win(gx, gy, G1_XS, G1_YS):
            p1_by_tile.setdefault(tcoord, []).append((gx, gy))

    p2_by_tile: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for gx, gy in p2_set:
        for tcoord in _tiles_touched_by_win(gx, gy, G2_XS, G2_YS):
            p2_by_tile.setdefault(tcoord, []).append((gx, gy))

    dirty_l18: set[tuple[int, int]] = set()
    for gx, gy in p1_exp:
        dirty_l18.update(_tiles_touched_by_win(gx, gy, G1_XS, G1_YS))

    dirty_l17: set[tuple[int, int]] = {(c // 2, r // 2) for c, r in dirty_l18}
    for gx, gy in p2_exp:
        dirty_l17.update(_tiles_touched_by_win(gx, gy, G2_XS, G2_YS))

    state = _load_state()
    state["rev"] = int(state.get("rev", 0)) + 1
    rev = state["rev"]
    seen_set = set(state.get("seen", []))
    rv_map = dict(state.get("rv", {}))
    lru: dict[tuple[str, int, int], np.ndarray] = {}

    def record_written(lvl: int, tc: int, tr: int):
        k = f"{lvl}/{tc}_{tr}"
        if lvl in (17, 18):
            if k in seen_set:
                rv_map[k] = rev
            else:
                seen_set.add(k)

    # 1. Stitch dirty L18 tiles from Phase 1
    w18 = 0
    for tc, tr in sorted(dirty_l18):
        res = _blend_windows_into_tile(tc, tr, p1_by_tile.get((tc, tr), []), G1_XS, G1_YS, p1_set, P1_WIN_DIR, "p1", lru)
        if res is None:
            continue
        rgb, alpha_u8 = res
        rgb = _apply_bespoke_stadium_lock(18, tc, tr, rgb)
        _save_webp_tile(_shard_tile_path(18, tc, tr), rgb, alpha_u8, quality=88)
        record_written(18, tc, tr)
        w18 += 1

    # 2. Stitch dirty L17 tiles (Phase 2 base, with 2x2 L18 Phase 1 children composited ON TOP!)
    w17 = 0
    for tc, tr in sorted(dirty_l17):
        base_img: Image.Image | None = None
        p2_wins = p2_by_tile.get((tc, tr), [])
        if p2_wins:
            res = _blend_windows_into_tile(tc, tr, p2_wins, G2_XS, G2_YS, p2_set, P2_WIN_DIR, "p2", lru)
            if res is not None:
                rgb, alpha_u8 = res
                base_img = Image.fromarray(np.dstack([rgb, alpha_u8]), mode="RGBA")

        # Composite any existing L18 children downsampled 1024->512 on top
        c_canvas = Image.new("RGBA", (TILE_SIZE * 2, TILE_SIZE * 2), (0, 0, 0, 0))
        has_child = False
        for dy in (0, 1):
            for dx in (0, 1):
                cp = _shard_tile_path(18, tc * 2 + dx, tr * 2 + dy)
                if cp.exists():
                    c_canvas.paste(Image.open(cp).convert("RGBA"), (dx * TILE_SIZE, dy * TILE_SIZE))
                    has_child = True

        if has_child:
            top = c_canvas.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            if base_img is not None:
                base_img.alpha_composite(top)
                out_img = base_img
            else:
                out_img = top
        else:
            out_img = base_img

        if out_img is None:
            continue
        arr = np.asarray(out_img)
        if int(arr[:, :, 3].max()) < 6:
            continue
        rgb_out = arr[:, :, :3]
        if not has_child:
            rgb_out = _apply_bespoke_stadium_lock(17, tc, tr, rgb_out)
        _save_webp_tile(_shard_tile_path(17, tc, tr), rgb_out, arr[:, :, 3], quality=88)
        record_written(17, tc, tr)
        w17 += 1

    # 3. Bottom-up dirty propagation L16 -> L11
    cur_dirty = set(dirty_l17)
    pyr_counts: dict[int, int] = {18: w18, 17: w17}
    for lvl in range(16, MIN_LEVEL - 1, -1):
        parents = sorted({(c // 2, r // 2) for c, r in cur_dirty})
        next_dirty: set[tuple[int, int]] = set()
        for pc, pr in parents:
            canvas = Image.new("RGBA", (TILE_SIZE * 2, TILE_SIZE * 2), (0, 0, 0, 0))
            has_any = False
            for dy in (0, 1):
                for dx in (0, 1):
                    cp = _shard_tile_path(lvl + 1, pc * 2 + dx, pr * 2 + dy)
                    if cp.exists():
                        canvas.paste(Image.open(cp).convert("RGBA"), (dx * TILE_SIZE, dy * TILE_SIZE))
                        has_any = True
            if not has_any:
                continue
            half = canvas.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            arr = np.asarray(half)
            if int(arr[:, :, 3].max()) < 6:
                continue
            _save_webp_tile(_shard_tile_path(lvl, pc, pr), arr[:, :, :3], arr[:, :, 3], quality=88)
            next_dirty.add((pc, pr))
        pyr_counts[lvl] = len(next_dirty)
        cur_dirty = next_dirty

    # 4. Update state & manifest
    if p1_target_count:
        state["p1_total_target"] = p1_target_count
    if p2_target_count:
        state["p2_total_target"] = p2_target_count
    state["seen"] = sorted(seen_set)
    state["rv"] = rv_map
    _save_state(state)

    tiles_by_level = _scan_all_shard_tiles()
    manifest = {
        "version": 4,
        "rev": rev,
        "model": f"{MODEL_ID} (PC_PROMPT_V2, 6->8 px/m P1 + 3->4 px/m P2, zero ESRGAN)",
        "width": OUT_W,
        "height": OUT_H,
        "tileSize": TILE_SIZE,
        "minLevel": MIN_LEVEL,
        "maxLevel": MAX_LEVEL,
        "shards": SHARDS,
        "stats": {
            "p1WindowsDone": len(p1_set),
            "p1WindowsTarget": int(state.get("p1_total_target", 0)),
            "p2WindowsDone": len(p2_set),
            "p2WindowsTarget": int(state.get("p2_total_target", 0)),
            "l18Tiles": len(tiles_by_level.get("18", [])),
            "l17Tiles": len(tiles_by_level.get("17", [])),
        },
        "zones": [
            {"id": "p1-8ppm", "label": "8.0 px/m Core, Riverfront & 77 Landmark Districts", "windows": len(p1_set)},
            {"id": "p2-4ppm", "label": "4.0 px/m Greater Ahmedabad Metropolitan Fill", "windows": len(p2_set)},
        ],
        "tiles": tiles_by_level,
        "rv": rv_map,
        "updatedAt": int(time.time()),
    }
    MANIFEST_WORKTREE.mkdir(parents=True, exist_ok=True)
    tmp_m = MANIFEST_PATH.with_suffix(".json.tmp")
    tmp_m.write_text(json.dumps(manifest, separators=(",", ":")))
    tmp_m.replace(MANIFEST_PATH)

    log(
        f"Stitched rev={rev} in {time.time() - t0:.1f}s | updated={pyr_counts} | "
        f"totals: P1={len(p1_set)} win ({len(tiles_by_level.get('18', []))} L18), "
        f"P2={len(p2_set)} win ({len(tiles_by_level.get('17', []))} L17)"
    )

    # 5. Atomic ordered push: tiles-0..7 FIRST, tiles-manifest LAST!
    if push:
        pushed = []
        for i in range(SHARDS):
            b = f"tiles-{i}"
            wt = SHARDS_ROOT / b
            if _git_push_shard(wt, b, f"chore: {b} rev {rev} (P1={len(p1_set)}, P2={len(p2_set)})"):
                pushed.append(b)
        _git_push_shard(
            MANIFEST_WORKTREE,
            "tiles-manifest",
            f"chore: ai_cover rev {rev} (P1={len(p1_set)}, P2={len(p2_set)})",
        )
        log(f"Published rev={rev} to GitHub (shards updated: {pushed or 'none'} + tiles-manifest).")


def _p2_covered_by_p1(gx2: int, gy2: int, p1_set: set[tuple[int, int]]) -> bool:
    """Return True if a Phase 2 131K bbox is completely covered by rendered Phase 1 windows."""
    if not p1_set:
        return False
    bx0, by0 = G2_XS[gx2] * 2, G2_YS[gy2] * 2
    bx1, by1 = bx0 + WIN_OUT, by0 + WIN_OUT
    # Sample 4x4 interior grid (margin 64px)
    xs = [bx0 + 64 + (bx1 - bx0 - 128) * i / 3.0 for i in range(4)]
    ys = [by0 + 64 + (by1 - by0 - 128) * j / 3.0 for j in range(4)]
    p1_boxes = [(G1_XS[x], G1_YS[y], G1_XS[x] + WIN_SRC, G1_YS[y] + WIN_SRC) for x, y in p1_set]
    for sy in ys:
        for sx in xs:
            if not any(ax0 <= sx <= ax1 and ay0 <= sy <= ay1 for ax0, ay0, ax1, ay1 in p1_boxes):
                return False
    return True


def _check_and_write_pid(pid_file: str):
    if not pid_file:
        return
    pf = Path(pid_file)
    pf.parent.mkdir(parents=True, exist_ok=True)
    if pf.exists():
        try:
            old_pid = int(pf.read_text().strip())
            os.kill(old_pid, 0)
            log(f"Daemon already running with PID {old_pid} ({pf}); exiting.")
            sys.exit(0)
        except (ValueError, ProcessLookupError, PermissionError):
            pass
    pf.write_text(f"{os.getpid()}\n")


def _render_phase(
    name: str,
    prefix: str,
    todo: list[tuple[int, int]],
    gxs: list[int],
    gys: list[int],
    src_dir: Path,
    src_max_col: int,
    src_max_row: int,
    win_dir: Path,
    quality: int,
    seed_base: int,
    publish_every: int,
    push: bool,
    model_box: list,
    p1_target_count: int,
    p2_target_count: int,
    skip_empty: bool = False,
) -> int:
    win_dir.mkdir(parents=True, exist_ok=True)
    empty_set: set[str] = set()
    if skip_empty and EMPTY_P2_PATH.exists():
        try:
            empty_set = set(json.loads(EMPTY_P2_PATH.read_text()))
        except Exception:
            empty_set = set()

    rendered_total = 0
    dirty_batch: set[tuple[int, int]] = set()
    chunk_size = max(1, publish_every)

    for start in range(0, len(todo), chunk_size):
        if STOP_REQUESTED:
            break
        chunk = todo[start : start + chunk_size]
        # Run each chunk in 2 checkerboard sub-passes so orthogonal neighbors seed cleanly
        ordered_chunk = [w for w in chunk if (w[0] + w[1]) % 2 == 0] + [w for w in chunk if (w[0] + w[1]) % 2 == 1]

        for gx, gy in ordered_chunk:
            if STOP_REQUESTED:
                break
            dst = win_dir / f"{prefix}_{gx}_{gy}.webp"
            if dst.exists() and dst.stat().st_size > 1000:
                continue
            key = f"{gx}_{gy}"
            if skip_empty and key in empty_set:
                continue

            wx0, wy0 = gxs[gx], gys[gy]
            src_1024 = read_src_crop(src_dir, src_max_col, src_max_row, wx0, wy0, WIN_SRC, WIN_SRC)
            if skip_empty and float(src_1024.std()) < 1.5:
                empty_set.add(key)
                EMPTY_P2_PATH.write_text(json.dumps(sorted(empty_set)))
                log(f"  [{name}] empty ground skip g=({gx},{gy})")
                continue

            src_1536 = np.asarray(Image.fromarray(src_1024).resize((GEN_SIZE, GEN_SIZE), Image.Resampling.LANCZOS))
            water_filled = _compute_water_mask(src_1536)
            water_frac = float(water_filled.mean()) / 255.0
            is_atal_bridge = (
                name == "P1"
                and wx0 + WIN_SRC > 76500
                and wx0 < 79100
                and wy0 + WIN_SRC > 39300
                and wy0 < 40800
            )

            t0 = time.time()
            if water_frac >= 0.96:
                fixed_1536 = src_1536
                mode_tag = f"pure-water({water_frac:.0%})"
            else:
                inp_1536 = inject_neighbors_1536(src_1536, gx, gy, gxs, gys, win_dir, prefix)
                if model_box[0] is None:
                    model_box[0] = load_mlx_model()
                prompt = PC_PROMPT_WATER if water_frac >= 0.25 else PC_PROMPT_V2
                seed = seed_base + gy * 97 + gx * 31
                raw_1536 = generate_1536_v2(model_box[0], inp_1536, seed, prompt=prompt)
                fixed_1536 = lock_hue_and_water(src_1536, raw_1536, is_atal_bridge=is_atal_bridge)
                mode_tag = f"water={water_frac:.0%}" + ("+atal" if is_atal_bridge else "")

            out_2048 = Image.fromarray(fixed_1536).resize((WIN_OUT, WIN_OUT), Image.Resampling.LANCZOS)
            tmp = dst.with_suffix(".webp.tmp")
            out_2048.save(tmp, format="WEBP", quality=quality, method=4)
            tmp.replace(dst)

            rendered_total += 1
            dirty_batch.add((gx, gy))
            log(
                f"  [{name}] #{rendered_total} g=({gx},{gy}) src=({wx0},{wy0}) [{mode_tag}] "
                f"dt={time.time() - t0:.1f}s ({len(todo) - start} left in queue)"
            )

        if dirty_batch:
            if name == "P1":
                publish_batch(dirty_batch, set(), push=push, p1_target_count=p1_target_count, p2_target_count=p2_target_count)
            else:
                publish_batch(set(), dirty_batch, push=push, p1_target_count=p1_target_count, p2_target_count=p2_target_count)
            dirty_batch.clear()

    return rendered_total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--phase", choices=["all", "p1", "p2"], default="all")
    ap.add_argument("--limit", type=int, default=0, help="Cap newly rendered windows (0 = unlimited)")
    ap.add_argument("--publish-every", type=int, default=9)
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--publish-only", action="store_true")
    ap.add_argument("--rebuild-all", action="store_true")
    ap.add_argument("--pid-file", type=str, default="")
    args = ap.parse_args()

    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)

    if args.pid_file:
        _check_and_write_pid(args.pid_file)

    WORK_DIR.mkdir(parents=True, exist_ok=True)
    P1_WIN_DIR.mkdir(parents=True, exist_ok=True)
    P2_WIN_DIR.mkdir(parents=True, exist_ok=True)

    p1_all = build_p1_priority_windows()
    p2_all = build_p2_priority_windows()

    if args.publish_only:
        publish_batch(set(), set(), rebuild_all=args.rebuild_all, push=not args.no_push, p1_target_count=len(p1_all), p2_target_count=len(p2_all))
        return

    push = not args.no_push
    remaining_limit = args.limit if args.limit > 0 else 10**9
    model_box = [None]

    if args.phase in ("all", "p1") and remaining_limit > 0 and not STOP_REQUESTED:
        p1_done = _existing_windows(P1_WIN_DIR, "p1")
        p1_todo = [w for w in p1_all if w not in p1_done]
        if args.limit > 0:
            p1_todo = p1_todo[:remaining_limit]
        log(f"Phase 1 (6->8 px/m, L18): {len(p1_done)}/{len(p1_all)} cached, {len(p1_todo)} scheduled")
        if p1_todo:
            ensure_l17_tiles_for_windows(p1_todo)
            n = _render_phase(
                name="P1",
                prefix="p1",
                todo=p1_todo,
                gxs=G1_XS,
                gys=G1_YS,
                src_dir=PAINTJS_131K_DIR,
                src_max_col=255,
                src_max_row=127,
                win_dir=P1_WIN_DIR,
                quality=94,
                seed_base=1411,
                publish_every=args.publish_every,
                push=push,
                model_box=model_box,
                p1_target_count=len(p1_all),
                p2_target_count=len(p2_all),
                skip_empty=False,
            )
            remaining_limit -= n

    if args.phase in ("all", "p2") and remaining_limit > 0 and not STOP_REQUESTED:
        p1_done = _existing_windows(P1_WIN_DIR, "p1")
        p2_done = _existing_windows(P2_WIN_DIR, "p2")
        empty_set = set(json.loads(EMPTY_P2_PATH.read_text())) if EMPTY_P2_PATH.exists() else set()
        p2_todo = [
            w for w in p2_all
            if w not in p2_done
            and f"{w[0]}_{w[1]}" not in empty_set
            and not _p2_covered_by_p1(w[0], w[1], p1_done)
        ]
        if args.limit > 0:
            p2_todo = p2_todo[:remaining_limit]
        log(f"Phase 2 (3->4 px/m, L17): {len(p2_done)}/{len(p2_all)} cached, {len(p2_todo)} scheduled (empty skipped={len(empty_set)})")
        if p2_todo:
            _render_phase(
                name="P2",
                prefix="p2",
                todo=p2_todo,
                gxs=G2_XS,
                gys=G2_YS,
                src_dir=PAINTJS_65K_DIR,
                src_max_col=127,
                src_max_row=63,
                win_dir=P2_WIN_DIR,
                quality=93,
                seed_base=2026,
                publish_every=args.publish_every,
                push=push,
                model_box=model_box,
                p1_target_count=len(p1_all),
                p2_target_count=len(p2_all),
                skip_empty=True,
            )

    log("ai_city_daemon finished cleanly.")


if __name__ == "__main__":
    main()
