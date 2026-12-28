import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./errors.ts";
import { linkInstance } from "./instances.ts";
import { askLauncher, assertGameStopped, requireLauncher, type Launcher } from "./launcher.ts";

const ask = (code: number, stdout: string, stderr = "") =>
    askLauncher({ env: {}, run: async () => ({ code, stdout, stderr }) });

test("askLauncher reads the status of every instance", async () => {
    const calls: string[] = [];
    const r = await askLauncher({
        env: { PANDORA_BIN: "/opt/p l" },
        run: async (cmd, args) => {
            calls.push([cmd, ...args].join(" "));
            const instances = [
                { name: "a", minecraft_version: "1.21.1", loader: "neoforge", status: "running" },
                { name: "b", minecraft_version: "1.21.1", loader: "neoforge", status: "stopped" },
            ];
            return { code: 0, stdout: JSON.stringify(instances), stderr: "" };
        },
    });
    assert.deepEqual(calls, ["/opt/p l list --json"]);
    assert.deepEqual(r, {
        kind: "ok",
        status: new Map([
            ["a", "running"],
            ["b", "stopped"],
        ]),
    });
});

test("askLauncher tells an old build, no answer and no launcher apart", async () => {
    assert.deepEqual(await ask(2, "", "error: unexpected argument 'list' found"), { kind: "old" });
    assert.deepEqual(await ask(1, "", "The running launcher didn't reply\n"), {
        kind: "silent",
        reason: "The running launcher didn't reply",
    });
    for (const bad of ["", "{}", "[null]", '[{"name":"a","status":"new"}]']) {
        assert.equal((await ask(0, bad)).kind, "silent", bad);
    }
    const missing = await askLauncher({
        env: { PANDORA_BIN: "bastion-no-such-program" },
        run: async () => Promise.reject(new Error("not found")),
    });
    assert.deepEqual(missing, { kind: "missing", reason: "not found" });
});

const anchor = (a: string) => (e: unknown) =>
    e instanceof BastionError && e.docs === `docs/troubleshooting.md#${a}`;

test("requireLauncher explains why a feature is unavailable", () => {
    const need = (l: Launcher) => () => requireLauncher(l, "--world", {});
    assert.throws(need({ kind: "old" }), anchor("pandora-too-old"));
    assert.throws(need({ kind: "silent", reason: "x" }), anchor("pandora-too-old"));
    assert.throws(need({ kind: "missing", reason: "x" }), anchor("pandora-not-found"));
});

let root: string;
let pack: { id: string; dir: string };
let pandora: string;
let instance: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "bastion-launcher-"));
    pandora = join(root, "PandoraLauncher");
    pack = { id: "p", dir: join(root, "packs", "p") };
    mkdirSync(pack.dir, { recursive: true });
    const lock = {
        target: "modrinth",
        mc_versions: ["1.21.1"],
        loaders: { neoforge: "21.1.264" },
        projects: [],
    };
    const checkout = { worktree: false, others: [] };
    instance = linkInstance({ pandora, pack, lock, checkout }).dir;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const says = (status: "stopped" | "launching" | "running" | "stopping") => async () =>
    ({ kind: "ok", status: new Map([["p-dev", status]]) }) as Launcher;

test("a game that is starting, running or stopping blocks mod changes", async () => {
    await assertGameStopped(pandora, pack, says("stopped"));
    await assertGameStopped(pandora, pack, async () => ({ kind: "old" }));
    for (const status of ["launching", "running", "stopping"] as const) {
        await assert.rejects(assertGameStopped(pandora, pack, says(status)), {
            message: `p-dev is ${status} in Pandora, so mod changes would be lost`,
        });
    }
});

test("moved mods block even when the launcher says stopped", async () => {
    mkdirSync(join(instance, "original_mods"));
    await assert.rejects(
        assertGameStopped(pandora, pack, says("stopped")),
        anchor("pandora-game-running"),
    );
    await assert.rejects(
        assertGameStopped(pandora, pack, async () => ({ kind: "missing", reason: "" })),
        anchor("pandora-game-running"),
    );
});

test("a game of another checkout does not block, and the launcher is not even asked", async () => {
    const other = { id: "p", dir: join(root, "wt", "packs", "p") };
    mkdirSync(other.dir, { recursive: true });
    writeFileSync(join(other.dir, "x"), "");
    await assertGameStopped(pandora, other, async () => assert.fail("asked"));
});
