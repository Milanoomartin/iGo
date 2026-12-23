#!/bin/bash
# Builds iGo.app and an unsigned iGo.ipa. Runs on a Mac (the GitHub workflow uses one).
# Needs: APP_NAME, SITE_URL, BUILD_NUMBER. Optional: BUNDLE_ID.
set -euo pipefail
cd "$(dirname "$0")"

# The app has its own version, one higher each build: that's how SideStore notices an update.
export VERSION="1.0.$BUILD_NUMBER"

APP="build/Payload/iGo.app"
rm -rf build
mkdir -p "$APP"

echo "Compiling the iGo app $VERSION for $SITE_URL"
xcrun --sdk iphoneos swiftc \
  -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" \
  -target arm64-apple-ios15.0 -swift-version 5 -O \
  -parse-as-library -module-name iGoApp \
  iGo.swift -o "$APP/iGo"

python3 tool.py info Info.plist "$APP/Info.plist"

icon() { sips -s format png -z "$1" "$1" ../assets/icons/app-icon-1024.png --out "$APP/$2" >/dev/null; }
icon 120 "AppIcon60x60@2x.png"
icon 180 "AppIcon60x60@3x.png"
icon 152 "AppIcon76x76@2x~ipad.png"
icon 167 "AppIcon83.5x83.5@2x~ipad.png"

(cd build && zip -qry iGo-unsigned.ipa Payload)
echo "Built ios/build/iGo-unsigned.ipa"
