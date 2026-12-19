#!/bin/bash
# Lance l'Atelier FreeWorker depuis un terminal (Linux, ou Mac sans l'app) : les services, puis la page dans le navigateur.
"$(cd "$(dirname "$0")" && pwd)/services.sh"
URL="http://127.0.0.1:8090"
for i in $(seq 1 80); do (exec 3<>/dev/tcp/127.0.0.1/8090) 2>/dev/null && break; sleep 0.25; done
if [ "$(uname)" = Darwin ]; then open "$URL"; else xdg-open "$URL" >/dev/null 2>&1; fi
