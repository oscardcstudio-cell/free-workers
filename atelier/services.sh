#!/bin/bash
# Démarre en arrière-plan, sans rien ouvrir à l'écran, ce dont l'Atelier a besoin : le proxy fcc (8082) et le serveur (8090).
# Ne fait rien si c'est déjà lancé. Ollama n'est pas lancé : il est facultatif, ouvre-le toi-même si tu veux un modèle local.
ICI="$(cd "$(dirname "$0")" && pwd)"
set -m   # chaque service a son propre groupe : il survit à ce script, même lancé par launchd ou cron
export PATH="$HOME/.freeworker/node/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
# Ouverte depuis le Dock, une app n'a pas le PATH du terminal (nvm, volta…) : on le demande au shell de l'utilisateur.
command -v node >/dev/null || PATH="$PATH:$("${SHELL:-/bin/sh}" -lic 'printf "\n%s" "$PATH"' 2>/dev/null </dev/null | tail -1)"
mkdir -p "$HOME/.atelier-freeworker" "$HOME/.fcc"
ecoute() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if ! ecoute 8082 && command -v fcc-server >/dev/null; then
  grep -q '^HOST=' "$HOME/.fcc/.env" 2>/dev/null || export HOST=127.0.0.1   # le proxy n'est pas exposé au réseau
  FCC_OPEN_BROWSER=false nohup fcc-server </dev/null >> "$HOME/.fcc/server.log" 2>&1 &
fi
if ! ecoute 8090; then
  AGENT="$(ls "$HOME"/Library/LaunchAgents/*freeworker.atelier.plist 2>/dev/null | head -1)"
  if [ -n "$AGENT" ]; then   # serveur tenu par launchd
    NOM="gui/$(id -u)/$(basename "$AGENT" .plist)"
    launchctl print "$NOM" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$AGENT"
    launchctl kickstart "$NOM"
  else nohup node "$ICI/server.mjs" </dev/null >> "$HOME/.atelier-freeworker/serveur.log" 2>&1 & echo $! > "$HOME/.atelier-freeworker/serveur.pid"; fi
fi
exit 0
