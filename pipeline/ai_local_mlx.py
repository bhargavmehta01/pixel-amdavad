"""Resumable zero-cost local Apple Silicon MLX AI painter for Pixel Amdavad (32K, 1.0 px/m).

Reads calibrated 512x512 tiles baked directly from web/public/paint.js (.cache/paintjs_32k),
runs mflux Flux2KleinEdit (4B Q4) over a global 2-pass checkerboard of 1024x1024 windows
(STEP = 896, OVERLAP = 128 -> 37x19 = 703 windows covering the full 32768x16384 city),
enforces deterministic water + LAB color anti-hallucination guardrails, and writes WebP
DZI tiles into:
  site-tiles/tiles/amdavad_ai_files/{10..15}/{c}_{r}.webp
and manifest:
  web/public/ai_cover.json

Stage 1 (Central Amdavad + all 5 priority landmarks, ~20 windows):
  HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py --zone stage1
Stage 2 (Full 32K city overnight, reuses Stage 1 global cache automatically):
  HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py --zone full --skip-existing --checkpoint-every 20
"""
from __future__ import annotations

import argparse
import gc
import json
import math
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import cv2
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
from proj import ll_to_px, load_meta  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PAINTJS_CACHE_DIR = ROOT / ".cache" / "paintjs_32k"
DST_TILES_DIR = ROOT / "site-tiles" / "tiles" / "amdavad_ai_files"
AI_COVER_PATH = ROOT / "web" / "public" / "ai_cover.json"
VIEWER_DATA_PATH = ROOT / "web" / "public" / "viewer_data.json"
META_32K_PATH = ROOT / "out" / "meta.json"
CACHE_DIR = ROOT / ".cache" / "ai_mlx_32k"

TILE_SIZE = 512
FULL_W = 32768
FULL_H = 16384
MAX_LEVEL = 15
MIN_LEVEL = 10
WIN_PX = 1024
OVERLAP_PX = 128
STEP_PX = WIN_PX - OVERLAP_PX  # 896 -> 37x19 = 703 global windows

STAGE1_COLS = (34, 41)  # x = 17408..21504 (4096 px)
STAGE1_ROWS = (15, 21)  # y = 7680..11264  (3584 px)

MODEL_ID = "mflux-community/flux2-klein-4b-mflux-q4"

BASE_PROMPT = (
    "CRITICAL: Image 1 is the exact geometric architectural blueprint. Preserve every building, roof, bridge, "
    "arch, dome, road, park, tree, and turquoise water body in its exact pixel position, count, shape, and "
    "original color palette. Do NOT invent extra structures, do NOT draw bridges over roads, do NOT draw gates "
    "or domes on office buildings or riverbanks, and do NOT turn plazas into ponds or grass. Refine flat fills "
    "into crisp hand-inked SimCity 2000 / RollerCoaster Tycoon isometric pixel art with fine masonry texture, "
    "recessed windows, subtle rooftop detail, leafy foliage, and sharp dark ink outlines under uniform even "
    "daylight. No gradient lighting, no sun flare, no text, no blur."
)

# Tight (slug, rx, ry) ellipses in 32K (1.0 px/m) coordinates around iconic bespoke paint.js monuments & crossings
HERO_MONUMENTS = [
    ("jama-masjid", 140, 100),
    ("sidi-saiyyed-mosque", 52, 42),
    ("bhadra-fort", 120, 88),
    ("teen-darwaja", 56, 46),
    ("atal-bridge", 230, 110),
    ("ellis-bridge", 280, 115),
    ("narendra-modi-stadium", 265, 155),
    ("kankaria-lake", 115, 75),
    ("iim-ahmedabad", 165, 125),
    ("sarkhej-roza", 135, 100),
    ("hutheesing-jain-temple", 85, 65),
    ("sabarmati-ashram", 75, 55),
]


def build_grid_positions(total_span: int, win: int = WIN_PX, step: int = STEP_PX) -> list[int]:
    if total_span <= win:
        return [0]
    pos = list(range(0, total_span - win + 1, step))
    if pos[-1] != total_span - win:
        pos.append(total_span - win)
    return pos


G_XS = build_grid_positions(FULL_W, WIN_PX, STEP_PX)
G_YS = build_grid_positions(FULL_H, WIN_PX, STEP_PX)


def load_hero_monuments() -> list[tuple[str, float, float, int, int]]:
    places_by_slug: dict[str, dict] = {}
    if VIEWER_DATA_PATH.exists():
        vd = json.loads(VIEWER_DATA_PATH.read_text())
        for p in vd.get("places", []):
            places_by_slug[p["slug"]] = p

    out = []
    for slug, rx, ry in HERO_MONUMENTS:
        p = places_by_slug.get(slug)
        if p and "x" in p and "y" in p:
            out.append((slug, float(p["x"]), float(p["y"]), rx, ry))
    return out


def ink_enhance(src_rgb: np.ndarray) -> np.ndarray:
    """Apply subtle unsharp contrast + dark ink edge reinforcement matching hand-inked pixel art."""
    f = src_rgb.astype(np.float32)
    blur = cv2.GaussianBlur(f, (3, 3), 0.8)
    sharp = np.clip(f + 0.55 * (f - blur), 0.0, 255.0)
    gray = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad = np.sqrt(gx * gx + gy * gy)
    edge = np.clip((grad - 42.0) / 140.0, 0.0, 0.42)[:, :, None]
    ink_col = np.array([60.0, 43.0, 34.0], dtype=np.float32)[None, None, :]
    out = sharp * (1.0 - edge) + ink_col * edge
    return np.clip(out, 0, 255).astype(np.uint8)


def read_paintjs_crop(x0: int, y0: int, w: int = WIN_PX, h: int = WIN_PX) -> np.ndarray:
    """Assemble an RGB crop directly from cached .cache/paintjs_32k/{c}_{r}.png tiles."""
    canvas = np.full((h, w, 3), (0xF1, 0xDD, 0xB9), dtype=np.uint8)
    c_start = max(0, x0 // TILE_SIZE)
    c_end = min(63, (x0 + w - 1) // TILE_SIZE)
    r_start = max(0, y0 // TILE_SIZE)
    r_end = min(31, (y0 + h - 1) // TILE_SIZE)
    for r in range(r_start, r_end + 1):
        for c in range(c_start, c_end + 1):
            p = PAINTJS_CACHE_DIR / f"{c}_{r}.png"
            if not p.exists():
                raise FileNotFoundError(f"Missing paint.js source tile {p}; run bake_paintjs_32k.py first.")
            tile = np.asarray(Image.open(p).convert("RGB"))
            tx0 = c * TILE_SIZE
            ty0 = r * TILE_SIZE
            ix0, iy0 = max(x0, tx0), max(y0, ty0)
            ix1, iy1 = min(x0 + w, tx0 + TILE_SIZE), min(y0 + h, ty0 + TILE_SIZE)
            if ix1 > ix0 and iy1 > iy0:
                canvas[iy0 - y0 : iy1 - y0, ix0 - x0 : ix1 - x0] = tile[
                    iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0
                ]
    return canvas


def extract_water_and_bridges(src_rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Detect paint.js turquoise water and all bridge/pier crossings surrounded by water."""
    r = src_rgb[:, :, 0].astype(np.int16)
    g = src_rgb[:, :, 1].astype(np.int16)
    b = src_rgb[:, :, 2].astype(np.int16)
    raw = ((b - r > 26) & (g - r > 32) & (g > 150) & (b > 150) & (r < 175)).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(raw, connectivity=8)
    clean_water = np.zeros_like(raw)
    for idx in range(1, num_labels):
        if stats[idx, cv2.CC_STAT_AREA] >= 400:
            clean_water[labels == idx] = 255
    if clean_water.max() == 0:
        z = np.zeros((src_rgb.shape[0], src_rgb.shape[1]), dtype=np.float32)
        return z, z

    # Close gaps inside water bodies (automatically catches river bridges + island pavilions!)
    close_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (65, 65))
    closed_water = cv2.morphologyEx(clean_water, cv2.MORPH_CLOSE, close_k)
    bridge_raw = ((closed_water > 0) & (clean_water == 0)).astype(np.uint8) * 255
    if bridge_raw.max() > 0:
        dil_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
        bridge_raw = cv2.dilate(bridge_raw, dil_k, iterations=1)
        bridge_mask = np.clip(cv2.GaussianBlur(bridge_raw.astype(np.float32) / 255.0, (5, 5), 1.2), 0.0, 1.0)
    else:
        bridge_mask = np.zeros((src_rgb.shape[0], src_rgb.shape[1]), dtype=np.float32)

    erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    water_eroded = cv2.erode(clean_water, erode_k, iterations=1)
    water_mask = np.clip(cv2.GaussianBlur(water_eroded.astype(np.float32) / 255.0, (5, 5), 1.2) * 0.96, 0.0, 0.96)
    return water_mask, bridge_mask


def prevent_color_hallucinations(src_rgb: np.ndarray, gen_rgb: np.ndarray) -> np.ndarray:
    """Block fake green/cyan hallucinations and apply warm daylight LAB luminance/chroma anchor."""
    sr = src_rgb[:, :, 0].astype(np.int16)
    sg = src_rgb[:, :, 1].astype(np.int16)
    sb = src_rgb[:, :, 2].astype(np.int16)
    gr = gen_rgb[:, :, 0].astype(np.int16)
    gg = gen_rgb[:, :, 1].astype(np.int16)
    gb = gen_rgb[:, :, 2].astype(np.int16)

    src_is_green = (sg - sr > 10) & (sg > sb - 4)
    gen_fake_green = (~src_is_green) & (gg - gr > 14) & (gg - gb > 10)

    src_is_water = (sb - sr > 18) & (sg - sr > 14)
    gen_fake_blue = (~src_is_water) & (gb - gr > 25) & (gb > 135)

    halluc = (gen_fake_green | gen_fake_blue).astype(np.float32)
    if halluc.max() > 0:
        halluc = cv2.GaussianBlur(halluc, (7, 7), 1.6)

    src_lab = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    gen_lab = cv2.cvtColor(gen_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)

    out_lab = gen_lab.copy()
    # Warm daylight L anchor: prevent dark mud shadows while keeping crisp AI strokes
    out_lab[:, :, 0] = 0.40 * src_lab[:, :, 0] + 0.60 * gen_lab[:, :, 0]
    # Restore source chroma strongly on hallucinated patches + 35% global anchor
    weight_src_ab = np.clip(0.35 + 0.65 * halluc, 0.35, 1.0)[:, :, None]
    out_lab[:, :, 1:] = gen_lab[:, :, 1:] * (1.0 - weight_src_ab) + src_lab[:, :, 1:] * weight_src_ab
    out_rgb = cv2.cvtColor(np.clip(out_lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    return out_rgb


def postprocess_tile(
    src_rgb: np.ndarray,
    gen_rgb: np.ndarray,
    wx0: int,
    wy0: int,
    hero_monuments: list[tuple[str, float, float, int, int]],
) -> np.ndarray:
    """Anchor daylight palette, protect river water & bridges, and preserve hero monuments."""
    # 1. Warm daylight LAB anchor + anti-hallucination color check
    out_f = prevent_color_hallucinations(src_rgb, gen_rgb).astype(np.float32)
    inked = ink_enhance(src_rgb).astype(np.float32)
    src_f = src_rgb.astype(np.float32)

    # 2. Protect river water & all bridges/piers crossing water
    wmask, bmask = extract_water_and_bridges(src_rgb)
    if bmask.max() > 0.01:
        b_alpha = (bmask * 0.88)[:, :, None]
        out_f = out_f * (1.0 - b_alpha) + inked * b_alpha
    if wmask.max() > 0.01:
        w_alpha = wmask[:, :, None]
        out_f = out_f * (1.0 - w_alpha) + src_f * w_alpha

    # 3. Protect bespoke paint.js monuments via feathered ellipse masks
    h, w, _ = src_rgb.shape
    mon_mask = np.zeros((h, w), dtype=np.uint8)
    has_mon = False
    for _slug, px, py, rx, ry in hero_monuments:
        cx = int(round(px - wx0))
        cy = int(round(py - wy0))
        if cx + rx < 0 or cx - rx >= w or cy + ry < 0 or cy - ry >= h:
            continue
        cv2.ellipse(mon_mask, (cx, cy), (rx, ry), 0, 0, 360, 255, -1)
        has_mon = True
    if has_mon:
        soft_m = cv2.GaussianBlur(mon_mask.astype(np.float32) / 255.0, (25, 25), 7.0)
        # Do not override pure river water inside monument ellipses (bridges sit cleanly over water)
        eff_m = (soft_m * (1.0 - wmask * 0.85) * 0.80)[:, :, None]
        out_f = out_f * (1.0 - eff_m) + inked * eff_m

    return np.clip(out_f, 0, 255).astype(np.uint8)


def quality_check(src_rgb: np.ndarray, gen_rgb: np.ndarray) -> tuple[bool, float, float]:
    sg = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gg = cv2.cvtColor(gen_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    s_std = float(sg.std()) + 1e-5
    g_std = float(gg.std()) + 1e-5
    corr = float(np.mean(((sg - sg.mean()) / s_std) * ((gg - gg.mean()) / g_std)))
    mean_diff = float(np.mean(np.abs(src_rgb.astype(np.float32) - gen_rgb.astype(np.float32))))
    ok = corr >= 0.50 and mean_diff <= 64.0
    return ok, corr, mean_diff


def inject_global_checkerboard_borders(
    inp_rgb: np.ndarray,
    gx: int,
    gy: int,
    window_cache: dict[tuple[int, int], np.ndarray],
) -> np.ndarray:
    """Seed 96px overlap strips from already-rendered Pass-1 orthogonal neighbor windows."""
    out = inp_rgb.astype(np.float32)
    x0, y0 = G_XS[gx], G_YS[gy]
    seed_w = 96
    feather = 24

    for ngx, ngy in ((gx - 1, gy), (gx + 1, gy), (gx, gy - 1), (gx, gy + 1)):
        nb = window_cache.get((ngx, ngy))
        if nb is None:
            continue
        nx0, ny0 = G_XS[ngx], G_YS[ngy]
        ix0, iy0 = max(x0, nx0), max(y0, ny0)
        ix1, iy1 = min(x0 + WIN_PX, nx0 + WIN_PX), min(y0 + WIN_PX, ny0 + WIN_PX)
        if ix1 <= ix0 or iy1 <= iy0:
            continue

        nb_crop = nb[iy0 - ny0 : iy1 - ny0, ix0 - nx0 : ix1 - nx0].astype(np.float32)
        sy0, sy1 = iy0 - y0, iy1 - y0
        sx0, sx1 = ix0 - x0, ix1 - x0
        ow, oh = sx1 - sx0, sy1 - sy0
        mask = np.zeros((oh, ow), dtype=np.float32)
        if ngx < gx:
            w_eff = min(seed_w, ow)
            mask[:, :w_eff] = 1.0
            f = min(feather, w_eff)
            mask[:, w_eff - f : w_eff] = np.linspace(1.0, 0.0, f)[None, :]
        elif ngx > gx:
            w_eff = min(seed_w, ow)
            mask[:, -w_eff:] = 1.0
            f = min(feather, w_eff)
            mask[:, ow - w_eff : ow - w_eff + f] = np.linspace(0.0, 1.0, f)[None, :]
        elif ngy < gy:
            h_eff = min(seed_w, oh)
            mask[:h_eff, :] = 1.0
            f = min(feather, h_eff)
            mask[h_eff - f : h_eff, :] = np.linspace(1.0, 0.0, f)[:, None]
        elif ngy > gy:
            h_eff = min(seed_w, oh)
            mask[-h_eff:, :] = 1.0
            f = min(feather, h_eff)
            mask[oh - h_eff : oh - h_eff + f, :] = np.linspace(0.0, 1.0, f)[:, None]

        m3 = mask[:, :, None]
        out[sy0:sy1, sx0:sx1] = out[sy0:sy1, sx0:sx1] * (1.0 - m3) + nb_crop * m3

    return np.clip(out, 0, 255).astype(np.uint8)


def window_feather_weight(gx: int, gy: int) -> np.ndarray:
    ramp = 128
    wx = np.ones(WIN_PX, dtype=np.float32)
    wy = np.ones(WIN_PX, dtype=np.float32)
    if gx > 0:
        wx[:ramp] = np.sin(np.linspace(0.06, math.pi / 2, ramp)) ** 2
    if gx < len(G_XS) - 1:
        wx[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.06, ramp)) ** 2
    if gy > 0:
        wy[:ramp] = np.sin(np.linspace(0.06, math.pi / 2, ramp)) ** 2
    if gy < len(G_YS) - 1:
        wy[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.06, ramp)) ** 2
    return np.outer(wy, wx)


def load_mlx_model():
    from mflux.models.common.config.model_config import ModelConfig
    from mflux.models.flux2.variants.edit.flux2_klein_edit import Flux2KleinEdit

    print(f"Loading MLX model {MODEL_ID}...")
    t0 = time.time()
    model = Flux2KleinEdit(
        quantize=None,
        model_path=MODEL_ID,
        model_config=ModelConfig.flux2_klein_4b(),
    )
    print(f"Model loaded in {time.time() - t0:.2f}s")
    return model


def generate_one_tile(model, src_rgb: np.ndarray, prompt: str, seed: int) -> np.ndarray:
    import mlx.core as mx

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        in_path = tf.name
    try:
        Image.fromarray(src_rgb).save(in_path)
        out = model.generate_image(
            seed=seed,
            prompt=prompt,
            num_inference_steps=4,
            height=WIN_PX,
            width=WIN_PX,
            guidance=1.0,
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


def blend_all_cached_windows(zone_tiles_dir: Path, c0: int, c1: int, r0: int, r1: int) -> tuple[np.ndarray, np.ndarray]:
    """Blend every cached global window overlapping [c0..c1] x [r0..r1] onto the target ROI."""
    x0_roi = c0 * TILE_SIZE
    y0_roi = r0 * TILE_SIZE
    w_roi = (c1 - c0 + 1) * TILE_SIZE
    h_roi = (r1 - r0 + 1) * TILE_SIZE
    acc = np.zeros((h_roi, w_roi, 3), dtype=np.float32)
    wsum = np.zeros((h_roi, w_roi, 1), dtype=np.float32)

    for p in sorted(zone_tiles_dir.glob("g_*_*.png")):
        parts = p.stem.split("_")
        if len(parts) != 3:
            continue
        gx, gy = int(parts[1]), int(parts[2])
        wx0, wy0 = G_XS[gx], G_YS[gy]
        ix0, iy0 = max(x0_roi, wx0), max(y0_roi, wy0)
        ix1, iy1 = min(x0_roi + w_roi, wx0 + WIN_PX), min(y0_roi + h_roi, wy0 + WIN_PX)
        if ix1 <= ix0 or iy1 <= iy0:
            continue

        arr = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32)
        wt = window_feather_weight(gx, gy)[:, :, None]
        acc[iy0 - y0_roi : iy1 - y0_roi, ix0 - x0_roi : ix1 - x0_roi] += (
            arr[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0] * wt[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0]
        )
        wsum[iy0 - y0_roi : iy1 - y0_roi, ix0 - x0_roi : ix1 - x0_roi] += wt[
            iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0
        ]

    src_roi = read_paintjs_crop(x0_roi, y0_roi, w_roi, h_roi)
    covered = wsum[:, :, 0] > 1e-4
    blended = np.where(covered[:, :, None], acc / np.maximum(wsum, 1e-5), src_roi.astype(np.float32))
    return np.clip(blended, 0, 255).astype(np.uint8), covered


def write_ai_pyramid_32k(
    mosaic_rgb: np.ndarray,
    covered_mask: np.ndarray,
    c0: int,
    c1: int,
    r0: int,
    r1: int,
    feather_outer: bool,
    clean_stale: bool = True,
) -> dict[str, list[str]]:
    DST_TILES_DIR.mkdir(parents=True, exist_ok=True)
    if clean_stale:
        # Remove obsolete L16 65K tiles or old pyramid levels before writing 32K pyramid
        for sub in DST_TILES_DIR.iterdir():
            if sub.is_dir():
                shutil.rmtree(sub)

    lvl15_dir = DST_TILES_DIR / str(MAX_LEVEL)
    lvl15_dir.mkdir(parents=True, exist_ok=True)

    mh, mw, _ = mosaic_rgb.shape
    alpha = np.where(covered_mask, 255.0, 0.0).astype(np.float32)
    if feather_outer and (c1 - c0 + 1) < 64:
        edge = 64
        ax = np.ones(mw, dtype=np.float32)
        ay = np.ones(mh, dtype=np.float32)
        if c0 > 0:
            ax[:edge] = np.sin(np.linspace(0.0, math.pi / 2, edge)) ** 2
        if c1 < 63:
            ax[-edge:] = np.sin(np.linspace(math.pi / 2, 0.0, edge)) ** 2
        if r0 > 0:
            ay[:edge] = np.sin(np.linspace(0.0, math.pi / 2, edge)) ** 2
        if r1 < 31:
            ay[-edge:] = np.sin(np.linspace(math.pi / 2, 0.0, edge)) ** 2
        alpha = alpha * np.outer(ay, ax)
    mosaic_rgba = np.dstack([mosaic_rgb, np.clip(alpha, 0, 255).astype(np.uint8)])

    cur_rgba: dict[tuple[int, int], Image.Image] = {}
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            y = (r - r0) * TILE_SIZE
            x = (c - c0) * TILE_SIZE
            patch = mosaic_rgba[y : y + TILE_SIZE, x : x + TILE_SIZE]
            if int(patch[:, :, 3].max()) < 8:
                continue
            im = Image.fromarray(patch, mode="RGBA")
            im.save(lvl15_dir / f"{c}_{r}.webp", format="WEBP", quality=84, method=4)
            cur_rgba[(c, r)] = im

    tiles_by_level: dict[str, list[str]] = {
        str(MAX_LEVEL): sorted(f"{c}_{r}" for (c, r) in cur_rgba)
    }

    for level in range(MAX_LEVEL - 1, MIN_LEVEL - 1, -1):
        lvl_dir = DST_TILES_DIR / str(level)
        lvl_dir.mkdir(parents=True, exist_ok=True)
        parent_coords = sorted({(c // 2, r // 2) for (c, r) in cur_rgba})
        next_rgba: dict[tuple[int, int], Image.Image] = {}
        for pc, pr in parent_coords:
            canvas = Image.new("RGBA", (TILE_SIZE * 2, TILE_SIZE * 2), (0, 0, 0, 0))
            has_any = False
            for dy in (0, 1):
                for dx in (0, 1):
                    child = cur_rgba.get((pc * 2 + dx, pr * 2 + dy))
                    if child is not None:
                        canvas.paste(child, (dx * TILE_SIZE, dy * TILE_SIZE))
                        has_any = True
            if not has_any:
                continue
            half = canvas.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            arr = np.asarray(half)
            if int(arr[:, :, 3].max()) < 4:
                continue
            half.save(lvl_dir / f"{pc}_{pr}.webp", format="WEBP", quality=84, method=4)
            next_rgba[(pc, pr)] = half

        tiles_by_level[str(level)] = sorted(f"{c}_{r}" for (c, r) in next_rgba)
        cur_rgba = next_rgba

    return tiles_by_level


def save_landmarks_qa(c0: int, c1: int, r0: int, r1: int, out_path: Path):
    """Build dedicated side-by-side 512x512 QA sheet on priority landmarks inside L15 tiles."""
    vd = json.loads(VIEWER_DATA_PATH.read_text()) if VIEWER_DATA_PATH.exists() else {"places": []}
    places = {p["slug"]: p for p in vd.get("places", [])}
    slugs = [
        "sidi-saiyyed-mosque",
        "ellis-bridge",
        "das-khaman",
        "jama-masjid",
        "atal-bridge",
        "bhadra-fort",
        "teen-darwaja",
    ]
    rows: list[Image.Image] = []
    lvl15 = DST_TILES_DIR / str(MAX_LEVEL)

    def crop_lvl15(px: float, py: float, size: int = 512) -> Image.Image:
        x0 = int(px - size // 2)
        y0 = int(py - size // 2)
        out = Image.new("RGB", (size, size), (0xF1, 0xDD, 0xB9))
        tc0, tc1 = x0 // TILE_SIZE, (x0 + size - 1) // TILE_SIZE
        tr0, tr1 = y0 // TILE_SIZE, (y0 + size - 1) // TILE_SIZE
        for rr in range(tr0, tr1 + 1):
            for cc in range(tc0, tc1 + 1):
                src_p = PAINTJS_CACHE_DIR / f"{cc}_{rr}.png"
                ai_p = lvl15 / f"{cc}_{rr}.webp"
                base_im = Image.open(src_p).convert("RGB") if src_p.exists() else Image.new("RGB", (512, 512), (40, 40, 40))
                if ai_p.exists():
                    ai_im = Image.open(ai_p).convert("RGBA")
                    base_rgba = base_im.convert("RGBA")
                    base_rgba.alpha_composite(ai_im)
                    tile_im = base_rgba.convert("RGB")
                else:
                    tile_im = base_im
                out.paste(tile_im, (cc * TILE_SIZE - x0, rr * TILE_SIZE - y0))
        return out

    for slug in slugs:
        p = places.get(slug)
        if not p:
            continue
        px, py = float(p["x"]), float(p["y"])
        if not (c0 * TILE_SIZE <= px <= (c1 + 1) * TILE_SIZE and r0 * TILE_SIZE <= py <= (r1 + 1) * TILE_SIZE):
            continue
        src_c = Image.fromarray(read_paintjs_crop(int(px - 256), int(py - 256), 512, 512))
        ai_c = crop_lvl15(px, py, 512)
        for im, lbl in ((src_c, f"PAINTJS {slug}"), (ai_c, f"AI_32K {slug}")):
            dr = ImageDraw.Draw(im)
            dr.rectangle([0, 0, 290, 22], fill=(0, 0, 0))
            dr.text((6, 4), lbl, fill=(255, 255, 0))
            dr.ellipse([250, 250, 262, 262], outline=(255, 0, 0), width=2)
        strip = Image.new("RGB", (1024, 512))
        strip.paste(src_c, (0, 0))
        strip.paste(ai_c, (512, 0))
        rows.append(strip)

    if rows:
        sheet = Image.new("RGB", (1024, 512 * len(rows)))
        for idx, row in enumerate(rows):
            sheet.paste(row, (0, idx * 512))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(out_path)
        print(f"Saved landmarks QA sheet -> {out_path} ({sheet.width}x{sheet.height})")


def flush_outputs(zone_name: str, zone_tiles_dir: Path, c0: int, c1: int, r0: int, r1: int, label: str):
    is_full = c0 == 0 and c1 == 63 and r0 == 0 and r1 == 31
    mosaic_rgb, covered = blend_all_cached_windows(zone_tiles_dir, c0, c1, r0, r1)
    tiles_by_level = write_ai_pyramid_32k(
        mosaic_rgb,
        covered,
        c0,
        c1,
        r0,
        r1,
        feather_outer=not is_full,
        clean_stale=True,
    )
    manifest = {
        "version": 2,
        "model": MODEL_ID,
        "width": FULL_W,
        "height": FULL_H,
        "tileSize": TILE_SIZE,
        "minLevel": MIN_LEVEL,
        "maxLevel": MAX_LEVEL,
        "zones": [
            {
                "id": zone_name,
                "label": label,
                "cols": [c0, c1],
                "rows": [r0, r1],
            }
        ],
        "tiles": tiles_by_level,
        "updatedAt": int(time.time()),
    }
    AI_COVER_PATH.write_text(json.dumps(manifest, separators=(",", ":")))
    return tiles_by_level


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zone", choices=["stage1", "box", "full"], default="stage1")
    ap.add_argument("--cols", nargs=2, type=int, default=list(STAGE1_COLS))
    ap.add_argument("--rows", nargs=2, type=int, default=list(STAGE1_ROWS))
    ap.add_argument("--seed", type=int, default=1411)
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--checkpoint-every", type=int, default=0)
    args = ap.parse_args()

    if args.zone == "stage1":
        c0, c1 = STAGE1_COLS
        r0, r1 = STAGE1_ROWS
        label = "Central Amdavad & Landmark Core (paint.js 1.0 px/m)"
    elif args.zone == "full":
        c0, c1 = 0, 63
        r0, r1 = 0, 31
        label = "Full Amdavad 32K Metropolitan Map (paint.js 1.0 px/m)"
    else:
        c0, c1 = args.cols
        r0, r1 = args.rows
        label = f"Custom Amdavad Zone c={c0}..{c1} r={r0}..{r1}"

    rx0, rx1 = c0 * TILE_SIZE, (c1 + 1) * TILE_SIZE
    ry0, ry1 = r0 * TILE_SIZE, (r1 + 1) * TILE_SIZE
    target_windows: list[tuple[int, int]] = []
    for gy, wy0 in enumerate(G_YS):
        if wy0 + WIN_PX <= ry0 or wy0 >= ry1:
            continue
        for gx, wx0 in enumerate(G_XS):
            if wx0 + WIN_PX <= rx0 or wx0 >= rx1:
                continue
            target_windows.append((gx, gy))

    total = len(target_windows)
    print(f"Zone '{args.zone}': L15 c={c0}..{c1}, r={r0}..{r1} -> {total} global windows (step={STEP_PX}, overlap={OVERLAP_PX})")

    hero_monuments = load_hero_monuments()
    zone_tiles_dir = CACHE_DIR / "tiles"
    zone_tiles_dir.mkdir(parents=True, exist_ok=True)

    window_cache: dict[tuple[int, int], np.ndarray] = {}
    for gx, gy in target_windows:
        p = zone_tiles_dir / f"g_{gx}_{gy}.png"
        if args.skip_existing and p.exists():
            window_cache[(gx, gy)] = np.asarray(Image.open(p).convert("RGB"))

    model = None
    t_all = time.time()
    rendered_now = 0
    idx = 0

    for pass_num in (0, 1):
        print(f"\n=== Checkerboard Pass {pass_num + 1}/2 ===")
        for gx, gy in target_windows:
            if (gx + gy) % 2 != pass_num:
                continue
            idx += 1
            cached_p = zone_tiles_dir / f"g_{gx}_{gy}.png"
            if (gx, gy) in window_cache:
                print(f"  [{idx}/{total}] cached g=({gx},{gy}) abs=({G_XS[gx]},{G_YS[gy]})")
                continue

            wx0, wy0 = G_XS[gx], G_YS[gy]
            src_crop = read_paintjs_crop(wx0, wy0, WIN_PX, WIN_PX)
            if float(src_crop.std()) < 1.5:
                window_cache[(gx, gy)] = src_crop
                Image.fromarray(src_crop).save(cached_p)
                print(f"  [{idx}/{total}] flat skip g=({gx},{gy})")
                continue

            if model is None:
                model = load_mlx_model()

            inp = src_crop
            if pass_num == 1:
                inp = inject_global_checkerboard_borders(src_crop, gx, gy, window_cache)

            prompt = BASE_PROMPT
            tile_seed = args.seed + gy * 97 + gx * 31
            t0 = time.time()
            gen = generate_one_tile(model, inp, prompt, tile_seed)
            gen = postprocess_tile(src_crop, gen, wx0, wy0, hero_monuments)
            ok, corr, mdiff = quality_check(src_crop, gen)
            if not ok:
                print(f"  [{idx}/{total}] QA retry g=({gx},{gy}) corr={corr:.3f} diff={mdiff:.1f}")
                gen2 = generate_one_tile(model, inp, prompt, tile_seed + 1)
                gen2 = postprocess_tile(src_crop, gen2, wx0, wy0, hero_monuments)
                ok2, corr2, mdiff2 = quality_check(src_crop, gen2)
                if corr2 > corr:
                    gen, corr, mdiff = gen2, corr2, mdiff2

            Image.fromarray(gen).save(cached_p)
            window_cache[(gx, gy)] = gen
            rendered_now += 1
            print(
                f"  [{idx}/{total}] g=({gx},{gy}) abs=({wx0},{wy0}) "
                f"{time.time() - t0:.1f}s corr={corr:.3f} diff={mdiff:.1f}"
            )

            if args.checkpoint_every and rendered_now % args.checkpoint_every == 0:
                print(f"  [checkpoint] flushing pyramid & manifest after {rendered_now} new windows...")
                flush_outputs(args.zone, zone_tiles_dir, c0, c1, r0, r1, label)

    tiles_by_level = flush_outputs(args.zone, zone_tiles_dir, c0, c1, r0, r1, label)
    save_landmarks_qa(c0, c1, r0, r1, CACHE_DIR / f"{args.zone}_landmarks_qa.png")

    print(f"\nDone in {(time.time() - t_all)/60:.1f} min. Manifest -> {AI_COVER_PATH}")
    for lvl, keys in tiles_by_level.items():
        print(f"  L{lvl}: {len(keys)} AI tiles")


if __name__ == "__main__":
    main()
