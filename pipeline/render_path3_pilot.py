"""Render the 6 Path 3 pilot crops using pipeline/paint_path3_preview.js.

Never modifies web/public/paint.js — serves web/public/ over localhost and
injects pipeline/paint_path3_preview.js directly via page.add_script_tag.

Usage:
  python3 pipeline/render_path3_pilot.py
"""
from __future__ import annotations

import asyncio
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
from threading import Thread
import time

from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
WEB_PUBLIC = ROOT / "web" / "public"
PREVIEW_JS = ROOT / "pipeline" / "paint_path3_preview.js"
MANIFEST_PATH = ROOT / ".cache" / "v4_pilot" / "inputs" / "pilot_manifest.json"
OUT_DIR = ROOT / ".cache" / "v4_pilot" / "path3_out"

TILE_PX = 512
CROP_PX = 1024


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


JS_RENDER = """async ([col, row]) => {
  const tile = await renderTile(17, col, row, true, false, 0);
  const blob = await tile.convertToBlob({ type: "image/png" });
  tile.width = tile.height = 1;
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.readAsDataURL(blob);
  });
}"""


async def render_all():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST_PATH.read_text())

    needed: list[tuple[int, int]] = []
    seen: set[tuple[int, int]] = set()
    for entry in manifest:
        cx, cy = int(entry["x_131k"]), int(entry["y_131k"])
        x0, y0 = cx - CROP_PX // 2, cy - CROP_PX // 2
        x1, y1 = x0 + CROP_PX, y0 + CROP_PX
        for col in range(x0 // TILE_PX, (x1 - 1) // TILE_PX + 1):
            for row in range(y0 // TILE_PX, (y1 - 1) // TILE_PX + 1):
                if (col, row) not in seen:
                    seen.add((col, row))
                    needed.append((col, row))

    print(f"Rendering {len(needed)} Path 3 L17 tiles for {len(manifest)} pilot crops...")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(WEB_PUBLIC)))
    Thread(target=server.serve_forever, daemon=True).start()
    tiles: dict[tuple[int, int], Image.Image] = {}
    t0 = time.time()
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel="chrome", args=["--disable-gpu"])
            page = await browser.new_page()
            # Intercept /paint.js so even relative requests get the Path 3 preview renderer
            preview_code = PREVIEW_JS.read_text()
            await page.route(
                "**/paint.js",
                lambda route: route.fulfill(status=200, content_type="application/javascript", body=preview_code),
            )
            await page.goto(f"http://127.0.0.1:{server.server_port}/")
            await page.add_script_tag(content=preview_code)

            for i, (col, row) in enumerate(needed, 1):
                b64 = await page.evaluate(JS_RENDER, [col, row])
                tiles[(col, row)] = Image.open(BytesIO(base64.b64decode(b64))).convert("RGB")
                if i % 10 == 0 or i == len(needed):
                    print(f"  [{i}/{len(needed)}] {time.time() - t0:.1f}s")
            await browser.close()
    finally:
        server.shutdown()

    for entry in manifest:
        cx, cy = int(entry["x_131k"]), int(entry["y_131k"])
        x0, y0 = cx - CROP_PX // 2, cy - CROP_PX // 2
        x1, y1 = x0 + CROP_PX, y0 + CROP_PX
        canvas = Image.new("RGB", (CROP_PX, CROP_PX), (228, 223, 213))
        for col in range(x0 // TILE_PX, (x1 - 1) // TILE_PX + 1):
            for row in range(y0 // TILE_PX, (y1 - 1) // TILE_PX + 1):
                if (col, row) in tiles:
                    canvas.paste(tiles[(col, row)], (col * TILE_PX - x0, row * TILE_PX - y0))
        dst = OUT_DIR / f"{entry['id']}.png"
        canvas.save(dst)
        print(f"OK   {entry['id']:22s} -> {dst}")

    print(f"Done in {time.time() - t0:.1f}s!")


if __name__ == "__main__":
    asyncio.run(render_all())
