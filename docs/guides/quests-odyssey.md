# Quests with Odyssey Quests

Use this when your pack needs a quest book that works with a Modrinth-first pack.

Odyssey Quests (formerly Heracles, MIT license) is on Modrinth for Minecraft 1.21.1 NeoForge. FTB Quests, FTB Library and FTB Teams are CurseForge-only and have no declared license, so they are not suitable for a Modrinth pack.

## Add it

```sh
task mods:find PACK=<id> -- odyssey
task mods:add PACK=<id> -- <slug-from-the-search>
task doctor PACK=<id>
```

Check its `side` with `task doctor` (the mod is needed on both client and server).

## Author quests

Quest data lives in the mod's config folders. Edit it in game with the quest editor and commit it (`config/` and `defaultconfigs/` in `packs/<id>/` are overrides). Keep quest data in one place: do not also put the same path under `.pakku/server-overrides/`.

## Verify it worked

Launch the instance and open the quest book, then `task build PACK=<id>` and `task server:smoke PACK=<id>` pass and the quests appear for a player on the server.
