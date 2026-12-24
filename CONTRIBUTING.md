# Contributing

> **This repository is archived.** It no longer accepts issues, pull requests or security reports, and no fixes will be released. You are welcome to fork it; see [ARCHIVE.md](ARCHIVE.md).

Start with the module you want to change. Each has its own README and checks:

- [Control plane](control-plane/README.md): browser UI, HTTP API, and RCON access.
- [Host updater](host-updater/README.md): Linux host updates through SteamCMD and systemd.
- [Server bootstrap](server-bootstrap/README.md): CS2 configuration and startup files.
- [Browser demo](design-preview/README.md): a standalone, simulated design preview.

Use `deploy/`, `docs/`, and `scripts/` for configuration, documentation, and
checks shared by those modules. Keep a change within one module when possible.

Discuss new production dependencies with a maintainer before adding them.
Keep credentials, local databases, environment files, personal paths,
temporary reports, and tool state out of commits.

## Working on the code

The control plane uses Node 26. Follow the module's setup instructions before
running its checks. `npm run check:architecture` checks the permitted import
directions between application layers.

For browser changes, edit `control-plane/web/client`, `web/assets`, or
`web/views`. The build writes `web/generated`; do not edit those files directly.
Bash scripts use `set -euo pipefail` and must pass ShellCheck and shfmt.

Add focused tests when changing runtime behavior. Update the relevant docs
when changing an HTTP response, environment setting, SQLite schema, RCON
behavior, updater command or installation step, or bootstrap capability.

## Running checks

Run the checks for the module you changed. These commands can be run from the
repository root:

```bash
(cd control-plane && npm run check)
(cd control-plane && npm run validate -- --require-docker)
(cd host-updater && make ci)
node --check design-preview/preview.js
node design-preview/verify.mjs
```

For documentation changes, check local links and whitespace:

```bash
ruby scripts/check-doc-links.rb
git diff --check
```

Run `./scripts/verify.sh` from the repository root when a change crosses
modules or affects release requirements. Use `--only <section>[,<section>...]`
(`shared`, `control-plane`, `docker`, `host-updater`, `bootstrap`) or `--quick`
(every section except `docker`) while iterating; neither replaces the full,
no-argument run before a release. These two keep the installed npm packages
when they match the lockfile; add `--fresh` to reinstall them. The script needs
Bash 4 or newer (on macOS, install it with Homebrew). The `shared` section also checks that
tracked executable file modes match `scripts/executable-files.txt`. If you
cannot run a required check, include the command and the reason in your pull
request. A skipped deployment check still needs to pass before release.

### Codacy metrics

Fix Codacy's function-level findings: a function above cyclomatic complexity 15
or 50 lines of code is a real smell. Don't split files only to lower Codacy's
"complex files" share. Codacy counts a file as complex when the complexity of
all its functions adds up to more than 20, so most of our modules count as
complex even though they are already short (about 80–400 lines) and cohesive.
Getting that share under 5% would mean breaking about 24 modules into some 70
fragments, which makes the code worse. The share sits at about 15% on purpose.
For the same reason `design-preview/preview.js` stays above Codacy's 500-line
file limit: the demo ships as one script, and `design-preview/verify.mjs`
enforces that.

## Automation policy

General CI builds automatically only for pull requests authored by
`dependabot[bot]`; maintainers can dispatch it manually for other branches. On
other pull requests the `verify` check fails until they do.
Ordinary pushes, tags and contributor PRs do not start general builds. CodeQL
and secret scanning retain automatic security-only checks. Pages verification,
packaging and deployment are manual only and require the default branch; no
pull request deploys the demo. Related CodeQL action updates are grouped so
initialization and analysis use the same release.

## Opening a pull request

Explain the problem, what your change does, and which modules it affects.
Include the commands you ran and their results, plus any checks you could not
run.

Call out changes to session or CSRF protection, RCON access, SQLite migrations,
the `enc:v1` credential format, environment names, updater installation,
systemd integration, or deployment examples. Remove secrets from attached logs.

Use the [security policy](SECURITY.md) to report vulnerabilities privately.
