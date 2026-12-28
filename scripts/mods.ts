import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { BastionError, main } from "./lib/errors.ts";
import { linkMods, unlinkedReport } from "./lib/link.ts";
import { readLock, type PakkuLock } from "./lib/lock.ts";
import { createModdexClient, linkSuggestions, modInfo } from "./lib/moddex.ts";
import { createModrinthClient, defaultUserAgent, formatSearchTable } from "./lib/modrinth.ts";
import type { RunResult } from "./lib/exec.ts";
import { readPackMeta } from "./lib/pack-meta.ts";
import { pakku } from "./lib/pakku.ts";
import { selectedPack } from "./lib/packs.ts";
import { pandoraDir } from "./lib/instances.ts";
import { assertGameStopped } from "./lib/launcher.ts";
import { requireCurseForgeKey } from "./lib/platforms.ts";
import { repoRoot } from "./lib/paths.ts";

const USAGE_DOCS = "docs/troubleshooting.md#mods-usage";

const COMMANDS = ["find", "info", "add", "rm", "update", "link"] as const;

export type ModsCommand = { cmd: (typeof COMMANDS)[number]; rest: string[] };

export function parseModsArgs(argv: string[]): ModsCommand {
    const [name, ...rest] = argv;
    const cmd = COMMANDS.find((c) => c === name);
    if (!cmd) {
        throw new BastionError(`Unknown mods command: ${name ?? "(none)"}`, {
            hint: "use task mods:find|mods:info|mods:add|mods:rm|mods:update|mods:link",
            docs: USAGE_DOCS,
        });
    }
    if (cmd !== "update" && cmd !== "link" && rest.length === 0) {
        throw new BastionError(`mods:${cmd} needs at least one argument`, {
            hint: `e.g. task mods:${cmd} -- <${cmd === "find" ? "query" : "slug"}>`,
            docs: USAGE_DOCS,
        });
    }
    if (cmd === "info" && rest.length > 1) {
        throw new BastionError("mods:info takes one mod at a time", {
            hint: "e.g. task mods:info -- <slug>",
            docs: USAGE_DOCS,
        });
    }
    return { cmd, rest };
}

function packTarget(lock: PakkuLock): { gameVersion: string; loader: string } {
    const gameVersion = lock.mc_versions[0];
    const loader = Object.keys(lock.loaders)[0];
    if (!gameVersion || !loader) {
        throw new BastionError("pakku-lock.json has no Minecraft version or loader", {
            hint: "restore pakku-lock.json from git",
            docs: "docs/troubleshooting.md#pakku-lock-invalid",
        });
    }
    return { gameVersion, loader };
}

async function info(dir: string, query: string): Promise<void> {
    const lock = readLock(dir);
    const client = createModdexClient({ token: process.env.MODDEX_TOKEN });
    for (const line of await modInfo(client, lock, packTarget(lock), query)) console.log(line);
}

async function find(root: string, dir: string, query: string): Promise<void> {
    const { gameVersion, loader } = packTarget(readLock(dir));
    const client = createModrinthClient({
        userAgent: await defaultUserAgent(root),
        token: process.env.MODRINTH_TOKEN,
    });
    const hits = await client.search(query, { gameVersion, loader });
    console.log(
        hits.length
            ? formatSearchTable(hits)
            : `No ${loader} mods found for "${query}" on ${gameVersion}`,
    );
}

/** Pairs for `mods:link`. Never fails: the change itself is done by then. */
async function suggestLinks(dir: string, lock: PakkuLock): Promise<string[]> {
    try {
        const client = createModdexClient({ token: process.env.MODDEX_TOKEN, timeoutMs: 5000 });
        return await linkSuggestions(client, lock, readPackMeta(dir).bundled);
    } catch {
        return [];
    }
}

export type ChangeDeps = {
    pakku: (args: string[], opts?: { inherit?: boolean; noInput?: boolean }) => Promise<RunResult>;
    log: (line: string) => void;
    /** More lines for `add`'s report of mods on one platform only. */
    suggest?: (lock: PakkuLock) => Promise<string[]>;
    env?: NodeJS.ProcessEnv;
};

export async function changeMods(
    dir: string,
    cmd: "add" | "rm" | "update",
    rest: string[],
    deps: ChangeDeps = {
        pakku: (args, opts) => pakku(args, { ...opts, cwd: dir }),
        log: console.log,
        suggest: (lock) => suggestLinks(dir, lock),
    },
): Promise<void> {
    const { target } = readLock(dir); // also validates the lock exists and is well-formed
    if (cmd !== "rm") requireCurseForgeKey(target, deps.env);
    const lockPath = join(dir, "pakku-lock.json");
    const before = join(dir, "build", ".lock-before.json");
    mkdirSync(dirname(before), { recursive: true });
    copyFileSync(lockPath, before);
    // Pakku takes -y before the subcommand.
    const yes = rest.some((a) => a === "-y" || a === "--yes");
    const names = rest.filter((a) => a !== "-y" && a !== "--yes");
    const sub = cmd === "update" ? ["update", ...(names.length ? names : ["-a"])] : [cmd, ...names];
    const args = yes ? ["-y", ...sub] : sub;
    try {
        // Pakku still asks for a missing slug with -y, which would hang a script.
        const r = await deps.pakku(args, { inherit: true, noInput: yes });
        const changed = readFileSync(lockPath, "utf8") !== readFileSync(before, "utf8");
        if (r.code !== 0 && !changed) {
            throw new BastionError(`pakku ${args.join(" ")} failed (exit ${r.code})`, {
                hint: "read the Pakku output above; check the slugs with `task mods:find`",
                docs: "docs/troubleshooting.md#mods-pakku-failed",
            });
        }
        const d = await deps.pakku(["diff", "-v", before, lockPath]);
        if (d.code !== 0) {
            throw new BastionError(`pakku diff failed (exit ${d.code})`, {
                hint: d.stderr.trim() || "run `task setup` and retry",
                docs: "docs/troubleshooting.md#mods-pakku-failed",
            });
        }
        deps.log(d.stdout.trim() || "No changes to the lock.");
        if (cmd !== "rm") for (const line of unlinkedReport(readLock(dir))) deps.log(line);
        if (cmd === "add") {
            for (const line of (await deps.suggest?.(readLock(dir))) ?? []) deps.log(line);
        }
        if (r.code !== 0) {
            throw new BastionError(
                `pakku ${args.join(" ")} failed (exit ${r.code}) after changing the lock`,
                {
                    hint: "review the diff above; `git checkout pakku-lock.json pakku.json` in the pack folder undoes it",
                    docs: "docs/troubleshooting.md#mods-pakku-failed",
                },
            );
        }
        // Pandora has no pre-launch command, so mods/ must be ready for its Play button.
        const fetched = await deps.pakku(["fetch"], { inherit: true });
        if (fetched.code !== 0) {
            throw new BastionError(`pakku fetch failed (exit ${fetched.code})`, {
                hint: "the lock was changed; run `task setup` once the download works",
                docs: "docs/troubleshooting.md#pakku-fetch",
            });
        }
    } finally {
        rmSync(before, { force: true });
    }
}

if (import.meta.main) {
    main(async () => {
        const { cmd, rest } = parseModsArgs(process.argv.slice(2));
        const root = repoRoot();
        const pack = selectedPack(root);
        const { dir } = pack;
        if (cmd === "find") await find(root, dir, rest.join(" "));
        else if (cmd === "info") await info(dir, rest[0]!);
        else {
            await assertGameStopped(pandoraDir(), pack);
            if (cmd === "link") {
                await linkMods(dir, rest, {
                    pakku: (args) => pakku(args, { cwd: dir }),
                    log: console.log,
                    suggest: (lock) => suggestLinks(dir, lock),
                });
            } else await changeMods(dir, cmd, rest);
        }
    });
}
