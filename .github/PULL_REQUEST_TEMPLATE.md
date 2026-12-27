## What and why

<!-- One or two sentences. -->

## Checklist

- [ ] Added a line under `## [Unreleased]` in `packs/<id>/CHANGELOG.md` of each changed pack
- [ ] Tested in game with `task play PACK=<id>` (and `task doctor PACK=<id>` is clean if mods changed)
- [ ] `task check`, `task test` and `task build PACK=<id>` pass
- [ ] `pakku-lock.json` changed only through the `mods:` tasks
