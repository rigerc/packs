# Concepts

Use this when you need to understand how a pack's files relate before changing them.

## Packs

A repository holds one or more packs, each in `packs/<id>/`. A pack is complete: there is no shared config layer. It has its own version, changelog, release tags (`<id>/x.y.z`) and server world. The ID is permanent; the display name is not. `task packs:list` shows the packs, `task packs:new` creates one. Paths on this page are relative to the pack folder.

## Source of truth

- `pakku.json` is **your** configuration: pack name, version, override folders, per-mod settings. Edit it by hand.
- `pakku-lock.json` is **generated** by Pakku: the exact mods, versions, loader and Minecraft version. Never edit it by hand; use `task mods:add`, `task mods:rm`, `task mods:update`.
- `pack.json` holds publishing IDs and allowed bundled jars ([configuration](reference/configuration.md)). Pakku deletes keys it does not know, so they cannot live in `pakku.json`.
- The client `.mrpack` and the server are both built from the same lock, so their mod lists cannot diverge.

## Target

`pakku-lock.json` has a `target`: `multiplatform` (default here), `modrinth` or `curseforge`. A multiplatform pack builds a `.mrpack` and a CurseForge zip from the same lock, and changing its mods needs a CurseForge API key. Building does not. See [enable-curseforge](guides/enable-curseforge.md).

## Sides

Each mod has a `side`: `CLIENT`, `SERVER` or `BOTH`. Sides decide where a mod is installed: client-only mods are skipped on the server, and server-only mods are in the `.mrpack` marked server-only (`client: unsupported`), so launchers skip them and the server installs them. Pakku reads sides from Modrinth metadata, and that can be wrong. `task doctor` compares the lock with Modrinth. An explicit override on a mod that Modrinth tags as both-sides is intentional and not flagged. Fix: [wrong-mod-side](guides/wrong-mod-side.md).

## Overrides

Overrides are files copied into the instance as-is:

- `config/`, `defaultconfigs/`, `kubejs/` go to everyone (listed in `overrides` in `pakku.json`).
- `.pakku/overrides/` also goes to everyone, `.pakku/client-overrides/` and `.pakku/server-overrides/` to one side only.
- Never put the same path in two places (Pakku issue #120). `task doctor` warns about it.
- `config/defaultoptions/` holds first-launch game options and keys ([guide](guides/default-options.md)).

## Versions

`pakku.json` keeps `"version": "0.0.0-dev"`. The real version is applied at build time (`task build VERSION=x.y.z`; releases do it for you) and is never committed.

## Pakku binary

Pakku is pinned in the root `Taskfile.yml` (`PAKKU_VERSION` and `PAKKU_SHA256`). `task setup` downloads `pakku.jar` (gitignored) to the repository root; all packs share it. CI uses the same task, so local and CI builds match. See [reference/pakku](reference/pakku.md).

## Verify it worked

`task doctor` is green, and you can say for any file whether it is hand-edited (`pakku.json`, `pack.json`, configs, KubeJS) or generated (`pakku-lock.json`, `build/`).
