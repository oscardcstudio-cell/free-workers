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
if "$ICI/atelier/mac/construire.sh" "$HOME/Applications"; then OUVRIR="Ouvre « Atelier FreeWorker » (Cmd+Espace, « Atelier »). Une seule fenêtre : ni navigateur, ni Ollama."
else
  echo "  · app non construite : il faut les outils d'Apple (xcode-select --install), puis relancer ce script."
  OUVRIR="En attendant : $ICI/atelier/lancer-atelier.sh (ouvre l'Atelier dans ton navigateur)."
fi
echo
echo "Terminé. $OUVRIR"
echo "Dans l'app : Comptes & jauges → colle tes clés gratuites (NVIDIA, Gemini, Kilo…)."
echo "Pour une IA chef d'orchestre (Claude, Codex, Gemini…) : fais-lui lire $ICI/AGENTS.md"
