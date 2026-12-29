# Default options

Use this when you want new players to start with the pack's game options and key bindings, without ever overwriting what they changed themselves.

The [Default Options](https://modrinth.com/mod/default-options) mod does this. It reads the files in `packs/<id>/config/defaultoptions/`, which ship with the pack as ordinary configs:

| File              | Holds                                                                        |
| ----------------- | ---------------------------------------------------------------------------- |
| `options.txt`     | Game options, copied only when the player has no `options.txt` yet.          |
| `keybindings.txt` | Default keys. A key the player already has in `options.txt` is not replaced. |
| `servers.dat`     | Optional server list, copied only when the player has none.                  |
| `extra/`          | Other files, copied when missing, for example `extra/config/<client mod>`.   |

Never ship `options.txt` or `servers.dat` through `overrides` or `.pakku/*overrides/`: several launchers would replace the player's file on every update. `task doctor` reports that as an error.

## Base options

Every pack must have the mod and set these in `options.txt`:

| Option                   | `bastionpack` ships | Means                                      |
| ------------------------ | ------------------- | ------------------------------------------ |
| `tutorialStep`           | `none`              | skip the tutorial                          |
| `skipMultiplayerWarning` | `true`              | skip the multiplayer warning               |
| `onboardAccessibility`   | `false`             | skip the first-launch accessibility screen |
| `autoJump`               | `false`             | auto-jump off                              |
| `guiScale`               | `3`                 | GUI scale 3                                |
| `soundCategory_master`   | `0.6`               | 60% master volume                          |

The values are yours to choose, but the lines must be there: `task doctor` and `task test` check it, and `task packs:new` checks the pack it creates.

`bastionpack` has the mod, and `task packs:new` copies it. In a pack without it, run `task mods:add PACK=<id> -- default-options` (Pakku adds Balm too).

## Capture

1. `task play PACK=<id>`.
2. In the game, set the options and keys the way a new player should find them.
3. In a world, run `/defaultoptions saveAll`. The files appear in `packs/<id>/config/defaultoptions/`.

## Reduce

Edit `packs/<id>/config/defaultoptions/options.txt` and keep only deliberate choices; Minecraft fills in the rest.

- Keep the `version:` line, so Minecraft does not treat the file as coming from an ancient version.
- Keep the six base options above.
- Leave language, render distance and fullscreen alone.
- Delete `lastServer`, `soundDevice` and `fullscreenResolution`: they describe your computer, and `task doctor` warns about them.

```text
version:<the number from your capture>
tutorialStep:none
skipMultiplayerWarning:true
onboardAccessibility:false
autoJump:false
guiScale:3
soundCategory_master:0.6
```

`saveAll` also fills `defaultResourcePacks` in `packs/<id>/config/defaultoptions-common.toml`. Set it back to `[]` and keep the `resourcePacks:` line in `options.txt` instead. The setting is applied after the game has loaded, so the first launch [loads everything twice](../troubleshooting.md#first-launch-hangs-in-a-world).

Resolve key conflicts between the pack's mods in `keybindings.txt`. Ship `servers.dat` only if the pack has a public server, otherwise delete it. Defaults for client mods, such as Sodium, go under `extra/config/`.

## Test

Close the game, then delete your own options and start again:

```sh
rm packs/<id>/options.txt
task play PACK=<id>
```

That file is your personal settings for the dev instance and is not in Git. The options and keys you shipped should now be in effect. Delete `packs/<id>/servers.dat` too if you ship one.

## Ship

1. `task doctor PACK=<id>`.
2. `task build PACK=<id>`; the files are in the `.mrpack` under `overrides/config/defaultoptions/`.
3. Commit `packs/<id>/config/defaultoptions/` and add a line under `## [Unreleased]` in the pack's changelog.

## The KubeJS web server

KubeJS would open a local web server in every client and server. Each pack turns it off with `kubejs/config/web_server.json`, and `task build` refuses a file that is switched on or holds a token.

To use it while developing, set `enabled` to `true` and delete the `auth` line, so KubeJS makes a new token. Before building, undo it:

```sh
git restore packs/<id>/kubejs/config/web_server.json
```

## Limits

- `options.txt` defaults apply only on a first launch. Changing them later does not affect players who already have the pack.
- Players who sync `options.txt` between Pandora instances keep their synced values. Pandora does not sync it by default.

## Verify it worked

Import the `.mrpack` into a new instance: the game starts with your defaults. Change an option and a key, update the instance to a newer build, and both changes are still there.
