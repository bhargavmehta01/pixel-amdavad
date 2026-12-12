# Pixel Amdavad (`amdavad.mehtaghar.com`)

An interactive, zoomable isometric pixel-art map of **Amdavad (Ahmedabad), Gujarat** — India's first UNESCO World Heritage City — rendered from OpenStreetMap geometry and enriched with heritage walks, old kitchens & food trails, live transit, Uttarayan kites, night glow, and community memories.

Inspired by [pixelchennai.com](https://pixelchennai.com/) and [iamdavad.com](https://www.iamdavad.com/).

## Features

- **Dual-Layer Deep Zoom Isometric Map**: Switch (`L`) between the warm procedural Amdavadi pixel-art city (`amdavad_art`) and the crisp dark architectural blueprint (`amdavad_plan`).
- **Bilingual English & Gujarati (`ગુજરાતી`)**: Instant UI, place names, road labels, metro stations, and heritage trail switch.
- **Search (`/`)**: Fuzzy search across 65+ curated heritage monuments, pols, old kitchens, OSM streets, neighbourhoods, and `lat, lng` coordinates with smooth Van Wijk & Nuij camera glides.
- **Heritage Walks & Food Trails (`W`)**: 6 curated interactive routes (Walled City UNESCO Walk, Manek Chowk Night Food Trail, Sabarmati Riverfront & Gandhi Trail, Modernist Architecture Trail, Morning Farsan & Old Kitchens Trail, Sarkhej & Kankaria Sultanate Circuit) with animated route overlays and guided "Walk Trail" auto-tour.
- **Live Transit & Skies**:
  - **Ahmedabad Metro (`M`)**: Rideable Blue & Red lines with Old High Court interchange, stops strip, and speed controls (`1x`/`2x`/`4x`).
  - **BRTS Janmarg (`B`)**: Live IST-scheduled Janmarg corridors.
  - **AMD Airport Flights (`T`)**: Live ADS-B aircraft from `adsb.fi` with scheduled Runway 05/23 fallback.
- **Amdavad Moods (`G`) & 1411–2026 Era Timeline (`E`)**: Toggle Daylight, Amdavad Night glow, or animated Uttarayan *patang* kites; filter monuments across 5 historical eras.
- **Community Memories & Map Reports**: Pin memories to any spot on the map or report fixes, stored in Cloudflare D1.
- **Optional AI Diffusion Upgrade**: See [`pipeline/AI_UPGRADE_GUIDE.md`](pipeline/AI_UPGRADE_GUIDE.md) and [`pipeline/ai_paint_template.py`](pipeline/ai_paint_template.py) to paint tiles with Gemini Batch API.

## Architecture

- `pipeline/` — Python OSM extraction (`osmium`), UTM 43N (`EPSG:32643`) `view='sw'` isometric renderer, DZI WebP tile slicer, and dataset generator.
- `web/public/` — Vanilla ES6 + OpenSeadragon 4.1 frontend.
- `site-tiles/` — Compressed `512×512` WebP DZI pyramids, minimap, and place thumbnails.
- `worker/` — Cloudflare Worker (`src/index.js`), D1 schema (`schema.sql`), and `wrangler.jsonc`.

## Local Pipeline

```sh
cd pipeline
uv sync
curl -L -o ../.cache/western-zone-latest.osm.pbf https://download.geofabrik.de/asia/india/western-zone/western-zone-latest.osm.pbf
uv run python extract_osm.py
uv run python render_amdavad.py
uv run python build_tiles.py
uv run python build_data.py
```

## License

Code: MIT ([LICENSE](LICENSE)). See [ATTRIBUTION.md](ATTRIBUTION.md) for data and project credits.
