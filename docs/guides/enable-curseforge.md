# Enable CurseForge

Use this when you also want to publish a pack to CurseForge. `bastionpack`, and packs made from it, already export both platforms; only the project and its token are missing.

> **Partly verified.** A server booted from the CurseForge zip of `bastionpack`. No file has been uploaded to CurseForge with this tooling, and no one has imported the zip in the CurseForge app. Before your first release, import `packs/<id>/build/curseforge/*.zip` there by hand and reach the main menu.

## Steps

1. Get a CurseForge API key (https://console.curseforge.com/, API keys) and put `CURSEFORGE_API_KEY` in `.env`. It is needed to add, link and update mods, not to build.
2. Only for a Modrinth-only pack: switch the target and link the mods.

    ```sh
    cd packs/<id>
    java -jar ../../pakku.jar set -t multiplatform
    task mods:link -- ferrite-core=ferritecore
    ```

    Pass a `<modrinth-slug>=<curseforge-slug>` pair for every mod whose slug differs; the task lists what is left. Linking adds each mod again, which can pick a newer version: the task reports every change, so review it. Then run `task doctor` for sides and differing files.

3. `task build PACK=<id>` writes and checks `build/modrinth/*.mrpack` and `build/curseforge/*.zip`. A mod that is only on one platform fails the check ([mod not on a platform](mod-not-on-modrinth.md)).
4. Create the CurseForge project (a modpack) and an upload token (https://authors.curseforge.com/, API tokens). The token is not the API key.
5. Put the numeric project id in `curseforgeProjectId` in `packs/<id>/pack.json`. Set the GitHub secrets `CURSEFORGE_TOKEN` and `CURSEFORGE_API_KEY`.
6. Optional: `"publishServerPack": true` also uploads the server pack as a child of the client file. The API documents child files but not this use, so check the first one on the project page.
7. Preview with `task publish:curseforge PACK=<id> -- --dry-run`, then release as usual (`task release PACK=<id> -- x.y.z`).

## Modrinth only

A pack can stay or become Modrinth-only: `java -jar ../../pakku.jar set -t modrinth` in the pack folder. It needs no CurseForge key.

## Verify it worked

The release workflow's "Publish to CurseForge" step prints the file id, the GitHub Release has a `curseforge-<project>-client.json` asset, and the file appears on the CurseForge project (CurseForge reviews files before listing them).
