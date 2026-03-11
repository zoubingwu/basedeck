#!/usr/bin/env bash

set -euo pipefail

###############################################################################
# Finalize macOS stable release artifacts.
# - Re-sign the inner app bundle used for full updates.
# - Replace the embedded update tarball in the outer wrapper app.
# - Re-sign the outer wrapper app and rebuild the DMG from that finalized app.
# - Regenerate delta patches from the finalized tarball when a previous release
#   is available.
###############################################################################

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

log() {
  printf '[macos-finalize] %s\n' "$*"
}

fail() {
  printf '[macos-finalize] %s\n' "$*" >&2
  exit 1
}

require_file() {
  local path="$1"
  [[ -e "${path}" ]] || fail "missing required path: ${path}"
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

download_previous_patch_inputs() {
  local base_url="$1"
  local platform_prefix="$2"
  local prev_update_path="$3"
  local prev_tarball_path="$4"

  [[ -n "${base_url}" ]] || return 1

  local update_url="${base_url%/}/${platform_prefix}-update.json"
  if ! curl --fail --silent --show-error --location \
    --output "${prev_update_path}" \
    "${update_url}?$(date +%s)"; then
    return 1
  fi

  if ! bun -e '
    const file = process.argv[1];
    const data = JSON.parse(await Bun.file(file).text());
    if (typeof data.hash !== "string" || data.hash.length === 0) {
      process.exit(1);
    }
  ' "${prev_update_path}"; then
    return 1
  fi

  local previous_hash
  previous_hash="$(
    bun -e '
      const file = process.argv[1];
      const data = JSON.parse(await Bun.file(file).text());
      process.stdout.write(typeof data.hash === "string" ? data.hash : "");
    ' "${prev_update_path}"
  )"
  [[ -n "${previous_hash}" ]] || return 1

  local tarball_url="${base_url%/}/${platform_prefix}-${previous_hash}.app.tar.zst"
  if ! curl --fail --silent --show-error --location \
    --output "${prev_tarball_path}" \
    "${tarball_url}?$(date +%s)"; then
    return 1
  fi

  return 0
}

verify_gatekeeper_output() {
  local app_path="$1"
  local output

  output="$(spctl -a -vvv --type execute "${app_path}" 2>&1 || true)"
  log "spctl output for ${app_path}:"
  printf '%s\n' "${output}"

  if grep -Eq 'code has no resources|sealed resource|bundle format unrecognized|invalid or unsuitable' <<<"${output}"; then
    fail "gatekeeper assessment still indicates a damaged or invalid bundle for ${app_path}"
  fi
}

[[ "$(uname -s)" == "Darwin" ]] || fail "macOS finalization only runs on macOS"

ARCH="$(map_arch)"
PLATFORM_PREFIX="stable-macos-${ARCH}"
BUILD_DIR="${PROJECT_ROOT}/build/${PLATFORM_PREFIX}"
ARTIFACTS_DIR="${PROJECT_ROOT}/artifacts"

require_file "${BUILD_DIR}"
require_file "${ARTIFACTS_DIR}"

OUTER_APP_PATH="$(find "${BUILD_DIR}" -maxdepth 1 -type d -name '*.app' | head -n 1)"
[[ -n "${OUTER_APP_PATH}" ]] || fail "outer wrapper app not found in ${BUILD_DIR}"

ARTIFACT_TARBALL_PATH="$(find "${ARTIFACTS_DIR}" -maxdepth 1 -type f -name "${PLATFORM_PREFIX}-*.app.tar.zst" | head -n 1)"
[[ -n "${ARTIFACT_TARBALL_PATH}" ]] || fail "stable macOS tarball not found in ${ARTIFACTS_DIR}"

ARTIFACT_UPDATE_JSON_PATH="${ARTIFACTS_DIR}/${PLATFORM_PREFIX}-update.json"
require_file "${ARTIFACT_UPDATE_JSON_PATH}"

ARTIFACT_DMG_PATH="$(find "${ARTIFACTS_DIR}" -maxdepth 1 -type f -name "${PLATFORM_PREFIX}-*.dmg" | head -n 1)"
[[ -n "${ARTIFACT_DMG_PATH}" ]] || fail "stable macOS dmg not found in ${ARTIFACTS_DIR}"

EMBEDDED_TARBALL_PATH="$(find "${OUTER_APP_PATH}/Contents/Resources" -maxdepth 1 -type f -name '*.tar.zst' | head -n 1)"
[[ -n "${EMBEDDED_TARBALL_PATH}" ]] || fail "embedded tarball not found in ${OUTER_APP_PATH}"

ZSTD_BIN="${PROJECT_ROOT}/node_modules/electrobun/dist-macos-${ARCH}/zig-zstd"
BSDIFF_BIN="${PROJECT_ROOT}/node_modules/electrobun/dist-macos-${ARCH}/bsdiff"
require_file "${ZSTD_BIN}"
require_file "${BSDIFF_BIN}"

CURRENT_HASH="$(bun -e 'const data = JSON.parse(await Bun.file(process.argv[1]).text()); process.stdout.write(data.hash ?? "");' "${ARTIFACT_UPDATE_JSON_PATH}")"
[[ -n "${CURRENT_HASH}" ]] || fail "could not read current hash from ${ARTIFACT_UPDATE_JSON_PATH}"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/basedeck-finalize.XXXXXX")"
MOUNT_POINT=""

cleanup() {
  if [[ -n "${MOUNT_POINT}" && -d "${MOUNT_POINT}" ]]; then
    hdiutil detach "${MOUNT_POINT}" >/dev/null 2>&1 || true
  fi
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

log "finalizing inner update tarball"

INNER_TAR_PATH="${WORK_DIR}/inner.tar"
INNER_EXTRACT_DIR="${WORK_DIR}/inner"
FINAL_INNER_TAR_PATH="${WORK_DIR}/inner-final.tar"

mkdir -p "${INNER_EXTRACT_DIR}"
"${ZSTD_BIN}" decompress -i "${ARTIFACT_TARBALL_PATH}" -o "${INNER_TAR_PATH}" >/dev/null
COPYFILE_DISABLE=1 tar -xf "${INNER_TAR_PATH}" -C "${INNER_EXTRACT_DIR}"

INNER_APP_PATH="$(find "${INNER_EXTRACT_DIR}" -maxdepth 1 -type d -name '*.app' | head -n 1)"
[[ -n "${INNER_APP_PATH}" ]] || fail "inner app bundle not found after extracting ${ARTIFACT_TARBALL_PATH}"

codesign --force --deep --sign - "${INNER_APP_PATH}"
codesign --verify --deep --strict --verbose=2 "${INNER_APP_PATH}"
verify_gatekeeper_output "${INNER_APP_PATH}"

rm -f "${INNER_TAR_PATH}"
COPYFILE_DISABLE=1 tar -cf "${FINAL_INNER_TAR_PATH}" -C "${INNER_EXTRACT_DIR}" "$(basename "${INNER_APP_PATH}")"
"${ZSTD_BIN}" compress -i "${FINAL_INNER_TAR_PATH}" -o "${ARTIFACT_TARBALL_PATH}" --threads max >/dev/null

log "regenerating delta patch from finalized tarball when a previous release exists"

find "${ARTIFACTS_DIR}" -maxdepth 1 -type f -name "${PLATFORM_PREFIX}-*.patch" -delete

PREV_UPDATE_JSON_PATH="${WORK_DIR}/previous-update.json"
PREV_TARBALL_PATH="${WORK_DIR}/previous.tar.zst"
PREV_TAR_PATH="${WORK_DIR}/previous.tar"
CURRENT_TAR_FOR_PATCH_PATH="${WORK_DIR}/current.tar"
PATCH_OUTPUT_PATH=""

if download_previous_patch_inputs \
  "${BASEDECK_PREVIOUS_RELEASE_BASE_URL:-}" \
  "${PLATFORM_PREFIX}" \
  "${PREV_UPDATE_JSON_PATH}" \
  "${PREV_TARBALL_PATH}"; then
  PREVIOUS_HASH="$(bun -e 'const data = JSON.parse(await Bun.file(process.argv[1]).text()); process.stdout.write(data.hash ?? "");' "${PREV_UPDATE_JSON_PATH}")"
  if [[ -n "${PREVIOUS_HASH}" ]]; then
    "${ZSTD_BIN}" decompress -i "${PREV_TARBALL_PATH}" -o "${PREV_TAR_PATH}" >/dev/null
    "${ZSTD_BIN}" decompress -i "${ARTIFACT_TARBALL_PATH}" -o "${CURRENT_TAR_FOR_PATCH_PATH}" >/dev/null
    PATCH_OUTPUT_PATH="${ARTIFACTS_DIR}/${PLATFORM_PREFIX}-${PREVIOUS_HASH}.patch"
    if "${BSDIFF_BIN}" "${PREV_TAR_PATH}" "${CURRENT_TAR_FOR_PATCH_PATH}" "${PATCH_OUTPUT_PATH}" --use-zstd; then
      log "regenerated patch ${PATCH_OUTPUT_PATH}"
    else
      log "patch regeneration failed; falling back to full update only"
      rm -f "${PATCH_OUTPUT_PATH}"
    fi
  fi
else
  log "previous release artifacts not available; skipping patch regeneration"
fi

log "finalizing outer wrapper app"

cp "${ARTIFACT_TARBALL_PATH}" "${EMBEDDED_TARBALL_PATH}"
codesign --force --deep --sign - "${OUTER_APP_PATH}"
codesign --verify --deep --strict --verbose=2 "${OUTER_APP_PATH}"
verify_gatekeeper_output "${OUTER_APP_PATH}"

log "rebuilding dmg from finalized outer wrapper"

DMG_STAGING_DIR="${WORK_DIR}/dmg-staging"
FINAL_DMG_TEMP_PATH="${WORK_DIR}/final.dmg"
VOLUME_NAME="$(basename "${OUTER_APP_PATH}" .app)"

rm -rf "${DMG_STAGING_DIR}"
mkdir -p "${DMG_STAGING_DIR}"
cp -R "${OUTER_APP_PATH}" "${DMG_STAGING_DIR}/$(basename "${OUTER_APP_PATH}")"
ln -s /Applications "${DMG_STAGING_DIR}/Applications"
rm -f "${ARTIFACT_DMG_PATH}" "${FINAL_DMG_TEMP_PATH}"
hdiutil create \
  -volname "${VOLUME_NAME}" \
  -srcfolder "${DMG_STAGING_DIR}" \
  -ov \
  -format ULFO \
  "${FINAL_DMG_TEMP_PATH}" >/dev/null
mv "${FINAL_DMG_TEMP_PATH}" "${ARTIFACT_DMG_PATH}"

log "validating dmg contents"

ATTACH_PLIST_PATH="${WORK_DIR}/attach.plist"
hdiutil attach -nobrowse -readonly -plist "${ARTIFACT_DMG_PATH}" > "${ATTACH_PLIST_PATH}"
MOUNT_POINT="$(
  plutil -convert json -o - "${ATTACH_PLIST_PATH}" |
    bun -e '
      const payload = await Bun.file("/dev/stdin").json();
      const entities = Array.isArray(payload["system-entities"])
        ? payload["system-entities"]
        : [];
      const mounted = entities.find((entry) => typeof entry["mount-point"] === "string");
      process.stdout.write(mounted?.["mount-point"] ?? "");
    '
)"
[[ -n "${MOUNT_POINT}" ]] || fail "failed to mount rebuilt dmg"

MOUNTED_APP_PATH="$(find "${MOUNT_POINT}" -maxdepth 1 -type d -name '*.app' | head -n 1)"
[[ -n "${MOUNTED_APP_PATH}" ]] || fail "mounted dmg does not contain an app bundle"
codesign --verify --deep --strict --verbose=2 "${MOUNTED_APP_PATH}"
verify_gatekeeper_output "${MOUNTED_APP_PATH}"
hdiutil detach "${MOUNT_POINT}" >/dev/null
MOUNT_POINT=""

log "stable macOS artifacts finalized successfully"
