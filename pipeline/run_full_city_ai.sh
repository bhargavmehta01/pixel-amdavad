#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "1/3 Verifying paint.js 32K lossless source tiles..."
python3 -u pipeline/bake_paintjs_32k.py --cols 0 63 --rows 0 31 --skip-existing

echo "2/3 Running resumable local Apple Silicon MLX AI render across full 32K city ($0.00)..."
HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py \
  --zone full \
  --skip-existing \
  --checkpoint-every 20

echo "3/3 Full-city 32K AI pyramid & manifest ready at web/public/ai_cover.json."
echo "Next: git add & commit site-tiles/tiles/amdavad_ai_files web/public/ai_cover.json, pin SHA in worker/src/index.js, then run: (cd worker && npx wrangler deploy)"
