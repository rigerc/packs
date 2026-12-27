import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { BastionError } from "./errors.ts";
import { run, type RunResult } from "./exec.ts";
import { repoRoot } from "./paths.ts";

const DOCS = "docs/troubleshooting.md";
const PACK_ID = /^[a-z0-9][a-z0-9-]*$/;

/** Changes to these affect how every pack is built. */
const SHARED_PATHS = ["scripts/", ".github/"];
const SHARED_FILES = ["Taskfile.yml", "mise.toml", "package.json", "pnpm-lock.yaml"];

export type Pack = { id: string; dir: string };

export function assertPackId(id: string): string {
    if (!PACK_ID.test(id)) {
        throw new BastionError(`"${id}" is not a valid pack ID`, {
            hint: "use lowercase letters, digits and dashes, starting with a letter or digit",
            docs: `${DOCS}#pack-id-invalid`,
        });
    }
    return id;
}

export function packDir(root: string, id: string): string {
    return join(root, "packs", assertPackId(id));
}

/** IDs of the folders under packs/ that hold a pakku.json. Dot folders are never packs. */
export function listPacks(root: string): string[] {
    const dir = join(root, "packs");
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && PACK_ID.test(e.name))
        .map((e) => e.name)
        .filter((id) => existsSync(join(dir, id, "pakku.json")))
        .sort();
}

function packOfCwd(root: string, cwd: string): string | undefined {
    try {
        const rel = relative(realpathSync(join(root, "packs")), realpathSync(cwd));
        return rel.split(sep)[0];
    } catch {
        return undefined;
    }
}

/** The named pack, else the pack folder `cwd` is in, else the only pack. Never guesses. */
export function resolvePack(o: { root: string; pack?: string; cwd?: string }): Pack {
    const ids = listPacks(o.root);
    const known = ids.length ? `packs: ${ids.join(", ")}` : "there is no pack under packs/ yet";
    const make = (id: string): Pack => ({ id, dir: packDir(o.root, id) });
    const named = o.pack?.trim();
    if (named) {
        assertPackId(named);
        if (ids.includes(named)) return make(named);
        throw new BastionError(`Pack "${named}" not found`, {
            hint: `${known}; see \`task packs:list\``,
            docs: `${DOCS}#pack-not-found`,
        });
    }
    const here = o.cwd === undefined ? undefined : packOfCwd(o.root, o.cwd);
    if (here !== undefined && ids.includes(here)) return make(here);
    if (ids.length === 1) return make(ids[0]!);
    if (ids.length === 0) {
        throw new BastionError("No pack found under packs/", {
            hint: "create one with `task packs:new -- <id>`",
            docs: `${DOCS}#pack-not-found`,
        });
    }
    throw new BastionError("Several packs exist and none was selected", {
        hint: `add PACK=<id> (${ids.join(", ")}) or run the task from inside packs/<id>`,
        docs: `${DOCS}#pack-not-selected`,
    });
}

/**
 * The pack selected by the environment. TASK_PACK is how the Taskfile passes `PACK=<id>`: a `PACK`
 * already exported in the shell would otherwise override the one typed on the command line.
 */
export function selectedPack(
    root: string = repoRoot(),
    env: NodeJS.ProcessEnv = process.env,
): Pack {
    return resolvePack({
        root,
        pack: env["TASK_PACK"] || env["PACK"],
        cwd: env["PACK_CWD"] || process.cwd(),
    });
}

/** Environment that makes a child script act on the same pack. */
export function packEnv(id: string): NodeJS.ProcessEnv {
    return { PACK: id, TASK_PACK: id };
}

/** Accepts `x.y.z` or this pack's tag `<id>/x.y.z`; another pack's tag is refused. */
export function stripPackPrefix(id: string, version: string): string {
    if (!version.includes("/")) return version;
    if (version.startsWith(`${id}/`)) return version.slice(id.length + 1);
    throw new BastionError(`"${version}" is not a version of the pack "${id}"`, {
        hint: `pass x.y.z or ${id}/x.y.z, or select the other pack with PACK=<id>`,
        docs: `${DOCS}#invalid-version`,
    });
}

export function releaseTag(id: string, version: string): string {
    return `${id}/${version}`;
}

export async function gitTags(
    root: string,
    runner: (cmd: string, args: string[], opts: { cwd: string }) => Promise<RunResult> = run,
): Promise<string[]> {
    const r = await runner("git", ["tag", "--list"], { cwd: root });
    return r.stdout.split(/\r?\n/).filter(Boolean);
}

/** Packs that differ from the merge base with `base`, including uncommitted tracked changes. */
export async function changedPacks(
    root: string,
    base: string,
    runner: typeof run = run,
): Promise<string[]> {
    const r = await runner(
        "git",
        ["diff", "--name-only", "--no-renames", "--merge-base", "--end-of-options", base, "--"],
        { cwd: root },
    );
    if (r.code !== 0) {
        throw new BastionError(`Cannot compare with "${base}"`, {
            hint: r.stderr.trim() || "fetch the full history and pass an existing ref",
            docs: `${DOCS}#packs-changed-failed`,
        });
    }
    const files = r.stdout.split(/\r?\n/).filter(Boolean);
    const ids = listPacks(root);
    const shared = files.some(
        (f) => SHARED_FILES.includes(f) || SHARED_PATHS.some((p) => f.startsWith(p)),
    );
    return shared ? ids : ids.filter((id) => files.some((f) => f.startsWith(`packs/${id}/`)));
}
