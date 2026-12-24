# shellcheck shell=bash
# shellcheck disable=SC2034 # State is shared with the other updater libraries.
# Disk, SteamCMD, and systemd operations for 3rr-update.

check_space() {
    local avail
    avail=$(df -Pk "$CS2_DIR" 2> /dev/null | awk 'NR==2 {print $4}')
    if [ -z "$avail" ]; then
        exit_with_error "Failed to determine free disk space for: $CS2_DIR"
    fi
    avail="${avail//[[:space:]]/}"
    if ! [[ "$avail" =~ ^[0-9]+$ ]]; then
        exit_with_error "Invalid disk space value from df: $avail"
    fi
    if [ "$avail" -lt "$REQUIRED_SPACE" ]; then
        exit_with_error "Not enough free disk space ($avail KB available, $REQUIRED_SPACE KB required)."
    fi
    log "Disk space check passed ($avail KB available)."
}

# Sets STEAM_COMMAND to the given command, run as the 'steam' account when we are root.
steam_command() {
    if is_root_user; then
        [ -n "$STEAM_HOME" ] || resolve_steam_home
        # Give SteamCMD the steam account's environment; runuser -u keeps the
        # caller's HOME/USER, so root's home would otherwise receive ~/.steam.
        STEAM_COMMAND=(runuser -u steam -- env "HOME=$STEAM_HOME" USER=steam LOGNAME=steam "$@")
        return 0
    fi

    # Non-root test run (ALLOW_NONROOT=1): run SteamCMD as the current user.
    if [ "$ALLOW_NONROOT" = "1" ]; then
        STEAM_COMMAND=("$@")
        return 0
    fi

    exit_with_error "Must run as root or set ALLOW_NONROOT=1 (cannot run as 'steam' user)."
}

# run_steamcmd ARGS...: writes all output to TMP_STEAMCMD_OUTPUT, returns its status.
run_steamcmd() {
    local ret
    local -a limit
    steam_command "$STEAMCMD" "$@"
    # No --foreground: steamcmd.sh runs the real binary as a child, and only the
    # process-group signal of plain timeout reaches it. timeout runs as root, so it may
    # signal the steam account's processes.
    limit=(timeout --kill-after=10 "$STEAMCMD_TIMEOUT_SECS")
    if is_root_user; then
        # A session of its own: the steam account must not reach root's terminal.
        limit=(setsid --wait "${limit[@]}")
    fi

    # In the background, because bash runs a trap only after a foreground command ended.
    ret=0
    STEAMCMD_OUTPUT_PENDING=1
    STEAMCMD_STARTING=1
    "${limit[@]}" "${STEAM_COMMAND[@]}" < /dev/null > "$TMP_STEAMCMD_OUTPUT" 2>&1 3>&- &
    STEAMCMD_PID=$!
    STEAMCMD_STARTING=0
    wait "$STEAMCMD_PID" || ret=$?
    if steamcmd_timed_out "$ret"; then
        end_process_group "$STEAMCMD_PID"
    fi
    STEAMCMD_PID=""
    return "$ret"
}

steamcmd_timed_out() {
    [ "$1" -eq 124 ] || [ "$1" -eq 137 ]
}

# Ends a SteamCMD call that a signal interrupted. Its files must be settled before the
# server starts again.
stop_steamcmd() {
    local pid
    pid="$STEAMCMD_PID"
    if [ -z "$pid" ] && [ "$STEAMCMD_STARTING" -eq 1 ]; then
        # The signal came between the start and the line that notes the PID.
        pid="$(jobs -p | tail -n 1)"
    fi
    [ -n "$pid" ] || return 0
    STEAMCMD_STARTING=0
    STEAMCMD_PID=""
    log "Stopping SteamCMD..."
    # timeout passes the signal on and kills after ten seconds.
    kill -TERM "$pid" 2> /dev/null || true
    while kill -0 "$pid" 2> /dev/null; do
        wait "$pid" 2> /dev/null || true
    done
    end_process_group "$pid"
}

# timeout waits for its direct child only; the SteamCMD binary may outlive it.
end_process_group() {
    local second
    for ((second = 0; second < 10; second++)); do
        kill -0 -- "-$1" 2> /dev/null || return 0
        sleep 1
    done
    log "WARNING: SteamCMD processes did not stop; killing them."
    kill -KILL -- "-$1" 2> /dev/null || true
}

# A failed call is logged at every level; the quiet level keeps its last 50 lines.
log_steamcmd_output() {
    if [ "$1" -ne 0 ] && [ "$LOG_LEVEL" = "quiet" ]; then
        tail -n 50 "$TMP_STEAMCMD_OUTPUT" | log_multiline "steamcmd: " all
    else
        log_multiline "steamcmd: " < "$TMP_STEAMCMD_OUTPUT"
    fi
    STEAMCMD_OUTPUT_PENDING=0
}

run_systemctl_with_timeout() {
    local limit=(timeout --kill-after=10)
    # timeout resets ignored signals for its command. Outside the foreground group,
    # Ctrl-C does not reach the systemctl calls of the cleanup.
    [ "$CLEANUP_RUNNING" -eq 1 ] || limit+=(--foreground)
    "${limit[@]}" "$SYSTEMCTL_TIMEOUT_SECS" systemctl "$@"
}

retry_systemctl() {
    local action
    action="$1"

    local attempt
    for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
        if run_systemctl_with_timeout "$action" "$SERVICE_NAME"; then
            return 0
        fi
        if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
            log "Attempt ${attempt}/${MAX_ATTEMPTS}: systemctl $action failed, retrying in ${SLEEP_SECS}s..."
            sleep_s "$SLEEP_SECS"
        fi
    done

    return 1
}

wait_for_service_active() {
    local attempt

    for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
        if run_systemctl_with_timeout is-active --quiet "$SERVICE_NAME"; then
            return 0
        fi
        if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
            log "Attempt ${attempt}/${MAX_ATTEMPTS}: $SERVICE_NAME is not active after start, retrying in ${SLEEP_SECS}s..."
            sleep_s "$SLEEP_SECS"
        fi
    done

    return 1
}

# systemd reports a unit as active as soon as its process runs. Look again after a
# while: a server that crashed or was restarted by then did not come back.
SERVICE_SETTLE_SECS=15

service_process() {
    run_systemctl_with_timeout show -p MainPID -p NRestarts "$SERVICE_NAME" 2> /dev/null || true
}

service_keeps_running() {
    local before after
    before="$(service_process)"
    sleep_s "$SERVICE_SETTLE_SECS"
    after="$(service_process)"
    if ! run_systemctl_with_timeout is-active --quiet "$SERVICE_NAME" \
        || { [ -n "$before" ] && [ -n "$after" ] && [ "$before" != "$after" ]; }; then
        log "ERROR: $SERVICE_NAME stopped or restarted within ${SERVICE_SETTLE_SECS}s of its start."
        return 1
    fi
}

# A misspelled name would otherwise show up only when an update stops the service.
require_known_service() {
    local state
    require_cmd systemctl
    state="$(run_systemctl_with_timeout show -p LoadState --value "$SERVICE_NAME" 2> /dev/null)" || state=""
    if [ "$state" != "loaded" ]; then
        exit_with_error "systemd does not know $SERVICE_NAME (LoadState: ${state:-no answer}). Check SERVICE_NAME."
    fi
}

# Sets SERVICE_STATE. A unit that is being stopped, or a query without an answer, is
# asked again until it settles.
query_service_state() {
    local attempt
    for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
        SERVICE_STATE="$(run_systemctl_with_timeout show -p ActiveState --value "$SERVICE_NAME")" || SERVICE_STATE=""
        case "$SERVICE_STATE" in
            "" | deactivating) ;;
            *) return 0 ;;
        esac
        if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
            sleep_s "$SLEEP_SECS"
        fi
    done
}

# An earlier run that was killed, or could not start the service, left its marker.
adopt_interrupted_run() {
    local marker
    marker="$(restore_marker_path)"
    if [ -L "$marker" ] || [ ! -f "$marker" ]; then
        return 0
    fi
    log "WARNING: An earlier run stopped $SERVICE_NAME and could not confirm that it runs again."
    if [ "$DRY_RUN" = "1" ]; then
        return 0
    fi
    if run_systemctl_with_timeout is-active --quiet "$SERVICE_NAME"; then
        remove_restore_marker
        return 0
    fi
    RESTORE_MARKER_SET=1
    SERVICE_STOPPED_BY_UPDATER=1
}

# "systemctl restart" also passes through "deactivating"; its job tells the difference.
# Without an answer the service must come back, as with the other queries.
restart_is_pending() {
    local jobs unit
    # list-jobs compares names literally and does not add ".service".
    unit="$(run_systemctl_with_timeout show -p Id --value "$SERVICE_NAME" 2> /dev/null)" || return 0
    jobs="$(run_systemctl_with_timeout list-jobs --no-legend "$unit" 2> /dev/null)" || return 0
    [[ "$jobs" =~ [[:space:]](re)?start[[:space:]] ]]
}

stop_service() {
    local stays_stopped
    log "Stopping $SERVICE_NAME..."
    # Only a confirmed stopped state stays stopped; "activating" (auto-restart) or a
    # query without an answer means the service must come back after the update.
    query_service_state
    stays_stopped=0
    case "$SERVICE_STATE" in
        inactive | failed) stays_stopped=1 ;;
        deactivating) restart_is_pending || stays_stopped=1 ;;
    esac
    if [ "$stays_stopped" -eq 0 ]; then
        # Record restoration responsibility before stop: systemctl may change
        # service state even when its command ultimately returns non-zero.
        write_restore_marker
        SERVICE_STOPPED_BY_UPDATER=1
    fi
    retry_systemctl stop || exit_with_error "Failed to stop $SERVICE_NAME after $MAX_ATTEMPTS attempts."
    log "$SERVICE_NAME stopped."
    sleep_s "$SLEEP_SECS"
}

run_update() {
    local attempt update_ret
    # The service is stopped and CS2 has not been started again, so repeating
    # the SteamCMD step is safe. Starting the service is never retried here.
    for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
        log "Running SteamCMD update as 'steam' user (attempt ${attempt}/${MAX_ATTEMPTS})..."
        update_ret=0
        # SteamCMD ignores force_install_dir after login.
        run_steamcmd +force_install_dir "$CS2_DIR" +login anonymous \
            +app_update "$CS2_APP_ID" validate +quit || update_ret=$?
        log "SteamCMD output:"
        log_steamcmd_output "$update_ret"
        if [ "$update_ret" -eq 0 ]; then
            return 0
        fi
        if steamcmd_timed_out "$update_ret"; then
            # A hung SteamCMD would likely hang again; fail fast and restore the service.
            exit_with_error "SteamCMD update timed out after ${STEAMCMD_TIMEOUT_SECS}s."
        fi
        log "WARNING: SteamCMD update attempt ${attempt}/${MAX_ATTEMPTS} failed (exit ${update_ret})."
        if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
            sleep_s "$SLEEP_SECS"
        fi
    done
    exit_with_error "SteamCMD update failed after ${MAX_ATTEMPTS} attempts."
}

read_buildid() {
    local manifest
    manifest="${CS2_DIR%/}/steamapps/appmanifest_${CS2_APP_ID}.acf"

    if [ ! -f "$manifest" ]; then
        printf ''
        return 0
    fi

    # ACF is key/value; trim key and value for robustness (whitespace, format variants).
    # A complete line has a closing quote, so a cut-off number is not taken for a build.
    awk -F'"' '
        { gsub(/^[ \t]+|[ \t]+$/, "", $2); gsub(/^[ \t]+|[ \t]+$/, "", $4) }
        $2 == "buildid" && NF >= 5 && $4 ~ /^[0-9]+$/ { print $4; exit }
    ' "$manifest" 2> /dev/null || log "WARNING: Failed to parse buildid from manifest: $manifest"
}

# Prints the build ID of the public branch in the given app_info output. A build ID
# from a beta branch must not be treated as the deployable public build because that
# could trigger unnecessary service downtime.
parse_public_buildid() {
    awk -F'"' '
        {
            key=$2
            value=$4
            gsub(/^[ \t]+|[ \t]+$/, "", key)
            gsub(/^[ \t]+|[ \t]+$/, "", value)
        }
        key == "branches" && !in_branches {
            branches_depth=depth
            branches_opened=0
            in_branches=1
        }
        in_branches && key == "public" && !in_public {
            public_depth=depth
            public_opened=0
            in_public=1
        }
        in_public && key == "buildid" && NF >= 5 && value ~ /^[0-9]+$/ { print value; exit }
        {
            structure=$0
                gsub(/"[^"]*"/, "", structure)
            opens=gsub(/\{/, "{", structure)
            closes=gsub(/\}/, "}", structure)
            depth += opens - closes
            if (in_branches && opens > 0) branches_opened=1
            if (in_public && opens > 0) public_opened=1
            if (public_opened && depth <= public_depth) in_public=0
            if (branches_opened && depth <= branches_depth) in_branches=0
        }
    ' "$1" 2> /dev/null
}

query_remote_buildid() {
    local ret
    ret=0
    run_steamcmd +login anonymous +app_info_update 1 +app_info_print "$CS2_APP_ID" +quit || ret=$?
    if [ "$ret" -ne 0 ]; then
        log "WARNING: SteamCMD build query failed (exit $ret); output:"
        log_steamcmd_output "$ret"
        return "$ret"
    fi
    STEAMCMD_OUTPUT_PENDING=0
    REMOTE_BUILDID="$(parse_public_buildid "$TMP_STEAMCMD_OUTPUT" || true)"
    [ -n "$REMOTE_BUILDID" ] || log "WARNING: SteamCMD answered without a public build ID."
}

# SteamCMD can answer the build query from an old app-info cache, and an update would be
# missed. It writes the file again; LinuxGSM drops it before this query for the same reason.
drop_app_info_cache() {
    # shellcheck disable=SC2016 # The steam account's own HOME, expanded by its shell.
    steam_command sh -c 'rm -f "$HOME/Steam/appcache/appinfo.vdf" \
        "$HOME/.steam/steam/appcache/appinfo.vdf" \
        "$HOME/.local/share/Steam/appcache/appinfo.vdf"'
    "${STEAM_COMMAND[@]}" || log "WARNING: Could not remove SteamCMD's app-info cache; the build ID may be old."
}

# get_remote_buildid ATTEMPTS: sets REMOTE_BUILDID, empty when the build stays unknown.
# The query changes nothing and the server is still running, so repeating it is free.
get_remote_buildid() {
    local attempt ret
    REMOTE_BUILDID=""
    # Once only: if the first query returns before the data arrives, the next one finds it.
    drop_app_info_cache
    for ((attempt = 1; attempt <= $1; attempt++)); do
        ret=0
        query_remote_buildid || ret=$?
        if [ -n "$REMOTE_BUILDID" ] || steamcmd_timed_out "$ret"; then
            return 0
        fi
        if [ "$attempt" -lt "$1" ]; then
            log "Attempt ${attempt}/$1: build query without a result, retrying in ${SLEEP_SECS}s..."
            sleep_s "$SLEEP_SECS"
        fi
    done
}

determine_update_state() {
    local before remote
    before="$1"
    remote="$2"

    # Downtime is allowed only when both sides of the comparison are known.
    # Unknown remote status is a hard stop so transient SteamCMD/network issues
    # cannot trigger speculative service restarts.
    if [ -n "$before" ] && [ -n "$remote" ]; then
        if [ "$before" = "$remote" ]; then
            printf 'up-to-date'
        else
            printf 'update-required'
        fi
        return 0
    fi

    printf 'unknown-status'
}

determine_post_update_state() {
    local before remote after
    before="$1"
    remote="$2"
    after="$3"

    # SteamCMD can exit 0 without changing the installed build. Treat that as
    # failed convergence, not as a successful update.
    if [ -z "$after" ]; then
        printf 'update-failed'
        return 0
    fi
    if [ "$after" = "$before" ]; then
        printf 'no-change-after-update'
        return 0
    fi
    if [ -n "$remote" ] && [ "$after" != "$remote" ]; then
        printf 'update-failed'
        return 0
    fi

    printf 'update-applied'
}

start_service() {
    log "Starting $SERVICE_NAME..."
    retry_systemctl start || exit_with_error "Failed to start $SERVICE_NAME after $MAX_ATTEMPTS attempts."
    wait_for_service_active || exit_with_error "$SERVICE_NAME start command succeeded but service is not active after $MAX_ATTEMPTS checks."
    # It did start. If it does not stay up, starting it again here would not help; the
    # marker stays, so the next run looks after it.
    SERVICE_STOPPED_BY_UPDATER=0
    if ! service_keeps_running; then
        # Keep the marker even if the service happens to be active at the end of this run.
        RESTORE_MARKER_SET=0
        exit_with_error "$SERVICE_NAME did not stay active. Check its log. If it is down now, the next run starts it again; remove $(restore_marker_path) if it shall stay stopped."
    fi
    remove_restore_marker
    log "$SERVICE_NAME started and active."
}
