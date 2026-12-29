# Pregenerate a world

Use this when you want a single-player world with its terrain, and optionally its Distant Horizons view, already generated to play in your launcher or to hand to players.

[Distant Horizons](https://modrinth.com/mod/distanthorizons) and [Turbo for Distant Horizons](https://modrinth.com/mod/turbo-for-distant-horizons) (DHTurbo) are optional. Add them with `task mods:add PACK=<id> -- distanthorizons` (and `turbo-for-distant-horizons` if you want it). Their side may be `CLIENT` or `BOTH`; `CLIENT` keeps Distant Horizons out of the server pack. When Distant Horizons is on `BOTH` or `SERVER`, the command uses it for distant terrain. When it is on `CLIENT`, pass `--dh` to install the pack's locked Distant Horizons jar into the work server and generate distant terrain; without `--dh`, or without the mod, the command generates only the chunks. The command brings [Chunksmith](https://modrinth.com/mod/chunksmith), which generates the chunks. Do not add Chunksmith to the pack; players do not need it.

Settle the mods and data packs that change world generation first: chunks that exist do not change later.

## Make a world

```sh
task world:pregen PACK=<id> -- my-world --radius 64
```

| Option            | Meaning                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `--radius 64`     | In chunks, at least 32. The default 64 is about 16,400 chunks: roughly 330 MB and 10 minutes without mods.    |
| `--seed S`        | The world seed. Without it a random one is chosen and printed.                                                |
| `--dimension <d>` | `minecraft:overworld` (default), `the_nether`, `the_end` or a mod's dimension. Repeat it for more than one.   |
| `--zip`           | Also write `packs/<id>/build/worlds/my-world.zip`.                                                            |
| `--memory 4G`     | Java heap of the server. Raise it if a big pack runs out of memory.                                           |
| `--dh`            | For a client-only Distant Horizons, install its locked jar into the work server and generate distant terrain. |

The overworld area is around the spawn point, the Nether around an eighth of it, the End around 0, 0. It is a square that is not exactly centered; the command prints its corners. A modded pack is slower and larger than the figures above.

The command builds the pack's server files (as `task build SERVERPACK=true` does), installs the NeoForge version of the pack into `packs/<id>/build/pregen/my-world/`, and runs that server on `127.0.0.1` only. It accepts the [Minecraft EULA](https://aka.ms/MinecraftEULA) for it, as the repository's other servers do. It needs Java 21 and a network connection, not Docker, and never touches the Docker server or its world.

Chunksmith generates the chunks. When Distant Horizons is used, it then adds the distant terrain that Chunksmith has not recorded yet. Chunksmith's settings and the chunk mode of Distant Horizons apply only in that folder; if DHTurbo is in the server files, its generator is set to `DISTANT_HORIZONS` there as well. Your pack's mods and configs do not change. When it finishes, every chunk is counted in the region files before the world is delivered.

## Play it

The world is in `packs/<id>/saves/my-world`. `task play PACK=<id> -- --world my-world` opens it, with a [recent fork build](../troubleshooting.md#pandora-too-old) of PandoraLauncher. If your launcher's instance uses the pack folder as its game folder, the world is under Singleplayer as `my-world`: survival, normal difficulty, cheats off. Otherwise copy the folder into the instance's `saves/`. DHTurbo draws the terrain beyond the generated area as usual.

An existing world is never changed or replaced: choose a new name, or move the old one away yourself.

In a Git worktree the world is deleted together with the worktree; [copy it out](play-from-a-worktree.md#before-you-remove-the-worktree) to keep it.

## Share it

Send the zip from `--zip`. Players unpack it into the `saves/` folder of an instance with the same pack version ([for players](../players.md#install-a-shared-world)). `saves/` is ignored by Git and is not part of any export. Zip files made here stop at 4 GB; pack a larger world with another tool.

## Continue an interrupted run

`Ctrl+C` saves and stops the server; wait for it. Run the same command again to continue the same world; chunks that exist are skipped. Press `Ctrl+C` twice only to kill a server that hangs.

Options you leave out are taken from the unfinished world. A different seed, radius, dimension, mod list, NeoForge or Chunksmith version, or adding `--dh` after a run without it, is an error ([why](../troubleshooting.md#pregen-options-conflict)). To start over, delete `packs/<id>/build/pregen/my-world/`.

## Verify it worked

The command ends with `all N chunks are finished` for each dimension and the path of the world. In the game the world opens under Singleplayer, and the distant terrain is there right away.
