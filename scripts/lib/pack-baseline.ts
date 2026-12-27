import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BastionError } from "./errors.ts";
import { readLock, type PakkuLock } from "./lock.ts";

/** Every pack ships a value for these, so no player starts without it. */
export const BASE_OPTIONS = [
    "tutorialStep",
    "skipMultiplayerWarning",
    "onboardAccessibility",
    "autoJump",
    "guiScale",
    "soundCategory_master",
];
export const DEFAULTS = "config/defaultoptions/options.txt";
const WEB_SERVER = "kubejs/config/web_server.json";
const TS = "docs/troubleshooting.md";
const DEFAULTS_DOCS = `${TS}#default-options-missing`;
const WEB_SERVER_DOCS = `${TS}#kubejs-web-server-enabled`;

export type BaselineProblem = { message: string; docs: string };

const hasMod = (lock: PakkuLock, slug: string) =>
    lock.projects.some((p) => Object.values(p.slug).includes(slug));

/** Why the pack's KubeJS web server is not safely off. Never quotes the file: it holds a token. */
function webServerProblem(dir: string, lock: PakkuLock): string | undefined {
    if (!hasMod(lock, "kubejs")) return undefined;
    const file = join(dir, WEB_SERVER);
    if (!existsSync(file)) return `${WEB_SERVER} is missing, so KubeJS starts its web server`;
    let config: { enabled?: unknown; auth?: unknown } | null;
    try {
        config = JSON.parse(readFileSync(file, "utf8")) as typeof config;
    } catch {
        return `${WEB_SERVER} is not valid JSON`;
    }
    if (config?.enabled !== false) return `${WEB_SERVER} does not set "enabled" to false`;
    if (config.auth !== "") {
        return `${WEB_SERVER} has no empty "auth", so the pack would ship a login token`;
    }
    return undefined;
}

/** Stops a build: Pakku exports the file even when Git ignores the change. */
export function assertWebServerOff(dir: string, lock: PakkuLock = readLock(dir)): void {
    const problem = webServerProblem(dir, lock);
    if (problem === undefined) return;
    throw new BastionError(problem, {
        hint: `run \`git restore\` on ${WEB_SERVER} in the pack folder`,
        docs: WEB_SERVER_DOCS,
    });
}

/** What every pack must have; empty when it does. */
export function checkBaseline(dir: string, lock: PakkuLock = readLock(dir)): BaselineProblem[] {
    const problems: BaselineProblem[] = [];
    const add = (message: string, docs: string) => problems.push({ message, docs });
    if (!hasMod(lock, "default-options")) {
        add("the Default Options mod is not in pakku-lock.json", DEFAULTS_DOCS);
    }
    const file = join(dir, DEFAULTS);
    if (!existsSync(file)) add(`${DEFAULTS} is missing`, DEFAULTS_DOCS);
    else {
        const set = new Set(
            readFileSync(file, "utf8")
                .split(/\r?\n/)
                .map((line) => line.split(":", 1)[0]),
        );
        const missing = BASE_OPTIONS.filter((key) => !set.has(key));
        if (missing.length) add(`${DEFAULTS} does not set ${missing.join(", ")}`, DEFAULTS_DOCS);
    }
    const web = webServerProblem(dir, lock);
    if (web !== undefined) add(web, WEB_SERVER_DOCS);
    return problems;
}
