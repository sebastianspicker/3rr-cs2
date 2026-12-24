# 3RR Host Updater

The host updater compares the installed Counter-Strike 2 build with the current
public build, then stops the server only when an update is available. It runs on
a Linux host where systemd manages CS2 and SteamCMD is installed locally.

When migrating from `cs2-auto-update.timer`, disable that timer before enabling
`3rr-update.timer`. Never run both timers for the same server.

If SteamCMD cannot determine the current public build, the updater exits with a
non-zero status and leaves the server running.

## Capabilities

- Compares local and public build IDs through SteamCMD.
- Leaves the server running when the public build ID is unavailable.
- Retries each service stop, service start and status check, the build query, and
  the SteamCMD update step, up to `MAX_ATTEMPTS` times with `SLEEP_SECS` between
  attempts. `--status` asks once.
  A SteamCMD timeout is not retried, and a service start is never repeated as
  part of the SteamCMD retry.
- Limits the duration of SteamCMD and systemd calls, and attempts to restore the
  service after a failure or interruption, including one that ended an earlier run.
- Confirms that the service is active, and still runs as the same process 15
  seconds later, before reporting success.
- Removes stale lock directories for dead processes while preserving locks that
  may still belong to a running process.
- Checks free disk space before updating.
- Logs to a root-owned file under `/var/lib/3rr` and to standard output for
  journald or cron.

## Update decision flow

1. Load and validate the configuration.
2. Check that systemd knows the service, then create an atomic lock directory so
   only one updater can run at a time (`--status` skips both). If an earlier run
   left the service stopped, this run starts it again.
3. Read the local CS2 appmanifest build ID.
4. Ask SteamCMD for the remote public-branch build ID.
5. Exit without changing the service when the build is up to date or when the
   public build is unknown. Only when an update is needed, check free space,
   then exit for `--dry-run`.
6. Stop the service only when local and remote build IDs are known and different.
7. Run `steamcmd +app_update` (retried up to `MAX_ATTEMPTS` times on failure),
   read the new local build ID, restart the service
   if this run stopped it, and confirm that it stays active. If the installed build
   is newer than the one asked for, ask for the public build once more.

The updater only restores service state that it changed itself. A service that
was already stopped (for example, on purpose) is never started, including on
up-to-date runs and after an update. This also covers a service that crashed into
the `failed` state before the run.

Before it stops the service, the updater writes the service name to
`/run/3rr-update.lock.cs2.service.restore` (`LOCKDIR`, the service name, `.restore`). It
removes the file once the service is confirmed active. A run that is killed, or cannot
start the service, leaves the file, and the next run logs a warning and starts the
service. Remove the file if the server shall stay stopped. `/run` is emptied at boot.

After a `kill -9`, SteamCMD may still run in a session of its own. Check with
`pgrep -u steam -a steamcmd` and let it end before you start the updater again.

Ctrl-C, `TERM` and `HUP` end a running SteamCMD call first and then restore the
service. The restoration itself ignores further signals; only `KILL` ends it.

`--dry-run` never stops, updates, or starts the service and never modifies the CS2
installation. It still takes the lock, appends to the log, and renews SteamCMD's
app-info cache for the build check.

Before each build check the updater removes `appcache/appinfo.vdf` from the `steam`
account's Steam directory, because SteamCMD may otherwise report an old build.
SteamCMD writes the file again.

## Lock

The lock is the directory `/run/3rr-update.lock` (`LOCKDIR`), which only root can
create. The updater writes its PID to a temporary file inside the lock directory
and renames it, so the PID file is never partial. Recovery rules:

- A PID file naming a dead process is stale and is removed.
- A PID file naming a live process is trusted only if the recorded process start
  time and script path still match, which guards against PID reuse. Otherwise the
  updater stops and asks for manual cleanup.
- A lock directory with no PID file that is older than 60 seconds (a crash
  between `mkdir` and the PID rename) is stale and is recovered. A younger one
  may belong to a run that is still starting, so the updater stops.

While a run takes or recovers the lock, it holds `flock` on
`/run/3rr-update.lock.guard`, so two runs that start together cannot both take over
the same stale lock.

Recovery removes only the updater's own `pid`, `meta`, and `pid.tmp.*` files and
then the directory with `rmdir`. A lock directory with any other content is left
for manual cleanup.

## Status check and exit codes

`--status` does not take the lock and never starts, stops, or updates the service,
so it is safe to run while an update is in progress (the result may then be stale).
It needs root, writes to the log, and starts SteamCMD to ask for the public build.
For monitoring, use it instead of `DRY_RUN=1`, which exits `0` when an update is
waiting. Its exit status is:

| Exit status | Meaning                                        |
| ----------- | ---------------------------------------------- |
| `0`         | Up to date                                     |
| `10`        | Update available                               |
| other       | Error, or the local or public build is unknown |

Without `--status`, exit status `0` means the run succeeded or another updater is
already running, and a non-zero status means an error.

## Installation

Run the following commands from the repository root:

```bash
cd host-updater
sudo install -d /opt/3rr/apps/maintain/updater
sudo install -m 0755 3rr-update.sh /opt/3rr/apps/maintain/updater/3rr-update.sh
sudo install -d /opt/3rr/apps/maintain/updater/lib
sudo install -m 0644 lib/*.sh /opt/3rr/apps/maintain/updater/lib/
if ! sudo test -e /opt/3rr/apps/maintain/updater/3rr-update.conf; then
  sudo install -m 0600 3rr-update.conf.example /opt/3rr/apps/maintain/updater/3rr-update.conf
fi
sudo nano /opt/3rr/apps/maintain/updater/3rr-update.conf
sudo install -m 0644 ../deploy/systemd/3rr-update.service /etc/systemd/system/
sudo install -m 0644 ../deploy/systemd/3rr-update.timer /etc/systemd/system/
sudo install -m 0644 ../deploy/logrotate/3rr-update /etc/logrotate.d/3rr-update
sudo systemctl daemon-reload
```

The systemd unit expects the complete updater at
`/opt/3rr/apps/maintain/updater/`. Install the script, every file in `lib/`, and
the configuration there. Before enabling the timer, run:

```bash
sudo /opt/3rr/apps/maintain/updater/3rr-update.sh \
  --config=/opt/3rr/apps/maintain/updater/3rr-update.conf \
  --dry-run
sudo /opt/3rr/apps/maintain/updater/3rr-update.sh \
  --config=/opt/3rr/apps/maintain/updater/3rr-update.conf
sudo systemctl enable --now 3rr-update.timer
```

The dry run also checks that systemd knows `SERVICE_NAME`. Monitor the CS2 service
and updater log while the second command runs. Enable the timer only after the dry
run and supervised update both succeed.

A failed run ends with a non-zero status, so the unit goes to `failed`. To be told
about it, uncomment `OnFailure=` in the unit and name a unit of your own that sends
the message. The updater appends to its log; the logrotate file keeps six months.

## Configuration

The configuration file accepts only the documented `KEY=value` settings. The
updater rejects unknown keys, duplicate active keys, empty values for
safety-critical settings, malformed non-comment lines, and unterminated quoted
values. Removed legacy keys produce a warning and are otherwise ignored, which
makes them visible during migration without preventing an update.

A configuration file passed with `--config=PATH` or `-c PATH` must exist and be
readable. An empty path, a missing file, or an unreadable file stops the run with
an error and a non-zero exit status. Without `--config`, the optional
`3rr-update.conf` next to the script is used when present, and defaults apply
otherwise.

The file decides which service root stops, so it must be a regular file that is
owned by root and not group- or world-writable, below directories for which the same
holds. A symlink is refused. `LOGFILE`, `LOCKDIR`, `CS2_DIR`, and `STEAMCMD` must be
absolute paths. `LOCKDIR` must not be below `/tmp`: the systemd unit has its own
`/tmp`, so a manual run would not see its lock. Its parent directory must not be
writable by others either, so `/run/lock` is refused where everyone may write there.

Environment variables with the same names set a value too; the file wins. `CONFIG_FILE`
names another configuration file, like `--config`.

`LOG_LEVEL=quiet` keeps warnings, errors, the last 50 lines of a failed SteamCMD
call, and the result line of `--status`.

`REQUIRED_SPACE` (in KB) defaults to `30000000` (about 30 GB), which is enough
for a CS2 update with `validate`. Lower it only if you know the install fits.

`MAX_ATTEMPTS` and `SLEEP_SECS` control every retried step: the state query,
`systemctl stop` and `start`, the post-start `is-active` checks, the build query, and
the SteamCMD update. A SteamCMD call that ran into its timeout is not repeated.

Calls are time-limited:

- Each SteamCMD call is limited by `STEAMCMD_TIMEOUT_SECS` (default: `1800`).
- Each `systemctl stop`, `start`, `show`, and `is-active` call is limited by
  `SYSTEMCTL_TIMEOUT_SECS` (default: `90`).

Both use GNU `timeout` with `--kill-after=10`; the `systemctl` calls also use
`--foreground`. SteamCMD runs without it so that a timeout also stops the SteamCMD
binary that `steamcmd.sh` starts. If one of its processes is still running after that,
the updater waits ten seconds and kills it before it starts the server.

Before stopping the server, the updater reads its `ActiveState`. Unless the state is
`inactive`, `failed`, or still `deactivating` after the retries without a restart waiting,
the updater starts the server again afterwards; this includes a server that systemd is restarting and a state
query that timed out.

The example systemd unit sets `TimeoutStartSec=420min`. Recalculate it whenever
`STEAMCMD_TIMEOUT_SECS`, `SYSTEMCTL_TIMEOUT_SECS`, `MAX_ATTEMPTS`, or
`SLEEP_SECS` changes. Use the following conservative upper bound. It includes
every build query and update attempt, the query after an update, all service calls, a
start whose status checks fail, the cleanup attempt to restore the service, the
ten seconds before and after a kill, the retry delays, up to 30 seconds for the lock,
and the 15 seconds in which the service must stay up:

```text
(1 + 2 * MAX_ATTEMPTS) * (STEAMCMD_TIMEOUT_SECS + 20)
+ (5 + 6 * MAX_ATTEMPTS) * (SYSTEMCTL_TIMEOUT_SECS + 10)
+ (8 * (MAX_ATTEMPTS - 1) + 1) * SLEEP_SECS
+ 30 + SERVICE_SETTLE_SECS
```

With the defaults, this is 23,730 seconds (395 minutes 30 seconds), leaving 24
minutes 30 seconds before the unit timeout. A run only comes near it when every call
hangs. `TimeoutStopSec=30min` gives systemd time to end SteamCMD, finish one
in-progress systemctl timeout, and make a full attempt to restart and check the
service. Calculate that recovery limit with:

```text
20 + (4 + 2 * MAX_ATTEMPTS) * (SYSTEMCTL_TIMEOUT_SECS + 10)
+ 2 * (MAX_ATTEMPTS - 1) * SLEEP_SECS
+ SERVICE_SETTLE_SECS
```

With the defaults, this is 1,475 seconds (24 minutes 35 seconds). The systemd deadlines
take precedence over the updater's internal timeouts.

When run as root, the configured log directory and existing log file must be
root-owned and must not be group- or world-writable. Keep `LOGFILE` outside the
`steam` account's writable home directory.

The default log is `/var/lib/3rr/update.log`, not a directory under `/var/log`.
On Ubuntu, `/var/log` is `root:syslog` with mode `0775`, and the ancestor check rejects
group-writable directories. `/var/lib` is `root:root` `0755`, so the updater can
create `/var/lib/3rr` (mode `0750`) itself. Setting `LOGFILE` below `/var/log`
works only on hosts where `/var/log` is not group- or world-writable.

`ALLOW_NONROOT`, `NO_SLEEP`, and `THREERR_TEST_MODE` are test-only environment
variables. Do not add them to the configuration file or to the systemd unit.

- `ALLOW_NONROOT=1` lets a non-root user run the whole script, with SteamCMD
  running as that user. It has no effect when the script runs as root: SteamCMD
  always runs as `steam`, and the updater logs a warning.
- `NO_SLEEP=1` skips retry delays only when `THREERR_TEST_MODE=1` is also set.
  Without it, `NO_SLEEP` is ignored with a warning.

SteamCMD runs as the `steam` account with that account's `HOME`, `USER`, and
`LOGNAME`. The updater reads the home directory from `getent passwd steam` and
stops with an error if the account or its home directory is missing, so SteamCMD
cannot write `~/.steam` into root's home when started by systemd. It gets a session of
its own (`setsid`), so the `steam` account cannot reach the terminal of a supervised run.

## systemd hardening

`deploy/systemd/3rr-update.service` sets `PrivateTmp`, `ProtectSystem=full`,
`ProtectKernelTunables`, `ProtectKernelModules`, `ProtectControlGroups`,
`RestrictRealtime`, `RestrictSUIDSGID`, `LockPersonality`, and `NoNewPrivileges`.
`ProtectSystem=full` makes only `/usr`, `/boot`, `/efi`, and `/etc` read-only, so
the log in `/var/lib/3rr`, the lock in `/run`, and the CS2 install directory stay
writable. This hardening has not been verified on a real systemd host. Run the
supervised update from the installation steps and check `journalctl -u
3rr-update.service` before relying on the timer.

## Requirements

- Linux host with systemd
- CS2 installed under a service account named `steam`
- SteamCMD available on the host
- GNU coreutils `timeout` (the updater validates `timeout --version`)
- `runuser`, `setsid`, and `flock` (part of util-linux)
- `getent` (part of glibc; used to find the `steam` home directory)

## Development checks

Run the updater checks from `host-updater/`:

```bash
make ci
```

The updater has no web interface and does not require the control plane. Run the
repository-wide checks from the repository root when preparing a release.
