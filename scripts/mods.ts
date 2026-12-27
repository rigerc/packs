import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { BastionError, main } from "./lib/errors.ts";
import { linkMods, unlinkedReport } from "./lib/link.ts";
import { readLock } from "./lib/lock.ts";
import { createModrinthClient, defaultUserAgent, formatSearchTable } from "./lib/modrinth.ts";
import type { RunResult } from "./lib/exec.ts";
import { pakku } from "./lib/pakku.ts";
import { selectedPack } from "./lib/packs.ts";
import { requireCurseForgeKey } from "./lib/platforms.ts";
import { repoRoot } from "./lib/paths.ts";
import { assertGameStopped, pandoraDir } from "./pandora.ts";

const USAGE_DOCS = "docs/troubleshooting.md#mods-usage";

export type ModsCommand = { cmd: "find" | "add" | "rm" | "update" | "link"; rest: string[] };

export function parseModsArgs(argv: string[]): ModsCommand {
    const [cmd, ...rest] = argv;
    if (cmd !== "find" && cmd !== "add" && cmd !== "rm" && cmd !== "update" && cmd !== "link") {
        throw new BastionError(`Unknown mods command: ${cmd ?? "(none)"}`, {
            hint: "use task mods:find|mods:add|mods:rm|mods:update|mods:link",
            docs: USAGE_DOCS,
        });
    }
    if (cmd !== "update" && cmd !== "link" && rest.length === 0) {
        throw new BastionError(`mods:${cmd} needs at least one argument`, {
            hint: `e.g. task mods:${cmd} -- <${cmd === "find" ? "query" : "slug"}>`,
            docs: USAGE_DOCS,
        });
    }
    return { cmd, rest };
}

async function find(root: string, dir: string, query: string): Promise<void> {
    const lock = readLock(dir);
    const gameVersion = lock.mc_versions[0];
    const loader = Object.keys(lock.loaders)[0];
    if (!gameVersion || !loader) {
        throw new BastionError("pakku-lock.json has no Minecraft version or loader", {
            hint: "restore pakku-lock.json from git",
            docs: "docs/troubleshooting.md#pakku-lock-invalid",
        });
    }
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

export type ChangeDeps = {
    pakku: (args: string[], opts?: { inherit?: boolean; noInput?: boolean }) => Promise<RunResult>;
    log: (line: string) => void;
    env?: NodeJS.ProcessEnv;
};

export async function changeMods(
    dir: string,
    cmd: "add" | "rm" | "update",
    rest: string[],
    deps: ChangeDeps = {
        pakku: (args, opts) => pakku(args, { ...opts, cwd: dir }),
        log: console.log,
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
        const { id, dir } = selectedPack(root);
        if (cmd === "find") await find(root, dir, rest.join(" "));
        else {
            assertGameStopped(pandoraDir(), id);
            if (cmd === "link") {
                await linkMods(dir, rest, {
                    pakku: (args) => pakku(args, { cwd: dir }),
                    log: console.log,
                });
            } else await changeMods(dir, cmd, rest);
        }
    });
}
