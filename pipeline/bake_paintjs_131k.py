"""Bake calibrated 4.0 px/m (131072x65536) lossless PNG tiles from web/public/paint.js.

Executes renderTile(17, col, row, true, false, 0) via Playwright + Chrome across
cols 0..255, rows 0..127 (or a requested sub-box / JSON tiles list), feeding Phase 1
(6.0 -> 8.0 px/m, unified 262K pyramid) of pipeline/ai_city_daemon.py.

Usage:
  python3 -u pipeline/bake_paintjs_131k.py --cols 150 151 --rows 72 73 --skip-existing
  python3 -u pipeline/bake_paintjs_131k.py --tiles-file .cache/ai_262k/needed_l17.json --skip-existing
"""
from __future__ import annotations

import argparse
import asyncio
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread
import time

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
WEB_PUBLIC = ROOT / "web" / "public"
OUT_DIR = ROOT / ".cache" / "paintjs_131k"


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


JS_RENDER = """async ([col, row]) => {
  // paint.js s = 2**(level - 16): level=17 renders at s=2.0 (4.0 px/m across 131072x65536, cols 0..255, rows 0..127)
  const tile = await renderTile(17, col, row, true, false, 0);
  const blob = await tile.convertToBlob({ type: "image/png" });
  tile.width = tile.height = 1;
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.readAsDataURL(blob);
  });
}"""


async def bake(coords: list[tuple[int, int]], skip_existing: bool, workers: int):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    queue: list[tuple[int, int]] = []
    seen: set[tuple[int, int]] = set()
    for c, r in coords:
        if (c, r) in seen:
            continue
        seen.add((c, r))
        if not (0 <= c <= 255 and 0 <= r <= 127):
            continue
        dst = OUT_DIR / f"{c}_{r}.png"
        if skip_existing and dst.exists() and dst.stat().st_size > 200:
            continue
        queue.append((c, r))

    total = len(queue)
    if total == 0:
        print(f"All {len(seen)} requested 131K (L17) tiles already baked in {OUT_DIR}")
        return

    print(f"Baking {total} paint.js 131K (L17, 4.0 px/m) tiles -> {OUT_DIR}")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(WEB_PUBLIC)))
    Thread(target=server.serve_forever, daemon=True).start()

    done = 0
    t0 = time.time()
    n_workers = max(1, min(workers, total))
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel="chrome", args=["--disable-gpu"])

            async def worker_loop():
                nonlocal done
                page = await browser.new_page()
                await page.goto(f"http://127.0.0.1:{server.server_port}/paint.js")
                await page.add_script_tag(url="/paint.js")
                while queue:
                    c, r = queue.pop()
                    b64 = await page.evaluate(JS_RENDER, [c, r])
                    dst = OUT_DIR / f"{c}_{r}.png"
                    tmp = dst.with_suffix(".png.tmp")
                    tmp.write_bytes(base64.b64decode(b64))
                    tmp.replace(dst)
                    done += 1
                    if done % 100 == 0 or done == total:
                        elapsed = time.time() - t0
                        print(f"  [{done}/{total}] {elapsed:.1f}s ({done / max(elapsed, 0.01):.1f} tiles/s)")

            await asyncio.gather(*(worker_loop() for _ in range(n_workers)))
            await browser.close()
    finally:
        server.shutdown()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", nargs=2, type=int, default=[0, 255])
    ap.add_argument("--rows", nargs=2, type=int, default=[0, 127])
    ap.add_argument("--tiles-file", type=str, default="", help="Optional JSON file containing [[col, row], ...]")
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    if args.tiles_file:
        raw = json.loads(Path(args.tiles_file).read_text())
        coords = [(int(c), int(r)) for c, r in raw]
    else:
        c0, c1 = args.cols
        r0, r1 = args.rows
        coords = [(c, r) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)]

    asyncio.run(bake(coords, args.skip_existing, args.workers))


if __name__ == "__main__":
    main()
