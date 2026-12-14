#!/usr/bin/env bash
set -euo pipefail

app=$1
if [[ ${BASEDECK_MACOS_RELEASE:-} != 1 ]]; then
  [[ $(uname -s) == Darwin ]] || exit 0
  exec codesign --force --sign - "$app"
fi

unset MYGO_UPDATER_PRIVATE_KEY
identity=$(security find-identity -v -p codesigning | awk -v team="${APPLE_TEAM_ID:-}" '
  /"Developer ID Application: / && (!team || index($0, "(" team ")")) { print $2 }
')
if [[ ! $identity =~ ^[A-Fa-f0-9]{40}$ ]]; then
  echo "Expected one Developer ID Application identity. Check the keychain and APPLE_TEAM_ID." >&2
  exit 1
fi
codesign --force --options runtime --timestamp --sign "$identity" \
  --entitlements "$(dirname "$0")/macos-release.entitlements" "$app"
codesign --verify --deep --strict "$app"

if [[ ${BASEDECK_SIGN_ONLY:-} == 1 ]]; then
  exit 0
fi

# Staple before MyGo archives and signs the native and legacy update payload.
work=$(mktemp -d)
trap 'rm -f "$work/BaseDeck.zip"; rmdir "$work"' EXIT
ditto -c -k --keepParent "$app" "$work/BaseDeck.zip"
credentials=(--keychain-profile BaseDeck)
if [[ -n ${BASEDECK_NOTARY_KEYCHAIN:-} ]]; then
  credentials+=(--keychain "$BASEDECK_NOTARY_KEYCHAIN")
fi
xcrun notarytool submit "$work/BaseDeck.zip" "${credentials[@]}" --wait
xcrun stapler staple "$app"
xcrun stapler validate "$app"
