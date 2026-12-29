# Contributing

Use this when you want to change a pack (add a mod, tweak a recipe, fix a config) and send it for review.

## Set up

Follow [docs/getting-started.md](docs/getting-started.md): clone, `mise install`, `task setup PACK=<id>`, then `task play PACK=<id>` starts the pack in PandoraLauncher, linked to `packs/<id>`.

Each pack is a folder under `packs/` (`task packs:list`). Tasks act on `PACK=<id>`, or on the pack folder you are in.

## Make a change

1. Branch from `main`.
2. Change the pack in `packs/<id>/`:
    - Mods: `task mods:find PACK=<id> -- <query>`, `task mods:add PACK=<id> -- <slug>`, `task mods:rm PACK=<id> -- <slug>`. Never edit `pakku-lock.json` by hand.
    - Recipes: KubeJS in `packs/<id>/kubejs/` ([guide](docs/guides/kubejs-recipes-and-optional-compat.md)).
    - Configs: change them in game, then commit the changed files in `packs/<id>/config/`.
3. Launch the game and test. Run `task doctor PACK=<id>` after adding mods.
4. Add a line under `## [Unreleased]` in `packs/<id>/CHANGELOG.md`.
5. Run `task check`, `task test` and `task build PACK=<id>` (`task fix` repairs formatting).
6. Open a pull request. CI repeats `task check`, `task test` and builds each changed pack. Ordinary pull-request CI does not boot a server; run `task server:smoke PACK=<id>` locally for pack or mod changes. The server smoke test also runs on manual CI dispatch, mod-update PRs and release workflows.

Keep each PR to one topic and, where possible, one pack. Do not include unrelated config churn. If a config file changes on every launch, tell the maintainers instead of committing it.

## Lock conflicts

See [lockfile-merge-conflict](docs/guides/lockfile-merge-conflict.md).

## Reporting bugs

Use the bug report template. Include the pack and its version, launcher, client or server, and a log link from https://mclo.gs. Try the pack without extra mods first.

## Verify it worked

Your PR shows green checks and the changelog line describes your change.
