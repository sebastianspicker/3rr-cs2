# 3RR

> **Archived proof of concept.** This repository is no longer maintained and is provided "as is", without warranty or support. This project shows that self-hosted Counter-Strike 2 servers can be operated from an authenticated browser panel and Linux host tools built on open-source software, instead of renting a commercial game-server panel. **Alternatives:** [Pterodactyl](https://pterodactyl.io/), [Pelican Panel](https://pelican.dev/), [LinuxGSM](https://linuxgsm.com/), [MatchZy](https://github.com/shobhit-pathak/MatchZy). See [Alternatives](#alternatives).

Browser control and host tooling for self-hosted Counter-Strike 2 (CS2) servers.

> _Claude was used to polish and proof-read the code and documentation of this repository._

<details>
<summary>Status and limitations</summary>

**Project status: archived proof of concept.** This project shows that self-hosted
Counter-Strike 2 servers can be operated from an authenticated browser panel and Linux
host tools built on open-source software, instead of renting a commercial game-server
panel. It is no longer maintained and is provided "as is". Review and test it before
reuse; you are responsible for adapting it to your needs. Developed independently
alongside my main professional work. Live CS2 and RCON behaviour, SteamCMD, systemd,
production Redis and off-host recovery were only stub-tested. The map catalog matches
the CS2 pools of December 2026.

**Disclaimer.** Use it only with servers you own or are authorized to administer. Commands can
interrupt players or change server state. You are responsible for deployment, access controls
and operations; validate on a non-critical server before relying on it for a scheduled match.

</details>

## How the parts fit together

- **What it does.** From a browser you choose one of your CS2 servers, prepare a practice
  session or scrim, manage players, and send RCON commands (RCON is the password-protected
  remote console). Separate command-line tools handle Linux host updates and server
  configuration.
- **Who it's for.** Community operators and server administrators who **already have a CS2
  host**. Each part of 3RR works on its own, so you can use only what you need.

- **Status: archived.** Test it on a non-critical server before you use it for a scheduled
  match. The [release checklist](docs/RELEASING.md) lists the deployment and recovery
  checks.
- **The core idea.** 3RR never treats "command sent" as "done". It shows what you
  *requested* separately from what the server actually *reports*.

The panel sends commands to an existing game server; the separate Linux tools
maintain the host installation. The panel reports command delivery separately
from the server state it observes.

```mermaid
flowchart LR
  A[Browser] --> B[Authenticated panel]
  B -->|RCON commands and status| C[Existing CS2 server]
  D[Linux host tools] -->|Updates and startup| C
```

[Try the browser demo](https://sebastianspicker.github.io/3rr-cs2/) ·
[Install the panel](control-plane/README.md) ·
[Deployment examples](deploy/README.md)

## Screenshot tour

These screenshots show the current panel with fictional servers and simulated RCON replies.
The [capture notes](docs/screenshots/README.md) describe how they were made.

### 1. Choose a server

The list shows the servers you are allowed to access, whether the panel is connected to each
one, and its latest player count. Pick the target server before you prepare a session.

![Server list with Scrim 01 selected and its latest status visible](docs/screenshots/01-servers.png)

### 2. Review the setup

Choose a game type, mode and map, and optionally name the teams. A summary beside the form
shows what you are requesting. **Changing the map interrupts anyone who is playing.**

![Session setup for Scrim 01 with Mirage and the teams Tigers and Sharks](docs/screenshots/02-setup.png)

### 3. Send, then check the map

A successful send means only that the setup commands *were sent*. A separate status check
then compares the map you requested with the map the server reports. It does not confirm
anything the server doesn't report back, such as team names.

![Setup result showing that the requested Mirage map was observed](docs/screenshots/04-map-observed.png)

<details>
<summary>See the commands-sent step and mobile view</summary>

![Setup commands sent, awaiting a fresh server observation](docs/screenshots/03-commands-sent.png)

<img src="docs/screenshots/05-mobile.png" alt="Session result on a narrow mobile screen" width="390">

</details>

## Try the browser demo

The [GitHub Pages demo](https://sebastianspicker.github.io/3rr-cs2/) follows the panel's
**Server → Setup → Check result** flow. Pick a sample server, review its setup, send
simulated commands, then check the reported map.

The demo uses the panel's olive styling with fictional data. **Everything runs in your
browser; it never connects to a game server.** The
[demo instructions](design-preview/README.md) cover the controls, local use, and setting
up Pages on a fork.

## What's included, and what isn't

| Component                                         | What it does                                                          | What you need                                          |
| ------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------ |
| [Panel (control plane)](control-plane/README.md) | Browser and HTTP access to your existing servers over RCON            | Node 26, SQLite; Redis in production                   |
| [Host updater](host-updater/README.md)         | Stops, updates, and restarts an existing CS2 installation             | Linux, Bash, systemd, SteamCMD                         |
| [Server bootstrap](server-bootstrap/README.md) | CFG files, a generator for administrator files, and a startup wrapper | A CS2 runtime; see the component's plugin requirements |
| [Deployment examples](deploy/README.md)        | Compose and systemd configurations to adapt for your host             | Your own image, storage, network, and secrets          |

The panel does **not** install or update CS2. The updater runs on the Linux host independently
of the panel. [Architecture](docs/architecture.md) explains how each part works and which data
it uses.

## Run the panel locally

Install Node 26 and npm, then run from the repository root:

```bash
cd control-plane
npm ci
cp -n .env.example .env
chmod 600 .env
```

The last command makes the settings file readable only by you. Edit `.env` before you start:

- Set `SESSION_SECRET` (signs login sessions) and `RCON_SECRET_KEY` (the RCON encryption key,
  which encrypts stored RCON passwords) to **two different** random values. Run
  `openssl rand -hex 32` once for each value.
- Set `DB_PATH=./data/3rr.db` to keep the database inside this checkout.
- For the first start on an empty database, set `ALLOW_DEFAULT_CREDENTIALS=true`, choose a
  `DEFAULT_USERNAME`, and set `DEFAULT_PASSWORD` to at least 12 characters.

Then build and start:

```bash
npm run build
node --env-file=.env dist/src/main.js
```

Open `http://localhost:3000` and sign in. Once the administrator exists, stop the app, clear
`DEFAULT_USERNAME` and `DEFAULT_PASSWORD`, set `ALLOW_DEFAULT_CREDENTIALS=false`, and restart
it. Then add an existing CS2 server with its address, port, and RCON password.

## Before a real deployment

- Follow the [panel guide](control-plane/README.md) and the
  [Compose examples](deploy/README.md).
- **Production requires Redis and HTTPS.** Run the panel with `NODE_ENV=production`; without
  it the panel uses development defaults and says so in its startup log. The container image
  sets it for you.
- The Compose example makes the panel reachable only from the host itself (`127.0.0.1:3000`).
  Put a reverse proxy that handles HTTPS (TLS) in front of it and set `TRUST_PROXY=1`.
  Signing in over plain HTTP does not work in production.
- Before you use CFG-based or plugin-based commands, read the
  [CS2 server requirements](control-plane/docs/SERVER-SETUP.md): the panel can only trigger
  what is installed on the server.

## For contributors: checks

Run these from the repository root:

```bash
(cd control-plane && npm ci && npm run check)
(cd control-plane && npm run validate -- --require-docker)
(cd host-updater && make ci)
```

The full repository check is:

```bash
./scripts/verify.sh
```

It needs Bash 4 or newer (on macOS, install it with Homebrew), Node 26 (or its Docker fallback), a working Docker daemon with Compose, `make`,
`shellcheck`, `shfmt`, `jq`, `ruby`, and `curl`. It checks the documentation, configuration,
the panel and its container, updater behaviour, and bootstrap scripts. It also checks that
tracked executable file permissions match `scripts/executable-files.txt`.

**What it cannot check:** live CS2 and RCON, SteamCMD, systemd, production Redis, and
off-host recovery. These still need testing in a real deployment. The static demo has its
[own checks](design-preview/README.md#source-alignment).

To run only some sections, use `./scripts/verify.sh --only <section>[,<section>...]`. The
sections are `shared`, `control-plane`, `docker`, `host-updater`, and `bootstrap`. Use
`--quick` to run everything except `docker`, and `--help` for details. Neither option replaces
the full run with no arguments before a release. See [CONTRIBUTING.md](CONTRIBUTING.md) for
the contribution workflow.

## Documentation map

- [Configuration reference](docs/reference/env.md)
- [HTTP API](control-plane/docs/API.md) and
  [frontend maintenance](control-plane/docs/FRONTEND.md)
- [Panel runbook](control-plane/docs/RUNBOOK.md) and
  [backup and recovery](docs/recovery.md)
- [Provision a server](docs/workflows/provision-server.md),
  [operate it](docs/workflows/operate-server.md), and
  [update it](docs/workflows/update-server.md)
- [Migrate from Pterodactyl](docs/workflows/migrate-from-pterodactyl.md)
- [Product principles](PRODUCT.md) and
  [module provenance](docs/reference/provenance.md)

## Alternatives

These projects cover related ground and are maintained.

| Project | What it is | Type | Link |
| --- | --- | --- | --- |
| Pterodactyl | Open-source game server management panel | open source | [pterodactyl.io](https://pterodactyl.io/) |
| Pelican Panel | Game server panel that continues Pterodactyl | open source | [pelican.dev](https://pelican.dev/) |
| LinuxGSM | Command-line tool to install and manage game servers, including CS2 | open source | [linuxgsm.com](https://linuxgsm.com/) |
| MatchZy | CS2 plugin for practice, scrims and matches | open source | [github.com](https://github.com/shobhit-pathak/MatchZy) |

## Security and license

Never commit session secrets, RCON keys or passwords, Game Server Login Tokens,
administrator files, or databases to Git. Allow RCON only from trusted hosts. Report
vulnerabilities as described in [SECURITY.md](SECURITY.md).

[MIT License](LICENSE). Imported modules and bundled fonts keep their own license notices.

## Repository name

This repository was renamed from `3rr` to `3rr-cs2`, and GitHub redirects the old links. The
product, package, and data names are still `3rr`.

## Glossary

- **CFG file**: a text file of CS2 console commands, run with `exec`.
- **Compose (Docker Compose)**: a tool that starts several containers from one configuration
  file.
- **Game Server Login Token (GSLT)**: a Steam token that identifies a public game server.
- **Panel (control plane)**: 3RR's web application.
- **RCON**: remote console, the password-protected protocol for sending console commands to a
  game server.
- **RCON encryption key (`RCON_SECRET_KEY`)**: the key the panel uses to encrypt stored RCON
  passwords.
- **Redis**: a data store the panel uses in production for login sessions and rate limits.
- **Reverse proxy / TLS / HTTPS**: a web server in front of the panel that provides the
  encrypted `https://` connection.
- **SQLite**: the single-file database that holds the panel's users, servers, and history.
- **SteamCMD**: Valve's command-line tool for installing and updating game servers.
- **systemd**: the Linux service manager that starts and stops services.
