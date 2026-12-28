# Import LunarShore into BastionPack

**Goal:** Add `packs/lunarshore` as a complete BastionPack-compatible pack, using the generated Pakku pack from `/home/bond/.t3/projects/pakku-space/packs/lunarshore` as the source of mods and custom configs, and `packs/bastionpack` as the base for pack tooling and conventions.

**Scope:** Import the existing pack. Do not update, link, remove or add mods unless a build check requires it. Do not publish either export or the server pack.

**Source:** `/home/bond/.t3/projects/pakku-space/packs/lunarshore`

**Target:** `packs/lunarshore` (pack name `LunarShore`)

## Verified facts

| Fact | Evidence |
| --- | --- |
| The source has 379 lock projects: 372 mods, 4 shaders, 2 resource packs and 1 data pack, for Minecraft 1.21.1, NeoForge 21.1.268, target `multiplatform`. | Source `pakku-lock.json` |
| The source has 513 tracked files under `config/`, including deliberate overrides that are normally generated or ignored: `defaultoptions/options.txt`, `defaultoptions/keybindings.txt`, `defaultoptions/extra/config/litematica.json`, `DistantHorizons.toml`, `dhturbo-common.toml`, `c2me.toml`, `fml.toml`, `embersatlas/client.json`, `sodium-options.json`, `iris.properties`, `streamsreflowing.properties`, `quickskin-nicknames.txt`, and many `*-client.toml` files. | `git ls-files packs/lunarshore/config` in the source repo |
| `packs/.gitignore` currently ignores **93** of those 513 source config files. | `git check-ignore --no-index` against the source config list |
| `packs/.gitignore` ignores `resourcepacks/` but not `shaderpacks/` or `datapacks/`; the source ignores all three. | Compare `packs/.gitignore` with the source `.gitignore` |
| The source `config/defaultoptions/options.txt` has all six keys required by `checkBaseline`: `tutorialStep`, `skipMultiplayerWarning`, `onboardAccessibility`, `autoJump`, `guiScale`, `soundCategory_master`. Its custom values include FPS 60, GUI scale 3 and master volume 1.0. | Source `options.txt`; `scripts/lib/pack-baseline.ts` |
| The source has no personal values in `config/defaultoptions/options.txt`: `lastServer` is empty, `soundDevice` is `""`, and `fullscreenResolution` is absent. | Source `options.txt`; `checkDefaultOptions` in `scripts/doctor.ts` |
| The source KubeJS tree is only `kubejs/config/web_server.json`, with the web server off and an empty token. | Source `kubejs/config/web_server.json` |
| The base mods absent from the source are `crash-assistant`, `jei`, `probejs` and `spark`. `spark` was deliberately removed from LunarShore. JEI is incompatible with the source's EMI + TooManyRecipeViewers setup. | Source `pakku-lock.json`; source `NOTES.md`; base `pakku-lock.json` |
| The source `.pakku/` contains only the tracked `server-overrides/user_jvm_args.txt` (10 GB heap, ZGC). Its `shelf/` is ignored working state. | Source `git ls-files .pakku`; source `NOTES.md` |
| The source built exports bundle 13 jar mods in the Modrinth `.mrpack` and 21 jar mods in the CurseForge `.zip`, plus the `SPBR_Legacy` resource pack and `VeinMiner` data pack as zip files. | `unzip -Z1` on the source `build/` archives |
| `task packs:new` copies only Git-tracked files from the base pack and renders new metadata, `CHANGELOG.md`, `README.md`, `pack.json` and Crash Assistant config. It fails if the result does not pass `checkBaseline`. | `scripts/lib/pack-new.ts` |
| The source `pakku-lock.json` is a generated lock file (v2, target `multiplatform`). It must not be edited by hand after import. | Source lock; repo `AGENTS.md` |

## Decisions

| Topic | Decision | Reason |
| --- | --- | --- |
| Creation path | Create with `task packs:new -- lunarshore --from bastionpack ...`, then overlay the source pack. | Follows the multi-pack workflow and gives us the expected metadata, changelog, `pack.json` shape and baseline checks. |
| Pack identity | ID `lunarshore`; display name `LunarShore`; version stays `0.0.0-dev`; `author` and `creators` use the source pack's public identity (`rigerc` / `Rigerc` are the proposed defaults; confirm before creating). | IDs are permanent; versions are applied at build/release time. |
| Mod set | Keep the source `pakku-lock.json` verbatim as the generated source of truth. Keep all 13 source `pakku.json` project entries. Do **not** re-add base-only mods (`crash-assistant`, `jei`, `probejs`, `spark`). | The source is the curated mod set. Re-adding JEI breaks EMI/TMRV compatibility; adding Spark reverses a deliberate removal. Future mod changes go through `task mods:*`. |
| `pakku.json` overrides | Use `["config", "defaultconfigs", "kubejs", "!kubejs/probe/**"]`: source list plus the base exclusion. | Keeps the source override layout and prevents ProbeJS output from being shipped if ProbeJS is ever added. |
| `export_server_side_projects_to_client` | Keep `true`. | The source needs server-only worldgen mods on singleplayer clients; this is documented in source `NOTES.md`. |
| Source configs | Copy all 513 tracked source config files, without pruning stale/mod-specific files. | The request is to retain custom configs; the source notes and config history are intentional. |
| Base config leftovers | Remove the base `config/crash_assistant/config.toml` and `config/defaultoptions/extra/config/DistantHorizons.toml`. The source's `config/DistantHorizons.toml` is the authoritative Distant Horizons config and already disables its auto-updater. | Crash Assistant is not in the source mod set; the base Default Options Distant Horizons extra is redundant when the main config is shipped. |
| KubeJS | Keep the base KubeJS scaffold (`client_scripts/client.js`, `server_scripts/example.js`, `startup_scripts/startup.js`, `config/common.json`, `config/client.json`, `jsconfig.json`, `packicon.png`, `README.txt`) and the source-off `config/web_server.json`. | The source only has `web_server.json`; the base scaffold provides the standard developer placeholders and does not change gameplay. |
| Default options | Keep the source `config/defaultoptions/*` files as-is. | They already satisfy the baseline and hold the pack's deliberate first-launch defaults and key bindings. |
| `keybind-shares.json` and `NOTES.md` | Copy both to the pack root. Add a short note at the top of `NOTES.md` that the original `just` commands and paths describe the old pakku-space repo. Do not copy `client_jvm_args.txt` or `site-names.json`. | `NOTES.md` documents the licensing and behavior decisions; `keybind-shares.json` is referenced by it. The other two files are old workflow artifacts. |
| Server JVM args | Keep `.pakku/server-overrides/user_jvm_args.txt`. | It is a source override for the server pack (10 GB, ZGC). |
| `packs/.gitignore` | Add `/*/shaderpacks/` and `/*/datapacks/`; force-add the source config tree so the 93 currently ignored files are tracked. | Fetched shaders/datapacks must stay untracked, while the deliberate custom configs must be in Git. |
| `pack.json` | Leave `modrinthProjectId` and `curseforgeProjectId` empty. Keep `publishServerPack: false`. Populate both `bundled` maps with every jar the exports bundle. | There is no publishing target yet; several bundled mods have restrictive or unclear licenses (see below). |
| Publishing | Do not publish or set `publishServerPack: true` during import. Review the bundled-jar licenses first, especially Ore Distribution Scanner, Ember's Atlas, Sable: Ragdoll Corpse and other All Rights Reserved jars. | Build checks enforce an allowlist, not legal permission. Source `NOTES.md` explicitly says not to publish the server pack with Ember's Atlas and to ask the Ore Distribution Scanner author before publishing archives. |

## Target layout

```text
packs/lunarshore/
  CHANGELOG.md
  NOTES.md
  README.md
  pack.json
  pakku.json
  pakku-lock.json
  config/              # all 513 source files, including ignored-by-default overrides
  kubejs/              # base scaffold + source-off web_server.json
  keybind-shares.json  # source reference for the keybinding decisions in NOTES.md
  .pakku/
    server-overrides/user_jvm_args.txt
```

`mods/`, `resourcepacks/`, `shaderpacks/`, `datapacks/`, `saves/`, `build/`, logs and launcher-generated `options.txt` stay untracked.

## Phase 1: Create the pack and merge Pakku state

### 1.1 Create the pack from BastionPack

- [ ] From the repository root, run:

    ```sh
    task packs:new -- lunarshore \
      --from bastionpack \
      --name LunarShore \
      --author rigerc \
      --creators "Rigerc" \
      --description "A Create-focused Minecraft 1.21.1 NeoForge modpack."
    ```

    Confirm `packs/lunarshore` contains the generated `pakku.json`, `pakku-lock.json`, `pack.json`, `CHANGELOG.md`, `README.md`, base `config/` and base `kubejs/`.

- [ ] Check the created identity. If the source's public author/creator names or description differ, change them now with `task packs:new` flags (or edit the generated non-generated metadata files before the import); do not reuse BastionPack's identity.

### 1.2 Merge `pakku.json` and import the generated lock

- [ ] Replace `packs/lunarshore/pakku.json` with the merged configuration:

    ```json
    {
        "name": "LunarShore",
        "version": "0.0.0-dev",
        "overrides": [
            "config",
            "defaultconfigs",
            "kubejs",
            "!kubejs/probe/**"
        ],
        "projects": {
            "create-aeronautics-explosion-physics-simulated": { "export": false },
            "forgematica": { "update_strategy": "NONE" },
            "natures-spirit": { "update_strategy": "NONE" },
            "controlify": { "side": "CLIENT" },
            "axonos-core": { "side": "CLIENT" },
            "axonos-keybinds": { "side": "CLIENT" },
            "biomespy": { "update_strategy": "NONE" },
            "construction-wands-revived": { "update_strategy": "NONE" },
            "weightworks": { "update_strategy": "NONE" },
            "create-lift-n-load": { "update_strategy": "NONE" },
            "create-rubberworks": { "update_strategy": "NONE" },
            "disenchant-anvil": { "update_strategy": "NONE" },
            "malisisdoorsreborn": { "update_strategy": "NONE" }
        },
        "export_server_side_projects_to_client": true
    }
    ```

    Copy the 13 `projects` entries exactly from the source `pakku.json`; do not add the base `probejs` entry.

- [ ] Copy the generated source lock verbatim:

    ```sh
    PAKKU_SPACE=/home/bond/.t3/projects/pakku-space
    cp "$PAKKU_SPACE/packs/lunarshore/pakku-lock.json" packs/lunarshore/pakku-lock.json
    ```

    Verify the header still says `target: multiplatform`, `mc_versions: ["1.21.1"]`, `loaders.neoforge: 21.1.268`, and 379 projects. Do not hand-edit this file; use `task mods:link`, `task mods:rm`, `task mods:add` or `task mods:update` for any later lock change.

- [ ] Confirm the base-only lock entries (`crash-assistant`, `jei`, `probejs`, `spark`) are absent. Do not run `task mods:add` for them.

## Phase 2: Import custom configs, notes and server override

### 2.1 Replace the base config tree with the source config tree

- [ ] Extract only tracked source files into the new pack, replacing the generated base `config/`:

    ```sh
    rm -rf packs/lunarshore/config
    PAKKU_SPACE=/home/bond/.t3/projects/pakku-space
    git -C "$PAKKU_SPACE" archive HEAD \
      packs/lunarshore/config \
      packs/lunarshore/NOTES.md \
      packs/lunarshore/keybind-shares.json \
      packs/lunarshore/.pakku/server-overrides/user_jvm_args.txt \
      | tar -x -C packs/lunarshore --strip-components=2
    ```

    Using `git archive` avoids copying ignored or untracked source working files. It should produce 513 files under `packs/lunarshore/config/`, plus `NOTES.md`, `keybind-shares.json` and `.pakku/server-overrides/user_jvm_args.txt`.

- [ ] Confirm the base-only files are gone (not merged back):
  - `config/crash_assistant/config.toml` — Crash Assistant is not in the mod set.
  - `config/defaultoptions/extra/config/DistantHorizons.toml` — the source `config/DistantHorizons.toml` replaces it and already disables the update check.

- [ ] Confirm the source custom files are present, including:
  - `config/defaultoptions/options.txt`, `keybindings.txt` and `extra/config/litematica.json`
  - `config/DistantHorizons.toml`, `config/dhturbo-common.toml`, `config/c2me.toml`
  - `config/fml.toml` (dependency overrides for TMRV/JEI), `config/iris.properties`, `config/embersatlas/client.json`
  - `config/sodium-options.json`, `config/streamsreflowing*.properties`, `config/quickskin-nicknames.txt`

- [ ] Check that no source config file contains a real secret or personal path. (The investigation found only comments/placeholders and generic Quick Skin names; recheck if the source changes before implementation.)

### 2.2 Keep base KubeJS scaffold and disable the web server

- [ ] Keep the generated base `kubejs/client_scripts/client.js`, `server_scripts/example.js`, `startup_scripts/startup.js`, `config/common.json`, `config/client.json`, `jsconfig.json`, `packicon.png` and `README.txt`.
- [ ] Ensure `kubejs/config/web_server.json` is the source-off file:

    ```json
    {
      "enabled": false,
      "port": 61423,
      "public_address": "",
      "auth": ""
    }
    ```

    It is identical in the source and base; do not enable it or write a non-empty `auth` token.

### 2.3 Carry documentation and server override deliberately

- [ ] Keep `NOTES.md` at the pack root. Add a clear opening note that its `just` commands, paths and references to the old repo describe the original pakku-space workflow; the controls and licence/behavior decisions remain the pack's reference.
- [ ] Keep `keybind-shares.json` beside `NOTES.md`; it is the supporting list for the keybinding choices.
- [ ] Do not copy `client_jvm_args.txt` (launcher-side) or `site-names.json` (old site metadata).
- [ ] Keep `.pakku/server-overrides/user_jvm_args.txt` (`-Xmx10G`, `-XX:ReservedCodeCacheSize=512m`, ZGC options). Confirm it is not duplicated in `config/`.

### 2.4 Add the changelog entry and README link

- [ ] Under `## [Unreleased]` in `packs/lunarshore/CHANGELOG.md`, add an `### Added` entry for the import from `pakku-space`, the retained custom configs/default options, the keybinding and Distant Horizons defaults, the server JVM override, and the bundled-jar allowlist. Do not create a version section.
- [ ] Optionally link `NOTES.md` from the generated `packs/lunarshore/README.md` (the source README linked its decisions and known problems).

## Phase 3: Make custom files and ignore rules correct in Git

### 3.1 Ignore fetched shaders and datapacks

- [ ] In `packs/.gitignore`, add `/*/shaderpacks/` and `/*/datapacks/` beside the other Minecraft fetched/generated directories. `resourcepacks/` is already ignored.
- [ ] Update `scripts/gitignore.test.ts` to assert both new paths are ignored for every pack (for example `shaderpacks/x.zip` and `datapacks/x.zip`) while existing shipped paths remain tracked.

### 3.2 Force-track the custom config files

- [ ] Stage the source config tree with force, because 93 of its files match existing ignore rules:

    ```sh
    git add -f packs/lunarshore/config
    ```

    Add the rest of the pack normally (`pakku.json`, `pakku-lock.json`, `pack.json`, `CHANGELOG.md`, `README.md`, `NOTES.md`, `keybind-shares.json`, `.pakku/server-overrides/user_jvm_args.txt`, `kubejs/`).

- [ ] Verify the index contains every tracked source config file:

    ```sh
    test "$(git ls-files packs/lunarshore/config | wc -l)" -eq 513
    ```

    Once tracked, the ignore rules no longer drop these files in clones or in future `task packs:new --from lunarshore` copies. If a needed config is later deleted and regenerated, re-add it with `git add -f`.

- [ ] Confirm no generated/local files are staged: no `mods/`, `resourcepacks/`, `shaderpacks/`, `datapacks/`, `saves/`, `build/`, `options.txt`, `.pakku/shelf/`, logs or launcher files.

## Phase 4: Populate `pack.json`

### 4.1 Keep publishing disabled

- [ ] Set `modrinthProjectId` and `curseforgeProjectId` to `""`, and keep `publishServerPack` `false`. Do not publish during this import.

### 4.2 Add the bundled jar allowlist

`checkExports` requires every jar that Pakku bundles into a platform's export to be listed under `pack.json` `bundled.<platform>` by any project key (slug, name or ID). Use the platform project's slug as the key, and a reason that states the licence/permission and why the jar is bundled. The source build's current sets are below; recheck after the first build and add any new keys it reports.

**Modrinth export (13 jars, all CurseForge-only projects):**

| `bundled.modrinth` key | Licence from jar metadata / `NOTES.md` | Why bundled / risk |
| --- | --- | --- |
| `create-stuff-additions-curios-jetpacks` | MIT | CurseForge-only |
| `create-aeronautics-physicsknife` | MIT | CurseForge-only |
| `recipe-essentials-forge-fabric` | All Rights Reserved | CurseForge-only; confirm modpack redistribution permission before publishing |
| `structure-essentials-forge-fabric` | All Rights Reserved | CurseForge-only; confirm permission |
| `easy-name-tags-rename-nametags` | All Rights Reserved | CurseForge-only; confirm permission |
| `cupboard` | All Rights Reserved | CurseForge-only dependency of Recipe Essentials / Structure Essentials; confirm permission |
| `cc-create-material-checklist-peripheral` | MIT | CurseForge-only |
| `let-it-walk` | All Rights Reserved | CurseForge-only; confirm permission |
| `create-rancher` | MIT | CurseForge-only |
| `sovereign-villages` | All Rights Reserved | CurseForge-only; confirm permission |
| `cyberpunk2077-mod` | All Rights Reserved | CurseForge-only (Create: Chromeware); confirm permission |
| `axonos-keybinds` | All Rights Reserved | CurseForge-only, client-only; source `NOTES.md` says its page allows use in any modpack |
| `axonos-core` | All Rights Reserved | CurseForge-only, client-only; source `NOTES.md` says its page allows use in any modpack |

**CurseForge export (21 jars, Modrinth-only or unavailable/blocked on CurseForge):**

| `bundled.curseforge` key | Licence from jar metadata / `NOTES.md` | Why bundled / risk |
| --- | --- | --- |
| `create-sequenced-pager` | MIT | Modrinth-only; source `NOTES.md` explicitly allows bundling |
| `linear-bearing` | All Rights Reserved | Modrinth-only; confirm permission |
| `create-dreams-and-desires` | MIT & All Rights Reserved | CurseForge download blocked; confirm permission |
| `ragdoll-push-mod` | GPL-3.0 | CurseForge download blocked |
| `noisium` | LGPL-3.0 | CurseForge page unavailable when source was built |
| `warp-book` | GPL-3.0 | Modrinth-only; source `NOTES.md` explicitly allows bundling |
| `advanced-weather` | MIT | CurseForge download blocked |
| `sable-ragdoll-corpse` | All Rights Reserved ("do not redistribute" in metadata) | CurseForge export bundles it; verify licence before publishing |
| `wavey-capes` | tr7zw Protective License | CurseForge download blocked |
| `ati-structures-vanilla-edition` | All Rights Reserved | CurseForge download blocked |
| `linear-bearings-fix` | All Rights Reserved | Modrinth-only; confirm permission |
| `no-chat-reports` | WTFPL | CurseForge page unavailable when source was built |
| `create-frogport-reworked` | MIT | CurseForge download blocked |
| `aeroengine` | All Rights Reserved | CurseForge page unavailable when source was built; confirm permission |
| `create_oxidized` | MIT | CurseForge download blocked |
| `clientsidecrafting` | MIT | Modrinth-only |
| `ore-distribution-scanner` | Alkeari licence | CurseForge download blocked; source `NOTES.md` says the licence does not clearly allow jars in archives — resolve with the author or remove before publishing |
| `emi-for-create-stock` | MIT | Modrinth-only; source `NOTES.md` explicitly allows bundling |
| `3dskinlayers` | tr7zw Protective License | CurseForge download blocked |
| `bettermodmenu` | All Rights Reserved | Modrinth-only; confirm permission |
| `create-avionics` | MIT | Modrinth-only; CurseForge copy was older |

- [ ] The `VeinMiner` data pack (`overrides/datapacks/VeinMiner-...zip`, GPL-3.0) and `SPBR_Legacy` resource pack (`overrides/resourcepacks/SPBR_Legacy-...zip`) are not jars, but the CurseForge export bundles them as overrides, so `pack.json` `bundled.curseforge` records both (`vein_miner`, `spbr`) for the licence review. Verify they stay present in the exports and check their redistribution terms before publishing.
- [ ] Do not mark any jar as allowed based only on the build check passing. For each bundled jar, record in the reason the actual project-page licence/permission URL or explicit source note. The source `NOTES.md` is the starting evidence, not a substitute for checking the project pages.

## Phase 5: Verification

Run in this order from the repository root. Read all output; do not treat warnings as errors unless they block the stated checks.

### 5.1 Static checks

- [ ] `task check` — formatting, lint, types and docs checks. If formatting reports only new non-ignored files, run `task fix` and re-run. `packs/lunarshore/config/**` and `docs/superpowers/**` are ignored by the formatter.
- [ ] `task test` — includes the pack baseline test for every pack and the updated `.gitignore` test.
- [ ] `git ls-files packs/lunarshore/config | wc -l` returns 513 and `git status --short` shows no generated/local files staged.

### 5.2 Pakku and doctor checks

- [ ] `task setup PACK=lunarshore` — downloads tools/dependencies and fetches the 379 projects. If an old `mods/` directory exists from a previous attempt, confirm it matches the new lock; do not copy the source checkout's ignored `mods/` by hand.
- [ ] `task doctor PACK=lunarshore` — must have **no errors**. Expected non-blocking warnings from the imported lock:
  - 37 unlinked projects: 23 Modrinth-only and 14 CurseForge-only;
  - 31 projects with differing Modrinth/CurseForge files (including pinned/possibly newer files);
  - around 86 stored CurseForge CDN URLs flagged by the Pakku 1.6.0 workaround (the manifest uses IDs, so this is a warning);
  - any Modrinth side-metadata difference not covered by the source `pakku.json` overrides.
  Do not fix these during import by running `mods:link` or editing the lock; those are source-pack state and should be changed as separate, reviewed changes.
- [ ] Confirm `doctor`'s baseline/baseline-defaults checks pass: Default Options is in the lock, all six default option keys are present, and the KubeJS web server is off. `config/defaultoptions` has no personal-value warning.

### 5.3 Build and export checks

- [ ] `task build PACK=lunarshore` — builds the Modrinth `.mrpack` and CurseForge `.zip` and runs `checkExports`. Fix only `pack.json` `bundled` entries if the build reports an unlisted bundled jar; do not remove bundled mods or edit the lock to make the check pass.
- [ ] `task build PACK=lunarshore SERVERPACK=true` — builds the server pack locally. Keep `publishServerPack: false`; this build is for verification only.
- [ ] Confirm the `.mrpack` and CurseForge zip contain the intended overrides: all 513 config files are represented in the exports, plus the base KubeJS scaffold and the source-off web server; the custom `defaultoptions` files are in `overrides/config/defaultoptions/`.
- [ ] If Docker is available, run `task server:smoke PACK=lunarshore`. It should boot a server from the exported `.mrpack`, verify the world/server starts, and stop cleanly. Record any environment limitation rather than masking a failed smoke test.

### 5.4 In-game sanity check

- [ ] Run `task play PACK=lunarshore` with a fresh dev instance (remove any previously generated `packs/lunarshore/options.txt` first so Default Options applies). Verify:
  - the game reaches the main menu with NeoForge 21.1.268 and the expected mod count;
  - Default Options creates `options.txt` with FPS 60, GUI scale 3, master volume 1.0 and the source key bindings;
  - `config/defaultoptions/extra/config/litematica.json` is copied when `config/litematica.json` is absent;
  - Complementary Reimagined with Euphoria Patches is selected from `config/iris.properties` (F6 toggles shaders);
  - `config/DistantHorizons.toml` and `config/dhturbo-common.toml` are loaded; Distant Horizons has the source quality/thread settings and auto-update warning disabled;
  - EMI and its addons appear instead of JEI, and key clashes match `config/defaultoptions/keybindings.txt` / `keybind-shares.json`.
- [ ] After the client run, check `git status` and restore any tracked source config that the game unexpectedly rewrote. Do not stage generated files (`options.txt`, logs, saves, `config/sodium-options.json` if not part of the imported tree, etc.).

## Done when

- `packs/lunarshore` exists with the source lock, merged `pakku.json`, all 513 source config files tracked, base KubeJS scaffold, source notes/keybind reference, server JVM override and changelog entry.
- `task check`, `task test`, `task doctor PACK=lunarshore` (no errors), `task build PACK=lunarshore` and `task build PACK=lunarshore SERVERPACK=true` pass; any doctor warnings are the documented source-lock warnings above.
- `pack.json` has empty publishing IDs, `publishServerPack: false`, and complete `bundled.modrinth` / `bundled.curseforge` maps with checked reasons.
- A fresh client launch verifies Default Options, custom key bindings, shader selection and Distant Horizons settings; no generated files are staged.
