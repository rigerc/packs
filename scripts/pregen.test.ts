import assert from "node:assert/strict";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { zipSync } from "fflate";
import type { LineProcess } from "./lib/exec.ts";
import { areaChunks } from "./lib/pregen-area.ts";
import { levelDat, writeRegions } from "./lib/region-fixture.ts";
import type { Pos } from "./lib/region.ts";
import {
    assertDistantHorizons,
    centerOf,
    Interrupted,
    launchArgument,
    parseRequest,
    pregen,
    regionDir,
    setProperties,
    setTurboGenerator,
    type Deps,
    type DistantHorizonsDownload,
} from "./pregen.ts";

// Recorded on a NeoForge 21.1.264 server with Distant Horizons 3.5.0 and DHTurbo 1.7.2.
const PREFIX =
    "[27Dec2026 23:53:21.603] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: ";
const DH =
    "[27Dec2026 23:53:13.004] [DH-World Gen Thread[2]/INFO] [DistantHorizons-DistantHorizons-com.seibel.distanthorizons.core.generation.PregenManager/]: ";
const TURBO =
    "[27Dec2026 23:53:02.748] [Server thread/INFO] [com.pockyl.dhturbo.DhTurbo/]: Generating distant terrain of minecraft:overworld with DH Turbo";
const DONE =
    '[27Dec2026 23:53:08.786] [Server thread/INFO] [net.minecraft.server.dedicated.DedicatedServer/]: Done (8.750s)! For help, type "help"';
const progress = (radius: string) =>
    `${DH}Generated radius: ${radius} / 32 chunks (58 cps, 5.5%), ETA: 1m 5s`;

// Recorded on a NeoForge 21.1.268 server with Chunksmith 5.2.0.
const CS_START = `${PREFIX}[Chunksmith] Task started in minecraft:overworld for the square region centered at -320, -192 with radius 256.`;
const CS_DONE = `${PREFIX}[Chunksmith] Task finished for minecraft:overworld. Processed: 1089 chunks (100.00%), Total time: 0:00:17 -- 36 already generated (skipped), 1053 newly generated`;
const CS_DRAINED =
    "[29Dec2026 20:49:12.100] [Server thread/INFO] [Chunksmith/]: Chunksmith: drain finished (back to where the run started). 841 chunks resident, 3025 freed, 0 above where the run started, took 0s.";
const csProgress = (count: number) =>
    `${PREFIX}[Chunksmith] Task running for minecraft:overworld. Processed: ${count} chunks (11.20%), ETA: 0:01:28, Rate: 42.3 cps, Current: 17, 29 -- 23 already generated (skipped), 450 newly generated`;

const RADIUS = 32;
const SPAWN = { x: -96, z: 32 };

type Behaviour = {
    turbo?: boolean;
    /** What each `cs start` does; the default generates everything and finishes. */
    onChunks?: (server: FakeServer) => void;
    /** What each `dh pregen start` does; the default completes. */
    onStart?: (server: FakeServer, count: number) => void;
    /** Chunks never saved by pregeneration. */
    lost?: number;
};

class FakeServer implements LineProcess {
    sent: string[] = [];
    starts = 0;
    exit: Promise<number>;
    private listeners: ((line: string) => void)[] = [];
    private resolve!: (code: number) => void;
    private saved = new Map<string, Pos>();
    private readonly serverDir: string;
    private readonly world: string;
    private readonly behaviour: Behaviour;

    constructor(serverDir: string, behaviour: Behaviour) {
        this.serverDir = serverDir;
        this.behaviour = behaviour;
        const properties = readFileSync(join(serverDir, "server.properties"), "utf8");
        this.world = join(serverDir, "universe", /^level-name=(.*)$/m.exec(properties)![1]!);
        this.exit = new Promise((r) => (this.resolve = r));
        queueMicrotask(() => {
            mkdirSync(join(this.world, "region"), { recursive: true });
            writeFileSync(join(this.world, "level.dat"), levelDat(SPAWN.x, SPAWN.z));
            writeFileSync(join(this.world, "session.lock"), "");
            if (behaviour.turbo) this.emit(TURBO);
            this.emit(DONE);
        });
    }

    onLine(fn: (line: string) => void): void {
        this.listeners.push(fn);
    }

    emit(line: string): void {
        for (const fn of this.listeners) fn(line);
    }

    die(code: number): void {
        this.resolve(code);
    }

    kill(): void {
        this.die(137);
    }

    /** Saves the area around the spawn point, but for the last `lost` chunks. */
    generate(lost = this.behaviour.lost ?? 0): void {
        const chunks = areaChunks(SPAWN.x, SPAWN.z, RADIUS);
        this.save(chunks.slice(0, chunks.length - lost));
    }

    private save(chunks: Pos[]): void {
        for (const c of chunks) this.saved.set(c.join(), c);
        const dir = join(this.world, "region");
        writeRegions(
            dir,
            [...this.saved.values()].map((pos) => ({ pos })),
        );
    }

    complete(): void {
        this.emit(progress("31.9"));
        this.emit(`${PREFIX}Pregen is complete`);
    }

    send(line: string): void {
        this.sent.push(line);
        queueMicrotask(() => this.answer(line));
    }

    private answer(line: string): void {
        const config = /^dh config generation\.(chunkMode|plan) (\S+)$/.exec(line);
        if (config) {
            const file = join(this.serverDir, "config", "DistantHorizons.toml");
            const key = config[1] === "plan" ? "generatorPlan" : "chunkGeneratorMode";
            const old = existsSync(file) ? readFileSync(file, "utf8") : "";
            writeFileSync(file, `${old}\t\t${key} = "${config[2]}"\n`);
        } else if (line === "list") {
            this.emit(`${PREFIX}There are 0 of a max of 20 players online: `);
        } else if (line === "save-all flush") {
            this.save([]);
            this.emit(`${PREFIX}Saved the game`);
        } else if (line.startsWith("cs start")) {
            this.emit(CS_START);
            if (this.behaviour.onChunks) this.behaviour.onChunks(this);
            else {
                this.generate();
                this.emit(CS_DONE);
                this.emit(CS_DRAINED);
            }
        } else if (line.startsWith("dh pregen start")) {
            this.starts++;
            if (this.behaviour.onStart) this.behaviour.onStart(this, this.starts);
            else this.complete();
        } else if (line === "dh pregen stop") {
            this.emit(`${PREFIX}Pregen is cancelled`);
        } else if (line === "stop") {
            this.die(0);
        }
    }
}

type Setup = {
    dir: string;
    deps: Deps;
    servers: FakeServer[];
    logs: string[];
    installs: { serverDir: string; download: DistantHorizonsDownload }[];
    exports: () => number;
    behaviour: Behaviour;
    controller: AbortController;
};

function makeLock(mods: { slug: string; side?: string; files?: object[] }[]): string {
    return JSON.stringify({
        target: "modrinth",
        mc_versions: ["1.21.1"],
        loaders: { neoforge: "21.1.264" },
        projects: mods.map((m) => ({
            pakku_id: m.slug,
            type: "MOD",
            side: m.side ?? "BOTH",
            slug: { modrinth: m.slug },
            name: {},
            id: {},
            files: m.files ?? [
                {
                    type: "modrinth",
                    file_name: `${m.slug}.jar`,
                    id: `${m.slug}-file`,
                    url: `https://example.test/${m.slug}.jar`,
                    hashes: { sha512: "a".repeat(128) },
                },
            ],
        })),
    });
}

async function withPack(fn: (s: Setup) => Promise<void>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "pregen-"));
    writeFileSync(join(dir, "pakku.json"), JSON.stringify({ name: "p", version: "1.0.0" }));
    writeFileSync(join(dir, "pakku-lock.json"), makeLock([{ slug: "distanthorizons" }]));
    const zip = join(dir, "server.zip");
    writeFileSync(
        zip,
        zipSync({
            "config/dhturbo-common.toml": new TextEncoder().encode(
                'threads = 2\ngenerator = "TURBO"\n',
            ),
            "server.properties": new TextEncoder().encode("motd=Pack\nlevel-name=other\n"),
        }),
    );
    const servers: FakeServer[] = [];
    const logs: string[] = [];
    const installs: { serverDir: string; download: DistantHorizonsDownload }[] = [];
    let time = 0;
    let exported = 0;
    const s: Setup = {
        dir,
        servers,
        logs,
        installs,
        behaviour: {},
        exports: () => exported,
        controller: new AbortController(),
        deps: {
            clock: {
                now: () => time,
                sleep: async (ms) => {
                    time += ms;
                    await new Promise((r) => setImmediate(r));
                },
            },
            log: (m) => logs.push(m),
            freeBytes: async () => 100e9,
            freePort: async () => 40000,
            exportServer: async () => (exported++, zip),
            installServer: async () => {},
            installChunksmith: async () => {},
            installDistantHorizons: async (serverDir, download) => {
                installs.push({ serverDir, download });
            },
            startServer: (serverDir) => {
                const server = new FakeServer(serverDir, s.behaviour);
                servers.push(server);
                return server;
            },
        },
    };
    try {
        await fn(s);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

const request = (...args: string[]) => parseRequest(["w", "--radius", "32", ...args]);
const run = (s: Setup, ...args: string[]) =>
    pregen(s.dir, request(...args), s.deps, s.controller.signal);
const workFile = (s: Setup, ...path: string[]) =>
    readFileSync(join(s.dir, "build", "pregen", "w", ...path), "utf8");

for (const turbo of [false, true]) {
    test(`delivers a world ${turbo ? "with" : "without"} DHTurbo and keeps the pack's files`, () =>
        withPack(async (s) => {
            s.behaviour = { turbo };
            const lock = readFileSync(join(s.dir, "pakku-lock.json"), "utf8");
            const out = await run(s, "--seed", "42", "--zip");
            assert.equal(out.world, join(s.dir, "saves", "w"));
            assert.ok(existsSync(join(out.world, "level.dat")));
            assert.ok(!existsSync(join(out.world, "session.lock")));
            assert.ok(existsSync(join(s.dir, "build", "worlds", "w.zip")));
            assert.ok(!existsSync(join(s.dir, "build", "pregen", "w")));
            assert.equal(readFileSync(join(s.dir, "pakku-lock.json"), "utf8"), lock);
            assert.equal(s.installs.length, 0);
            const sent = s.servers[0]!.sent;
            assert.deepEqual(
                sent.filter((l) => /^(cs|dh pregen) start/.test(l)),
                [
                    "cs start minecraft:overworld square -320 -192 256",
                    "cs start minecraft:overworld square 192 -192 256",
                    "cs start minecraft:overworld square -320 320 256",
                    "cs start minecraft:overworld square 192 320 256",
                    "dh pregen start minecraft:overworld -96 32 32",
                ],
            );
            assert.equal(sent.at(-1), "stop");
        }));
}

test("writes the server settings, keeping what the pack set", () =>
    withPack(async (s) => {
        s.behaviour.onStart = (server) => server.die(1);
        await assert.rejects(run(s, "--seed", "42"), /server exited \(1\)/);
        const properties = workFile(s, "server", "server.properties");
        for (const line of [
            "motd=Pack",
            "level-name=w",
            "level-seed=42",
            "server-ip=127.0.0.1",
            "server-port=40000",
            "max-tick-time=-1",
            "online-mode=false",
            "enable-rcon=false",
            "difficulty=normal",
            "gamemode=survival",
        ]) {
            assert.match(properties, new RegExp(`^${line}$`, "m"));
        }
        assert.doesNotMatch(properties, /level-name=other/);
        assert.equal(workFile(s, "server", "eula.txt"), "eula=true\n");
        assert.equal(
            workFile(s, "server", "config", "dhturbo-common.toml"),
            'threads = 2\ngenerator = "DISTANT_HORIZONS"\n',
        );
        const chunksmith = JSON.parse(workFile(s, "server", "config", "chunksmith", "config.json"));
        assert.equal(chunksmith.lodEnabled, "off");
        assert.equal(chunksmith.language, "en");
    }));

for (const [what, lost] of [
    ["a few", 20],
    ["all", 4096],
] as const) {
    test(`complete with ${what} chunks still missing fails and keeps the work folder`, () =>
        withPack(async (s) => {
            s.behaviour = { lost };
            await assert.rejects(run(s), new RegExp(`${lost} of 4096 chunks`));
            assert.ok(!existsSync(join(s.dir, "saves", "w")));
            assert.ok(existsSync(join(s.dir, "build", "pregen", "w", "pregen.json")));
            s.behaviour = {};
            await run(s);
        }));
}

test("a server exit fails, and the same command continues the same world", () =>
    withPack(async (s) => {
        s.behaviour.onChunks = (server) => {
            server.generate(3000);
            server.die(1);
        };
        await assert.rejects(run(s), /server exited/);
        const tasks = join(
            s.dir,
            "build",
            "pregen",
            "w",
            "server",
            "config",
            "chunksmith",
            "tasks",
        );
        mkdirSync(tasks);
        s.deps.startServer = ((start) => (dir, neoforge, memory) => {
            assert.ok(!existsSync(tasks), "a saved task makes Chunksmith ask for a confirmation");
            return start(dir, neoforge, memory);
        })(s.deps.startServer);
        const seed = JSON.parse(workFile(s, "pregen.json")).seed;
        s.behaviour.onChunks = undefined;
        await pregen(s.dir, parseRequest(["w"]), s.deps, s.controller.signal);
        assert.equal(s.exports(), 1);
        assert.ok(s.logs.some((l) => l.startsWith("Continuing")));
        assert.ok(s.logs.some((l) => l === `World "w": seed ${seed}, radius 32 chunks`));
    }));

test("options that differ from the unfinished world are named", () =>
    withPack(async (s) => {
        s.behaviour.onStart = (server) => server.die(1);
        await assert.rejects(run(s, "--seed", "1"), /server exited/);
        const again = (...args: string[]) =>
            pregen(s.dir, parseRequest(["w", ...args]), s.deps, s.controller.signal);
        await assert.rejects(again("--seed", "2"), /differs in: seed \(1, now 2\)/);
        await assert.rejects(again("--radius", "40"), /radius \(32, now 40\)/);
        await assert.rejects(again("--dimension", "the_end"), /dimensions/);
        writeFileSync(
            join(s.dir, "pakku-lock.json"),
            makeLock([{ slug: "distanthorizons" }, { slug: "jei" }]),
        );
        await assert.rejects(again(), /mods \(pakku-lock\.json changed\)/);
        const record = join(s.dir, "build", "pregen", "w", "pregen.json");
        writeFileSync(
            record,
            JSON.stringify({ ...JSON.parse(readFileSync(record, "utf8")), chunksmith: undefined }),
        );
        await assert.rejects(again(), /Chunksmith version \(none, now 5/);
    }));

for (const phase of ["onChunks", "onStart"] as const) {
    test(`Ctrl+C during ${phase} stops the server with stop and the run can continue`, () =>
        withPack(async (s) => {
            s.behaviour[phase] = (server: FakeServer) => {
                server.generate(2000);
                s.controller.abort();
            };
            await assert.rejects(run(s), Interrupted);
            assert.deepEqual(s.servers[0]!.sent.slice(-3), ["cs pause", "dh pregen stop", "stop"]);
            assert.ok(!existsSync(join(s.dir, "build", "pregen", "w", "pregen.pid")));
            s.controller = new AbortController();
            s.behaviour[phase] = undefined;
            await run(s);
        }));
}

test("only the parts with missing chunks are generated", () =>
    withPack(async (s) => {
        // The last section of the spiral, so the missing chunks are in one corner.
        s.behaviour = { lost: 16 };
        await assert.rejects(run(s), /16 of 4096 chunks/);
        s.behaviour = {};
        await run(s);
        const sent = s.servers[1]!.sent.filter((l) => l.startsWith("cs start"));
        assert.equal(sent.length, 1);
    }));

test("a part is not followed by the next before its chunks are unloaded, or 30 seconds", () =>
    withPack(async (s) => {
        s.behaviour.onChunks = (server) => {
            server.generate();
            server.emit(CS_DONE);
        };
        await run(s);
        assert.ok(s.deps.clock.now() >= 4 * 30_000);
    }));

test("Chunksmith without progress for ten minutes fails", () =>
    withPack(async (s) => {
        s.behaviour.onChunks = (server) => server.emit(csProgress(473));
        await assert.rejects(run(s), /Chunksmith made no progress for 10 minutes/);
        assert.equal(s.servers[0]!.sent.at(-1), "stop");
        assert.ok(!s.servers[0]!.sent.some((l) => l.startsWith("dh pregen start")));
    }));

test("a stopped Chunksmith task is reported", () =>
    withPack(async (s) => {
        s.behaviour.onChunks = (server) =>
            server.emit(`${PREFIX}[Chunksmith] Task stopped for minecraft:overworld.`);
        await assert.rejects(run(s), /Chunksmith stopped before it was finished/);
    }));

test("restarts a frozen Distant Horizons and fails after ten minutes without progress", () =>
    withPack(async (s) => {
        s.behaviour.onStart = (server) => server.emit(progress("2"));
        await assert.rejects(run(s), /no progress for 10 minutes/);
        const sent = s.servers[0]!.sent;
        assert.equal(sent.filter((l) => l.startsWith("dh pregen start")).length, 4);
        assert.equal(sent.at(-1), "stop");
    }));

test("a restarted pregeneration that then completes succeeds", () =>
    withPack(async (s) => {
        s.behaviour.onStart = (server, count) => {
            if (count > 1) server.complete();
        };
        await run(s);
        assert.ok(s.logs.some((l) => l.includes("restarting Distant Horizons")));
    }));

test("a failed pregeneration is reported", () =>
    withPack(async (s) => {
        s.behaviour.onStart = (server) => server.emit(`${PREFIX}Pregen failed: boom`);
        await assert.rejects(run(s), /Pregen failed: boom/);
    }));

test("an existing world or zip is never replaced", () =>
    withPack(async (s) => {
        mkdirSync(join(s.dir, "saves", "w"), { recursive: true });
        await assert.rejects(run(s), /already exists/);
        rmSync(join(s.dir, "saves"), { recursive: true });
        const zip = join(s.dir, "build", "worlds", "w.zip");
        mkdirSync(dirname(zip), { recursive: true });
        writeFileSync(zip, "old");
        await assert.rejects(run(s, "--zip"), /already exists/);
        assert.equal(readFileSync(zip, "utf8"), "old");
        assert.equal(s.servers.length, 0);
    }));

test("checks disk space before doing anything", () =>
    withPack(async (s) => {
        s.deps.freeBytes = async () => 3e9;
        await assert.rejects(run(s), /free space is needed/);
        assert.equal(s.exports(), 0);
        assert.deepEqual(readdirSync(join(s.dir, "build", "pregen", "w")), []);
    }));

test("refuses a zip that would pass 4 GB before generating", () =>
    withPack(async (s) => {
        const r = parseRequest(["w", "--radius", "300", "--zip"]);
        await assert.rejects(pregen(s.dir, r, s.deps, s.controller.signal), /too large/);
        assert.equal(s.exports(), 0);
    }));

test("treats Distant Horizons as optional for the work server", () =>
    withPack(async (s) => {
        const lock = join(s.dir, "pakku-lock.json");
        writeFileSync(lock, makeLock([{ slug: "jei" }]));
        assert.deepEqual(assertDistantHorizons(s.dir), { use: false, available: false });
        assert.throws(() => assertDistantHorizons(s.dir, true), /no Distant Horizons/);
        writeFileSync(lock, makeLock([{ slug: "distanthorizons", side: "BOTH" }]));
        assert.deepEqual(assertDistantHorizons(s.dir), { use: true, install: false });
        assert.deepEqual(assertDistantHorizons(s.dir, true), { use: true, install: false });
        writeFileSync(lock, makeLock([{ slug: "distanthorizons", side: "CLIENT" }]));
        assert.deepEqual(assertDistantHorizons(s.dir), { use: false, available: true });
        assert.deepEqual(assertDistantHorizons(s.dir, true), {
            use: true,
            install: true,
            download: {
                url: "https://example.test/distanthorizons.jar",
                fileName: "distanthorizons.jar",
                checksum: { algorithm: "sha512", value: "a".repeat(128) },
            },
        });
        writeFileSync(lock, makeLock([{ slug: "distanthorizons", side: "CLIENT", files: [] }]));
        assert.deepEqual(assertDistantHorizons(s.dir), { use: false, available: true });
        assert.throws(() => assertDistantHorizons(s.dir, true), /no downloadable file/);
        writeFileSync(lock, makeLock([{ slug: "distant-horizons", side: "CLIENT" }]));
        writeFileSync(
            join(s.dir, "pakku.json"),
            JSON.stringify({
                name: "p",
                version: "1",
                projects: { "distant-horizons": { side: "BOTH" } },
            }),
        );
        assert.deepEqual(assertDistantHorizons(s.dir), { use: true, install: false });
        writeFileSync(
            join(s.dir, "pakku.json"),
            JSON.stringify({
                name: "p",
                version: "1",
                projects: { "distant-horizons": { export: false } },
            }),
        );
        assert.deepEqual(assertDistantHorizons(s.dir), { use: false, available: false });
        assert.throws(() => assertDistantHorizons(s.dir, true), /no Distant Horizons/);
    }));

test("generates chunks without Distant Horizons", () =>
    withPack(async (s) => {
        writeFileSync(join(s.dir, "pakku-lock.json"), makeLock([{ slug: "jei" }]));
        await run(s);
        assert.equal(s.installs.length, 0);
        const sent = s.servers[0]!.sent;
        assert.ok(sent.some((l) => l.startsWith("cs start")));
        assert.ok(!sent.some((l) => l.startsWith("dh ")));
        assert.deepEqual(sent.slice(-2), ["cs pause", "stop"]);
    }));

test("leaves a client-only Distant Horizons off the work server unless --dh is given", () =>
    withPack(async (s) => {
        writeFileSync(
            join(s.dir, "pakku-lock.json"),
            makeLock([{ slug: "distanthorizons", side: "CLIENT" }]),
        );
        await run(s);
        assert.equal(s.installs.length, 0);
        const sent = s.servers[0]!.sent;
        assert.ok(sent.some((l) => l.startsWith("cs start")));
        assert.ok(!sent.some((l) => l.startsWith("dh ")));
        assert.ok(s.logs.some((l) => l.includes("pass --dh")));
    }));

test("installs a client-only Distant Horizons into the work server with --dh", () =>
    withPack(async (s) => {
        writeFileSync(
            join(s.dir, "pakku-lock.json"),
            makeLock([{ slug: "distanthorizons", side: "CLIENT" }]),
        );
        await run(s, "--dh");
        assert.deepEqual(s.installs, [
            {
                serverDir: join(s.dir, "build", "pregen", "w", "server"),
                download: {
                    url: "https://example.test/distanthorizons.jar",
                    fileName: "distanthorizons.jar",
                    checksum: { algorithm: "sha512", value: "a".repeat(128) },
                },
            },
        ]);
        assert.ok(
            s.servers[0]!.sent.some((l) => l.startsWith("dh pregen start minecraft:overworld")),
        );
    }));

test("parseRequest validates the name and options", () => {
    for (const name of ["../x", "a/b", ".hidden", "", "nul", "a b"]) {
        assert.throws(() => parseRequest([name]), /world name|exactly one/, name);
    }
    assert.throws(() => parseRequest(["w", "--radius", "31"]), /at least 32/);
    assert.throws(() => parseRequest(["w", "--seed", "a\\b"]), /backslashes/);
    assert.throws(() => parseRequest(["w", "--dimension", "../x"]), /dimension/);
    assert.throws(() => parseRequest(["w", "--nope"]), /nope/);
    assert.deepEqual(parseRequest(["w", "--dimension", "the_end", "--dimension", "a:b"]), {
        name: "w",
        radius: undefined,
        seed: undefined,
        dimensions: ["minecraft:the_end", "a:b"],
        zip: false,
        memory: "4G",
        dh: false,
    });
    assert.equal(parseRequest(["w", "--dh"]).dh, true);
});

test("dimension folders and centers", () => {
    assert.equal(regionDir("w", "minecraft:overworld"), join("w", "region"));
    assert.equal(regionDir("w", "minecraft:the_nether"), join("w", "DIM-1", "region"));
    assert.equal(regionDir("w", "minecraft:the_end"), join("w", "DIM1", "region"));
    assert.equal(regionDir("w", "a:b"), join("w", "dimensions", "a", "b", "region"));
    assert.deepEqual(centerOf("minecraft:the_nether", { x: -96, z: 32 }), { x: -12, z: 4 });
    assert.deepEqual(centerOf("minecraft:the_end", { x: -96, z: 32 }), { x: 0, z: 0 });
});

test("launchArgument and settings helpers", () => {
    assert.equal(
        launchArgument(
            'java @user_jvm_args.txt @libraries/net/neoforged/neoforge/21.1.264/unix_args.txt "$@"',
        ),
        "@libraries/net/neoforged/neoforge/21.1.264/unix_args.txt",
    );
    assert.match(
        launchArgument("java @libraries/net/neoforged/neoforge/1/win_args.txt %*"),
        /win_args/,
    );
    assert.throws(() => launchArgument("java -jar x.jar"), /launch arguments/);
    assert.equal(setTurboGenerator(""), 'generator = "DISTANT_HORIZONS"\n');
    assert.equal(setProperties("a=1\nb=2\n", { a: "3" }), "b=2\na=3\n");
});
