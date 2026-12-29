<p align="center"><img src="docs/assets/bastionpack-icon.png" alt="BastionPack icon: a blackstone keep with a gold-framed gate" width="128"></p>

# BastionPack

A Minecraft 1.21.1 NeoForge modpack template for packdevs who publish on **Modrinth**. One repository holds one or more packs under `packs/<id>/`. Reliable, robust, easy to troubleshoot: when something goes wrong, the tooling says what happened and links to the fix.

BastionPack is derived from [PanPack](https://github.com/ThePansmith/PanPack) by ThePansmith (LGPL-3.0). Thanks to the PanPack authors for the original template and ideas.

## Features

- **Modrinth first**: `task build` produces a checked `.mrpack`, CurseForge zip and optional server pack; `task release PACK=<id> -- x.y.z` tags and CI publishes (GitHub Release, Modrinth, CurseForge). A platform is published only once configured.
- **Several packs**: each pack is complete, has its own version, changelog and server world, and `task packs:new` creates one from another.
- **One source of truth**: for each pack, the client and the server are built from the same `pakku-lock.json`, so their mod lists cannot diverge.
- **One command per action**: `task --list` shows everything: setup, new pack, add a mod, check, build, run a server, release.
- **Pinned and verified tools**: Pakku is pinned with a SHA-256; Java, Node and Task come from `mise`.
- **`task doctor`**: checks your tools, mod sides against Modrinth and override paths.
- **Server smoke test**: a real `itzg/minecraft-server` boots the pack before anything is published; run it any time with `task server:smoke`.
- **Weekly mod-update PR** per pack with a readable diff and the smoke-test result.
- **Play from the repository**: `task play` links a PandoraLauncher instance to the pack folder, so configs the game writes show up in Git.
- **Pack pages**: `task site:build` makes a website of what is in each pack, and CI publishes it on GitHub Pages once you turn that on.
- **Local server** with Docker and playit.gg: `task server:up`.
- **Batteries included**: Sodium, ModernFix, FerriteCore, ImmediatelyFast, EntityCulling, Lithium, KubeJS, JEI, Jade and more.

## 5-minute start

Clone your repository anywhere, then:

```sh
mise install
task setup
task packs:new -- my-pack --name "My Pack" --author "You" --creators YourMinecraftName
task setup PACK=my-pack
task build PACK=my-pack
```

With [PandoraLauncher](https://github.com/Moulberry/PandoraLauncher) installed, `task play PACK=my-pack` starts the game from the pack folder; or import `packs/my-pack/build/modrinth/*.mrpack` in your launcher. Then, in your GitHub repository, tick Settings, Actions, General, **Allow GitHub Actions to create and approve pull requests** so the weekly mod-update PR works. Add a mod with `task mods:add PACK=my-pack -- <slug>`.

`PACK=<id>` picks the pack; you can leave it out inside `packs/<id>/` or when there is only one pack. The ID is permanent. Full walkthrough: [docs/getting-started.md](docs/getting-started.md).

## Documentation

- [Getting started](docs/getting-started.md), [Concepts](docs/concepts.md), [For players](docs/players.md)
- [Troubleshooting](docs/troubleshooting.md): every script error links here
- Guides in [docs/guides/](docs/guides/): [choosing a mod](docs/guides/choosing-a-mod.md), [default options](docs/guides/default-options.md), [enable CurseForge](docs/guides/enable-curseforge.md), [first Modrinth release](docs/guides/first-modrinth-release.md), [KubeJS](docs/guides/kubejs-recipes-and-optional-compat.md), [local server](docs/guides/local-server-docker.md), [lockfile merge conflicts](docs/guides/lockfile-merge-conflict.md), [mod not on Modrinth](docs/guides/mod-not-on-modrinth.md), [pack pages](docs/guides/pack-site.md), [performance](docs/guides/performance-low-end.md), [playing from a worktree](docs/guides/play-from-a-worktree.md), [pregenerate a world](docs/guides/pregenerate-world.md), [Odyssey quests](docs/guides/quests-odyssey.md), [server connection rejected](docs/guides/server-rejects-connection.md), [switching to EMI](docs/guides/switching-to-emi.md), [wrong mod side](docs/guides/wrong-mod-side.md).
- Reference: [tasks](docs/reference/tasks.md), [workflows](docs/reference/workflows.md), [configuration](docs/reference/configuration.md), [Pakku](docs/reference/pakku.md)
- AI agents: [AGENTS.md](AGENTS.md). Contributors: [CONTRIBUTING.md](CONTRIBUTING.md)

## License

LGPL-3.0, see [LICENSE.md](LICENSE.md). Packs created from this template choose their own license for their content.

## Credits

[PanPack](https://github.com/ThePansmith/PanPack) by ThePansmith, itself using a build script adapted from TerraFirmaGreg. [Pakku](https://github.com/juraj-hrivnak/Pakku) does the heavy lifting.
