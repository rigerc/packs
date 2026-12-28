import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { unzipSync } from "fflate";
import { BastionError } from "./errors.ts";
import { readConfig, readLock, type LockProject, type PakkuConfig } from "./lock.ts";
import { readPackMeta, type PackMeta } from "./pack-meta.ts";
import {
    isExported,
    isRedistributable,
    projectKeys,
    projectLabel,
    sideOf,
    type Platform,
} from "./platforms.ts";

const DOCS = "docs/troubleshooting.md#export-check-failed";

export type ExportKind = "modrinth" | "curseforge" | "serverpack";

export type ExportReport = { kind: ExportKind; file: string; mods: number };

const EXTENSIONS: Record<ExportKind, string> = {
    modrinth: ".mrpack",
    curseforge: ".zip",
    serverpack: ".zip",
};

/** The mrpack dependency key of each loader, where it differs from the lock's name. */
const MRPACK_LOADERS: Record<string, string> = { fabric: "fabric-loader", quilt: "quilt-loader" };

type Archive = { names: string[]; json: unknown };

function readArchive(file: string, jsonName?: string): Archive {
    const names: string[] = [];
    const entries = unzipSync(new Uint8Array(readFileSync(file)), {
        filter: (f) => {
            if (!f.name.endsWith("/")) names.push(f.name);
            return f.name === jsonName;
        },
    });
    const raw = jsonName === undefined ? undefined : entries[jsonName];
    if (jsonName !== undefined && !raw) throw new Error(`no ${jsonName} inside`);
    return { names, json: raw && JSON.parse(new TextDecoder().decode(raw)) };
}

type MrpackJson = {
    name?: string;
    versionId?: string;
    dependencies?: Record<string, string>;
    files?: { path: string; env?: { client?: string; server?: string } }[];
};

type ManifestJson = {
    name?: string;
    version?: string;
    minecraft?: { version?: string; modLoaders?: { id: string; primary?: boolean }[] };
    files?: { projectID: number; fileID: number }[];
    overrides?: string;
};

type Pack = {
    dir: string;
    version: string;
    config: PakkuConfig;
    projects: LockProject[];
    meta: PackMeta;
    minecraft: string;
    loader: string;
    loaderVersion: string;
};

/** Whether Pakku should have put this mod into that export. */
function expected(pack: Pack, p: LockProject, kind: ExportKind): boolean {
    if (!isExported(pack.config, p)) return false;
    const side = sideOf(pack.config, p);
    if (kind === "serverpack") return side !== "CLIENT";
    if (kind === "curseforge") {
        return side !== "SERVER" || pack.config.export_server_side_projects_to_client === true;
    }
    return true;
}

function excludedReason(pack: Pack, p: LockProject): string {
    return isExported(pack.config, p)
        ? `its side is ${sideOf(pack.config, p)}`
        : 'it has "export": false';
}

/** A jar the author committed under .pakku/, which is theirs to redistribute. */
function isLocalOverride(dir: string, kind: ExportKind, path: string): boolean {
    const folders = ["overrides", "server-overrides"];
    if (kind !== "serverpack") folders.push("client-overrides");
    return folders.some((f) => existsSync(join(dir, ".pakku", f, path)));
}

function byFileName(pack: Pack, name: string): LockProject | undefined {
    return pack.projects.find((p) => p.files.some((f) => f.file_name === name));
}

type Result = { present: Set<LockProject>; problems: string[] };

/** Entries that carry a mod's bytes; `rel` is the path inside the game folder. */
function checkBundled(
    pack: Pack,
    kind: ExportKind,
    entries: { name: string; rel: string }[],
    result: Result,
): void {
    for (const { name, rel } of entries) {
        const project = byFileName(pack, basename(rel));
        if (!project && !rel.endsWith(".jar")) continue;
        if (project) result.present.add(project);
        if (isLocalOverride(pack.dir, kind, rel)) continue;
        if (kind === "serverpack") {
            if (!project) result.problems.push(`${name} is not a mod of this pack`);
            continue;
        }
        const platform: Platform = kind;
        const listed =
            project && projectKeys(project).some((k) => k in pack.meta.bundled[platform]);
        if (!listed) {
            result.problems.push(
                `${name}${project ? ` (${projectLabel(project)})` : ""} is bundled as a jar without an entry in pack.json "bundled.${platform}"`,
            );
        }
    }
}

function compare(problems: string[], what: string, found: unknown, want: string): void {
    if (found !== want) problems.push(`${what} is ${JSON.stringify(found)}, expected "${want}"`);
}

function overrideEntries(names: string[], folders: string[]) {
    return names.flatMap((name) => {
        const folder = folders.find((f) => name.startsWith(`${f}/`));
        return folder ? [{ name, rel: name.slice(folder.length + 1) }] : [];
    });
}

function checkModrinth(pack: Pack, file: string, result: Result): void {
    const { names, json } = readArchive(file, "modrinth.index.json");
    const index = json as MrpackJson;
    compare(result.problems, "the pack name", index.name, pack.config.name);
    compare(result.problems, "the version", index.versionId, pack.version);
    compare(
        result.problems,
        "the Minecraft version",
        index.dependencies?.["minecraft"],
        pack.minecraft,
    );
    compare(
        result.problems,
        `the ${pack.loader} version`,
        index.dependencies?.[MRPACK_LOADERS[pack.loader] ?? pack.loader],
        pack.loaderVersion,
    );
    for (const entry of index.files ?? []) {
        const project = byFileName(pack, basename(entry.path));
        if (!project) {
            result.problems.push(`${entry.path} is not a mod of this pack`);
            continue;
        }
        result.present.add(project);
        const side = sideOf(pack.config, project);
        const client = entry.env?.client !== "unsupported";
        const server = entry.env?.server !== "unsupported";
        const needsClient =
            side !== "SERVER" || pack.config.export_server_side_projects_to_client === true;
        if (client !== needsClient || server !== (side !== "CLIENT")) {
            result.problems.push(
                `${projectLabel(project)} has side ${side} but is marked client=${entry.env?.client}, server=${entry.env?.server}`,
            );
        }
    }
    const folders = ["overrides", "client-overrides", "server-overrides"];
    checkBundled(pack, "modrinth", overrideEntries(names, folders), result);
}

function checkCurseForge(pack: Pack, file: string, result: Result): void {
    const { names, json } = readArchive(file, "manifest.json");
    const manifest = json as ManifestJson;
    compare(result.problems, "the pack name", manifest.name, pack.config.name);
    compare(result.problems, "the version", manifest.version, pack.version);
    compare(result.problems, "the Minecraft version", manifest.minecraft?.version, pack.minecraft);
    compare(
        result.problems,
        "the mod loader",
        manifest.minecraft?.modLoaders?.find((l) => l.primary)?.id,
        `${pack.loader}-${pack.loaderVersion}`,
    );
    for (const entry of manifest.files ?? []) {
        const project = pack.projects.find((p) =>
            p.files.some(
                (f) =>
                    f.type === "curseforge" &&
                    f.id === String(entry.fileID) &&
                    p.id["curseforge"] === String(entry.projectID),
            ),
        );
        if (project) result.present.add(project);
        else {
            result.problems.push(
                `manifest entry ${entry.projectID}/${entry.fileID} is not a mod of this pack`,
            );
        }
    }
    checkBundled(
        pack,
        "curseforge",
        overrideEntries(names, [manifest.overrides ?? "overrides"]),
        result,
    );
}

function checkServerpack(pack: Pack, file: string, result: Result): void {
    const { names } = readArchive(file);
    checkBundled(
        pack,
        "serverpack",
        names.map((name) => ({ name, rel: name })),
        result,
    );
}

const CHECKS = {
    modrinth: checkModrinth,
    curseforge: checkCurseForge,
    serverpack: checkServerpack,
};

function findExport(dir: string, kind: ExportKind): string | undefined {
    const folder = join(dir, "build", kind);
    if (!existsSync(folder)) return undefined;
    const name = readdirSync(folder)
        .filter((n) => n.endsWith(EXTENSIONS[kind]))
        .sort()[0];
    return name === undefined ? undefined : join(folder, name);
}

/** Compares every export the build should have produced with the lock. */
export function checkExports(o: {
    dir: string;
    version: string;
    serverpack: boolean;
}): ExportReport[] {
    const lock = readLock(o.dir);
    const [loader, loaderVersion] = Object.entries(lock.loaders)[0] ?? ["", ""];
    const pack: Pack = {
        dir: o.dir,
        version: o.version,
        config: readConfig(o.dir),
        projects: lock.projects,
        meta: readPackMeta(o.dir),
        minecraft: lock.mc_versions[0] ?? "",
        loader,
        loaderVersion,
    };
    const kinds: ExportKind[] = [];
    if (lock.target !== "curseforge") kinds.push("modrinth");
    if (lock.target !== "modrinth") kinds.push("curseforge");
    if (o.serverpack) kinds.push("serverpack");

    const problems: string[] = [];
    const reports: ExportReport[] = [];
    for (const kind of kinds) {
        const file = findExport(o.dir, kind);
        if (!file) {
            problems.push(`${kind}: no ${EXTENSIONS[kind]} in build/${kind}`);
            continue;
        }
        const result: Result = { present: new Set(), problems: [] };
        try {
            CHECKS[kind](pack, file, result);
        } catch (e) {
            problems.push(`${kind}: cannot read ${file}: ${(e as Error).message}`);
            continue;
        }
        for (const p of pack.projects) {
            // A server folder only takes mods; resource packs and shaders stay on the client.
            const wanted = expected(pack, p, kind) && (kind !== "serverpack" || p.type === "MOD");
            if (wanted && !result.present.has(p)) {
                result.problems.push(`${projectLabel(p)} is missing`);
            } else if (result.present.has(p) && !expected(pack, p, kind)) {
                result.problems.push(
                    `${projectLabel(p)} must not be included: ${excludedReason(pack, p)}`,
                );
            }
        }
        problems.push(...result.problems.map((m) => `${kind}: ${m}`));
        reports.push({ kind, file, mods: result.present.size });
    }
    if (pack.meta.publishServerPack) {
        for (const p of pack.projects) {
            if (expected(pack, p, "serverpack") && !isRedistributable(pack.config, p)) {
                problems.push(
                    `serverpack: ${projectLabel(p)} is not redistributable, but pack.json has "publishServerPack": true`,
                );
            }
        }
    }
    if (problems.length) {
        throw new BastionError(
            `Export check found ${problems.length} problem(s):\n  ${problems.join("\n  ")}`,
            { hint: "do not publish these files; see the linked page", docs: DOCS },
        );
    }
    return reports;
}
