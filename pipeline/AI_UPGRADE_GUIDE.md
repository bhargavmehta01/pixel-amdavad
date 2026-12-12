# Optional Gemini Batch AI-Painting Upgrade Guide

Pixel Amdavad renders live today using a zero-cost, deterministic OSM procedural isometric pixel-art engine (`render_amdavad.py`). If you later want to paint the entire city with Gemini's image-generation Batch API (like `pixelchennai.com`'s ~$960 run), this repository is pre-configured for `EPSG:32643` (`view='sw'`).

## 1. Prerequisites
- `GEMINI_API_KEY` from Google AI Studio with billing enabled
- (Optional) Enable Cloudflare R2 in the Cloudflare Dashboard if you increase resolution to `4 px/m` (~50,000+ tiles)

## 2. Plan & Pilot
```sh
cd pipeline
export GEMINI_API_KEY="your-key"
export AI_CAP_USD=5
uv run python ai_paint_template.py plan
uv run python ai_paint_template.py run --limit 25
```

## 3. Rules Learned from Pixel Chennai
1. **Always run a 25–50 tile checkerboard pilot** across the Walled City, Sabarmati Riverfront, Kankaria Lake, and SG Highway before scaling up.
2. **Do not let the AI paint open water** — preserve the Sabarmati River and Kankaria Lake water mask from `render_amdavad.py` so shorelines never drift.
3. **Feather seams (`power=6`)** in the 256 px overlap strips between Pass 0 and Pass 1 checkerboard tiles.
4. **Re-slice DZI tiles** with `uv run python build_tiles.py` once your stitched `out/amdavad_art.png` is updated.
