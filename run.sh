#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# 1. Sync Python environment via uv
if [ ! -d "$ROOT_DIR/.venv" ]; then
  echo "📦 Đang cài đặt môi trường Python (uv sync)..."
  uv sync
fi

# 2. Auto-build React frontend if dist/ doesn't exist
if [ ! -f "$ROOT_DIR/frontend/dist/index.html" ]; then
  echo "⚙️  Đang build giao diện VieNeu Studio..."
  (cd "$ROOT_DIR/frontend" && npm install && npm run build)
fi

PORT="${VIENEU_STUDIO_PORT:-8765}"
HOST="${VIENEU_STUDIO_HOST:-0.0.0.0}"

echo "🚀 VieNeu Studio đang khởi động tại http://localhost:${PORT}"
exec uv run python -m backend.server --host "$HOST" --port "$PORT" "$@"
