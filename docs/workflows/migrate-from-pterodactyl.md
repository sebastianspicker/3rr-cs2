# Migrate from a Pterodactyl-style deployment

3RR does not include a Pterodactyl egg. Use these steps to move an existing
Pterodactyl-style server to the supplied Compose runtime.

1. Record the existing CS2 installation path, startup arguments, ports, player
   limit, map, CFG file, Game Server Login Token, and RCON password.
2. Export server CFG files, maps, plugins, CounterStrikeSharp data, and any
   persistent volumes.
3. Copy the applicable values into a local environment file based on
   `server-bootstrap/env/server.env.example`. Also set `CS2_IMAGE` and
   `CS2_RCON_BIND_ADDRESS`; Compose refuses to run without them.
4. Follow [Provision a CS2 server](provision-server.md) from step 3, and copy the exported
   files into the volume before the first start. They must belong to the user of the
   container: use the `chown` command of step 6 there with `-R`. The wrapper links `admins.json`,
   `admin_groups.json` and the CFG files listed in `server-bootstrap/capabilities.json` to
   its own files. It keeps a file of yours that differs as `<name>.pre-3rr.<UTC time>`;
   move what you need into `deploy/compose/bootstrap` or a CFG file with another name.
5. Start the server without the panel or updater. Confirm map loading and RCON
   authentication.
6. Install the updater only on a Linux/systemd host where it can control the
   selected CS2 service.
7. Connect the control plane after the server runtime is stable.

Keep the old deployment stopped and ready to restore until you have tested the
new runtime, configuration, data, and RCON access.
