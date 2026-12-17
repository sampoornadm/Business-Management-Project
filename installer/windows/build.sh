#!/usr/bin/env bash
# Builds the Windows (x64) test-install zip on this Mac: cross-builds the app images for
# linux/amd64, saves them with the third-party images into images.tar, and zips that with the
# compose file and install scripts. Output: ~/BMP-Installers/bmp-windows-test-<date>.zip
# Needs only Docker Desktop. The amd64 build runs under emulation, so expect 20-40 minutes.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT_DIR="$HOME/BMP-Installers"
NAME="bmp-windows-test-$(date +%Y%m%d)"
STAGING="$(mktemp -d)/$NAME"
PLATFORM=linux/amd64
APP_IMAGES=(bmp-server:windows-test bmp-web:windows-test)
# Third-party images: the ones installer/windows/docker-compose.yml names.
OTHER_IMAGES=($(grep -E '^\s+image:' "$HERE/docker-compose.yml" | awk '{print $2}' | grep -v '^bmp-' | sort -u))

cd "$ROOT"
docker build --platform "$PLATFORM" -f apps/server/Dockerfile -t bmp-server:windows-test .
docker build --platform "$PLATFORM" -f apps/web/Dockerfile -t bmp-web:windows-test .
# containerd image store: pulling the amd64 variant adds to the local image, it does not replace
# the arm64 one that dev/stage containers run on.
for image in "${OTHER_IMAGES[@]}"; do docker pull --quiet --platform "$PLATFORM" "$image"; done

mkdir -p "$STAGING" "$OUT_DIR"
docker save --platform "$PLATFORM" -o "$STAGING/images.tar" "${APP_IMAGES[@]}" "${OTHER_IMAGES[@]}"
cp "$HERE/docker-compose.yml" "$HERE/install.ps1" "$STAGING/"
# Windows tools expect CRLF in .cmd and Notepad-friendly .txt files.
for f in install.cmd README.txt; do sed 's/$/\r/' "$HERE/$f" > "$STAGING/$f"; done

rm -f "$OUT_DIR/$NAME.zip"
(cd "$(dirname "$STAGING")" && zip -qr "$OUT_DIR/$NAME.zip" "$NAME")
rm -rf "$(dirname "$STAGING")"
ls -lh "$OUT_DIR/$NAME.zip"
