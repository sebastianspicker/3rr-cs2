# Provision a CS2 server

Run these commands from the repository root.

1. Copy the environment reference to an ignored local file:

   ```bash
   cp -n server-bootstrap/env/server.env.example deploy/compose/server.env
   chmod 0600 deploy/compose/server.env
   ```

2. Fill in that local file. [Environment variables](../reference/env.md) describes every
   setting. Compose refuses to start without these:

   - `RCON_PASSWORD`: a password of its own, inside the single quotes.
   - `CS2_IMAGE`: the reviewed image reference, including its `@sha256:` digest. The image
     needs Bash and the libraries CS2 needs.
   - `CS2_RCON_BIND_ADDRESS`: the private address of this host on which the panel reaches
     RCON. It must not be `127.0.0.1`, which the panel refuses.

   Firewall the RCON TCP port (`CS2_PORT`) so only the panel's host can connect.
3. Create the CounterStrikeSharp administrator files in a local directory that
   is not tracked by Git:

   ```bash
   server-bootstrap/scripts/bootstrap-admins.sh deploy/compose/bootstrap
   ```

   Usage is `bootstrap-admins.sh [--force] [OUT_DIR]`. The script refuses to
   overwrite an existing `admins.json` or `admin_groups.json` unless you pass
   `--force`.

4. In `admins.json`, replace `REPLACE_WITH_STEAMID64` with the administrator's SteamID64
   and review `admin_groups.json`. Then give both files, which only their owner can read,
   to the user of the container:

   ```bash
   CONTAINER_UID="$(docker compose --env-file deploy/compose/server.env \
     -f deploy/compose/server-runtime.compose.yaml \
     run --rm --no-deps -T --entrypoint id cs2-runtime -u)"
   sudo chown -R "${CONTAINER_UID:?The image did not report a user ID}" deploy/compose/bootstrap
   ```

5. Review `server-bootstrap/capabilities.json` and the rendered Compose configuration, and
   adapt storage, network, and image settings to the host:

   ```bash
   jq . server-bootstrap/capabilities.json
   docker compose --env-file deploy/compose/server.env \
     -f deploy/compose/server-runtime.compose.yaml config
   ```

6. Install CS2 into the volume, unless the image already contains it at
   `/home/steam/cs2-dedicated`. Docker creates the volume for root if the image does not
   have that directory, so give it to the container's user first:

   ```bash
   docker compose --env-file deploy/compose/server.env \
     -f deploy/compose/server-runtime.compose.yaml \
     run --rm --no-deps --user 0 --entrypoint chown cs2-runtime \
     "${CONTAINER_UID:?Set it as in step 4}" /home/steam/cs2-dedicated
   ```

   The installation uses the image's own SteamCMD; the path below is the
   one of images built on `cm2network/steamcmd`:

   ```bash
   docker compose --env-file deploy/compose/server.env \
     -f deploy/compose/server-runtime.compose.yaml \
     run --rm --no-deps --entrypoint /home/steam/steamcmd/steamcmd.sh cs2-runtime \
     +force_install_dir /home/steam/cs2-dedicated +login anonymous \
     +app_update 730 validate +quit
   ```

   Install the plugins and maps you need into the same volume.

7. Start the runtime:

   ```bash
   docker compose --env-file deploy/compose/server.env \
     -f deploy/compose/server-runtime.compose.yaml up -d
   ```

8. Confirm server startup, the configured map, and RCON authentication before
   connecting the control plane.

If `admins.json`, `admin_groups.json` or a CFG file of the shipped bundle already exists in
the volume with other content, the wrapper keeps it as `<name>.pre-3rr.<UTC time>`, prints
both names, and links its own file.

## Several servers on one host

Create a second env file with its own `CS2_PORT` and `CS2_DATA_VOLUME`, and give every
command a project name:

```bash
docker compose -p 3rr-cs2-second --env-file deploy/compose/second.env \
  -f deploy/compose/server-runtime.compose.yaml up -d
```

## Secrets on the volume

The startup wrapper writes `game/csgo/cfg/3rr-secrets.cfg` with mode `0600`. It
removes `RCON_PASSWORD` and `CS2_GSLT` from the environment before launching
CS2, but the file stays on the persistent runtime volume. It is readable by the
game process and its plugins (same user) and is included in volume backups, so
treat those backups as secrets (see [recovery](../recovery.md)).

The bootstrap files do not install plugins, maps, SteamCMD, or host services.
