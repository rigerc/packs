# Pakku reference

Use this when you need a Pakku command or config fact. Pakku is not indexed in Context7; the full docs are at https://juraj-hrivnak.github.io/Pakku/ (source: `docs/topics/` in the Pakku repository). This page condenses what BastionPack uses. Pinned version: 1.6.0 (see `Taskfile.yml`).

Prefer the `task` wrappers (`task mods:add` etc.). Call Pakku directly with `java -jar ../../pakku.jar <command>` from the pack folder `packs/<id>/`; it works on the `pakku.json` there. `-y` is a global flag and goes before the subcommand.

## Commands used

| Command                              | Use                                                                                                         |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `fetch`                              | Download the mods listed in the lock into `mods/`. `task setup` runs it.                                    |
| `add <slug...>`                      | Add mods (and their dependencies). `add prj --cf <slug>` adds a CurseForge project (needs an API key).      |
| `rm <slug...>`                       | Remove mods.                                                                                                |
| `update -a`                          | Update all mods.                                                                                            |
| `export`                             | Write `build/modrinth/*.mrpack` (and `build/curseforge/*.zip` for multiplatform, `build/serverpack/*.zip`). |
| `diff`                               | Compare two lock files; `--markdown` for changelog text.                                                    |
| `cfg -v <version>`                   | Set the pack version.                                                                                       |
| `cfg prj -s BOTH <slug>`             | Set a project's side (flag before the slug). Writes `pakku.json`.                                           |
| `cfg prj -r <slug>`                  | Mark a project redistributable.                                                                             |
| `set -t <target>`                    | Set target: `modrinth`, `curseforge` or `multiplatform`.                                                    |
| `credentials set --cf-api-key <key>` | Store a CurseForge API key (only for CurseForge access).                                                    |
| `status`, `insp`                     | Inspect state and projects.                                                                                 |

`GITHUB_ACCESS_TOKEN` in the environment raises GitHub API rate limits.

## pakku.json project properties

`type`, `side` (`CLIENT|SERVER|BOTH`), `update_strategy` (`LATEST|FLEXVER|NONE`), `redistributable`, `subpath`, `aliases`, `export`. Top level: `name`, `version`, `overrides`, `client_overrides`, `server_overrides`, `export_server_side_projects_to_client` (default false).

## Behaviors that matter

- In multiplatform packs, a project missing on the current platform is included as an override if redistributable, otherwise dropped. Both exit 0; `task build` checks the result.
- `set -t multiplatform` does not link mods already in the lock; `task mods:link` adds each again. That can pick a newer version, which the task reports.
- Without a CurseForge API key, adding and updating skip CurseForge. Exporting and fetching linked mods needs no key.
- The key is `CURSEFORGE_API_KEY`, else the one in `~/.pakku/credentials`.
- `SERVER` mods are left out of the CurseForge zip unless `export_server_side_projects_to_client` is true.
- Side detection comes from Modrinth metadata and can be wrong.

## Known issues and mitigations

| Issue | Problem                                                                              | What the template does                                           |
| ----- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| #131  | Modrinth side detection was wrong (Create became `SERVER`). Fixed in 1.6.0.          | `task doctor` still cross-checks sides against Modrinth.         |
| #157  | GitHub-hosted mods were dropped from exports without a prior fetch. Fixed in 1.6.0.  | `task build` still runs `pakku fetch` before exporting.          |
| #141  | `!` exclusions in side override lists do not apply to paths included by `overrides`. | List side-specific folders fully per side.                       |
| #120  | Same path in `overrides` and `.pakku/server-overrides/` picks an arbitrary winner.   | `task doctor` warns.                                             |
| -     | Some eight-digit CurseForge file ids get a wrong download address in the lock.       | `task doctor` warns; the CurseForge zip uses ids.                |
| #142  | No regeneration for lock merge conflicts.                                            | [lockfile-merge-conflict](../guides/lockfile-merge-conflict.md). |
| #150  | No "export only Modrinth" flag.                                                      | `task build` makes and checks both.                              |
| -     | `pakku fork` (new in 1.6.0) produces packs that PandoraLauncher refuses to import.   | Not used.                                                        |

## Verify it worked

`task doctor` confirms `pakku.jar` matches the pinned 1.6.0 checksum, and `task setup` prints `pakku 1.6.0: present` (or `downloaded` the first time).
