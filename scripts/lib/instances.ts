import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { Checkout } from "./checkout.ts";
import { BastionError } from "./errors.ts";
import type { PakkuLock } from "./lock.ts";
import type { Pack } from "./packs.ts";

const DOCS = "docs/troubleshooting.md";

/**
 * For a new instance only, so later changes in Pandora stay. Distant Horizons recommends a concurrent
 * collector, and ZGC needs room to work in.
 */
const JAVA_SETTINGS = {
    memory: { enabled: true, min: 512, max: 8192 },
    jvm_flags: { enabled: true, flags: "-XX:+UseZGC -XX:+ZGenerational" },
};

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

const instancesDir = (pandora: string) => join(pandora, "instances");

export const instancePath = (pandora: string, name: string) => join(instancesDir(pandora), name);

/** While the game runs, Pandora keeps the real mods/ here and discards what mods/ holds afterwards. */
export const modsMoved = (instance: string) => existsSync(join(instance, "original_mods"));

/** The folder .minecraft links to, whether it exists or not; undefined when it is not a link. */
function linkTarget(instance: string): string | undefined {
    try {
        return resolve(instance, readlinkSync(join(instance, ".minecraft")));
    } catch {
        return undefined;
    }
}

function instanceNames(pandora: string): string[] {
    const dir = instancesDir(pandora);
    if (!existsSync(dir)) return [];
    // Pandora ignores dot folders too.
    return readdirSync(dir)
        .filter((name) => !name.startsWith("."))
        .sort();
}

/**
 * The instance linked to this pack folder. The link identifies it, not the name, so it can be
 * renamed in Pandora and every worktree has its own.
 */
export function findInstance(pandora: string, packDir: string): string | undefined {
    if (!existsSync(packDir)) return undefined;
    const target = realpathSync(packDir);
    return instanceNames(pandora).find((name) => {
        const instance = instancePath(pandora, name);
        if (linkTarget(instance) === undefined) return false;
        try {
            return realpathSync(join(instance, ".minecraft")) === target;
        } catch {
            return false;
        }
    });
}

/**
 * The pack an instance was linked to, when the whole checkout is gone. A checkout that only lacks
 * the pack folder, for example on another branch, still owns its instance.
 */
function orphanedPack(instance: string): string | undefined {
    const target = linkTarget(instance);
    if (target === undefined || existsSync(target)) return undefined;
    const packs = dirname(target);
    if (basename(packs) !== "packs" || existsSync(dirname(packs))) return undefined;
    return basename(target);
}

/** Instances named by `linkInstance` whose checkout no longer exists. */
export function orphanedInstances(pandora: string): { name: string; target: string }[] {
    return instanceNames(pandora).flatMap((name) => {
        const instance = instancePath(pandora, name);
        const id = orphanedPack(instance);
        if (id === undefined || !(name === `${id}-dev` || name.startsWith(`${id}-dev-`))) return [];
        // An instance that was moved elsewhere is itself a link; leave those to Pandora.
        if (!lstatSync(instance).isDirectory()) return [];
        return [{ name, target: linkTarget(instance)! }];
    });
}

/** Deletes an instance but never anything its .minecraft links to. */
export function removeInstance(pandora: string, name: string): void {
    const instance = instancePath(pandora, name);
    // The link goes first, on its own: nothing may ever recurse into a pack.
    unlinkSync(join(instance, ".minecraft"));
    rmSync(instance, { recursive: true, force: true });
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
        throw new BastionError(`${file} is not a JSON object`, {
            hint: "delete the instance in Pandora, then run `task pandora:link` again",
            docs: `${DOCS}#pandora-instance-unreadable`,
        });
    }
    return value as Record<string, unknown>;
}

/** `<id>-dev` for the main checkout, `<id>-dev-<label>` for the others, then numbered. */
function* candidateNames(packId: string, checkout: Checkout): Generator<string> {
    const plain = `${packId}-dev`;
    const labelled = checkout.label ? `${plain}-${checkout.label}` : plain;
    if (!checkout.worktree) yield plain;
    if (checkout.worktree || labelled !== plain) yield labelled;
    for (let n = 2; ; n++) yield `${labelled}-${n}`;
}

/** Whether an existing instance can become this pack's: nothing links to it any more. */
function isFree(instance: string, packId: string): boolean {
    if (!lstatSync(instance).isDirectory()) return false;
    // Pandora would move these old jars into the new pack.
    if (modsMoved(instance)) return false;
    const link = lstatSync(join(instance, ".minecraft"), { throwIfNoEntry: false });
    return link === undefined || orphanedPack(instance) === packId;
}

export type LinkResult = {
    name: string;
    dir: string;
    change: "created" | "updated" | "unchanged";
};

/** Renamed into place so Pandora never reads a half-written file. */
function writeInfo(instance: string, info: Record<string, unknown>): void {
    const tmp = join(instance, ".info_v1.json.tmp");
    writeFileSync(tmp, JSON.stringify(info));
    renameSync(tmp, join(instance, "info_v1.json"));
}

/** Creates or updates the instance whose .minecraft is a link to the pack folder. */
export function linkInstance(o: {
    pandora: string;
    pack: Pack;
    lock: PakkuLock;
    checkout: Checkout;
}): LinkResult {
    const versions = instanceVersions(o.lock);
    const target = realpathSync(o.pack.dir);
    // The type is ignored outside Windows, where a junction needs no administrator rights.
    const link = (instance: string) =>
        symlinkSync(target, join(instance, ".minecraft"), "junction");

    const linked = findInstance(o.pandora, o.pack.dir);
    if (linked !== undefined) {
        const dir = instancePath(o.pandora, linked);
        const info = readInstanceInfo(dir);
        if (info && Object.entries(versions).every(([k, v]) => info[k] === v)) {
            return { name: linked, dir, change: "unchanged" };
        }
        writeInfo(dir, info ? { ...info, ...versions } : newInfo(o, versions));
        return { name: linked, dir, change: "updated" };
    }

    for (const name of candidateNames(o.pack.id, o.checkout)) {
        const dir = instancePath(o.pandora, name);
        if (lstatSync(dir, { throwIfNoEntry: false })) {
            if (!isFree(dir, o.pack.id)) continue;
            const info = readInstanceInfo(dir);
            if (linkTarget(dir) !== undefined) unlinkSync(join(dir, ".minecraft"));
            link(dir);
            writeInfo(dir, info ? { ...info, ...versions } : newInfo(o, versions));
            return { name, dir, change: "updated" };
        }
        const instances = instancesDir(o.pandora);
        mkdirSync(instances, { recursive: true });
        // Pandora ignores dot folders, so it never sees a half-made instance.
        const tmp = mkdtempSync(join(instances, `.new-${name}-`));
        try {
            writeInfo(tmp, newInfo(o, versions));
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
        return { name, dir, change: "created" };
    }
    throw new Error("unreachable: candidate names never end");
}

/** Settings of a new instance: those of the main checkout's instance, else the defaults. */
function newInfo(
    o: { pandora: string; pack: Pack; checkout: Checkout },
    versions: Record<string, string>,
): Record<string, unknown> {
    const main =
        o.checkout.main && findInstance(o.pandora, join(o.checkout.main, "packs", o.pack.id));
    const settings = main ? readInstanceInfo(instancePath(o.pandora, main)) : undefined;
    // Options synced from other instances must not leak into the pack.
    return { ...(settings ?? { disable_file_syncing: true, ...JAVA_SETTINGS }), ...versions };
}
