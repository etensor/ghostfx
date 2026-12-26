#!/usr/bin/env bash
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${XDG_BIN_HOME:-$HOME/.local/bin}"
TARGET="$BIN_DIR/ghostfx"

if ! command -v bun >/dev/null 2>&1; then
  echo "ghostfx needs bun: https://bun.sh" >&2
  exit 1
fi

mkdir -p "$BIN_DIR"
chmod +x "$REPO/src/cli.ts"
ln -sf "$REPO/src/cli.ts" "$TARGET"

echo "installed: $TARGET -> $REPO/src/cli.ts"

# Linked rather than copied, so a git pull updates them. Anything already there
# under the same name is yours and stays.
SHADER_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/ghostty/shaders/ghostty"
mkdir -p "$SHADER_DIR"
for src in "$REPO"/shaders/*.glsl; do
  dest="$SHADER_DIR/$(basename "$src")"
  if [ "$(readlink "$dest" || true)" = "$src" ]; then
    continue
  elif [ -e "$dest" ] || [ -L "$dest" ]; then
    echo "kept:      $dest (already exists)"
  else
    ln -s "$src" "$dest"
    echo "shader:    $dest"
  fi
done

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on your PATH — add it to use 'ghostfx' from anywhere" >&2 ;;
esac
