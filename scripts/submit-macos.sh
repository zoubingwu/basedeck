#!/usr/bin/env bash
set -euo pipefail

arch=${1#darwin/}
[[ $arch == arm64 || $arch == amd64 ]]
version=$(plutil -extract version raw mygo.json)
[[ "v$version" == "$RELEASE_TAG" ]]
export CGO_ENABLED=1 MYGO_LDFLAGS="-X main.version=$version"
export MACOSX_DEPLOYMENT_TARGET
MACOSX_DEPLOYMENT_TARGET=$(plutil -extract macos.minimumSystemVersion raw mygo.json)
# Keep the updater key out of this job. Only the stapled bundle gets an update signature.
BASEDECK_MACOS_RELEASE=1 BASEDECK_SIGN_ONLY=1 go tool mygo build -platform "$1" -skip-dmg
mkdir -p notary
ditto -c -k --keepParent "build/native/darwin-$arch/BaseDeck.app" "notary/$arch.zip"
xcrun notarytool submit "notary/$arch.zip" --no-wait --output-format json \
  --keychain-profile BaseDeck --keychain "$BASEDECK_NOTARY_KEYCHAIN" |
  jq -er '.id | select(test("^[a-fA-F0-9-]{36}$"))' > "notary/$arch.id"
