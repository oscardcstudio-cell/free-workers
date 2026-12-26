#!/bin/bash
# Compile sur Mac l'application Atelier à partir du code Swift, la signe localement et l'installe dans Applications ou le dossier indiqué.
# Lancer : bash atelier/mac/construire.sh [dossier]
# Construit « Atelier FreeWorker.app » : mac/construire.sh [dossier de destination, par défaut ~/Applications]
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"; ATELIER="$(dirname "$ICI")"; DEST="${1:-$HOME/Applications}"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ATELIER/../package.json" 2>/dev/null || true)"; VERSION="${VERSION:-0.9.0}"
command -v swiftc >/dev/null && swiftc --version >/dev/null 2>&1 || { echo "Il manque les outils d'Apple : xcode-select --install"; exit 3; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT; APP="$TMP/Atelier FreeWorker.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$DEST"
swiftc -O -swift-version 5 -o "$APP/Contents/MacOS/atelier" "$ICI/AtelierFreeWorker.swift"
cp "$ICI/AtelierFreeWorker.icns" "$APP/Contents/Resources/"
P="$APP/Contents/Info.plist"; pl() { /usr/bin/plutil -insert "$1" "$2" "$3" "$P"; }
/usr/bin/plutil -create xml1 "$P"
pl CFBundleName -string "Atelier FreeWorker"; pl CFBundleIdentifier -string local.atelier-freeworker
pl CFBundleExecutable -string atelier; pl CFBundlePackageType -string APPL; pl CFBundleIconFile -string AtelierFreeWorker
pl CFBundleShortVersionString -string "$VERSION"; pl CFBundleVersion -string "$VERSION"; pl NSHighResolutionCapable -bool true
pl CFBundleDevelopmentRegion -string fr; pl LSMinimumSystemVersion -string 12.0
pl NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}'
pl AtelierServices -string "$ATELIER/services.sh"
codesign --force -s - "$APP" 2>/dev/null
rm -rf "$DEST/Atelier FreeWorker.app"; mv "$APP" "$DEST/"
echo "$DEST/Atelier FreeWorker.app"
