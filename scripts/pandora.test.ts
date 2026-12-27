import assert from "node:assert/strict";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./lib/errors.ts";
import type { PakkuLock } from "./lib/lock.ts";
import { assertGameStopped, linkInstance, pandoraDir, play, type PlayDeps } from "./pandora.ts";

const lock: PakkuLock = {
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
    const base = join(root, "Engineer's Tea and more");
    pandora = join(base, "data dir", "PandoraLauncher");
    pack = { id: "my-pack", dir: join(base, "packs", "my-pack") };
    instance = join(pandora, "instances", "my-pack-dev");
    mkdirSync(pack.dir, { recursive: true });
    writeFileSync(join(pack.dir, "pakku-lock.json"), JSON.stringify(lock));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const info = () => JSON.parse(readFileSync(join(instance, "info_v1.json"), "utf8")) as object;
const anchor = (a: string) => (e: unknown) =>
    e instanceof BastionError && e.docs === `docs/troubleshooting.md#${a}`;

test("data folder: PANDORA_DIR, else the platform default", () => {
    const home = resolve("/home/a");
    assert.equal(pandoraDir({ PANDORA_DIR: "/p" }, "linux", home), resolve("/p"));
    const share = join(home, ".local", "share", "PandoraLauncher");
    assert.equal(pandoraDir({}, "linux", home), share);
    assert.equal(pandoraDir({ XDG_DATA_HOME: "relative" }, "linux", home), share);
    const xdg = resolve("/x");
    assert.equal(pandoraDir({ XDG_DATA_HOME: xdg }, "linux", home), join(xdg, "PandoraLauncher"));
    assert.equal(
        pandoraDir({}, "darwin", home),
        join(home, "Library", "Application Support", "PandoraLauncher"),
    );
    assert.equal(pandoraDir({ APPDATA: xdg }, "win32", home), join(xdg, "PandoraLauncher"));
});

test("a new instance is linked to the pack, with file syncing off and ZGC with 8 GB", () => {
    assert.equal(linkInstance({ pandora, pack, lock }).change, "created");
    assert.deepEqual(info(), {
        minecraft_version: "1.21.1",
        loader: "neoforge",
        preferred_loader_version: "21.1.264",
        disable_file_syncing: true,
        memory: { enabled: true, min: 512, max: 8192 },
        jvm_flags: { enabled: true, flags: "-XX:+UseZGC -XX:+ZGenerational" },
    });
    assert.ok(lstatSync(join(instance, ".minecraft")).isSymbolicLink());
    assert.equal(realpathSync(join(instance, ".minecraft")), realpathSync(pack.dir));
    // Nothing temporary is left behind.
    assert.deepEqual(readdirSync(join(pandora, "instances")), ["my-pack-dev"]);
});

test("running again changes nothing", () => {
    linkInstance({ pandora, pack, lock });
    const before = lstatSync(join(instance, "info_v1.json")).mtimeMs;
    assert.equal(linkInstance({ pandora, pack, lock }).change, "unchanged");
    assert.equal(lstatSync(join(instance, "info_v1.json")).mtimeMs, before);
});

test("a loader bump updates the versions and keeps the user's fields", () => {
    linkInstance({ pandora, pack, lock });
    writeFileSync(
        join(instance, "info_v1.json"),
        JSON.stringify({
            ...info(),
            disable_file_syncing: false,
            memory: { enabled: true, min: 512, max: 6144 },
            jvm_flags: undefined,
        }),
    );
    const bumped = { ...lock, loaders: { neoforge: "21.1.999" } };
    assert.equal(linkInstance({ pandora, pack, lock: bumped }).change, "updated");
    assert.deepEqual(info(), {
        minecraft_version: "1.21.1",
        loader: "neoforge",
        preferred_loader_version: "21.1.999",
        disable_file_syncing: false,
        memory: { enabled: true, min: 512, max: 6144 },
    });
});

test("a missing link is added to an existing instance", () => {
    linkInstance({ pandora, pack, lock });
    unlinkSync(join(instance, ".minecraft"));
    assert.equal(linkInstance({ pandora, pack, lock }).change, "updated");
    assert.equal(realpathSync(join(instance, ".minecraft")), realpathSync(pack.dir));
});

test("a real .minecraft folder is refused and left alone", () => {
    mkdirSync(join(instance, ".minecraft", "saves"), { recursive: true });
    assert.throws(() => linkInstance({ pandora, pack, lock }), anchor("pandora-link-conflict"));
    assert.ok(existsSync(join(instance, ".minecraft", "saves")));
    assert.ok(!existsSync(join(instance, "info_v1.json")));
});

test("a link to another folder, or to nothing, is refused and kept", () => {
    mkdirSync(instance, { recursive: true });
    const other = join(root, "other");
    mkdirSync(other);
    for (const target of [other, join(root, "gone")]) {
        symlinkSync(target, join(instance, ".minecraft"), "junction");
        assert.throws(() => linkInstance({ pandora, pack, lock }), anchor("pandora-link-conflict"));
        assert.ok(lstatSync(join(instance, ".minecraft")).isSymbolicLink());
        unlinkSync(join(instance, ".minecraft"));
    }
});

test("an unreadable info_v1.json is not overwritten", () => {
    linkInstance({ pandora, pack, lock });
    writeFileSync(join(instance, "info_v1.json"), "{nope");
    assert.throws(() => linkInstance({ pandora, pack, lock }), anchor("pandora-link-conflict"));
    assert.equal(readFileSync(join(instance, "info_v1.json"), "utf8"), "{nope");
});

test("moved mods stop every change", () => {
    assertGameStopped(pandora, pack.id);
    mkdirSync(join(instance, "original_mods"), { recursive: true });
    assert.throws(() => assertGameStopped(pandora, pack.id), anchor("pandora-game-running"));
});

function deps(over: Partial<PlayDeps> = {}, calls: string[] = []): PlayDeps {
    return {
        env: {},
        pandora,
        pakku: async (a) => (calls.push(a.join(" ")), { code: 0, stdout: "", stderr: "" }),
        start: async (cmd, args) => (
            calls.push(`${cmd} ${args.join(" ")}`),
            { pid: 1, running: true, code: 0 }
        ),
        wait: async () => calls.push("wait"),
        log: () => {},
        ...over,
    };
}

test("play fetches, links, then starts the instance", async () => {
    const calls: string[] = [];
    await play(pack, deps({}, calls));
    assert.deepEqual(calls, ["fetch", "wait", "pandora_launcher --run-instance my-pack-dev"]);
    calls.length = 0;
    await play(pack, deps({ env: { PANDORA_BIN: "/opt/p l" } }, calls));
    assert.deepEqual(calls, ["fetch", "/opt/p l --run-instance my-pack-dev"]);
});

test("play refuses to fetch while the mods are moved", async () => {
    mkdirSync(join(instance, "original_mods"), { recursive: true });
    const calls: string[] = [];
    await assert.rejects(play(pack, deps({}, calls)), anchor("pandora-game-running"));
    assert.deepEqual(calls, []);
});

test("play reports a launcher that is missing or fails to start", async () => {
    await assert.rejects(
        play(pack, deps({ start: async () => Promise.reject(new Error("not found")) })),
        anchor("pandora-not-found"),
    );
    await assert.rejects(
        play(pack, deps({ start: async () => ({ pid: 1, running: false, code: 101 }) })),
        anchor("pandora-start-failed"),
    );
    // An exit code of 0 means an open launcher took over.
    await play(pack, deps({ start: async () => ({ pid: 1, running: false, code: 0 }) }));
});
