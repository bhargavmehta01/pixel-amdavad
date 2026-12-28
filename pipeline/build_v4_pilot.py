"""Build the 6-tile Pixel Amdavad V4 pilot bundle from 4 px/m paint.js tiles.

Uses .cache/paintjs_131k/{col}_{row}.png (512x512 tiles covering 131072x65536 = 4 px/m).
Each crop is a 1024x1024 PNG centered on a diverse Ahmedabad location from viewer_data.json.

Usage:
  python3 pipeline/build_v4_pilot.py
"""
from __future__ import annotations

import json
from pathlib import Path
import tarfile

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
L17_DIR = ROOT / ".cache" / "paintjs_131k"
VD_PATH = ROOT / "web" / "public" / "viewer_data.json"
OUT_ROOT = ROOT / ".cache" / "v4_pilot"
INPUTS_DIR = OUT_ROOT / "inputs"
REFS_DIR = OUT_ROOT / "refs"
STYLE_REF = OUT_ROOT / "style_ref.png"

TILE_PX = 512
CROP_PX = 1024

PILOT_SPECS = [
    {
        "id": "01_modern_west_sg",
        "title": "Modern West Ahmedabad (Vastrapur)",
        "slug": "vastrapur",
        "zone": "modern",
        "ref": None,
        "landmark_note": "",
    },
    {
        "id": "02_modern_cg_road",
        "title": "Commercial Navrangpura (CG Road)",
        "slug": "cg-road",
        "zone": "modern",
        "ref": None,
        "landmark_note": "",
    },
    {
        "id": "03_riverfront_atal",
        "title": "Sabarmati Riverfront & Atal Bridge",
        "slug": "atal-bridge",
        "zone": "waterfront",
        "ref": "atal-bridge.jpg",
        "landmark_note": "Atal Pedestrian Bridge: a modern flowing white steel truss pedestrian footbridge spanning the Sabarmati River with colourful red, blue, yellow, and teal triangular kite-inspired geometric infill panels, flanked by manicured green riverfront promenades.",
    },
    {
        "id": "04_campus_iima",
        "title": "IIM Ahmedabad (Louis Kahn Campus)",
        "slug": "iim-ahmedabad",
        "zone": "monument",
        "ref": "iim-ahmedabad.jpg",
        "landmark_note": "IIM Ahmedabad: Louis Kahn's iconic modernist red-brick campus featuring monumental geometric circular and rectangular cutouts in exposed terracotta brick walls, flat concrete roofs, landscaped green lawns, and shady courtyards.",
    },
    {
        "id": "05_old_city_pol",
        "title": "Walled City Residential Pol (Dhal ni Pol)",
        "slug": "dhal-ni-pol",
        "zone": "old_city",
        "ref": None,
        "landmark_note": "",
    },
    {
        "id": "06_monument_jama",
        "title": "Jama Masjid (Golden Sandstone)",
        "slug": "jama-masjid",
        "zone": "monument_mosque",
        "ref": "jama-masjid.jpg",
        "landmark_note": "Jama Masjid, Ahmedabad: the 1424 golden-yellow sandstone mosque with its 15 sculpted domes, arched colonnade facade, vast paved marble courtyard, and central turquoise ablution tank.",
    },
]


def crop_131k(cx: int, cy: int, size: int = CROP_PX) -> tuple[Image.Image, list[str]]:
    x0 = cx - size // 2
    y0 = cy - size // 2
    x1 = x0 + size
    y1 = y0 + size
    canvas = Image.new("RGB", (size, size), (222, 212, 192))
    missing: list[str] = []
    c0, c1 = x0 // TILE_PX, (x1 - 1) // TILE_PX
    r0, r1 = y0 // TILE_PX, (y1 - 1) // TILE_PX
    for col in range(c0, c1 + 1):
        for row in range(r0, r1 + 1):
            p = L17_DIR / f"{col}_{row}.png"
            if not p.exists():
                missing.append(f"{col}_{row}")
                continue
            tile = Image.open(p).convert("RGB")
            canvas.paste(tile, (col * TILE_PX - x0, row * TILE_PX - y0))
    return canvas, missing


def main():
    vd = json.loads(VD_PATH.read_text())
    places = {p["slug"]: p for p in vd["places"]}
    INPUTS_DIR.mkdir(parents=True, exist_ok=True)

    manifest = []
    missing_all = set()
    for spec in PILOT_SPECS:
        place = places[spec["slug"]]
        cx = int(round(place["x"] * 4))
        cy = int(round(place["y"] * 4))
        im, missing = crop_131k(cx, cy, CROP_PX)
        if missing:
            missing_all.update(missing)
            print(f"WARN {spec['id']}: missing L17 tiles {missing}")
        out_name = f"{spec['id']}.png"
        out_path = INPUTS_DIR / out_name
        im.save(out_path)
        entry = {
            **spec,
            "base_file": out_name,
            "x_32k": place["x"],
            "y_32k": place["y"],
            "x_131k": cx,
            "y_131k": cy,
        }
        manifest.append(entry)
        print(f"OK   {spec['id']:22s} ({spec['zone']:15s}) @ 131k=({cx},{cy}) -> {out_path}")

    manifest_path = INPUTS_DIR / "pilot_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")

    if missing_all:
        print(f"MISSING_TILES={sorted(missing_all)}")

    tar_path = OUT_ROOT / "pilot_inputs.tar"
    with tarfile.open(tar_path, "w") as tf:
        tf.add(manifest_path, arcname="pilot_manifest.json")
        for entry in manifest:
            tf.add(INPUTS_DIR / entry["base_file"], arcname=entry["base_file"])
            if entry["ref"]:
                rp = REFS_DIR / entry["ref"]
                if rp.exists():
                    tf.add(rp, arcname=f"refs/{entry['ref']}")
                else:
                    print(f"WARN missing landmark ref photo: {rp}")
        if STYLE_REF.exists():
            tf.add(STYLE_REF, arcname="style_ref.png")
        else:
            print(f"WARN missing style reference: {STYLE_REF}")

    print(f"Packed {tar_path} ({tar_path.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
