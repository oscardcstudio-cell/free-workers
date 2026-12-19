#!/bin/bash
# FreeWorker: one-command install for macOS and Linux. No sudo, no question, safe to run again (it updates).
#   curl -fsSL https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.sh | bash
# Everything goes in ~/.freeworker (app, Node if yours is missing or too old) and ~/.local/bin (commands, uv).
# Your shell profile is not touched. Downloads: github.com, astral.sh (uv), pypi.org, nodejs.org (checksum verified).
set -euo pipefail
main() {
BASE="$HOME/.freeworker"; BIN="$HOME/.local/bin"; FCC_VERSION="${FCC_VERSION:-6.19.73}"   # proxy version tested with this release
REPO="${FREEWORKER_REPO:-oscardcstudio-cell/free-workers}"; REF="${FREEWORKER_REF:-master}"
mkdir -p "$BASE" "$BIN" "$HOME/.fcc" "$HOME/.atelier-freeworker"
export PATH="$BASE/node/bin:$BIN:/opt/homebrew/bin:/usr/local/bin:$PATH"
say() { echo "[freeworker] $*"; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# 1. The code: this folder if the script is run from a clone, else the latest version from GitHub.
SRC="${BASH_SOURCE[0]:-}"
if [ -n "$SRC" ] && [ -f "$(dirname "$SRC")/chef/fw" ]; then APP="$(cd "$(dirname "$SRC")" && pwd)"
else
  say "downloading $REPO ($REF)"
  mkdir "$TMP/app"; curl -fsSL --retry 3 "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$TMP/app" --strip-components 1
  [ -f "$TMP/app/chef/fw" ] || { say "ERROR: incomplete download"; exit 1; }
  APP="$BASE/app"; rm -rf "$APP"; mv "$TMP/app" "$APP"
fi
say "code: $APP"

# 2. Node 20+
if [ -z "${FREEWORKER_OWN_NODE:-}" ] && node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; then say "node: $(node -v)"
else
  OS="$(uname -s | tr A-Z a-z)"; case "$(uname -m)" in arm64|aarch64) CPU=arm64 ;; *) CPU=x64 ;; esac
  URL=https://nodejs.org/dist/latest-v24.x
  curl -fsSL --retry 3 "$URL/SHASUMS256.txt" -o "$TMP/sums"
  LINE="$(grep -E " node-v[0-9.]+-$OS-$CPU\.tar\.gz$" "$TMP/sums")"; FILE="${LINE##* }"
  say "downloading $FILE"
  curl -fsSL --retry 3 "$URL/$FILE" -o "$TMP/$FILE"
  if command -v sha256sum >/dev/null; then SUM="$(sha256sum "$TMP/$FILE")"; else SUM="$(shasum -a 256 "$TMP/$FILE")"; fi
  [ "${SUM%% *}" = "${LINE%% *}" ] || { say "ERROR: wrong checksum for $FILE"; exit 1; }
  rm -rf "$BASE/node"; mkdir "$BASE/node"; tar -xzf "$TMP/$FILE" -C "$BASE/node" --strip-components 1
  say "node: $("$BASE/node/bin/node" -v)"
fi

# 3. uv, then the proxy free-claude-code with its own Python
get_uv() { say "installing uv"; curl -LsSf --retry 3 https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 UV_INSTALL_DIR="$BIN" sh >"$TMP/uv.log" 2>&1 || { cat "$TMP/uv.log"; exit 1; }; hash -r; }
command -v uv >/dev/null || get_uv
if command -v fcc-server >/dev/null && [ -x "$(uv tool dir)/free-claude-code/bin/python" ]; then say "proxy: already installed"
else
  say "installing the proxy free-claude-code $FCC_VERSION"
  uv tool install "free-claude-code==$FCC_VERSION" >"$TMP/fcc.log" 2>&1 || { get_uv; "$BIN/uv" tool install "free-claude-code==$FCC_VERSION" >"$TMP/fcc.log" 2>&1; } || { cat "$TMP/fcc.log"; say "ERROR: the proxy did not install"; exit 1; }
fi
PY="$(uv tool dir)/free-claude-code/bin/python"
# First install only: Kilo's free models answer without any account, so FreeWorker works before any key is added.
# MODEL: the proxy's own default needs an NVIDIA key.
[ -e "$HOME/.fcc/.env" ] || (umask 077; printf 'HOST=127.0.0.1\nKILO_API_KEY=anonymous\nMODEL=kilo/kilo-auto/free\n' >"$HOME/.fcc/.env")

# 4. Commands
launcher() { rm -f "$BIN/$1"; printf '#!/bin/sh\nexport PATH="%s/node/bin:%s:$PATH"\nexec %s "$@"\n' "$BASE" "$BIN" "$2" >"$BIN/$1"; chmod +x "$BIN/$1"; }
launcher freeworker "\"$PY\" \"$APP/chef/freeworker.py\""
command -v free-workers >/dev/null || launcher free-workers "node \"$APP/src/run.mjs\""

# 5. The Mac app, only if Apple's tools are there (asking for them would open a window)
if [ "$(uname)" = Darwin ] && [ -z "${FREEWORKER_NO_APP:-}" ] && xcode-select -p >/dev/null 2>&1; then
  say "building the app"; "$APP/atelier/mac/construire.sh" "$HOME/Applications" 2>&1 | tail -1 || say "app not built, the Atelier opens in the browser instead"
fi

# 6. Restart an older server of ours, then check everything
PID="$(cat "$HOME/.atelier-freeworker/serveur.pid" 2>/dev/null || true)"
if [ -n "$PID" ] && ps -p "$PID" -o command= 2>/dev/null | grep -q 'server\.mjs'; then kill "$PID"; sleep 1; fi
say "checking"
"$BIN/freeworker" check </dev/null
}
main "$@"
