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

# The shaders have a repository of their own. Running this again updates them.
"$TARGET" --add etensor/gtty-shaders ||
  echo "note: no shaders yet, try again with: ghostfx --add etensor/gtty-shaders" >&2

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "note: $BIN_DIR is not on your PATH — add it to use 'ghostfx' from anywhere" >&2 ;;
esac
