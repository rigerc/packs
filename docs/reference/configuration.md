# Configuration

Use this when you need to know which `pakku.json` and `pack.json` fields and files the template uses and where each kind of file goes.

Everything under "pakku.json", "pack.json", "Override folders" and "Crash Assistant" is per pack: paths are relative to `packs/<id>/`.

## pakku.json

| Field                                   | Meaning                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `name`                                  | Display name. `task packs:new` sets it; you may change it later, unlike the folder ID.                                     |
| `version`                               | Keep `0.0.0-dev`. The build sets the real version temporarily.                                                             |
| `overrides`                             | Folders copied into the pack: `config`, `defaultconfigs`, `kubejs`, with `!kubejs/probe/**` excluded.                      |
| `projects.<slug>.side`                  | `CLIENT`, `SERVER` or `BOTH`. Explicit values win over what Pakku detects ([wrong-mod-side](../guides/wrong-mod-side.md)). |
| `projects.<slug>.export`                | `false` keeps a mod in your dev instance but out of the exported pack (ProbeJS uses this).                                 |
| `export_server_side_projects_to_client` | Defaults to `false`; Pakku omits default values from the file, so you will not see it.                                     |

`task doctor` warns about `projects` entries that match no mod in the lock.

## pack.json

All four keys must be present. `task packs:new` writes them empty.

```json
{
    "modrinthProjectId": "",
    "curseforgeProjectId": "",
    "publishServerPack": false,
    "bundled": { "curseforge": {}, "modrinth": {} }
}
```

| Field                 | Meaning                                                                                                                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modrinthProjectId`   | Modrinth project id (not the slug). Empty: nothing is uploaded to Modrinth.                                                                                                                              |
| `curseforgeProjectId` | CurseForge numeric project id. Empty: nothing is uploaded to CurseForge.                                                                                                                                 |
| `publishServerPack`   | Upload the server pack to CurseForge as a child of the client file. Every server mod must be redistributable.                                                                                            |
| `bundled`             | Mods allowed to ship as a jar, per platform, mapped to why that is allowed, for example `"curseforge": { "some-mod": "MIT, https://example.com/license" }`. `task build` fails on any other bundled jar. |

## Override folders

| Path                                    | Goes to                          |
| --------------------------------------- | -------------------------------- |
| `config/`, `defaultconfigs/`, `kubejs/` | everyone (listed in `overrides`) |
| `.pakku/overrides/`                     | everyone                         |
| `.pakku/client-overrides/`              | client only                      |
| `.pakku/server-overrides/`              | server only                      |

Do not place the same path in two of these (Pakku issue #120).

Pakku issue #141: `!` exclusions in `client_overrides`/`server_overrides` do not apply to paths already included by `overrides`. If you need side-specific KubeJS folders, list each side's folders fully in its own override list instead of excluding.

## Default options

`config/defaultoptions/` ships first-launch game options and key bindings through the Default Options mod; see the [guide](../guides/default-options.md).

Every pack must set the base options and keep KubeJS's web server off (`kubejs/config/web_server.json`).

## Crash Assistant

`config/crash_assistant/config.toml` is shipped with the pack. `task packs:new` sets `modpack_name`, `modpack_creators`, `help_link` and `formulation_type`. Keep `modpack_creators` non-empty: an empty list makes every player a creator. Commit `config/crash_assistant/modlist.json` after the creator's first launch.

## Other files

| File                         | Purpose                                                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Taskfile.yml`               | Task definitions and the pinned `PAKKU_*` and `AUTHLIB_*` versions and hashes.                                                                              |
| `mise.toml`                  | Pinned Java 21, Node 26, pnpm, Task, uv.                                                                                                                    |
| `packs/.gitignore`           | Which game files in a pack folder are never committed.                                                                                                      |
| `packs/<id>/CHANGELOG.md`    | Keep a Changelog format; releases promote `## [Unreleased]`.                                                                                                |
| `packs/<id>/site.json`       | Optional words and links for the pack's [public page](../guides/pack-site.md).                                                                              |
| `packs/<id>/site-names.json` | Generated: item names for the quests on that page.                                                                                                          |
| `templates/site/`            | HTML, CSS, script and font of the public pages.                                                                                                             |
| `server/.env`                | Local server settings (gitignored, copy of `server/.env.example`).                                                                                          |
| `server/<id>.env`            | Optional, gitignored: settings for one pack, read after `server/.env`.                                                                                      |
| `.env`                       | Local credentials (gitignored): `MODRINTH_TOKEN`, `CURSEFORGE_TOKEN`, `CURSEFORGE_API_KEY`, `MODDEX_TOKEN` (optional).                                      |
| `.mcp.json`                  | The `moddex` MCP server for AI agents (`scripts/moddex_mcp.py`, run with `uv`). It does not read `.env`: export `MODDEX_TOKEN` in the shell to use a token. |
| `t3.json`                    | For [T3 Code](https://t3.codes): runs `task setup` in new worktrees, once you import it under Settings > Projects > Actions.                                |

## Verify it worked

`task doctor PACK=<id>` reports no stale or duplicate entries, and `task build PACK=<id>` produces a pack with the intended sides.
