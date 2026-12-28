import { BastionError } from "./errors.ts";
import { run } from "./exec.ts";
import { findInstance, instancePath, modsMoved } from "./instances.ts";
import type { Pack } from "./packs.ts";

const DOCS = "docs/troubleshooting.md";
/** clap's exit code for an option or command it does not know. */
const USAGE_EXIT = 2;

const STATUSES = ["stopped", "launching", "running", "stopping"] as const;
export type Status = (typeof STATUSES)[number];

/** What the launcher says about its instances, or why it says nothing. */
export type Launcher =
    | { kind: "ok"; status: ReadonlyMap<string, Status> }
    /** Not found, or not executable. */
    | { kind: "missing"; reason: string }
    /** A build without `list`, `kill`, `--world`, `--server` and `--account`. */
    | { kind: "old" }
    /** No usable answer, for example because an older launcher is open. */
    | { kind: "silent"; reason: string };

export type LauncherDeps = { env: NodeJS.ProcessEnv; run: typeof run };
const realDeps: LauncherDeps = { env: process.env, run };

export const launcherBin = (env: NodeJS.ProcessEnv) => env["PANDORA_BIN"] || "pandora_launcher";

function parseInstances(json: string): ReadonlyMap<string, Status> | undefined {
    let value: unknown;
    try {
        value = JSON.parse(json);
    } catch {
        return undefined;
    }
    if (!Array.isArray(value)) return undefined;
    const status = new Map<string, Status>();
    for (const entry of value as { name?: unknown; status?: unknown }[]) {
        const known = STATUSES.find((s) => s === entry?.status);
        if (typeof entry?.name !== "string" || !known) return undefined;
        status.set(entry.name, known);
    }
    return status;
}

/** Runs `list --json`, which never opens the launcher; builds that lack it refuse with exit 2. */
export async function askLauncher(deps: LauncherDeps = realDeps): Promise<Launcher> {
    let r;
    try {
        r = await deps.run(launcherBin(deps.env), ["list", "--json"], { env: deps.env });
    } catch (e) {
        return { kind: "missing", reason: (e as Error).message };
    }
    if (r.code === USAGE_EXIT) return { kind: "old" };
    const status = r.code === 0 ? parseInstances(r.stdout) : undefined;
    if (status) return { kind: "ok", status };
    return { kind: "silent", reason: r.stderr.trim() || `exit code ${r.code}` };
}

/** Throws unless the launcher answered; `what` names the feature that needs it. */
export function requireLauncher(
    launcher: Launcher,
    what: string,
    env: NodeJS.ProcessEnv,
): ReadonlyMap<string, Status> {
    if (launcher.kind === "ok") return launcher.status;
    if (launcher.kind === "missing") throw launcherMissing(launcher.reason, env);
    const old = launcher.kind === "old";
    throw new BastionError(
        old
            ? `This PandoraLauncher is too old for ${what}`
            : `PandoraLauncher did not answer, so ${what} cannot be used: ${launcher.reason}`,
        {
            hint: old
                ? "use a build of rigerc/PandoraLauncher that has the `list` command"
                : "close PandoraLauncher and retry; it may be older than the one on PATH",
            docs: `${DOCS}#pandora-too-old`,
        },
    );
}

export function launcherMissing(reason: string, env: NodeJS.ProcessEnv): BastionError {
    return new BastionError(`Cannot run ${launcherBin(env)}: ${reason}`, {
        hint: "install PandoraLauncher and put pandora_launcher on PATH, or set PANDORA_BIN to its full path",
        docs: `${DOCS}#pandora-not-found`,
    });
}

/**
 * Refuses while the game of this checkout runs. With the launcher closed `list` says "stopped" even
 * if a game is still open, so moved mods always count, and the status can only add a reason.
 */
export async function assertGameStopped(
    pandora: string,
    pack: Pack,
    ask: () => Promise<Launcher> = askLauncher,
): Promise<void> {
    const name = findInstance(pandora, pack.dir);
    if (name === undefined) return;
    const launcher = await ask();
    const status = launcher.kind === "ok" ? launcher.status.get(name) : undefined;
    const active = status !== undefined && status !== "stopped";
    if (!active && !modsMoved(instancePath(pandora, name))) return;
    const hints: Record<Status, string> = {
        launching: "wait until the game has started, then close it",
        running: `save and quit the game, or run \`task pandora:stop PACK=${pack.id}\``,
        stopping: "wait a few seconds and retry",
        stopped: "close the game, or open Pandora once if no game is running",
    };
    throw new BastionError(
        active
            ? `${name} is ${status} in Pandora, so mod changes would be lost`
            : `Pandora has moved the mods of ${name} aside (original_mods exists), so mod changes would be lost`,
        { hint: hints[status ?? "stopped"], docs: `${DOCS}#pandora-game-running` },
    );
}
