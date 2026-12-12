#!/bin/bash
# Installe FreeWorker + l'Atelier sur macOS. Ne télécharge rien en douce : il vérifie ce qui manque
# et te dit quoi installer, puis installe ce qui est dans ce dossier.
set -e
ICI="$(cd "$(dirname "$0")" && pwd)"
manque=0
verifier() { if command -v "$1" >/dev/null 2>&1; then echo "  ✓ $1"; else echo "  ✗ $1 — $2"; manque=1; fi; }
echo "Vérification :"
verifier node   "Node.js 20 ou plus : https://nodejs.org (ou : brew install node)"
verifier claude "Claude Code : https://docs.claude.com/claude-code"
verifier fcc-server "proxy free-claude-code : uv tool install free-claude-code (uv : https://docs.astral.sh/uv)"
command -v ollama >/dev/null && echo "  ✓ ollama (facultatif)" || echo "  · ollama absent (facultatif : modèle local de secours, https://ollama.com)"
[ "$manque" = 1 ] && { echo; echo "Installe ce qui manque, puis relance ce script."; exit 1; }

echo; echo "Installation de la commande free-workers…"
npm install -g "$ICI"

echo "Création de l'app « Atelier FreeWorker » dans ~/Applications…"
APP="$HOME/Applications/Atelier FreeWorker.app"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Atelier FreeWorker</string>
  <key>CFBundleIdentifier</key><string>local.atelier-freeworker</string>
  <key>CFBundleExecutable</key><string>atelier</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
</dict></plist>
PLIST
printf '#!/bin/bash\nexec "%s/atelier/lancer-atelier.sh"\n' "$ICI" > "$APP/Contents/MacOS/atelier"
chmod +x "$APP/Contents/MacOS/atelier"
echo
echo "Terminé. Ouvre « Atelier FreeWorker » (Cmd+Espace, « Atelier »)."
echo "Dans l'app : Comptes & jauges → colle tes clés gratuites (NVIDIA, Gemini, Kilo…)."
