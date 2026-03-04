#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC_FILE="$ROOT_DIR/native/keychain-macos/src/keychain.mm"
OUT_DIR="$ROOT_DIR/native/keychain-macos/build/Release"
OUT_FILE="$OUT_DIR/keychain.node"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "skip keychain native build: only supported on macOS"
  exit 0
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "node is required to locate Node-API headers"
  exit 1
fi

NODE_PREFIX="$(cd "$(dirname "$NODE_BIN")/.." && pwd)"
NODE_INCLUDE="$NODE_PREFIX/include/node"
if [[ ! -f "$NODE_INCLUDE/node_api.h" ]]; then
  echo "node_api.h not found at $NODE_INCLUDE"
  exit 1
fi

mkdir -p "$OUT_DIR"

clang++ \
  -std=c++17 \
  -O2 \
  -fobjc-arc \
  -ObjC++ \
  -fPIC \
  -I"$NODE_INCLUDE" \
  -framework Foundation \
  -framework Security \
  -framework LocalAuthentication \
  -bundle \
  -undefined dynamic_lookup \
  "$SRC_FILE" \
  -o "$OUT_FILE"

echo "built $OUT_FILE"

