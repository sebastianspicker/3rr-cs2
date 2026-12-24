# Changelog

## 2026-12-07

Archived. The repository is no longer maintained; see ARCHIVE.md.

## Unreleased

### Changed

- The `verify` check of a pull request fails when the verification jobs were
  skipped, and the workflows use action versions that run on Node 24.
- `scripts/verify.sh` runs its sections side by side, keeps npm packages that
  match the lockfile (`--fresh` reinstalls them; the full run always does),
  and lists at the end what it left out.
- The panel image builds without a compiler, and the panel can no longer
  change its own code in it.
- The CS2 start script passes `-usercon` and `-maxplayers`, loads the map
  after the settings, and checks the server name, map and CFG name.
- The panel's Compose example refuses to start without `SESSION_SECRET` and
  `RCON_SECRET_KEY`, limits its logs, has no capabilities, waits 20 seconds
  for a clean stop, and pins Redis by digest.
- The CS2 Compose example is a project of its own, `3rr-cs2`, instead of
  sharing one with the panel. Before the first start with the new file, stop
  and remove the old container: `docker stop cs2-runtime`, then `docker rm
cs2-runtime`. The data volume keeps its name. If you started it with `-p` or
  `COMPOSE_PROJECT_NAME`, set `CS2_DATA_VOLUME` to the name of your volume.
- Suggestions, sent commands and player lists need fewer requests, so match
  controls stay available when several people work from one address.
- Questions before an action name the server and its address, and the player
  for a kick. Scramble, practice mode, playout and restoring a round ask first
  as well.
- Panels inside a tab have no frame of their own, messages appear in the lower
  right corner instead of over the header (on phones at the top), and a server's
  page says Connected, Disconnected, Partly observed or Status unavailable.
- The **Match** tab shows every setting as one named row with its values,
  separate from the action buttons. Only a value that was sent gets the dashed
  outline; the overtime length is a choice that goes out with **Overtime On**.
- The servers page shows the stored list at once and loads all numbers with
  one request instead of one per server. A chosen server that is filtered out
  or removed is no longer the target of **Prepare**, times from another day
  show the date, and the player total says "at least" while a server is missing
  from it.
- `capabilities.json` marks modes that need a plugin or a special map
  (`requiresServerSupport`). The map group `mg_oitc`, a copy of `mg_active`,
  is gone. If you installed `server-provided/live.cfg`, copy it again: it no
  longer contains a SourceMod command.
- `GET /api/servers` also returns `map`, `humans`, `bots` and `max_players`
  for each server and waits at most four seconds for one.
- Team names and chat messages with characters that RCON cannot carry are
  refused with the characters named; before, those characters were dropped
  without notice.
- Overtime presets are MR2, MR3 and MR5: `/api/set-overtime` takes the total
  of 4, 6 or 10 rounds. The old values 3, 5 and 6 were read by CS2 as totals;
  3 and 5 are now refused. Turning overtime off needs no round count.
- A sign-in ends after 30 days even when the session stays in use. New
  passwords end at 72 bytes, the part bcrypt reads; existing longer passwords
  keep working.
- `GET` requests may use 45 of the 60 API requests per minute, so status
  updates cannot block match controls. Visits to the login page are limited to
  60 per minute, and its session lasts one hour.
- Settings are read strictly. A malformed `PORT`, `TRUST_PROXY`,
  `SESSION_MAX_AGE_MS` (at most 30 days), `SESSION_COOKIE_SAMESITE` or
  `SESSION_COOKIE_NAME` stops startup with an error that names it; an empty
  value means the default. `TRUST_PROXY` accepts addresses and networks, and
  `10.0.0.0/8` is no longer read as ten proxies.
- Server status, the server list, **Reconnect** and **Add server** say why a
  connection failed: no answer, unknown host name, blocked address, or
  rejected password (`connection_error` in the API). Multicast, reserved and
  private IPv6 addresses are refused before a connection is tried.
- Map catalog follows the December 2026 CS2 pools: Active Duty is Ancient, Anubis, Cache, Dust II, Inferno, Mirage and Nuke, and
  Wingman adds Cobblestone. Server CFGs no longer set names that CS2 does not
  have (build 2000951), such as `mp_radar_showall`, `sv_grenade_trajectory`
  and `sv_occlude_players`.
- The login route carries the same per-instance rate limit as the other routes,
  in addition to the shared login limit.
- Removed all npm dependency overrides. They had started to hold packages on
  versions with known advisories; the compatible updates of all dependencies
  replace them. The Node 26 container patch version stays pinned.
- General CI now runs automatically only for Dependabot-authored PRs; other
  builds and Pages publishing are manually dispatched. Security scanning remains
  automatic. Compose syntax checks use a process-local test password, while
  real deployments continue to require an operator-supplied Redis password.

- **Upgrade notes.** The CS2 runtime Compose example no longer publishes RCON
  on `0.0.0.0` by default: set `CS2_RCON_BIND_ADDRESS` (in `server.env`) to the
  private address the panel uses, or `0.0.0.0` to keep the old behaviour.
  The control-plane Compose example now requires
  `REDIS_PASSWORD` (add it to `panel.env`) and caps Redis at 128 MB. The CS2
  runtime example requires `RCON_PASSWORD`. Everyone signs in again once,
  because sessions now record a fingerprint of the stored password hash.
- Changing a password signs out the user's other sessions.
- Setup loads Workshop maps with `host_workshop_map <id>`, and Check result
  accepts a map reported by its bare name.
- `/api/health` `ready` covers only the panel; one unreachable game server no
  longer makes it unready. Detailed health output is limited to admins.
- The startup wrapper refuses an `RCON_PASSWORD` or `CS2_GSLT` containing `"`,
  `\` or non-printable characters instead of altering it.
- `bootstrap-admins.sh` writes CounterStrikeSharp's admin schema
  (`#`-prefixed groups, SteamID in `identity`) and refuses to overwrite
  existing files without `--force`. `capabilities.json` lists plugin needs
  per CFG (`requiresPlugins`).
- The CS2 runtime example can bind RCON's TCP port to one address
  (`CS2_RCON_BIND_ADDRESS`).
- The server build uses NodeNext module resolution (output is still
  CommonJS). Dependencies were updated, including redis 6, connect-redis 10,
  rate-limit-redis 6 and ejs 7.
- The panel logs a warning at startup when `NODE_ENV` is not `production`.
- Host updater (still a scaffold): `--dry-run` never touches the service, the
  default log and lock moved to `/var/lib/3rr/update.log` and
  `/run/3rr-update.lock`, SteamCMD is retried, and `--status` exits 10 when an
  update is available. Details are in `host-updater/CHANGELOG.md`.

- Redesigned the control-plane interface as a strict VGUI system: raised
  elements can be pressed, sunken elements show what the server reported, and
  dashed outlines show requested values that are not yet true. Barlow Semi
  Condensed and Barlow Condensed replace system fonts (Inter and Syne, which
  were unused, are removed). The olive texture is gone, and gold is limited to
  the commit action and the current selection. Tool tabs moved to the top of
  the server page, with the session steps inside Setup. Routes, IDs,
  `data-*` attributes, and behavior are unchanged.

- Automated test suites are no longer part of the public repository. The
  release gate includes a private test run (see `docs/RELEASING.md`).
- Reorganized the repository around `control-plane`, `host-updater`,
  `server-bootstrap`, and `deploy` without changing the HTTP API,
  environment settings, SQLite v3 schema, `enc:v1` credential format, RCON
  behavior, updater commands and configuration, or installed updater paths.
- The control plane now requires Node 26 (`>=26 <27`) and `better-sqlite3` 13. The container image is pinned to `node:26.12.0-bookworm-slim` by digest.
- RCON code is reached only through `src/integrations/rcon/index.ts`, and its
  SQLite access moved to `src/infrastructure/sqlite`. SQL in the control plane
  now lives only in feature `repository.ts` modules and that directory; the
  architecture check enforces both rules.
- CI runs the verifier's sections as parallel jobs behind one `verify` check.
  `scripts/verify.sh` gained `--only`, `--quick`, and `--help`, needs Bash 4,
  and fails when tracked file modes drift from `scripts/executable-files.txt`.
- The GitHub repository is now `3rr-cs2`; the Pages demo moved to
  <https://sebastianspicker.github.io/3rr-cs2/> and includes a screenshot tour.

### Added

- `dist/src/tools/backupDatabase.js` copies the database while the panel runs.
  The recovery guide checks copies against the original files, and the
  repository checks run its commands.
- The **Users** page edits accounts in place: server access, a new password,
  role and deletion. Deleting a user names the servers that go with them.
- Administrators can grant and remove server access, set a new password and
  change the role of other users through the API.
  `dist/src/tools/resetPassword.js` sets a lost administrator password while
  the panel is stopped.
- Every log line written for a request carries `request_id` (also sent as
  `X-Request-Id`) and, once server access is authorised, `server_id`.
- `scripts/release-artifacts.sh` writes a source archive, a CycloneDX SBOM and
  SHA-256 checksums for a release.
- ↑/↓ recall of sent console commands; List backups shows its result on the
  page.
- Dependabot updates for npm, GitHub Actions, and the Docker base image.
- CodeQL analysis for TypeScript/JavaScript and workflows.

### Fixed

- A link to the panel on another website no longer signs you out. The panel asks
  for one click first, because the browser leaves out the session cookie for
  such links.
- The page says which buttons need a plugin (Coach, Mute, Unmute, Force roll)
  and which may do nothing over RCON (grenades, noclip, rethrow, map group).
- The documentation says that production sign-in needs HTTPS and
  `TRUST_PROXY`.
- The checks notice links to missing headings, a CFG file that the panel runs
  but nobody ships, a second Node version, and pages missing from the panel
  image.
- `scripts/release-artifacts.sh` writes the same files for the same commit,
  lists the lockfile's packages, and refuses a tag that does not match the
  version.
- Copied from the example, an RCON password with `$` or `#` reaches the server
  unchanged.
- The CS2 start script keeps an existing `admins.json`, `admin_groups.json` or
  CFG file that differs, instead of replacing it, and stops when it cannot
  read an administrator file. CS2 no longer inherits its strict umask.
- The Compose example passes the first-administrator settings and the other
  documented ones to the panel, so a new deployment has a login.
- **Restart round** is now called **Restart game**, because it resets scores
  and rounds.
- Restore, Workshop, kick and mute buttons stay disabled while their command
  runs, so a second click cannot send it twice.
- `GET /api/players` answers `players: null` when the server did not reply;
  the page keeps the last list instead of showing an empty server.
- A failed status refresh marks the values as stale; before, the page kept
  saying it was connected. A cancelled navigation no longer stops the updates,
  and a deleted server is reported.
- The server table no longer overflows between 761 and 855 pixels or with long
  host names.
- Console commands with an unknown outcome are kept in the sent-command
  history, and a setup whose commands were sent is no longer reported as
  failed when only saving the request failed (`setup_recorded: false`).
- Setting the start money keeps Wingman's money limit of 8000, and
  `/api/status` no longer reports `complete: true` for answers it could not
  read.
- Each mode CFG sets movement, friendly fire, ammo, round time and warmup
  itself, so these are not left over from the mode before. The knife round
  ends a running warmup. **Start match** on
  Wingman runs `live_wingman.cfg`.
- Setup sets the engine's `game_type` and `game_mode` for every mode. A
  competitive setup after Deathmatch used to keep Deathmatch rules.
- Match controls send the commands MatchZy registers: pause, unpause, start,
  abort, practice, playout, round restore and match file loading used names it
  does not know. The knife round comes from `knife.cfg` alone.
- Errors that end the process are logged with their message. An unknown
  `LOG_LEVEL` falls back to `info`.
- Ids of deleted servers are not used again, so a page that is still open
  cannot control the next server. One server written in two ways is stored
  once. Removing a shared server from your list deletes your history and
  favourites for it.
- Confirmation dialogs ignore the second half of a double click, block the
  command palette, and return keyboard focus. Error messages give the reason.
- Signing in or out on a page with an expired session leads to a fresh sign-in
  page instead of "Invalid CSRF token". Password forms never put values in the
  address. When a proxy answers instead of the panel, the page says that the
  outcome of a command is unknown.
- The panel exits with an error when its port is in use instead of running
  without a web server. While Redis is unavailable, requests answer 503 at
  once instead of hanging, a silent Redis connection is noticed, and shutdown
  no longer waits for it. `/api/health` reads the database file.
- RCON connections: a server that was unreachable at startup or after a
  failure is retried in the background, unreachable servers no longer delay
  commands to other servers after a panel start, a wrong password causes one
  login per five minutes instead of three per poll, **Reconnect** always uses
  the current address and password, and host names with several addresses are
  tried one after the other.
- RCON replies: the player list no longer shows the closing total ("2 users")
  as a player and uses the user id instead of the slot when the reply names
  its columns, the current map is also read from the spawn group line of CS2's
  `status`, and oversized or odd replies can't block the panel.
- RCON uses a small client of its own instead of `rcon-srcds`. A connection
  reset or a reply split into small pieces no longer ends the panel process,
  long replies are complete and don't empty the answers of later commands,
  names keep their non-ASCII characters, and a connection closed during a
  command is reported at once.
- Restore-round accepts only plain digits (`1e1` no longer restores round 10).
- The startup wrapper resolves a relative `CS2_CFG_BUNDLE_DIR` (the example's
  `./assets/cfg` produced broken cfg links) and rejects `CS2_PORT` or
  `CS2_MAXPLAYERS` values with leading zeros or more than five digits.
- Console and live status: text typed while an admin message is in flight is
  kept, late autocomplete replies no longer reopen the list, Refresh during a
  poll sends a real refresh, Check live map survives a tab switch, and an empty
  hostname shows as "–".
- Deleting a server another operator already removed refreshes the list; a
  failed mode load says so and Retry keeps the requested setup; "User deleted."
  stays visible.
- `release-artifacts.sh` writes nothing when `npm sbom` fails.
- Local checks: the architecture check also runs through a symlinked path and
  catches `import('…')` types and `this.db.exec`; `verify.sh --quick` lints the
  control-plane shell scripts; the Pages demo guard catches protocol-relative
  URLs and stale font copies.
- Login and logout enforce CSRF for any path case or trailing slash.
- The console block list also catches quoted, `+`/`-`-prefixed and
  tokenizer-shortened verbs, and covers more RCON, logging, plugin and `exec`
  commands. It remains best-effort.
- Server hosts reject IPv6 zone ids and IPv6 forms that embed a blocked IPv4
  address; RCON passwords must be printable ASCII.
- Rate limiters backed by Redis no longer share one counter per client.
- Cookie-less requests to arbitrary paths no longer create sessions.
- Malformed request bodies return 400 and are never logged; log output
  redacts password fields.
- Unknown usernames take as long to reject as wrong passwords.
- The manage page renders without waiting for RCON; the players list and
  Check result request fresh observations; in-flight buttons cannot be
  double-clicked; inline pages handle expired sessions and timeouts.
- Shipped CFGs no longer repeat announcements or use SourceMod commands.
- `proxy-addr` 2.0.8 (GHSA-jqcg-44mw-7w3h).
- Keep the host updater in its fail-closed unknown state when the public Steam
  branch has no build ID, even if another branch does, and reject malformed
  digest-pinned image names in the deployment preflight.
- Pin patched transitive releases for request query parsing and the ESLint
  filesystem helper.
- Setup, Restore latest backup and Load match file send their commands as one
  sequence: a failure after the first command reports the commands already
  applied, and Setup no longer calls a partly applied setup "not sent". The
  requested setup is saved unless nothing was sent.
- The console's Requested row says "Nothing requested yet" for a server that was
  never set up, instead of showing catalog defaults, and shows stored values
  unchanged.
- The fleet page no longer shows a previous status for the selected server
  after a refresh; Restore round rejects non-integer input instead of
  truncating it; a say message cannot be sent twice by a double Enter; the
  console reports commands as "sent", not "completed"; a server deleted with a
  failed RCON cleanup leaves the list; a server page opened in a background tab
  loads status as soon as it becomes visible.
- Hostnames that contain `=` are no longer cut off.
- `scripts/verify.sh` runs the private test suites when they are present.
- Host updater: SteamCMD gets `+force_install_dir` before `+login`, a SteamCMD
  timeout also stops the child process, and an `activating` service is started
  again after an update.

### Security

- Encrypting stored RCON passwords also removes the old plaintext from the
  database file. `RCON_SECRET_KEY` can be changed with
  `RCON_SECRET_KEY_PREVIOUS`; a key that does not match is reported at startup
  and changes nothing. A key must be real base64 or hexadecimal: if the panel
  now refuses yours at startup, move it to `RCON_SECRET_KEY_PREVIOUS` and set a
  new `RCON_SECRET_KEY`. Values of `SESSION_COOKIE_SECURE` other than `true` and
  `false` stop startup too. Padded
  placeholder passwords such as `changeme1234` are refused for the first
  administrator.
- Changing a password also replaces the current session cookie, and wrong
  current passwords are limited to ten per 15 minutes and account.
- The console block list also refuses `toggle`, `incrementvar` and `multvar`,
  which could set blocked variables, plus `css_groups_reload`,
  `css_overrides_reload`, `sv_logsdir` and every `host_writeconfig*` command.

## [1.1.0-alpha.1] - 2026-07-23

### Changed

- Renamed the project and public identifiers to `3RR`.
- Changed the default SQLite filename and session cookie to `3rr.db` and
  `3rr.sid`.
- Added Redis to the control-plane deployment example and bound its
  published port to `127.0.0.1` by default.
- Renamed the updater, configuration, systemd units, lock path, and log path.
  Existing installations must disable `cs2-auto-update.timer` before enabling
  `3rr-update.timer`.

### Security

- Revalidate RCON hostnames before initial connections and reconnects.
- Serialize same-server RCON commands to prevent shared-connection races.
- Return a generic authentication failure when an add-server request conflicts
  with another user's server.
- Use Redis-backed add-server rate limiting when Redis is configured.

### Fixed

- Keep the CS2 service running when the updater cannot determine the remote
  build, and reject updates reported as successful when the build ID did not change.
- Validate stale-lock process identity, configuration syntax, disk-space
  output, startup values, and database/proxy defaults consistently.
- Run CFG commands before map changes during game setup, and stop the
  production process on unhandled promise rejections.

## [1.0.0] - 2026-04-19

- Combined the existing control-plane and updater projects with the initial
  server-bootstrap assets, deployment examples, and shared documentation.
