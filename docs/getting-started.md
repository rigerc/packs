# Getting started

Use this when you have just created a repository from the BastionPack template and want to go from clone to first release.

## How the repository is laid out

Each pack is a folder `packs/<id>/` with its own mods, configs, KubeJS scripts, changelog and version. The tools (`Taskfile.yml`, `scripts/`, `pakku.jar`) are at the root and shared. `packs/bastionpack` ships with the template and is the base for new packs.

Tasks that act on a pack choose it like this:

1. `PACK=<id>`, for example `task build PACK=my-pack`.
2. Else the pack folder you are in (`packs/<id>/` or below).
3. Else the only pack.
4. Else they stop with [pack not selected](troubleshooting.md#pack-not-selected). Nothing is guessed.

## 1. Clone and set up

Clone anywhere, then:

```sh
git clone <your-repo-url> my-repo
cd my-repo
mise install
task setup
```

`task setup` runs `pnpm install --frozen-lockfile`, downloads the pinned Pakku (checksum verified), enables the git hook and fetches the mods of the selected or only pack. It is safe to re-run.

## 2. Create your pack

```sh
task packs:new -- my-pack --name "My Pack" --author "You" --creators YourMinecraftName
task setup PACK=my-pack
task packs:list
```

The ID (`my-pack`: lowercase letters, digits, dashes) is **permanent**: release tags, the server's world volume and links use it. Change the display name in `pakku.json` instead.

`task packs:new` copies the Git-tracked files of `bastionpack` (or `--from <id>`), then writes a fresh `pakku.json` identity, `CHANGELOG.md`, `README.md`, an empty `pack.json` and the Crash Assistant config. `--description` is optional too. Commit the new folder.

Then look at:

- `packs/my-pack/config/crash_assistant/config.toml`: `help_link` defaults to your GitHub issues page. Without `--creators`, `modpack_creators` is `CHANGE_ME`; `task doctor` warns until you set it.
- `packs/my-pack/config/crash_assistant/modlist.json` appears after a creator first launches the game. Commit it: crash reports diff the player's mods against it.
- `packs/my-pack/kubejs/config/packicon.png` (the game window icon): replace it with your own. The BastionPack icon's Aseprite source is `docs/assets/bastionpack-icon.aseprite`.

## 3. Link a Prism instance

To play from the repository, so that configs the game writes show up in Git, link an instance's `minecraft` folder to the pack folder. `task setup:prism` and `task prism:sync` cannot do this for packs under `packs/`, so link by hand:

1. In [Prism Launcher](https://prismlauncher.org/), add an instance with the Minecraft and NeoForge versions shown by `task packs:list`. Do not launch it.
2. Close Prism and delete the instance's `minecraft` folder (it must be empty).
3. Link it, using absolute paths:

    ```sh
    ln -s <repo>/packs/my-pack <Prism>/instances/<name>/minecraft
    ```

    On Windows, in `cmd`: `mklink /J <Prism>\instances\<name>\minecraft <repo>\packs\my-pack`.

Prism does not fetch mods for you here: run `task setup PACK=my-pack` after mods change. After a Minecraft or NeoForge bump, change the version in the instance. If you do not need the link, import the `.mrpack` from `task build` instead.

After the first launch, `git status` lists the configs the mods generated under `packs/my-pack/config/`. They ship to players as overrides, so commit the ones you want to ship (usually the ones you changed). Per-player, machine-specific and secret files, such as KubeJS's `kubejs/config/web_server.json` with its auth token, are already gitignored.

## 4. Add your first mod

```sh
task mods:find PACK=my-pack -- create
task mods:add PACK=my-pack -- create
task doctor PACK=my-pack
task setup PACK=my-pack
```

`task doctor` cross-checks the mod's side against Modrinth; if it prints a `pakku.json` snippet, apply it ([wrong-mod-side](guides/wrong-mod-side.md)). `task setup` downloads the new jar.

To play with terrain already generated, see [pregenerate a world](guides/pregenerate-world.md).

## 5. Configure the GitHub repository

Once, in the repository settings:

- Settings, Actions, General, Workflow permissions: tick **Allow GitHub Actions to create and approve pull requests**. Without it the weekly "Mod updates" workflow cannot open its PRs ([fix](troubleshooting.md#actions-cannot-create-pull-requests)).
- Optional secrets for Modrinth, Discord and CurseForge publishing, and project IDs in each pack's `pack.json`: see [workflows](reference/workflows.md).

## 6. Check, build, release

```sh
task check
task test
task build PACK=my-pack
```

When you are ready, add notes under `## [Unreleased]` in `packs/my-pack/CHANGELOG.md`, commit, and from `main`:

```sh
task release PACK=my-pack -- 0.1.0
```

This tags `my-pack/0.1.0`, which triggers the release workflow for that pack only. For the very first Modrinth upload see [first-modrinth-release](guides/first-modrinth-release.md).

## Verify it worked

- `task doctor PACK=my-pack` shows no `error` lines.
- The workflow permission above is on (Settings, Actions, General).
- The launcher reaches the main menu with your mods.
- `task build PACK=my-pack` writes `packs/my-pack/build/modrinth/<name>-<version>.mrpack`.
