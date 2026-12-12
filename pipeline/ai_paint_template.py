"""Optional Gemini Batch API Isometric Tile Painter for Pixel Amdavad.

Adapted from rcdexta/pixelchennai's pipeline for Ahmedabad (EPSG:32643).
Requires GEMINI_API_KEY and a Google AI Studio billing budget.
Run:
  export GEMINI_API_KEY=...
  export AI_CAP_USD=25
  uv run python ai_paint_template.py plan
  uv run python ai_paint_template.py run --limit 25
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from PIL import Image

from proj import load_meta

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "out"
AI_DIR = ROOT / ".cache" / "ai_run"

TILE_PX = 1024
OVERLAP_PX = 256
STEP_PX = TILE_PX - OVERLAP_PX  # 768 px stride

PROMPT_STYLE = (
    "Paint this exact isometric city drawing of Ahmedabad (Amdavad), Gujarat as crisp "
    "hand-crafted 2:1 isometric pixel art. Preserve every building footprint, road, bridge, "
    "and riverbank position strictly from the drawing — do NOT invent bridges, markets, or "
    "buildings on parks or water. Warm sandstone, lime-plaster ochre, terracotta brick, and "
    "Sabarmati turquoise palette, lit from the upper-left, crisp 1px edges."
)


def plan_tiles(art_path: Path, meta: dict) -> list[dict]:
    Image.MAX_IMAGE_PIXELS = None
    im = Image.open(art_path)
    w, h = im.size
    tiles = []
    idx = 0
    for row, y0 in enumerate(range(0, h, STEP_PX)):
        for col, x0 in enumerate(range(0, w, STEP_PX)):
            x1 = min(w, x0 + TILE_PX)
            y1 = min(h, y0 + TILE_PX)
            parity = (row + col) % 2  # Pass 0 / Pass 1 checkerboard
            tiles.append(
                {
                    "id": idx,
                    "col": col,
                    "row": row,
                    "pass": parity,
                    "bbox": [x0, y0, x1, y1],
                    "status": "pending",
                }
            )
            idx += 1
    AI_DIR.mkdir(parents=True, exist_ok=True)
    plan_file = AI_DIR / "plan.json"
    with open(plan_file, "w") as f:
        json.dump({"width": w, "height": h, "tile_px": TILE_PX, "stride": STEP_PX, "tiles": tiles}, f, indent=2)
    print(f"Planned {len(tiles)} overlapping {TILE_PX}x{TILE_PX} tiles -> {plan_file}")
    print(f"Estimated Gemini Batch cost (~$0.03/tile): ${len(tiles) * 0.03:.2f}")
    return tiles


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["plan", "run", "status"])
    ap.add_argument("--limit", type=int, default=25)
    args = ap.parse_args()

    meta = load_meta(OUT_DIR / "meta.json")
    art_path = OUT_DIR / "amdavad_art.png"

    if args.cmd == "plan":
        plan_tiles(art_path, meta)
    elif args.cmd == "status":
        pf = AI_DIR / "plan.json"
        if not pf.exists():
            print("No plan yet. Run: uv run python ai_paint_template.py plan")
            return
        d = json.load(open(pf))
        done = sum(1 for t in d["tiles"] if t["status"] == "done")
        print(f"Total: {len(d['tiles'])} | Done: {done} | Pending: {len(d['tiles']) - done}")
    elif args.cmd == "run":
        key = os.environ.get("GEMINI_API_KEY")
        cap = float(os.environ.get("AI_CAP_USD", "10"))
        if not key:
            raise SystemExit("Set GEMINI_API_KEY first.")
        pf = AI_DIR / "plan.json"
        if not pf.exists():
            plan_tiles(art_path, meta)
        d = json.load(open(pf))
        pending = [t for t in d["tiles"] if t["status"] == "pending"][: args.limit]
        est = len(pending) * 0.03
        if est > cap:
            raise SystemExit(f"Estimated cost ${est:.2f} exceeds AI_CAP_USD=${cap:.2f}. Raise AI_CAP_USD to proceed.")
        print(f"Ready to submit {len(pending)} tiles (est ${est:.2f}) using prompt:\n  {PROMPT_STYLE}")
        print("See AI_UPGRADE_GUIDE.md for batch submission and R2 re-tiling instructions.")


if __name__ == "__main__":
    main()
