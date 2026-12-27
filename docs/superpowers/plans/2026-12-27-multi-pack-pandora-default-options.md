# Multiple packs, PandoraLauncher, default options, CurseForge and world pregeneration

**Goal:** One repository holds several packs under `packs/<id>/`. PandoraLauncher replaces Prism as the development launcher. Every pack ships default game options that never overwrite a player's own settings. One `task build` exports the pack for Modrinth and CurseForge plus a server pack, and checks all three. One command makes a pregenerated world for a pack, ready to play in the launcher, using Distant Horizons with or without Turbo for Distant Horizons (DHTurbo).

**Order:** five pull requests, each leaving `main` releasable. Default options follows Pandora because its files are captured in a running dev instance. CurseForge comes last so that every mod, including Default Options, is linked in one pass. World pregeneration comes after Pandora, because the finished world goes into the dev instance's `saves/`.

1. Multi-pack layout
2. Pandora replaces Prism
3. Default options
4. CurseForge and exports
5. World pregeneration

## Verified facts this plan relies on

| Fact                                                                                                                                                                                                                                                                                                          | How it was checked                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Pakku 1.5.0 `cfg` and `export` work from `packs/<id>/` with `pakku.jar` at the repo root; output and cache go to `packs/<id>/build/`.                                                                                                                                                                         | Run in a scratch copy                                                              |
| Pakku deletes unknown keys when it rewrites `pakku.json`, so our own metadata cannot live there.                                                                                                                                                                                                              | Run in a scratch copy                                                              |
| `default-options` 21.1.8 and `balm` 21.0.68 exist for 1.21.1 NeoForge. `pakku add default-options` pulls in Balm and sets the sides to `CLIENT` and `BOTH`.                                                                                                                                                   | Run in a scratch copy                                                              |
| Default Options copies `options.txt` and `servers.dat` only when the target is missing. Key bindings become the new defaults without replacing keys already present in `options.txt`. Files in `config/defaultoptions/extra/` are copied when missing.                                                        | Mod source, branch `1.21.1`                                                        |
| `.gitignore` has a bare `options.txt`, which also ignores `config/defaultoptions/options.txt`. Its bare `mods/` ignores `.pakku/overrides/mods/`, the documented place for manual jars.                                                                                                                       | `git check-ignore`                                                                 |
| Pandora has no pre-launch command. It can start an instance with `pandora_launcher --run-instance <name>`, also when it is already open.                                                                                                                                                                      | Pandora source                                                                     |
| Pandora instances are `<data>/PandoraLauncher/instances/<name>/` with `info_v1.json` and `.minecraft/`. It reloads `info_v1.json` when the file changes.                                                                                                                                                      | Pandora source, local install                                                      |
| While the game runs, Pandora moves `mods/` to `<instance>/original_mods` and restores it afterwards, discarding changes made to `mods/` in between.                                                                                                                                                           | Pandora source                                                                     |
| Pandora's Pakku import accepts a GitHub folder link and follows only commits that touch that folder. It fails on a repository link when the repository has several packs. Importing a local folder is a one-time snapshot.                                                                                    | Pandora source                                                                     |
| The Pakku import is on `rigerc/PandoraLauncher`, branch `feature/pakku-updates`. No upstream pull request was found, so official Pandora builds cannot import Pakku packs, only `.mrpack`.                                                                                                                    | Git remotes, `gh pr list`                                                          |
| `pakku set -t multiplatform` does not link existing mods. Exporting then exits 0, but the CurseForge zip has an empty manifest and all 16 jars in `overrides/mods`. CurseForge rejects packs that bundle mods it hosts.                                                                                       | Run in a scratch copy; CurseForge article 9000197908                               |
| Adding a mod again links it. All 17 mods link; only FerriteCore needs an explicit slug (`ferrite-core` on Modrinth, `ferritecore` on CurseForge). The zip then has every exported mod in its manifest and no jars.                                                                                            | Run in a scratch copy, Pakku 1.5.0 and 1.6.0                                       |
| Linked files are byte-identical on both platforms, except KubeJS: same file name, different contents.                                                                                                                                                                                                         | SHA-1 values in the scratch lock                                                   |
| Exporting and fetching linked mods works without a CurseForge key. `pakku update -a` without a key prints a notice, then "All projects are up to date".                                                                                                                                                       | Run in a scratch copy, Pakku 1.6.0                                                 |
| Pakku builds wrong download addresses for some CurseForge files with 8-digit IDs, in 1.5.0 and 1.6.0. Entity Culling is affected now. The manifest uses IDs, so the CurseForge zip is still correct.                                                                                                          | Scratch lock and Pakku source                                                      |
| The server pack holds the jars themselves, even for mods marked as not redistributable, and no NeoForge installer.                                                                                                                                                                                            | Pakku source and scratch export                                                    |
| Pakku 1.6.0 fixes two problems this repository works around: wrong Modrinth sides (#131) and GitHub mods dropped without a prior fetch (#157). It keeps lock version 2, which Pandora supports.                                                                                                               | Release notes, scratch export, Pandora source                                      |
| Pandora's import page takes `.mrpack` files and Pakku folders or zips, but not a CurseForge zip.                                                                                                                                                                                                              | Pandora source                                                                     |
| Distant Horizons 3.5.0 can pregenerate alone. With `chunkGeneratorMode = "INTERNAL_SERVER"` and `generatorPlan = "CHUNKS_ONLY"`, `dh pregen` saved all 4,112 requested chunks together with their distant terrain. A second run over the same area took 1 second.                                             | Real NeoForge 21.1.264 server without other mods, no Docker; region files counted  |
| With DHTurbo 1.7.2 generating, `dh pregen` covers 4,096 chunks in about 4 seconds, but saves distant terrain only, no chunks, and still reports success.                                                                                                                                                      | Same test server                                                                   |
| With `generator = "DISTANT_HORIZONS"` in `config/dhturbo-common.toml`, DHTurbo can stay installed and every chunk is saved. After switching back to `TURBO`, all 257 finished sections stayed unchanged and only the area beyond them was filled.                                                             | Same test server; database compared before and after                               |
| Saving real chunks ran at about 27 per second and took about 20 KB each, distant terrain included. A modded pack will differ.                                                                                                                                                                                 | Same test server, 12 threads shared with other test servers                        |
| `dh pregen` skips every chunk whose distant terrain already exists, for example drawn earlier by DHTurbo, and reports success after 1 second without saving any. After clearing that terrain with `/dhturbo regenerate`, it saved new chunks again.                                                           | Same test server; the second run was stopped partway                               |
| `dh pregen` takes a center in blocks and a radius in chunks, at least 32. `dh pregen status` answers over RCON. The end is only in the log: `Pregen is complete`.                                                                                                                                             | Same test server and mod source                                                    |
| DHTurbo's own `pregenServer` run also uses `dh pregen` and polls its status. The released jar accepts the same flag, `-Ddhturbo.pregen=<radius>`, but it is a benchmark: always around 0, 0, and it stops the server when done.                                                                               | `neoforge/build.gradle` and `PregenBenchmark` at `19ef70c`; run on the test server |
| DHTurbo 1.7.2 accepts Distant Horizons from 3.3.3 up to, but not including, 3.6. Both mods are on Modrinth and CurseForge. Distant Horizons has different slugs: `distanthorizons` and `distant-horizons`.                                                                                                    | Released jar; the lock file of another pack                                        |
| A linked `.minecraft` works in Pandora on Linux: the game loads, its configs appear in the pack folder, `--run-instance` works with Pandora open or closed, and `mods/` is intact after a normal exit, a killed game and a killed launcher.                                                                   | Run with a copy of `bastionpack` in an isolated Pandora folder                     |
| Pandora deletes an instance with Rust's `remove_dir_all`, which removes the link and not its target.                                                                                                                                                                                                          | Pandora source and Rust documentation; not clicked through                         |
| With the pack and Pandora on different drives, Pandora cannot move `mods/`. It logs an error and leaves `mods/` in place.                                                                                                                                                                                     | Pandora source                                                                     |
| KubeJS starts a local web server by default, on every client and server, on port 61423 (or one of the next nine). `kubejs/config/web_server.json` with `enabled: false` turns it off. KubeJS writes the file only when it or one of its four keys is missing. ProbeJS 8.0.3 does not refer to the web server. | KubeJS source, branch `2101`; game log; search in the ProbeJS jar                  |
| Pakku exports files that Git ignores. A build made after playing ships the developer's `web_server.json`, including its login token. With an empty token, KubeJS leaves its protected pages open to local programs.                                                                                           | Scratch build with a dummy token; KubeJS source                                    |
| **Not verified:** the junction on Windows, and macOS.                                                                                                                                                                                                                                                         | No such machine available                                                          |

## Decisions

The owner confirmed the Default Options mod, `.mrpack` as the main download, retiring `task init`, and the starting defaults in 3.2. They also chose to pregenerate without Chunky, to make those worlds for the launcher, and to ship Distant Horizons and DHTurbo in `bastionpack`, and a smaller default radius.

| Topic                        | Decision                                                                                                                                        | Reason                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Default options              | The Default Options mod, not a raw `options.txt` override                                                                                       | A raw override is replaced on pack updates in several launchers. The mod behaves the same everywhere.                |
| Defaults in every pack       | Every pack must ship Default Options, the base options and a disabled KubeJS web server. Each pack has its own copy, and the checks enforce it. | One rule for all packs, while a pack stays complete on its own.                                                      |
| KubeJS web server            | Off for players, servers and development, through a committed `web_server.json` with an empty token                                             | Nobody needs it by default, and a committed file also stops builds from shipping a personal token.                   |
| Pack isolation               | Each pack is complete; no shared config layer                                                                                                   | Pandora's GitHub import reads the repository as it is, so files merged in by our scripts would be missing.           |
| Pack selection               | `PACK=<id>`, else the pack folder you are in, else the only pack, else an error                                                                 | Never guess when several packs exist.                                                                                |
| Versions                     | Independent per pack, tags `<id>/x.y.z`, a `CHANGELOG.md` per pack                                                                              | Packs release on their own schedule. The repository has no tags yet, so nothing needs migrating.                     |
| Dev instance                 | `<Pandora instance>/.minecraft` links to `packs/<id>`                                                                                           | Keeps the current workflow: configs the game generates appear in Git. An import would be a snapshot.                 |
| Players                      | The `.mrpack` stays the supported download. The GitHub folder link is documented as a preview for fork builds.                                  | The link follows `main`, so it delivers unreleased changes, and the pack shows as `0.0.0-dev`.                       |
| `task init`                  | Replaced by `task packs:new`                                                                                                                    | Init turns the whole repository into one pack, which no longer fits.                                                 |
| Platforms                    | New packs target `multiplatform`. A pack can still be Modrinth-only.                                                                            | Both platforms come from one lock file.                                                                              |
| Publishing                   | A platform is published only when its project ID is in the pack's `pack.json` and its token secret is set                                       | Replaces the repository-wide `ENABLE_CURSEFORGE` and `CURSEFORGE_ID` variables, which cannot describe several packs. |
| CurseForge upload            | Our own script, like the Modrinth one                                                                                                           | The current third-party action targets the retired Node 12 runtime and has never run here.                           |
| Bundled jars                 | The build fails on any bundled jar that is not listed in `pack.json`                                                                            | Bundling redistributes someone's mod, and Pakku does it without failing.                                             |
| Existing pack                | Becomes `packs/bastionpack` and stays the base for new packs                                                                                    | The compose project keeps the name `bastionpack`, so its world volume is kept.                                       |
| Pregeneration                | Distant Horizons does it; no Chunky                                                                                                             | It saves the chunks and the distant terrain in one pass, so a second mod adds nothing.                               |
| Distant Horizons and DHTurbo | Added to `bastionpack`, so new packs get them too                                                                                               | Chosen by the owner. A pack can still remove them; `world:pregen` then stops with an error.                          |
| DHTurbo during pregeneration | Switched to `DISTANT_HORIZONS` for the run, then back                                                                                           | Otherwise no chunks are saved. Afterwards it draws the terrain beyond the pregenerated area.                         |
| Pregenerated worlds          | Made on a throwaway server on this computer, then moved to `packs/<id>/saves/<name>`                                                            | They are for playing in the launcher. The pack's Docker server and its world are never touched.                      |
| Throwaway server             | NeoForge started directly with the pinned Java, not Docker                                                                                      | Works without Docker, needs no RCON, and the world files are directly readable for checking.                         |

## Target layout

```text
Taskfile.yml  package.json  pakku.jar  scripts/  docs/  oxlint-plugin/  server/
packs/
  .gitignore                 # all Minecraft ignore rules, anchored per pack
  bastionpack/
    pakku.json  pakku-lock.json  CHANGELOG.md  README.md
    pack.json                # publishing IDs and allowed bundled jars, see 4.1
    config/defaultoptions/   # options.txt, keybindings.txt, optional servers.dat and extra/
    kubejs/  .pakku/
    mods/                    # gitignored
    build/                   # gitignored: modrinth/, curseforge/, serverpack/
```

## Phase 1: multi-pack layout

### 1.0 Update Pakku to 1.6.0

- Pin `PAKKU_VERSION` 1.6.0 with SHA-256 `eb5113f69f1fb4bf11aa443884cf6c558f819790fdb971df891348d2a4df5c1e`.
- Compare the `.mrpack` before and after. Run `pakku sync` once to correct stored sides and review the result.
- Keep `doctor`'s side check and the fetch before export. Update the known-issues table in `docs/reference/pakku.md`.
- Do not use the new `pakku fork`: Pandora refuses to import forked packs.

### 1.1 Paths and pack selection

- `scripts/lib/paths.ts`: `repoRoot()` looks for `Taskfile.yml` instead of `pakku.json`.
- New `scripts/lib/packs.ts`: `listPacks(root)`, `resolvePack({ root, pack, cwd })` returning `{ id, dir }`, `changedPacks(root, base)`. IDs match `^[a-z0-9][a-z0-9-]*$`; reject anything else before building a path.
- `scripts/lib/pakku.ts`: make `cwd` required. A default would silently act on the wrong pack.
- `Taskfile.yml`: pass `PACK` and Task's `USER_WORKING_DIR` to every pack task.
- New errors with matching troubleshooting headings: `pack-not-selected`, `pack-not-found`, `pack-id-invalid`.

### 1.2 Move the pack

- `git mv` these into `packs/bastionpack/`: `pakku.json`, `pakku-lock.json`, `config`, `kubejs`, `.pakku`, `CHANGELOG.md`.
- Move the Minecraft rules to `packs/.gitignore`, anchored as `/*/...`. Fix the two faulty rules (`/*/options.txt`, `/*/mods/`), allow `/*/icon.png`, and re-include `/*/config/defaultoptions/**`.
- Update the path patterns in `.oxlintrc.json` and `.oxfmtrc.json`, and the `check:types` task.
- Add a `git check-ignore` test. Ignored: `kubejs/config/web_server.json` (it holds an auth token), `options.txt`, `mods/x.jar`. Tracked: `config/defaultoptions/options.txt`, `.pakku/overrides/mods/x.jar`.

### 1.3 Split repo root from pack directory

| Uses the pack directory                                                        | Uses the repo root                                                     |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `build`, `mods`, `publish-modrinth`, `smoke`, `summary`, pack part of `doctor` | `setup`, `check-docs`, `hooks:install`, git calls, user agent, authlib |

- `release.ts`: `task release PACK=<id> -- x.y.z`. Tag `<id>/x.y.z`, commit `chore(<id>): release x.y.z`, stage only that pack's changelog.
- `lib/semver.ts`: `previousReleaseTag` takes the pack ID and ignores other packs' tags. `build.ts` and `release-notes.ts` strip the prefix.
- `summary.ts`: read `<tag>:packs/<id>/pakku-lock.json`.
- `publish-modrinth.ts`: read the project ID from `pack.json`. Remove `MODRINTH_PROJECT_ID`; one repository-wide ID could publish a pack to another pack's project.
- `doctor`: check the tools once, then the selected pack, or every pack with `task doctor ALL=true`.
- `setup`: install the tools, then fetch mods for the selected or only pack.

### 1.4 New and list commands

- `task packs:list`: ID, name, Minecraft and loader version, latest release.
- `task packs:new -- <id> [--from bastionpack] --name ... --author ... --creators ...`: copies the Git-tracked files of the source pack, then writes fresh metadata, changelog, README and Crash Assistant config, and an empty `pack.json`. It builds in a temporary folder and renames at the end, so a failure leaves nothing behind.
- Reuse the validation and rendering code in `init.ts`, then delete `init.ts` and its task.

### 1.5 Server

- Pass `-p <id>` to Docker Compose so each pack has its own world volume. Mount `packs/<id>/build/modrinth`.
- Load `server/.env`, then an optional `server/<id>.env`. Ignore `server/*.env`.
- One server at a time: they share port 25565 and the playit tunnel. Make `server:up` name the running pack when the port is taken.

### 1.6 Workflows

- `ci.yml`: one job for `task check` and `task test`, one that outputs the changed packs, and a matrix job per pack for build, smoke test and artifact. Changes to `scripts/`, `Taskfile.yml`, `mise.toml` or `.github/` select every pack. A final job collects the result, for branch protection.
- `ci.yml`: replace the "initialized pack" step with one that runs `packs:new` in a copy, then `task check`, `task test` and `task build`.
- `release.yml`: trigger on `*/[0-9]+.[0-9]+.[0-9]+*`, split the tag into pack and version, fail when the pack does not exist. Title the release `<name> x.y.z`.
- `mod-updates.yml`: matrix per pack, branch `bot/mod-updates-<id>`, one pull request per pack.

**Done when:** `task check`, `task test`, `task build PACK=bastionpack` and `task server:smoke PACK=bastionpack` pass; the `.mrpack` has the same mods and overrides as before the move; a second scratch pack builds without changing the first; and `task build` without `PACK` fails clearly when two packs exist.

## Phase 2: Pandora replaces Prism

### 2.1 Test the link first

Create one instance by hand with `.minecraft` linked to `packs/bastionpack`. Check that:

1. Pandora lists it with the right Minecraft and NeoForge versions.
2. The game reaches the main menu and generated configs appear in `packs/bastionpack/config`.
3. `mods/` is intact after a normal exit and after killing the game.
4. `--run-instance` works with Pandora closed and with it open.
5. Deleting the instance in Pandora leaves the pack folder untouched.

If this fails, fix it in the Pandora fork, or use a real `.minecraft` with links for `config`, `kubejs`, `defaultconfigs` and `mods`. Do not continue on an unproven link.

### 2.2 `scripts/pandora.ts`

- `task pandora:link PACK=<id>`: create or update the instance `<id>-dev`. Safe to repeat; it replaces both `setup:prism` and `prism:sync`.
    - Data folder: `PANDORA_DIR`, else the platform default (`$XDG_DATA_HOME` or `~/.local/share`, `~/Library/Application Support`, `%APPDATA%`) plus `PandoraLauncher`.
    - Build the folder under a dot-prefixed name, which Pandora ignores, then rename it.
    - `info_v1.json`: set `minecraft_version`, `loader` and `preferred_loader_version` from the lock, and keep all other fields. On creation also set `disable_file_syncing: true`, so options from other instances do not leak into the pack.
    - Use a junction on Windows. Refuse if `.minecraft` is a real folder or links elsewhere.
- `task play PACK=<id>`: `pakku fetch`, `pandora:link`, then start the instance. Binary: `PANDORA_BIN`, else `pandora_launcher` on `PATH`. This replaces Prism's pre-launch fetch.
- `mods:add`, `mods:rm`, `mods:update`: fetch afterwards, so pressing Play in Pandora also works.
- Refuse to fetch or change mods while `<instance>/original_mods` exists, because Pandora would discard the changes.
- `doctor`: report a missing, broken or outdated link and leftover `original_mods`. No instance is fine, as in CI.
- New errors: `pandora-not-found`, `pandora-link-conflict`, `pandora-out-of-sync`, `pandora-game-running`.

### 2.3 Remove Prism

- Delete `scripts/prism.ts`, its test, `.pakku/prism-overrides/`, both tasks and the three troubleshooting entries.
- Rewrite the setup steps in `README.md`, `CONTRIBUTING.md`, `AGENTS.md` and `docs/getting-started.md`. The clone can now live anywhere.
- Update the other mentions: `docs/concepts.md`, `docs/players.md`, `docs/reference/*`, the `performance-low-end`, `first-modrinth-release` and `mod-not-on-modrinth` guides, and the issue and pull request templates.
- Keep Prism in `docs/players.md` and the bug report launcher list. Players can still import the `.mrpack` there; only the development setup drops it.
- `docs/players.md`: add Pandora, with `.mrpack` import as the normal route and the folder link `https://github.com/rigerc/packs/tree/main/packs/<id>` as the preview route for fork builds.

**Done when:** a fresh clone reaches the main menu with `mise install`, `task setup`, `task play`; a loader bump followed by `task play` updates the instance; `pandora.test.ts` covers paths with spaces and apostrophes, repeated runs, kept user fields and link conflicts; and `grep -ri prism` finds only player-facing mentions and history.

## Phase 3: default options

### 3.1 Add the mod

- `task mods:add PACK=bastionpack -- default-options`, then `task doctor`. New packs inherit it through `packs:new`, and 3.3 requires it in every pack.

### 3.2 Ship a small set of defaults

- Capture with `/defaultoptions saveAll` in the dev instance, then reduce `options.txt` to deliberate choices. Minecraft fills in whatever is missing. Keep the `version:` line, so the file is not treated as coming from an ancient version.
- Starting set: skip the tutorial, the multiplayer warning and the first-launch accessibility screen; auto-jump off; GUI scale 3; master volume 60%. Leave language, render distance and fullscreen alone. Minecraft lowers the GUI scale by itself when the window is too small for it.
- Resolve key conflicts between shipped mods in `keybindings.txt`.
- Ship `servers.dat` only if the pack has a public server.
- Defaults for client mods, such as Sodium, go in `config/defaultoptions/extra/config/`.

### 3.3 Guard against mistakes

`doctor` reports:

- a warning when the mod is in the lock but `config/defaultoptions/options.txt` is missing;
- an error when `options.txt` or `servers.dat` is shipped directly through an override folder;
- a warning when the defaults contain personal values: `lastServer`, `soundDevice`, `fullscreenResolution`.

A build test confirms `overrides/config/defaultoptions/options.txt` is in the `.mrpack`.

### 3.4 Disable the KubeJS web server

- Commit `kubejs/config/web_server.json` in every pack: `{"enabled": false, "port": 61423, "public_address": "", "auth": ""}`. Remove its ignore rule and update the `check-ignore` test.
- To use the web server during development, set `enabled` to `true` and delete the `auth` line, so KubeJS makes a new token. Undo it with `git restore` before building.
- `build` stops with `kubejs-web-server-enabled` when the file is missing, `enabled` is not `false`, or `auth` is not empty. The message never prints the token. Packs without KubeJS skip this check.

### 3.5 Require the defaults in every pack

- New `scripts/lib/pack-baseline.ts` checks one pack: Default Options is in the lock, `options.txt` sets each base option from 3.2, and the web server is off. A pack may choose another value for a base option, but may not leave it out.
- `doctor` reports violations as errors. A test runs the check on every folder under `packs/`, so CI covers new packs too.
- `packs:new` copies the files from the source pack and runs the same check on the result.

### 3.6 Document it

- New guide `docs/guides/default-options.md`: capture, reduce, test, ship. To test, delete `packs/<id>/options.txt` and run `task play`.
- Explain the base options every pack must set, and the web server switch from 3.4.
- State the limits: `options.txt` defaults apply only on a first launch, and players who sync `options.txt` between Pandora instances keep their synced values. Pandora does not sync it by default.

**Done when:** importing the `.mrpack` into a new Pandora instance starts with the pack's defaults; a changed option and a changed key both survive updating to a newer build; the server smoke test still passes with Balm installed; the game log no longer reports a KubeJS web server, and `web_server.json` is unchanged after playing; and a pack without the defaults fails `task test`.

## Phase 4: CurseForge and exports

### 4.1 Pack metadata

`pack.json` per pack, validated when read:

```json
{
    "modrinthProjectId": "",
    "curseforgeProjectId": "",
    "publishServerPack": false,
    "bundled": {
        "curseforge": { "some-mod": "MIT, https://example.com/license" },
        "modrinth": {}
    }
}
```

`bundled` names each mod that may ship as a jar on that platform, and why that is allowed.

### 4.2 Link the mods

- `task mods:link PACK=<id> [-- <modrinth-slug>=<curseforge-slug>]`: re-adds every mod that lacks one of the platforms, then lists what is left. Explicit pairs handle different slugs.
- Set `bastionpack` to `multiplatform`, link all mods, and pass `ferrite-core=ferritecore`. Check sides afterwards: linking changed ProbeJS from `CLIENT` to `BOTH` in the lock, which `pakku.json` already overrides.
- `mods:add` reports a mod that was found on only one platform.
- `mods:add`, `mods:link` and `mods:update` stop when a multiplatform pack has no CurseForge key. Otherwise Pakku quietly skips CurseForge and the platforms drift apart.
- The key is `CURSEFORGE_API_KEY` in `.env`, or the one already stored by `pakku credentials set`. It is separate from the upload token.

### 4.3 Exports

`task build PACK=<id>` runs `pakku export` once and reports each file:

| Export      | File                      | Made when                                 | Used for                                                                    |
| ----------- | ------------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| Modrinth    | `build/modrinth/*.mrpack` | target is `modrinth` or `multiplatform`   | Modrinth, GitHub Release, local server, all launchers that import `.mrpack` |
| CurseForge  | `build/curseforge/*.zip`  | target is `curseforge` or `multiplatform` | CurseForge, GitHub Release                                                  |
| Server pack | `build/serverpack/*.zip`  | `SERVERPACK=true`                         | Hosts that need a plain folder of server files                              |

Pakku always writes the server pack; without `SERVERPACK=true` the build removes it, as it does now.

New `scripts/lib/exports.ts` checks every file against the lock and fails the build when:

- an expected export is missing, since Pakku can exit 0 after a partial failure;
- an exported mod is absent from both the manifest and the bundled jars;
- a jar is bundled without an entry in `bundled` or a file in `.pakku/*overrides/mods`;
- a mod with `export: false`, such as ProbeJS, or a mod for the wrong side is included;
- the name, version, Minecraft version or loader version differs from the pack.

`doctor` also warns about mods missing on a target platform, files that differ between platforms, and wrong CurseForge addresses. A difference like KubeJS's is a warning, not an error, because the author can publish separate builds.

Tests use small generated archives: correct, unlinked, missing mod, unlisted jar, ProbeJS included. The unlinked case reproduces the failure found above.

### 4.4 Publish

- New `scripts/publish-curseforge.ts` and `task publish:curseforge PACK=<id> -- [--dry-run] [--version x.y.z]`, sharing its structure with the Modrinth script. It sends the changelog as Markdown, the release type, and game version IDs looked up from the API.
- The upload API returns only a file ID. Unlike Modrinth, it documents no way to list existing files, so a retry could upload twice. Record the file ID on the GitHub Release and skip the upload when it is there.
- Upload the server pack as a child of the client file (`parentFileID`) only when `publishServerPack` is true. The build then also requires every server mod to be redistributable. The API documents `parentFileID` but not this use, so confirm it on the first upload.
- `release.yml`: attach the `.mrpack` and CurseForge zip to the GitHub Release, then publish to each configured platform as separate steps. One failing must not block the other. Remove the third-party action and the old variables.
- `mod-updates.yml`: pass the `CURSEFORGE_API_KEY` secret. For a multiplatform pack without it, skip that pack with a notice instead of opening a partial update. Run Pakku through `task mods:update`, not the jar directly.
- `ci.yml` needs no CurseForge secret, so pull requests from forks still build.

| Name                 | Kind   | Needed for                              |
| -------------------- | ------ | --------------------------------------- |
| `CURSEFORGE_API_KEY` | secret | Finding and updating mods on CurseForge |
| `CURSEFORGE_TOKEN`   | secret | Uploading a release to CurseForge       |

### 4.5 Test the exports

- Every CI run: check all exports, and boot a server from the `.mrpack` as today.
- Release runs: also boot a server from the CurseForge zip, using the server image's `AUTO_CURSEFORGE` type with `CF_MODPACK_ZIP` and `CF_SLUG`. This is documented but not tried yet. Run both boots as parallel jobs.
- Before the first CurseForge release: import the zip in the CurseForge app by hand and reach the main menu.

### 4.6 Documentation

- Rewrite `docs/guides/enable-curseforge.md` around `mods:link` and `pack.json`, and drop its "unverified" warning once 4.5 passes.
- Update `mod-not-on-modrinth.md` (path B) and add the reverse case, a mod that is missing on CurseForge. Such a jar must be on CurseForge's approved list, or the pack is rejected.
- Add the export table to `docs/reference/pakku.md`, and the secrets to `docs/reference/workflows.md`.
- `docs/players.md`: Pandora users install the `.mrpack` or use its CurseForge browser, because it cannot import a CurseForge zip from disk.

**Done when:** `task build PACK=bastionpack SERVERPACK=true` writes three verified files; the CurseForge zip lists every exported mod and bundles no jars; an unlinked mod fails the build with its name; a Modrinth-only pack still builds without a CurseForge key; both server boots pass; and `task publish:curseforge -- --dry-run` prints a valid payload without the token.

## Phase 5: world pregeneration

Works for packs with Distant Horizons, with or without DHTurbo.

### 5.1 Add the mods to `bastionpack`

- `task mods:add PACK=bastionpack -- distanthorizons turbo-for-distant-horizons`. For CurseForge, link the first one with `task mods:link PACK=bastionpack -- distanthorizons=distant-horizons`.
- Keep both on side `BOTH`: the server creates the distant terrain and sends it to players.
- Update them together. The smoke test catches a Distant Horizons version that DHTurbo does not accept.
- Do not ship the pregeneration settings in the pack. They belong only to the throwaway server.

### 5.2 `scripts/pregen.ts`

`task world:pregen PACK=<id> -- <name> [--radius 64] [--seed S] [--dimension minecraft:overworld] [--zip]`

The radius is in chunks. The default covers 128 by 128 chunks (2,048 by 2,048 blocks), about 16,400 in total: roughly 330 MB, and 10 minutes at the measured speed.

1. **Check:** the name is a plain folder name, Distant Horizons is in the lock, the radius is at least 32, `saves/<name>` does not exist, and there are 20 KB per chunk plus 3 GB free.
2. **Prepare:** in `packs/<id>/build/pregen/<name>/`, unpack the pack's server export and install the NeoForge version from the lock. Write `server.properties` (local address only, free port, seed, no watchdog limit) and set `chunkGeneratorMode = "INTERNAL_SERVER"`, `generatorPlan = "CHUNKS_ONLY"` and, with DHTurbo, `generator = "DISTANT_HORIZONS"`. These settings stay in this folder; the pack's own configs do not change.
3. **Run:** start the server, read the spawn point, and send `dh pregen start` to its console. Use 0, 0 in the End and an eighth of the overworld position in the Nether. Show the progress from the log. Succeed only on `Pregen is complete`. Fail when the server exits or after 10 minutes without progress.
4. **Repeat:** run it a second time, which only fills gaps. Distant Horizons can report completion while its last sections are still running.
5. **Verify:** stop the server and count the finished chunks in the region files. A running server may not have written them all. Load a few missing chunks once with `forceload`; fail when chunks are still missing.
6. **Deliver:** move the world to `packs/<id>/saves/<name>` in one step. With the Pandora link it then appears under Singleplayer. `--zip` also writes `packs/<id>/build/worlds/<name>.zip`, to unpack into the `saves/` folder of any launcher. Print the area, chunk count, size and time.

- `Ctrl+C` stops the server properly. The same command continues an interrupted run; a different seed for an unfinished world is an error.
- Repeat `--dimension` for more than one dimension.
- An existing world in `saves/` is never changed or replaced.
- `saves/` is ignored by Git and is not part of any export, so the `.mrpack` stays small.
- New errors: `pregen-needs-distant-horizons`, `pregen-world-exists`, `pregen-disk-space`, `pregen-server-failed`, `pregen-stalled`, `pregen-incomplete`.

### 5.3 Tests and documentation

- `pregen.test.ts` uses a fake server process with output recorded on the test server: with and without DHTurbo, server exit, stall, continue after an interruption, and "complete" with a few or with all chunks missing. A small region file fixture covers the counting.
- New guide `docs/guides/pregenerate-world.md`: make a world, play it in Pandora, share the zip, continue after an interruption. Settle the mods that change world generation first, because existing chunks do not change.
- Link the guide from `getting-started.md`, `players.md` (installing a shared world zip) and `performance-low-end.md`. Add the task to `docs/reference/tasks.md` and `AGENTS.md`.

**Done when**, on `bastionpack` and on a scratch pack with Distant Horizons alone: `--radius 32` delivers a world with every requested chunk; interrupting it and running it again completes the same world; the pack's own config files are unchanged; the world opens in single-player with its terrain, and DHTurbo draws beyond it without changing it; and a pack without these mods gets the clear error.

## Risks

| Risk                                                      | Mitigation                                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| The `.minecraft` link misbehaves in Pandora               | Tested first in 2.1, with a fallback                                                                           |
| Rewriting `.gitignore` exposes private or generated files | The `check-ignore` test lands in the same commit as the rewrite                                                |
| A build ships a developer's KubeJS token                  | The committed file has no token, and `build` refuses any other                                                 |
| A release or publish hits the wrong pack                  | The pack comes from the tag, the project ID from that pack's `pack.json`, with no repository-wide default      |
| Renaming a pack ID breaks tags, volumes and update links  | Document IDs as permanent; change the display name instead                                                     |
| A CurseForge export bundles mods without permission       | The build fails on unlisted jars                                                                               |
| Updates run without a key and the platforms drift apart   | Tasks and the weekly workflow stop or skip, and `doctor` compares platforms                                    |
| A CurseForge retry uploads the same release twice         | The file ID is recorded on the GitHub Release                                                                  |
| CI time grows with the number of packs                    | Only changed packs are built                                                                                   |
| Pregeneration fills the disk                              | Free space is checked before starting                                                                          |
| Pregeneration reports success but saved no chunks         | DHTurbo is switched over for the run, every run starts with a new world, and the chunks are counted afterwards |

## Out of scope

- Shared mod sets or config layers between packs.
- Loaders other than NeoForge.
- A `release/<id>` branch so the Pandora folder link follows releases instead of `main`. Worth adding if players start using that link.
- Upstreaming the Pakku import to Pandora, or adding CurseForge zip import there.
- Fixing Pakku's CurseForge address bug upstream. Worth reporting; `doctor` flags affected mods until then.
- Pregenerating packs without Distant Horizons.
- Pregenerating the Docker server's world, or extending a finished world. A finished world can be copied to a server by hand.
- Bundling a world in the `.mrpack` or CurseForge zip, which would add hundreds of megabytes.
