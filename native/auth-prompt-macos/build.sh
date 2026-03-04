#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC_FILE="$ROOT_DIR/native/auth-prompt-macos/src/main.mm"
OUT_DIR="$ROOT_DIR/native/auth-prompt-macos/build/Release"
OUT_FILE="$OUT_DIR/VeloDeck"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "skip auth prompt helper build: only supported on macOS"
  exit 0
fi

mkdir -p "$OUT_DIR"

clang++ \
  -std=c++17 \
  -O2 \
  -fobjc-arc \
  -ObjC++ \
  -framework Foundation \
  -framework LocalAuthentication \
  "$SRC_FILE" \
  -o "$OUT_FILE"

echo "built $OUT_FILE"
