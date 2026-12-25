#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="${0:A:h}"
PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export PATH

if [[ ! -d /Volumes/4T || ! -w /Volumes/4T ]]; then
  print -u2 "4T 未掛載或不可寫，用量提醒停止"
  exit 75
fi

exec /usr/bin/env node "$SCRIPT_DIR/usage-check.mjs"
