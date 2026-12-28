import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BastionError } from "./errors.ts";
import type { LockProject, PakkuConfig, PakkuLock, ProjectSide } from "./lock.ts";

export type Platform = "modrinth" | "curseforge";

/** Every name a mod may be referred to by in pakku.json and pack.json. */
export function projectKeys(p: LockProject): string[] {
    return [...Object.values(p.slug), ...Object.values(p.name), ...Object.values(p.id)];
}

export function projectLabel(p: LockProject): string {
    return p.slug["modrinth"] ?? p.slug["curseforge"] ?? projectKeys(p)[0] ?? "(unnamed mod)";
}

function configured<K extends "type" | "side" | "export" | "redistributable">(
    config: PakkuConfig,
    p: LockProject,
    field: K,
) {
    const key = projectKeys(p).find((k) => config.projects?.[k]?.[field] !== undefined);
    return key === undefined ? undefined : config.projects?.[key]?.[field];
}

export const typeOf = (config: PakkuConfig, p: LockProject): string =>
    configured(config, p, "type") ?? p.type;

export const sideOf = (config: PakkuConfig, p: LockProject): ProjectSide =>
    configured(config, p, "side") ?? p.side ?? "BOTH";

export const isExported = (config: PakkuConfig, p: LockProject): boolean =>
    configured(config, p, "export") ?? p.export ?? true;

export const isRedistributable = (config: PakkuConfig, p: LockProject): boolean =>
    configured(config, p, "redistributable") ?? p.redistributable ?? true;

export function fileOn(p: LockProject, platform: Platform) {
    return p.files.find((f) => f.type === platform);
}

/** The platform a multiplatform pack's mod is missing; undefined when linked or from GitHub only. */
export function missingPlatform(p: LockProject): Platform | undefined {
    const mr = fileOn(p, "modrinth") !== undefined;
    const cf = fileOn(p, "curseforge") !== undefined;
    if (mr === cf) return undefined;
    return mr ? "curseforge" : "modrinth";
}

export function unlinked(lock: PakkuLock): LockProject[] {
    return lock.target === "multiplatform"
        ? lock.projects.filter((p) => missingPlatform(p) !== undefined)
        : [];
}

export function differingFiles(lock: PakkuLock): LockProject[] {
    return lock.projects.filter((p) => {
        const a = fileOn(p, "modrinth")?.hashes?.["sha1"];
        const b = fileOn(p, "curseforge")?.hashes?.["sha1"];
        return a !== undefined && b !== undefined && a !== b;
    });
}

/**
 * CurseForge's CDN path is the first four digits of the file id, then the rest as a number.
 * Pakku 1.6.0 splits some eight-digit ids elsewhere.
 */
export function wrongCurseForgeUrls(lock: PakkuLock): LockProject[] {
    return lock.projects.filter((p) => {
        const file = fileOn(p, "curseforge");
        const m = /forgecdn\.net\/files\/(\d+)\/(\d+)\//.exec(file?.url ?? "");
        if (!file || !m || file.id.length <= 4) return false;
        return m[1] !== file.id.slice(0, 4) || m[2] !== String(Number(file.id.slice(4)));
    });
}

export type PlatformFinding = { level: "warn"; message: string; docs: string };

export function platformFindings(lock: PakkuLock): PlatformFinding[] {
    const warn = (message: string, docs: string): PlatformFinding => ({
        level: "warn",
        message,
        docs,
    });
    return [
        ...unlinked(lock).map((p) =>
            warn(
                `${projectLabel(p)}: not linked on ${missingPlatform(p)}; run \`task mods:link\``,
                "docs/troubleshooting.md#mod-not-linked",
            ),
        ),
        ...differingFiles(lock).map((p) =>
            warn(
                `${projectLabel(p)}: the Modrinth and CurseForge files differ`,
                "docs/troubleshooting.md#platform-files-differ",
            ),
        ),
        ...wrongCurseForgeUrls(lock).map((p) =>
            warn(
                `${projectLabel(p)}: Pakku stored a wrong CurseForge download address (the CurseForge zip uses ids and is not affected)`,
                "docs/troubleshooting.md#curseforge-download-address",
            ),
        ),
    ];
}

/**
 * Without a key Pakku skips CurseForge silently, so the platforms would drift apart. The stored
 * credentials file is only looked for, never read. A blank variable is removed, because Pakku
 * would use it instead of the stored key.
 */
export function requireCurseForgeKey(
    target: string,
    env: NodeJS.ProcessEnv = process.env,
    exists: (path: string) => boolean = existsSync,
): void {
    if (env["CURSEFORGE_API_KEY"]?.trim() === "") delete env["CURSEFORGE_API_KEY"];
    if (target !== "multiplatform" && target !== "curseforge") return;
    if (env["CURSEFORGE_API_KEY"]) return;
    if (exists(join(env["HOME"] || homedir(), ".pakku", "credentials"))) return;
    throw new BastionError(
        "This pack also targets CurseForge, but there is no CurseForge API key",
        {
            hint: "set CURSEFORGE_API_KEY in .env, or run `java -jar pakku.jar credentials set --cf-api-key <key>`",
            docs: "docs/troubleshooting.md#curseforge-key-missing",
        },
    );
}
