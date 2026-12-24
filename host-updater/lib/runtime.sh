# shellcheck shell=bash
# shellcheck disable=SC2034 # State is shared with the other updater libraries.
# Runtime validation, logging, and cleanup helpers for 3rr-update.

# Where log lines go. 3rr-update.sh points this at a copy of its own stdout, so that
# messages are not lost while the output of a command is redirected.
LOG_FD=1

emit_log() {
    local level msg
    level="INFO"
    case "$*" in
        *ERROR*) level="ERROR" ;;
        *WARNING*) level="WARN" ;;
    esac
    msg="[$(date +"%Y-%m-%d %H:%M:%S")] [$level] $*"

    # Always emit to stdout for journald/cron capture; best-effort append to logfile.
    # A reader that went away, as in "| head", must not end the run.
    printf '%s\n' "$msg" 1>&"$LOG_FD" 2> /dev/null || true
    if [ "$LOGFILE_READY" -eq 1 ]; then
        printf '%s\n' "$msg" >> "$LOGFILE" 2> /dev/null || true
    fi
}

log() {
    if [ "$LOG_LEVEL" = "quiet" ]; then
        case "$*" in
            *ERROR* | *WARNING*) ;;
            *) return 0 ;;
        esac
    fi
    emit_log "$@"
}

# Logs stdin, one entry per line: log_multiline "prefix" < file. With "all" as second
# argument the quiet level drops nothing. One awk for the block, because this runs
# while the server is down.
log_multiline() {
    local every target
    every=0
    if [ "$LOG_LEVEL" != "quiet" ] || [ "${2:-}" = "all" ]; then
        every=1
    fi
    target=""
    if [ "$LOGFILE_READY" -eq 1 ]; then
        target="$LOGFILE"
    fi
    LINE_TIME="$(date +"%Y-%m-%d %H:%M:%S")" LINE_PREFIX="${1:-}" LINE_TARGET="$target" \
        awk -v every="$every" '
            {
                level = "INFO"
                if ($0 ~ /ERROR|Error!/) level = "ERROR"
                else if ($0 ~ /WARNING/) level = "WARN"
                if (!every && level == "INFO") next
                line = "[" ENVIRON["LINE_TIME"] "] [" level "] " ENVIRON["LINE_PREFIX"] $0
                if (ENVIRON["LINE_TARGET"] != "") print line >> (ENVIRON["LINE_TARGET"])
                print line
            }
        ' 1>&"$LOG_FD" 2> /dev/null || true
}

warn_removed_config_keys() {
    local key
    for key in $REMOVED_CONFIG_KEYS; do
        log "WARNING: Config key $key is no longer supported and was ignored."
    done
}

is_root_user() {
    [ "${EUID:-$(id -u)}" -eq 0 ]
}

require_root() {
    if is_root_user; then
        # ALLOW_NONROOT only permits a non-root run; it never changes how root runs.
        if [ "$ALLOW_NONROOT" = "1" ]; then
            log "WARNING: ALLOW_NONROOT is ignored when running as root; SteamCMD runs as 'steam'."
        fi
        return 0
    fi

    if [ "$ALLOW_NONROOT" = "1" ]; then
        return 0
    fi

    log "ERROR: This script must run as root. Use: sudo $0"
    exit 1
}

# Ensure the 'steam' user exists when we need to run commands as that user.
require_steam_user() {
    if ! is_root_user && [ "$ALLOW_NONROOT" = "1" ]; then
        return 0
    fi
    if ! id -u steam > /dev/null 2>&1; then
        exit_with_error "User 'steam' does not exist. Create it before running the updater as root."
    fi
    resolve_steam_home
}

# Set STEAM_HOME from the account database so SteamCMD never inherits root's HOME.
resolve_steam_home() {
    local entry home
    require_cmd getent
    entry="$(getent passwd steam 2> /dev/null || true)"
    if [ -z "$entry" ]; then
        exit_with_error "User 'steam' not found in the account database (getent passwd steam)."
    fi
    home="$(printf '%s\n' "$entry" | awk -F: 'NR == 1 { print $6; exit }')"
    if [ -z "$home" ] || [[ "$home" != /* ]]; then
        exit_with_error "User 'steam' has no usable home directory in the account database (got '${home}')."
    fi
    if [ ! -d "$home" ]; then
        exit_with_error "Home directory of user 'steam' does not exist: $home"
    fi
    STEAM_HOME="$home"
}

require_cmd() {
    local cmd
    cmd="$1"
    command -v "$cmd" > /dev/null 2>&1 || exit_with_error "Missing required command: $cmd"
}

require_gnu_timeout() {
    local version
    version="$(timeout --version 2> /dev/null | awk 'NR == 1 { print; exit }')"
    if [[ "$version" != *"GNU coreutils"* ]]; then
        exit_with_error "GNU coreutils timeout is required; 'timeout --version' did not identify GNU coreutils."
    fi
}

# Call after require_root so validation failures can use exit_with_error.
validate_lockdir_config() {
    require_absolute_path LOCKDIR "$LOCKDIR"
    if [[ "$LOCKDIR" =~ ^/+$ ]]; then
        exit_with_error "LOCKDIR must not be root (/). Use a subdirectory, e.g. /run/3rr-update.lock"
    fi
    if [[ "$LOCKDIR" == *".."* ]]; then
        exit_with_error "LOCKDIR must not contain '..': $LOCKDIR"
    fi
    if [ -L "$LOCKDIR" ]; then
        exit_with_error "LOCKDIR must not be a symlink. Use a real directory: $LOCKDIR"
    fi
    if [ -e "$LOCKDIR" ] && [ ! -d "$LOCKDIR" ]; then
        exit_with_error "Lock path exists but is not a directory (stale file?). Remove it: $LOCKDIR"
    fi
    # The systemd unit has its own /tmp, so a lock there would not stop a manual run.
    if is_root_user && [[ "$LOCKDIR" =~ ^(/private)?(/var)?/+tmp/ ]]; then
        exit_with_error "LOCKDIR must not be below /tmp or /var/tmp: $LOCKDIR"
    fi
    if [ ! -d "$(dirname "$LOCKDIR")" ]; then
        exit_with_error "The parent directory of LOCKDIR does not exist: $LOCKDIR"
    fi
    # The lock guard and the restore marker lie beside the lock, so nobody else may write there.
    require_secure_path "$(dirname "$LOCKDIR")" "Parent directory of LOCKDIR"
    require_secure_ancestors "$LOCKDIR" "Lock directory"
}

require_absolute_path() {
    if [[ "$2" != /* ]]; then
        exit_with_error "$1 must be an absolute path. Current: $2"
    fi
}

# Decimal without leading zeros and short enough for shell arithmetic: "08" is an
# invalid octal number, and a value that overflows would pass every comparison.
is_plain_number() {
    [[ "$1" =~ ^(0|[1-9][0-9]{0,11})$ ]]
}

validate_numeric_timing_config() {
    if ! is_plain_number "$REQUIRED_SPACE"; then
        exit_with_error "REQUIRED_SPACE must be a non-negative integer (KB). Current: $REQUIRED_SPACE"
    fi
    if ! is_plain_number "$MAX_ATTEMPTS" || [ "$MAX_ATTEMPTS" -lt 1 ]; then
        exit_with_error "MAX_ATTEMPTS must be a positive integer. Current: $MAX_ATTEMPTS"
    fi
    if ! is_plain_number "$SLEEP_SECS"; then
        exit_with_error "SLEEP_SECS must be a non-negative integer. Current: $SLEEP_SECS"
    fi
    if [ "$SLEEP_SECS" -gt 3600 ]; then
        exit_with_error "SLEEP_SECS must be at most 3600 (1 hour). Current: $SLEEP_SECS"
    fi
    if ! is_plain_number "$STEAMCMD_TIMEOUT_SECS" || [ "$STEAMCMD_TIMEOUT_SECS" -lt 1 ]; then
        exit_with_error "STEAMCMD_TIMEOUT_SECS must be a positive integer. Current: $STEAMCMD_TIMEOUT_SECS"
    fi
    if [ "$STEAMCMD_TIMEOUT_SECS" -gt 86400 ]; then
        exit_with_error "STEAMCMD_TIMEOUT_SECS must be at most 86400 (24 hours). Current: $STEAMCMD_TIMEOUT_SECS"
    fi
    if ! is_plain_number "$SYSTEMCTL_TIMEOUT_SECS" || [ "$SYSTEMCTL_TIMEOUT_SECS" -lt 1 ]; then
        exit_with_error "SYSTEMCTL_TIMEOUT_SECS must be a positive integer. Current: $SYSTEMCTL_TIMEOUT_SECS"
    fi
    if [ "$SYSTEMCTL_TIMEOUT_SECS" -gt 3600 ]; then
        exit_with_error "SYSTEMCTL_TIMEOUT_SECS must be at most 3600 (1 hour). Current: $SYSTEMCTL_TIMEOUT_SECS"
    fi
    if [ "$MAX_ATTEMPTS" -gt 100 ]; then
        exit_with_error "MAX_ATTEMPTS must be at most 100. Current: $MAX_ATTEMPTS"
    fi
    if ! is_plain_number "${CS2_APP_ID:-}"; then
        exit_with_error "CS2_APP_ID must be a numeric app id (e.g. 730). Current: $CS2_APP_ID"
    fi
}

validate_mode_config() {
    case "${LOG_LEVEL:-}" in
        quiet | normal) ;;
        *) exit_with_error "LOG_LEVEL must be one of: quiet, normal. Current: $LOG_LEVEL" ;;
    esac
    if ! [[ "${ALLOW_NONROOT:-}" =~ ^[01]$ ]]; then
        exit_with_error "ALLOW_NONROOT must be 0 or 1. Current: $ALLOW_NONROOT"
    fi
    if ! [[ "${NO_SLEEP:-}" =~ ^[01]$ ]]; then
        exit_with_error "NO_SLEEP must be 0 or 1. Current: $NO_SLEEP"
    fi
    if ! [[ "${THREERR_TEST_MODE:-}" =~ ^[01]$ ]]; then
        exit_with_error "THREERR_TEST_MODE must be 0 or 1. Current: $THREERR_TEST_MODE"
    fi
    if [ "$NO_SLEEP" = "1" ] && [ "$THREERR_TEST_MODE" != "1" ]; then
        log "WARNING: NO_SLEEP is ignored unless THREERR_TEST_MODE=1 (test use only)."
    fi
    if ! [[ "${DRY_RUN:-}" =~ ^[01]$ ]]; then
        exit_with_error "DRY_RUN must be 0 or 1. Current: $DRY_RUN"
    fi
}

validate_logfile_config() {
    require_absolute_path LOGFILE "$LOGFILE"
    if [[ "$LOGFILE" =~ ^/+$ ]]; then
        exit_with_error "LOGFILE must not be root (/). Use a file path, e.g. /var/lib/3rr/update.log"
    fi
    if [[ "$LOGFILE" == *".."* ]]; then
        exit_with_error "LOGFILE must not contain '..': $LOGFILE"
    fi
    if [ -L "$LOGFILE" ]; then
        exit_with_error "LOGFILE must not be a symlink: $LOGFILE"
    fi
    if [ -e "$LOGFILE" ] && [ ! -f "$LOGFILE" ]; then
        exit_with_error "LOGFILE must be a regular file path: $LOGFILE"
    fi
}

validate_runtime_path_config() {
    require_absolute_path CS2_DIR "${CS2_DIR:-}"
    require_absolute_path STEAMCMD "${STEAMCMD:-}"
    if [[ "${CS2_DIR:-}" == *".."* ]]; then
        exit_with_error "CS2_DIR must not contain '..': $CS2_DIR"
    fi
    if [ -z "${SERVICE_NAME:-}" ]; then
        exit_with_error "SERVICE_NAME must not be empty."
    fi
    # systemd unit names: alphanumeric, dot, hyphen, underscore, @. The first character
    # must not make systemctl read the name as an option.
    if ! [[ "${SERVICE_NAME}" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$ ]]; then
        exit_with_error "SERVICE_NAME must start with a letter or digit and contain only [a-zA-Z0-9_.@-]. Current: $SERVICE_NAME"
    fi
    if [[ "${STEAMCMD:-}" == *".."* ]]; then
        exit_with_error "STEAMCMD must not contain '..': $STEAMCMD"
    fi
}

# Validate numeric config and LOCKDIR; call after require_root so we can exit_with_error.
validate_config() {
    validate_lockdir_config
    validate_numeric_timing_config
    validate_mode_config
    validate_logfile_config
    validate_runtime_path_config
}

path_mode() {
    local path mode
    path="$1"
    mode=$(stat -c '%a' "$path" 2> /dev/null || true)
    if [ -n "$mode" ]; then
        printf '%s' "$mode"
        return 0
    fi
    mode=$(stat -f '%Mp%Lp' "$path" 2> /dev/null || true)
    printf '%s' "$mode"
}

path_owner_uid() {
    local path owner
    path="$1"
    owner=""
    owner=$(stat -c '%u' "$path" 2> /dev/null || true)
    if [ -n "$owner" ]; then
        printf '%s' "$owner"
        return 0
    fi
    owner=$(stat -f '%u' "$path" 2> /dev/null || true)
    if [ -n "$owner" ]; then
        printf '%s' "$owner"
        return 0
    fi
    printf ''
}

path_mtime() {
    local path mtime
    path="$1"
    mtime=$(stat -c '%Y' "$path" 2> /dev/null || true)
    if [ -n "$mtime" ]; then
        printf '%s' "$mtime"
        return 0
    fi
    mtime=$(stat -f '%m' "$path" 2> /dev/null || true)
    printf '%s' "$mtime"
}

# Root must not act on files that another account can change.
require_secure_path() {
    local path kind owner_uid current_uid mode mode_value
    path="$1"
    kind="$2"
    current_uid="${EUID:-$(id -u)}"

    if [ -L "$path" ]; then
        exit_with_error "$kind must not be a symlink: $path"
    fi
    owner_uid="$(path_owner_uid "$path")"
    if [ -z "$owner_uid" ] || [ "$owner_uid" != "$current_uid" ]; then
        exit_with_error "$kind must be owned by uid $current_uid: $path"
    fi
    mode="$(path_mode "$path")"
    if ! [[ "$mode" =~ ^[0-7]+$ ]]; then
        exit_with_error "Failed to inspect permissions for $kind: $path"
    fi
    mode_value=$((0$mode))
    if [ "$((mode_value & 0022))" -ne 0 ]; then
        exit_with_error "$kind must not be group- or world-writable: $path"
    fi
}

require_secure_ancestors() {
    local child kind ancestor owner_uid child_owner_uid current_uid mode mode_value
    child="$1"
    kind="$2"
    ancestor=$(dirname "$child")
    current_uid="${EUID:-$(id -u)}"

    while [ "$ancestor" != "$child" ]; do
        if [ -L "$ancestor" ]; then
            exit_with_error "$kind ancestor must not be a symlink: $ancestor"
        fi
        owner_uid="$(path_owner_uid "$ancestor")"
        if [ -z "$owner_uid" ] || { [ "$owner_uid" != "0" ] && [ "$owner_uid" != "$current_uid" ]; }; then
            exit_with_error "$kind ancestor must be owned by root or uid $current_uid: $ancestor"
        fi
        mode="$(path_mode "$ancestor")"
        if ! [[ "$mode" =~ ^[0-7]+$ ]]; then
            exit_with_error "Failed to inspect permissions for $kind ancestor: $ancestor"
        fi
        mode_value=$((0$mode))
        if [ "$((mode_value & 0022))" -ne 0 ]; then
            if [ "$((mode_value & 01000))" -eq 0 ]; then
                exit_with_error "$kind ancestor must not be group- or world-writable: $ancestor"
            fi
            child_owner_uid="$(path_owner_uid "$child")"
            if [ ! -e "$child" ]; then
                : # Created later without following links; a foreign owner is refused then.
            elif [ -z "$child_owner_uid" ] || { [ "$child_owner_uid" != "0" ] && [ "$child_owner_uid" != "$current_uid" ]; }; then
                exit_with_error "Sticky $kind ancestor does not protect its child: $ancestor"
            fi
        fi
        child="$ancestor"
        ancestor=$(dirname "$child")
    done
}

# The config file names the service that root stops and the paths that root writes.
# Sets CONFIG_FILE to the checked path without symlinks.
require_trusted_config_file() {
    local dir
    if [ -L "$CONFIG_FILE" ]; then
        exit_with_error "Config file must not be a symlink: $CONFIG_FILE"
    fi
    dir="$(cd "$(dirname "$CONFIG_FILE")" 2> /dev/null && pwd -P)" \
        || exit_with_error "Config file directory is not accessible: $CONFIG_FILE"
    CONFIG_FILE="${dir%/}/$(basename "$CONFIG_FILE")"
    require_secure_path "$CONFIG_FILE" "Config file"
    require_secure_ancestors "$CONFIG_FILE" "Config file"
}

ensure_logfile_writable() {
    local logdir parent
    logdir=$(dirname "$LOGFILE")
    if [ ! -d "$logdir" ]; then
        parent=$(dirname "$logdir")
        if [ ! -d "$parent" ]; then
            exit_with_error "Log directory parent does not exist: $parent"
        fi
        require_secure_path "$parent" "Log directory parent"
        require_secure_ancestors "$parent" "Log path"
        mkdir "$logdir" || exit_with_error "Failed to create log directory: $logdir"
        chmod 0750 "$logdir" || exit_with_error "Failed to secure log directory: $logdir"
    fi
    require_secure_path "$logdir" "Log directory"
    require_secure_ancestors "$logdir" "Log path"

    if [ ! -e "$LOGFILE" ]; then
        (umask 027 && set -o noclobber && : > "$LOGFILE") 2> /dev/null \
            || exit_with_error "Failed to create log file safely: $LOGFILE"
        chmod 0640 "$LOGFILE" || exit_with_error "Failed to secure log file: $LOGFILE"
    fi
    if [ ! -f "$LOGFILE" ]; then
        exit_with_error "LOGFILE must be a regular file path: $LOGFILE"
    fi
    require_secure_path "$LOGFILE" "Log file"

    : >> "$LOGFILE" || exit_with_error "Log file is not writable: $LOGFILE"
    LOGFILE_READY=1
}

sleep_s() {
    local secs
    secs="$1"

    # NO_SLEEP is a test aid; production runs always honour the retry delays.
    if [ "$NO_SLEEP" = "1" ] && [ "$THREERR_TEST_MODE" = "1" ]; then
        return 0
    fi

    sleep "$secs"
}

exit_with_error() {
    log "ERROR: $*"
    cleanup
    # The lock is gone now; a second cleanup could touch the marker of another run.
    trap - EXIT
    exit 1
}

# The marker outlives a run that is killed, so the next one knows that the server is
# down because of an update. /run is emptied at boot, when systemd starts the unit.
restore_marker_path() {
    printf '%s.%s.restore' "${LOCKDIR%/}" "$SERVICE_NAME"
}

write_restore_marker() {
    local marker
    marker="$(restore_marker_path)"
    rm -f "$marker" 2> /dev/null || true
    # Set first: a signal during the write must not leave a marker behind.
    RESTORE_MARKER_SET=1
    (set -o noclobber && printf '%s\n' "$SERVICE_NAME" > "$marker") 2> /dev/null \
        || exit_with_error "Failed to write $marker; not stopping $SERVICE_NAME without it."
}

remove_restore_marker() {
    rm -f "$(restore_marker_path)" 2> /dev/null || true
    RESTORE_MARKER_SET=0
}

restore_service_if_needed() {
    if [ "$SERVICE_STOPPED_BY_UPDATER" -ne 1 ]; then
        # Started, but the run ended before it was confirmed. If it runs, systemd looks
        # after it from here; a marker would undo a later deliberate stop.
        if [ "$RESTORE_MARKER_SET" -eq 1 ] \
            && run_systemctl_with_timeout is-active --quiet "$SERVICE_NAME"; then
            remove_restore_marker
        fi
        return 0
    fi

    # Clear first so repeated EXIT/signal cleanup cannot start the service twice.
    SERVICE_STOPPED_BY_UPDATER=0
    log "Restoring $SERVICE_NAME before updater exit..."
    if ! command -v systemctl > /dev/null 2>&1; then
        log "ERROR: Cannot restore $SERVICE_NAME because systemctl is unavailable."
        return 1
    fi
    if retry_systemctl start && wait_for_service_active && service_keeps_running; then
        remove_restore_marker
        log "$SERVICE_NAME restoration confirmed active."
        return 0
    fi

    log "ERROR: Failed to restore $SERVICE_NAME before updater exit. The next run tries again; remove $(restore_marker_path) if it shall stay stopped."
    return 1
}

# The output of an interrupted SteamCMD call explains the interruption; keep it.
remove_steamcmd_output() {
    if [ -n "$TMP_STEAMCMD_OUTPUT" ] && [ -f "$TMP_STEAMCMD_OUTPUT" ]; then
        if [ "$STEAMCMD_OUTPUT_PENDING" -eq 1 ]; then
            log_multiline "steamcmd: " < "$TMP_STEAMCMD_OUTPUT"
        fi
        rm -f "$TMP_STEAMCMD_OUTPUT"
        TMP_STEAMCMD_OUTPUT=""
    fi
}

remove_lock_metadata() {
    if [ -n "$LOCK_PID_TMP" ] && [ -f "$LOCK_PID_TMP" ]; then
        rm -f "$LOCK_PID_TMP" 2> /dev/null || true
        LOCK_PID_TMP=""
    fi
    if [ -n "$LOCK_PID_FILE" ] && [ -f "$LOCK_PID_FILE" ]; then
        rm -f "$LOCK_PID_FILE" 2> /dev/null || true
        LOCK_PID_FILE=""
    fi
    if [ -n "$LOCK_META_FILE" ] && [ -f "$LOCK_META_FILE" ]; then
        rm -f "$LOCK_META_FILE" 2> /dev/null || true
        LOCK_META_FILE=""
    fi
}

release_cleanup_lock() {
    # Remove only the lock directory created by this process, and never follow a symlink.
    if [ "$CLEANUP_ENABLED" -eq 1 ] && [ -d "$LOCKDIR" ] && [ ! -L "$LOCKDIR" ]; then
        if rmdir "$LOCKDIR" 2> /dev/null; then
            log "Lock removed."
        else
            log "WARNING: Could not remove lock directory (non-empty?). Remove manually if needed: $LOCKDIR"
        fi
        CLEANUP_ENABLED=0
    fi
}

cleanup() {
    # From here on a signal must not cut the restoration short, nor end a sleep that
    # Ctrl-C reaches directly. Every call is time-limited.
    trap '' INT TERM HUP
    if [ "$CLEANUP_RUNNING" -eq 1 ]; then
        return 0
    fi
    CLEANUP_RUNNING=1

    # Restore availability before releasing the single-updater lock.
    stop_steamcmd
    restore_service_if_needed || true
    remove_steamcmd_output
    remove_lock_metadata
    release_cleanup_lock
    CLEANUP_RUNNING=0
}

handle_signal() {
    trap '' INT TERM HUP
    log "WARNING: Received $1; stopping updater safely."
    cleanup
    trap - EXIT
    exit "$2"
}
