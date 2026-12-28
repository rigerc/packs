import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { BastionError, main } from "./lib/errors.ts";
import { run } from "./lib/exec.ts";
import { readConfig, readLock } from "./lib/lock.ts";
import { selectedPack, type Pack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import { fileOn, sideOf } from "./lib/platforms.ts";
import { findMrpack, notice } from "./publish-modrinth.ts";

const DOCS = "docs/troubleshooting.md";
export const SERVER_IMAGE = "itzg/minecraft-server:java21";
const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_MEMORY = "3G";
const POLL_MS = 3_000;

const READY = /Done \([\d.,]+s\)! For help, type "help"/;
/** First line of the game itself: the image has installed the loader and the mods. */
const LAUNCH = /ModLauncher running/;
const CRASH_REPORT = /(\S*crash-reports[\\/]\S+\.txt)/;
const TRANSIENT = /java\.net\.(ConnectException|SocketTimeoutException|UnknownHostException)/;

export function isReadyLine(line: string): boolean {
    return READY.test(line);
}

export function isTransientInstallerError(log: string): boolean {
    return TRANSIENT.test(log);
}

/** Last `maxLines` lines of the log, plus any crash report path mentioned anywhere in it. */
export function failureContext(log: string, maxLines = 60): string {
    const lines = log.split(/\r?\n/);
    while (lines.length > 0 && lines.at(-1) === "") lines.pop();
    const tail = lines.slice(-maxLines);
    const crash = lines.map((l) => CRASH_REPORT.exec(l)?.[1]).find(Boolean);
    return crash ? `${tail.join("\n")}\nCrash report: ${crash}` : tail.join("\n");
}

function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

function dockerMissing(detail: string): BastionError {
    return new BastionError("Docker is not available", {
        hint: `start Docker Desktop and retry (${detail})`,
        docs: `${DOCS}#docker-missing`,
    });
}

async function docker(args: string[]) {
    try {
        return await run("docker", args);
    } catch (e) {
        throw e instanceof BastionError ? dockerMissing(e.message) : e;
    }
}

export type Outcome = { ok: true } | { ok: false; log: string; reason: string };

export type DockerFn = (
    args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

/** Removes the container on SIGINT/SIGTERM (Node dies before `finally` runs); returns a disposer. */
export function removeOnSignal(
    name: string,
    exit: (code: number) => void = (c) => process.exit(c),
    remove: (name: string) => void = (n) => {
        spawnSync("docker", ["rm", "-fv", n], { stdio: "ignore" });
    },
): () => void {
    const codes: [NodeJS.Signals, number][] = [
        ["SIGINT", 130],
        ["SIGTERM", 143],
    ];
    const registered: [NodeJS.Signals, () => void][] = [];
    for (const [sig, code] of codes) {
        const fn = () => {
            try {
                remove(name);
            } catch {
                // best effort; nothing more can be done while dying
            }
            exit(code);
        };
        process.once(sig, fn);
        registered.push([sig, fn]);
    }
    return () => {
        for (const [sig, fn] of registered) process.removeListener(sig, fn);
    };
}

/** What the CurseForge boot needs besides the zip. The API key stays in the environment. */
export type CurseForgeBoot = { slug: string; excludeMods: string[]; excludeFiles: string[] };

/** The client-only mods of the pack, which the server image cannot all recognise by itself. */
export function curseForgeBoot(pack: Pack): CurseForgeBoot {
    const config = readConfig(pack.dir);
    const client = readLock(pack.dir).projects.filter((p) => sideOf(config, p) === "CLIENT");
    return {
        slug: pack.id,
        excludeMods: client.flatMap((p) => p.id["curseforge"] ?? []),
        excludeFiles: client.flatMap((p) => {
            const file = fileOn(p, "curseforge") ?? fileOn(p, "modrinth");
            return file ? [`mods/${file.file_name}`] : [];
        }),
    };
}

/** `docker run` options that make the image install the given modpack. */
function modpackArgs(file: string, curseforge?: CurseForgeBoot): string[] {
    const target = `/modpacks/${basename(file)}`;
    const env = curseforge
        ? [
              "TYPE=AUTO_CURSEFORGE",
              `CF_MODPACK_ZIP=${target}`,
              `CF_SLUG=${curseforge.slug}`,
              `CF_EXCLUDE_MODS=${curseforge.excludeMods.join(",")}`,
              `CF_OVERRIDES_EXCLUSIONS=${curseforge.excludeFiles.join(",")}`,
              // Without a value: docker copies it from our environment, out of the argument list.
              "CF_API_KEY",
          ]
        : ["TYPE=MODRINTH", `MODRINTH_MODPACK=${target}`];
    return [
        ...env.flatMap((e) => ["-e", e]),
        "--mount",
        `type=bind,source=${resolve(file)},target=${target},readonly`,
    ];
}

export async function attempt(
    o: { mrpack: string; image: string; deadline: number; curseforge?: CurseForgeBoot },
    dock: DockerFn = docker,
    exit?: (code: number) => void,
): Promise<Outcome> {
    const name = `bastionpack-smoke-${Date.now().toString(36)}`;
    const dispose = removeOnSignal(name, exit);
    let mark = Date.now();
    const phase = (label: string) => {
        console.log(`  ${label}: ${Math.round((Date.now() - mark) / 1000)}s`);
        mark = Date.now();
    };
    try {
        const start = await dock([
            "run",
            "-d",
            "--name",
            name,
            "-e",
            "EULA=TRUE",
            "-e",
            `MEMORY=${process.env["SMOKE_MEMORY"]?.trim() || DEFAULT_MEMORY}`,
            ...modpackArgs(o.mrpack, o.curseforge),
            o.image,
        ]);
        if (start.code !== 0) {
            throw new BastionError("docker run failed", {
                hint: start.stderr.trim() || "is Docker Desktop running?",
                docs: `${DOCS}#docker-missing`,
            });
        }
        phase("image pull and container start");
        let log = "";
        let launched = false;
        for (;;) {
            const l = await dock(["logs", name]);
            log = l.stdout + l.stderr;
            if (!launched && LAUNCH.test(log)) {
                launched = true;
                phase("loader and mod install");
            }
            if (log.split(/\r?\n/).some(isReadyLine)) {
                phase("server boot");
                return { ok: true };
            }
            const st = await dock(["inspect", "-f", "{{.State.Running}}", name]);
            if (st.stdout.trim() !== "true") return { ok: false, log, reason: "the server exited" };
            if (Date.now() > o.deadline) return { ok: false, log, reason: "timed out" };
            await sleep(POLL_MS);
        }
    } finally {
        try {
            await dock(["rm", "-fv", name]);
        } catch (e) {
            console.warn(`Warning: could not remove container ${name}: ${String(e)}`);
        }
        dispose();
    }
}

export async function smoke(o: {
    /** The .mrpack, or the CurseForge zip when `curseforge` is set. */
    mrpack: string;
    image: string;
    timeoutMs: number;
    curseforge?: CurseForgeBoot;
}): Promise<void> {
    const deadline = Date.now() + o.timeoutMs;
    console.log(`Smoke test: booting ${basename(o.mrpack)} on ${o.image}`);
    let result = await attempt({ ...o, deadline });
    if (!result.ok && isTransientInstallerError(result.log) && Date.now() < deadline) {
        console.log("Transient installer network error; retrying once with fresh data");
        result = await attempt({ ...o, deadline });
    }
    if (result.ok) {
        console.log("Smoke test passed: server reached the ready line");
        return;
    }
    const key = process.env["CF_API_KEY"];
    const log = key ? result.log.replaceAll(key, "***") : result.log;
    throw new BastionError(`Server smoke test failed: ${result.reason} before it was ready`, {
        hint: `last log lines:\n${failureContext(log)}`,
        docs: `${DOCS}#server-smoke-failed`,
    });
}

function findCurseForgeZip(pack: Pack): string {
    const dir = join(pack.dir, "build", "curseforge");
    const name = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(".zip")) : undefined;
    if (!name) {
        throw new BastionError(`No CurseForge zip in ${dir}`, {
            hint: "run `task build` first; the pack needs the multiplatform target",
            docs: `${DOCS}#publish-curseforge-zip-missing`,
        });
    }
    return join(dir, name);
}

/** Why the CurseForge boot cannot run here, or undefined when it can. */
export function curseForgeSkipReason(target: string, apiKey: string | undefined) {
    if (target === "modrinth") return "the pack targets Modrinth only";
    return apiKey?.trim() ? undefined : "CURSEFORGE_API_KEY is not set";
}

if (import.meta.main) {
    main(async () => {
        const pack = selectedPack(repoRoot());
        const timeoutMs = Number(process.env["SMOKE_TIMEOUT_MS"]) || DEFAULT_TIMEOUT_MS;
        const args = process.argv.slice(2);
        if (args.length === 0) {
            await smoke({ mrpack: findMrpack(pack.dir), image: SERVER_IMAGE, timeoutMs });
            return;
        }
        if (args.length !== 1 || args[0] !== "--curseforge") {
            throw new BastionError(`Unknown argument: ${args.join(" ")}`, {
                hint: "usage: task server:smoke -- [--curseforge]",
                docs: `${DOCS}#server-smoke-failed`,
            });
        }
        const key = process.env["CURSEFORGE_API_KEY"];
        const skip = curseForgeSkipReason(readLock(pack.dir).target, key);
        if (skip) {
            notice(`Skipping the CurseForge smoke test: ${skip}`);
            return;
        }
        process.env["CF_API_KEY"] = key;
        await smoke({
            mrpack: findCurseForgeZip(pack),
            image: SERVER_IMAGE,
            timeoutMs,
            curseforge: curseForgeBoot(pack),
        });
    });
}
