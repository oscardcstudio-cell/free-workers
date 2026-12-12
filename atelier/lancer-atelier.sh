#!/bin/bash
# Lance l'Atelier FreeWorker (macOS / Linux) : Ollama et le proxy fcc s'ils ne tournent pas, puis la fenêtre.
ICI="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
mkdir -p "$HOME/.atelier-freeworker"
ecoute() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if ! ecoute 11434 && command -v ollama >/dev/null; then
  if [ "$(uname)" = Darwin ] && [ -d /Applications/Ollama.app ]; then open -g -a Ollama; else nohup ollama serve >/dev/null 2>&1 & fi
fi
if ! ecoute 8082 && command -v fcc-server >/dev/null; then nohup fcc-server >> "$HOME/.fcc/server.log" 2>&1 & fi
URL="http://127.0.0.1:8090"
fenetre() {
  for i in $(seq 1 40); do ecoute 8090 && break; sleep 0.25; done
  if [ "$(uname)" = Darwin ]; then
    if [ -d "/Applications/Google Chrome.app" ]; then open -na "Google Chrome" --args --app="$URL" --window-size=1200,820; else open "$URL"; fi
  else xdg-open "$URL" >/dev/null 2>&1; fi
}
if ecoute 8090; then fenetre; else fenetre & exec node "$ICI/server.mjs" >> "$HOME/.atelier-freeworker/serveur.log" 2>&1; fi
