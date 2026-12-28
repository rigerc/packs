# Task reference

Use this when you need the exact name or arguments of a command. `task --list` is the live source; this page groups the same tasks. Arguments after `--` go to the script.

## Choosing a pack

Tasks marked "pack" act on one pack under `packs/`:

1. `PACK=<id>` (put it before `--`), for example `task mods:add PACK=bastionpack -- jei`.
2. Else the pack folder you are in.
3. Else the only pack.
4. Else they stop with [pack not selected](../troubleshooting.md#pack-not-selected).

The other examples in the docs include `PACK=<id>`; leave it out when rule 2 or 3 applies. Pack IDs are permanent.

## Setup and packs

| Task                     | Does                                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task setup`             | Install npm dependencies, download the pinned Pakku (checksum verified), enable git hooks, fetch the mods of the selected or only pack. Idempotent.                                                                         |
| `task packs:list`        | ID, name, Minecraft and loader version and latest release of every pack.                                                                                                                                                    |
| `task packs:new -- <id>` | Create a pack from another. Flags: `--from <id>` (default `bastionpack`), `--name N`, `--author A`, `--creators NICKS`, `--description D`.                                                                                  |
| `task doctor`            | pack: diagnose tools, `pakku.jar`, mod sides, duplicate overrides. `ALL=true` checks every pack. Each finding links to the docs.                                                                                            |
| `task hooks:install`     | Enable the repo git hooks (`.githooks`).                                                                                                                                                                                    |
| `task pandora:link`      | pack: create or update the Pandora instance of this checkout, linked to the pack folder: `<id>-dev`, or `<id>-dev-<branch>` in a [worktree](../guides/play-from-a-worktree.md). Safe to repeat.                             |
| `task play`              | pack: fetch mods, update the instance and start it. `PANDORA_BIN` and `PANDORA_DIR` override the [defaults](../troubleshooting.md#pandora). Options: `-- --world <folder>` or `--server <address>`, and `--account <name>`. |
| `task pandora:stop`      | pack: stop the game of this checkout and wait until its mods are back. Save in the game first if the world matters.                                                                                                         |
| `task pandora:prune`     | List Pandora instances whose checkout is gone; `-- --yes` deletes them.                                                                                                                                                     |

## Mods

| Task                         | Does                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `task mods:find -- <query>`  | pack: search Modrinth for mods compatible with the pack.                                                                             |
| `task mods:info -- <slug>`   | pack: show what [ModDex](../guides/choosing-a-mod.md) knows about one mod: ratings, files, conflicts, similar mods. Changes nothing. |
| `task mods:add -- <slug...>` | pack: add mods through Pakku and print the lock diff.                                                                                |
| `task mods:rm -- <slug...>`  | pack: remove mods and print the lock diff.                                                                                           |
| `task mods:update`           | pack: update all mods, or only `-- <slug...>`.                                                                                       |
| `task mods:link`             | pack: link mods to the platform they lack.                                                                                           |

On a multiplatform pack `mods:add`, `mods:link` and `mods:update` need a [CurseForge API key](../troubleshooting.md#curseforge-key-missing). `mods:add -- -y <slug...>` answers Pakku's questions with yes. `mods:link -- <modrinth-slug>=<curseforge-slug>` pairs slugs that differ. `mods:add` and `mods:link` suggest such pairs from ModDex, except for mods listed under `bundled` in `pack.json`; without ModDex they just skip that.

`mods:add`, `mods:rm` and `mods:update` fetch the jars afterwards, and refuse while the game runs from this checkout's [Pandora instance](../troubleshooting.md#pandora-game-running).

## Quality

| Task                | Does                                                                       |
| ------------------- | -------------------------------------------------------------------------- |
| `task check`        | oxfmt check, oxlint, tsc, and the docs check.                              |
| `task fix`          | Apply oxfmt and oxlint fixes.                                              |
| `task test`         | Run script and lint-plugin tests.                                          |
| `task check:types`  | pack: type-check KubeJS against ProbeJS typings (opt-in, needs `.probe/`). |
| `task check:staged` | What the pre-commit hook runs (the full `check`).                          |

## Build and release

| Task                             | Does                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `task build`                     | pack: build and check the exports in `packs/<id>/build/` (dev version; `VERSION=x.y.z`; `SERVERPACK=true` adds the server zip).            |
| `task release -- x.y.z`          | pack: validate, promote its changelog, commit, tag `<id>/x.y.z` and push.                                                                  |
| `task publish:modrinth -- ...`   | pack: upload the built `.mrpack`. Flags: `--dry-run`, `--skip-existing`, `--version x.y.z`. Reads `.env` and the pack's `pack.json`.       |
| `task publish:curseforge -- ...` | pack: upload the built CurseForge zip once per release. Flags: `--dry-run`, `--version x.y.z`. Reads `.env`; needs `gh` for a real upload. |

## Website

| Task              | Does                                                                                                                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `task site:build` | Write the public [pack pages](../guides/pack-site.md) of all packs to `site/`, or only one with `PACK=<id>`; the current folder does not count. Flags: `--refresh-meta`, `--require-meta` (fail without Modrinth), `--refresh-names`, `--minecraft-jar <file>`. |

## Worlds

| Task                          | Does                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `task world:pregen -- <name>` | pack: make a [pregenerated world](../guides/pregenerate-world.md) in `packs/<id>/saves/<name>`. Flags: `--radius 64`, `--seed S`, `--dimension <id>` (repeatable), `--zip`, `--memory 4G`. |

## Local server

One server runs at a time; each pack keeps its own world.

| Task                 | Does                                                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `task server:up`     | pack: build the dev pack and start server + playit (`SERVER_USE_ENV_PACK=true` skips the build; `AUTH_SERVER` in `server/.env` enables Ely.by and other auth servers).                                             |
| `task server:down`   | pack: stop them.                                                                                                                                                                                                   |
| `task server:logs`   | pack: follow the logs.                                                                                                                                                                                             |
| `task server:update` | pack: pull images and force a modpack resync.                                                                                                                                                                      |
| `task server:smoke`  | pack: boot a throwaway server from the built `.mrpack` and wait for the ready line. `-- --curseforge` boots the CurseForge zip (needs `CURSEFORGE_API_KEY`). `SMOKE_MEMORY` sets the server memory (default `3G`). |

## Verify it worked

`task --list` shows every task above; `task check` fails if this documentation mentions a task that does not exist.
