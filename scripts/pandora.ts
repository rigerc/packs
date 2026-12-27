import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { BastionError, main } from "./lib/errors.ts";
import { startDetached } from "./lib/exec.ts";
import { readLock, type PakkuLock } from "./lib/lock.ts";
import { pakku } from "./lib/pakku.ts";
import { selectedPack, type Pack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";

const DOCS = "docs/troubleshooting.md";
/** Longer than Pandora's 100 ms file watch, so an open launcher knows the instance it is asked to run. */
const RELOAD_MS = 1000;
/**
 * For a new instance only, so later changes in Pandora stay. Distant Horizons recommends a concurrent
 * collector, and ZGC needs room to work in.
 */
const JAVA_SETTINGS = {
    memory: { enabled: true, min: 512, max: 8192 },
    jvm_flags: { enabled: true, flags: "-XX:+UseZGC -XX:+ZGenerational" },
};
/** A launcher that hands over or fails does so well within this. */
const SETTLE_MS = 3000;

/** The folder PandoraLauncher keeps its instances in. */
export function pandoraDir(
    env: NodeJS.ProcessEnv = process.env,
    platform: NodeJS.Platform = process.platform,
    home: string = homedir(),
): string {
    if (env["PANDORA_DIR"]) return resolve(env["PANDORA_DIR"]);
    let data: string;
    if (platform === "win32") data = env["APPDATA"] || join(home, "AppData", "Roaming");
    else if (platform === "darwin") data = join(home, "Library", "Application Support");
    else {
        // The XDG spec, and the launcher, ignore a relative XDG_DATA_HOME.
        const xdg = env["XDG_DATA_HOME"];
        data = xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share");
    }
    return join(data, "PandoraLauncher");
}

export const instanceName = (packId: string) => `${packId}-dev`;

export const instancePath = (pandora: string, packId: string) =>
    join(pandora, "instances", instanceName(packId));

/** While the game runs, Pandora keeps the real mods/ here and discards what mods/ holds afterwards. */
export function assertGameStopped(pandora: string, packId: string): void {
    const moved = join(instancePath(pandora, packId), "original_mods");
    if (!existsSync(moved)) return;
    throw new BastionError(
        `Pandora has moved the mods of ${instanceName(packId)} aside (${moved} exists), so mod changes would be lost`,
        {
            hint: "close the game, or open Pandora once if no game is running",
            docs: `${DOCS}#pandora-game-running`,
        },
    );
}

export type LinkState = "ok" | "missing" | "broken" | "elsewhere" | "folder";

export function linkState(instance: string, packDir: string): LinkState {
    const link = join(instance, ".minecraft");
    const stat = lstatSync(link, { throwIfNoEntry: false });
    if (!stat) return "missing";
    if (!stat.isSymbolicLink()) return "folder";
    try {
        return realpathSync(link) === realpathSync(packDir) ? "ok" : "elsewhere";
    } catch {
        return "broken";
    }
}

/** The values info_v1.json must hold for this lock. */
export function instanceVersions(lock: PakkuLock): Record<string, string> {
    const minecraft = lock.mc_versions[0];
    const loader = ["neoforge", "forge", "fabric"].find((l) => lock.loaders[l] !== undefined);
    if (minecraft === undefined || loader === undefined) {
        throw new BastionError("pakku-lock.json has no Minecraft version or supported loader", {
            hint: "restore pakku-lock.json from git",
            docs: `${DOCS}#pakku-lock-invalid`,
        });
    }
    return {
        minecraft_version: minecraft,
        loader,
        preferred_loader_version: lock.loaders[loader]!,
    };
}

function conflict(message: string, hint: string): BastionError {
    return new BastionError(message, { hint, docs: `${DOCS}#pandora-link-conflict` });
}

/** info_v1.json of an instance, or undefined when there is none. */
export function readInstanceInfo(instance: string): Record<string, unknown> | undefined {
    const file = join(instance, "info_v1.json");
    if (!existsSync(file)) return undefined;
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(file, "utf8"));
    } catch {
        value = undefined;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw conflict(
            `${file} is not a JSON object`,
            "delete the instance in Pandora, then run `task pandora:link` again",
        );
    }
    return value as Record<string, unknown>;
}

const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));

export type LinkResult = { dir: string; change: "created" | "updated" | "unchanged" };

/** Creates or updates the instance `<id>-dev`, whose .minecraft is a link to the pack folder. */
export function linkInstance(o: { pandora: string; pack: Pack; lock: PakkuLock }): LinkResult {
    const dir = instancePath(o.pandora, o.pack.id);
    const versions = instanceVersions(o.lock);
    const target = realpathSync(o.pack.dir);
    // The type is ignored outside Windows, where a junction needs no administrator rights.
    const link = (instance: string) =>
        symlinkSync(target, join(instance, ".minecraft"), "junction");
    // Options synced from other instances must not leak into the pack.
    const fresh = { ...versions, disable_file_syncing: true, ...JAVA_SETTINGS };

    if (!lstatSync(dir, { throwIfNoEntry: false })) {
        const instances = join(o.pandora, "instances");
        mkdirSync(instances, { recursive: true });
        // Pandora ignores dot folders, so it never sees a half-made instance.
        const tmp = mkdtempSync(join(instances, `.new-${instanceName(o.pack.id)}-`));
        try {
            writeJson(join(tmp, "info_v1.json"), fresh);
            link(tmp);
            renameSync(tmp, dir);
        } catch (e) {
            // Remove the link on its own first: nothing may ever recurse into the pack.
            if (lstatSync(join(tmp, ".minecraft"), { throwIfNoEntry: false })?.isSymbolicLink()) {
                unlinkSync(join(tmp, ".minecraft"));
            }
            rmSync(tmp, { recursive: true, force: true });
            throw e;
        }
        return { dir, change: "created" };
    }

    const state = linkState(dir, o.pack.dir);
    if (state !== "ok" && state !== "missing") {
        const at = join(dir, ".minecraft");
        throw conflict(
            state === "folder"
                ? `${at} is a real folder, not a link to the pack`
                : `${at} links somewhere else than ${target}`,
            state === "folder"
                ? "move what you want to keep into the pack folder, delete the instance in Pandora, then run `task pandora:link` again"
                : "delete that link (only the link, not what it points to), then run `task pandora:link` again",
        );
    }
    const info = readInstanceInfo(dir);
    let change: LinkResult["change"] = "unchanged";
    if (state === "missing") {
        link(dir);
        change = "updated";
    }
    if (!info || Object.entries(versions).some(([k, v]) => info[k] !== v)) {
        // Renamed into place so Pandora never reads a half-written file.
        const tmp = join(dir, ".info_v1.json.tmp");
        writeJson(tmp, info ? { ...info, ...versions } : fresh);
        renameSync(tmp, join(dir, "info_v1.json"));
        change = "updated";
    }
    return { dir, change };
}

export type PlayDeps = {
    env: NodeJS.ProcessEnv;
    pandora: string;
    pakku: typeof pakku;
    start: typeof startDetached;
    wait: (ms: number) => Promise<unknown>;
    log: (line: string) => void;
};

function link(pandora: string, pack: Pack, log: (line: string) => void): LinkResult {
    const result = linkInstance({ pandora, pack, lock: readLock(pack.dir) });
    log(`Pandora instance ${instanceName(pack.id)} ${result.change}: ${result.dir}`);
    return result;
}

/** Fetches the mods, updates the instance and starts it. */
export async function play(pack: Pack, deps: PlayDeps): Promise<void> {
    assertGameStopped(deps.pandora, pack.id);
    const fetched = await deps.pakku(["fetch"], { cwd: pack.dir, inherit: true });
    if (fetched.code !== 0) {
        throw new BastionError(`pakku fetch failed (exit ${fetched.code})`, {
            hint: "see the Pakku output above; check your connection and retry",
            docs: `${DOCS}#pakku-fetch`,
        });
    }
    if (link(deps.pandora, pack, deps.log).change !== "unchanged") await deps.wait(RELOAD_MS);

    const bin = deps.env["PANDORA_BIN"] || "pandora_launcher";
    const args = ["--run-instance", instanceName(pack.id)];
    let started;
    try {
        started = await deps.start(bin, args, { env: deps.env, settleMs: SETTLE_MS });
    } catch (e) {
        throw new BastionError(`Cannot run ${bin}: ${(e as Error).message}`, {
            hint: "install PandoraLauncher and put pandora_launcher on PATH, or set PANDORA_BIN to its full path",
            docs: `${DOCS}#pandora-not-found`,
        });
    }
    if (!started.running && started.code !== 0) {
        throw new BastionError(`PandoraLauncher stopped with exit code ${started.code}`, {
            hint: `read ${join(deps.pandora, "launcher.log")}`,
            docs: `${DOCS}#pandora-start-failed`,
        });
    }
    deps.log(
        started.running
            ? "PandoraLauncher started; it keeps running after this task ends."
            : "Asked the open PandoraLauncher to start the game.",
    );
}

if (import.meta.main) {
    main(async () => {
        const mode = process.argv[2];
        const pack = selectedPack(repoRoot());
        const pandora = pandoraDir();
        if (mode === "link") link(pandora, pack, console.log);
        else if (mode === "play") {
            await play(pack, {
                env: process.env,
                pandora,
                pakku,
                start: startDetached,
                wait: setTimeout,
                log: console.log,
            });
        } else throw new Error(`unknown mode "${mode ?? ""}"; use link or play`);
    });
}
