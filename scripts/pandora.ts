import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { parseArgs } from "node:util";
import { readCheckout, type Checkout } from "./lib/checkout.ts";
import { BastionError, main } from "./lib/errors.ts";
import { run, startDetached } from "./lib/exec.ts";
import {
    findInstance,
    instancePath,
    linkInstance,
    modsMoved,
    orphanedInstances,
    pandoraDir,
    removeInstance,
    type LinkResult,
} from "./lib/instances.ts";
import {
    askLauncher,
    assertGameStopped,
    launcherBin,
    launcherMissing,
    requireLauncher,
} from "./lib/launcher.ts";
import { readLock } from "./lib/lock.ts";
import { pakku } from "./lib/pakku.ts";
import { selectedPack, type Pack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";

const DOCS = "docs/troubleshooting.md";
/** Longer than Pandora's 100 ms file watch, so an open launcher knows the instance it is asked to run. */
const RELOAD_MS = 1000;
/** A launcher that hands over or fails does so well within this. */
const SETTLE_MS = 3000;
/** Pandora kills a game that has not closed after 3 seconds, then moves mods/ back. */
const STOP_MS = 30_000;
const POLL_MS = 500;

export type Deps = {
    env: NodeJS.ProcessEnv;
    pandora: string;
    checkout: Checkout;
    pakku: typeof pakku;
    run: typeof run;
    start: typeof startDetached;
    wait: (ms: number) => Promise<unknown>;
    log: (line: string) => void;
};

export type PlayOptions = { world?: string; server?: string; account?: string };

function usage(message: string, hint: string): BastionError {
    return new BastionError(message, { hint, docs: `${DOCS}#pandora-usage` });
}

export function parsePlayArgs(argv: string[]): PlayOptions {
    const hint =
        "usage: task play PACK=<id> -- [--world <folder> | --server <address>] [--account <name>]";
    let values: PlayOptions;
    try {
        ({ values } = parseArgs({
            args: argv,
            options: {
                world: { type: "string" },
                server: { type: "string" },
                account: { type: "string" },
            },
        }));
    } catch (e) {
        throw usage((e as Error).message, hint);
    }
    for (const [name, value] of Object.entries(values)) {
        if (value === "") throw usage(`--${name} needs a value`, hint);
    }
    if (values.world !== undefined && values.server !== undefined) {
        throw usage("--world and --server cannot be combined", hint);
    }
    const { world } = values;
    if (world !== undefined && (world === "." || world === ".." || /[\\/]/.test(world))) {
        throw usage("--world takes the name of a folder in saves/, not a path", hint);
    }
    return values;
}

/** Worlds are per checkout; a missing one may be in another, where it can be copied from. */
function assertWorld(pack: Pack, world: string, checkout: Checkout): void {
    const saves = join(pack.dir, "saves");
    if (existsSync(join(saves, world))) return;
    const elsewhere = checkout.others
        .map((root) => join(root, "packs", pack.id, "saves", world))
        .find((path) => existsSync(path));
    const here = existsSync(saves)
        ? readdirSync(saves, { withFileTypes: true })
              .filter((e) => e.isDirectory())
              .map((e) => e.name)
        : [];
    const makeSaves = existsSync(saves) ? "" : `mkdir "${saves}" && `;
    throw new BastionError(`This checkout has no world "${world}" in ${saves}`, {
        hint: elsewhere
            ? `another checkout has it; close the game there, then: ${makeSaves}cp -r "${elsewhere}" "${saves}"`
            : here.length > 0
              ? `worlds here: ${here.join(", ")}`
              : `there are none yet; make one in the game, or with \`task world:pregen PACK=${pack.id} -- <name>\``,
        docs: `${DOCS}#pandora-world-missing`,
    });
}

export function link(pack: Pack, deps: Pick<Deps, "pandora" | "checkout" | "log">): LinkResult {
    const { pandora, checkout } = deps;
    const result = linkInstance({ pandora, pack, lock: readLock(pack.dir), checkout });
    deps.log(`Pandora instance ${result.name} ${result.change}: ${result.dir}`);
    return result;
}

/** Fetches the mods, updates the instance and starts it. */
export async function play(pack: Pack, options: PlayOptions, deps: Deps): Promise<void> {
    if (options.world !== undefined) assertWorld(pack, options.world, deps.checkout);
    const launcher = await askLauncher(deps);
    // Everything that can fail does so before a large download.
    if (launcher.kind === "missing") throw launcherMissing(launcher.reason, deps.env);
    const wanted = Object.entries(options).map(([name, value]) => [`--${name}`, value] as const);
    if (wanted.length > 0) {
        requireLauncher(launcher, wanted.map(([name]) => name).join(" and "), deps.env);
    }
    await assertGameStopped(deps.pandora, pack, async () => launcher);

    const fetched = await deps.pakku(["fetch"], { cwd: pack.dir, inherit: true });
    if (fetched.code !== 0) {
        throw new BastionError(`pakku fetch failed (exit ${fetched.code})`, {
            hint: "see the Pakku output above; check your connection and retry",
            docs: `${DOCS}#pakku-fetch`,
        });
    }
    const { name, change } = link(pack, deps);
    if (change !== "unchanged") await deps.wait(RELOAD_MS);
    const seen = launcher.kind === "ok" ? await askLauncher(deps) : undefined;
    if (seen?.kind === "ok" && !seen.status.has(name)) {
        throw new BastionError(`PandoraLauncher does not see the instance ${name}`, {
            hint: `it was made in ${deps.pandora}; set PANDORA_DIR to the launcher's own data folder`,
            docs: `${DOCS}#pandora-instance-not-seen`,
        });
    }

    let started;
    try {
        started = await deps.start(
            launcherBin(deps.env),
            ["--run-instance", name, ...wanted.map(([option, value]) => `${option}=${value}`)],
            { env: deps.env, settleMs: SETTLE_MS },
        );
    } catch (e) {
        throw launcherMissing((e as Error).message, deps.env);
    }
    if (!started.running && started.code !== 0) {
        const reason = started.stderr
            .split(/\r?\n/)
            .filter((l) => l.trim() !== "" && !l.startsWith("Connecting to existing local socket"))
            .join("\n    ");
        throw new BastionError(
            `PandoraLauncher stopped with exit code ${started.code}${reason ? `: ${reason}` : ""}`,
            {
                hint: `read ${join(deps.pandora, "launcher.log")}`,
                docs: `${DOCS}#pandora-start-failed`,
            },
        );
    }
    deps.log(
        started.running
            ? "PandoraLauncher started; it keeps running after this task ends."
            : "Asked the open PandoraLauncher to start the game.",
    );
}

/** Stops the game of this checkout and waits until its mods/ is back. */
export async function stop(pack: Pack, deps: Omit<Deps, "pakku" | "start">): Promise<void> {
    const name = findInstance(deps.pandora, pack.dir);
    if (name === undefined) {
        deps.log("No Pandora instance is linked to this checkout, so no game is running.");
        return;
    }
    const status = async () =>
        requireLauncher(await askLauncher(deps), "pandora:stop", deps.env).get(name) ?? "stopped";
    const failed = (message: string, hint: string) =>
        new BastionError(message, { hint, docs: `${DOCS}#pandora-stop-failed` });

    const before = await status();
    if (before === "stopped") {
        // Mods still moved: a game may be running that a closed launcher cannot stop.
        await assertGameStopped(deps.pandora, pack, async () => ({ kind: "silent", reason: "" }));
        deps.log(`${name} is not running.`);
        return;
    }
    if (before === "launching") {
        throw failed(`${name} is still launching`, "wait until the game has started and retry");
    }
    if (before === "running") {
        const r = await deps.run(launcherBin(deps.env), ["kill", name], { env: deps.env });
        if (r.code !== 0) {
            throw failed(
                `Pandora cannot stop ${name}: ${r.stderr.trim() || `exit code ${r.code}`}`,
                "close the game yourself",
            );
        }
    }
    for (let waited = 0; waited < STOP_MS; waited += POLL_MS) {
        await deps.wait(POLL_MS);
        if (!modsMoved(instancePath(deps.pandora, name)) && (await status()) === "stopped") {
            deps.log(`${name} stopped.`);
            return;
        }
    }
    throw failed(
        `${name} has not stopped after ${STOP_MS / 1000} seconds`,
        "close the game yourself, then check the instance in Pandora",
    );
}

/** Lists the instances of checkouts that are gone, and deletes them with `--yes`. */
export async function prune(
    argv: string[],
    deps: Pick<Deps, "env" | "pandora" | "run" | "log">,
): Promise<void> {
    if (argv.some((a) => a !== "--yes")) {
        throw usage(`Unexpected ${argv.join(" ")}`, "usage: task pandora:prune [-- --yes]");
    }
    const orphans = orphanedInstances(deps.pandora);
    if (orphans.length === 0) {
        deps.log("No instance belongs to a checkout that is gone.");
        return;
    }
    const launcher = await askLauncher(deps);
    let deletable = 0;
    for (const { name, target } of orphans) {
        const status = (launcher.kind === "ok" && launcher.status.get(name)) || "stopped";
        if (status !== "stopped") {
            deps.log(`${name}: kept, it is ${status}`);
            continue;
        }
        deletable++;
        if (argv.length > 0) removeInstance(deps.pandora, name);
        deps.log(`${name}: ${argv.length > 0 ? "deleted" : "would be deleted"} (was ${target})`);
    }
    if (argv.length === 0 && deletable > 0) {
        deps.log("Nothing was deleted; run `task pandora:prune -- --yes` to delete.");
    }
}

if (import.meta.main) {
    main(async () => {
        const [mode, ...argv] = process.argv.slice(2);
        const base = { env: process.env, pandora: pandoraDir(), run, wait: setTimeout };
        const log = (line: string) => console.log(line);
        if (mode === "prune") return prune(argv, { ...base, log });
        const root = repoRoot();
        const pack = selectedPack(root);
        const deps = { ...base, log, checkout: await readCheckout(root) };
        if (mode === "link") link(pack, deps);
        else if (mode === "stop") await stop(pack, deps);
        else if (mode === "play") {
            await play(pack, parsePlayArgs(argv), { ...deps, pakku, start: startDetached });
        } else throw new Error(`unknown mode "${mode ?? ""}"; use link, play, stop or prune`);
    });
}
