# API reference

Three endpoints are public: `GET /` serves the login page, `POST /auth/login`
creates a session, and `GET /api/health` reports health. Every other page and
API endpoint requires a session cookie. Authenticated requests that change
state must also send a CSRF token in the `X-CSRF-Token` header.

## Authentication flow

1. Request `GET /` to render the login page and receive a session cookie and
   CSRF token.
2. Send the username, password, and login-page CSRF token to
   `POST /auth/login`.
3. Signing in replaces the session and its CSRF token. Read the new token from
   the `<meta name="csrf-token">` of a page such as `GET /servers`.
4. Include the session cookie on later requests and the CSRF token on requests
   that change state.
5. Send `POST /auth/logout` to destroy the session. Without a signed-in user it succeeds
   and needs no token.

On each protected request, the application reloads the session user from
SQLite. A deleted user cannot continue using an old session, and admin routes
use the current stored admin flag rather than the value present when the user
signed in. A sign-in ends after 30 days even when the session stays in use.
Changing a password ends the user's other sessions and replaces the session
cookie of the current one; its CSRF token stays valid. Another window of the same
browser that waits for a reply at that moment may have to sign in again. If the
session cannot be renewed, the response has `signed_out: true`.

## Authentication

| Method | Path           | Auth | CSRF | Rate Limit |
| ------ | -------------- | ---- | ---- | ---------- |
| POST   | `/auth/login`  | No   | Yes  | 20/15 min  |
| POST   | `/auth/logout` | No   | Yes  | -          |

## Server management

| Method | Path                    | Auth | CSRF | Description                                                          |
| ------ | ----------------------- | ---- | ---- | -------------------------------------------------------------------- |
| GET    | `/servers`              | Yes  | -    | Servers list page                                                    |
| GET    | `/manage/:server_id`    | Yes  | -    | Server management page                                               |
| GET    | `/add-server`           | Yes  | -    | Add server form                                                      |
| GET    | `/api/servers`          | Yes  | -    | JSON list of servers with RCON status                                |
| POST   | `/api/add-server`       | Yes  | Yes  | Add or update a server (`server_ip`, `server_port`, `rcon_password`) |
| POST   | `/api/delete-server`    | Yes  | Yes  | Delete server by server_id                                           |
| POST   | `/api/reconnect-server` | Yes  | Yes  | Reconnect RCON for server_id                                         |

Every route below that controls a server takes `server_id` in its body, besides
the fields named here.

`/api/add-server` tests the supplied RCON credentials before saving the server
and answers `201`. Adding an address and port that already exists updates the
stored RCON password and grants the caller access; this is also how to change a
server's password. A user can have access to at most 50 servers (`400`), and a
client can add 20 servers per hour (`429`).
If that test succeeds but the control plane cannot establish an authenticated,
managed RCON connection after saving, the endpoint returns `502` with an error.
`/api/reconnect-server` also returns `502` if the reconnect attempt does not
produce an authenticated connection. The error text says whether the server did
not answer, its host name could not be resolved, or it rejected the password.

When the application cannot decrypt a stored RCON credential, reconnect and
command endpoints return a local credential-storage error with
`credential_error`. They do not report the problem as a rejection by the
remote server.

Use the `status` field from `/api/servers` to read RCON state:
`connected`, `disconnected`, `unknown`, or `error`. Each row also includes
`observed_at`, `status_source`, `timed_out`, and `error` so callers can separate
unobserved, slow, and failed hostname probes from confirmed disconnection. The
legacy `connected` and `authenticated` booleans remain for compatibility and
cannot distinguish an unknown state from a confirmed disconnection on their
own. `connection_error` gives the reason the last connection attempt failed:
`unreachable`, `unresolved`, `blocked`, `auth_rejected`, or `null`.
`/api/status/:server_id` returns the same field. `map`, `humans`, `bots`, and
`max_players` are `null` when the server did not report them. A server that does
not answer within four seconds is reported with `timed_out: true`.

`/api/delete-server` first removes the caller's access, with their Workshop
favorites and command history for the server. If no other user has
access, it also deletes the server row and returns `server_deleted: true` with
`rcon_cleanup: "completed"`. Shared-server access removal returns
`server_deleted: false` and `rcon_cleanup: "not_needed"`. If the row is deleted
but RCON cleanup fails, the endpoint returns a non-2xx response with
`rcon_cleanup: "failed"`.

## Game setup

| Method | Path                                          | Auth | CSRF | Description                               |
| ------ | --------------------------------------------- | ---- | ---- | ----------------------------------------- |
| POST   | `/api/setup-game`                             | Yes  | Yes  | Deploy match (map, teams, game type/mode) |
| GET    | `/api/game-types/:type/game-modes`            | Yes  | -    | List game modes for type                  |
| GET    | `/api/game-types/:type/game-modes/:mode/maps` | Yes  | -    | List maps for mode                        |

`POST /api/setup-game` stores the most recent setup requested from the manage
page. This records what the operator asked for; it does not confirm the live
map or game mode. The body has `game_type`, `game_mode`, `selectedMap`, and
optionally `team1` and `team2`. The panel sends the CFG of the mode, `game_type`
and `game_mode`, the team names, and then the map change.

A successful response includes `setup_state: "requested"`, `observed: false`, and
`requested_setup` with the values that were sent. Quotes and other characters
with a meaning in the console are removed from team names; text outside ASCII is
refused with `400`. If the commands were sent but the request could not be
stored, the response has `setup_recorded: false` and `partial: true`.

## Match control

| Method | Path                  | Auth | CSRF | Description    |
| ------ | --------------------- | ---- | ---- | -------------- |
| POST   | `/api/restart`        | Yes  | Yes  | Restart game   |
| POST   | `/api/pause`          | Yes  | Yes  | Pause match    |
| POST   | `/api/unpause`        | Yes  | Yes  | Unpause match  |
| POST   | `/api/start-warmup`   | Yes  | Yes  | Start warmup   |
| POST   | `/api/start-knife`    | Yes  | Yes  | Load knife.cfg |
| POST   | `/api/swap-team`      | Yes  | Yes  | Swap teams     |
| POST   | `/api/scramble-teams` | Yes  | Yes  | Scramble teams |

## Bot control

| Method | Path                  | Auth | CSRF | Description              |
| ------ | --------------------- | ---- | ---- | ------------------------ |
| POST   | `/api/add-bot`        | Yes  | Yes  | Add bot                  |
| POST   | `/api/kick-all-bots`  | Yes  | Yes  | Kick all bots            |
| POST   | `/api/kill-bots`      | Yes  | Yes  | Kill all bots            |
| POST   | `/api/bot-add-ct`     | Yes  | Yes  | Add CT bot               |
| POST   | `/api/bot-add-t`      | Yes  | Yes  | Add T bot                |
| POST   | `/api/bot-kick-ct`    | Yes  | Yes  | Kick CT bots             |
| POST   | `/api/bot-kick-t`     | Yes  | Yes  | Kick T bots              |
| POST   | `/api/bot-difficulty` | Yes  | Yes  | Set bot difficulty (0-3) |

## Game settings

| Method | Path                             | Auth | CSRF | Description                                              |
| ------ | -------------------------------- | ---- | ---- | -------------------------------------------------------- |
| POST   | `/api/cheats-toggle`             | Yes  | Yes  | Toggle sv_cheats (0/1)                                   |
| POST   | `/api/free-armor-toggle`         | Yes  | Yes  | Toggle mp_free_armor                                     |
| POST   | `/api/buy-anywhere-toggle`       | Yes  | Yes  | Toggle mp_buy_anywhere                                   |
| POST   | `/api/grenade-trajectory-toggle` | Yes  | Yes  | Toggle grenade trajectory                                |
| POST   | `/api/show-impacts-toggle`       | Yes  | Yes  | Toggle sv_showimpacts                                    |
| POST   | `/api/respawn-toggle`            | Yes  | Yes  | Toggle respawn on death (CT + T)                         |
| POST   | `/api/infinite-ammo-toggle`      | Yes  | Yes  | Set sv_infinite_ammo (0/1/2)                             |
| POST   | `/api/limitteams-toggle`         | Yes  | Yes  | Toggle mp_limitteams                                     |
| POST   | `/api/autoteam-toggle`           | Yes  | Yes  | Toggle mp_autoteambalance                                |
| POST   | `/api/friendlyfire-toggle`       | Yes  | Yes  | Toggle mp_friendlyfire                                   |
| POST   | `/api/autokick-toggle`           | Yes  | Yes  | Toggle mp_autokick                                       |
| POST   | `/api/damage-print-toggle`       | Yes  | Yes  | Toggle mp_damage_print_enable                            |
| POST   | `/api/set-freezetime`            | Yes  | Yes  | Set mp_freezetime (0/5/10/15/20)                         |
| POST   | `/api/set-buytime`               | Yes  | Yes  | Set mp_buytime (10/15/30/45/90)                          |
| POST   | `/api/set-startmoney`            | Yes  | Yes  | Start money 0/800/1600/3200/16000, with a matching limit |
| POST   | `/api/set-roundtime`             | Yes  | Yes  | Set mp_roundtime (1/2/5/60 min)                          |
| POST   | `/api/set-maxrounds`             | Yes  | Yes  | Set mp_maxrounds (16/24/30)                              |
| POST   | `/api/set-overtime`              | Yes  | Yes  | `enable` 0/1, `ot_rounds` 4/6/10 in total                |
| POST   | `/api/give-weapon`               | Yes  | Yes  | Send `give` for a utility weapon (see below)             |

`give`, noclip and rethrow act on the player who enters them, and RCON has none; see
[CS2 server requirements](SERVER-SETUP.md#controls-that-need-matchzy).

Toggle and preset routes take `value`. `/api/give-weapon` takes `weapon`:
`weapon_flashbang`, `weapon_smokegrenade`, `weapon_hegrenade`, `weapon_molotov`,
`weapon_decoy`, or `weapon_incgrenade`. `/api/set-overtime` needs `ot_rounds` only
when `enable` is 1.

Controls that send several RCON commands run them in order. If a later command
fails after earlier commands have been sent, the response has the status of the
failed command, `partial: true`, `applied_commands`, `failed_command`,
`failed_command_index`, and `failure_reason`. The server may then be partially
updated, so check `partial` rather than one status.

| Status | Meaning for a control                                              |
| ------ | ------------------------------------------------------------------ |
| `499`  | The client closed the request                                      |
| `500`  | The stored RCON password cannot be decrypted, or an internal error |
| `502`  | The command failed, timed out, or the server could not be reached  |
| `503`  | Too many commands are waiting                                      |
| `504`  | The time for the whole action ran out                              |

Number fields such as `value`, `ot_rounds`, `round_number`, and `userid` accept
JSON integers or strings of digits; `5abc` or `5.5` are rejected with `400`.
Workshop IDs and SteamIDs are strings, because they do not fit a JSON number.

## Practice controls

| Method | Path                        | Auth | CSRF | Description                               |
| ------ | --------------------------- | ---- | ---- | ----------------------------------------- |
| POST   | `/api/noclip`               | Yes  | Yes  | Toggle noclip                             |
| POST   | `/api/rethrow-grenade`      | Yes  | Yes  | Rethrow last grenade                      |
| POST   | `/api/random-rounds-toggle` | Yes  | Yes  | Toggle random rounds mode (cfg-based 0/1) |
| POST   | `/api/rtd-toggle`           | Yes  | Yes  | Toggle Roll the Dice plugin (cfg-based)   |
| POST   | `/api/rtd-force-roll`       | Yes  | Yes  | Force a dice roll for all players         |

## Maps and Workshop

| Method | Path                       | Auth | CSRF | Description                                      |
| ------ | -------------------------- | ---- | ---- | ------------------------------------------------ |
| POST   | `/api/workshop-map`        | Yes  | Yes  | Load a Workshop map (`workshop_id`, 5–20 digits) |
| POST   | `/api/workshop-collection` | Yes  | Yes  | Load a collection (`collection_id`, 5–20 digits) |
| POST   | `/api/set-mapgroup`        | Yes  | Yes  | Set the map group (`group` from maps.json)       |

## Player management

| Method | Path                 | Auth | CSRF | Body field | Description                                |
| ------ | -------------------- | ---- | ---- | ---------- | ------------------------------------------ |
| POST   | `/api/player-kick`   | Yes  | Yes  | `userid`   | Kick player by numeric userid (1–5 digits) |
| POST   | `/api/player-mute`   | Yes  | Yes  | `steamid`  | Mute player by SteamID64 (17 digits)       |
| POST   | `/api/player-unmute` | Yes  | Yes  | `steamid`  | Unmute player by SteamID64                 |

## MatchZy

| Method | Path                           | Auth | CSRF | Body field         | Description                                     |
| ------ | ------------------------------ | ---- | ---- | ------------------ | ----------------------------------------------- |
| POST   | `/api/matchzy-match`           | Yes  | Yes  | -                  | Load the live rules and start the match         |
| POST   | `/api/matchzy-practice`        | Yes  | Yes  | -                  | Enable MatchZy practice mode                    |
| POST   | `/api/matchzy-exitprac`        | Yes  | Yes  | -                  | Exit practice mode, load warmup.cfg             |
| POST   | `/api/matchzy-playout`         | Yes  | Yes  | -                  | Toggle playout (finish remaining rounds)        |
| POST   | `/api/matchzy-abort`           | Yes  | Yes  | -                  | Abort current match, load warmup.cfg            |
| POST   | `/api/matchzy-readyrequired`   | Yes  | Yes  | `value` (0–10)     | Set number of ready players required (0 = none) |
| POST   | `/api/matchzy-coach`           | Yes  | Yes  | `side` (`ct`\|`t`) | Assign coach slot for the given side            |
| POST   | `/api/matchzy-load-match-file` | Yes  | Yes  | `filename`         | Load match config from `.json` file on server   |

The live rules are `live_wingman.cfg` when Wingman was set up last, otherwise
`live.cfg`. Player mute and coach commands are not part of MatchZy; see
[server setup](SERVER-SETUP.md#controls-that-need-matchzy).

## Backups

| Method | Path                         | Auth | CSRF | Description                   |
| ------ | ---------------------------- | ---- | ---- | ----------------------------- |
| POST   | `/api/list-backups`          | Yes  | Yes  | List available round backups  |
| POST   | `/api/restore-round`         | Yes  | Yes  | Restore `round_number` (1-99) |
| POST   | `/api/restore-latest-backup` | Yes  | Yes  | Restore latest backup         |

Backup endpoints include `backup_state` when they can classify the server's
response. An empty, malformed, or unsafe response to the latest-backup request
returns a non-2xx status and sets `backup_state` to `"unknown"`,
`"malformed_response"`, or `"unsafe_filename"`. It is not reported as an empty
backup list.

## RCON and chat

| Method | Path                           | Auth | CSRF | Description                        |
| ------ | ------------------------------ | ---- | ---- | ---------------------------------- |
| POST   | `/api/rcon`                    | Yes  | Yes  | Execute `command` after validation |
| POST   | `/api/say-admin`               | Yes  | Yes  | Broadcast `message` to the server  |
| GET    | `/api/rcon/history/:server_id` | Yes  | -    | List sent RCON commands            |
| DELETE | `/api/rcon/history/:server_id` | Yes  | Yes  | Clear sent RCON command history    |

`/api/rcon` reports command delivery separately from the history write. A
successfully dispatched command returns `command_sent: true`. If the command
was sent but its history entry could not be saved, the response also contains
`history_recorded: false` and `partial: true`.

`/api/say-admin` returns the text that was sent as `sent_text`. It removes the
same characters as team names, and refuses text outside ASCII.

The free-form console accepts one printable ASCII command up to the protocol
length limit. It rejects command separators and blocks command verbs that can
change process, credential, logging, plugin, or RCON configuration. This policy
blocks dangerous commands rather than allowing only a fixed command list.

RCON history records commands that were sent, also when no answer came back; it
does not prove that they changed server state. It keeps the 50 most recent
different commands per user and server. If history cannot be read, the endpoint returns
`history_state: "unavailable"` rather than an empty list.

## Operator data

| Method | Path                                              | Auth | CSRF | Description                                  |
| ------ | ------------------------------------------------- | ---- | ---- | -------------------------------------------- |
| GET    | `/api/players/:server_id`                         | Yes  | -    | RCON player list and observed player counts  |
| GET    | `/api/rcon/autocomplete/:server_id`               | Yes  | -    | Cached, allowlisted RCON command suggestions |
| GET    | `/api/workshop-favorites/:server_id`              | Yes  | -    | List the caller's saved Workshop favorites   |
| POST   | `/api/workshop-favorites/:server_id`              | Yes  | Yes  | Create or update a favorite by Workshop ID   |
| PATCH  | `/api/workshop-favorites/:server_id/:favorite_id` | Yes  | Yes  | Update a saved favorite                      |
| DELETE | `/api/workshop-favorites/:server_id/:favorite_id` | Yes  | Yes  | Delete a saved favorite                      |

`/api/players/:server_id` may return partial observations. Unknown counts stay
`null`, and the response includes an `error` field if either `users` or
`status` is unavailable. `players` is `null` when the server did not answer
`users`; an empty array means that nobody is playing. For a server that
was deleted or that the caller cannot use, `/api/status`, `/api/delete-server`
`/api/reconnect-server` and the page `/manage/:server_id` answer `404`; every other
server route answers `403`.
The autocomplete endpoint accepts optional `q`,
`limit`, and `refresh` query parameters. Its response includes `cached`,
`observed_at`, and an `error` field when an RCON source is unavailable. Updating
a favorite to a Workshop ID that already exists returns `409`.

## Status and health

| Method | Path                     | Auth | CSRF | Rate Limit | Description                                                                                                                                                                             |
| ------ | ------------------------ | ---- | ---- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/status/:server_id` | Yes  | -    | 45/min\*   | Live server status                                                                                                                                                                      |
| GET    | `/api/health`            | No   | -    | -          | Health check for load balancers; minimal payload includes liveness `ok` and readiness `ready`; includes DB/Redis/RCON details when `HEALTHCHECK_VERBOSE=true` or the caller is an admin |

\* Shared by all `GET` requests under `/api/`.

`/api/status/:server_id` reports RCON connection and authentication separately
from the completeness of the status data. When some RCON observations succeed
and others fail, the response has `partial: true`, `complete: false`, `null` for
unknown counts, and an `error` string that names the unavailable observations.
Clients must preserve unknown player counts as `null` rather than converting
them to zero.

## User management

| Method | Path                         | Auth | Admin | CSRF | Description                                                      |
| ------ | ---------------------------- | ---- | ----- | ---- | ---------------------------------------------------------------- |
| GET    | `/settings`                  | Yes  | No    | -    | Change-password page                                             |
| GET    | `/admin/users`               | Yes  | Yes   | -    | User management page                                             |
| GET    | `/api/users/list`            | Yes  | Yes   | -    | JSON list of all users with role and accessible servers          |
| POST   | `/api/users/change-password` | Yes  | No    | Yes  | Change own password (currentPassword, newPassword)               |
| POST   | `/api/users/add`             | Yes  | Yes   | Yes  | Create user (username, password, optional serverId)              |
| POST   | `/api/users/delete`          | Yes  | Yes   | Yes  | Delete user by id; cannot delete own account                     |
| POST   | `/api/users/access`          | Yes  | Yes   | Yes  | Grant or remove server access (userId, serverId, granted)        |
| POST   | `/api/users/reset-password`  | Yes  | Yes   | Yes  | Set the password of another user (userId, newPassword)           |
| POST   | `/api/users/role`            | Yes  | Yes   | Yes  | Make another user an administrator or operator (userId, isAdmin) |

`/api/users/delete` also deletes servers that only the deleted user could
access. Servers shared with other users remain available. A successful response
includes `user_deleted: true`, `deleted_server_ids`, and
`rcon_cleanup: "completed" | "not_needed"`. If database deletion commits but
RCON cleanup fails, the response is non-2xx and includes
`rcon_cleanup: "failed"` and `failed_server_ids`.

Each user in `/api/users/list` has a `servers` list with `id`, `serverIP`,
`serverPort`, and `exclusive`. Servers marked `exclusive` have no other user and
are deleted together with that user.

New passwords need at least 12 characters and at most 72 bytes, the part that
bcrypt reads. `/api/users/add` returns `409` when the username is taken.
`/api/users/reset-password` ends all sessions of that user.

Administrators can grant and remove access only for servers they can use
themselves; other servers return `404`. Removing the last user of a server
returns `409`. An administrator cannot change their own role, so at least one
administrator always remains.

## Common response formats

Response bodies vary by endpoint. Successful state changes generally include a
`message` and may include the fields described in the relevant section above.
Creation endpoints use HTTP `201` where applicable; other successful endpoints
use `200`.

Error responses include `error` and may include details about the failed
operation. These endpoints use HTTP `400`, `401`, `403`, `404`, `409`, `429`, `500`,
`502`, `503`, or `504` depending on the failure.

Login attempts are limited to 20 per 15 minutes, and wrong current passwords at
`/api/users/change-password` to 10 per 15 minutes and account. API requests are
limited to 60 per minute and client address. At most 45 of them can be `GET`
requests, so status updates leave room for controls. RCON console requests have
an additional 15-per-minute limit, and the login page allows 60 visits per
minute. Limited requests return `429`. `/api/health` returns `503` when SQLite
or configured Redis is unhealthy; other requests return `503` while Redis is
unavailable.

Authentication endpoints use the same `{ "message": "..." }` success shape as
other endpoints.

## Request body format

API POST requests accept JSON (`Content-Type: application/json`). The
application also parses URL-encoded form bodies for browser form routes.

Common fields:

- `server_id` (string or number): required for game and server operations
- `value` (integer or decimal integer string): used by toggle and preset routes
  with route-specific allowed values

## Observation caching and command outcomes

`GET /api/servers`, `GET /api/status/:server_id`, and
`GET /api/players/:server_id` reuse successful RCON observations for five
seconds. `refresh=1` skips completed cache entries but joins matching work that
is already in progress. `GET /api/servers?observe=0` returns the stored server
list and connection state without sending RCON commands; the navigation rail
uses this form. The application checks access before reading an observation.

`observed_at` is the time of the original observation, even when the value came
from the cache. A response assembled from several observations reports the
oldest successful observation time. Partial responses keep their usual fields
and HTTP success status, with unavailable values left unknown.

Ordinary RCON work enters a FIFO queue with fixed capacity. A full queue returns HTTP `503`,
and exhausting the total execution deadline returns HTTP `504`. Error responses
add `code` and `outcome`: `not_sent` means the failed command was never
dispatched, while `unknown` means it was dispatched but the result could not be
confirmed.

Investigate an unknown mutation outcome before sending another command.
Cancelling a request cannot undo a command that has already been dispatched,
and the application does not retransmit commands automatically. A failed
multi-command sequence retains `partial`, `applied_commands`,
`failed_command`, `failed_command_index`, and `failure_reason`; the outcome field
describes the failed command, while earlier commands remain applied. One
deadline covers the entire HTTP action, including every command in a sequence.
