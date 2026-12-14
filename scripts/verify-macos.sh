#!/usr/bin/env bash
set -euo pipefail

[[ $# == 1 && -f "$1" && ${APPLE_TEAM_ID:?} =~ ^[A-Z0-9]{10}$ ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar -xzf "$1" -C "$work"
app="$work/BaseDeck.app"
identifier=$(plutil -extract identifier raw mygo.json)
codesign --verify --deep --strict --verbose=2 \
  -R='anchor apple generic and identifier "'"$identifier"'" and certificate leaf[subject.OU] = "'"$APPLE_TEAM_ID"'" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$app"
codesign -d --entitlements - --xml "$app" > "$work/entitlements.plist"
if [[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.cs.disable-library-validation' "$work/entitlements.plist") != true ]]; then
  echo "Missing library validation exception for external database clients" >&2
  exit 1
fi
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
