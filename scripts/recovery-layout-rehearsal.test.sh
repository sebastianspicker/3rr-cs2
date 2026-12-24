#!/usr/bin/env bash
# Runs the backup and restore commands of docs/recovery.md, as written there, on a temporary
# SQLite database whose last change is still in its write-ahead log.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
GUIDE="${ROOT}/docs/recovery.md"
WORKSPACE="$(mktemp -d "${TMPDIR:-/tmp}/3rr-recovery.XXXXXX")"

cleanup() {
  rm -rf "${WORKSPACE}"
}
trap cleanup EXIT

fail() {
  printf 'Recovery rehearsal failed: %s\n' "$*" >&2
  exit 1
}

# Prints the first command block after the text $1.
documented_block() {
  awk -v start="$1" '
    index($0, start) { found = 1 }
    found && /^```$/ && inside { exit }
    inside { print }
    found && /^```bash$/ { inside = 1 }
  ' "${GUIDE}"
}

file_mode() {
  stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"
}

# The guide uses sudo; everything here belongs to the current user.
mkdir "${WORKSPACE}/bin"
printf '#!/bin/sh\nexec "$@"\n' >"${WORKSPACE}/bin/sudo"
if ! command -v sha256sum >/dev/null 2>&1; then
  printf '#!/bin/sh\nexec shasum -a 256 "$@"\n' >"${WORKSPACE}/bin/sha256sum"
fi
chmod 0700 "${WORKSPACE}"/bin/*
export PATH="${WORKSPACE}/bin:${PATH}"

prepare="$(documented_block '**Create a fresh backup folder.**')"
backup="$(documented_block '## Back up the database')"
restore="$(documented_block '## Restore the database in a separate location')"
[[ "${prepare}" == *RECOVERY_ID=* && "${backup}" == *sha256sum* && "${restore}" == *RESTORE_DB_DIR=* ]] \
  || fail "the command blocks in ${GUIDE} were not found"

# A process that ends without closing the database leaves the last row in the -wal file.
mkdir "${WORKSPACE}/live" "${WORKSPACE}/backups" "${WORKSPACE}/restores"
export DB_PATH_ON_HOST="${WORKSPACE}/live/3rr.db"
{
  python3 -I - "${DB_PATH_ON_HOST}" <<'EOF' || true
import os, signal, sqlite3, sys
db = sqlite3.connect(sys.argv[1], isolation_level=None)
db.execute("PRAGMA journal_mode = WAL")
db.execute("CREATE TABLE servers (name TEXT)")
db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
db.execute("INSERT INTO servers VALUES ('only in the log')")
os.kill(os.getpid(), signal.SIGKILL)
EOF
} 2>/dev/null
[[ -s "${DB_PATH_ON_HOST}-wal" ]] || fail "the test database has no write-ahead log"

export BACKUP_ROOT="${WORKSPACE}/backups" RESTORE_ROOT="${WORKSPACE}/restores"
eval "${prepare}"
(eval "${backup}") >/dev/null || fail "the documented backup commands failed"
eval "${restore}" >/dev/null || fail "the documented restore commands failed"

[[ "$(file_mode "${BACKUP_DIR}")" == 700 ]] || fail "the backup folder is not private"
[[ "$(file_mode "${BACKUP_DIR}/control-plane/3rr.db")" == 600 ]] || fail "the backup is not private"
[[ "$(file_mode "${RESTORE_DB_DIR}/3rr.db")" == 600 ]] || fail "the restored database is not private"
restored="$(
  python3 -I - "${RESTORE_DB_DIR}/3rr.db" <<'EOF'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
print(db.execute("PRAGMA integrity_check").fetchone()[0])
print(db.execute("SELECT name FROM servers").fetchone()[0])
EOF
)"
[[ "${restored}" == $'ok\nonly in the log' ]] || fail "the restored database lost the last change"

# A copy that leaves a file out must not pass as a backup.
cat >"${WORKSPACE}/bin/install" <<'EOF'
#!/bin/sh
for last; do :; done
case "$last" in *-wal) exit 0 ;; esac
exec /usr/bin/install "$@"
EOF
chmod 0700 "${WORKSPACE}/bin/install"
BACKUP_DIR="${WORKSPACE}/backups/incomplete"
mkdir "${BACKUP_DIR}"
if (eval "${backup}") >/dev/null 2>&1; then fail "an incomplete backup passed its check"; fi

printf 'Documented database backup and restore passed.\n'
