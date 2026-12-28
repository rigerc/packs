# Local server with Docker

Use this when you want to host the pack for friends from your own PC using Docker and playit.gg.

`server/compose.yaml` runs `itzg/minecraft-server:java21` (it installs the pack from the same `.mrpack` friends use) and the playit.gg agent `ghcr.io/playit-cloud/playit-agent` (tag pinned in the compose file). Dependabot opens a weekly PR when a newer playit agent image is published; `java21` is a moving tag that follows itzg releases, so `task server:update` pulls it.

## Setup

1. Install Docker Desktop and start it.
2. Create the env file and fill it in:

    ```sh
    cp server/.env.example server/.env
    ```

    Set `PLAYIT_SECRET_KEY` (playit.gg dashboard, Agents). `MEMORY` defaults to 4G. Never commit `server/.env`.

    Settings for one pack only go in an optional `server/<id>.env`, read after `server/.env` (also gitignored).

3. In the playit dashboard set the tunnel's local address to `minecraft:25565`. The agent shares the compose network with the server, so the service name is the address.

## Run

```sh
task server:up PACK=<id>
task server:logs PACK=<id>
```

`task server:up` builds a dev pack and starts both containers. One server runs at a time, because they share port 25565 and the playit tunnel. `task server:up PACK=<id> SERVER_USE_ENV_PACK=true` skips the build and uses `MODRINTH_MODPACK` from the env files instead (a `/modpacks/<file>.mrpack` path, or a published Modrinth slug with `MODRINTH_VERSION`). Friends join through the playit address.

To join from this PC: `task play PACK=<id> -- --server localhost` ([needs a recent fork build](../troubleshooting.md#pandora-too-old) of PandoraLauncher).

Other commands:

- `task server:update PACK=<id>`: pull images and force a modpack resync after a new build.
- `task server:down PACK=<id>`: stop everything. The world stays in the pack's Docker volume `<id>_minecraft-data`.
- `task server:smoke PACK=<id>`: boot a throwaway server from the built `.mrpack` and wait for the ready line (pull requests do not run this, so run it before you push a mod change).

## World data and backups

Each pack's server keeps `/data` (world, configs, installed mods) in its own named volume `<id>_minecraft-data` (`bastionpack_minecraft-data` for `bastionpack`), not in a folder of the repo. The world is at `/data/world` in the container. The volume is tied to the pack ID, so renaming a pack leaves its world behind. A bind mount from Windows makes the NeoForge install and world saves very slow on Docker Desktop.

Copy the world out (works while the server runs; stop it first for a consistent copy):

```sh
docker compose -p <id> -f server/compose.yaml cp minecraft:/data/world server/backups/<id>-world
```

Start over with a fresh world: `task server:down PACK=<id>`, then `docker volume rm <id>_minecraft-data`.

`MODRINTH_EXCLUDE_FILES` (comma-separated jar names) is a fallback to skip a file on the server. Prefer fixing the mod's `side` ([wrong-mod-side](wrong-mod-side.md)).

## Ely.by and other auth servers

Use this when players log in with Ely.by (or another authlib-injector / Yggdrasil account system) and get "Failed to verify username". A launcher that injects authlib-injector into the client is not enough: the server checks every session itself, and by default it asks Mojang.

1. In `server/.env` set `AUTH_SERVER=ely.by` (or an `https://` Yggdrasil API URL).
2. Run `task server:up PACK=<id>`. It downloads the pinned authlib-injector into `build/authlib/` (checked against `AUTHLIB_SHA256` in `Taskfile.yml`) and starts the server with it.
3. `task server:logs PACK=<id>` shows `Authentication server: https://ely.by`.

Everyone must then use an account of that auth server; Mojang/Microsoft accounts are rejected. Leave `AUTH_SERVER` empty to go back to Mojang.

## Verify it worked

`task server:logs PACK=<id>` shows `Done (...)! For help, type "help"`, and a player joins through the playit address. If not, see [server-rejects-connection](server-rejects-connection.md) and [troubleshooting](../troubleshooting.md#docker-missing).
