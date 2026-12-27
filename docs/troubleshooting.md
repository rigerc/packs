# Troubleshooting

Use this when a `task` command printed an error with a `docs:` link, or something in the pack misbehaves. Every error from the scripts links to a section below. Start with `task doctor`: it checks your tools, `pakku.jar`, the Prism instance, mod sides and override paths in one go. Pack files such as `pakku.json` live in `packs/<id>/`; add `PACK=<id>` to a task, or run it from inside that folder.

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
- Fix: `task mods:add -- sodium`. Use `task mods:find -- <query>` to look up slugs.

### Mods pakku failed

- Symptom: `pakku add … failed`, `pakku diff failed`, or a failure "after changing the lock".
- Cause: unknown slug, no version for Minecraft 1.21.1 + NeoForge, or a dependency problem.
- Fix: read the Pakku output above the error and check the slug with `task mods:find`. If the lock changed, review the printed diff; undo with `git checkout pakku-lock.json pakku.json` in the pack folder.

### Stale config project

- Symptom: `pakku.json projects."x" matches no mod in pakku-lock.json`.
- Cause: you removed a mod but its entry stayed in `pakku.json`, or the slug is misspelled.
- Fix: delete or correct that entry in `pakku.json`.

### Duplicate overrides

- Symptom: `<path> exists in both overrides and .pakku/server-overrides/`.
- Cause: the same path in both places makes Pakku's export pick a winner unpredictably (Pakku issue #120).
- Fix: keep the file in one place only. See [configuration](reference/configuration.md).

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

## GitHub Actions

### Actions cannot create pull requests

- Symptom: the "Mod updates" workflow fails with `GitHub Actions is not permitted to create or approve pull requests`.
- Cause: the repository (or organization) workflow permission that lets `GITHUB_TOKEN` open pull requests is off.
- Fix: Settings, Actions, General, Workflow permissions, tick **Allow GitHub Actions to create and approve pull requests**. If it is greyed out, the organization setting overrides it; ask an owner, or set a `BOT_TOKEN` secret instead. Then re-run "Mod updates"; the `bot/mod-updates` branch is reused.

## Prism

### Prism layout

- Symptom: `task setup:prism` refuses to run.
- Cause: the clone is not at `<Prism>/instances/<name>/minecraft`.
- Fix: clone into that exact place (see [getting-started](getting-started.md)). Close Prism first, then `task setup:prism`.

### Prism lock

- Symptom: `pakku-lock.json has no Minecraft version or NeoForge loader` or `Invalid pack name for instance.cfg`.
- Cause: the lock lacks NeoForge (this template is NeoForge-only) or `name` in `pakku.json` is empty or multi-line.
- Fix: restore the lock from git; set a single-line `name` in `pakku.json`.

### Prism out of sync

- Symptom: `Prism mmc-pack.json differs from pakku-lock.json`.
- Cause: Minecraft or NeoForge changed in the lock but the instance still has the old versions.
- Fix: close Prism, `task prism:sync`.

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

- Symptom: `This pack has no Distant Horizons on its server side`.
- Cause: the mod is not in the lock, is on side `CLIENT`, or is not exported.
- Fix: `task mods:add PACK=<id> -- distanthorizons` and keep its side `BOTH` ([wrong-mod-side](guides/wrong-mod-side.md)).

### Pregen world exists

- Symptom: `… already exists`.
- Cause: a world or zip of that name is there. It is never replaced.
- Fix: choose another name, or move it away yourself.

### Pregen options conflict

- Symptom: `The unfinished world differs in: …` or `holds a world without its record`.
- Cause: an unfinished world of that name was started with other settings or mods.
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

### Pregen server failed

- Symptom: `The server exited`, `did not start`, `did not answer`, `did not take the setting` or `Distant Horizons stopped`.
- Cause: the server crashed, usually because of a mod, too little memory or an incompatible Distant Horizons version.
- Fix: read the lines in the message and `packs/<id>/build/pregen/<name>/server/logs/latest.log`, fix the cause (`--memory 6G` for big packs), then run the same command. Changed mods need a new name or a deleted work folder.

### Pregen stalled

- Symptom: `Distant Horizons made no progress for 10 minutes`.
- Cause: the pregeneration froze; restarting it did not help.
- Fix: run the same command again; it continues.

### Pregen incomplete

- Symptom: `N of M chunks … are not finished`.
- Cause: chunks were not saved. Distant Horizons skips chunks whose distant terrain already exists.
- Fix: run the same command again, which loads a few missing chunks. If most are missing, delete the work folder and start over.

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

## Docs

### Docs check failed

- Symptom: `task check` reports `docs check found N problem(s)`.
- Cause: a broken relative link, a `task <name>` that does not exist, a troubleshooting anchor referenced by a script or workflow but missing here, or a page missing its "Use this when" opening or "Verify it worked" section.
- Fix: fix each listed line. When you add a new error with `docs: …#some-anchor`, add a heading here whose text slugs to `some-anchor` (lowercase, spaces to `-`, punctuation dropped).

## Verify it worked

Run `task doctor`: no `error` lines and the original command succeeds. For docs, `task check` passes.
