# Changelog

All notable changes to this modpack are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Import from the pakku-space LunarShore pack: the full 379-project mod, shader, resource pack and data pack lock.
- Keep LunarShore's custom configs: first-launch options and key bindings, Ember's Atlas, Distant Horizons and DHTurbo, C2ME and Streams Reflowing defaults, and all other tracked config overrides.
- Ship 10 GB ZGC server JVM options through `.pakku/server-overrides/user_jvm_args.txt`.
- Record the bundled Modrinth and CurseForge jars, with licence reasons, in `pack.json`; publishing stays disabled.
- Carry the original decisions and known problems in `NOTES.md` and `keybind-shares.json`.
- Add Vanilla Backport and its library, Platform: mobs, biomes and blocks from newer Minecraft versions, such as the Pale Garden, Happy Ghast and Copper Golem. Its wild zombie horses are off, because Icy's Better Horses already spawns them.
- Add Argentum, which is meant to shorten the startup of the game and the server. It keeps a cache in `.argentum/`, which is safe to delete.
- Add Chunksmith, the chunk pregenerator that `task world:pregen` uses, to the pack.
- Set Chunksmith client defaults: world-enter pregen off (the pack's worlds are pregenerated with `task world:pregen`), 4 GB client LOD disk cap, and re-injection only when asked. Dedicated servers enable Chunksmith's LOD store and keep the live-server throttling defaults.

### Changed

- Mark Distant Horizons and Turbo for Distant Horizons as client-only so dedicated servers do not run the renderer. `task world:pregen` generates chunks without Distant Horizons when it is client-only; pass `--dh` to install the pack's Distant Horizons jar into its work server and generate distant terrain.
- Update 39 mods, among them ModernFix, ImmediatelyFast, Refined Storage, the Sophisticated mods, Supplementaries, Oritech, Naturalist and Extra Gauges with the Deployer API it needs.
- Move Streams Reflowing to the 3.0.0 beta, Sounds to 2.8.0, Forgeweave to 1.3.2 and Icy's Better Horses to 2.5.0. Icy's Better Horses now replaces vanilla donkeys, mules, skeleton horses and zombie horses, also in existing worlds.
- Add Icy's Lib, which Icy's Better Horses now needs.
- Spawn only one kind of each animal that two mods share: No Man's Land's deer, Naturalist's tortoise and snail, and Critters and Companions' dragonfly. No Man's Land's tortoise burrows no longer generate. Animals already in a world stay.
- Load resources once instead of twice on the first launch. The default resource packs now come only from `config/defaultoptions/options.txt`, which already listed the same ones. Opening a world directly on the first launch no longer runs into the second load, where it hung.
- Mark Sounds as client-only: version 2.8.0 stops a dedicated server.
- Replace AxonOS Keybinds and AxonOS Core with Immersive Controls (client-only; its library TxniLib was already in the pack). Controlling's key bindings screen is the default again.
- Remove Traveler's Titles.
- Take Immersive Controls from Modrinth only: its CurseForge file answers 403 to downloads outside the CurseForge app, which broke `pakku fetch`. Its licence forbids bundling the jar, so do not publish the CurseForge export.
- Add Field Guide and its Recipes & Structures addon, an in-game guide with recipe and structure tabs. Its libraries Asphodel API, Immersive Overlays and Item Descriptions come with it.
