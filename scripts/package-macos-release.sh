#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
arch="$(uname -m)"
[[ "$arch" != "x86_64" ]] || arch="amd64"
go run ./cmd/package-release -platform "darwin/$arch"
