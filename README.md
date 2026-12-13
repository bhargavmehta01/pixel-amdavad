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
3. In `pipeline/`, run `uv run --with rasterio python fetch_heights.py`, then `uv run --with rasterio python fit_heights.py`. These read height and presence bands from 29 pinned [Open Buildings Temporal](https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1) GeoTIFFs. They use the 4 m overviews from 2023, weight them by building presence and fit a monotone curve to local height and floor tags. Explicit height and floor tags take precedence. Smaller structures and buildings with weak coverage retain procedural estimates. The data predates many newer developments.
4. Run `uv run python clean_atlas.py` to repair polygons, remove redundant compound outlines and keep courtyards within their parent footprints. Then run `uv run python ../scripts/audit_geometry.py --check --roads`. The published atlas has 844,232 unique footprints. The audit flags overlapping polygons when they share at least 12 m² and at least half the smaller polygon, or at least 90% of both. Road crossings over 6 m are review candidates because stations, canopies and different levels can legitimately overlap. Inspect individual cases by adding `--report ../out/geometry-audit.json`.
5. After rebuilding the bus routes below, run `uv run python clear_transit.py` on the fresh atlas. It removes generated lamp posts, tree crowns and decorative vehicle centres that project onto a route. Run `uv run python clear_transit.py --check` to verify clearance. It leaves all real building outlines in place.
6. With Chrome installed, run `uv run --with playwright python bake_atlas.py` and `uv run --with playwright python bake_atlas.py --plan`. It uses the same Canvas painter as the browser to bake overview WebPs and all place thumbnails. Rebuild these whenever geometry or the painter changes. To update just the 77 place illustrations, run `uv run --with playwright python bake_places.py` in the same directory. This renders each frame from the geometry, then exports three WebP sizes for previews, cards and the gallery.

The new map preserves the original origin and scale, spanning 65,536 × 32,768 logical units. Levels 9–15 use the static overview. At levels 16–20 a worker draws the visible cells at the requested scale. The top level spans 1,048,576 pixels virtually, with no city-sized bitmap in memory. Browsers without the required canvas or decompression support fall back to the overview.

### Rebuild street names and transport layers

Run these commands in `pipeline/` after OSM extraction, projection setup (`out/meta.json`) and `build_data.py`. Keep the street and airport overlays on the same OSM extract and projection as the illustrated map.

```sh
uv run python build_streets.py
curl -fL https://maps.reclaim.city/gtfs/ahmedabad.zip -o ../.cache/ahmedabad.zip
uv run python build_transit.py
```

- `build_streets.py` writes `streets.json` and replaces the street index in `search_data.json`. `build_data.py` now calls the same compiler. The checked-in data has 622 street names and route references on 2,300 connected paths, including 153 Gujarati labels. Short or crowded labels can stay hidden until you zoom in.
- `build_transit.py` writes `corridors.json`, `bus-stops.json` and `rail.json`. It uses [Ahmedabad GTFS](https://maps.reclaim.city/gtfs/feeds.json) shapes and stop sequences to select connected roads. Unmatched sections stay blank. The current build uses version `20261123` with 959 AMTS and Janmarg directions and 6,341 stops. Check the route IDs, directions and stop order when updating the feed.

The airport layer also needs parking positions. The standard OSM extraction omits those ways. To regenerate `airport-paths.json`, run this additional extraction in `pipeline/`. If the airport layout changes, review the OSM way IDs, node indices and joins in `build_airport.py` before publishing.

```sh
uv run python - <<'PY'
from extract_osm import osmium, PBF_PATH, OUT_DIR
import json

ways = []
class Airport(osmium.SimpleHandler):
    def way(self, w):
        ae = w.tags.get("aeroway")
        if not ae:
            return
        pts = [[round(n.lon, 6), round(n.lat, 6)] for n in w.nodes if n.location.valid()]
        if any(72.60 < x < 72.66 and 23.05 < y < 23.10 for x, y in pts):
            ways.append(dict(id=w.id, ae=ae, pts=pts))

Airport().apply_file(str(PBF_PATH), locations=True, idx="flex_mem")
(OUT_DIR / "airport_osm.json").write_text(json.dumps(ways))
PY
uv run python build_airport.py
```

### Aircraft sources and deployment

When the airport panel is open, the Worker checks [adsb.fi](https://adsb.fi/) and [adsb.lol](https://www.adsb.lol/) for recent positions. Each provider has a separate D1 refresh lock shared by visitors. The minimum intervals are 12 seconds and 185 seconds respectively. An optional Worker secret `ADSB_LOL_KEY` supplies an adsb.lol key. The public quota applies per IP, so requests can still be limited.

This configuration assumes a personal, non-commercial project. Review the [provider terms](ATTRIBUTION.md) before deploying a fork. Set the Worker variable `DISABLE_ADSB_FI` to the string `"1"` to use only adsb.lol. Its slower snapshots show individual observations without animated tracks. The separate runway simulation works without either feed.

### Validation

Run `python3 scripts/check_release.py` from the repository root with Node 24, Chrome, Python, Pillow and Playwright. The same suite runs on pushes and pull requests. It starts a temporary local preview, uses an in-memory database and tests with controlled reports. It does not submit memories or reports to production.

- `scripts/check_atlas.py` validates map cells, overview tiles, place images, street search points, named road edges, bus routes and rail segments, then exercises the interface at two sizes when given `--url`.
- `scripts/check_landmarks.py` checks trail links, badge gestures, visible pins and the difference between overview and detail rendering at eight locations. The separate workflow step `scripts/audit_geometry.py --check --roads` needs NumPy and Shapely 2.1.
- `scripts/check_transit.py` checks suburbs, memory alignment, clock differences, bad GPS reports, aircraft selection, railway stations and outages.
- `scripts/check_bus_turn.py` samples the actual canvas coordinates through a bend between two controlled observations.
- `node scripts/check_bus_cache.mjs` checks stop references, immediate reversals, stale reports, cached GPS pairs and service changes.
- `node scripts/check_feeds.mjs` tests aircraft filtering, a second visitor during a refresh, provider failure and cache expiry.
- `python3 scripts/check_airport.py` tests populated and empty aircraft reports, simulated flight continuity and playback controls on desktop and mobile. These tests use fixtures. Local receiver coverage and the accuracy of upstream observations still require field checks.

### Design references

- [Pixel Chennai community thread](https://www.reddit.com/r/Chennai/comments/1xwm6ev/pixel_chennai_i_made_a_zoomable_isometric_map_of/) inspired Daily Kite, explicit focus mode and checks for misplaced landmarks and traffic.
- [Pixel Chennai build notes](https://lossfn.com/blog/pixel-chennai/), [Isometric SF](https://www.justinchavez.com/blog/isometric-sf-how/) and [Isometric NYC](https://cannoneyed.com/projects/isometric-nyc) informed the tile continuity and map detail work.
- [Isometric Seattle](https://dylanamartin.com/2026/11/11/isometric-seattle.html) and [Tiny BTV](https://tinybtv.com/) helped guide the balance between animated routes, legible geography and ambient lighting.


## Features

- **Dual-Layer Deep Zoom Isometric Map**: Switch (`L`) between the warm procedural Amdavadi pixel-art city (`amdavad_art`) and the crisp dark architectural blueprint (`amdavad_plan`).
- **Bilingual English & Gujarati (`ગુજરાતી`)**: Instant UI, place names, road labels, metro stations, and heritage trail switch.
- **Search (`/`)** finds places, neighbourhoods, streets and `lat, lng` coordinates. Try `CG Road` or `SG Highway` to highlight the mapped sections. Search also recognises Gujarati names where available, common aliases and highway numbers. Roads without a usable name or reference remain unlabelled.
- **Heritage Walks & Food Trails (`W`)**: 6 curated interactive routes (Walled City UNESCO Walk, Manek Chowk Night Food Trail, Sabarmati Riverfront & Gandhi Trail, Modernist Architecture Trail, Morning Farsan & Old Kitchens Trail, Sarkhej & Kankaria Sultanate Circuit) with animated route overlays and guided "Walk Trail" auto-tour.
- **Transport and skies**
  - **Ahmedabad Metro (`M`)**: Simulated Blue & Red lines with Old High Court interchange, stops strip, and speed controls (`1x`/`2x`/`4x`).
  - **BRTS and AMTS (`B`)** let you search by route, stop or destination and follow a bus. The map accepts [reclaim.city](https://api.reclaim.city/docs/) reports up to three minutes old within 22 m of a matching route. **GPS replay** follows the road between recent observations. **Estimated motion** uses a first report's speed and direction to replay up to 12 seconds or 80 m of approach. Both stop at the last matched observation. Buses can stay still or be absent when data is limited.
  - **Railways (`R`)** shows mapped tracks and station codes with [NTES](https://enquiry.indianrail.gov.in/mntes/) for train status. The map has no live Indian Railways position feed.
  - **AMD Airport (`T`)** shows timestamped aircraft positions. Compatible observations animate with a 30-second delay. Ground movement requires two fixes on the same mapped airport path. Isolated reports stay still. Receivers can miss entire flights, especially on the ground. Check the [airport board](https://svpia-ahmedabad.adaniairports.com/en/flight-status) for passenger information.
  - **Play airport simulation** follows an illustrated A320 through landing, taxi, pushback and takeoff on runway 05 at 4× speed. Jump to a stage, pause or drag to stop following. This example runs separately from aircraft reports and uses no real flight number or timetable.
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
