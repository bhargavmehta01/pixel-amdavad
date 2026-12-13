# [Aapdu Amdavad · આપણું અમદાવાદ](https://amdavad.mehtaghar.com/)

An interactive, zoomable illustrated isometric map of **Amdavad (Ahmedabad), Gujarat** — India's first UNESCO World Heritage City — rendered from OpenStreetMap geometry and enriched with heritage walks, old kitchens & food trails, recent bus positions, Uttarayan kites, night glow, and community memories.

Inspired by [pixelchennai.com](https://pixelchennai.com/) and [iamdavad.com](https://www.iamdavad.com/).

## Illustrated map

Atal Bridge is the starting point. Shared coordinates and place links still take precedence. Zoom out for the city or go in close to see shopfronts, balconies and courtyard buildings. The eye button hides the controls. Tap the map to restore them. **Daily Kite** sets one bilingual clue per day in Ahmedabad time and records the catch on the device.

Tap a place illustration for the full 1600 × 1000 gallery. Swipe or use the arrow keys to browse. **Explore nearby** uses straight-line distances between map pins. **Places → Saved** keeps an ordered list in this browser. **Copy list link** shares a snapshot of the selected places in the URL. Opening it leaves the recipient's saved list unchanged.

The illustrated map uses real footprints with estimated heights, stylized architecture and simulated street traffic. The train follows the Kankaria promenade and the boats follow the river centreline. These animations are illustrative. They do not track individual vehicles.

### Run the checked-in build

From `worker/`, run `npx wrangler d1 execute pixel-amdavad-db --local --file schema.sql`, then `CHOKIDAR_USEPOLLING=1 CHOKIDAR_INTERVAL=3500 npx wrangler dev --local --port 8765`. The app uses Worker static assets for the new map. The Worker still retrieves legacy Metro data and night lighting from the pinned GitHub revision. The local D1 database is separate from production.

Run `python3 scripts/check_atlas.py` from the repository root with Pillow installed to check the generated files, or add `--url http://127.0.0.1:8765/` for a browser smoke test with Python Playwright and Chrome.

### Rebuild illustrated tiles

1. Generate the OSM extracts and projection metadata with the pipeline below. To match the published coverage, supply the Overture Maps buildings GeoParquet extract from release `2026-11-18.0` for `72.25,22.74,72.91,23.35` as `.cache/greater.parquet`.
2. In `pipeline/`, run `uv run python build_data.py`, then `uv run python build_atlas.py`. Geometry, world-space drawing order and stable random seeds are packed into 8,192 gzip-compressed geographic cells. Each cell includes intersecting features and a small margin. Serve the .bin files as binary data without adding a gzip content-encoding header.
3. With Chrome installed, run `uv run --with playwright python bake_atlas.py` and `uv run --with playwright python bake_atlas.py --plan`. It uses the same Canvas painter as the browser to bake overview WebPs and all place thumbnails. Rebuild these whenever geometry or the painter changes. To update just the 77 place illustrations, run `uv run --with playwright python bake_places.py` in the same directory. This renders each frame from the geometry, then exports three WebP sizes for previews, cards and the gallery.

The new map preserves the original origin and scale, spanning 65,536 × 32,768 logical units. Levels 9–15 use the static overview. At levels 16–20 a worker draws the visible cells at the requested scale. The top level spans 1,048,576 pixels virtually, with no city-sized bitmap in memory. Browsers without the required canvas or decompression support fall back to the overview.

### Transport and validation

Download [Ahmedabad GTFS](https://maps.reclaim.city/gtfs/ahmedabad.zip) to `.cache/ahmedabad.zip`. From `pipeline/`, run `uv run python build_transit.py` after OSM extraction. Route lines are matched to the painted road network. Unmatched sections are omitted. This replaces the historical bus tile pipeline. When the feed changes, check route identities and distances again. The checked-in build uses feed version 20261123.

Run `python3 scripts/check_release.py` from the repository root with Node 24, Chrome, Python, Pillow and Playwright. The same suite runs on pushes and pull requests. It starts a temporary local preview, uses an in-memory database and tests with controlled reports. It does not submit memories or reports to production.

- `scripts/check_atlas.py` validates map cells, overview tiles, place images and every bus and rail segment, then exercises the interface at two sizes when given `--url`.
- `scripts/check_transit.py` checks suburbs, memory alignment, clock differences, bad GPS reports, aircraft selection, railway stations and outages.
- `scripts/check_bus_turn.py` samples the actual canvas coordinates through a bend between two controlled observations.
- `scripts/check_feeds.mjs` tests aircraft filtering, a second visitor during a refresh, provider failure and cache expiry. The checks do not measure local receiver coverage or validate the provider’s observations in the field.

### Design references

- [Pixel Chennai community thread](https://www.reddit.com/r/Chennai/comments/1xwm6ev/pixel_chennai_i_made_a_zoomable_isometric_map_of/) inspired Daily Kite, explicit focus mode and checks for misplaced landmarks and traffic.
- [Pixel Chennai build notes](https://lossfn.com/blog/pixel-chennai/), [Isometric SF](https://www.justinchavez.com/blog/isometric-sf-how/) and [Isometric NYC](https://cannoneyed.com/projects/isometric-nyc) informed the tile continuity and map detail work.
- [Isometric Seattle](https://dylanamartin.com/2026/11/11/isometric-seattle.html) and [Tiny BTV](https://tinybtv.com/) helped guide the balance between animated routes, legible geography and ambient lighting.


## Features

- **Dual-Layer Deep Zoom Isometric Map**: Switch (`L`) between the warm procedural Amdavadi pixel-art city (`amdavad_art`) and the crisp dark architectural blueprint (`amdavad_plan`).
- **Bilingual English & Gujarati (`ગુજરાતી`)**: Instant UI, place names, road labels, metro stations, and heritage trail switch.
- **Search (`/`)**: Fuzzy search across 65+ curated heritage monuments, pols, old kitchens, OSM streets, neighbourhoods, and `lat, lng` coordinates with smooth Van Wijk & Nuij camera glides.
- **Heritage Walks & Food Trails (`W`)**: 6 curated interactive routes (Walled City UNESCO Walk, Manek Chowk Night Food Trail, Sabarmati Riverfront & Gandhi Trail, Modernist Architecture Trail, Morning Farsan & Old Kitchens Trail, Sarkhej & Kankaria Sultanate Circuit) with animated route overlays and guided "Walk Trail" auto-tour.
- **Transport and skies**
  - **Ahmedabad Metro (`M`)**: Simulated Blue & Red lines with Old High Court interchange, stops strip, and speed controls (`1x`/`2x`/`4x`).
  - **BRTS and AMTS (`B`)** use [reclaim.city](https://api.reclaim.city/docs/) reports up to three minutes old. The renderer requires a matching direction and a road within 22 m of a fix. Only reports on the same uninterrupted road path support interpolation. This is partial coverage.
  - **Railways (`R`)** shows mapped tracks and station codes with [NTES](https://enquiry.indianrail.gov.in/mntes/) for train status. The map has no live Indian Railways position feed.
  - **AMD Airport (`T`)** shows timestamped [adsb.lol](https://www.adsb.lol/) observations when available. No estimated trajectories. An atomic D1 cache allows one upstream attempt per 185 seconds across visitors. Aircraft and surface reports can be missing. Use the [airport board](https://svpia-ahmedabad.adaniairports.com/en/flight-status) for passenger information.
- **Amdavad Moods (`G`) & 1411–2026 Era Timeline (`E`)**: Toggle Daylight, Amdavad Night glow, or animated Uttarayan *patang* kites; filter monuments across 5 historical eras.
- **Community Memories & Map Reports**: Pin memories to any spot on the map or report fixes, stored in Cloudflare D1.
- **Optional AI Diffusion Upgrade**: See [`pipeline/AI_UPGRADE_GUIDE.md`](pipeline/AI_UPGRADE_GUIDE.md) and [`pipeline/ai_paint_template.py`](pipeline/ai_paint_template.py) to paint tiles with Gemini Batch API.

## Architecture

- `pipeline/` — Python OSM extraction (`osmium`), UTM 43N (`EPSG:32643`) `view='sw'` isometric renderer, DZI WebP tile slicer, and dataset generator.
- `web/public/` — Vanilla ES6 + OpenSeadragon 4.1 frontend.
- `site-tiles/` — Compressed `512×512` WebP DZI pyramids, minimap, and place thumbnails.
- `worker/` — Cloudflare Worker (`src/index.js`), D1 schema (`schema.sql`), and `wrangler.jsonc`.

## Base map pipeline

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
