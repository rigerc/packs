import { BastionError } from "./errors.ts";
import type { RunResult } from "./exec.ts";
import { readLock, type LockProject, type PakkuLock } from "./lock.ts";
import {
    differingFiles,
    missingPlatform,
    projectLabel,
    requireCurseForgeKey,
    unlinked,
    type Platform,
} from "./platforms.ts";

const DOCS = "docs/troubleshooting.md";

export type LinkDeps = {
    /** Runs Pakku with stdin closed, so a prompt fails instead of hanging. */
    pakku: (args: string[]) => Promise<RunResult>;
    log: (line: string) => void;
    /** More lines for the report of mods on one platform only. */
    suggest?: (lock: PakkuLock) => Promise<string[]>;
    env?: NodeJS.ProcessEnv;
};

/** `<modrinth-slug>=<curseforge-slug>` arguments, keyed by the Modrinth slug. */
export function parsePairs(args: string[]): Map<string, string> {
    const pairs = new Map<string, string>();
    for (const arg of args) {
        const m = /^([\w!@$()`.+,"'-]+)=([\w!@$()`.+,"'-]+)$/.exec(arg);
        if (!m || m[1]!.startsWith("-") || m[2]!.startsWith("-")) {
            throw new BastionError(`"${arg}" is not a <modrinth-slug>=<curseforge-slug> pair`, {
                hint: "e.g. task mods:link -- ferrite-core=ferritecore",
                docs: `${DOCS}#mods-usage`,
            });
        }
        pairs.set(m[1]!, m[2]!);
    }
    return pairs;
}

const sameProject = (a: LockProject, b: LockProject) =>
    Object.entries(a.id).some(([platform, id]) => b.id[platform] === id);

/** Mods that appeared, vanished or moved to another file, so nothing is upgraded silently. */
export function versionChanges(before: PakkuLock, after: PakkuLock): string[] {
    const out: string[] = [];
    for (const old of before.projects) {
        const now = after.projects.find((p) => sameProject(old, p));
        if (!now) {
            out.push(`${projectLabel(old)}: removed`);
            continue;
        }
        for (const file of old.files) {
            const next = now.files.find((f) => f.type === file.type);
            if (next && next.id !== file.id) {
                out.push(
                    `${projectLabel(old)}: ${file.type} ${file.file_name} -> ${next.file_name}`,
                );
            }
        }
    }
    for (const p of after.projects) {
        if (!before.projects.some((old) => sameProject(old, p))) {
            out.push(`${projectLabel(p)}: added`);
        }
    }
    return out;
}

/** What to tell the author about mods that exist on one platform only. */
export function unlinkedReport(lock: PakkuLock): string[] {
    const left = unlinked(lock);
    if (!left.length) return [];
    return [
        "Found on one platform only:",
        ...left.map((p) => `  ${projectLabel(p)}: missing on ${missingPlatform(p)}`),
        "If its slug differs there, run `task mods:link -- <modrinth-slug>=<curseforge-slug>`.",
    ];
}

/** The pair that applies to a mod, when the mod does not already match it. */
function pairFor(p: LockProject, pairs: Map<string, string>): [string, string] | undefined {
    return [...pairs].find(
        ([mr, cf]) =>
            (p.slug["modrinth"] === mr || p.slug["curseforge"] === cf) &&
            (p.slug["modrinth"] !== mr || p.slug["curseforge"] !== cf),
    );
}

export async function linkMods(dir: string, args: string[], deps: LinkDeps): Promise<void> {
    const pairs = parsePairs(args);
    const before = readLock(dir);
    if (before.target !== "multiplatform") {
        throw new BastionError(`Nothing to link: this pack targets ${before.target} only`, {
            hint: "switch it first, see docs/guides/enable-curseforge.md",
            docs: `${DOCS}#mods-link-target`,
        });
    }
    requireCurseForgeKey(before.target, deps.env);
    for (const [mr, cf] of pairs) {
        if (
            !before.projects.some((p) => p.slug["modrinth"] === mr || p.slug["curseforge"] === cf)
        ) {
            throw new BastionError(`No mod "${mr}" (or "${cf}") is in the pack`, {
                hint: "add it first with `task mods:add -- <slug>`",
                docs: `${DOCS}#mods-usage`,
            });
        }
    }

    const todo = before.projects.filter((p) => missingPlatform(p) || pairFor(p, pairs));
    const failed: string[] = [];
    for (const project of todo) {
        // Linking one mod also links its dependencies, so look at the lock as it is now.
        const now = readLock(dir).projects.find((p) => sameProject(project, p)) ?? project;
        const pair = pairFor(now, pairs);
        const platform: Platform | undefined = missingPlatform(now);
        if (!pair && !platform) continue;
        const r = await deps.pakku(
            pair
                ? ["-y", "add", "prj", "--mr", pair[0], "--cf", pair[1]]
                : ["-y", "add", projectLabel(now)],
        );
        const output = `${r.stdout}${r.stderr}`.trim();
        if (output) deps.log(output);
        if (r.code !== 0) failed.push(projectLabel(now));
    }

    const after = readLock(dir);
    const changes = versionChanges(before, after);
    deps.log(
        changes.length
            ? `Version changes made while linking (review them):\n  ${changes.join("\n  ")}`
            : "No mod version changed.",
    );
    for (const p of differingFiles(after)) {
        deps.log(`Note: ${projectLabel(p)} has different files on Modrinth and CurseForge.`);
    }
    for (const line of unlinkedReport(after)) deps.log(line);
    for (const line of (await deps.suggest?.(after)) ?? []) deps.log(line);
    if (failed.length) {
        throw new BastionError(`Pakku could not link: ${failed.join(", ")}`, {
            hint: "read the Pakku output above",
            docs: `${DOCS}#mods-pakku-failed`,
        });
    }
    if (todo.length) {
        const fetched = await deps.pakku(["fetch"]);
        if (fetched.code !== 0) {
            throw new BastionError(`pakku fetch failed (exit ${fetched.code})`, {
                hint: fetched.stderr.trim() || "run `task setup`",
                docs: `${DOCS}#mods-pakku-failed`,
            });
        }
    }
}
