import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { unzipSync } from "fflate";
import { readCheckout } from "./lib/checkout.ts";
import { downloadVerified, type Checksum } from "./lib/download.ts";
import { BastionError, main } from "./lib/errors.ts";
import { run, spawnLines, type LineProcess } from "./lib/exec.ts";
import { parseJavaMajor } from "./lib/java.ts";
import { readConfig, readLock, type LockProject } from "./lib/lock.ts";
import { nbtValue } from "./lib/nbt.ts";
import { packEnv, selectedPack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import { isExported, sideOf } from "./lib/platforms.ts";
import { areaChunks, areaParts, chunkCount, PART_CHUNKS } from "./lib/pregen-area.ts";
import { unfinishedChunks, type Pos } from "./lib/region.ts";
import { assertZippable, zipDirectory } from "./lib/zip.ts";
import { failureContext, isReadyLine } from "./smoke.ts";

const DOCS = "docs/troubleshooting.md";

const OVERWORLD = "minecraft:overworld";
const NETHER = "minecraft:the_nether";
const END = "minecraft:the_end";

/** Distant Horizons refuses a smaller radius. */
const MIN_RADIUS = 32;
const DEFAULT_RADIUS = 64;
const DEFAULT_MEMORY = "4G";
/** Measured: a chunk with its distant terrain takes about 20 KB. */
const BYTES_PER_CHUNK = 20_000;
const SPARE_BYTES = 3 * 1024 ** 3;
const DH_SLUGS = ["distanthorizons", "distant-horizons"];

/** Generates the chunks. It is added to the work folder only, never to the pack. */
const CHUNKSMITH = {
    version: "5.2.0",
    fileName: "chunksmith-5.2.0+1.21.1-neoforge.jar",
    url: "https://cdn.modrinth.com/data/4BeAEBIb/versions/ibKdaG1M/chunksmith-5.2.0%2B1.21.1-neoforge.jar",
    sha256: "8c80290216dddb715856455db8547d9cbce95117ecb97152d710a72c2618e555",
};
const CHUNKSMITH_CONFIG = {
    // Its own distant terrain would need the mod in the player's game; Distant Horizons makes ours.
    lodEnabled: "off",
    // It tells server owners to remove Distant Horizons.
    serverRendererWarning: false,
    // The progress lines that this script reads.
    language: "en",
    silent: false,
    updateInterval: 2,
    // These protect players, and nobody plays here. The limits on heap and disk writes stay.
    autoPauseOnOverload: false,
    throttleTickBudgetMillis: 500,
    throttleTargetMspt: 1000,
    throttleCeilingMillis: 2000,
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const BOOT_MS = 20 * MINUTE;
const ANSWER_MS = 5 * MINUTE;
const STOP_MS = 5 * MINUTE;
/** Without progress for this long the run fails. */
const STALLED_MS = 10 * MINUTE;
/** The first pregen after a busy phase can freeze; starting it again wakes it. */
const NUDGE_MS = MINUTE;
const NUDGES = 3;
const REPORT_MS = 10 * SECOND;
/** Both mods report completion while their last chunks are still in the works. */
const SETTLE_MS = 5 * SECOND;
/** How long Chunksmith may take to unload the chunks of a finished part. */
const DRAIN_MS = 30 * SECOND;

const ENDED = /Pregen is (?:complete|cancelled|already running)|Pregen failed.*/;
const PROGRESS = /Generated radius: ([\d.,]+ \/ [\d.,]+)/;
const CHUNKSMITH_PROGRESS = /Processed: (\d+) chunks \(([\d.,]+%)\)/;
const ANSWERED = /There are \d+ of a max/;
const SAVED = /Saved the game/;

const DH_SETTINGS = [
    ["generation.chunkMode", 'chunkGeneratorMode = "INTERNAL_SERVER"', "INTERNAL_SERVER"],
    ["generation.plan", 'generatorPlan = "CHUNKS_ONLY"', "CHUNKS_ONLY"],
] as const;

export class Interrupted extends Error {
    constructor() {
        super("interrupted");
        this.name = "Interrupted";
    }
}

export interface Clock {
    now(): number;
    sleep(ms: number): Promise<void>;
}

const realClock: Clock = {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export interface Request {
    name: string;
    radius?: number;
    seed?: string;
    dimensions?: string[];
    zip: boolean;
    memory: string;
    /** Adds a client-only Distant Horizons jar to the work server and generates distant terrain. */
    dh: boolean;
}

export interface Deps {
    clock: Clock;
    log(message: string): void;
    freeBytes(dir: string): Promise<number>;
    freePort(): Promise<number>;
    /** Returns the server pack zip of the pack. */
    exportServer(): Promise<string>;
    /** Installs the NeoForge server into `serverDir`. */
    installServer(serverDir: string, neoforge: string, signal: AbortSignal): Promise<void>;
    /** Adds Chunksmith to the server in `serverDir`. */
    installChunksmith(serverDir: string): Promise<void>;
    /** Adds Distant Horizons to the server in `serverDir` when the server export leaves it out. */
    installDistantHorizons(serverDir: string, download: DistantHorizonsDownload): Promise<void>;
    startServer(serverDir: string, neoforge: string, memory: string): LineProcess;
}

type Record_ = {
    seed: string;
    radius: number;
    dimensions: string[];
    neoforge: string;
    lock: string;
    /** Missing in worlds begun before Chunksmith generated them. */
    chunksmith?: string;
    /** Missing in worlds begun before Distant Horizons was optional. */
    dh?: boolean;
    prepared: boolean;
};

function usage(message: string): BastionError {
    return new BastionError(message, {
        hint: "usage: task world:pregen PACK=<id> -- <name> [--radius 64] [--seed S] [--dimension minecraft:the_nether] [--zip] [--dh]",
        docs: `${DOCS}#pregen-usage`,
    });
}

/** The name becomes a folder under saves/, so nothing that could mean another path is allowed. */
export function assertWorldName(name: string): string {
    if (
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) ||
        /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)
    ) {
        throw usage(`"${name}" is not a valid world name: use letters, digits, "-" and "_"`);
    }
    return name;
}

export function normalizeDimension(value: string): string {
    const id = value.includes(":") ? value : `minecraft:${value}`;
    if (!/^[a-z0-9_-][a-z0-9_.-]*:[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(id)) {
        throw usage(`"${value}" is not a dimension ID`);
    }
    return id;
}

export function parseRequest(argv: string[]): Request {
    let parsed;
    try {
        parsed = parseArgs({
            args: argv,
            allowPositionals: true,
            options: {
                radius: { type: "string" },
                seed: { type: "string" },
                dimension: { type: "string", multiple: true },
                memory: { type: "string" },
                zip: { type: "boolean" },
                dh: { type: "boolean" },
            },
        });
    } catch (e) {
        throw usage((e as Error).message);
    }
    const { values, positionals } = parsed;
    if (positionals.length !== 1) throw usage("give exactly one world name");
    const radius = values.radius === undefined ? undefined : Number(values.radius);
    if (radius !== undefined && !(Number.isInteger(radius) && radius >= MIN_RADIUS)) {
        throw usage(`--radius is in chunks and must be a whole number of at least ${MIN_RADIUS}`);
    }
    // It goes into server.properties, where a backslash starts an escape.
    if (values.seed !== undefined && !/^[^\\\p{Cc}]+$/u.test(values.seed)) {
        throw usage("--seed takes a number or plain text without backslashes");
    }
    const memory = values.memory ?? DEFAULT_MEMORY;
    if (!/^[1-9]\d*[MG]$/i.test(memory)) throw usage("--memory takes a size such as 4G");
    return {
        name: assertWorldName(positionals[0]!),
        radius,
        seed: values.seed,
        dimensions: values.dimension && [...new Set(values.dimension.map(normalizeDimension))],
        zip: values.zip === true,
        memory,
        dh: values.dh === true,
    };
}

export type DistantHorizonsDownload = {
    url: string;
    fileName: string;
    checksum: Checksum;
};

export type DistantHorizonsPlan =
    | { use: false; available: boolean }
    | { use: true; install: false }
    | { use: true; install: true; download: DistantHorizonsDownload };

const CHECKSUM_ORDER = ["sha512", "sha256", "sha1"] as const;

function fileChecksum(file: LockProject["files"][number]): Checksum | undefined {
    for (const algorithm of CHECKSUM_ORDER) {
        const value = file.hashes?.[algorithm];
        if (value) return { algorithm, value };
    }
    return undefined;
}

function distantHorizonsFile(
    project: LockProject,
    target: string,
): DistantHorizonsDownload | undefined {
    const preferred =
        target === "curseforge" ? ["curseforge", "modrinth"] : ["modrinth", "curseforge"];
    const files = [
        ...preferred.flatMap((platform) => project.files.filter((f) => f.type === platform)),
        ...project.files,
    ];
    for (const file of files) {
        const checksum = fileChecksum(file);
        if (file.url && checksum) {
            return { url: file.url, fileName: file.file_name, checksum };
        }
    }
    return undefined;
}

/**
 * Decides whether the work server uses Distant Horizons. A server-side mod is used as is; a
 * client-only one is used only when asked for, because the server files leave it out.
 */
export function assertDistantHorizons(packDir: string, requireDh = false): DistantHorizonsPlan {
    const lock = readLock(packDir);
    const config = readConfig(packDir);
    const project = lock.projects.find((p) =>
        Object.values(p.slug).some((s) => DH_SLUGS.includes(s)),
    );
    if (!project || !isExported(config, project)) {
        if (requireDh) {
            throw new BastionError("This pack has no Distant Horizons", {
                hint: "add it with `task mods:add PACK=<id> -- distanthorizons`, or omit --dh",
                docs: `${DOCS}#pregen-needs-distant-horizons`,
            });
        }
        return { use: false, available: false };
    }
    if (sideOf(config, project) !== "CLIENT") return { use: true, install: false };
    if (!requireDh) return { use: false, available: true };
    const download = distantHorizonsFile(project, lock.target);
    if (!download) {
        throw new BastionError("Distant Horizons has no downloadable file in pakku-lock.json", {
            hint: "run `task mods:update PACK=<id>`, or add it again with `task mods:add`",
            docs: `${DOCS}#pregen-distant-horizons-download`,
        });
    }
    return { use: true, install: true, download };
}

function exists(path: string): boolean {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

function worldExists(path: string): BastionError {
    return new BastionError(`${path} already exists`, {
        hint: "choose another name, or move it away yourself; it is never replaced",
        docs: `${DOCS}#pregen-world-exists`,
    });
}

function readRecord(file: string): Record_ | undefined {
    try {
        return JSON.parse(readFileSync(file, "utf8")) as Record_;
    } catch {
        return undefined;
    }
}

async function writeRecord(file: string, record: Record_): Promise<void> {
    await writeFile(`${file}.part`, `${JSON.stringify(record, null, 4)}\n`);
    await rename(`${file}.part`, file);
}

/** The settings of an unfinished world win; asking for different ones is an error. */
export function resumeRecord(
    old: Record_,
    request: Request,
    current: { neoforge: string; lock: string },
    folder: string,
): Record_ {
    const differs: string[] = [];
    if (request.seed !== undefined && request.seed !== old.seed) {
        differs.push(`seed (${old.seed}, now ${request.seed})`);
    }
    if (request.radius !== undefined && request.radius !== old.radius) {
        differs.push(`radius (${old.radius}, now ${request.radius})`);
    }
    const sorted = (d: string[]) => d.toSorted().join(" ");
    if (request.dimensions && sorted(request.dimensions) !== sorted(old.dimensions)) {
        differs.push(`dimensions (${sorted(old.dimensions)}, now ${sorted(request.dimensions)})`);
    }
    if (request.dh && old.dh === false) {
        differs.push("Distant Horizons (off, now --dh)");
    }
    if (current.neoforge !== old.neoforge) {
        differs.push(`NeoForge version (${old.neoforge}, now ${current.neoforge})`);
    }
    if (current.lock !== old.lock) differs.push("mods (pakku-lock.json changed)");
    if (old.chunksmith !== CHUNKSMITH.version) {
        differs.push(`Chunksmith version (${old.chunksmith ?? "none"}, now ${CHUNKSMITH.version})`);
    }
    if (differs.length) {
        throw new BastionError(`The unfinished world differs in: ${differs.join(", ")}`, {
            hint: `continue it with the old settings, pick another name, or delete ${folder}`,
            docs: `${DOCS}#pregen-options-conflict`,
        });
    }
    return old;
}

export function setProperties(text: string, values: Record<string, string>): string {
    const kept = text
        .split(/\r?\n/)
        .filter((l) => l !== "" && !Object.hasOwn(values, l.split(/[=:]/)[0]!.trim()));
    return [...kept, ...Object.entries(values).map(([k, v]) => `${k}=${v}`), ""].join("\n");
}

/** Switches DHTurbo to leave generating to Distant Horizons; without the mod nothing reads this. */
export function setTurboGenerator(text: string): string {
    const line = 'generator = "DISTANT_HORIZONS"';
    const key = /^([ \t]*)generator[ \t]*=.*$/m;
    return key.test(text) ? text.replace(key, `$1${line}`) : `${line}\n${text}`;
}

async function readText(file: string): Promise<string> {
    return readFile(file, "utf8").catch(() => "");
}

async function configureServer(
    serverDir: string,
    record: Record_,
    name: string,
    port: number,
): Promise<void> {
    await writeFile(join(serverDir, "eula.txt"), "eula=true\n");
    const properties = join(serverDir, "server.properties");
    await writeFile(
        properties,
        setProperties(await readText(properties), {
            "server-ip": "127.0.0.1",
            "server-port": String(port),
            "level-name": name,
            "level-seed": record.seed,
            difficulty: "normal",
            gamemode: "survival",
            "online-mode": "false",
            "enable-rcon": "false",
            "enable-query": "false",
            // Generating keeps the server busy, which its watchdog would take for a crash.
            "max-tick-time": "-1",
            "region-file-compression": "deflate",
        }),
    );
    if (record.dh ?? true) {
        const turbo = join(serverDir, "config", "dhturbo-common.toml");
        await mkdir(dirname(turbo), { recursive: true });
        await writeFile(turbo, setTurboGenerator(await readText(turbo)));
    }
    const chunksmith = join(serverDir, "config", "chunksmith");
    // With the task of an interrupted run it would ask for a confirmation; the chunks are skipped anyway.
    await rm(join(chunksmith, "tasks"), { recursive: true, force: true });
    await mkdir(chunksmith, { recursive: true });
    await writeFile(
        join(chunksmith, "config.json"),
        `${JSON.stringify(CHUNKSMITH_CONFIG, null, 4)}\n`,
    );
}

export async function unpackServer(zip: string, serverDir: string): Promise<void> {
    const entries = unzipSync(new Uint8Array(await readFile(zip)));
    const base = resolve(serverDir);
    for (const [name, data] of Object.entries(entries)) {
        const target = resolve(base, name);
        if (!target.startsWith(base + sep)) {
            throw new BastionError(`${zip} holds an entry outside its folder: ${name}`, {
                hint: "rebuild the pack; do not use this server pack",
                docs: `${DOCS}#pregen-server-failed`,
            });
        }
        if (name.endsWith("/")) await mkdir(target, { recursive: true });
        else {
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, data);
        }
    }
}

/** The server process with everything it has said. */
class Server {
    lines: string[] = [];
    code: number | undefined;
    failure: unknown;
    readonly process: LineProcess;
    private readonly clock: Clock;
    private readonly signal: AbortSignal;

    constructor(process: LineProcess, clock: Clock, signal: AbortSignal) {
        this.process = process;
        this.clock = clock;
        this.signal = signal;
        process.onLine((line) => this.lines.push(line));
        process.exit.then(
            (code) => (this.code = code),
            (e: unknown) => {
                this.failure = e;
                this.code = 1;
            },
        );
    }

    find(pattern: RegExp, from: number): string | undefined {
        for (let i = from; i < this.lines.length; i++) {
            const match = pattern.exec(this.lines[i]!);
            if (match) return match[0];
        }
        return undefined;
    }

    error(message: string): BastionError {
        return new BastionError(message, {
            hint: `last server lines:\n${failureContext(this.lines.join("\n"), 30)}`,
            docs: `${DOCS}#pregen-server-failed`,
        });
    }

    /** Throws when the user interrupted or the server is gone. */
    check(): void {
        if (this.signal.aborted) throw new Interrupted();
        if (this.failure) throw this.failure;
        if (this.code !== undefined) throw this.error(`The server exited (${this.code})`);
    }

    async waitFor(pattern: RegExp, from: number, timeoutMs: number): Promise<string> {
        const deadline = this.clock.now() + timeoutMs;
        for (;;) {
            const found = this.find(pattern, from);
            if (found !== undefined) return found;
            this.check();
            if (this.clock.now() > deadline) {
                throw this.error(`The server did not answer within ${timeoutMs / MINUTE} minutes`);
            }
            await this.clock.sleep(500);
        }
    }

    async command(command: string, answer: RegExp, timeoutMs = ANSWER_MS): Promise<void> {
        const from = this.lines.length;
        this.process.send(command);
        await this.waitFor(answer, from, timeoutMs);
    }

    async ready(): Promise<void> {
        const deadline = this.clock.now() + BOOT_MS;
        let seen = 0;
        for (;;) {
            while (seen < this.lines.length) if (isReadyLine(this.lines[seen++]!)) return;
            this.check();
            if (this.clock.now() > deadline) throw this.error("The server did not start");
            await this.clock.sleep(500);
        }
    }

    /** Asks the server to save and quit, and kills it only when it does not. Ignores Ctrl+C. */
    async stop(distantHorizons = true): Promise<number> {
        this.process.send("cs pause");
        if (distantHorizons) this.process.send("dh pregen stop");
        this.process.send("stop");
        const deadline = this.clock.now() + STOP_MS;
        while (this.code === undefined && this.clock.now() < deadline) await this.clock.sleep(500);
        if (this.code === undefined) {
            this.process.kill();
            await this.process.exit;
            throw this.error("The server did not stop and was killed; the world may be incomplete");
        }
        return this.code;
    }
}

async function configureDistantHorizons(server: Server, serverDir: string, clock: Clock) {
    const file = join(serverDir, "config", "DistantHorizons.toml");
    // A pack may hide or space out the progress lines that this script watches.
    server.process.send("dh config generation.logInterval 2");
    for (const [key, , value] of DH_SETTINGS) server.process.send(`dh config ${key} ${value}`);
    const deadline = clock.now() + MINUTE;
    for (;;) {
        // Distant Horizons does not answer in the console, but writes the change to its file.
        const lines = new Set((await readText(file)).split(/\r?\n/).map((l) => l.trim()));
        const missing = DH_SETTINGS.filter(([, line]) => !lines.has(line));
        if (!missing.length) return;
        server.check();
        if (clock.now() > deadline) {
            throw server.error(
                `Distant Horizons did not take the setting ${missing.map(([, l]) => l).join(", ")}`,
            );
        }
        await clock.sleep(500);
    }
}

function stalled(mod: string): BastionError {
    return new BastionError(`${mod} made no progress for 10 minutes`, {
        hint: "run the same command again to continue the world",
        docs: `${DOCS}#pregen-stalled`,
    });
}

/** One `cs start` for the square with the north-west chunk `corner`. Chunks that exist are skipped. */
async function generatePart(server: Server, o: PartRun, corner: Pos, deps: Deps) {
    const { clock } = deps;
    const blocks = PART_CHUNKS * 8;
    const [x, z] = corner.map((c) => c * 16 + blocks);
    const from = server.lines.length;
    server.process.send(`cs start ${o.dimension} square ${x} ${z} ${blocks}`);
    await server.waitFor(/Task started in /, from, ANSWER_MS);
    const ended = /Task (?:finished|stopped) for /;
    let progress = "";
    let changed = clock.now();
    for (;;) {
        const end = server.find(ended, from);
        if (end?.startsWith("Task finished")) break;
        if (end !== undefined) throw server.error("Chunksmith stopped before it was finished");
        server.check();
        const latest = server.lines.slice(from).findLast((l) => CHUNKSMITH_PROGRESS.test(l));
        const now = clock.now();
        if (latest !== undefined) {
            const [, count, percent] = CHUNKSMITH_PROGRESS.exec(latest) as unknown as string[];
            if (count !== progress) {
                progress = count!;
                changed = now;
                if (now - o.reported >= REPORT_MS) {
                    deps.log(`  part ${o.part} of ${o.parts}: ${percent}`);
                    o.reported = now;
                }
            }
        }
        if (now - changed >= STALLED_MS) throw stalled("Chunksmith");
        await clock.sleep(SECOND);
    }
    // Continuing early only costs speed, so this is not an error.
    const deadline = clock.now() + DRAIN_MS;
    while (server.find(/drain finished/, from) === undefined && clock.now() < deadline) {
        server.check();
        await clock.sleep(200);
    }
}

type PartRun = { dimension: string; part: number; parts: number; reported: number };

/**
 * Generates an area in parts. Chunksmith 5.2.0 unloads almost nothing while a task runs, and gets up
 * to ten times slower once a few thousand chunks are loaded. It does unload them after each task.
 */
async function generateChunks(
    server: Server,
    area: Area,
    o: { radius: number; region: string },
    deps: Deps,
) {
    const missing = await unfinishedChunks(o.region, area.chunks);
    const parts = areaParts(area.x, area.z, o.radius).filter(([px, pz]) =>
        missing.some(
            ([x, z]) => x >= px && x < px + PART_CHUNKS && z >= pz && z < pz + PART_CHUNKS,
        ),
    );
    const state: PartRun = {
        dimension: area.dimension,
        part: 0,
        parts: parts.length,
        reported: deps.clock.now(),
    };
    for (const corner of parts) {
        state.part++;
        await generatePart(server, state, corner, deps);
    }
}

/** One `dh pregen start`, until Distant Horizons says it is complete. */
async function pass(server: Server, command: string, deps: Deps): Promise<void> {
    const { clock } = deps;
    let from = server.lines.length;
    server.process.send(command);
    let progress = "";
    let changed = clock.now();
    let nudged = changed;
    let reported = changed;
    let nudges = 0;
    for (;;) {
        const ended = server.find(ENDED, from);
        if (ended === "Pregen is complete") return;
        if (ended !== undefined) throw server.error(`Distant Horizons stopped: ${ended}`);
        server.check();
        const latest = server.lines.slice(from).findLast((l) => PROGRESS.test(l));
        const value = latest === undefined ? progress : PROGRESS.exec(latest)![1]!;
        const now = clock.now();
        if (value !== progress) {
            progress = value;
            changed = nudged = now;
            if (now - reported >= REPORT_MS) {
                deps.log(`  ${latest!.slice(latest!.indexOf("Generated radius"))}`);
                reported = now;
            }
        }
        if (now - changed >= STALLED_MS) {
            throw stalled("Distant Horizons");
        }
        if (nudges < NUDGES && now - nudged >= NUDGE_MS) {
            nudges++;
            deps.log("  no progress for a minute, restarting Distant Horizons");
            const stopping = server.lines.length;
            server.process.send("dh pregen stop");
            const answer = /Pregen is (?:cancelled|complete)|Pregen is not running/;
            const deadline = clock.now() + 30 * SECOND;
            while (server.find(answer, stopping) === undefined && clock.now() < deadline) {
                server.check();
                await clock.sleep(500);
            }
            if (server.find(answer, stopping) === "Pregen is complete") return;
            from = server.lines.length;
            server.process.send(command);
            nudged = clock.now();
        }
        await clock.sleep(SECOND);
    }
}

export function regionDir(world: string, dimension: string): string {
    const [namespace, path] = dimension.split(":") as [string, string];
    const sub =
        dimension === OVERWORLD
            ? []
            : dimension === NETHER
              ? ["DIM-1"]
              : dimension === END
                ? ["DIM1"]
                : ["dimensions", namespace, ...path.split("/")];
    return join(world, ...sub, "region");
}

export function readSpawn(levelDat: Buffer): { x: number; z: number } {
    const nbt = gunzipSync(levelDat);
    const x = nbtValue(nbt, ["Data", "SpawnX"]);
    const z = nbtValue(nbt, ["Data", "SpawnZ"]);
    if (typeof x !== "number" || typeof z !== "number") {
        throw new BastionError("level.dat has no spawn point", {
            hint: "delete the work folder and generate again",
            docs: `${DOCS}#pregen-server-failed`,
        });
    }
    return { x, z };
}

/** The Nether is 8 times smaller than the overworld, and the End's island is around 0, 0. */
export function centerOf(dimension: string, spawn: { x: number; z: number }) {
    if (dimension === END) return { x: 0, z: 0 };
    if (dimension !== NETHER) return spawn;
    return { x: Math.floor(spawn.x / 8), z: Math.floor(spawn.z / 8) };
}

type Area = { dimension: string; x: number; z: number; chunks: Pos[] };

/** Boots the server, generates every dimension with its distant terrain and stops it again. */
export async function generate(
    o: { serverDir: string; world: string; record: Record_; memory: string },
    deps: Deps,
    signal: AbortSignal,
): Promise<Area[]> {
    const { record, world } = o;
    const usesDh = record.dh ?? true;
    deps.log("Starting the server; large packs take a few minutes...");
    const server = new Server(
        deps.startServer(o.serverDir, record.neoforge, o.memory),
        deps.clock,
        signal,
    );
    let areas: Area[] = [];
    try {
        await server.ready();
        await server.command("list", ANSWERED);
        if (usesDh) await configureDistantHorizons(server, o.serverDir, deps.clock);
        await server.command("save-all flush", SAVED);
        const spawn = readSpawn(await readFile(join(world, "level.dat")));
        areas = record.dimensions.map((dimension) => {
            const { x, z } = centerOf(dimension, spawn);
            return { dimension, x, z, chunks: areaChunks(x, z, record.radius) };
        });
        for (const area of areas) {
            deps.log(
                `Generating ${area.dimension}: ${area.chunks.length} chunks around ${area.x}, ${area.z}`,
            );
            await generateChunks(
                server,
                area,
                { radius: record.radius, region: regionDir(world, area.dimension) },
                deps,
            );
            await deps.clock.sleep(SETTLE_MS);
            await server.command("save-all flush", SAVED);
            if (usesDh) {
                // Distant Horizons records chunks as they are generated, but misses some.
                deps.log("  adding the distant terrain that is still missing");
                await pass(
                    server,
                    `dh pregen start ${area.dimension} ${area.x} ${area.z} ${record.radius}`,
                    deps,
                );
                await deps.clock.sleep(SETTLE_MS);
                await server.command("save-all flush", SAVED);
            }
        }
    } catch (e) {
        if (server.code === undefined) {
            deps.log("Stopping the server...");
            // The original error matters more than a failed stop.
            await server.stop(usesDh).catch(() => {});
        }
        throw e;
    }
    deps.log("Stopping the server...");
    const code = await server.stop(usesDh);
    if (code !== 0) throw server.error(`The server exited with ${code} while saving`);
    if (signal.aborted) throw new Interrupted();
    return areas;
}

/** Counted after the server stopped: a running one has not written every chunk. */
async function verify(world: string, areas: Area[], deps: Deps): Promise<void> {
    for (const area of areas) {
        const left = await unfinishedChunks(regionDir(world, area.dimension), area.chunks);
        if (left.length) {
            const examples = left.slice(0, 3).map((c) => c.join(","));
            throw new BastionError(
                `${left.length} of ${area.chunks.length} chunks of ${area.dimension} are not finished (such as ${examples.join("; ")})`,
                {
                    hint: "run the same command again, which generates the missing chunks",
                    docs: `${DOCS}#pregen-incomplete`,
                },
            );
        }
        deps.log(`${area.dimension}: all ${area.chunks.length} chunks are finished`);
    }
}

/** A second run for the same name would delete files under the first one. */
function lockFolder(folder: string): () => void {
    const file = join(folder, "pregen.pid");
    const pid = Number(exists(file) ? readFileSync(file, "utf8") : "");
    let alive = false;
    if (pid > 0 && pid !== process.pid) {
        try {
            process.kill(pid, 0);
            alive = true;
        } catch {
            // left over from a run that died
        }
    }
    if (alive) {
        throw new BastionError(`Another run (process ${pid}) is working on this world`, {
            hint: `wait for it, or delete ${file} if that process is something else`,
            docs: `${DOCS}#pregen-already-running`,
        });
    }
    writeFileSync(file, String(process.pid));
    return () => rmSync(file, { force: true });
}

async function folderBytes(dir: string): Promise<number> {
    let total = 0;
    for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
        if (e.isFile()) total += (await stat(join(e.parentPath, e.name))).size;
    }
    return total;
}

export async function pregen(
    packDir: string,
    request: Request,
    deps: Deps,
    signal: AbortSignal,
): Promise<{ world: string; zip?: string }> {
    const started = deps.clock.now();
    const name = assertWorldName(request.name);
    const lockText = readFileSync(join(packDir, "pakku-lock.json"));
    const neoforge = readLock(packDir).loaders["neoforge"];
    if (!neoforge || !/^[0-9A-Za-z.+-]+$/.test(neoforge)) {
        throw new BastionError("pakku-lock.json names no usable NeoForge version", {
            hint: "world:pregen supports NeoForge packs only",
            docs: `${DOCS}#pakku-lock-invalid`,
        });
    }
    const current = { neoforge, lock: createHash("sha256").update(lockText).digest("hex") };

    const target = join(packDir, "saves", name);
    const zip = request.zip ? join(packDir, "build", "worlds", `${name}.zip`) : undefined;
    for (const path of [target, ...(zip ? [zip] : [])]) {
        if (exists(path)) throw worldExists(path);
    }

    const folder = join(packDir, "build", "pregen", name);
    const serverDir = join(folder, "server");
    const world = join(serverDir, "universe", name);
    const recordFile = join(folder, "pregen.json");
    const begun = ["level.dat", "level.dat_old"].some((f) => existsSync(join(world, f)));
    const old = readRecord(recordFile);
    if (begun && !old) {
        throw new BastionError(`${folder} holds a world without its record`, {
            hint: "delete that folder, or choose another name",
            docs: `${DOCS}#pregen-options-conflict`,
        });
    }
    const distantHorizons = assertDistantHorizons(
        packDir,
        request.dh || (begun && (old!.dh ?? true)),
    );
    if (!distantHorizons.use && distantHorizons.available) {
        deps.log("Distant Horizons is client-only; pass --dh to add it to the work server");
    }
    let record: Record_ = begun
        ? resumeRecord(old!, request, current, folder)
        : {
              ...current,
              chunksmith: CHUNKSMITH.version,
              dh: distantHorizons.use,
              seed: request.seed ?? String(randomBytes(8).readBigInt64BE()),
              radius: request.radius ?? DEFAULT_RADIUS,
              dimensions: request.dimensions ?? [OVERWORLD],
              prepared: false,
          };

    const chunks = chunkCount(record.radius) * record.dimensions.length;
    const size = chunks * BYTES_PER_CHUNK;
    if (zip) assertZippable([{ size }], `A world of ${chunks} chunks`);
    await mkdir(folder, { recursive: true });
    const needed = size * (zip ? 2 : 1) + SPARE_BYTES;
    const free = await deps.freeBytes(folder);
    if (free < needed) {
        throw new BastionError(
            `About ${(needed / 1e9).toFixed(1)} GB of free space is needed, ${(free / 1e9).toFixed(1)} GB is free`,
            {
                hint: "choose a smaller --radius, or free some space",
                docs: `${DOCS}#pregen-disk-space`,
            },
        );
    }

    const unlock = lockFolder(folder);
    try {
        if (begun) deps.log(`Continuing the unfinished world in ${folder}`);
        if (!(begun && record.prepared)) {
            await rm(serverDir, { recursive: true, force: true });
            await mkdir(serverDir, { recursive: true });
            await writeRecord(recordFile, record);
            deps.log("Building the server files of the pack...");
            const serverpack = await deps.exportServer();
            if (signal.aborted) throw new Interrupted();
            await unpackServer(serverpack, serverDir);
            deps.log(`Installing the NeoForge ${neoforge} server...`);
            await deps.installServer(serverDir, neoforge, signal);
            await deps.installChunksmith(serverDir);
            if (distantHorizons.use && distantHorizons.install) {
                await deps.installDistantHorizons(serverDir, distantHorizons.download);
            }
            record = { ...record, prepared: true };
            await writeRecord(recordFile, record);
        }
        if (signal.aborted) throw new Interrupted();
        await configureServer(serverDir, record, name, await deps.freePort());
        deps.log(`World "${name}": seed ${record.seed}, radius ${record.radius} chunks`);
        const areas = await generate(
            { serverDir, world, record, memory: request.memory },
            deps,
            signal,
        );
        await verify(world, areas, deps);
        await rm(join(world, "session.lock"), { force: true });
        const bytes = await folderBytes(world);
        if (zip) {
            deps.log(`Zipping the world (${(bytes / 1e9).toFixed(2)} GB)...`);
            await zipDirectory(world, name, zip);
        }
        // No interruption from here: stopping now would leave a zip that blocks the next run.
        if (exists(target)) throw worldExists(target);
        await mkdir(dirname(target), { recursive: true });
        try {
            await rename(world, target);
        } catch (e) {
            throw new BastionError(`Cannot move the world to ${target}: ${(e as Error).message}`, {
                hint: `the finished world is in ${world}; move it yourself`,
                docs: `${DOCS}#pregen-deliver-failed`,
            });
        }
        await rm(folder, { recursive: true, force: true });
        for (const a of areas) {
            const xs = a.chunks.map((c) => c[0]);
            const zs = a.chunks.map((c) => c[1]);
            const min = (v: number[]) => v.reduce((m, n) => Math.min(m, n)) * 16;
            const max = (v: number[]) => v.reduce((m, n) => Math.max(m, n)) * 16 + 15;
            deps.log(
                `${a.dimension}: ${a.chunks.length} chunks, x ${min(xs)} to ${max(xs)}, z ${min(zs)} to ${max(zs)}`,
            );
        }
        const seconds = Math.round((deps.clock.now() - started) / SECOND);
        deps.log(
            `Done in ${Math.floor(seconds / 60)}m ${seconds % 60}s, ${(bytes / 1e6).toFixed(0)} MB`,
        );
        deps.log(`World: ${target}`);
        if (zip) deps.log(`Zip: ${zip}`);
        return { world: target, zip };
    } finally {
        unlock();
    }
}

/** Runs a child to the end, keeping its last lines for the error; Ctrl+C kills it. */
async function runToEnd(
    child: LineProcess,
    signal: AbortSignal,
): Promise<{ code: number; tail: string }> {
    const lines: string[] = [];
    child.onLine((l) => {
        lines.push(l);
        if (lines.length > 40) lines.shift();
    });
    const kill = () => child.kill();
    signal.addEventListener("abort", kill, { once: true });
    if (signal.aborted) kill();
    try {
        const code = await child.exit;
        if (signal.aborted) throw new Interrupted();
        return { code, tail: lines.join("\n") };
    } finally {
        signal.removeEventListener("abort", kill);
    }
}

async function installNeoForge(serverDir: string, version: string, signal: AbortSignal) {
    const jar = `neoforge-${version}-installer.jar`;
    const url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${version}/${jar}`;
    const docs = `${DOCS}#pregen-neoforge-download`;
    const sum = await fetch(`${url}.sha256`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    }).then(
        async (r) => (r.ok ? (await r.text()).trim() : ""),
        () => "",
    );
    if (signal.aborted) throw new Interrupted();
    if (!/^[0-9a-f]{64}$/i.test(sum)) {
        throw new BastionError(`Cannot get the checksum of ${jar}`, {
            hint: "check your network connection and run the same command again",
            docs,
        });
    }
    const dest = join(dirname(serverDir), jar);
    await downloadVerified({
        url,
        dest,
        checksum: { algorithm: "sha256", value: sum },
        label: "the NeoForge installer",
        fileName: jar,
        retryHint: "check your network connection and run the same command again",
        checksumHint: "run the same command again",
        downloadDocs: docs,
        checksumDocs: docs,
    });
    const r = await runToEnd(
        spawnLines("java", ["-jar", dest, "--installServer"], { cwd: serverDir }),
        signal,
    );
    if (r.code !== 0) {
        throw new BastionError(`The NeoForge installer failed (exit ${r.code})`, {
            hint: `run the same command again; last lines:\n${r.tail}`,
            docs,
        });
    }
}

async function installChunksmith(serverDir: string) {
    const { url, sha256, fileName, version } = CHUNKSMITH;
    const docs = `${DOCS}#pregen-chunksmith-download`;
    await mkdir(join(serverDir, "mods"), { recursive: true });
    await downloadVerified({
        url,
        dest: join(serverDir, "mods", fileName),
        checksum: { algorithm: "sha256", value: sha256 },
        label: `Chunksmith ${version}`,
        fileName,
        retryHint: "check your network connection and run the same command again",
        checksumHint: "run the same command again",
        downloadDocs: docs,
        checksumDocs: docs,
    });
}

async function installDistantHorizons(serverDir: string, download: DistantHorizonsDownload) {
    const docs = `${DOCS}#pregen-distant-horizons-download`;
    await mkdir(join(serverDir, "mods"), { recursive: true });
    await downloadVerified({
        url: download.url,
        dest: join(serverDir, "mods", download.fileName),
        checksum: download.checksum,
        label: "Distant Horizons",
        fileName: download.fileName,
        retryHint: "check your network connection and run the same command again",
        checksumHint: "run the same command again",
        downloadDocs: docs,
        checksumDocs: docs,
    });
}

/** The `@…_args.txt` argument that NeoForge's own start script passes to Java. */
export function launchArgument(script: string): string {
    const found = /@libraries\/\S+?(?:unix|win)_args\.txt/.exec(script)?.[0];
    if (!found) {
        throw new BastionError("The NeoForge server has no launch arguments file", {
            hint: "delete the work folder and run the same command again",
            docs: `${DOCS}#pregen-server-failed`,
        });
    }
    return found;
}

function freePort(): Promise<number> {
    return new Promise((done, fail) => {
        const server = createServer();
        server.on("error", fail);
        server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address ? address.port : 0;
            server.close(() => done(port));
        });
    });
}

async function exportServer(root: string, id: string, packDir: string): Promise<string> {
    const r = await run("node", [join(root, "scripts", "build.ts")], {
        cwd: root,
        inherit: true,
        env: { ...packEnv(id), SERVERPACK: "true", VERSION: "" },
    });
    const dir = join(packDir, "build", "serverpack");
    const zip = (await readdir(dir).catch(() => [])).find((n) => n.endsWith(".zip"));
    if (r.code !== 0 || !zip) {
        throw new BastionError("Building the server files failed", {
            hint: "fix `task build SERVERPACK=true` first, then retry",
            docs: `${DOCS}#export-failed`,
        });
    }
    return join(dir, zip);
}

if (import.meta.main) {
    main(async () => {
        const request = parseRequest(process.argv.slice(2));
        const root = repoRoot();
        const { id, dir } = selectedPack(root);
        const java = await run("java", ["-version"]);
        const major = parseJavaMajor(java.stderr + java.stdout);
        if (major === null || major < 21) {
            throw new BastionError(`Java 21+ is required (found ${major ?? "unknown"})`, {
                hint: "run `mise install` to get the pinned JDK",
                docs: `${DOCS}#java-version`,
            });
        }

        const controller = new AbortController();
        // A closed terminal must not crash the script before the server is stopped.
        process.stdout.on("error", () => {});
        process.stderr.on("error", () => {});
        for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
            process.on(signal, () => {
                // The second time, give up on saving: exiting kills the server.
                if (controller.signal.aborted) process.exit(130);
                console.log("\nInterrupted: stopping safely (press Ctrl+C again to kill)");
                controller.abort();
            });
        }
        const deps: Deps = {
            clock: realClock,
            log: (message) => console.log(message),
            freeBytes: async (path) => {
                const s = await statfs(path);
                return s.bavail * s.bsize;
            },
            freePort,
            exportServer: () => exportServer(root, id, dir),
            installServer: installNeoForge,
            installChunksmith,
            installDistantHorizons,
            startServer: (serverDir, _neoforge, memory) => {
                const script = process.platform === "win32" ? "run.bat" : "run.sh";
                const args = launchArgument(readFileSync(join(serverDir, script), "utf8"));
                return spawnLines(
                    "java",
                    [`-Xmx${memory}`, args, "nogui", "--universe", "universe"],
                    {
                        cwd: serverDir,
                    },
                );
            },
        };
        try {
            await pregen(dir, request, deps, controller.signal);
            console.log(`Play it: task play PACK=${id} -- --world ${request.name}`);
            if ((await readCheckout(root)).worktree) {
                console.log(
                    "Removing this Git worktree deletes the world; copy it out to keep it.",
                );
            }
        } catch (e) {
            if (!(e instanceof Interrupted) && !controller.signal.aborted) throw e;
            console.log("Stopped. Run the same command again to continue.");
            process.exitCode = 130;
        }
    });
}
