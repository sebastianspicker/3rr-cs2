# Environment variables

Store deployment values in untracked environment files or a secret manager.
The committed examples show the supported names and defaults and contain only
placeholder credentials.

## Control plane

| Variable                     | Required       | Default                       | Notes                                                            |
| ---------------------------- | -------------- | ----------------------------- | ---------------------------------------------------------------- |
| `NODE_ENV`                   | No             | Development behavior          | Set to `production` for production checks and cookie defaults    |
| `PORT`                       | No             | `3000`                        | HTTP listen port                                                 |
| `DB_PATH`                    | No             | `/home/container/data/3rr.db` | Local development can fall back to `./data/3rr.db` when unset    |
| `SESSION_SECRET`             | Production     | Temporary development value   | Production requires a strong value of at least 32 characters     |
| `REDIS_URL`                  | Production     | Unset                         | Redis storage for sessions and rate limits                       |
| `TRUST_PROXY`                | Behind a proxy | `false`                       | `true` (one proxy), a hop count, or proxy addresses/networks     |
| `SESSION_COOKIE_SECURE`      | No             | `true` in production          | When true, signing in needs HTTPS, and `TRUST_PROXY` for a proxy |
| `SESSION_COOKIE_SAMESITE`    | No             | `strict`                      | `strict`, `lax`, or `none`                                       |
| `SESSION_COOKIE_NAME`        | No             | `3rr.sid`                     | Letters, digits, `_`, `.` and `-`                                |
| `SESSION_MAX_AGE_MS`         | No             | `86400000`                    | Session lifetime without activity; at most 30 days               |
| `RCON_SECRET_KEY`            | Production     | Unset                         | 32-byte base64 or hex key for stored RCON passwords              |
| `RCON_SECRET_KEY_PREVIOUS`   | No             | Unset                         | Old key, while changing `RCON_SECRET_KEY`                        |
| `RCON_COMMAND_TIMEOUT_MS`    | No             | `2000`                        | Per-command timeout                                              |
| `RCON_TOTAL_DEADLINE_MS`     | No             | `12000`                       | Total budget for one RCON-backed HTTP action                     |
| `RCON_MAX_QUEUED_PER_SERVER` | No             | `32`                          | Waiting ordinary commands allowed per server                     |
| `RCON_MAX_QUEUED_GLOBAL`     | No             | `256`                         | Waiting ordinary commands allowed across all servers             |
| `RCON_STARTUP_CONCURRENCY`   | No             | `4`                           | Concurrent startup connection workers                            |
| `HEALTHCHECK_VERBOSE`        | No             | `false`                       | Shows server addresses to anyone; trusted networks only          |
| `LOG_LEVEL`                  | No             | `info`                        | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`  |

The [Compose example](../../deploy/compose/control-plane.compose.yaml) passes these settings
and the first-administrator ones below to the panel. It sets `PORT` and `DB_PATH` itself and
leaves out `SESSION_COOKIE_SECURE`, so its cookies always need HTTPS.

An empty value counts as unset. A malformed number, `TRUST_PROXY`, or cookie setting
stops startup with an error that names the variable. A sign-in ends after 30 days even
when the session stays in use.

In production, the `DB_PATH` parent directory must be owned by the panel user
or root and must not be group- or world-writable. The database must be a regular
single-link file owned by the panel user or root. A new database is created with
mode `0600`, and an existing one that group or others can access is changed to
`0600` at startup. Symlinked and hard-linked database files are rejected.

When `RCON_SECRET_KEY` is configured, stored RCON passwords use the `enc:v1`
format. Production requires this key: 64 hexadecimal characters or 32 bytes as
base64, for example from `openssl rand -hex 32`. To change it, follow the
[runbook](../../control-plane/docs/RUNBOOK.md#change-the-rcon-encryption-key).

The control-plane Compose example also requires `REDIS_PASSWORD`. Redis is
started with it, and the default `REDIS_URL` is
`redis://:${REDIS_PASSWORD}@redis:6379`. Use a URL-safe value such as the output
of `openssl rand -hex 32`. The panel itself reads only `REDIS_URL`.

First-administrator variables apply only to an empty database:

| Variable                    | Required         | Default | Notes                                                 |
| --------------------------- | ---------------- | ------- | ----------------------------------------------------- |
| `ALLOW_DEFAULT_CREDENTIALS` | No               | `false` | Must be `true` to permit first-administrator creation |
| `DEFAULT_USERNAME`          | During bootstrap | Empty   | Initial administrator username                        |
| `DEFAULT_PASSWORD`          | During bootstrap | Empty   | Initial password; 12 characters to 72 bytes           |

After the administrator exists, remove `DEFAULT_USERNAME` and
`DEFAULT_PASSWORD` and set `ALLOW_DEFAULT_CREDENTIALS=false`.

`PANEL_BIND_ADDRESS` is read by
`deploy/compose/control-plane.compose.yaml`, not by the Node process. It
defaults to `127.0.0.1`.

## RCON execution budgets

At startup, the control plane requires each optional `RCON_*` execution setting
above to be a positive integer no greater than `2147483647`. Durations are in
milliseconds. The total deadline covers time in the queue, reconnection, and
command execution. The per-command timeout cannot exceed the
time left in that deadline. Queue limits count waiting commands, excluding the
active command and the single reserved, coalesced heartbeat slot.

Successful results from `hostname`, `status`, `sv_visiblemaxplayers`, and
`users` are reused for five seconds. An explicit refresh skips cached results
but waits for an identical request already in progress. Commands that change
state and changes to the RCON connection clear cached results. State-changing
commands are never retried automatically.

When a connection attempt fails, commands for that server fail at once for the
next 5 seconds, or 5 minutes if the server rejected the password, because game
servers can ban an address after repeated wrong passwords. **Reconnect** and a
new password skip this pause. In the background, the panel tries an unreachable
server again after 30 to 60 seconds, and a rejected password after 5 minutes.

## CS2 runtime and server bootstrap

| Variable                | Required | Default                  | Notes                                                                |
| ----------------------- | -------- | ------------------------ | -------------------------------------------------------------------- |
| `CS2_INSTALL_DIR`       | No       | Startup script directory | Root containing `game/cs2.sh` and `game/csgo`                        |
| `CS2_HOSTNAME`          | No       | Wrapper: unset           | Server name without `"`, `\` and control characters                  |
| `CS2_MAP`               | No       | `de_dust2`               | Initial map: letters, digits, `_`, `.`, `/` and `-`                  |
| `CS2_PORT`              | No       | `27015`                  | TCP and UDP port, 1 through 65535                                    |
| `CS2_RCON_BIND_ADDRESS` | Yes      | none                     | Compose only: host address for the published RCON TCP port (not UDP) |
| `CS2_MAXPLAYERS`        | No       | `16`                     | Player limit, 1 through 64                                           |
| `CS2_GSLT`              | No       | Empty                    | Game Server Login Token                                              |
| `CS2_CFG_FILE`          | No       | `server.cfg`             | CFG executed before the secret CFG; a warning if it is missing       |
| `RCON_PASSWORD`         | Yes      | None; startup fails      | Written to the owner-only secret CFG                                 |
| `CSS_ADMINS_FILE`       | No       | Unset                    | CounterStrikeSharp admin file to link; the Compose example sets it   |
| `CSS_GROUPS_FILE`       | No       | Unset                    | CounterStrikeSharp group file to link; the Compose example sets it   |
| `CS2_CFG_BUNDLE_DIR`    | No       | Unset                    | Directory of the shipped CFG files; the Compose example sets it      |
| `CS2_IMAGE`             | Yes      | none                     | Compose only: image reference ending in a SHA-256 digest             |
| `CS2_DATA_VOLUME`       | No       | See below                | Compose only: volume name, needed for a second server                |

`RCON_PASSWORD` and `CS2_GSLT` may contain only printable ASCII characters other
than `"` and `\`; the wrapper exits instead of altering them. In `server.env`, keep the
single quotes around them: without quotes, Compose replaces `$name` and cuts the value at
` #`. The output of `openssl rand -hex 32` needs no care. The startup wrapper
removes `CS2_GSLT` and `RCON_PASSWORD` from the environment before executing the
server.

The server Compose example needs `CS2_IMAGE` for every command, including `config` and
`stop`, so set it in `server.env`. The game files live in the volume
`compose_cs2-runtime-data`, or the one named by `CS2_DATA_VOLUME`, at
`/home/steam/cs2-dedicated`. [Provision a CS2 server](../workflows/provision-server.md)
shows how to install CS2 there and how to give the container's user the bootstrap files.
The wrapper exits when CS2 or one of these files is missing or not readable.

The Compose example has no default for the RCON TCP bind address: RCON sends
its password in plain text, and Docker-published ports bypass host firewall
INPUT rules. Set `CS2_RCON_BIND_ADDRESS` to a private address of this host that the
panel can reach, and firewall the port so only the panel's host can connect. Use
`0.0.0.0` only when another firewall restricts the port.

Do not use `127.0.0.1`, even when panel and server share a host. The panel refuses
`localhost`, loopback (`127.0.0.0/8`, `::1`), link-local (`169.254.0.0/16`, `fe80::/10`),
unspecified (`0.0.0.0/8`, `::`) and IPv6 unique-local (`fc00::/7`) server addresses, also
when a host name resolves to one.

## Host updater

The updater takes these keys from the environment and from `3rr-update.conf`; a value in
the file wins. The `CONFIG_FILE` environment variable names another configuration file,
like `--config`.

| Key                      | Default                   | Purpose                                |
| ------------------------ | ------------------------- | -------------------------------------- |
| `LOCKDIR`                | `/run/3rr-update.lock`    | Lock directory; see the updater README |
| `LOGFILE`                | `/var/lib/3rr/update.log` | Root-owned update log                  |
| `CS2_DIR`                | `/home/steam/cs2`         | CS2 installation directory             |
| `SERVICE_NAME`           | `cs2.service`             | systemd unit to stop and start         |
| `STEAMCMD`               | `/usr/games/steamcmd`     | SteamCMD executable                    |
| `CS2_APP_ID`             | `730`                     | Steam application ID                   |
| `REQUIRED_SPACE`         | `30000000`                | Required free space in KB (~30 GB)     |
| `MAX_ATTEMPTS`           | `5`                       | Service, build query, update attempts  |
| `SLEEP_SECS`             | `5`                       | Delay between retries                  |
| `STEAMCMD_TIMEOUT_SECS`  | `1800`                    | Timeout for each SteamCMD invocation   |
| `SYSTEMCTL_TIMEOUT_SECS` | `90`                      | Timeout for each systemctl invocation  |
| `LOG_LEVEL`              | `normal`                  | `normal`, or `quiet` for problems only |
| `DRY_RUN`                | `0`                       | `1` checks without applying an update  |

The updater rejects unknown keys, duplicate active keys, malformed lines, and
empty values for safety-critical settings. `ALLOW_NONROOT`, `NO_SLEEP`, and
`THREERR_TEST_MODE` are test-only environment variables and cannot be set in the
configuration file. `ALLOW_NONROOT` has no effect for root, and `NO_SLEEP` is
honoured only with `THREERR_TEST_MODE=1`.

Each `systemctl` start, stop, and status check runs under GNU
`timeout --foreground` with a ten-second kill grace period. If you change the
SteamCMD or service timing settings, recalculate the systemd unit timeout as
described in the host updater README.
