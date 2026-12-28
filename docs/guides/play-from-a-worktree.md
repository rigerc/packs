# Play from a worktree

Use this when you test several branches at once, each in its own Git worktree, and want to start the game from each of them.

## Start it

In the worktree:

```sh
task play PACK=<id>
```

Every checkout has its own Pandora instance, linked to its own `packs/<id>` folder:

| Checkout                             | Instance              |
| ------------------------------------ | --------------------- |
| Main                                 | `<id>-dev`            |
| Worktree on branch `feat/add-create` | `<id>-dev-add-create` |
| Worktree without a branch            | `<id>-dev-<folder>`   |

If a name is taken, a number is added. The link decides which instance belongs to a checkout, not the name: you can rename it in Pandora or switch branches, and it stays the same instance. A new one starts with the settings of the main checkout's instance (memory, Java, account); later changes are its own.

Games from different worktrees can run at the same time. Each takes the memory of its instance, 8 GB by default.

## Go straight into a world or server

```sh
task play PACK=<id> -- --world my-world
task play PACK=<id> -- --server localhost
task play PACK=<id> -- --account Steve
```

These, and `task pandora:stop`, need a [recent fork build](../troubleshooting.md#pandora-too-old) of PandoraLauncher. `--account` goes with either of the others.

## Stop it

```sh
task pandora:stop PACK=<id>
```

This stops only the game of this checkout. Pandora kills a game that has not closed after 3 seconds, which can cut off the saving of a large world. If the world matters, use Save and Quit in the game.

## Before you remove the worktree

`git worktree remove` deletes `packs/<id>/saves/` without a warning, because Git ignores that folder. Copy worlds you want to keep to another checkout first. Do not open a world on a branch that lacks some of its mods: their blocks and items disappear from it.

The instance stays behind in Pandora. Clean up with:

```sh
task pandora:prune
task pandora:prune -- --yes
```

The first lists the instances whose checkout is gone, the second deletes them.

## Verify it worked

`task doctor PACK=<id>` in the worktree says `Pandora <id>-dev-<branch> is linked and up to date`, and does not mention instances of checkouts that are gone.
