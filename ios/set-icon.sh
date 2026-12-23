#!/bin/bash
# Makes a picture (ICON_URL) iGo's icon: every size the site and the iPhone app use.
set -euo pipefail
cd "$(dirname "$0")/../assets/icons"

case "$ICON_URL" in https://*) ;; *) echo "::error::The icon link must start with https://"; exit 1 ;; esac
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
curl -fsSL --proto '=https' --max-filesize 10485760 --max-time 60 -o "$WORK/in" -- "$ICON_URL" \
  || { echo "::error::The icon link could not be downloaded."; exit 1; }

side() { sips -g "$1" "$WORK/in" 2>/dev/null | awk -v k="$1:" '$1 == k { print $2 }'; }
W=$(side pixelWidth); H=$(side pixelHeight)
[[ "$W" =~ ^[0-9]+$ && "$H" =~ ^[0-9]+$ ]] || { echo "::error::The icon link is not a picture."; exit 1; }
S=$(( W < H ? W : H ))

# JPEG in between drops transparency, which iPhone icons can't have
sips -s format jpeg -s formatOptions 100 -c "$S" "$S" "$WORK/in" --out "$WORK/square.jpg" >/dev/null
size() { sips -s format png -z "$1" "$1" "$WORK/square.jpg" --out "$2" >/dev/null; }
size 1024 app-icon-1024.png
size 512 icon-512.png
size 180 apple-touch-icon.png
size 64 favicon.png
echo "iGo's icon was replaced"
