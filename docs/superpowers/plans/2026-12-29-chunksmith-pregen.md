# Pregenerate with Chunksmith

**Goal:** `task world:pregen` generates the chunks with [Chunksmith](https://modrinth.com/mod/chunksmith). Distant Horizons (DH) stays, but only to turn those chunks into distant terrain. The command and its options stay the same. It works whether or not the pack has Chunksmith; players need it only if the pack relies on it for distant terrain.

**Why:** DH is a renderer with a pregeneration command. `scripts/pregen.ts` works around its freezes, its early "complete" message and the chunks it skips. Chunksmith reports what it generated and skipped, continues over existing chunks, and holds new chunks until their neighbours exist, so that mods can still build in them. Do not expect it to be faster.

## Verified facts

Run on 2026-12-29 with BastionPack's server files, NeoForge 21.1.264, DH 3.5.0, DHTurbo 1.7.2 and Chunksmith 5.2.0, or read in Chunksmith's source. The runs were small and shared the computer with other programs.

| Fact                                                                                                                                                                                                | How it was checked                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Chunksmith 5.2.0 exists for NeoForge 1.21.1, with no required mods. It is GPL-3.0.                                                                                                                  | Modrinth, jar metadata            |
| It never writes DH's database. It keeps its own store in `<world>/chunksmith/lod`; a player's game needs Chunksmith to pass that on to DH.                                                          | Source                            |
| `inject_dh` is a client command. A dedicated server cannot use it.                                                                                                                                  | Source                            |
| `lodDhOverride` has no effect next to DHTurbo: it registers after DHTurbo, and DH kept generating chunks itself.                                                                                    | Run                               |
| A DH on the server records chunks while Chunksmith generates them, but not reliably: 47 of 49 inner sections were there after an immediate stop.                                                    | Run, `DistantHorizons.sqlite`     |
| A `dh pregen` afterwards fills the gaps: 12 s for 4,112 chunks that were mostly recorded; a second pass took 0.2 s.                                                                                 | Run                               |
| Sections made this way are about as large as those of DH alone (58,297 and 58,217 bytes on average) with equally long generation-step data.                                                         | Run                               |
| All 1,089 chunks of a 33 by 33 square were finished in the region files after a normal stop.                                                                                                        | Run, `unfinishedChunks`           |
| Speed: about 30 chunks/s with Chunksmith and DH together, about 32 with DH alone. One longer run dropped to 8 to 18 for minutes, cause unknown.                                                     | Run                               |
| Chunksmith prints a red "REMOVE IT" banner when DH is on a server. `serverRendererWarning false` stops it.                                                                                          | Run                               |
| `cs start` asks for `cs confirm` when an unfinished task is saved in `config/chunksmith/tasks`. Without that task it starts at once and skips finished chunks.                                      | Source; skipping also seen in run |
| World-entry pregeneration is in the NeoForge 1.21.1 jar and is on by default, although the wiki says it needs Minecraft 26. It never runs on a dedicated server. | Source, jar contents |
| The store took 6.7 KB a chunk. Not tried: a player's game reading a delivered store. | Run |
| C2ME, which Lunarshore has, needs special handling in Chunksmith, which has it. They work together.                                                                                                     | Chunksmith changelog, run |

## Two ways to make distant terrain

The command looks at the pack and chooses. It never changes the pack's mods.

| DH on the server side | Chunksmith in the pack       | What happens                                                                                                              |
| --------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Yes                   | No                           | **DH way**, with a pinned Chunksmith added to the work folder only. BastionPack and Lunarshore today.                      |
| Yes                   | Yes, any side                | **DH way**, with the pack's Chunksmith. If the pack has it on side `CLIENT`, the pinned one is added.                      |
| No                    | Yes, on both sides           | **Store way**, the setup Chunksmith [advises](https://github.com/Kishku7/Chunksmith/wiki/Supported-Renderers).              |
| No                    | No, or only on one side      | Error `Pregen needs distant terrain`: put DH on side `BOTH`, or Chunksmith on side `BOTH`.                                 |

|                         | DH way                          | Store way                                                                                   |
| ----------------------- | ------------------------------- | ------------------------------------------------------------------------------------------- |
| Distant terrain is in   | DH's own database               | `<world>/chunksmith/lod`                                                                    |
| In the game             | There at once                   | Chunksmith passes it to DH on the first visit, at most 100 chunks/s (3 minutes for 16,400)  |
| Players need Chunksmith | No                              | Yes                                                                                         |
| `lodEnabled` in the run | `off`                           | `on`                                                                                        |
| `dh pregen` afterwards  | Yes, it fills gaps              | No                                                                                          |
| `<world>/chunksmith`    | Deleted                         | Kept                                                                                        |
| Area                    | `areaChunks`, as now            | Chunksmith's own square, `2 * radius + 1` chunks wide                                       |

With both mods on both sides, DH wins, because its terrain is there at once.

**The jar.** After unpacking the server files, look for a jar in `mods/` whose `neoforge.mods.toml` has the mod ID `chunksmith`. This also finds a jar from `.pakku/overrides`. Only without one is the pinned jar downloaded, because two copies could stop the server or load the wrong one. A pack's own version must be 5.x, the major version whose messages and settings were checked; another one is the error `Pregen Chunksmith version`.

**The pack's config.** A pack may ship `config/chunksmith/config.json`. Change only our keys, only in the work folder.

**World-entry pregeneration.** Chunksmith in a player's game generates 4,096 blocks around the spawn when a world opens, behind a countdown and a progress screen. This is on by default, so a finished world with radius 64 (1,024 blocks) would start it again. Its record of finished worlds is an internal format, so do not write one. Instead, when the pack has Chunksmith on its client side and its config does not have `"worldEnterPregen": false`, the command ends with a note that names the setting. In the store way it also notes `lodEnabled` when the pack turned that off, because the player's game then ignores the store.

## The new flow

1. Choose the way from the lock and `pakku.json`. Export the server files and install NeoForge, as now.
2. Use the pack's Chunksmith jar, or download the pinned one (URL and SHA-256 in `scripts/pregen.ts`, through `downloadVerified`).
3. Merge our settings into `config/chunksmith/config.json` before the start, and delete `config/chunksmith/tasks`.
4. For each dimension, for each part of 32 by 32 chunks that is not finished: `cs start <dimension> square <x> <z> 256`, wait for `Task finished for <dimension>` and `drain finished`. Then `save-all flush`.
5. DH way, for each dimension: one `dh pregen start` over the same area, then `save-all flush`. Store way: `execute in <dimension> run cs lod status`, and fail when `records` is lower than the number of chunks.
6. Stop the server and count the chunks in the region files. In the DH way, delete `<world>/chunksmith`. Deliver as now, then print the notes.

Settings for step 3: `lodEnabled` as in the table, `serverRendererWarning: false`, `autoPauseOnOverload: false`, `updateInterval: 2`, `silent: false`, `language: "en"`, and in the store way `lodExcludedDimensions: "none"`. The throttles protect players, and there are none; the test used a tick budget of 500, a target of 1000 and a ceiling of 2000 ms. Keep the heap and write limits.

**Area in the DH way.** DH's square is off-centre by up to 4 chunks. `areaChunks` stays the definition, so the printed corners, the size estimate and the final count do not change. Chunksmith gets that square in parts. DH adds one 4 by 4 section outside the square, which is not counted.

## Tasks

**Status:** the DH way for packs without their own Chunksmith is built (tasks 1, 4, 6, 8 and 10, and the parts of 5, 7 and 11 that it needs). Still open: tasks 2, 3 and 9, and everything for packs that contain Chunksmith.

**Changed while building:** `areaChunks` leaves out DH's extra 4 by 4 section, so that Chunksmith generates every chunk that is counted (4,096 at radius 32) and a repeated run can always fix a missing one. `VERIFICATION FAILED` is not read: it can come up to 45 s after `Task finished`, and the final count checks every chunk instead of a sample.

**Found while building: large tasks slow down.** Without C2ME, Chunksmith 5.2.0 unloads almost nothing while a task runs. After a few thousand chunks the server thread mostly retries unloads: BastionPack's overworld at radius 32 took 205 s against 99 s for DH alone, and the Nether fell from 130 to 9 chunks/s. It happens with Chunksmith as the only mod too. Fewer chunks at a time (131 s) and `tick sprint` (138 s) help only in part, and `throttleMaxAddedChunks` stops the run for two minutes at a time. Chunksmith does unload after each task, so the area is generated in parts of 32 by 32 chunks: in a bare test 90 s instead of 117 s, without a slowdown.

The finished command ran on BastionPack at radius 32 in the overworld and the Nether, stopped in both phases and continued: all chunks finished. Not run to the end: radius 64, and Lunarshore with the parts (its result below is with one large task).

Each step starts with its test in `scripts/pregen.test.ts`; `FakeServer` learns the `cs` commands and answers with the lines recorded on 2026-12-29.

1. **Try Lunarshore first. Done on 2026-12-29: passed, go on.** See the result below.
2. **Try the store way.** In a scratch copy of BastionPack, put Chunksmith on `BOTH` and DH and DHTurbo on `CLIENT`, make a world with radius 32 and open it in the game. Check that DH shows all of it, also with DHTurbo generating terrain at the same time. **If not, leave the store way out**, and let that pack get the error.
3. **Choose the way.** Replace `assertDistantHorizons` with `terrainWay(packDir)`. Test every row of the table above, and side and export overrides in `pakku.json`.
4. **Area.** Add `areaParts(x, z, radius)` to `scripts/lib/pregen-area.ts`. Test odd and even radii and negative centres: the parts cover exactly `areaChunks`.
5. **Install and configure.** Add the jar search, the pin, the download and the config merge. Test that a pack's jar is not doubled, an old version is refused, and a pack's other settings survive. Put the way and the Chunksmith version in `pregen.json`; `resumeRecord` reports a difference, and also an unfinished world without those fields.
6. **Generate.** Add `chunksmithPass`: progress every 10 s from `Processed: N chunks (P%)`, success on `Task finished`, failure on `VERIFICATION FAILED` or `Task stopped`, and `Pregen stalled` after 10 minutes without progress. Backpressure lines are not failures.
7. **Distant terrain.** DH way: keep `pass()` with its restart after a freeze, because it runs right after a busy phase, but run it once instead of twice. Store way: check the records and keep the folder; add 7 KB a chunk to the size estimate.
8. **Stop and continue.** `Server.stop` sends `cs pause`, `dh pregen stop` (DH way only), `stop`. Test an interruption in both phases; the next run skips what exists.
9. **Notes at the end.** World-entry pregeneration and `lodEnabled`, as described above.
10. **Remove what is no longer needed.** Remove `PASSES`, and `loadChunks`, `loadable` and `FORCELOAD_BATCH`. The final count stays: DH can have the terrain of a chunk that was never saved.
11. **Docs.** Update `docs/guides/pregenerate-world.md` with both ways and a section for packs with Chunksmith: side `BOTH` for the store way, and `"worldEnterPregen": false`. Check the side after `task mods:add`, because Modrinth lists the mod as optional on the client. Update `docs/reference/tasks.md` and the pregeneration part of `docs/troubleshooting.md`: `Pregen needs distant terrain` replaces `Pregen needs Distant Horizons`, `Pregen Chunksmith download` and `Pregen Chunksmith version` are new, and `Pregen stalled` and `Pregen incomplete` name both mods. In Lunarshore's `NOTES.md`, say that Chunky stays out of the pack and why Chunksmith is safe here: DH fills the holes afterwards. Add an entry under `[Unreleased]` in BastionPack's changelog.

### Result of task 1

Lunarshore's server files (302 mods with C2ME, NeoForge 21.1.268), radius 32, seed 12345, 6 GB of memory, one run each on an otherwise idle computer:

|                                       | Chunksmith, then DH                | DH alone (now)                        |
| ------------------------------------- | ---------------------------------- | ------------------------------------- |
| Generating, with waits and saves      | 130 s (120 s for 4,225 chunks)     | 111 s (99 s for 4,112 chunks)         |
| Chunks per second                     | 35                                 | 41                                    |
| Not finished before the server stops  | 0                                  | 74, after both passes                 |
| Not finished after the server stopped | 0                                  | 0                                     |
| Terrain sections in DH's database     | 257 of 257, all at the same step   | 257 of 257, all at the same step      |

It takes 1.17 times as long, below the limit of 1.5. There was no crash, no `VERIFICATION FAILED` and no C2ME error. DH had recorded every chunk by itself, so its pass took 0.4 s; BastionPack's needed 12 s, so the pass stays. Forced loading of missing chunks can go. Not covered: other dimensions, interruptions, and larger areas.

Not included: adding Chunksmith to our packs, packs with neither mod, Chunksmith's LOD horizon, trimming, and the Docker server.

## Risks

- **Chunksmith changes often** (four 5.x releases between 22 and 29 December). Our version is pinned and only a few of its messages are read, but a pack's own version moves with `task mods:update`. Run the command once after such an update.
- **It advises against DH on the same server.** A later version could refuse to start; the pin protects us until we update it, but not a pack with its own Chunksmith.
- **Slower.** 1.17 times as long on Lunarshore at radius 32. Larger areas were not measured.

## Verify it worked

- `task check` and `task test` pass, and `task build` works for both packs.
- `task world:pregen PACK=bastionpack -- cs-test --radius 32 --seed 12345` and the same for Lunarshore end with `all 4096 chunks are finished`.
- One run with `--dimension the_nether`, and one stopped with Ctrl+C in each phase and continued, end the same way.
- DH way: the world has no `chunksmith` folder. In the game, without Chunksmith, the distant terrain is there right away and has no holes.
- DH way with Chunksmith added to a scratch pack: one Chunksmith jar in the work folder, and the note about `worldEnterPregen` at the end. With that setting off, the world opens without a countdown.
- Store way, in the scratch pack of task 2: the world keeps `chunksmith/lod`, and DH shows the whole area after the first visit.
