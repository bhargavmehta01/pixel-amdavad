"""Fetch openly licensed Wikimedia Commons photos of Ahmedabad landmarks.

Ported from rcdexta/pixelchennai's refs_x.py for Pixel Amdavad V4.
Writes:
  .cache/v4_pilot/refs/<slug>.jpg
  .cache/v4_pilot/refs/credits.json
  .cache/v4_pilot/refs/sheet.png

Usage:
  python3 pipeline/fetch_landmark_refs.py [--only SUBSTRING]
"""
from __future__ import annotations

import argparse
import html
from io import BytesIO
import json
from pathlib import Path
import re
import time

from PIL import Image, ImageDraw
import requests

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / ".cache" / "v4_pilot" / "refs"
UA = {"User-Agent": "pixel-amdavad/0.4 (personal map project; https://amdavad.mehtaghar.com)"}
OK_LIC = re.compile(r"^(CC0|Public domain|PD|CC[- ]BY(-SA)?[- ]?\d)", re.I)

# (slug, display_name, search_query)
LANDMARKS = [
    ("atal-bridge", "Atal Bridge", "Atal Pedestrian Bridge Ahmedabad Sabarmati"),
    ("sabarmati-riverfront", "Sabarmati Riverfront", "Sabarmati Riverfront Ahmedabad"),
    ("narendra-modi-stadium", "Narendra Modi Stadium", "Narendra Modi Stadium"),
    ("iim-ahmedabad", "IIM Ahmedabad", "Indian Institute of Management Ahmedabad"),
    ("science-city-ahmedabad", "Science City Ahmedabad", "Science City Ahmedabad"),
    ("svpi-airport", "SVPI Airport", "Ahmedabad airport terminal"),
    ("kalupur-railway-station", "Kalupur Railway Station", "Ahmedabad Junction railway station"),
    ("kankaria-lake", "Kankaria Lake", "Kankaria Lake Ahmedabad"),
    ("sabarmati-ashram", "Sabarmati Ashram", "Sabarmati Ashram Gandhi Ahmedabad"),
    ("hutheesing-jain-temple", "Hutheesing Jain Temple", "Hutheesing Jain Temple Ahmedabad"),
    ("jama-masjid", "Jama Masjid", "Jama Masjid Ahmedabad courtyard sandstone"),
    ("sidi-saiyyed-mosque", "Sidi Saiyyed Mosque", "Sidi Saiyyed Mosque Ahmedabad"),
    ("bhadra-fort", "Bhadra Fort", "Bhadra Fort Ahmedabad facade"),
    ("teen-darwaja", "Teen Darwaja", "Teen Darwaja Ahmedabad"),
    ("sarkhej-roza", "Sarkhej Roza", "Sarkhej Roza Ahmedabad"),
    ("dada-harir-stepwell", "Dada Harir Stepwell", "Dada Harir Stepwell Ahmedabad"),
    ("sanskar-kendra", "Sanskar Kendra", "Sanskar Kendra Museum Ahmedabad Le Corbusier"),
    ("mill-owners-association", "Mill Owners' Association", "Mill Owners Association Building Ahmedabad"),
]

# Filter out maps, diagrams, plaques, logos, or portraits
BAD_TITLE = re.compile(r"\b(map|logo|icon|coat|seal|plaque|sign|portrait|painting|stamp|diagram|plan|interior|wiki)\b", re.I)


def search_commons(query: str, session: requests.Session) -> dict | None:
    resp = session.get(
        "https://commons.wikimedia.org/w/api.php",
        timeout=30,
        params={
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrsearch": f"{query} filetype:bitmap",
            "gsrnamespace": 6,
            "gsrlimit": 15,
            "prop": "imageinfo",
            "iiprop": "url|extmetadata|size|mime",
            "iiurlwidth": 1024,
        },
    )
    resp.raise_for_status()
    data = resp.json()
    pages = sorted((data.get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
    for p in pages:
        title = p.get("title", "")
        if BAD_TITLE.search(title):
            continue
        ii = (p.get("imageinfo") or [{}])[0]
        mime = ii.get("mime", "")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        md = ii.get("extmetadata", {})
        lic = html.unescape(re.sub("<[^>]+>", "", md.get("LicenseShortName", {}).get("value", ""))).strip()
        w, h = int(ii.get("width", 0) or 0), int(ii.get("height", 0) or 0)
        thumb = ii.get("thumburl") or ii.get("url")
        if OK_LIC.match(lic) and w >= 640 and h >= 400 and thumb and w >= h * 0.6:
            artist = html.unescape(re.sub("<[^>]+>", "", md.get("Artist", {}).get("value", "unknown"))).strip()
            return {
                "file": title,
                "url": ii.get("descriptionurl", ""),
                "thumb": thumb,
                "license": lic,
                "artist": artist[:120],
                "width": w,
                "height": h,
            }
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", type=str, default="", help="Only fetch landmarks matching substring")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    credits_path = OUT_DIR / "credits.json"
    credits = json.loads(credits_path.read_text()) if credits_path.exists() else {}

    session = requests.Session()
    session.headers.update(UA)

    for slug, name, query in LANDMARKS:
        if args.only and args.only.lower() not in slug.lower() and args.only.lower() not in name.lower():
            continue
        hit = None
        for q in (query, f"{name} Ahmedabad"):
            try:
                hit = search_commons(q, session)
                if hit:
                    break
            except Exception as exc:
                print(f"WARN {slug} query '{q}' failed: {exc}")
            time.sleep(0.3)
        if not hit:
            print(f"MISS {slug:28s} (no suitable CC/PD image found)")
            continue
        try:
            img_resp = session.get(hit["thumb"], timeout=45)
            img_resp.raise_for_status()
            im = Image.open(BytesIO(img_resp.content)).convert("RGB")
            im.thumbnail((1024, 1024), Image.LANCZOS)
            out_path = OUT_DIR / f"{slug}.jpg"
            im.save(out_path, quality=92)
            credits[slug] = {**hit, "name": name, "path": str(out_path.relative_to(ROOT))}
            print(f"OK   {slug:28s} {hit['license']:14s} {im.size} {hit['file'][:60]}")
        except Exception as exc:
            print(f"ERR  {slug:28s} download failed: {exc}")
        time.sleep(0.25)

    credits_path.write_text(json.dumps(credits, indent=2) + "\n")

    # Build contact sheet for visual QA
    items = sorted(credits.items())
    if items:
        W, cols = 300, 5
        rows = (len(items) + cols - 1) // cols
        sheet = Image.new("RGB", (W * cols, (W + 24) * rows), (24, 24, 28))
        draw = ImageDraw.Draw(sheet)
        for idx, (slug, c) in enumerate(items):
            p = ROOT / c["path"]
            if not p.exists():
                continue
            im = Image.open(p).convert("RGB")
            im.thumbnail((W - 8, W - 8), Image.LANCZOS)
            x, y = (idx % cols) * W, (idx // cols) * (W + 24)
            sheet.paste(im, (x + (W - im.width) // 2, y + 22 + (W - im.height) // 2))
            draw.text((x + 6, y + 5), f"{c['name'][:28]} ({slug[:10]})", fill=(255, 224, 130))
        sheet_path = OUT_DIR / "sheet.png"
        sheet.save(sheet_path)
        print(f"Saved {len(items)} reference photos; contact sheet: {sheet_path}")


if __name__ == "__main__":
    main()
