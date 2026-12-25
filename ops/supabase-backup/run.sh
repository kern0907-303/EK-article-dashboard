#!/bin/zsh
set -euo pipefail
umask 077

SCRIPT_DIR="${0:A:h}"
BACKUP_ROOT="${SUPABASE_BACKUP_ROOT:-/Volumes/4T/backups/supabase}"
MOUNT_WAIT_SECONDS="${SUPABASE_BACKUP_MOUNT_WAIT_SECONDS:-300}"
PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export PATH

elapsed=0
while [[ ! -d /Volumes/4T || ! -w /Volumes/4T ]]; do
  if (( elapsed >= MOUNT_WAIT_SECONDS )); then
    print -u2 "4T 未掛載或不可寫，備份停止"
    exit 75
  fi
  sleep 5
  (( elapsed += 5 ))
done

mkdir -p "$BACKUP_ROOT/logs"
LOCK_DIR="$BACKUP_ROOT/.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  print -u2 "已有備份程序執行中，這次跳過"
  exit 0
fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT INT TERM
exec /usr/bin/env node "$SCRIPT_DIR/backup.mjs" --backup-root "$BACKUP_ROOT" "$@"
