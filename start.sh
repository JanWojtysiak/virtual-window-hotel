#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if command -v python3 >/dev/null 2>&1; then
  PYTHON_CMD="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_CMD="python"
else
  echo "Error: python3 (or python) not found in PATH." >&2
  exit 1
fi

HEAD_TRACKING_PID=""

cleanup() {
  if [[ -n "$HEAD_TRACKING_PID" ]] && kill -0 "$HEAD_TRACKING_PID" 2>/dev/null; then
    echo "Stopping head-tracking..."
    kill "$HEAD_TRACKING_PID" 2>/dev/null || true
    wait "$HEAD_TRACKING_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

echo "Starting head-tracking (Python)..."
(
  cd "$SCRIPT_DIR/head-tracking"
  exec "$PYTHON_CMD" face_detection.py
) &
HEAD_TRACKING_PID=$!

echo "Starting web app (Docker Compose)..."
cd "$SCRIPT_DIR"
docker compose up
