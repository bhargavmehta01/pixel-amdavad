"""Redraw one rendered Pixel Amdavad tile as rich isometric pixel/illustrated art with Gemini.

Adapted from Pixel Chennai (rcdexta/pixelchennai, MIT) for Amdavad, Gujarat.
Requires GEMINI_API_KEY in the environment (never hardcoded).

Usage:
  export GEMINI_API_KEY=...
  .venv/bin/python ai_tile.py IN.png OUT.png [gemini-2.5-flash-image|gemini-3-pro-image] [2K]
"""
from __future__ import annotations

import base64
import os
import sys
import time
import requests

PROMPT = """You are redrawing one tile of a large isometric pixel-art map of Amdavad (Ahmedabad), Gujarat, India.
The input image is an accurate procedural isometric render: treat it as the exact geometric truth.
Every building footprint, building height, road, railway, bridge, river bank, tree canopy, and monument must stay
in the exact same pixel position, size, and shape so neighboring tiles align seamlessly. Do not add, remove, move,
or resize buildings or roads.
Strict rules: open grass parks stay open grass with no invented buildings; river water stays water; empty sandbanks
stay sand; every building keeps its exact outline and number of floors; nothing taller than a person appears outside
existing footprints except trees, street lamps, market umbrellas, vehicles, and people. Add rich hand-crafted detail
ON existing geometry, never new structures.

Redraw it as rich, crisp isometric pixel/illustrated art in the spirit of SimCity 2000 and RollerCoaster Tycoon:
weathered warm cream/ochre stucco and terracotta pol houses with carved wooden jharokhas and overhanging eaves,
chhajja sunshades over framed windows, balconies, red-brick arched facades near IIMA, bustling ground-floor shops with
colorful awnings and rolling shutters, black Sintex water tanks, stair mumty rooms, laundry lines, and Uttarayan kites
on flat terraces, green-and-yellow auto-rickshaws, AMTS red and BRTS blue buses, two-wheelers, chai stalls, and
gulmohar flames along avenues. Warm golden Gujarat late-afternoon light from the left, 2:1 isometric projection,
crisp architectural edges, no blur, no text labels, no border."""


def main():
    if len(sys.argv) < 3:
        sys.exit("Usage: ai_tile.py IN.png OUT.png [model] [size]")
    src, dst = sys.argv[1], sys.argv[2]
    model = sys.argv[3] if len(sys.argv) > 3 else "gemini-2.5-flash-image"
    size = sys.argv[4] if len(sys.argv) > 4 else "2K"
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        sys.exit("Missing GEMINI_API_KEY in environment.")

    with open(src, "rb") as f:
        img_b64 = base64.b64encode(f.read()).decode("ascii")

    body = {
        "contents": [{
            "parts": [
                {"text": PROMPT},
                {"inline_data": {"mime_type": "image/png", "data": img_b64}},
            ]
        }],
        "generationConfig": {
            "responseModalities": ["IMAGE"],
            "imageConfig": {"aspectRatio": "1:1", "imageSize": size},
        },
    }
    t0 = time.time()
    r = requests.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
        json=body,
        timeout=300,
    )
    d = r.json()
    if r.status_code != 200:
        sys.exit(f"HTTP {r.status_code}: {d.get('error', {}).get('message', '')[:300]}")
    for part in d["candidates"][0]["content"]["parts"]:
        if "inlineData" in part:
            with open(dst, "wb") as out_f:
                out_f.write(base64.b64decode(part["inlineData"]["data"]))
            print(f"{dst} written in {time.time() - t0:.1f}s")
            return
    sys.exit(f"No image returned: {str(d)[:300]}")


if __name__ == "__main__":
    main()
