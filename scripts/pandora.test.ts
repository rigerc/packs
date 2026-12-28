import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./lib/errors.ts";
import type { RunResult } from "./lib/exec.ts";
import type { Status } from "./lib/launcher.ts";
import { link, parsePlayArgs, play, prune, stop, type Deps } from "./pandora.ts";

const lock = {
    target: "modrinth",
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "21.1.264" },
    projects: [],
};

let root: string;
let pandora: string;
let pack: { id: string; dir: string };
let instance: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pandora-test-"));
    pandora = join(root, "data dir", "PandoraLauncher");
    pack = { id: "my-pack", dir: join(root, "repo", "packs", "my-pack") };
    instance = join(pandora, "instances", "my-pack-dev");
    mkdirSync(pack.dir, { recursive: true });
    writeFileSync(join(pack.dir, "pakku-lock.json"), JSON.stringify(lock));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const fails =
    (anchor: string, text = /./) =>
    (e: unknown) =>
        e instanceof BastionError &&
        e.docs === `docs/troubleshooting.md#${anchor}` &&
        text.test(`${e.message}\n${e.hint}`);

const OLD: RunResult = { code: 2, stdout: "", stderr: "error: unexpected argument 'list' found" };
const list = (status: Status, name = "my-pack-dev"): RunResult => ({
    code: 0,
    stdout: JSON.stringify([{ name, status }]),
    stderr: "",
});

/** `answers` are the replies to `list`, the last one repeating. */
function deps(calls: string[], answers: RunResult[] = [OLD], over: Partial<Deps> = {}): Deps {
    const queue = [...answers];
    return {
        env: {},
        pandora,
        checkout: { worktree: false, others: [] },
        pakku: async (a) => (calls.push(a.join(" ")), { code: 0, stdout: "", stderr: "" }),
        run: async (_cmd, args) => {
            calls.push(args.join(" "));
            if (args[0] !== "list") return { code: 0, stdout: "", stderr: "" };
            return queue.length > 1 ? queue.shift()! : queue[0]!;
        },
        start: async (cmd, args) => (
            calls.push([cmd, ...args].join(" ")),
            { pid: 1, running: true, code: 0, stderr: "" }
        ),
        wait: async () => calls.push("wait"),
        log: () => {},
        ...over,
    };
}

test("play options are checked", () => {
    assert.deepEqual({ ...parsePlayArgs([]) }, {});
    assert.deepEqual(
        { ...parsePlayArgs(["--world", "New World", "--account", "Steve"]) },
        { world: "New World", account: "Steve" },
    );
    for (const bad of [
        ["my-world"],
        ["--realm", "1"],
        ["--world"],
        ["--server", ""],
        ["--world", "a", "--server", "b"],
        ["--world", "../x"],
        ["--world", ".."],
    ]) {
        assert.throws(() => parsePlayArgs(bad), fails("pandora-usage"), bad.join(" "));
    }
});

test("plain play works with a launcher that has no commands", async () => {
    const calls: string[] = [];
    await play(pack, {}, deps(calls));
    assert.deepEqual(calls, [
        "list --json",
        "fetch",
        "wait",
        "pandora_launcher --run-instance my-pack-dev",
    ]);
    calls.length = 0;
    await play(pack, {}, deps(calls, [OLD], { env: { PANDORA_BIN: "/opt/p l" } }));
    assert.deepEqual(calls, ["list --json", "fetch", "/opt/p l --run-instance my-pack-dev"]);
});

test("play passes the options on, after checking them against the launcher", async () => {
    mkdirSync(join(pack.dir, "saves", "New World"), { recursive: true });
    const calls: string[] = [];
    await play(
        pack,
        { world: "New World", account: "Steve" },
        deps(calls, [list("stopped", "other"), list("stopped")]),
    );
    assert.equal(
        calls.at(-1),
        "pandora_launcher --run-instance my-pack-dev --world=New World --account=Steve",
    );
    calls.length = 0;
    await assert.rejects(
        play(pack, { server: "localhost" }, deps(calls)),
        fails("pandora-too-old", /--server/),
    );
    assert.deepEqual(calls, ["list --json"]);
});

test("a missing world is reported before anything runs, with where it is", async () => {
    const calls: string[] = [];
    const run = (others: string[] = []) =>
        play(pack, { world: "w" }, deps(calls, [OLD], { checkout: { worktree: true, others } }));
    await assert.rejects(run(), fails("pandora-world-missing", /world:pregen/));
    mkdirSync(join(pack.dir, "saves", "mine"), { recursive: true });
    await assert.rejects(run(), fails("pandora-world-missing", /worlds here: mine/));
    const other = join(root, "other");
    mkdirSync(join(other, "packs", "my-pack", "saves", "w"), { recursive: true });
    await assert.rejects(run([other]), fails("pandora-world-missing", /cp -r ".*other.*w"/));
    assert.deepEqual(calls, []);
});

test("play refuses to fetch while the game runs", async () => {
    link(pack, deps([]));
    const calls: string[] = [];
    await assert.rejects(
        play(pack, {}, deps(calls, [list("launching")])),
        fails("pandora-game-running"),
    );
    mkdirSync(join(instance, "original_mods"));
    await assert.rejects(play(pack, {}, deps(calls)), fails("pandora-game-running"));
    assert.deepEqual(calls, ["list --json", "list --json"]);
});

test("play stops when the launcher uses another data folder", async () => {
    const calls: string[] = [];
    await assert.rejects(
        play(pack, {}, deps(calls, [list("stopped", "other")])),
        fails("pandora-instance-not-seen", /PANDORA_DIR/),
    );
    assert.ok(!calls.some((c) => c.includes("--run-instance")));
});

test("play reports a launcher that is missing or fails to start", async () => {
    const calls: string[] = [];
    const run = async () => Promise.reject(new Error("not found"));
    await assert.rejects(play(pack, {}, deps(calls, [OLD], { run })), fails("pandora-not-found"));
    assert.deepEqual(calls, []);
    const exits = (code: number, stderr: string) =>
        deps([], [OLD], { start: async () => ({ pid: 1, running: false, code, stderr }) });
    await assert.rejects(
        play(pack, {}, exits(1, 'Connecting to existing local socket: "/x"\nNo such account\n')),
        (e) =>
            fails("pandora-start-failed")(e) &&
            (e as Error).message === "PandoraLauncher stopped with exit code 1: No such account",
    );
    // An exit code of 0 means an open launcher took over.
    await play(pack, {}, exits(0, ""));
});

test("stop kills the game of this checkout and waits for its mods", async () => {
    link(pack, deps([]));
    const moved = join(instance, "original_mods");
    mkdirSync(moved);
    const calls: string[] = [];
    let waits = 0;
    await stop(
        pack,
        deps(calls, [list("running"), list("stopping"), list("stopped")], {
            wait: async () => {
                if (++waits === 2) rmSync(moved, { recursive: true });
            },
        }),
    );
    assert.deepEqual(calls, ["list --json", "kill my-pack-dev", "list --json", "list --json"]);
    assert.equal(waits, 3);
});

test("stop is fine without a game or an instance", async () => {
    const calls: string[] = [];
    await stop(pack, deps(calls));
    assert.deepEqual(calls, []);
    link(pack, deps([]));
    await stop(pack, deps(calls, [list("stopped")]));
    assert.deepEqual(calls, ["list --json"]);
});

test("stop reports what it cannot do", async () => {
    link(pack, deps([]));
    const attempt = (answers: RunResult[], over?: Partial<Deps>) =>
        stop(pack, deps([], answers, over));
    await assert.rejects(attempt([OLD]), fails("pandora-too-old"));
    await assert.rejects(attempt([list("launching")]), fails("pandora-stop-failed", /launching/));
    await assert.rejects(attempt([list("running")]), fails("pandora-stop-failed", /30 seconds/));
    const run = async (_: string, args: string[]) =>
        args[0] === "kill" ? { code: 1, stdout: "", stderr: "isn't running\n" } : list("running");
    await assert.rejects(attempt([], { run }), fails("pandora-stop-failed", /isn't running/));
    // A closed launcher says "stopped", also while a game is still open.
    mkdirSync(join(instance, "original_mods"));
    await assert.rejects(attempt([list("stopped")]), fails("pandora-game-running"));
});

test("prune shows the orphans first, and deletes them only with --yes", async () => {
    link(pack, deps([]));
    for (const name of ["my-pack-dev-old", "my-pack-dev-busy"]) {
        const dir = join(pandora, "instances", name);
        mkdirSync(dir);
        symlinkSync(join(root, "gone", "packs", "my-pack"), join(dir, ".minecraft"), "junction");
    }
    const lines: string[] = [];
    const d = deps([], [list("running", "my-pack-dev-busy")], { log: (l) => lines.push(l) });
    const old = join(pandora, "instances", "my-pack-dev-old");
    await prune([], d);
    assert.ok(existsSync(old));
    assert.match(lines.join("\n"), /my-pack-dev-old: would be deleted[^]*--yes/);
    await prune(["--yes"], d);
    assert.ok(!existsSync(old));
    assert.ok(existsSync(instance));
    assert.match(lines.at(-2)!, /my-pack-dev-busy: kept, it is running/);
    await assert.rejects(prune(["--all"], d), fails("pandora-usage"));
});
