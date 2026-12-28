# Workflows

Use this when you need to know what each GitHub Actions workflow runs and which secrets and variables it reads. Nothing needs editing in the workflow files: everything is derived from the packs under `packs/`, the repository, or the settings below.

## ci.yml

Runs on pushes to `main`, on pull requests and on manual dispatch.

| Job         | Does                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check`     | `task check`, `task test`, then in a copy: `task packs:new` from `bastionpack`, followed by check, test and build of the new pack.                                                   |
| `changes`   | Lists the packs to build.                                                                                                                                                            |
| `pack`      | Once per listed pack: `task build`, upload `mrpack-<id>`, server smoke test (real `itzg/minecraft-server` boot) and a job summary with the mod diff. Skipped when the list is empty. |
| `CI result` | Fails when any job above failed or was cancelled. Require this one in branch protection.                                                                                             |

A pack is listed when files under `packs/<id>/` changed (compared with the pull request's base, or the previous head of `main`). A change to `scripts/`, `.github/`, `Taskfile.yml`, `mise.toml`, `package.json` or `pnpm-lock.yaml` lists every pack, and so does a manual run. CI only verifies and never pushes commits.

## release.yml

Runs on a tag `<id>/x.y.z`, such as `bastionpack/1.2.0` (created by `task release`). It fails if `packs/<id>` does not exist. Three jobs:

1. `build`: builds and checks the exports of that pack and version.
2. `smoke`: two parallel jobs boot a server from the `.mrpack` and from the CurseForge zip. The second skips itself without `CURSEFORGE_API_KEY`.
3. `release`: creates a GitHub Release titled `<name> x.y.z` with the `.mrpack`, the CurseForge zip, the server pack if built, and notes (the pack's changelog section plus the mod diff; `-alpha`/`-beta` versions are pre-releases). Then it publishes to each configured platform in its own step: one failing does not stop the other, and the job ends red.

The CurseForge file id is stored as an asset of the GitHub Release, so re-running does not upload twice ([details](../troubleshooting.md#curseforge-upload-unrecorded)).

## mod-updates.yml

Weekly (Monday) and on manual dispatch, once per pack. A pack that targets CurseForge is skipped with a notice without `CURSEFORGE_API_KEY`. Runs `task mods:update`, stops if that pack's lock is unchanged, otherwise builds, smoke-tests and opens or updates one PR from `bot/mod-updates-<id>` with the diff and the smoke result. Nothing is auto-merged.

PRs opened with `GITHUB_TOKEN` do not trigger other workflows, which is why the test runs inside this workflow. Setting `BOT_TOKEN` makes normal CI run on the PR too.

## site.yml

Runs on pushes to `main` that change a pack or the page generator, and on manual dispatch. Builds the [pack pages](../guides/pack-site.md) and publishes them on GitHub Pages. If Modrinth cannot be reached it fails and the published pages stay. Until GitHub Pages is on (Settings, Pages, Source: **GitHub Actions**) it only builds, with a notice.

## Secrets and variables

Set in the repo under Settings, Secrets and variables, Actions.

| Name                 | Kind             | Needed for                                                                |
| -------------------- | ---------------- | ------------------------------------------------------------------------- |
| `MODRINTH_TOKEN`     | secret           | Modrinth upload. Missing: skipped with a notice.                          |
| `CURSEFORGE_TOKEN`   | secret           | CurseForge upload. Missing: skipped with a notice.                        |
| `CURSEFORGE_API_KEY` | secret           | Updating mods on CurseForge and the CurseForge smoke test. CI needs none. |
| `DISCORD_WEBHOOK`    | secret, optional | Release announcement. Missing: skipped.                                   |
| `BOT_TOKEN`          | secret, optional | Lets the update PRs trigger CI.                                           |
| `BUILD_SERVERPACK`   | variable         | `true` also builds the server zip, for every pack.                        |

Project IDs are per pack, in `packs/<id>/pack.json`: `modrinthProjectId` and `curseforgeProjectId`. An empty one skips that platform.

Dependabot (`.github/dependabot.yml`) also opens one weekly PR with all updates to GitHub Actions, npm dev dependencies and the pinned Docker images in `server/compose.yaml`.

Repository setting **Allow GitHub Actions to create and approve pull requests** (Settings, Actions, General) must be on for the weekly update PRs to be created with `GITHUB_TOKEN`.

Missing optional secrets never fail a build. See [first-modrinth-release](../guides/first-modrinth-release.md) and [enable-curseforge](../guides/enable-curseforge.md).

## Verify it worked

The Actions tab shows `CI result` green on a PR, and a release run lists the Modrinth step as uploaded or "skipped" with the reason.
