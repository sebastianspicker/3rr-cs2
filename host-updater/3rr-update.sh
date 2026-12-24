#!/bin/bash
# 3RR updater: applies dedicated-server updates and restores the service lifecycle.
#
# The updater compares local and remote build IDs before it stops the configured
# service. It serializes runs with an atomic lock, bounds SteamCMD execution,
# runs SteamCMD as the 'steam' account, and restores the service after failures.
#
# Usage:
#   Run as root (e.g., via cron) so no sudo prompts are needed.
#   Settings belong in 3rr-update.conf or the environment; see README.md.
#   For testing only: ALLOW_NONROOT=1 (non-root users only), THREERR_TEST_MODE=1 with
#   NO_SLEEP=1 (skip sleep between retries).

set -euo pipefail

# Cron can provide a minimal PATH; keep common locations available.
PATH="${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}:/usr/games"
export PATH

# Version (match CHANGELOG)
VERSION="1.9.0-alpha.1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Parse arguments (before loading config so --dry-run/--config can be set)
DRY_RUN="${DRY_RUN:-0}"
CLI_DRY_RUN_SET=0
STATUS_ONLY=0
CONFIG_FILE="${CONFIG_FILE:-}"
# An explicitly requested config file (CLI or environment) must exist.
CONFIG_EXPLICIT=0
if [ -n "$CONFIG_FILE" ]; then
    CONFIG_EXPLICIT=1
fi
while [ $# -gt 0 ]; do
    arg="$1"
    case "$arg" in
        -h | --help)
            echo "Usage: $0 [OPTIONS]"
            echo ""
            echo "Updates the CS2 dedicated server via SteamCMD and restarts the"
            echo "service when an update is available. Run as root (e.g. via cron)."
            echo ""
            echo "Options:"
            echo "  -h, --help           Show this help and exit"
            echo "  -v, --version        Show version and exit"
            echo "  --dry-run            Check for updates only; never stops, updates or starts"
            echo "                         the service"
            echo "  --status             Print whether an update is available, then exit."
            echo "                         Takes no lock and never touches the service; it still"
            echo "                         writes to the log and asks SteamCMD, so it needs root."
            echo "                         Exit 0 = up to date, 10 = update available,"
            echo "                         any other non-zero = error or unknown"
            echo "  --config=FILE, -c    Load config from FILE (default: 3rr-update.conf"
            echo "                         next to the script, optional). An explicit FILE"
            echo "                         must exist and be readable, or the run fails."
            echo ""
            echo "Configuration (via config file or environment variables):"
            echo "  CS2_DIR              CS2 install directory       [/home/steam/cs2]"
            echo "  SERVICE_NAME         Systemd unit name           [cs2.service]"
            echo "  STEAMCMD             SteamCMD binary path        [/usr/games/steamcmd]"
            echo "  LOGFILE              Root-owned log file path    [/var/lib/3rr/update.log]"
            echo "  REQUIRED_SPACE       Min free disk space in KB   [30000000 (~30 GB)]"
            echo "  MAX_ATTEMPTS         Attempts for stop/start/query/update [5]"
            echo "  SLEEP_SECS           Seconds between retries     [5]"
            echo "  STEAMCMD_TIMEOUT_SECS Max seconds per SteamCMD run [1800]"
            echo "  SYSTEMCTL_TIMEOUT_SECS Max seconds per systemctl call [90]"
            echo "  CS2_APP_ID           Steam app to update         [730]"
            echo "  LOCKDIR              Lock directory              [/run/3rr-update.lock]"
            echo "  LOG_LEVEL            normal, or quiet: warnings, errors, the output"
            echo "                         of failed SteamCMD calls and --status [normal]"
            echo "  DRY_RUN              1 does the same as --dry-run [0]"
            echo ""
            echo "Examples:"
            echo "  sudo $0                     # check and apply updates"
            echo "  sudo $0 --dry-run           # check only, do not update"
            echo "  sudo $0 --status            # print update status and exit"
            echo "  sudo $0 --config=/etc/3rr-update.conf"
            echo ""
            echo "Timer:   deploy/systemd/3rr-update.timer"
            echo "See README.md for systemd timer setup."
            exit 0
            ;;
        -v | --version)
            echo "$VERSION"
            exit 0
            ;;
        --dry-run)
            DRY_RUN=1
            CLI_DRY_RUN_SET=1
            shift
            ;;
        --status)
            STATUS_ONLY=1
            shift
            ;;
        -c)
            if [ $# -lt 2 ]; then
                echo "ERROR: -c requires an argument. Use -c /path/to/config" >&2
                exit 1
            fi
            CONFIG_EXPLICIT=1
            CONFIG_FILE="$2"
            shift 2
            ;;
        -c=*)
            CONFIG_EXPLICIT=1
            CONFIG_FILE="${arg#-c=}"
            shift
            ;;
        -c*)
            CONFIG_EXPLICIT=1
            CONFIG_FILE="${arg#-c}"
            shift
            ;;
        --config=*)
            CONFIG_EXPLICIT=1
            CONFIG_FILE="${arg#--config=}"
            shift
            ;;
        --config)
            if [ $# -lt 2 ]; then
                echo "ERROR: --config requires an argument. Use --config=/path/to/config" >&2
                exit 1
            fi
            CONFIG_EXPLICIT=1
            CONFIG_FILE="$2"
            shift 2
            ;;
        -*)
            echo "ERROR: Unknown option: $arg" >&2
            exit 1
            ;;
        *)
            echo "ERROR: Unexpected positional argument: $arg" >&2
            exit 1
            ;;
    esac
done

#### Configuration ####
LOCKDIR="${LOCKDIR:-/run/3rr-update.lock}"
LOGFILE="${LOGFILE:-/var/lib/3rr/update.log}"
CS2_DIR="${CS2_DIR:-/home/steam/cs2}"
SERVICE_NAME="${SERVICE_NAME:-cs2.service}"
STEAMCMD="${STEAMCMD:-/usr/games/steamcmd}"
CS2_APP_ID="${CS2_APP_ID:-730}"
REQUIRED_SPACE="${REQUIRED_SPACE:-30000000}" # in KB (~30 GB)
MAX_ATTEMPTS="${MAX_ATTEMPTS:-5}"
SLEEP_SECS="${SLEEP_SECS:-5}"
STEAMCMD_TIMEOUT_SECS="${STEAMCMD_TIMEOUT_SECS:-1800}"
SYSTEMCTL_TIMEOUT_SECS="${SYSTEMCTL_TIMEOUT_SECS:-90}"

# Testing helpers (environment only, not config keys). ALLOW_NONROOT=1 lets a
# non-root user run the script (SteamCMD then runs as that user); it has no effect
# when running as root. NO_SLEEP=1 skips retry delays and is honoured only
# together with THREERR_TEST_MODE=1.
ALLOW_NONROOT="${ALLOW_NONROOT:-0}"
NO_SLEEP="${NO_SLEEP:-0}"
THREERR_TEST_MODE="${THREERR_TEST_MODE:-0}"
# quiet = only ERROR/WARNING; normal = all
LOG_LEVEL="${LOG_LEVEL:-normal}"
# Single source of truth for operator config-file keys and trimming.
CONFIG_AND_TRIM_VARS="LOCKDIR LOGFILE CS2_DIR SERVICE_NAME STEAMCMD CS2_APP_ID REQUIRED_SPACE MAX_ATTEMPTS SLEEP_SECS STEAMCMD_TIMEOUT_SECS SYSTEMCTL_TIMEOUT_SECS LOG_LEVEL DRY_RUN"
CRITICAL_CONFIG_VARS="LOCKDIR LOGFILE CS2_DIR SERVICE_NAME STEAMCMD CS2_APP_ID REQUIRED_SPACE MAX_ATTEMPTS SLEEP_SECS STEAMCMD_TIMEOUT_SECS SYSTEMCTL_TIMEOUT_SECS"
# Keep old keys visible to operators after feature removal. Warning is safer
# than silently ignoring a config file copied from an older deployment.
REMOVED_CONFIG_VARS="NOTIFY_WEBHOOK_URL NOTIFY_PLAYERS_MESSAGE RCON_CLI RCON_HOST RCON_PORT RCON_PASSWORD"
REMOVED_CONFIG_KEYS=""
CONFIG_FILE_KEYS=""

# shellcheck source=lib/config.sh
source "$SCRIPT_DIR/lib/config.sh"
# shellcheck source=lib/runtime.sh
source "$SCRIPT_DIR/lib/runtime.sh"
# shellcheck source=lib/locking.sh
source "$SCRIPT_DIR/lib/locking.sh"
# shellcheck source=lib/operations.sh
source "$SCRIPT_DIR/lib/operations.sh"

#### Internal state ####
CLEANUP_ENABLED=0
TMP_STEAMCMD_OUTPUT=""
STEAMCMD_OUTPUT_PENDING=0
STEAMCMD_PID=""
STEAMCMD_STARTING=0
STEAM_COMMAND=()
LOCK_PID_FILE=""
LOCK_PID_TMP=""
LOCK_META_FILE=""
LOGFILE_READY=0
SERVICE_STATE=""
SERVICE_STOPPED_BY_UPDATER=0
RESTORE_MARKER_SET=0
STEAM_HOME=""
REMOTE_BUILDID=""
CLEANUP_RUNNING=0

# Log lines keep reaching stdout while a command's output goes to a file.
exec 3>&1
LOG_FD=3

trap cleanup EXIT
trap 'handle_signal INT 130' INT
trap 'handle_signal TERM 143' TERM
trap 'handle_signal HUP 129' HUP
# A closed pipe is handled where the log is written. A handler instead of "ignore", so
# that child processes keep the default.
trap ':' PIPE

apply_defaults

# Optional config file (same variable names as env); overrides defaults
if [ "$CONFIG_EXPLICIT" = "1" ] && [ -z "$CONFIG_FILE" ]; then
    echo "ERROR: --config requires a non-empty path." >&2
    exit 1
fi
if [ -z "$CONFIG_FILE" ]; then
    CONFIG_FILE="$SCRIPT_DIR/3rr-update.conf"
fi
if [ "$CONFIG_FILE" = "-" ]; then
    echo "ERROR: CONFIG_FILE must not be '-' (stdin)." >&2
    exit 1
fi
if [ -n "$CONFIG_FILE" ] && [[ "$CONFIG_FILE" == -* ]]; then
    echo "ERROR: CONFIG_FILE must not look like an option: $CONFIG_FILE" >&2
    exit 1
fi
if [ -n "$CONFIG_FILE" ] && [[ "$CONFIG_FILE" == *".."* ]]; then
    echo "ERROR: CONFIG_FILE must not contain '..': $CONFIG_FILE" >&2
    exit 1
fi
if [ -n "$CONFIG_FILE" ] && [ -e "$CONFIG_FILE" ] && [ ! -f "$CONFIG_FILE" ]; then
    echo "ERROR: CONFIG_FILE must be a regular file: $CONFIG_FILE" >&2
    exit 1
fi
if [ "$CONFIG_EXPLICIT" = "1" ]; then
    if [ ! -e "$CONFIG_FILE" ]; then
        echo "ERROR: CONFIG_FILE does not exist: $CONFIG_FILE" >&2
        exit 1
    fi
    if [ ! -r "$CONFIG_FILE" ]; then
        echo "ERROR: CONFIG_FILE is not readable: $CONFIG_FILE" >&2
        exit 1
    fi
fi
# A dangling link would otherwise be skipped like a missing file.
if [ -e "$CONFIG_FILE" ] || [ -L "$CONFIG_FILE" ]; then
    require_trusted_config_file
    load_config_file "$CONFIG_FILE"
    apply_defaults
fi

trim_config_vars
apply_defaults
detect_removed_env_config_keys

# CLI flags must have highest precedence over config file values.
if [ "$CLI_DRY_RUN_SET" = "1" ]; then
    DRY_RUN=1
fi

#### Main Execution Flow ####
require_root
require_steam_user
validate_config
ensure_logfile_writable
warn_removed_config_keys
if is_root_user; then
    # util-linux
    require_cmd runuser
    require_cmd setsid
    require_cmd flock
fi
require_cmd awk
require_cmd df
require_cmd ps
require_cmd timeout
require_gnu_timeout

if [ ! -x "$STEAMCMD" ]; then
    exit_with_error "SteamCMD not found or not executable at '$STEAMCMD'. Install it (apt install steamcmd) or set STEAMCMD=/path/to/steamcmd in your config."
fi

if [ ! -d "$CS2_DIR" ]; then
    exit_with_error "CS2 installation directory not found: $CS2_DIR. Set CS2_DIR in your config if CS2 is installed elsewhere."
fi

finish() {
    log "=== Update process completed (${2:+$2, }$(($(date +%s) - UPDATE_START_TIME))s) ==="
    exit "$1"
}

UPDATE_START_TIME=$(date +%s)
log "=== Update process initiated ==="
# Before anything is stopped: a full disk must not cost a restart.
TMP_STEAMCMD_OUTPUT=$(mktemp "${TMPDIR:-/tmp}/cs2_steamcmd.XXXXXX") || exit_with_error "Failed to create a temporary file."

QUERY_ATTEMPTS=1
if [ "$STATUS_ONLY" != "1" ]; then
    QUERY_ATTEMPTS="$MAX_ATTEMPTS"
    require_known_service
    init_lock
    adopt_interrupted_run
fi

BUILDID_BEFORE=$(read_buildid)
log "Detected buildid before update: ${BUILDID_BEFORE:-unknown}"

get_remote_buildid "$QUERY_ATTEMPTS"
log "Detected remote buildid: ${REMOTE_BUILDID:-unknown}"
UPDATE_STATE=$(determine_update_state "$BUILDID_BEFORE" "$REMOTE_BUILDID")

if [ "$STATUS_ONLY" = "1" ]; then
    # The result is the point of this mode, so it appears at every log level.
    case "$UPDATE_STATE" in
        up-to-date)
            emit_log "Status: up-to-date (buildid $BUILDID_BEFORE)"
            finish 0 "status only"
            ;;
        update-required)
            emit_log "Status: update available (local $BUILDID_BEFORE, remote $REMOTE_BUILDID)"
            finish 10 "status only"
            ;;
        *)
            emit_log "Status: unknown (local ${BUILDID_BEFORE:-unknown}, remote ${REMOTE_BUILDID:-unknown})"
            finish 1 "status only"
            ;;
    esac
fi

case "$UPDATE_STATE" in
    up-to-date)
        log "No update required (local buildid matches remote)."
        if [ "$SERVICE_STOPPED_BY_UPDATER" = "1" ]; then
            start_service
        fi
        finish 0
        ;;
    update-required)
        log "Update required (local buildid differs from remote)."
        ;;
    *)
        log "ERROR: Cannot tell whether an update is needed (local build ${BUILDID_BEFORE:-unknown}, public build ${REMOTE_BUILDID:-unknown}); leaving the service as it is."
        finish 1
        ;;
esac

# Only a run that will update needs the space; --status and up-to-date runs exited above.
check_space

if [ "$DRY_RUN" = "1" ]; then
    log "Dry run: skipping service stop, SteamCMD update, and service start."
    finish 0 "dry run"
fi

stop_service
run_update

BUILDID_AFTER=$(read_buildid)
log "Detected buildid after update: ${BUILDID_AFTER:-unknown}"

# Only restore what an updater run stopped; a service that was already stopped on
# purpose stays stopped.
if [ "$SERVICE_STOPPED_BY_UPDATER" = "1" ]; then
    start_service
else
    log "$SERVICE_NAME was not running before the update; leaving it stopped."
fi

POST_UPDATE_STATE=$(determine_post_update_state "$BUILDID_BEFORE" "$REMOTE_BUILDID" "$BUILDID_AFTER")
if [ "$POST_UPDATE_STATE" = "update-failed" ] && [ -n "$BUILDID_AFTER" ]; then
    # Another build may have been published while this one was downloading. Without an
    # answer, the build that was asked for still counts.
    REQUESTED_BUILDID="$REMOTE_BUILDID"
    get_remote_buildid 1
    REMOTE_BUILDID="${REMOTE_BUILDID:-$REQUESTED_BUILDID}"
    POST_UPDATE_STATE=$(determine_post_update_state "$BUILDID_BEFORE" "$REMOTE_BUILDID" "$BUILDID_AFTER")
fi

case "$POST_UPDATE_STATE" in
    update-applied)
        log "Update applied successfully (before $BUILDID_BEFORE, after $BUILDID_AFTER, remote ${REMOTE_BUILDID:-unknown})."
        finish 0
        ;;
    no-change-after-update)
        log "ERROR: SteamCMD exited successfully but buildid did not change after the update attempt (still $BUILDID_AFTER)."
        finish 1
        ;;
    *)
        log "ERROR: Update attempt did not converge to the expected build (before $BUILDID_BEFORE, after ${BUILDID_AFTER:-unknown}, remote ${REMOTE_BUILDID:-unknown})."
        finish 1
        ;;
esac
