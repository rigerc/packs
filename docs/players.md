# For players

Use this when you want to play the pack or join its server, and you do not need to touch the repository.

## Install

- **Modrinth App**: open the pack's Modrinth page and click Install.
- **PandoraLauncher**: download the `.mrpack` and import it on the import page. This is the normal route.
- **PandoraLauncher, fork builds only (preview)**: builds of [rigerc/PandoraLauncher](https://github.com/rigerc/PandoraLauncher) with Pakku import also take the folder link `https://github.com/rigerc/packs/tree/main/packs/<id>`. It follows `main`, so you get unreleased changes and the pack shows as `0.0.0-dev`.
- **Prism Launcher**: Add instance, Import from Modrinth (search the pack), or Import and pick a downloaded `.mrpack`.
- If the pack is not approved on Modrinth yet, download the `.mrpack` from the GitHub Releases page (one release per pack and version, titled `<name> x.y.z`) and import that file in Prism or the Modrinth App.

Give the game 8 GB of memory if your PC has 16 GB or more, otherwise 4 to 6 GB. The launchers bring their own Java 21.

With 8 GB, also add these Java arguments in the instance's settings. They prevent stutters, and Distant Horizons no longer warns about the garbage collector:

```text
-XX:+UseZGC -XX:+ZGenerational
```

## Install a shared world

If the pack's author sends you a world as a zip file, unpack it into the `saves/` folder of an instance with the same pack version (open the instance's folder from your launcher). The world then appears under Singleplayer.

## Join the server

1. Use **exactly the same pack version** as the server. Update the instance when a new version is announced.
2. Add the server address the host gave you (a playit.gg address) in Multiplayer.
3. Join. If it says mods are missing or mismatched, see [server-rejects-connection](guides/server-rejects-connection.md).

## Optional client mods

Purely visual or UI mods that run only on your side are safe to add yourself in the launcher: minimaps, shader support, cosmetic or tooltip mods. Mods that add blocks, items, mobs or recipes must also be on the server, so do not add those. If unsure, ask the host. Remove the extra mods before reporting a bug.

## If the game crashes

The Crash Assistant window opens after a crash. Click **Upload all**, then the help button, and paste the copied message where the pack asks for support.

## Verify it worked

You reach the main menu with the pack's version shown, and the server list shows the server as online with a matching version.
