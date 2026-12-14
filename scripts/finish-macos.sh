#!/usr/bin/env bash
set -euo pipefail

for arch in arm64 amd64; do
  stage="build/native/darwin-$arch"
  app="$stage/BaseDeck.app"
  ditto -x -k "notary/$arch.zip" "$stage"
  [[ "v$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" == "$RELEASE_TAG" ]]
  cpu=$arch
  [[ $cpu != amd64 ]] || cpu=x86_64
  lipo "$app/Contents/MacOS/BaseDeck" -verify_arch "$cpu"
  codesign --verify --deep --strict "$app"
  xcrun stapler staple "$app"
  go run ./cmd/package-release -platform "darwin/$arch" -from-stapled
  go run ./cmd/verify-release -platform "darwin/$arch"
  bash scripts/verify-macos.sh "artifacts/basedeck-${RELEASE_TAG#v}-darwin-$arch.tar.gz"
done
