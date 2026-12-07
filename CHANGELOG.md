# Changelog

## 2026-12-07

Archived. The repository is no longer maintained; see ARCHIVE.md.

## Unreleased

### Changed

- Map catalog follows the December 2026 CS2 pools: Active Duty (and the OITC
  list) is Ancient, Anubis, Cache, Dust II, Inferno, Mirage and Nuke, and
  Wingman adds Cobblestone. Server CFGs no longer set names that CS2 does not
  have (build 2000951), such as `mp_radar_showall`, `sv_grenade_trajectory`
  and `sv_occlude_players`.
- The `minimatch` 10.x override now resolves to 11.0.7, and the login route
  carries the same per-instance rate limit as the other routes, in addition to
  the shared login limit.
- Patched the body-parser, ip-address and qs dependency overrides, and refreshed
  the compatible lint tooling and pinned Node 26 container patch version.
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
- Changing a password signs out the user's other sessions. New passwords are
  limited to the 1024 characters login accepts.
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
- The control plane now requires Node 26 (`>=26 <27`) and `better-sqlite3`
  13. The container image is pinned to `node:26.12.0-bookworm-slim` by digest.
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

- Every log line written for a request carries `request_id` (also sent as
  `X-Request-Id`) and, once server access is authorised, `server_id`.
- `scripts/release-artifacts.sh` writes a source archive, a CycloneDX SBOM and
  SHA-256 checksums for a release.
- ↑/↓ recall of sent console commands; List backups shows its result on the
  page.
- Dependabot updates for npm, GitHub Actions, and the Docker base image.
- CodeQL analysis for TypeScript/JavaScript and workflows.

### Fixed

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
