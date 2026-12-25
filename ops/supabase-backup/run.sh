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
  LOCK_PID=""
  if [[ -r "$LOCK_DIR/pid" ]]; then
    LOCK_PID="$(< "$LOCK_DIR/pid")"
  fi
  if [[ "$LOCK_PID" == <-> ]] && kill -0 "$LOCK_PID" 2>/dev/null; then
    print -u2 "已有備份程序執行中（PID $LOCK_PID），這次跳過"
    exit 0
  fi
  print -u2 "清理沒有執行中的殘留備份鎖"
  rm -f "$LOCK_DIR/pid" "$LOCK_DIR/started_at"
  rmdir "$LOCK_DIR" 2>/dev/null || {
    print -u2 "備份鎖無法取得，這次跳過"
    exit 0
  }
  mkdir "$LOCK_DIR" 2>/dev/null || {
    print -u2 "備份鎖無法取得，這次跳過"
    exit 0
  }
fi
print -r -- "$$" > "$LOCK_DIR/pid"
date -u '+%Y-%m-%dT%H:%M:%SZ' > "$LOCK_DIR/started_at"

cleanup_lock() {
  local exit_code=$?
  rm -f "$LOCK_DIR/pid" "$LOCK_DIR/started_at"
  rmdir "$LOCK_DIR" 2>/dev/null || true
  return "$exit_code"
}
trap cleanup_lock EXIT INT TERM

/usr/bin/env node "$SCRIPT_DIR/backup.mjs" --backup-root "$BACKUP_ROOT" "$@"
exit $?
