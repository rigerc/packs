# Troubleshooting

Use this when a `task` command printed an error with a `docs:` link, or something in the pack misbehaves. Every error from the scripts links to a section below. Start with `task doctor`: it checks your tools, `pakku.jar`, the Pandora instance, mod sides and override paths in one go. Pack files such as `pakku.json` live in `packs/<id>/`; add `PACK=<id>` to a task, or run it from inside that folder.

Each entry is symptom, cause, fix.

## Setup and tools

### Tool missing

- Symptom: `<tool> was not found`, `<tool> not found on PATH`, or `task --list-all --json` failed during `task check`.
- Cause: a required program (java, node, pnpm, task, git, docker) is not installed or not on `PATH`.
- Fix: run `mise install` in the repo (the toolchain is pinned in `mise.toml`), open a new terminal, then `task doctor`. Docker is separate: install Docker Desktop for the `server:` tasks.

### Java version

- Symptom: `Java 21+ is required` or `Java 21+ required (found …)`.
- Cause: an older or missing JDK is first on `PATH`.
- Fix: `mise install`, new terminal, `task doctor`. Pakku needs Java 21.

### Node version

- Symptom: `Node 26+ required`.
- Cause: the scripts run TypeScript directly through Node 26.
- Fix: `mise install`, new terminal, `task doctor`.

### Pnpm install

- Symptom: `pnpm install failed` during `task setup`.
- Cause: no network, a registry outage, or `pnpm-lock.yaml` out of sync with `package.json`.
- Fix: read the pnpm output above, check your network, and re-run `task setup`. If the lockfile is out of sync, run `pnpm install` once and commit `pnpm-lock.yaml`.

### Setup env

- Symptom: `PAKKU_VERSION is not set` / `PAKKU_SHA256 not set`.
- Cause: the script was run with `node scripts/...` instead of through `task`. The pinned Pakku version and SHA-256 live in the `Taskfile.yml` vars.
- Fix: run `task setup` or `task doctor`.

### Repo root not found

- Symptom: `Could not find Taskfile.yml in any parent directory`.
- Cause: the command ran outside the repository.
- Fix: `cd` into the repo (the folder that contains `Taskfile.yml`) and retry.

### Hooks install

- Symptom: `git config core.hooksPath failed`.
- Cause: the folder is not a git checkout (for example a downloaded zip).
- Fix: use a `git clone`, then `task hooks:install`.

## Packs

### Pack not selected

- Symptom: `Several packs exist and none was selected`.
- Cause: a pack task ran outside `packs/<id>/` without `PACK`, and there is more than one pack. The scripts never guess.
- Fix: add `PACK=<id>`, for example `task build PACK=bastionpack`, or run the task from inside `packs/<id>/`. `task packs:list` shows the IDs.

### Pack not found

- Symptom: `Pack "x" not found`, or `No pack found under packs/`.
- Cause: a typo, or `packs/<id>/pakku.json` does not exist.
- Fix: check `task packs:list`. Create a pack with `task packs:new -- <id>`.

### Pack ID invalid

- Symptom: `"x" is not a valid pack ID`.
- Cause: IDs are lowercase letters, digits and dashes, starting with a letter or digit.
- Fix: use an ID such as `my-pack`. The ID is permanent (it is part of release tags and the server's world volume); the display name can be anything.

### Pack meta invalid

- Symptom: `packs/<id>/pack.json: …` cannot be read, or a field has the wrong type.
- Cause: the file is missing or was edited into a wrong shape.
- Fix: restore it with `git checkout`, or write this shape: `{"modrinthProjectId": "", "curseforgeProjectId": "", "publishServerPack": false, "bundled": {"curseforge": {}, "modrinth": {}}}`.

### Pack exists

- Symptom: `packs/<id> already exists` from `task packs:new`.
- Cause: a pack or folder with that ID is already there.
- Fix: choose another ID, or delete the folder if it is left over.

### Packs new invalid input

- Symptom: `task packs:new` rejects a name, author, description or creator nickname.
- Cause: empty or multi-line text, or a nickname that is not 3-16 letters, digits or `_`.
- Fix: run it again with valid values, for example `task packs:new -- my-pack --name "My Pack" --creators "Steve,Alex"`.

### Packs new failed

- Symptom: `… is not tracked by Git`, `git ls-files failed` or `Creating the pack failed`.
- Cause: only the source pack's Git-tracked files are copied, or a file could not be written.
- Fix: commit the source pack first, then run `task packs:new` again. Nothing is left behind.

### Packs usage

- Symptom: `Unknown argument`, `Missing the new pack's ID` or `packs changed needs a base ref`.
- Cause: bad arguments.
- Fix: `task packs:new -- <id> [--from bastionpack] [--name N] [--author A] [--creators C] [--description D]`.

### Packs changed failed

- Symptom: `Cannot compare with "<ref>"` (from CI, `scripts/packs.ts changed`).
- Cause: the ref does not exist locally, often because of a shallow checkout.
- Fix: fetch the full history (`fetch-depth: 0`) and pass an existing ref.

## Pakku

### Pakku missing

- Symptom: `pakku.jar not found`.
- Cause: `pakku.jar` is not committed; `task setup` downloads it.
- Fix: `task setup`.

### Pakku jar

- Symptom: `pakku.jar is missing` or `pakku.jar hash differs from the pinned one` (from `task doctor`).
- Cause: the file is absent, partial, or a different Pakku version than the one pinned in `Taskfile.yml`.
- Fix: `task setup` re-downloads and verifies it.

### Pakku download

- Symptom: `Failed to download Pakku`.
- Cause: no network, a proxy, or GitHub is unreachable.
- Fix: check the connection and retry `task setup`. The URL is in the error.

### Pakku checksum

- Symptom: `pakku.jar checksum mismatch`.
- Cause: the download was corrupted, or the release asset no longer matches `PAKKU_SHA256`.
- Fix: retry `task setup`. If it persists, do not bypass it: verify the asset and update `PAKKU_VERSION` and `PAKKU_SHA256` together in `Taskfile.yml`.

### Pakku fetch

- Symptom: `pakku fetch failed` during `task setup`.
- Cause: a mod file could not be downloaded (network, removed version, or a CurseForge-sourced mod without an API key).
- Fix: read the Pakku output above the error. Retry. For CurseForge-only mods see [mod-not-on-modrinth](guides/mod-not-on-modrinth.md).

### Pakku lock invalid

- Symptom: `pakku-lock.json has no Minecraft version or loader`.
- Cause: the lock was edited by hand or damaged by a merge.
- Fix: `git checkout packs/<id>/pakku-lock.json`, then re-apply your changes with `task mods:add` / `task mods:rm`. See [lockfile-merge-conflict](guides/lockfile-merge-conflict.md).

### Pakku config invalid

- Symptom: `pakku.json` is unreadable, not valid JSON, or has an unexpected shape.
- Cause: a hand-edit left a syntax error (trailing comma, missing quote) or a wrong field type.
- Fix: restore it with `git checkout packs/<id>/pakku.json` or fix the JSON, then `task doctor`.

### Mods usage

- Symptom: a `mods:` task prints a usage error.
- Cause: missing `--` before the arguments, or no slug given.
- Fix: `task mods:add -- sodium`. `mods:info` takes one mod at a time. Use `task mods:find -- <query>` to look up slugs.

### Mods pakku failed

- Symptom: `pakku add … failed`, `pakku diff failed`, or a failure "after changing the lock".
- Cause: unknown slug, no version for Minecraft 1.21.1 + NeoForge, or a dependency problem.
- Fix: read the Pakku output above the error and check the slug with `task mods:find`. If the lock changed, review the printed diff; undo with `git checkout pakku-lock.json pakku.json` in the pack folder.

### ModDex mod not found

- Symptom: `ModDex has no mod "…"` from `task mods:info`.
- Cause: wrong slug, or ModDex does not have the mod. It has no resource packs or shaders.
- Fix: look up the slug with `task mods:find -- <query>`, or pass the mod's Modrinth or CurseForge link.

### ModDex unreachable

- Symptom: `Can't reach ModDex` (requests time out after 15 s), or the `moddex` MCP server does not start.
- Cause: network, proxy or outage. The MCP server downloads ModDex's API description when it starts, and also needs `uv`.
- Fix: check your connection and https://moddex.gg, and run `mise install` for `uv`. No other task needs ModDex: `mods:add` and `mods:link` only leave out their link suggestions.

### ModDex rate limited

- Symptom: `ModDex rate limit hit (HTTP 429)`.
- Cause: more than 60 requests in a minute. `task mods:info` makes up to seven.
- Fix: wait as long as the message says. A `MODDEX_TOKEN` raises the limit.

### ModDex auth

- Symptom: `ModDex rejected the request (HTTP 401/403)`.
- Cause: `MODDEX_TOKEN` is wrong or older than 90 days.
- Fix: remove it from `.env` (it is optional), or create a new one under Settings > API Tokens on https://moddex.gg.

### ModDex request failed

- Symptom: `ModDex returned HTTP …` or `unreadable response`.
- Cause: ModDex is having trouble, or its API changed.
- Fix: retry later. The other `mods:` tasks work without ModDex.

### CurseForge key missing

- Symptom: `This pack also targets CurseForge, but there is no CurseForge API key` from `mods:add`, `mods:link` or `mods:update`.
- Cause: without a key Pakku skips CurseForge silently, so the two platforms would drift apart.
- Fix: get a key at https://console.curseforge.com/ and put `CURSEFORGE_API_KEY` in `.env`, or store it once with `java -jar pakku.jar credentials set --cf-api-key <key>`. The task only looks for the stored credentials file, it does not read it: a file that holds only a GitHub token passes this check, so read the "one platform only" list after adding.

### Mods link target

- Symptom: `Nothing to link: this pack targets modrinth only`.
- Fix: [enable CurseForge](guides/enable-curseforge.md) first.

### Mod not linked

- Symptom: `task doctor` says `<mod>: not linked on curseforge` (or `modrinth`), or `mods:add` lists it under "Found on one platform only".
- Cause: the slug differs between the platforms, or the mod is not published there.
- Fix: `task mods:link -- <modrinth-slug>=<curseforge-slug>`. `mods:add` and `mods:link` suggest the pair when ModDex lists the same file under another slug; they never link it for you. If it is not there at all, see [mod not on a platform](guides/mod-not-on-modrinth.md).

### Platform files differ

- Symptom: `task doctor` says the Modrinth and CurseForge files of a mod differ (KubeJS does: same name, different bytes).
- Cause: the author uploaded separate builds, or the two slugs are not the same mod.
- Fix: check on both sites that it is the same mod and version. If it is, nothing needs doing.

### CurseForge download address

- Symptom: `task doctor` says Pakku stored a wrong CurseForge download address.
- Cause: Pakku 1.6.0 splits some eight-digit file ids wrongly in the address it writes to the lock.
- Fix: nothing. The CurseForge zip lists ids, not addresses, and the `.mrpack` uses Modrinth. Do not edit the lock.

### Stale config project

- Symptom: `pakku.json projects."x" matches no mod in pakku-lock.json`.
- Cause: you removed a mod but its entry stayed in `pakku.json`, or the slug is misspelled.
- Fix: delete or correct that entry in `pakku.json`.

### Duplicate overrides

- Symptom: `<path> exists in both overrides and .pakku/server-overrides/`.
- Cause: the same path in both places makes Pakku's export pick a winner unpredictably (Pakku issue #120).
- Fix: keep the file in one place only. See [configuration](reference/configuration.md).

### Default options override

- Symptom: `task doctor` errors that `options.txt` or `servers.dat` is shipped as an override.
- Cause: a `pakku.json` override list or a `.pakku/*overrides/` folder contains the file, so updates replace the player's own.
- Fix: remove it from there and put the defaults in `config/defaultoptions/` ([guide](guides/default-options.md)).

### Default options missing

- Symptom: `task doctor`, `task test` or `task packs:new` says the Default Options mod is not in the lock, or `config/defaultoptions/options.txt` is missing or does not set a base option.
- Cause: every pack must ship the mod and a value for `tutorialStep`, `skipMultiplayerWarning`, `onboardAccessibility`, `autoJump`, `guiScale` and `soundCategory_master`.
- Fix: `task mods:add PACK=<id> -- default-options`, then capture or add the lines ([guide](guides/default-options.md)). For `task packs:new`, fix and commit the source pack.

### KubeJS web server enabled

- Symptom: `task build`, `task doctor` or `task test` rejects `kubejs/config/web_server.json`.
- Cause: the file is missing, `enabled` is not `false`, or `auth` holds a login token. Pakku exports it even when the change is not committed, so the pack would ship your token.
- Fix: `git restore packs/<id>/kubejs/config/web_server.json`. A pack that lacks the file needs `{"enabled": false, "port": 61423, "public_address": "", "auth": ""}`.

### Default options personal

- Symptom: `task doctor` warns about `lastServer`, `soundDevice` or `fullscreenResolution`.
- Cause: the captured `options.txt` still describes your computer.
- Fix: delete those lines from `config/defaultoptions/options.txt`.

### Crash Assistant creators

- Symptom: `task doctor` warns that Crash Assistant `modpack_creators` is empty or CHANGE_ME.
- Cause: the shipped placeholder was never replaced. With an empty list the mod adds whoever launches the game as a creator, which breaks the added/removed mods diff in crash reports.
- Fix: put your Minecraft nickname in `modpack_creators` in `packs/<id>/config/crash_assistant/config.toml`.

### Crash Assistant help link

- Symptom: `task doctor` warns that Crash Assistant `help_link` is CHANGE_ME.
- Cause: the placeholder was never replaced, so the help button opens the NeoForge Discord instead of your support page.
- Fix: set `help_link` (starting with `https://`) in `packs/<id>/config/crash_assistant/config.toml`.

### Doctor check failed

- Symptom: `task doctor` reports `<name> check failed` or `check skipped`.
- Cause: that check could not run (unreadable `pakku.json` / `pakku-lock.json`, or an unexpected error).
- Fix: read the message; usually `git checkout` of the pack's `pakku-lock.json` and `pakku.json`, or `task setup`. Run `BASTION_DEBUG=1 task doctor` for a stack trace.

## Build and release

### Export failed

- Symptom: `pakku … failed` during build, or `pakku export finished but produced no .mrpack`.
- Cause: Pakku could not fetch or export (bad `pakku.json`, missing files, network). `task build` runs `pakku fetch` first, because export silently drops GitHub-hosted mods whose jars were never downloaded.
- Fix: read the Pakku output above the error, run `task doctor`, then `task build`.

### Export check failed

- Symptom: `Export check found N problem(s)` at the end of `task build`.
- Cause, by message:
    - `... is bundled as a jar without an entry in pack.json "bundled.<platform>"`: the mod is not linked on that platform ([mod not linked](#mod-not-linked)), or someone's jar sits in an override folder. Publishing it redistributes the mod.
    - `<mod> is missing`: Pakku dropped it, for example a mod that is not on the platform and not marked redistributable.
    - `<mod> must not be included`: it has `"export": false` or the wrong side.
    - `... version is ..., expected ...`: stale files in `build/`.
    - `not redistributable, but pack.json has "publishServerPack": true`.
- Fix: link the mod, or, if its license allows bundling, add it to `bundled` in `packs/<id>/pack.json` with the reason ([configuration](reference/configuration.md#packjson)). Jars you commit under `packs/<id>/.pakku/*overrides/mods/` pass. Do not publish the files of a failed build.

### Version detect

- Symptom: `git … failed` during `task build`.
- Cause: not a git checkout, or no commits yet.
- Fix: pass the version explicitly: `task build VERSION=0.1.0`.

### Invalid version

- Symptom: `… is not a valid semver` / `not a valid version` / `not a version of the pack` / `Missing version`.
- Cause: versions are `MAJOR.MINOR.PATCH` with an optional `-prerelease`, no leading `v`.
- Fix: for example `task release PACK=bastionpack -- 1.2.0` or `task build VERSION=1.0.0-beta.1`. A tag such as `bastionpack/1.2.0` is accepted only for that pack.

### Mrpack invalid

- Symptom: `Cannot read … as an .mrpack`, `has no modrinth.index.json`, or `declares no known mod loader`.
- Cause: a truncated or stale build.
- Fix: delete `packs/<id>/build/`, then `task build`.

### Release branch

- Symptom: `Releases are cut from main`.
- Cause: you are on another branch.
- Fix: merge your work into `main`, `git switch main`, retry.

### Release dirty tree

- Symptom: `The working tree has uncommitted changes`.
- Cause: the release commit must contain only the changelog change.
- Fix: commit or stash first.

### Release empty changelog

- Symptom: `The [Unreleased] section of CHANGELOG.md is empty`.
- Cause: nothing is described for this release.
- Fix: add bullets under `## [Unreleased]` in `packs/<id>/CHANGELOG.md`, commit, retry.

### Release version exists

- Symptom: `CHANGELOG.md already has a section for x` or `Tag <id>/x already exists`.
- Cause: that version was already released.
- Fix: pick a new version number.

### Release version order

- Symptom: `Version x must be greater than the previous release y`.
- Cause: the new version is not above the pack's highest `<id>/x.y.z` tag. Other packs' tags do not count.
- Fix: bump higher, or delete tags that are not yours.

### Release out of date

- Symptom: `Local main is behind or diverged from origin/main`.
- Cause: someone (often the weekly mod-update PR) changed `main`.
- Fix: `git pull --rebase`, then `task release PACK=<id> -- x.y.z` again.

### Release git failed

- Symptom: `git … failed` during `task release`.
- Cause: a git command failed (no remote, no push rights, tag clash). The git message is in the hint.
- Fix: fix the cause. If the release commit or tag was already created locally, inspect with `git log -3` and `git tag`, and delete the local tag/commit before retrying.

### Release notes usage

- Symptom: `--out needs a file path` or `not a valid release version`.
- Cause: `scripts/release-notes.ts` was called wrongly (normally only CI calls it).
- Fix: `node scripts/release-notes.ts <version> [--out <file>]`.

### Summary diff failed

- Symptom: `pakku diff failed` in the CI job summary.
- Cause: the previous tag's lock could not be read or Pakku was not set up.
- Fix: the summary falls back gracefully; locally `task setup` and retry.

## Publishing to Modrinth

### Publish failed

- Symptom: the release workflow warns "Modrinth upload failed, but the GitHub Release already exists".
- Cause: a Modrinth error (token, project id, outage). The GitHub Release is unaffected.
- Fix: re-run the job (versions already on Modrinth are skipped), or locally: `task build VERSION=x.y.z` then `task publish:modrinth -- --version x.y.z`. See [first-modrinth-release](guides/first-modrinth-release.md).

### Publish usage

- Symptom: `Unknown argument` or `No version given and no release tag found`.
- Cause: bad flags.
- Fix: `task publish:modrinth -- [--dry-run] [--skip-existing] [--version x.y.z]`.

### Publish mrpack missing

- Symptom: `No .mrpack found in packs/<id>/build/modrinth` or more than one.
- Cause: nothing built yet, or stale files from older builds.
- Fix: clear `packs/<id>/build/modrinth/`, then `task build VERSION=x.y.z`.

### Publish version mismatch

- Symptom: `The built pack is a, not b`.
- Cause: the `.mrpack` was built with another version than the one you are publishing.
- Fix: `task build VERSION=x.y.z`, then publish again.

### Publish version exists

- Symptom: `version x already exists on Modrinth`.
- Cause: Modrinth refuses duplicate version numbers.
- Fix: bump the version, or delete the mistaken version on Modrinth. CI uses `--skip-existing`, so re-runs are safe.

### Modrinth auth

- Symptom: `Modrinth rejected the request (HTTP 401/403)`.
- Cause: missing or wrong `MODRINTH_TOKEN`, or the token lacks the create-version scope.
- Fix: create a personal access token with version-create scope, put it in the root `.env` (local) or the `MODRINTH_TOKEN` repo secret (CI). Never paste it into commands.

### Modrinth rate limited

- Symptom: `Modrinth rate limit hit (HTTP 429)`.
- Cause: too many requests.
- Fix: wait a minute and retry.

### Modrinth server error

- Symptom: `Modrinth returned HTTP 5xx` or `unreadable response`.
- Cause: Modrinth is having trouble.
- Fix: check https://status.modrinth.com and retry later.

### Modrinth unreachable

- Symptom: `Can't reach Modrinth` (requests time out after 15 s), or `Modrinth side check skipped` in `task doctor`.
- Cause: network, proxy or outage.
- Fix: check your connection; `task doctor` still works offline, minus the side check.

### Modrinth request failed

- Symptom: `Modrinth request failed (HTTP 4xx)`.
- Cause: wrong project slug/id or bad parameters.
- Fix: for publishing check `modrinthProjectId` in `packs/<id>/pack.json` (the id, not the slug); for `task mods:find` check the query.

## Publishing to CurseForge

### Publish CurseForge failed

- Symptom: the release workflow says "CurseForge upload failed, but the GitHub Release already exists".
- Fix: read the error above it, then re-run the job. A recorded upload is not repeated.

### Publish CurseForge zip missing

- Symptom: `Expected one .zip in .../build/curseforge` (or `serverpack`), or `has no usable manifest.json`.
- Cause: nothing built, or the pack does not target CurseForge; with `publishServerPack`, the build lacked `SERVERPACK=true`.
- Fix: [enable CurseForge](guides/enable-curseforge.md), then `task build VERSION=x.y.z`.

### CurseForge project ID

- Symptom: `curseforgeProjectId must be a number`.
- Fix: put the numeric Project ID from the project page in `packs/<id>/pack.json`, not the slug.

### CurseForge auth

- Symptom: `CurseForge request failed (HTTP 401)` or `(HTTP 403)`.
- Fix: create a new upload token at https://authors.curseforge.com/ (API tokens), set `CURSEFORGE_TOKEN`, and check that the account may upload to the project. It is not the API key used for adding mods.

### CurseForge unreachable

- Symptom: `Can't reach CurseForge`.
- Fix: check your connection and retry. If it happened during an upload, see [upload unrecorded](#curseforge-upload-unrecorded).

### CurseForge request failed

- Symptom: `CurseForge request failed (HTTP ...)` or `returned an unreadable response`.
- Fix: the message carries CurseForge's explanation. Fix that, or retry later.

### CurseForge game version

- Symptom: `CurseForge has N game versions named ...`.
- Cause: CurseForge does not list this Minecraft version or loader yet, or changed its version types.
- Fix: nothing was uploaded. Upload the zip by hand on the project page and report the message as a bug.

### CurseForge release record

- Symptom: `Cannot read the GitHub Release <tag>` (or `write to`).
- Cause: the upload is recorded on the GitHub Release, so it must exist and `gh` must be signed in (`GH_TOKEN` in CI).
- Fix: check `gh auth status` and that the release of that tag exists.

### CurseForge upload unrecorded

- Symptom: `An earlier upload did not record its result`, `Uploaded CurseForge file N, but could not record it`, or `returned no file id`.
- Cause: an upload was started and its outcome is unknown. CurseForge offers no way to list a project's files through the upload API, so only you can tell. The release holds `curseforge-<project>-client.claim.json` (made before uploading) and, on success, `curseforge-<project>-client.json` with the file id; the server pack uses `-server`.
- Fix: look at the project's Files page on CurseForge, then either
    - the file is there: add the release asset `curseforge-<project>-client.json` containing `{"fileId": <id>}` (`gh release upload <tag> <file>`), or
    - it is not: delete the claim (`gh release delete-asset <tag> curseforge-<project>-client.claim.json`), and re-run.

## GitHub Actions

### Actions cannot create pull requests

- Symptom: the "Mod updates" workflow fails with `GitHub Actions is not permitted to create or approve pull requests`.
- Cause: the repository (or organization) workflow permission that lets `GITHUB_TOKEN` open pull requests is off.
- Fix: Settings, Actions, General, Workflow permissions, tick **Allow GitHub Actions to create and approve pull requests**. If it is greyed out, the organization setting overrides it; ask an owner, or set a `BOT_TOKEN` secret instead. Then re-run "Mod updates"; the `bot/mod-updates` branch is reused.

## Pandora

Each checkout of the repository, main or Git worktree, has its own development instance in PandoraLauncher's data folder: `PANDORA_DIR` if set, else `~/.local/share/PandoraLauncher` (`$XDG_DATA_HOME`), `~/Library/Application Support/PandoraLauncher` or `%APPDATA%\PandoraLauncher`. A portable launcher keeps it next to its executable, so set `PANDORA_DIR` to that `PandoraLauncher` folder. See [play from a worktree](guides/play-from-a-worktree.md) for the names.

### Pandora not found

- Symptom: `Cannot run pandora_launcher`.
- Cause: the launcher is not on `PATH`.
- Fix: put `pandora_launcher` on `PATH`, or set `PANDORA_BIN` to the full path of the executable.

### Pandora too old

- Symptom: `This PandoraLauncher is too old for ...` or `PandoraLauncher did not answer`.
- Cause: `--world`, `--server`, `--account` and `task pandora:stop` need a build of [rigerc/PandoraLauncher](https://github.com/rigerc/PandoraLauncher) that has the `list` command. Upstream releases do not have it. A launcher that was already open can also be older than the one on `PATH`.
- Fix: build that fork's `master`, set `PANDORA_BIN` to it and close the launcher that is open. `task play` without options works with any build.

### Pandora usage

- Symptom: a message about `--world`, `--server`, `--account` or an unexpected argument.
- Cause: `task play` takes those three options after `--`, with a value, and only one of `--world` and `--server`. `task pandora:prune` takes only `--yes`.
- Fix: for example `task play PACK=<id> -- --world my-world`. `--world` is the name of the folder in `saves/`, which can differ from the name in the game.

### Pandora world missing

- Symptom: `This checkout has no world "..."`.
- Cause: `packs/<id>/saves/` has no such folder. Worlds are not in Git, so every worktree has its own.
- Fix: use a name from the list in the message. If another checkout has the world, close the game there and run the copy command from the message.

### First launch hangs in a world

- Symptom: the first `task play PACK=<id> -- --world <folder>` of a checkout stays on the red Mojang screen with a full bar.
- Cause: `defaultResourcePacks` in the pack's `config/defaultoptions-common.toml` is not empty. Default Options applies it once, after the game has loaded, and that reloads all resources while the world opens.
- Fix: run `task pandora:stop PACK=<id>` and start again; it happens only once per checkout. To prevent it, set `defaultResourcePacks = []` and list the packs under `resourcePacks:` in `config/defaultoptions/options.txt` ([default options](guides/default-options.md#reduce)).

### Pandora start failed

- Symptom: `PandoraLauncher stopped with exit code ...`.
- Cause: usually given after the exit code, for example an account that does not exist. Without a reason, the launcher quit right after it was started, for example without a graphical session. `didn't reply` means that an older launcher is open; it may have started the game all the same.
- Fix: read `launcher.log` in the data folder, or start the launcher by hand and press Play on the instance.

### Pandora instance not seen

- Symptom: `PandoraLauncher does not see the instance ...`.
- Cause: the launcher uses another data folder than the scripts, for example because it is portable or `PANDORA_DIR` is wrong.
- Fix: set `PANDORA_DIR` to the launcher's `PandoraLauncher` folder and run `task play` again.

### Pandora instance unreadable

- Symptom: `info_v1.json is not a JSON object`.
- Cause: the instance's settings file is damaged. `task` never overwrites it.
- Fix: delete the instance in Pandora, then `task pandora:link PACK=<id>`. The pack folder is only linked, so its worlds and configs stay.

### Pandora out of sync

- Symptom: `task doctor` says the instance differs from `pakku-lock.json`.
- Cause: the Minecraft or NeoForge version changed.
- Fix: `task pandora:link PACK=<id>`.

### Pandora orphaned instances

- Symptom: `task doctor` says Pandora has instances of checkouts that are gone.
- Cause: a worktree was removed; its instance stays behind, linked to nothing.
- Fix: `task pandora:prune` lists them, `task pandora:prune -- --yes` deletes them.

### Pandora game running

- Symptom: a task refuses to fetch or change mods because the game is launching, running or stopping, or because `original_mods` exists.
- Cause: while the game runs, Pandora moves `mods/` to `<instance>/original_mods` and discards changes to `mods/` afterwards. A killed launcher leaves it behind.
- Fix: close the game, or run `task pandora:stop PACK=<id>`. If no game is running, open Pandora once; it restores the folder.

### Pandora stop failed

- Symptom: `task pandora:stop` says the game is still launching, cannot be stopped or has not stopped.
- Cause: Pandora can only stop a game that has started, and only one it started since it was opened.
- Fix: wait until the game has started and retry, or close the game yourself.

## Server

### Docker missing

- Symptom: `Docker is not available` or `docker compose … failed`.
- Cause: Docker Desktop is not running, or not installed.
- Fix: start Docker Desktop and retry. See [local-server-docker](guides/local-server-docker.md).

### Server env missing

- Symptom: `server/.env not found`.
- Cause: it is gitignored and must be created.
- Fix: copy `server/.env.example` to `server/.env` and set `PLAYIT_SECRET_KEY`.

### Failed to verify username

- Symptom: the player sees "Failed to verify username!" and the server log says `tried to join with an invalid session`.
- Cause: the launcher and the server use different auth servers, typically an Ely.by launcher against a server that checks Mojang.
- Fix: set `AUTH_SERVER=ely.by` in `server/.env` and run `task server:up`. See [Ely.by and other auth servers](guides/local-server-docker.md#elyby-and-other-auth-servers).

### Auth server invalid

- Symptom: `AUTH_SERVER in server/.env is not valid`.
- Cause: the value has spaces or quotes, is not a hostname, or is a URL that does not start with `https://`.
- Fix: use a value like `ely.by` or `https://auth.example.com/api/yggdrasil`.

### Authlib download

- Symptom: `Failed to download authlib-injector`, or `AUTHLIB_VERSION / AUTHLIB_SHA256 are not set`.
- Cause: no network or GitHub unreachable; or the script was run without the Taskfile pins.
- Fix: check the connection and retry `task server:up` (do not call `scripts/server.ts` directly).

### Authlib checksum

- Symptom: `authlib-injector.jar checksum mismatch`.
- Cause: a corrupted download, or the release asset no longer matches `AUTHLIB_SHA256`.
- Fix: retry `task server:up`. If it persists, verify the asset and update `AUTHLIB_VERSION` and `AUTHLIB_SHA256` together in `Taskfile.yml`.

### Server usage

- Symptom: `Unknown server command`.
- Cause: script called directly with a wrong command.
- Fix: use `task server:up`, `server:down`, `server:logs`, `server:update`.

### Server port taken

- Symptom: `Port 25565 is taken by the running server "<name>"`.
- Cause: every pack's server uses port 25565 and the same playit tunnel, so only one can run.
- Fix: `task server:down PACK=<name>`, then start this one. Each pack keeps its own world. If `<name>` is not one of your packs, stop that container with Docker.

### Server smoke failed

- Symptom: `Server smoke test failed: … before it was ready`, with the last log lines.
- Cause: usually a mod that cannot load on a dedicated server (client-only mod with the wrong side), a missing dependency, or too little memory. A transient installer download error can also cause it.
- Fix: read the log tail and crash report in the output. If a mod is client-only, fix its `side` ([wrong-mod-side](guides/wrong-mod-side.md)). Then `task build` and `task server:smoke`. Re-run once for network errors.

## World pregeneration

### Pregen usage

- Symptom: `is not a valid world name`, `--radius is in chunks …`, or another message with the usage line.
- Cause: a wrong name or option.
- Fix: names use letters, digits, `-` and `_`; the radius is at least 32 chunks. See the [guide](guides/pregenerate-world.md).

### Pregen needs Distant Horizons

- Symptom: `This pack has no Distant Horizons`, only with `--dh`.
- Cause: `--dh` asks for distant terrain, but the mod is not in the lock or has `"export": false`.
- Fix: `task mods:add PACK=<id> -- distanthorizons`, or leave out `--dh` to generate only chunks. Its side may be `CLIENT` or `BOTH`.

### Pregen Distant Horizons download

- Symptom: `Distant Horizons has no downloadable file in pakku-lock.json`, `Failed to download Distant Horizons`, or a checksum mismatch of its jar.
- Cause: with `--dh` on a client-only mod, the lock entry has no file URL or usable hash, no network, or Modrinth/CurseForge is unreachable.
- Fix: for a missing file run `task mods:update PACK=<id>` (or add the mod again); otherwise run the same command again.

### Pregen world exists

- Symptom: `… already exists`.
- Cause: a world or zip of that name is there. It is never replaced.
- Fix: choose another name, or move it away yourself.

### Pregen options conflict

- Symptom: `The unfinished world differs in: …` or `holds a world without its record`.
- Cause: an unfinished world of that name was started with other settings or mods, or by a version of this repository with another Chunksmith.
- Fix: run it with the old settings (or leave them out), choose another name, or delete `packs/<id>/build/pregen/<name>/`.

### Pregen already running

- Symptom: `Another run … is working on this world`.
- Cause: a second command for the same name.
- Fix: wait for the first one. If no such run exists, delete the `pregen.pid` file named in the message.

### Pregen disk space

- Symptom: `About … GB of free space is needed`.
- Cause: about 20 KB per chunk, twice with `--zip`, plus 3 GB spare.
- Fix: choose a smaller `--radius` or free space.

### Pregen NeoForge download

- Symptom: `Cannot get the checksum of …`, a download error, or `The NeoForge installer failed`.
- Cause: no network, or the Maven repository of NeoForge is unreachable.
- Fix: run the same command again.

### Pregen Chunksmith download

- Symptom: `Failed to download Chunksmith …`, or a checksum mismatch of its jar.
- Cause: no network, or Modrinth is unreachable.
- Fix: run the same command again.

### Pregen server failed

- Symptom: `The server exited`, `did not start`, `did not answer`, `did not take the setting`, `Distant Horizons stopped` or `Chunksmith stopped`.
- Cause: the server crashed, usually because of a mod, too little memory, or a mod that does not work with Chunksmith or this Distant Horizons version.
- Fix: read the lines in the message and `packs/<id>/build/pregen/<name>/server/logs/latest.log`, fix the cause (`--memory 6G` for big packs), then run the same command. Changed mods need a new name or a deleted work folder.

### Pregen stalled

- Symptom: `Chunksmith made no progress for 10 minutes`, or the same for `Distant Horizons`.
- Cause: the pregeneration froze. For Distant Horizons, restarting it did not help. Chunksmith also waits when the server's memory is nearly full; then use a larger `--memory`.
- Fix: run the same command again; it continues.

### Pregen incomplete

- Symptom: `N of M chunks … are not finished`.
- Cause: chunks were not saved, for example because the server was killed.
- Fix: run the same command again, which generates the missing chunks. If they stay missing, delete the work folder and start over.

### Pregen region format

- Symptom: `Chunk … has unknown compression`.
- Cause: a mod or config changed how region files are written, for example to LZ4.
- Fix: remove that setting, delete the work folder and generate again.

### Pregen zip too large

- Symptom: `… is too large for a zip file`.
- Cause: zip files made here stop at 4 GB and 65,535 files.
- Fix: leave out `--zip` and pack the folder from `saves/` with another tool.

### Pregen deliver failed

- Symptom: `Cannot move the world to …`.
- Cause: `saves/` is on another drive than the pack, or is not writable.
- Fix: move the world folder named in the hint into `saves/` yourself.

## Pack pages

### Site usage

- Symptom: `task site:build` prints a usage line.
- Cause: an unknown flag, or a pack ID after `--`.
- Fix: select a pack with `PACK=<id>`, and put only the flags from the [guide](guides/pack-site.md) after `--`.

### Site no packs

- Symptom: `There are no packs to list`.
- Cause: `packs/` is empty, or every pack has `"listed": false` in its `site.json`.
- Fix: list at least one pack, or build a single page with `task site:build PACK=<id>`.

### Site JSON invalid

- Symptom: `packs/<id>/site.json: …`.
- Cause: the named field is unknown, too long or of the wrong type, a link is not `https`, or a config highlight names a file that the pack does not ship.
- Fix: correct that field; the [guide](guides/pack-site.md#add-your-own-words) shows them all.

### Site quests invalid

- Symptom: a quest file `is not valid JSON` or `must be a JSON object`, or a quest chapter `has no chapter.json`.
- Cause: a file under `packs/<id>/config/embersquesting/` is damaged or missing.
- Fix: correct the named file, or restore it from Git.

### Site names invalid

- Symptom: `packs/<id>/site-names.json is not a list of names`.
- Cause: the generated file was edited or badly merged.
- Fix: restore it from Git, or run `task site:build PACK=<id> -- --refresh-names`.

### Site names unavailable

- Symptom: `packs/<id> has no mods to read names from`, `Found no Minecraft … jar to read names from`, or `… holds no Minecraft language file`.
- Cause: `--refresh-names` reads the names from the mods and from Minecraft, and one of them is not on this computer.
- Fix: run `task setup PACK=<id>` for the mods. For Minecraft, add `--minecraft-jar <file>` with the client jar of that version from your launcher.

### Site git failed

- Symptom: `git ls-files failed in …`.
- Cause: the pages list only files that Git does not ignore, and this folder is not a working Git checkout.
- Fix: run the task in a clone of the repository, and follow Git's own message in the hint.

## Docs

### Docs check failed

- Symptom: `task check` reports `docs check found N problem(s)`.
- Cause: a broken relative link, a `task <name>` that does not exist, a troubleshooting anchor referenced by a script or workflow but missing here, or a page missing its "Use this when" opening or "Verify it worked" section.
- Fix: fix each listed line. When you add a new error with `docs: …#some-anchor`, add a heading here whose text slugs to `some-anchor` (lowercase, spaces to `-`, punctuation dropped).

## Verify it worked

Run `task doctor`: no `error` lines and the original command succeeds. For docs, `task check` passes.
