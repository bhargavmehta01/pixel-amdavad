"""Ultra-HD 131K (4.0 px/m, 131072x65536, maxLevel 17) MLX + RealESRGAN AI painter for Pixel Amdavad.

Pipeline per 1024x1024 window (at 2.0 px/m = 65536x32768 source):
  1. Reads calibrated 2.0 px/m paint.js tiles from .cache/paintjs_65k/{c}_{r}.png
  2. Runs 3-step Flux2KleinEdit (4B Q4 on Metal MLX, ~51s/window) with high-res hand-painted illustration prompt
  3. Applies deterministic Sabarmati water, river-bridge, hero-monument, and warm daylight LAB color locks
  4. Super-resolves 1024x1024 -> 4096x4096 -> 2048x2048 (4.0 px/m = 131072x65536, 16x pixel density vs 32K!)
     using RealESRGAN_x4plus_anime_6B on Apple Metal PyTorch MPS (~2.1s/window)
  5. Feather-blends across 256px (at 4.0 px/m) overlaps and exports crisp WebP (quality=90) DZI pyramid:
       site-tiles/tiles/amdavad_ai_files/{11..17}/{c}_{r}.webp
     plus web/public/ai_cover.json (version 3, width 131072, height 65536, maxLevel 17).

Modes:
  --zone hires-core    : Walled City, Jama Masjid, Sidi Saiyyed, Bhadra Fort, Teen Darwaja, Manek Chowk,
                         Das Khaman, Ellis Bridge, Atal Bridge & Sabarmati Riverfront (24 windows, ~21 min)
  --zone landmarks77   : Priority islands around ALL 77 iconic landmarks citywide (IIMA, Kankaria, Stadium, etc.)
  --zone full-spiral   : Concentric priority-spiral across the entire populated Greater Ahmedabad 131K canvas
  --zone box           : Custom 65K tile range (--cols C0 C1 --rows R0 R1)
"""
from __future__ import annotations

import argparse
import gc
import json
import math
import os
import shutil
import tempfile
import time
import urllib.request
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import cv2
import numpy as np
from PIL import Image, ImageDraw
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parent.parent
PAINTJS_65K_DIR = ROOT / ".cache" / "paintjs_65k"
MODELS_DIR = ROOT / ".cache" / "models"
ESRGAN_PATH = MODELS_DIR / "RealESRGAN_x4plus_anime_6B.pth"
ESRGAN_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth"

DST_TILES_DIR = ROOT / "site-tiles" / "tiles" / "amdavad_ai_files"
AI_COVER_PATH = ROOT / "web" / "public" / "ai_cover.json"
VIEWER_DATA_PATH = ROOT / "web" / "public" / "viewer_data.json"
CACHE_DIR = ROOT / ".cache" / "ai_mlx_131k"

TILE_SIZE = 512
# Diffusion operates on 65K (2.0 px/m); RealESRGAN 2x outputs 131K (4.0 px/m)!
SRC_W = 65536
SRC_H = 32768
SR_SCALE = 2
OUT_W = SRC_W * SR_SCALE   # 131072 (maxLevel = 17, 256 cols of 512px)
OUT_H = SRC_H * SR_SCALE   # 65536  (128 rows of 512px)
MAX_LEVEL = 17
MIN_LEVEL = 11

WIN_PX = 1024              # at 2.0 px/m (becomes 2048x2048 at 4.0 px/m)
OVERLAP_PX = 128
STEP_PX = WIN_PX - OVERLAP_PX  # 896 -> 73x37 = 2701 global windows

# 65K tile bounds for hires-core (9x7 L16 tiles -> 18x14 = 252 L17 tiles = 9216x7168 px!)
CORE_65K_COLS = (72, 80)   # 65K x = 36864..41472 (32K x = 18432..20736)
CORE_65K_ROWS = (34, 40)   # 65K y = 17408..20992 (32K y = 8704..10496)

MODEL_ID = "mflux-community/flux2-klein-4b-mflux-q4"

BASE_PROMPT = (
    "Image 1 is an exact isometric city blueprint. Repaint it as a richly detailed, high-resolution "
    "hand-painted isometric illustration in the style of a premium city-builder game: crisp clean dark ink "
    "outlines, smooth shading, realistic warm sandstone, stucco and terracotta textures, individual windows, "
    "balconies, chhajja sunshades, rooftop water tanks, shop awnings, lush trees with leaf detail, cars, "
    "buses, green-and-yellow auto-rickshaws and tiny walking people. Keep every building, dome, arch, road, "
    "bridge, tree, park and turquoise water body in its exact position, footprint, height and colour palette. "
    "Do not add or remove structures, and never place buildings or trees on water or stone courtyards. "
    "Uniform warm daylight, no vignette, no pixelation, no dithering, no text, no blur."
)

# Radii in 65K (2.0 px/m) coordinates for bespoke paint.js hero landmarks
HERO_MONUMENTS_65K = [
    ("jama-masjid", 270, 190),
    ("sidi-saiyyed-mosque", 104, 84),
    ("bhadra-fort", 230, 170),
    ("teen-darwaja", 110, 90),
    ("atal-bridge", 450, 210),
    ("ellis-bridge", 550, 220),
    ("narendra-modi-stadium", 530, 310),
    ("kankaria-lake", 230, 150),
    ("iim-ahmedabad", 330, 250),
    ("sarkhej-roza", 270, 200),
    ("hutheesing-jain-temple", 170, 130),
    ("sabarmati-ashram", 150, 110),
]


def build_grid_positions(total_span: int, win: int = WIN_PX, step: int = STEP_PX) -> list[int]:
    pos = list(range(0, total_span - win + 1, step))
    if pos[-1] != total_span - win:
        pos.append(total_span - win)
    return pos


G_XS = build_grid_positions(SRC_W, WIN_PX, STEP_PX)  # 73 cols
G_YS = build_grid_positions(SRC_H, WIN_PX, STEP_PX)  # 37 rows


# ---------------- RealESRGAN_x4plus_anime_6B (PyTorch MPS) ---------------- #
class _RDB(nn.Module):
    def __init__(self, nf: int = 64, gc: int = 32):
        super().__init__()
        self.conv1 = nn.Conv2d(nf, gc, 3, 1, 1)
        self.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
        self.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1)
        self.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
        self.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(0.2, inplace=True)

    def forward(self, x):
        x1 = self.lrelu(self.conv1(x))
        x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
        x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
        x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
        x5 = self.conv5(torch.cat((x, x1, x2, x3, x4), 1))
        return x5 * 0.2 + x


class _RRDB(nn.Module):
    def __init__(self, nf: int = 64, gc: int = 32):
        super().__init__()
        self.rdb1 = _RDB(nf, gc)
        self.rdb2 = _RDB(nf, gc)
        self.rdb3 = _RDB(nf, gc)

    def forward(self, x):
        return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x


class RRDBNetAnime6B(nn.Module):
    def __init__(self):
        super().__init__()
        nf, gc = 64, 32
        self.conv_first = nn.Conv2d(3, nf, 3, 1, 1)
        self.body = nn.Sequential(*[_RRDB(nf, gc) for _ in range(6)])
        self.conv_body = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1)
        self.conv_last = nn.Conv2d(nf, 3, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(0.2, inplace=True)

    def forward(self, x):
        fea = self.conv_first(x)
        fea = fea + self.conv_body(self.body(fea))
        fea = self.lrelu(self.conv_up1(F.interpolate(fea, scale_factor=2, mode="nearest")))
        fea = self.lrelu(self.conv_up2(F.interpolate(fea, scale_factor=2, mode="nearest")))
        return self.conv_last(self.lrelu(self.conv_hr(fea)))


def load_esrgan() -> tuple[RRDBNetAnime6B, torch.device]:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    if not ESRGAN_PATH.exists():
        print(f"Downloading RealESRGAN_x4plus_anime_6B -> {ESRGAN_PATH}...")
        urllib.request.urlretrieve(ESRGAN_URL, ESRGAN_PATH)
    dev = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    net = RRDBNetAnime6B()
    sd = torch.load(ESRGAN_PATH, map_location="cpu")
    net.load_state_dict(sd.get("params_ema", sd), strict=True)
    net.eval().to(dev)
    if dev.type == "mps":
        net = net.half()
    return net, dev


def super_resolve_2x(net: RRDBNetAnime6B, dev: torch.device, rgb_1024: np.ndarray) -> np.ndarray:
    """Neural 4x upscale (1024 -> 4096) followed by Lanczos 2x anti-alias downsample -> 2048x2048 (4.0 px/m)."""
    arr = rgb_1024.astype(np.float32) / 255.0
    ten = torch.from_numpy(arr).permute(2, 0, 1).unsqueeze(0).to(dev)
    if dev.type == "mps":
        ten = ten.half()
    with torch.no_grad():
        out4 = net(ten).clamp(0.0, 1.0)
        out2 = F.interpolate(out4.float(), size=(WIN_PX * SR_SCALE, WIN_PX * SR_SCALE), mode="bicubic", align_corners=False).clamp(0.0, 1.0)
    if dev.type == "mps":
        torch.mps.synchronize()
    res = (out2[0].permute(1, 2, 0).cpu().numpy() * 255.0).round().astype(np.uint8)
    del ten, out4, out2
    if dev.type == "mps":
        torch.mps.empty_cache()
    return res


# ---------------- Geometry & Colour Locks at 2.0 px/m ---------------- #
def load_hero_monuments_65k() -> list[tuple[str, float, float, int, int]]:
    places_by_slug: dict[str, dict] = {}
    if VIEWER_DATA_PATH.exists():
        vd = json.loads(VIEWER_DATA_PATH.read_text())
        for p in vd.get("places", []):
            places_by_slug[p["slug"]] = p
    out = []
    for slug, rx, ry in HERO_MONUMENTS_65K:
        p = places_by_slug.get(slug)
        if p and "x" in p and "y" in p:
            out.append((slug, float(p["x"]) * 2.0, float(p["y"]) * 2.0, rx, ry))
    return out


def read_paintjs_65k_crop(x0: int, y0: int, w: int = WIN_PX, h: int = WIN_PX) -> np.ndarray:
    canvas = np.full((h, w, 3), (0xF1, 0xDD, 0xB9), dtype=np.uint8)
    c_start = max(0, x0 // TILE_SIZE)
    c_end = min(127, (x0 + w - 1) // TILE_SIZE)
    r_start = max(0, y0 // TILE_SIZE)
    r_end = min(63, (y0 + h - 1) // TILE_SIZE)
    for r in range(r_start, r_end + 1):
        for c in range(c_start, c_end + 1):
            p = PAINTJS_65K_DIR / f"{c}_{r}.png"
            if not p.exists():
                raise FileNotFoundError(f"Missing 65K source tile {p}; run bake_paintjs_65k.py first.")
            tile = np.asarray(Image.open(p).convert("RGB"))
            tx0, ty0 = c * TILE_SIZE, r * TILE_SIZE
            ix0, iy0 = max(x0, tx0), max(y0, ty0)
            ix1, iy1 = min(x0 + w, tx0 + TILE_SIZE), min(y0 + h, ty0 + TILE_SIZE)
            if ix1 > ix0 and iy1 > iy0:
                canvas[iy0 - y0 : iy1 - y0, ix0 - x0 : ix1 - x0] = tile[
                    iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0
                ]
    return canvas


def ink_enhance(src_rgb: np.ndarray) -> np.ndarray:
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


def extract_water_and_bridges_65k(src_rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    r = src_rgb[:, :, 0].astype(np.int16)
    g = src_rgb[:, :, 1].astype(np.int16)
    b = src_rgb[:, :, 2].astype(np.int16)
    raw = ((b - r > 26) & (g - r > 32) & (g > 150) & (b > 150) & (r < 175)).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(raw, connectivity=8)
    clean_water = np.zeros_like(raw)
    for idx in range(1, num_labels):
        if stats[idx, cv2.CC_STAT_AREA] >= 1200:
            clean_water[labels == idx] = 255
    if clean_water.max() == 0:
        z = np.zeros((src_rgb.shape[0], src_rgb.shape[1]), dtype=np.float32)
        return z, z

    close_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (115, 115))
    closed_water = cv2.morphologyEx(clean_water, cv2.MORPH_CLOSE, close_k)
    bridge_raw = ((closed_water > 0) & (clean_water == 0)).astype(np.uint8) * 255
    if bridge_raw.max() > 0:
        dil_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        bridge_raw = cv2.dilate(bridge_raw, dil_k, iterations=1)
        bridge_mask = np.clip(cv2.GaussianBlur(bridge_raw.astype(np.float32) / 255.0, (7, 7), 1.6), 0.0, 1.0)
    else:
        bridge_mask = np.zeros((src_rgb.shape[0], src_rgb.shape[1]), dtype=np.float32)

    erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    water_eroded = cv2.erode(clean_water, erode_k, iterations=1)
    water_mask = np.clip(cv2.GaussianBlur(water_eroded.astype(np.float32) / 255.0, (7, 7), 1.6) * 0.95, 0.0, 0.95)
    return water_mask, bridge_mask


def postprocess_2ppm(
    src_rgb: np.ndarray,
    gen_rgb: np.ndarray,
    wx0: int,
    wy0: int,
    hero_monuments: list[tuple[str, float, float, int, int]],
) -> np.ndarray:
    sr, sg, sb = src_rgb[:, :, 0].astype(np.int16), src_rgb[:, :, 1].astype(np.int16), src_rgb[:, :, 2].astype(np.int16)
    gr, gg, gb = gen_rgb[:, :, 0].astype(np.int16), gen_rgb[:, :, 1].astype(np.int16), gen_rgb[:, :, 2].astype(np.int16)

    src_is_green = (sg - sr > 10) & (sg > sb - 4)
    gen_fake_green = (~src_is_green) & (gg - gr > 15) & (gg - gb > 11)
    src_is_water = (sb - sr > 18) & (sg - sr > 14)
    gen_fake_blue = (~src_is_water) & (gb - gr > 25) & (gb > 135)

    halluc = (gen_fake_green | gen_fake_blue).astype(np.float32)
    if halluc.max() > 0:
        halluc = cv2.GaussianBlur(halluc, (9, 9), 2.0)

    src_lab = cv2.cvtColor(src_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    gen_lab = cv2.cvtColor(gen_rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    out_lab = gen_lab.copy()
    # Keep 75% of Flux's crisp hand-painted luminance contrast while anchoring warm daylight tone
    out_lab[:, :, 0] = 0.25 * src_lab[:, :, 0] + 0.75 * gen_lab[:, :, 0]
    w_ab = np.clip(0.26 + 0.74 * halluc, 0.26, 1.0)[:, :, None]
    out_lab[:, :, 1:] = gen_lab[:, :, 1:] * (1.0 - w_ab) + src_lab[:, :, 1:] * w_ab
    out_f = cv2.cvtColor(np.clip(out_lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB).astype(np.float32)

    inked = ink_enhance(src_rgb).astype(np.float32)
    src_f = src_rgb.astype(np.float32)

    wmask, bmask = extract_water_and_bridges_65k(src_rgb)
    if bmask.max() > 0.01:
        ba = (bmask * 0.80)[:, :, None]
        out_f = out_f * (1.0 - ba) + inked * ba
    if wmask.max() > 0.01:
        wa = wmask[:, :, None]
        out_f = out_f * (1.0 - wa) + src_f * wa

    h, w, _ = src_rgb.shape
    mon_mask = np.zeros((h, w), dtype=np.uint8)
    has_mon = False
    for _slug, px, py, rx, ry in hero_monuments:
        cx, cy = int(round(px - wx0)), int(round(py - wy0))
        if cx + rx < 0 or cx - rx >= w or cy + ry < 0 or cy - ry >= h:
            continue
        cv2.ellipse(mon_mask, (cx, cy), (rx, ry), 0, 0, 360, 255, -1)
        has_mon = True
    if has_mon:
        soft_m = cv2.GaussianBlur(mon_mask.astype(np.float32) / 255.0, (35, 35), 10.0)
        eff_m = (soft_m * (1.0 - wmask * 0.85) * 0.62)[:, :, None]
        out_f = out_f * (1.0 - eff_m) + inked * eff_m

    return np.clip(out_f, 0, 255).astype(np.uint8)


def inject_checkerboard_2ppm(
    inp_rgb: np.ndarray,
    gx: int,
    gy: int,
    cache_2ppm_dir: Path,
) -> np.ndarray:
    out = inp_rgb.astype(np.float32)
    x0, y0 = G_XS[gx], G_YS[gy]
    seed_w, feather = 96, 28
    for ngx, ngy in ((gx - 1, gy), (gx + 1, gy), (gx, gy - 1), (gx, gy + 1)):
        p = cache_2ppm_dir / f"g2_{ngx}_{ngy}.png"
        if not p.exists():
            continue
        nb = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32)
        nx0, ny0 = G_XS[ngx], G_YS[ngy]
        ix0, iy0 = max(x0, nx0), max(y0, ny0)
        ix1, iy1 = min(x0 + WIN_PX, nx0 + WIN_PX), min(y0 + WIN_PX, ny0 + WIN_PX)
        if ix1 <= ix0 or iy1 <= iy0:
            continue
        nb_crop = nb[iy0 - ny0 : iy1 - ny0, ix0 - nx0 : ix1 - nx0]
        sy0, sy1 = iy0 - y0, iy1 - y0
        sx0, sx1 = ix0 - x0, ix1 - x0
        ow, oh = sx1 - sx0, sy1 - sy0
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


def load_mlx_model():
    from mflux.models.common.config.model_config import ModelConfig
    from mflux.models.flux2.variants.edit.flux2_klein_edit import Flux2KleinEdit

    print(f"Loading MLX model {MODEL_ID}...")
    t0 = time.time()
    m = Flux2KleinEdit(quantize=None, model_path=MODEL_ID, model_config=ModelConfig.flux2_klein_4b())
    print(f"MLX model loaded in {time.time() - t0:.2f}s")
    return m


def generate_tile_3step(model, src_rgb: np.ndarray, seed: int, steps: int = 3) -> np.ndarray:
    import mlx.core as mx

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        in_path = tf.name
    try:
        Image.fromarray(src_rgb).save(in_path)
        out = model.generate_image(
            seed=seed,
            prompt=BASE_PROMPT,
            num_inference_steps=steps,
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


def feather_weight_4ppm(gx: int, gy: int) -> np.ndarray:
    w4 = WIN_PX * SR_SCALE   # 2048
    ramp = OVERLAP_PX * SR_SCALE  # 256
    wx = np.ones(w4, dtype=np.float32)
    wy = np.ones(w4, dtype=np.float32)
    if gx > 0:
        wx[:ramp] = np.sin(np.linspace(0.05, math.pi / 2, ramp)) ** 2
    if gx < len(G_XS) - 1:
        wx[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.05, ramp)) ** 2
    if gy > 0:
        wy[:ramp] = np.sin(np.linspace(0.05, math.pi / 2, ramp)) ** 2
    if gy < len(G_YS) - 1:
        wy[-ramp:] = np.sin(np.linspace(math.pi / 2, 0.05, ramp)) ** 2
    return np.outer(wy, wx)


def export_131k_pyramid(cache_4ppm_dir: Path, zone_id: str, label: str) -> dict[str, list[str]]:
    """Tile-by-tile streaming export of all cached 2048x2048 (4.0 px/m) windows into L17..L11 WebP tiles.

    Uses constant O(1) memory even when all 2,701 full-city 131K windows are present!
    """
    DST_TILES_DIR.mkdir(parents=True, exist_ok=True)
    for sub in DST_TILES_DIR.iterdir():
        if sub.is_dir():
            shutil.rmtree(sub)

    win_files = sorted(cache_4ppm_dir.glob("g4_*_*.webp"))
    win_coords: list[tuple[int, int, Path]] = []
    win_set: set[tuple[int, int]] = set()
    for p in win_files:
        parts = p.stem.split("_")
        if len(parts) == 3:
            gx, gy = int(parts[1]), int(parts[2])
            win_coords.append((gx, gy, p))
            win_set.add((gx, gy))

    if not win_coords:
        return {}

    # Index which L17 512px tiles (0..255 x 0..127) are touched by which 2048x2048 windows
    w4 = WIN_PX * SR_SCALE  # 2048
    tile_to_wins: dict[tuple[int, int], list[tuple[int, int, Path]]] = {}
    for gx, gy, p in win_coords:
        x0, y0 = G_XS[gx] * SR_SCALE, G_YS[gy] * SR_SCALE
        tc0, tc1 = x0 // TILE_SIZE, (x0 + w4 - 1) // TILE_SIZE
        tr0, tr1 = y0 // TILE_SIZE, (y0 + w4 - 1) // TILE_SIZE
        for tr in range(tr0, tr1 + 1):
            for tc in range(tc0, tc1 + 1):
                tile_to_wins.setdefault((tc, tr), []).append((gx, gy, p))

    # Build a small window LRU cache so each 2048x2048 WebP is decoded only a couple of times
    lru: dict[tuple[int, int], np.ndarray] = {}

    def get_win(gx: int, gy: int, p: Path) -> np.ndarray:
        if (gx, gy) not in lru:
            if len(lru) >= 24:
                lru.pop(next(iter(lru)))
            lru[(gx, gy)] = np.asarray(Image.open(p).convert("RGB"), dtype=np.float32)
        return lru[(gx, gy)]

    # Smooth window-interior alpha mask so outer borders of ANY painted cluster/island feather invisibly!
    fade = 144

    def window_alpha(gx: int, gy: int) -> np.ndarray:
        ax = np.ones(w4, dtype=np.float32)
        ay = np.ones(w4, dtype=np.float32)
        if gx > 0 and (gx - 1, gy) not in win_set:
            ax[:fade] = np.sin(np.linspace(0.0, math.pi / 2, fade)) ** 2
        if gx < len(G_XS) - 1 and (gx + 1, gy) not in win_set:
            ax[-fade:] = np.sin(np.linspace(math.pi / 2, 0.0, fade)) ** 2
        if gy > 0 and (gx, gy - 1) not in win_set:
            ay[:fade] = np.sin(np.linspace(0.0, math.pi / 2, fade)) ** 2
        if gy < len(G_YS) - 1 and (gx, gy + 1) not in win_set:
            ay[-fade:] = np.sin(np.linspace(math.pi / 2, 0.0, fade)) ** 2
        return np.outer(ay, ax)

    lvl17_dir = DST_TILES_DIR / str(MAX_LEVEL)
    lvl17_dir.mkdir(parents=True, exist_ok=True)
    written_17: set[tuple[int, int]] = set()

    for (tc, tr) in sorted(tile_to_wins.keys()):
        tx0, ty0 = tc * TILE_SIZE, tr * TILE_SIZE
        acc = np.zeros((TILE_SIZE, TILE_SIZE, 3), dtype=np.float32)
        wsum = np.zeros((TILE_SIZE, TILE_SIZE, 1), dtype=np.float32)
        amax = np.zeros((TILE_SIZE, TILE_SIZE), dtype=np.float32)

        for gx, gy, p in tile_to_wins[(tc, tr)]:
            wx0, wy0 = G_XS[gx] * SR_SCALE, G_YS[gy] * SR_SCALE
            ix0, iy0 = max(tx0, wx0), max(ty0, wy0)
            ix1, iy1 = min(tx0 + TILE_SIZE, wx0 + w4), min(ty0 + TILE_SIZE, wy0 + w4)
            if ix1 <= ix0 or iy1 <= iy0:
                continue
            w_arr = get_win(gx, gy, p)
            wt = feather_weight_4ppm(gx, gy)
            wa = window_alpha(gx, gy)
            sub_rgb = w_arr[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0]
            sub_wt = (wt[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0] * np.maximum(wa[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0], 1e-3))[:, :, None]
            acc[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] += sub_rgb * sub_wt
            wsum[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] += sub_wt
            amax[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0] = np.maximum(
                amax[iy0 - ty0 : iy1 - ty0, ix0 - tx0 : ix1 - tx0],
                wa[iy0 - wy0 : iy1 - wy0, ix0 - wx0 : ix1 - wx0],
            )

        if float(amax.max()) < 0.03:
            continue
        rgb = np.clip(acc / np.maximum(wsum, 1e-5), 0, 255).astype(np.uint8)
        alpha_u8 = np.clip(amax * 255.0, 0, 255).astype(np.uint8)
        dst = lvl17_dir / f"{tc}_{tr}.webp"
        if int(alpha_u8.min()) >= 250:
            Image.fromarray(rgb, mode="RGB").save(dst, format="WEBP", quality=90, method=4)
        else:
            Image.fromarray(np.dstack([rgb, alpha_u8]), mode="RGBA").save(dst, format="WEBP", quality=90, method=4)
        written_17.add((tc, tr))

    tiles_by_level: dict[str, list[str]] = {
        str(MAX_LEVEL): sorted(f"{c}_{r}" for (c, r) in written_17)
    }

    # Bottom-up pyramid 16..11 on disk (low RAM!)
    cur_coords = written_17
    for level in range(MAX_LEVEL - 1, MIN_LEVEL - 1, -1):
        child_dir = DST_TILES_DIR / str(level + 1)
        lvl_dir = DST_TILES_DIR / str(level)
        lvl_dir.mkdir(parents=True, exist_ok=True)
        parents = sorted({(c // 2, r // 2) for (c, r) in cur_coords})
        next_coords: set[tuple[int, int]] = set()
        for pc, pr in parents:
            canvas = Image.new("RGBA", (TILE_SIZE * 2, TILE_SIZE * 2), (0, 0, 0, 0))
            has_any = False
            for dy in (0, 1):
                for dx in (0, 1):
                    cc, cr = pc * 2 + dx, pr * 2 + dy
                    if (cc, cr) in cur_coords:
                        canvas.paste(Image.open(child_dir / f"{cc}_{cr}.webp").convert("RGBA"), (dx * TILE_SIZE, dy * TILE_SIZE))
                        has_any = True
            if not has_any:
                continue
            half = canvas.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            a_arr = np.asarray(half)[:, :, 3]
            if int(a_arr.max()) < 6:
                continue
            dst = lvl_dir / f"{pc}_{pr}.webp"
            if int(a_arr.min()) >= 250:
                half.convert("RGB").save(dst, format="WEBP", quality=90, method=4)
            else:
                half.save(dst, format="WEBP", quality=90, method=4)
            next_coords.add((pc, pr))
        tiles_by_level[str(level)] = sorted(f"{c}_{r}" for (c, r) in next_coords)
        cur_coords = next_coords

    manifest = {
        "version": 3,
        "model": f"{MODEL_ID} + RealESRGAN_x4plus_anime_6B (4.0 px/m)",
        "width": OUT_W,
        "height": OUT_H,
        "tileSize": TILE_SIZE,
        "minLevel": MIN_LEVEL,
        "maxLevel": MAX_LEVEL,
        "zones": [{"id": zone_id, "label": label, "windows": len(win_coords)}],
        "tiles": tiles_by_level,
        "updatedAt": int(time.time()),
    }
    AI_COVER_PATH.write_text(json.dumps(manifest, separators=(",", ":")))
    return tiles_by_level


def save_131k_landmarks_qa(out_path: Path):
    """Side-by-side native 1:1 4.0 px/m crops (512x512 = 128m x 128m!) across priority landmarks."""
    vd = json.loads(VIEWER_DATA_PATH.read_text())
    places = {p["slug"]: p for p in vd["places"]}
    slugs = [
        "jama-masjid",
        "sidi-saiyyed-mosque",
        "atal-bridge",
        "ellis-bridge",
        "das-khaman",
        "bhadra-fort",
        "teen-darwaja",
        "manek-chowk",
    ]
    lvl17 = DST_TILES_DIR / str(MAX_LEVEL)
    rows = []
    for slug in slugs:
        p = places.get(slug)
        if not p:
            continue
        px4, py4 = float(p["x"]) * 4.0, float(p["y"]) * 4.0
        tc, tr = int(px4 // TILE_SIZE), int(py4 // TILE_SIZE)
        if not (lvl17 / f"{tc}_{tr}.webp").exists():
            continue
        # Assemble 1024x1024 at 4.0 px/m (256m x 256m) + 1:1 native 512x512 zoom
        x0, y0 = int(px4 - 512), int(py4 - 512)
        ai_1024 = Image.new("RGB", (1024, 1024), (0xF1, 0xDD, 0xB9))
        for rr in range(y0 // TILE_SIZE, (y0 + 1023) // TILE_SIZE + 1):
            for cc in range(x0 // TILE_SIZE, (x0 + 1023) // TILE_SIZE + 1):
                tp = lvl17 / f"{cc}_{rr}.webp"
                if tp.exists():
                    im = Image.open(tp).convert("RGBA")
                    bg = Image.new("RGBA", im.size, (0xF1, 0xDD, 0xB9, 255))
                    bg.alpha_composite(im)
                    ai_1024.paste(bg.convert("RGB"), (cc * TILE_SIZE - x0, rr * TILE_SIZE - y0))
        src_512 = Image.fromarray(read_paintjs_65k_crop(int(p["x"] * 2 - 256), int(p["y"] * 2 - 256), 512, 512))
        ai_overview = ai_1024.resize((512, 512), Image.Resampling.LANCZOS)
        ai_native_4ppm = ai_1024.crop((256, 256, 768, 768))
        strip = Image.new("RGB", (1536, 512))
        for i, (im, lbl) in enumerate([
            (src_512, f"PAINT.JS 2px/m {slug}"),
            (ai_overview, f"131K AI 256m view {slug}"),
            (ai_native_4ppm, f"131K AI 1:1 NATIVE 4px/m {slug}"),
        ]):
            dr = ImageDraw.Draw(im)
            dr.rectangle([0, 0, 340, 22], fill=(0, 0, 0))
            dr.text((6, 4), lbl, fill=(0, 255, 140) if i == 2 else (255, 255, 0))
            strip.paste(im, (i * 512, 0))
        rows.append(strip)

    if rows:
        sheet = Image.new("RGB", (1536, 512 * len(rows)))
        for idx, r in enumerate(rows):
            sheet.paste(r, (0, idx * 512))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sheet.save(out_path)
        print(f"Saved 131K Ultra-HD QA sheet -> {out_path} ({sheet.width}x{sheet.height})")


def select_target_windows(zone: str, cols: list[int], rows: list[int]) -> tuple[list[tuple[int, int]], str]:
    vd = json.loads(VIEWER_DATA_PATH.read_text())
    places = vd.get("places", [])

    if zone in ("hires-core", "box"):
        c0, c1 = CORE_65K_COLS if zone == "hires-core" else cols
        r0, r1 = CORE_65K_ROWS if zone == "hires-core" else rows
        rx0, rx1 = c0 * TILE_SIZE, (c1 + 1) * TILE_SIZE
        ry0, ry1 = r0 * TILE_SIZE, (r1 + 1) * TILE_SIZE
        wins = [
            (gx, gy)
            for gy, wy0 in enumerate(G_YS) if wy0 + WIN_PX > ry0 and wy0 < ry1
            for gx, wx0 in enumerate(G_XS) if wx0 + WIN_PX > rx0 and wx0 < rx1
        ]
        lbl = "Ultra-HD 131K Historic & Sabarmati Riverfront Core (4.0 px/m)" if zone == "hires-core" else f"Custom 131K Zone {c0}..{c1}x{r0}..{r1}"
        return wins, lbl

    if zone == "landmarks77":
        hit: set[tuple[int, int]] = set()
        for p in places:
            px, py = float(p["x"]) * 2.0, float(p["y"]) * 2.0
            for gy, wy0 in enumerate(G_YS):
                if wy0 - 320 <= py <= wy0 + WIN_PX + 320:
                    for gx, wx0 in enumerate(G_XS):
                        if wx0 - 320 <= px <= wx0 + WIN_PX + 320:
                            hit.add((gx, gy))
        # Sort outward from Bhadra Fort center so central clusters complete first
        cx0, cy0 = 38556.0, 18595.0
        wins = sorted(hit, key=lambda g: math.hypot(G_XS[g[0]] + 512 - cx0, G_YS[g[1]] + 512 - cy0))
        return wins, "Ultra-HD 131K All-77-Landmarks Citywide Showcase (4.0 px/m)"

    # full-spiral: all windows ordered outward from Bhadra Fort, landmarks first
    cx0, cy0 = 38556.0, 18595.0
    lm_pts = [(float(p["x"]) * 2.0, float(p["y"]) * 2.0) for p in places]

    def priority_key(g: tuple[int, int]):
        wx0, wy0 = G_XS[g[0]], G_YS[g[1]]
        has_lm = any(wx0 - 320 <= px <= wx0 + WIN_PX + 320 and wy0 - 320 <= py <= wy0 + WIN_PX + 320 for px, py in lm_pts)
        dist = math.hypot(wx0 + 512 - cx0, wy0 + 512 - cy0)
        return (0 if has_lm else 1, dist)

    all_wins = [(gx, gy) for gy in range(len(G_YS)) for gx in range(len(G_XS))]
    return sorted(all_wins, key=priority_key), "Ultra-HD 131K Greater Amdavad Metropolitan Map (4.0 px/m)"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zone", choices=["hires-core", "landmarks77", "full-spiral", "box"], default="hires-core")
    ap.add_argument("--cols", nargs=2, type=int, default=list(CORE_65K_COLS))
    ap.add_argument("--rows", nargs=2, type=int, default=list(CORE_65K_ROWS))
    ap.add_argument("--steps", type=int, default=3)
    ap.add_argument("--seed", type=int, default=1411)
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--checkpoint-every", type=int, default=0)
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    target_windows, label = select_target_windows(args.zone, args.cols, args.rows)
    if args.limit > 0:
        target_windows = target_windows[: args.limit]
    total = len(target_windows)
    print(f"Zone '{args.zone}': {total} Ultra-HD windows (2.0 px/m -> 4.0 px/m 131K, steps={args.steps})")

    cache_2ppm = CACHE_DIR / "win_2ppm"
    cache_4ppm = CACHE_DIR / "win_4ppm"
    cache_2ppm.mkdir(parents=True, exist_ok=True)
    cache_4ppm.mkdir(parents=True, exist_ok=True)

    hero_monuments = load_hero_monuments_65k()
    esrgan_net, esrgan_dev = load_esrgan()
    mlx_model = None

    t_all = time.time()
    rendered_now = 0
    idx = 0

    for pass_num in (0, 1):
        print(f"\n=== Checkerboard Pass {pass_num + 1}/2 ===")
        for gx, gy in target_windows:
            if (gx + gy) % 2 != pass_num:
                continue
            idx += 1
            p2 = cache_2ppm / f"g2_{gx}_{gy}.png"
            p4 = cache_4ppm / f"g4_{gx}_{gy}.webp"
            if args.skip_existing and p2.exists() and p4.exists():
                print(f"  [{idx}/{total}] cached g=({gx},{gy}) 65k=({G_XS[gx]},{G_YS[gy]})")
                continue

            wx0, wy0 = G_XS[gx], G_YS[gy]
            src_crop = read_paintjs_65k_crop(wx0, wy0, WIN_PX, WIN_PX)
            if float(src_crop.std()) < 1.5:
                print(f"  [{idx}/{total}] empty ground skip g=({gx},{gy})")
                continue

            if mlx_model is None:
                mlx_model = load_mlx_model()

            inp = src_crop if pass_num == 0 else inject_checkerboard_2ppm(src_crop, gx, gy, cache_2ppm)
            tile_seed = args.seed + gy * 97 + gx * 31
            t0 = time.time()
            gen2 = generate_tile_3step(mlx_model, inp, tile_seed, steps=args.steps)
            gen2 = postprocess_2ppm(src_crop, gen2, wx0, wy0, hero_monuments)
            Image.fromarray(gen2).save(p2)

            t_sr = time.time()
            gen4 = super_resolve_2x(esrgan_net, esrgan_dev, gen2)
            Image.fromarray(gen4).save(p4, format="WEBP", quality=93, method=4)
            sr_dt = time.time() - t_sr
            rendered_now += 1
            print(
                f"  [{idx}/{total}] g=({gx},{gy}) 65k=({wx0},{wy0}) "
                f"total={time.time()-t0:.1f}s (SR={sr_dt:.1f}s)"
            )

            if args.checkpoint_every and rendered_now % args.checkpoint_every == 0:
                print(f"  [checkpoint] exporting 131K pyramid after {rendered_now} new windows...")
                export_131k_pyramid(cache_4ppm, args.zone, label)

    tiles_by_level = export_131k_pyramid(cache_4ppm, args.zone, label)
    save_131k_landmarks_qa(CACHE_DIR / f"{args.zone}_131k_qa.png")

    print(f"\nDone in {(time.time() - t_all) / 60:.1f} min. Manifest -> {AI_COVER_PATH}")
    for lvl, keys in sorted(tiles_by_level.items(), key=lambda kv: int(kv[0]), reverse=True):
        print(f"  L{lvl}: {len(keys)} Ultra-HD WebP tiles")


if __name__ == "__main__":
    main()
