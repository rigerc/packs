import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { BastionError, main } from "./lib/errors.ts";
import { run } from "./lib/exec.ts";
import {
    findInstance,
    instancePath,
    instanceVersions,
    modsMoved,
    orphanedInstances,
    pandoraDir,
    readInstanceInfo,
} from "./lib/instances.ts";
import { parseJavaMajor } from "./lib/java.ts";
import {
    readConfig,
    readLock,
    type LockProject,
    type PakkuConfig,
    type PakkuLock,
    type ProjectSide,
} from "./lib/lock.ts";
import { createModrinthClient, defaultUserAgent, type ModrinthProject } from "./lib/modrinth.ts";
import { checkBaseline, DEFAULTS } from "./lib/pack-baseline.ts";
import { readPackMeta } from "./lib/pack-meta.ts";
import { listPacks, resolvePack, selectedPack, type Pack } from "./lib/packs.ts";
import { platformFindings } from "./lib/platforms.ts";
import { verifySha256 } from "./lib/pakku.ts";
import { repoRoot } from "./lib/paths.ts";

export type Finding = { level: "ok" | "warn" | "error"; message: string; docs?: string };

const TS = "docs/troubleshooting.md";
const SIDE_DOCS = "docs/guides/wrong-mod-side.md";

function expectedSide(mr: ModrinthProject): ProjectSide {
    if (mr.server_side === "unsupported") return "CLIENT";
    if (mr.client_side === "unsupported") return "SERVER";
    return "BOTH";
}

const sideKnown = (mr: ModrinthProject) =>
    mr.client_side !== "unknown" && mr.server_side !== "unknown";

function lockKeys(p: LockProject): string[] {
    return [...Object.values(p.slug), ...Object.values(p.name), ...Object.values(p.id)];
}

export function compareSides(
    lock: PakkuLock,
    config: PakkuConfig,
    mr: ModrinthProject[],
): Finding[] {
    const findings: Finding[] = [];
    for (const p of lock.projects) {
        const m = mr.find(
            (x) =>
                x.id === p.id["modrinth"] ||
                (p.slug["modrinth"] !== undefined && x.slug === p.slug["modrinth"]),
        );
        if (!m || !sideKnown(m)) continue;
        const key = lockKeys(p).find((k) => config.projects?.[k]?.side !== undefined);
        const override = key ? config.projects?.[key]?.side : undefined;
        const effective = override ?? p.side ?? "BOTH";
        const expected = expectedSide(m);
        if (effective === expected) continue;
        // An explicit pakku.json side on a mod Modrinth allows on both sides is a deliberate restriction.
        if (override !== undefined && expected === "BOTH") continue;
        findings.push({
            level: "warn",
            message:
                `${m.slug}: side is ${effective} but Modrinth says client=${m.client_side}, ` +
                `server=${m.server_side} (expected ${expected}). ` +
                `Add to pakku.json "projects": "${m.slug}": { "side": "${expected}" }`,
            docs: SIDE_DOCS,
        });
    }
    return findings;
}

function normalise(p: string): string {
    return p.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function walk(dir: string, prefix = ""): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (e.isDirectory()) out.push(...walk(join(dir, e.name), rel));
        else out.push(rel);
    }
    return out;
}

export function findDuplicateOverrides(root: string, config: PakkuConfig): Finding[] {
    const serverDir = join(root, ".pakku", "server-overrides");
    if (!existsSync(serverDir)) return [];
    const all = config.overrides ?? [];
    const includes = all.filter((o) => !o.startsWith("!")).map(normalise);
    const excludes = all.filter((o) => o.startsWith("!")).map((o) => normalise(o.slice(1)));
    const matches = (o: string, rel: string) =>
        o.includes("*") ? matchesGlob(rel, o) : rel === o || rel.startsWith(`${o}/`);
    const findings: Finding[] = [];
    for (const rel of walk(serverDir)) {
        if (excludes.some((o) => matches(o, rel))) continue;
        const covered = includes.some((o) => matches(o, rel));
        if (covered && existsSync(join(root, rel))) {
            findings.push({
                level: "warn",
                message: `${rel} exists in both overrides and .pakku/server-overrides/ (Pakku #120 may export it twice)`,
                docs: `${TS}#duplicate-overrides`,
            });
        }
    }
    return findings;
}

export function checkConfigProjects(lock: PakkuLock, config: PakkuConfig): Finding[] {
    const known = new Set(lock.projects.flatMap(lockKeys));
    return Object.keys(config.projects ?? {})
        .filter((k) => !known.has(k))
        .map((k) => ({
            level: "warn" as const,
            message: `pakku.json projects."${k}" matches no mod in pakku-lock.json (stale entry?)`,
            docs: `${TS}#stale-config-project`,
        }));
}

/** Copied over the player's own file on every update when shipped as a plain override. */
const PLAYER_FILES = ["options.txt", "servers.dat"];
/** Values that describe the computer the defaults were captured on. */
const PERSONAL_KEYS = ["lastServer", "soundDevice", "fullscreenResolution"];

function shippedPlayerFiles(root: string, config: PakkuConfig): string[] {
    const lists = [config.overrides, config.server_overrides, config.client_overrides];
    const found = PLAYER_FILES.filter((file) =>
        lists.some((list = []) => {
            const hit = (o: string) =>
                o.includes("*") ? matchesGlob(file, o) : normalise(o) === file;
            return (
                list.some((o) => !o.startsWith("!") && hit(o)) &&
                !list.some((o) => o.startsWith("!") && hit(o.slice(1)))
            );
        }),
    );
    for (const dir of ["overrides", "client-overrides", "server-overrides"]) {
        for (const file of PLAYER_FILES) {
            const rel = `.pakku/${dir}/${file}`;
            if (existsSync(join(root, rel))) found.push(rel);
        }
    }
    return found;
}

export function checkDefaultOptions(root: string, config: PakkuConfig): Finding[] {
    const findings: Finding[] = shippedPlayerFiles(root, config).map((file) => ({
        level: "error",
        message: `${file} is shipped as an override and would replace players' own settings; use config/defaultoptions/ instead`,
        docs: `${TS}#default-options-override`,
    }));
    const file = join(root, DEFAULTS);
    if (!existsSync(file)) return findings;
    const personal = readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((line) => /^([^:]+):(.*)$/.exec(line))
        .filter((m) => m && PERSONAL_KEYS.includes(m[1]!) && !["", '""'].includes(m[2]!.trim()))
        .map((m) => m![1]);
    if (personal.length) {
        findings.push({
            level: "warn",
            message: `${DEFAULTS} holds personal values (${personal.join(", ")}); delete those lines`,
            docs: `${TS}#default-options-personal`,
        });
    }
    return findings;
}

const CA_CONFIG = "config/crash_assistant/config.toml";

/** Reads just help_link and modpack_creators from Crash Assistant's config (one value per line). */
export function parseCrashAssistantConfig(text: string): {
    helpLink?: string;
    creators?: string[];
} {
    const strings = (s: string) =>
        [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
    const out: { helpLink?: string; creators?: string[] } = {};
    for (const line of text.split(/\r?\n/)) {
        const link = /^\s*help_link\s*=\s*(.*)$/.exec(line);
        if (link) out.helpLink = strings(link[1]!)[0] ?? "";
        const creators = /^\s*modpack_creators\s*=\s*(.*)$/.exec(line);
        if (creators) out.creators = strings(creators[1]!);
    }
    return out;
}

export function checkCrashAssistant(root: string, lock: PakkuLock): Finding[] {
    const file = join(root, CA_CONFIG);
    if (!lock.projects.some((p) => p.slug["modrinth"] === "crash-assistant")) return [];
    if (!existsSync(file)) return [];
    const cfg = parseCrashAssistantConfig(readFileSync(file, "utf8"));
    const fix = `edit ${CA_CONFIG} in the pack folder`;
    const findings: Finding[] = [];
    if (!cfg.creators?.length || cfg.creators.includes("CHANGE_ME")) {
        findings.push({
            level: "warn",
            message: `Crash Assistant modpack_creators is empty or CHANGE_ME, so crash reports cannot diff against the pack's mod list (${fix})`,
            docs: `${TS}#crash-assistant-creators`,
        });
    }
    if (cfg.helpLink === "CHANGE_ME") {
        findings.push({
            level: "warn",
            message: `Crash Assistant help_link is CHANGE_ME, so its help button opens the NeoForge Discord (${fix})`,
            docs: `${TS}#crash-assistant-help-link`,
        });
    }
    return findings;
}

async function toolOutput(cmd: string, args: string[]): Promise<string | null> {
    try {
        const r = await run(cmd, args);
        return r.code === 0 ? (r.stdout + r.stderr).trim() : null;
    } catch {
        return null;
    }
}

async function toolChecks(root: string): Promise<Finding[]> {
    const out: Finding[] = [];
    const java = await toolOutput("java", ["-version"]);
    const jv = java === null ? null : parseJavaMajor(java);
    out.push(
        jv !== null && jv >= 21
            ? { level: "ok", message: `Java ${jv}` }
            : {
                  level: "error",
                  message: `Java 21+ required (found ${jv ?? "none"}); run \`mise install\``,
                  docs: `${TS}#java-version`,
              },
    );
    const node = Number(process.versions.node.split(".")[0]);
    out.push(
        node >= 26
            ? { level: "ok", message: `Node ${process.versions.node}` }
            : {
                  level: "error",
                  message: `Node 26+ required (found ${process.versions.node}); run \`mise install\``,
                  docs: `${TS}#node-version`,
              },
    );
    for (const tool of ["pnpm", "task"]) {
        const v = await toolOutput(tool, ["--version"]);
        out.push(
            v !== null
                ? { level: "ok", message: `${tool} ${v.split(/\r?\n/)[0]}` }
                : {
                      level: "error",
                      message: `${tool} not found on PATH; run \`mise install\``,
                      docs: `${TS}#tool-missing`,
                  },
        );
    }
    const sha = process.env["PAKKU_SHA256"];
    const jar = join(root, "pakku.jar");
    if (!sha) {
        out.push({
            level: "warn",
            message: "PAKKU_SHA256 not set; skipping pakku.jar check (run via `task doctor`)",
            docs: `${TS}#setup-env`,
        });
    } else if (!existsSync(jar)) {
        out.push({
            level: "error",
            message: "pakku.jar is missing; run `task setup`",
            docs: `${TS}#pakku-jar`,
        });
    } else if (await verifySha256(jar, sha)) {
        out.push({
            level: "ok",
            message: `pakku.jar matches pinned ${process.env["PAKKU_VERSION"] ?? "version"}`,
        });
    } else {
        out.push({
            level: "error",
            message: "pakku.jar hash differs from the pinned one; run `task setup` to re-download",
            docs: `${TS}#pakku-jar`,
        });
    }
    return out;
}

/** No instance is fine: CI and many contributors have none. */
export function checkPandora(pandora: string, pack: Pack, lock: PakkuLock): Finding[] {
    const name = findInstance(pandora, pack.dir);
    if (name === undefined) {
        return [{ level: "ok", message: "Pandora: no instance is linked to this checkout" }];
    }
    const findings: Finding[] = [];
    const warn = (message: string, docs: string) => findings.push({ level: "warn", message, docs });
    const instance = instancePath(pandora, name);
    const info = readInstanceInfo(instance);
    if (Object.entries(instanceVersions(lock)).some(([k, v]) => info?.[k] !== v)) {
        warn(
            `Pandora ${name} differs from pakku-lock.json; run \`task pandora:link\``,
            `${TS}#pandora-out-of-sync`,
        );
    }
    if (modsMoved(instance)) {
        warn(
            `Pandora ${name} has its mods moved to original_mods; close the game, or open Pandora once if no game is running`,
            `${TS}#pandora-game-running`,
        );
    }
    if (findings.length === 0) {
        findings.push({ level: "ok", message: `Pandora ${name} is linked and up to date` });
    }
    return findings;
}

/** Instances left behind by deleted worktrees. */
export function checkOrphans(pandora: string): Finding[] {
    const names = orphanedInstances(pandora).map((o) => o.name);
    if (names.length === 0) return [];
    return [
        {
            level: "warn",
            message: `Pandora has instances of checkouts that are gone: ${names.join(", ")}; see \`task pandora:prune\``,
            docs: `${TS}#pandora-orphaned-instances`,
        },
    ];
}

async function safe(name: string, fn: () => Finding[] | Promise<Finding[]>): Promise<Finding[]> {
    try {
        return await fn();
    } catch (e) {
        if (e instanceof BastionError) {
            return [
                { level: "error", message: e.message, docs: e.docs ?? `${TS}#doctor-check-failed` },
            ];
        }
        return [
            {
                level: "error",
                message: `${name} check failed: ${(e as Error).message}`,
                docs: `${TS}#doctor-check-failed`,
            },
        ];
    }
}

async function packChecks(root: string, pack: Pack, pandora: string): Promise<Finding[]> {
    const findings: Finding[] = [];
    let lock: PakkuLock | undefined;
    let config: PakkuConfig | undefined;
    findings.push(
        ...(await safe("pakku-lock.json", () => {
            lock = readLock(pack.dir);
            return [];
        })),
        ...(await safe("pakku.json", () => {
            config = readConfig(pack.dir);
            return [];
        })),
        ...(await safe("pack.json", () => {
            readPackMeta(pack.dir);
            return [];
        })),
    );
    const skipped = (what: string): Finding => ({
        level: "warn",
        message: `${what} check skipped (pakku-lock.json or pakku.json unreadable)`,
        docs: `${TS}#doctor-check-failed`,
    });
    if (lock) {
        const l = lock;
        findings.push(...(await safe("Pandora", () => checkPandora(pandora, pack, l))));
        findings.push(...(await safe("platforms", () => platformFindings(l))));
    } else findings.push(skipped("Pandora"));
    if (config) {
        const c = config;
        findings.push(...(await safe("overrides", () => findDuplicateOverrides(pack.dir, c))));
    } else findings.push(skipped("Overrides"));
    if (!lock || !config) {
        findings.push(skipped("Config projects"), skipped("Modrinth side"));
        return findings;
    }
    const l = lock;
    const c = config;
    findings.push(...(await safe("config projects", () => checkConfigProjects(l, c))));
    findings.push(...(await safe("Crash Assistant", () => checkCrashAssistant(pack.dir, l))));
    findings.push(
        ...(await safe("pack baseline", () =>
            checkBaseline(pack.dir, l).map((p) => ({ level: "error", ...p })),
        )),
    );
    findings.push(...(await safe("default options", () => checkDefaultOptions(pack.dir, c))));

    const ids = l.projects
        .map((p) => p.id["modrinth"] ?? p.slug["modrinth"])
        .filter((x): x is string => !!x);
    try {
        const client = createModrinthClient({ userAgent: await defaultUserAgent(root) });
        const mr = await client.getProjects(ids);
        const sides = compareSides(l, c, mr);
        findings.push(...sides);
        if (sides.length === 0) findings.push({ level: "ok", message: "Mod sides match Modrinth" });
    } catch (e) {
        findings.push({
            level: "warn",
            message: `Modrinth side check skipped: ${(e as Error).message}`,
            docs: `${TS}#modrinth-unreachable`,
        });
    }
    return findings;
}

/** Checks the tools once, then each given pack; messages name the pack when there are several. */
export async function runDoctor(
    root: string,
    packs: Pack[],
    pandora: string = pandoraDir(),
): Promise<Finding[]> {
    const findings = await safe("tool", () => toolChecks(root));
    findings.push(...(await safe("Pandora", () => checkOrphans(pandora))));
    for (const pack of packs) {
        const own = await packChecks(root, pack, pandora);
        findings.push(
            ...(packs.length > 1
                ? own.map((f) => ({ ...f, message: `${pack.id}: ${f.message}` }))
                : own),
        );
    }
    return findings;
}

const MARK = { ok: "✔", warn: "!", error: "✖" } as const;

export function formatFinding(f: Finding): string {
    return `${MARK[f.level]} ${f.message}${f.docs ? `\n    docs: ${f.docs}` : ""}`;
}

if (import.meta.main) {
    main(async () => {
        const root = repoRoot();
        const packs =
            process.env["DOCTOR_ALL"] === "true"
                ? listPacks(root).map((id) => resolvePack({ root, pack: id }))
                : [selectedPack(root)];
        const findings = await runDoctor(root, packs);
        for (const f of findings) console.log(formatFinding(f));
        if (findings.some((f) => f.level === "error")) process.exitCode = 1;
    });
}
