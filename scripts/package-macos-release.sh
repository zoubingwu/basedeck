#!/usr/bin/env bash

set -euo pipefail

###############################################################################
# Package the public macOS download as a single app archive.
# - Build the stable app bundle so the on-disk app name is BaseDeck.app.
# - Extract the inner app from Electrobun's update tarball.
# - Re-sign the extracted app ad-hoc and archive it as a versioned tar.gz.
# - Preserve Electrobun updater artifacts alongside the public archive.
###############################################################################

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ARTIFACTS_DIR="${PROJECT_ROOT}/artifacts"

log() {
  printf '[macos-release] %s\n' "$*"
}

fail() {
  printf '[macos-release] %s\n' "$*" >&2
  exit 1
}

require_file() {
  local path="$1"
  [[ -e "${path}" ]] || fail "missing required path: ${path}"
}

find_first_existing_path() {
  for candidate in "$@"; do
    if [[ -n "${candidate}" && -e "${candidate}" ]]; then
      printf '%s' "${candidate}"
      return 0
    fi
  done

  return 1
}

map_arch() {
  local raw_arch
  raw_arch="$(uname -m)"
  case "${raw_arch}" in
    arm64|aarch64)
      printf 'arm64'
      ;;
    x86_64|amd64)
      printf 'x64'
      ;;
    *)
      fail "unsupported macOS architecture: ${raw_arch}"
      ;;
  esac
}

[[ "$(uname -s)" == "Darwin" ]] || fail "macOS packaging only runs on macOS"

ARCH="$(map_arch)"
PLATFORM_PREFIX="stable-macos-${ARCH}"
BUILD_DIR="${PROJECT_ROOT}/build/${PLATFORM_PREFIX}"
mkdir -p "${ARTIFACTS_DIR}"

APP_VERSION="$(
  bun -e '
    const pkg = await Bun.file(process.argv[1]).json();
    process.stdout.write(pkg.version ?? "");
  ' "${PROJECT_ROOT}/package.json"
)"
[[ -n "${APP_VERSION}" ]] || fail "could not read version from package.json"

ARCHIVE_BASENAME="BaseDeck-${APP_VERSION}-macos-${ARCH}"
ARCHIVE_PATH="${ARTIFACTS_DIR}/${ARCHIVE_BASENAME}.tar.gz"

log "cleaning previous macOS archive"
rm -f "${ARTIFACTS_DIR}/${ARCHIVE_BASENAME}.tar.gz"
rm -rf "${BUILD_DIR}"

log "building stable macOS bundle"
cd "${PROJECT_ROOT}"
bun run build:native:keychain
vite build
electrobun build --mac --env=stable

RAW_TARBALL_PATH="$(find "${ARTIFACTS_DIR}" -maxdepth 1 -type f -name "${PLATFORM_PREFIX}-*.app.tar.zst" | head -n 1)"
[[ -n "${RAW_TARBALL_PATH}" ]] || fail "stable macOS tarball not found in ${ARTIFACTS_DIR}"

BUILT_APP_PATH="$(find "${BUILD_DIR}" -maxdepth 1 -type d -name '*.app' | head -n 1)"
[[ -n "${BUILT_APP_PATH}" ]] || fail "stable macOS app bundle not found in ${BUILD_DIR}"

ZSTD_BIN="$(
  find_first_existing_path \
    "${PROJECT_ROOT}/node_modules/electrobun/dist-macos-${ARCH}/zig-zstd" \
    "${BUILT_APP_PATH}/Contents/MacOS/zig-zstd" \
    "$(command -v zig-zstd 2>/dev/null || true)"
)"
[[ -n "${ZSTD_BIN}" ]] || fail "could not locate zig-zstd after build"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/basedeck-release.XXXXXX")"
cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

EXTRACT_DIR="${WORK_DIR}/extract"
STAGING_DIR="${WORK_DIR}/staging"
RAW_TAR_PATH="${WORK_DIR}/BaseDeck.app.tar"
mkdir -p "${EXTRACT_DIR}" "${STAGING_DIR}"

log "extracting app bundle"
"${ZSTD_BIN}" decompress -i "${RAW_TARBALL_PATH}" -o "${RAW_TAR_PATH}" >/dev/null
COPYFILE_DISABLE=1 tar -xf "${RAW_TAR_PATH}" -C "${EXTRACT_DIR}"

APP_PATH="$(find "${EXTRACT_DIR}" -maxdepth 1 -type d -name '*.app' | head -n 1)"
[[ -n "${APP_PATH}" ]] || fail "app bundle not found after extracting ${RAW_TARBALL_PATH}"

VERSION_JSON_PATH="${APP_PATH}/Contents/Resources/version.json"
require_file "${VERSION_JSON_PATH}"

log "re-signing extracted app bundle"
codesign --force --deep --sign - "${APP_PATH}"
codesign --verify --deep --strict --verbose=2 "${APP_PATH}"

cp -R "${APP_PATH}" "${STAGING_DIR}/BaseDeck.app"

log "creating ${ARCHIVE_PATH}"
COPYFILE_DISABLE=1 tar -czf "${ARCHIVE_PATH}" -C "${STAGING_DIR}" "BaseDeck.app"

log "keeping updater artifacts for in-app updates"
rm -rf "${BUILD_DIR}"

log "public macOS archive ready at ${ARCHIVE_PATH}"
