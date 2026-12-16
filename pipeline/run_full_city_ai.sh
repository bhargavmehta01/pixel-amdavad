#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

MODE="${1:-landmarks77}"  # pass "landmarks77" (~1.9h remaining for all 77 places!) or "full-spiral"

echo "1/3 Ensuring all 8,192 calibrated 65K (2.0 px/m) paint.js source tiles exist..."
python3 -u pipeline/bake_paintjs_65k.py --cols 0 127 --rows 0 63 --skip-existing

echo "2/3 Running resumable Ultra-HD 131K (4.0 px/m) MLX + RealESRGAN AI render (mode: $MODE, \$0.00)..."
HF_HUB_DISABLE_XET=1 pipeline/.venv-ml/bin/python -u pipeline/ai_local_mlx.py \
  --zone "$MODE" \
  --steps 3 \
  --skip-existing \
  --checkpoint-every 15

echo "3/3 Ultra-HD 131K AI pyramid & manifest updated at web/public/ai_cover.json."
echo "To publish live: git add -A site-tiles/tiles/amdavad_ai_files web/public/ai_cover.json && git commit -m 'feat: expand 131K AI art ($MODE)' && git push origin main"
echo "Then pin new SHA in worker/src/index.js, commit/push, and run: (cd worker && npx wrangler deploy)"
