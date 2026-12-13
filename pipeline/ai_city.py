"""Full-city checkerboard AI redraw orchestrator for Pixel Amdavad (Pixel Chennai pattern).

Adapted from rcdexta/pixelchennai (MIT) for 65536x32768 (2.0 px/m) Ahmedabad map tiles:
  python ai_city.py plan [--pilot]        # Build overlapping 1024px tile plan (with Amdavad landmark hints)
  python ai_city.py run [--limit N]      # Redraw pass-1 checkerboard + pass-2 seams under AI_CAP_USD cap

Safety guardrails:
  - Requires GEMINI_API_KEY in env (never hardcoded).
  - Hard-enforces AI_CAP_USD (default $5.00 pilot safety cap) before making paid image calls.
  - Supports --pilot mode (Walled City, Sabarmati Riverfront & IIMA only) before any full-city spend.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
from pathlib import Path

from proj import ll_to_px, load_meta

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "out"
AI_RUN_DIR = Path(os.environ.get("AI_RUN", str(ROOT / ".cache" / "ai_run")))
AI_CAP_USD = float(os.environ.get("AI_CAP_USD", "5.0"))
EST_COST_PER_TILE = 0.03

TILE_PX = 1024
OVERLAP_PX = 256
STEP_PX = TILE_PX - OVERLAP_PX

AMDAVAD_LANDMARKS = [
    (23.0270, 72.5811, "Jama Masjid, Amdavad: yellow sandstone triple-arched courtyard facade, vaulted prayer hall domes, and central stone ablution tank"),
    (23.0268, 72.5806, "Sidi Saiyyed Mosque: intricate carved limestone Tree-of-Life perforated stone jali windows inside a sandstone arcade"),
    (23.0249, 72.5837, "Teen Darwaja: historic saffron sandstone triple-arched ceremonial gateway crossing busy market traffic"),
    (23.0260, 72.5800, "Bhadra Fort: crenelated sandstone citadel walls, circular bastions, and landscaped Bhadra Plaza"),
    (23.0155, 72.5752, "Atal Foot Overbridge: swooping white tubular steel truss pedestrian bridge spanning blue Sabarmati River waters with vibrant Uttarayan kite-inspired panels"),
    (23.0329, 72.5364, "IIM Ahmedabad (Louis Kahn campus): monumental exposed terracotta red-brick geometric walls with signature large circular and pointed arch cutouts"),
    (23.0919, 72.5975, "Narendra Modi Stadium, Motera: gigantic circular multi-tier cricket bowl with radial white tensile PTFE roof ribs and lush striped green outfield"),
    (23.0063, 72.6012, "Kankaria Lake & Nagina Wadi: circular lake with terraced stone ghats, palm-lined promenade, causeway, and central island pavilion"),
    (23.0480, 72.5897, "Hutheesing Jain Temple: gleaming white carved marble courtyard temple with ornate tiered shikhara spires"),
    (23.0772, 72.6347, "SVPI International Airport (VAAH): Runway 05/23 markings, apron stands, glass aero-bridges, and terminal buildings"),
]


def landmark_hints_for_tile(meta: dict, x0: int, y0: int, w: int, h: int) -> list[str]:
    hints = []
    for lat, lon, desc in AMDAVAD_LANDMARKS:
        px, py = ll_to_px(meta, lon, lat)
        if x0 - 120 <= px <= x0 + w + 120 and y0 - 120 <= py <= y0 + h + 120:
            hints.append(desc)
    return hints


def cmd_plan(args):
    meta_path = OUT_DIR / ("meta_65k.json" if (OUT_DIR / "meta_65k.json").exists() else "meta.json")
    meta = load_meta(meta_path)
    W, H = meta["width"], meta["height"]
    AI_RUN_DIR.mkdir(parents=True, exist_ok=True)

    # Core pilot focus: Walled City + Sabarmati Riverfront + IIMA + Kankaria
    cx_w, cy_w = ll_to_px(meta, 72.576, 23.023)
    pilot_box = (cx_w - 3072, cy_w - 2048, cx_w + 3072, cy_w + 2048)

    cols = math.ceil(W / STEP_PX)
    rows = math.ceil(H / STEP_PX)
    plan = {"width": W, "height": H, "tile": TILE_PX, "overlap": OVERLAP_PX, "step": STEP_PX, "tiles": []}

    for r in range(rows):
        y0 = r * STEP_PX
        for c in range(cols):
            x0 = c * STEP_PX
            if args.pilot:
                if x0 + TILE_PX < pilot_box[0] or x0 > pilot_box[2] or y0 + TILE_PX < pilot_box[1] or y0 > pilot_box[3]:
                    continue
            hints = landmark_hints_for_tile(meta, x0, y0, TILE_PX, TILE_PX)
            pass_num = 1 if (r + c) % 2 == 0 else 2
            plan["tiles"].append({
                "key": f"{c}_{r}",
                "c": c,
                "r": r,
                "x0": x0,
                "y0": y0,
                "pass": pass_num,
                "hints": hints,
            })

    out_plan = AI_RUN_DIR / "plan.json"
    with open(out_plan, "w") as f:
        json.dump(plan, f, indent=2)
    est = len(plan["tiles"]) * EST_COST_PER_TILE
    p1 = sum(1 for t in plan["tiles"] if t["pass"] == 1)
    print(f"Planned {len(plan['tiles'])} tiles ({p1} pass-1, {len(plan['tiles']) - p1} pass-2) -> {out_plan}")
    print(f"Estimated Gemini cost: ${est:.2f} (active AI_CAP_USD=${AI_CAP_USD:.2f})")


def cmd_run(args):
    if not os.environ.get("GEMINI_API_KEY"):
        sys.exit("Refusing to run: GEMINI_API_KEY is not set.")
    plan_file = AI_RUN_DIR / "plan.json"
    if not plan_file.exists():
        sys.exit(f"Missing {plan_file}. Run `ai_city.py plan` first.")
    plan = json.load(open(plan_file))
    tiles = plan["tiles"][:args.limit] if args.limit else plan["tiles"]
    est_cost = len(tiles) * EST_COST_PER_TILE
    if est_cost > AI_CAP_USD:
        sys.exit(f"Estimated cost ${est_cost:.2f} exceeds AI_CAP_USD=${AI_CAP_USD:.2f}. Raise AI_CAP_USD or pass --limit.")

    src_dir = AI_RUN_DIR / "src"
    out_dir = AI_RUN_DIR / "painted"
    out_dir.mkdir(parents=True, exist_ok=True)
    for t in tiles:
        src_p = src_dir / f"{t['key']}.png"
        dst_p = out_dir / f"{t['key']}.png"
        if dst_p.exists():
            continue
        if not src_p.exists():
            print(f"Skipping {t['key']}: extract source crop to {src_p} first.")
            continue
        subprocess.run([sys.executable, str(Path(__file__).with_name("ai_tile.py")), str(src_p), str(dst_p)], check=True)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p_plan = sub.add_parser("plan")
    p_plan.add_argument("--pilot", action="store_true", help="Restrict to core Walled City / Riverfront / IIMA / Kankaria pilot (~30 tiles)")
    p_plan.set_defaults(func=cmd_plan)

    p_run = sub.add_parser("run")
    p_run.add_argument("--limit", type=int, default=0)
    p_run.set_defaults(func=cmd_run)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
