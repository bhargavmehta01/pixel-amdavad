"""Zero-cost local Apple Silicon MLX AI painter for Pixel Amdavad.

Uses mflux Flux2KleinEdit (4B Q4, ~5.85 GB Metal RAM) on overlapping 1024x1024
tiles extracted from site-tiles/tiles/amdavad_art_files/16 in a 2-pass
checkerboard, with anti-hallucination Sabarmati River water preservation and
raised-cosine seam blending. Outputs WebP DZI tiles into:
  site-tiles/tiles/amdavad_ai_files/{12..16}/{c}_{r}.webp
and writes exact coverage manifest:
  web/public/ai_cover.json

Usage:
  HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py --zone pilot
  HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py --zone box --cols 72 80 --rows 34 40
  HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py --zone full
"""
from __future__ import annotations

import argparse
import gc
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from proj import ll_to_px, load_meta  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SRC_TILES_DIR = ROOT / "site-tiles" / "tiles" / "amdavad_art_files"
DST_TILES_DIR = ROOT / "site-tiles" / "tiles" / "amdavad_ai_files"
AI_COVER_PATH = ROOT / "web" / "public" / "ai_cover.json"
VIEWER_DATA_PATH = ROOT / "web" / "public" / "viewer_data.json"
META_65K_PATH = ROOT / "out" / "meta_65k.json"
CACHE_DIR = ROOT / ".cache" / "ai_mlx"

TILE_SIZE = 512
WIN_PX = 1024
OVERLAP_PX = 256
STEP_PX = WIN_PX - OVERLAP_PX  # 768
MAX_LEVEL = 16
MIN_LEVEL = 12
FULL_W = 65536
FULL_H = 32768

MODEL_ID = "mflux-community/flux2-klein-4b-mflux-q4"

BASE_PROMPT = (
    "CRITICAL: Image 1 is the exact geometric blueprint. Preserve every building footprint, wall, rooftop, "
    "street, bridge, park, and river edge in its exact pixel position, size, and 2:1 isometric angle. "
    "Do NOT invent domes, minarets, towers, or extra structures on water, parks, plazas, or empty ground. "
    "Transform textures into crisp hand-inked SimCity 2000 / RollerCoaster Tycoon isometric pixel art: "
    "warm sandstone and weathered ochre stucco facades, carved wooden jharokhas and overhangs, clean shadowed "
    "windows, brick courtyards, flat terraces with small water tanks and laundry lines, leafy gulmohar and neem "
    "trees, bustling market awnings, auto-rickshaws, AMTS red and BRTS blue buses, and clear dark ink outlines "
    "under warm late-afternoon Gujarat sunlight from the left. No text labels, no border, no blur."
)

TILE_LANDMARK_HINTS = [
    ("bhadra-fort", 23.0240, 72.58124, "Bhadra Fort citadel sandstone bastions and sculpted courtyard walls"),
    ("teen-darwaja", 23.02435, 72.58456, "Teen Darwaja triple-arched yellow sandstone gateway spanning the road"),
    ("jama-masjid", 23.0247, 72.5867, "Jama Masjid yellow sandstone courtyard, colonnade, and sculpted heritage domes"),
    ("sidi-saiyyed-mosque", 23.0268, 72.5806, "Sidi Saiyyed sandstone arcade with carved stone filigree arches"),
    ("atal-bridge", 23.01640, 72.57556, "Atal Foot Overbridge crisp white steel truss crossing blue Sabarmati River with kite panels"),
    ("ellis-bridge", 23.0209, 72.5762, "Ellis Bridge steel bowstring girder bridge arches crossing the Sabarmati River"),
    ("manek-chowk", 23.0257, 72.5872, "Manek Chowk dense jeweller havelis and vibrant market plaza awnings"),
    ("iima", 23.0329, 72.5364, "IIM Ahmedabad exposed terracotta red-brick Louis Kahn campus arches"),
    ("kankaria", 23.0063, 72.6012, "Kankaria Lake circular terraced promenade and Nagina Wadi island pavilion"),
    ("stadium", 23.0919, 72.5975, "Narendra Modi Cricket Stadium radial white roof bowl and emerald pitch"),
]


def build_grid_positions(total_span: int, win: int = WIN_PX, step: int = STEP_PX) -> list[int]:
    """Return overlapping window start offsets covering [0, total_span)."""
    if total_span <= win:
        return [0]
    pos = list(range(0, total_span - win + 1, step))
    if pos[-1] != total_span - win:
        pos.append(total_span - win)
    return pos


def assemble_source_region(c0: int, c1: int, r0: int, r1: int) -> np.ndarray:
    """Assemble RGB numpy array from L16 source tiles c0..c1, r0..r1 inclusive."""
    cols = c1 - c0 + 1
    rows = r1 - r0 + 1
    canvas = np.zeros((rows * TILE_SIZE, cols * TILE_SIZE, 3), dtype=np.uint8)
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            p = SRC_TILES_DIR / str(MAX_LEVEL) / f"{c}_{r}.webp"
            if not p.exists():
                continue
            tile = np.asarray(Image.open(p).convert("RGB"))
            y = (r - r0) * TILE_SIZE
            x = (c - c0) * TILE_SIZE
            canvas[y : y + tile.shape[0], x : x + tile.shape[1]] = tile
    return canvas


def build_landmark_prompt(x0_abs: int, y0_abs: int, meta: dict) -> str:
    hints: list[str] = []
    for _slug, lat, lon, desc in TILE_LANDMARK_HINTS:
        px, py = ll_to_px(meta, lon, lat)
        if x0_abs - 90 <= px <= x0_abs + WIN_PX + 90 and y0_abs - 90 <= py <= y0_abs + WIN_PX + 90:
            hints.append(desc)
    if not hints:
        return BASE_PROMPT
    return BASE_PROMPT + " Featured landmarks in this tile: " + "; ".join(hints) + "."


def extract_water_mask(src_rgb: np.ndarray) -> np.ndarray:
    """Detect contiguous open Sabarmati / lake water regions in source artwork (float32 0..1)."""
    r = src_rgb[:, :, 0].astype(np.int16)
    g = src_rgb[:, :, 1].astype(np.int16)
    b = src_rgb[:, :, 2].astype(np.int16)
    raw = ((b - r > 40) & (g - r > 30) & (b > 165) & (r < 155)).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(raw, connectivity=8)
    clean = np.zeros_like(raw)
    for idx in range(1, num_labels):
        if stats[idx, cv2.CC_STAT_AREA] >= 900:
            clean[labels == idx] = 255
    if clean.max() == 0:
        return np.zeros((src_rgb.shape[0], src_rgb.shape[1]), dtype=np.float32)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    clean = cv2.erode(clean, kernel, iterations=1)
    soft = cv2.GaussianBlur(clean.astype(np.float32) / 255.0, (7, 7), 1.8)
    return np.clip(soft * 0.94, 0.0, 0.94)


def restore_water(src_rgb: np.ndarray, gen_rgb: np.ndarray) -> np.ndarray:
    """Keep river/lake water geometry faithful and ripple-clean without blocking bridges."""
    wmask = extract_water_mask(src_rgb)
    if wmask.max() <= 0.01:
        return gen_rgb
    alpha = wmask[:, :, None]
    blended = gen_rgb.astype(np.float32) * (1.0 - alpha) + src_rgb.astype(np.float32) * alpha
    return np.clip(blended, 0, 255).astype(np.uint8)


def quality_check(src_rgb: np.ndarray, gen_rgb: np.ndarray) -> tuple[bool, float, float]:
    """Verify structural fidelity via normalized luminance correlation and mean delta."""
    sg = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gg = cv2.cvtColor(gen_rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    s_std = float(sg.std()) + 1e-5
    g_std = float(gg.std()) + 1e-5
    corr = float(np.mean(((sg - sg.mean()) / s_std) * ((gg - gg.mean()) / g_std)))
    mean_diff = float(np.mean(np.abs(src_rgb.astype(np.float32) - gen_rgb.astype(np.float32))))
    ok = corr >= 0.42 and mean_diff <= 52.0
    return ok, corr, mean_diff


def tile_feather_weight(wi: int, hi: int, n_cols: int, n_rows: int, ci: int, ri: int) -> np.ndarray:
    """Smooth 2D cosine ramp at interior overlaps so adjacent tiles blend invisibly."""
    ramp = 192
    wx = np.ones(wi, dtype=np.float32)
    wy = np.ones(hi, dtype=np.float32)
    if ci > 0:
        wx[:ramp] = np.sin(np.linspace(0.08, math.pi / 2, ramp)) ** 2
    if ci < n_cols - 1:
        wx[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.08, ramp)) ** 2
    if ri > 0:
        wy[:ramp] = np.sin(np.linspace(0.08, math.pi / 2, ramp)) ** 2
    if ri < n_rows - 1:
        wy[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.08, ramp)) ** 2
    return np.outer(wy, wx)


def inject_checkerboard_borders(
    inp_rgb: np.ndarray,
    results: dict[tuple[int, int], np.ndarray],
    xs: list[int],
    ys: list[int],
    ci: int,
    ri: int,
) -> np.ndarray:
    """For Pass-2 tiles, gently seed 128px perimeter context from finished Pass-1 neighbors."""
    out = inp_rgb.copy().astype(np.float32)
    x0, y0 = xs[ci], ys[ri]
    seed_w = 128
    feather = 32

    for nci, nri in ((ci - 1, ri), (ci + 1, ri), (ci, ri - 1), (ci, ri + 1)):
        if (nci, nri) not in results:
            continue
        nx0, ny0 = xs[nci], ys[nri]
        ix0 = max(x0, nx0)
        iy0 = max(y0, ny0)
        ix1 = min(x0 + WIN_PX, nx0 + WIN_PX)
        iy1 = min(y0 + WIN_PX, ny0 + WIN_PX)
        if ix1 <= ix0 or iy1 <= iy0:
            continue

        nb_crop = results[(nci, nri)][iy0 - ny0 : iy1 - ny0, ix0 - nx0 : ix1 - nx0].astype(np.float32)
        sy0, sy1 = iy0 - y0, iy1 - y0
        sx0, sx1 = ix0 - x0, ix1 - x0
        ow, oh = sx1 - sx0, sy1 - sy0
        mask = np.zeros((oh, ow), dtype=np.float32)
        if nci < ci:
            w_eff = min(seed_w, ow)
            mask[:, :w_eff] = 1.0
            f = min(feather, w_eff)
            mask[:, w_eff - f : w_eff] = np.linspace(1.0, 0.0, f)[None, :]
        elif nci > ci:
            w_eff = min(seed_w, ow)
            mask[:, -w_eff:] = 1.0
            f = min(feather, w_eff)
            mask[:, ow - w_eff : ow - w_eff + f] = np.linspace(0.0, 1.0, f)[None, :]
        elif nri < ri:
            h_eff = min(seed_w, oh)
            mask[:h_eff, :] = 1.0
            f = min(feather, h_eff)
            mask[h_eff - f : h_eff, :] = np.linspace(1.0, 0.0, f)[:, None]
        elif nri > ri:
            h_eff = min(seed_w, oh)
            mask[-h_eff:, :] = 1.0
            f = min(feather, h_eff)
            mask[oh - h_eff : oh - h_eff + f, :] = np.linspace(0.0, 1.0, f)[:, None]

        m3 = mask[:, :, None]
        out[sy0:sy1, sx0:sx1] = out[sy0:sy1, sx0:sx1] * (1.0 - m3) + nb_crop * m3

    return np.clip(out, 0, 255).astype(np.uint8)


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


def write_ai_pyramid(
    mosaic_rgb: np.ndarray,
    c0: int,
    c1: int,
    r0: int,
    r1: int,
    feather_outer: bool = True,
) -> dict[str, list[str]]:
    """Write level-16 RGBA WebP tiles (soft outer feather) and pyramid levels 15..12."""
    DST_TILES_DIR.mkdir(parents=True, exist_ok=True)
    lvl16_dir = DST_TILES_DIR / "16"
    lvl16_dir.mkdir(parents=True, exist_ok=True)

    mh, mw, _ = mosaic_rgb.shape
    alpha = np.full((mh, mw), 255, dtype=np.uint8)
    if feather_outer and (c1 - c0 + 1) < 128:
        edge = 48
        ax = np.ones(mw, dtype=np.float32)
        ay = np.ones(mh, dtype=np.float32)
        if c0 > 0:
            ax[:edge] = np.sin(np.linspace(0.0, math.pi / 2, edge)) ** 2
        if c1 < 127:
            ax[-edge:] = np.sin(np.linspace(math.pi / 2, 0.0, edge)) ** 2
        if r0 > 0:
            ay[:edge] = np.sin(np.linspace(0.0, math.pi / 2, edge)) ** 2
        if r1 < 63:
            ay[-edge:] = np.sin(np.linspace(math.pi / 2, 0.0, edge)) ** 2
        alpha = np.clip(np.outer(ay, ax) * 255.0, 0, 255).astype(np.uint8)
    mosaic_rgba = np.dstack([mosaic_rgb, alpha])

    # 1. Track all L16 keys we paint (preserve any previously painted outside tiles too)
    existing_16: dict[tuple[int, int], Path] = {}
    for p in lvl16_dir.glob("*.webp"):
        parts = p.stem.split("_")
        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
            existing_16[(int(parts[0]), int(parts[1]))] = p

    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            y = (r - r0) * TILE_SIZE
            x = (c - c0) * TILE_SIZE
            patch = mosaic_rgba[y : y + TILE_SIZE, x : x + TILE_SIZE]
            dst = lvl16_dir / f"{c}_{r}.webp"
            Image.fromarray(patch, mode="RGBA").save(dst, format="WEBP", quality=82, method=4)
            existing_16[(c, r)] = dst

    tiles_by_level: dict[str, list[str]] = {
        "16": sorted(f"{c}_{r}" for (c, r) in existing_16)
    }

    # 2. Downsample bottom-up from level 16 -> 15 -> 14 -> 13 -> 12 using RGBA so
    # partial parent tiles keep exact alpha=0 outside painted regions (no dark seams!).
    cur_rgba: dict[tuple[int, int], Image.Image] = {}
    for (c, r), p in existing_16.items():
        cur_rgba[(c, r)] = Image.open(p).convert("RGBA")

    for level in range(MAX_LEVEL - 1, MIN_LEVEL - 1, -1):
        lvl_dir = DST_TILES_DIR / str(level)
        lvl_dir.mkdir(parents=True, exist_ok=True)
        for old in lvl_dir.glob("*.webp"):
            old.unlink()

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
            # Premultiply-safe downsample: resize RGB and A separately?
            # PIL Image.resize on RGBA already uses premultiplied alpha weighting cleanly!
            half = canvas.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            arr = np.asarray(half)
            if int(arr[:, :, 3].max()) < 4:
                continue
            half.save(lvl_dir / f"{pc}_{pr}.webp", format="WEBP", quality=82, method=4)
            next_rgba[(pc, pr)] = half

        tiles_by_level[str(level)] = sorted(f"{c}_{r}" for (c, r) in next_rgba)
        cur_rgba = next_rgba

    return tiles_by_level


def save_qa_mosaic(src_mosaic: np.ndarray, ai_mosaic: np.ndarray, out_path: Path):
    """Save 50% side-by-side comparison + 100% detail crops for visual inspection."""
    h, w, _ = ai_mosaic.shape
    scale = 0.45
    sw, sh = int(w * scale), int(h * scale)
    s_small = cv2.resize(src_mosaic, (sw, sh), interpolation=cv2.INTER_AREA)
    a_small = cv2.resize(ai_mosaic, (sw, sh), interpolation=cv2.INTER_AREA)
    sep = np.full((sh, 12, 3), 240, dtype=np.uint8)
    top = np.hstack([s_small, sep, a_small])

    # Extract three 512x512 native 100% crops from key regions (upper-left, center, lower river/bridge)
    crops = []
    for cx, cy in ((256, 256), (w // 2, h // 2 - 256), (w // 2 + 128, h - 512)):
        cx0 = max(0, min(w - 512, cx))
        cy0 = max(0, min(h - 512, cy))
        s_c = src_mosaic[cy0 : cy0 + 512, cx0 : cx0 + 512]
        a_c = ai_mosaic[cy0 : cy0 + 512, cx0 : cx0 + 512]
        crops.append(np.vstack([s_c, a_c]))
    crop_strip = np.hstack(crops)
    if crop_strip.shape[1] < top.shape[1]:
        pad = np.full((crop_strip.shape[0], top.shape[1] - crop_strip.shape[1], 3), 24, dtype=np.uint8)
        crop_strip = np.hstack([crop_strip, pad])
    else:
        crop_strip = cv2.resize(crop_strip, (top.shape[1], int(crop_strip.shape[0] * top.shape[1] / crop_strip.shape[1])))

    bar = np.full((12, top.shape[1], 3), 24, dtype=np.uint8)
    qa = np.vstack([top, bar, crop_strip])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(qa).save(out_path)
    print(f"Saved QA mosaic -> {out_path} ({qa.shape[1]}x{qa.shape[0]})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zone", choices=["pilot", "box", "full"], default="pilot")
    ap.add_argument("--cols", nargs=2, type=int, default=[73, 78])
    ap.add_argument("--rows", nargs=2, type=int, default=[35, 39])
    ap.add_argument("--seed", type=int, default=1411)
    ap.add_argument("--skip-existing", action="store_true")
    args = ap.parse_args()

    if args.zone == "pilot":
        c0, c1 = 73, 78
        r0, r1 = 35, 39
    elif args.zone == "full":
        c0, c1 = 0, 127
        r0, r1 = 0, 63
    else:
        c0, c1 = args.cols
        r0, r1 = args.rows

    meta = load_meta(META_65K_PATH)
    src_mosaic = assemble_source_region(c0, c1, r0, r1)
    H_roi, W_roi, _ = src_mosaic.shape
    x_abs0 = c0 * TILE_SIZE
    y_abs0 = r0 * TILE_SIZE

    xs = build_grid_positions(W_roi, WIN_PX, STEP_PX)
    ys = build_grid_positions(H_roi, WIN_PX, STEP_PX)
    n_cols, n_rows = len(xs), len(ys)
    total = n_cols * n_rows
    print(f"Zone '{args.zone}': L16 c={c0}..{c1}, r={r0}..{r1} ({W_roi}x{H_roi}px) -> {n_cols}x{n_rows} = {total} MLX tiles")

    tile_cache = CACHE_DIR / "tiles" / args.zone
    tile_cache.mkdir(parents=True, exist_ok=True)

    model = None
    results: dict[tuple[int, int], np.ndarray] = {}
    t_all = time.time()

    for pass_num in (0, 1):
        print(f"\n=== Checkerboard Pass {pass_num + 1}/2 ===")
        for ri, ry in enumerate(ys):
            for ci, rx in enumerate(xs):
                if (ci + ri) % 2 != pass_num:
                    continue
                idx = ri * n_cols + ci + 1
                cached_p = tile_cache / f"w_{ci}_{ri}.png"
                if args.skip_existing and cached_p.exists():
                    results[(ci, ri)] = np.asarray(Image.open(cached_p).convert("RGB"))
                    print(f"  [{idx}/{total}] cached ({ci},{ri})")
                    continue

                if model is None:
                    model = load_mlx_model()

                src_crop = src_mosaic[ry : ry + WIN_PX, rx : rx + WIN_PX]
                if src_crop.max() < 8:
                    results[(ci, ri)] = src_crop
                    continue

                inp = src_crop
                if pass_num == 1:
                    inp = inject_checkerboard_borders(src_crop, results, xs, ys, ci, ri)

                prompt = build_landmark_prompt(x_abs0 + rx, y_abs0 + ry, meta)
                tile_seed = args.seed + ri * 97 + ci * 31
                t0 = time.time()
                gen = generate_one_tile(model, inp, prompt, tile_seed)
                gen = restore_water(src_crop, gen)
                ok, corr, mdiff = quality_check(src_crop, gen)
                if not ok:
                    print(f"  [{idx}/{total}] QA retry ({ci},{ri}) corr={corr:.3f} diff={mdiff:.1f}")
                    gen2 = generate_one_tile(model, inp, prompt, tile_seed + 1)
                    gen2 = restore_water(src_crop, gen2)
                    ok2, corr2, mdiff2 = quality_check(src_crop, gen2)
                    if corr2 > corr:
                        gen, corr, mdiff = gen2, corr2, mdiff2

                Image.fromarray(gen).save(cached_p)
                results[(ci, ri)] = gen
                print(
                    f"  [{idx}/{total}] ({ci},{ri}) abs=({x_abs0+rx},{y_abs0+ry}) "
                    f"{time.time() - t0:.1f}s corr={corr:.3f} diff={mdiff:.1f}"
                )

    # Blend all generated overlapping 1024x1024 windows into a single seamless mosaic
    acc = np.zeros((H_roi, W_roi, 3), dtype=np.float32)
    wsum = np.zeros((H_roi, W_roi, 1), dtype=np.float32)
    for ri, ry in enumerate(ys):
        for ci, rx in enumerate(xs):
            gen = results[(ci, ri)].astype(np.float32)
            wt = tile_feather_weight(WIN_PX, WIN_PX, n_cols, n_rows, ci, ri)[:, :, None]
            acc[ry : ry + WIN_PX, rx : rx + WIN_PX] += gen * wt
            wsum[ry : ry + WIN_PX, rx : rx + WIN_PX] += wt

    ai_mosaic = np.clip(acc / np.maximum(wsum, 1e-5), 0, 255).astype(np.uint8)

    qa_path = CACHE_DIR / f"{args.zone}_mosaic_qa.png"
    save_qa_mosaic(src_mosaic, ai_mosaic, qa_path)

    tiles_by_level = write_ai_pyramid(ai_mosaic, c0, c1, r0, r1)

    manifest = {
        "version": 1,
        "model": MODEL_ID,
        "width": FULL_W,
        "height": FULL_H,
        "tileSize": TILE_SIZE,
        "minLevel": MIN_LEVEL,
        "maxLevel": MAX_LEVEL,
        "zones": [
            {
                "id": args.zone,
                "label": "Central Walled City & Sabarmati Riverfront Showcase",
                "cols": [c0, c1],
                "rows": [r0, r1],
            }
        ],
        "tiles": tiles_by_level,
        "updatedAt": int(time.time()),
    }
    AI_COVER_PATH.write_text(json.dumps(manifest, separators=(",", ":")))
    print(f"\nDone in {(time.time() - t_all)/60:.1f} min. Manifest -> {AI_COVER_PATH}")
    for lvl, keys in tiles_by_level.items():
        print(f"  L{lvl}: {len(keys)} AI tiles")


if __name__ == "__main__":
    main()
