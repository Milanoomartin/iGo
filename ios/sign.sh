#!/bin/bash
# Only for a paid Apple Developer account: signs the app from build.sh with your certificate and fills install/.
# Needs: P12_BASE64, P12_PASSWORD, PROFILE_BASE64 (GitHub secrets), SITE_URL. Optional: BUNDLE_ID.
set -euo pipefail
cd "$(dirname "$0")"

APP="build/Payload/iGo.app"
WORK=$(mktemp -d)
KEYCHAIN="$WORK/igo.keychain-db"
KEYCHAIN_PASSWORD=$(uuidgen)
OLD_KEYCHAINS=$(security list-keychains -d user | tr -d '"')
cleanup() {
  # shellcheck disable=SC2086
  security list-keychains -d user -s $OLD_KEYCHAINS || true
  security delete-keychain "$KEYCHAIN" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

printf '%s' "$P12_BASE64" | base64 --decode > "$WORK/cert.p12"
printf '%s' "$PROFILE_BASE64" | base64 --decode > "$WORK/igo.mobileprovision"

# a throwaway keychain that exists only for this run
security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 1800 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
# Apple's intermediate certificate, which links yours to Apple
curl -fsSL https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer -o "$WORK/wwdr.cer"
security import "$WORK/wwdr.cer" -k "$KEYCHAIN" >/dev/null || true
security import "$WORK/cert.p12" -k "$KEYCHAIN" -f pkcs12 -P "$P12_PASSWORD" -T /usr/bin/codesign >/dev/null \
  || { echo "::error::The certificate could not be opened. Check IGO_CERT_P12 and IGO_CERT_PASSWORD."; exit 1; }
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
# shellcheck disable=SC2086
security list-keychains -d user -s "$KEYCHAIN" $OLD_KEYCHAINS

IDENTITY=$(security find-identity -p codesigning "$KEYCHAIN" | awk '/^ *1\)/ { print $2; exit }')
[ -n "$IDENTITY" ] || { echo "::error::IGO_CERT_P12 has no signing certificate with its private key."; exit 1; }

security cms -D -i "$WORK/igo.mobileprovision" -o "$WORK/profile.plist"
python3 tool.py profile "$WORK/profile.plist" "$IDENTITY" "$APP/Info.plist" "$WORK/entitlements.plist" "$WORK/details.json"

cp "$WORK/igo.mobileprovision" "$APP/embedded.mobileprovision"
codesign --force --sign "$IDENTITY" --keychain "$KEYCHAIN" --timestamp=none \
  --entitlements "$WORK/entitlements.plist" --generate-entitlement-der "$APP"
codesign --verify --strict --verbose=2 "$APP"

(cd build && rm -f iGo.ipa && zip -qry iGo.ipa Payload)
python3 tool.py publish "$APP/Info.plist" "$WORK/details.json" ../install build/iGo.ipa
echo "Signed. Install page: ${SITE_URL}install/"
