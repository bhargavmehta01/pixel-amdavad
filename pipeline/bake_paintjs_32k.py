"""Bake accurate 1.0 px/m (32768x16384) lossless PNG tiles directly from web/public/paint.js.

Uses system Python 3 with playwright + Google Chrome to execute renderTile(16, col, row, true, false),
guaranteeing 1:1 geometric fidelity with the calibrated live viewer (Sidi Saiyyed, Ellis Bridge,
Jama Masjid, Atal Bridge, Bhadra Fort, Teen Darwaja, etc.).

Usage:
  python3 -u pipeline/bake_paintjs_32k.py --cols 0 63 --rows 0 31 --skip-existing
"""
from __future__ import annotations

import argparse
import asyncio
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import time

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
WEB_PUBLIC = ROOT / "web" / "public"
OUT_DIR = ROOT / ".cache" / "paintjs_32k"


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


JS_RENDER = """async ([col, row]) => {
  // paint.js uses s = 2**(level - 16): level=15 renders at 1.0 px/m (0..65536 -> 32768x16384 across cols 0..63, rows 0..31)
  const tile = await renderTile(15, col, row, true, false, 0);
  const blob = await tile.convertToBlob({ type: "image/png" });
  tile.width = tile.height = 1;
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.readAsDataURL(blob);
  });
}"""


async def bake(cols: tuple[int, int], rows: tuple[int, int], skip_existing: bool, workers: int):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    c0, c1 = cols
    r0, r1 = rows
    queue: list[tuple[int, int]] = []
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            dst = OUT_DIR / f"{c}_{r}.png"
            if skip_existing and dst.exists() and dst.stat().st_size > 200:
                continue
            queue.append((c, r))

    total = len(queue)
    if total == 0:
        print(f"All requested tiles ({c0}..{c1}, {r0}..{r1}) already baked in {OUT_DIR}")
        return

    print(f"Baking {total} paint.js L16 tiles (c={c0}..{c1}, r={r0}..{r1}) -> {OUT_DIR}")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(WEB_PUBLIC)))
    Thread(target=server.serve_forever, daemon=True).start()

    done = 0
    t0 = time.time()
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel="chrome", args=["--disable-gpu"])

            async def worker_loop(wid: int):
                nonlocal done
                page = await browser.new_page()
                await page.goto(f"http://127.0.0.1:{server.server_port}/paint.js")
                await page.add_script_tag(url="/paint.js")
                while queue:
                    c, r = queue.pop()
                    b64 = await page.evaluate(JS_RENDER, [c, r])
                    (OUT_DIR / f"{c}_{r}.png").write_bytes(base64.b64decode(b64))
                    done += 1
                    if done % 100 == 0 or done == total:
                        elapsed = time.time() - t0
                        rate = done / max(elapsed, 0.01)
                        print(f"  [{done}/{total}] {elapsed:.1f}s ({rate:.1f} tiles/s)")

            await asyncio.gather(*(worker_loop(i) for i in range(workers)))
            await browser.close()
    finally:
        server.shutdown()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", nargs=2, type=int, default=[0, 63])
    ap.add_argument("--rows", nargs=2, type=int, default=[0, 31])
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()
    asyncio.run(bake(tuple(args.cols), tuple(args.rows), args.skip_existing, args.workers))


if __name__ == "__main__":
    main()
