import assert from "node:assert/strict";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Checkout } from "./checkout.ts";
import { BastionError } from "./errors.ts";
import {
    findInstance,
    linkInstance,
    orphanedInstances,
    pandoraDir,
    removeInstance,
} from "./instances.ts";
import type { PakkuLock } from "./lock.ts";

const checkout: Checkout = { worktree: false, label: "main", others: [] };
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
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).change, "created");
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
    linkInstance({ pandora, pack, lock, checkout });
    const before = lstatSync(join(instance, "info_v1.json")).mtimeMs;
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).change, "unchanged");
    assert.equal(lstatSync(join(instance, "info_v1.json")).mtimeMs, before);
});

test("a loader bump updates the versions and keeps the user's fields", () => {
    linkInstance({ pandora, pack, lock, checkout });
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
    assert.equal(linkInstance({ pandora, pack, lock: bumped, checkout }).change, "updated");
    assert.deepEqual(info(), {
        minecraft_version: "1.21.1",
        loader: "neoforge",
        preferred_loader_version: "21.1.999",
        disable_file_syncing: false,
        memory: { enabled: true, min: 512, max: 6144 },
    });
});

test("a missing link is added to an existing instance", () => {
    linkInstance({ pandora, pack, lock, checkout });
    unlinkSync(join(instance, ".minecraft"));
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).change, "updated");
    assert.equal(realpathSync(join(instance, ".minecraft")), realpathSync(pack.dir));
});

test("an unreadable info_v1.json is not overwritten", () => {
    linkInstance({ pandora, pack, lock, checkout });
    writeFileSync(join(instance, "info_v1.json"), "{nope");
    assert.throws(
        () => linkInstance({ pandora, pack, lock, checkout }),
        anchor("pandora-instance-unreadable"),
    );
    assert.equal(readFileSync(join(instance, "info_v1.json"), "utf8"), "{nope");
});

/** Another checkout of the same repository, with its own copy of the pack. */
function worktree(label: string, main?: string) {
    const base = join(root, label);
    const dir = join(base, "packs", "my-pack");
    mkdirSync(dir, { recursive: true });
    return {
        base,
        pack: { id: "my-pack", dir },
        checkout: { worktree: true, label, main, others: [] } satisfies Checkout,
    };
}
const linkOf = (name: string) => realpathSync(join(pandora, "instances", name, ".minecraft"));
const names = () => readdirSync(join(pandora, "instances")).sort();

test("every checkout gets its own instance, named after its branch", () => {
    const a = worktree("add-create");
    const b = worktree("fix-config");
    assert.equal(linkInstance({ pandora, lock, ...a }).name, "my-pack-dev-add-create");
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).name, "my-pack-dev");
    assert.equal(linkInstance({ pandora, lock, ...b }).name, "my-pack-dev-fix-config");
    assert.equal(linkOf("my-pack-dev-add-create"), realpathSync(a.pack.dir));
    assert.equal(linkOf("my-pack-dev"), realpathSync(pack.dir));
});

test("the link identifies the instance: renames and other branches keep it", () => {
    const a = worktree("add-create");
    linkInstance({ pandora, lock, ...a });
    renameSync(
        join(pandora, "instances", "my-pack-dev-add-create"),
        join(pandora, "instances", "Testing Create"),
    );
    const again = linkInstance({
        pandora,
        lock,
        pack: a.pack,
        checkout: { ...a.checkout, label: "other-branch" },
    });
    assert.deepEqual([again.name, again.change], ["Testing Create", "unchanged"]);
    assert.equal(findInstance(pandora, a.pack.dir), "Testing Create");
    assert.deepEqual(names(), ["Testing Create"]);
});

test("a name in use by another checkout is left alone", () => {
    const a = worktree("main");
    // A worktree that took the plain name, as before every worktree had its own instance.
    linkInstance({ pandora, lock, pack: a.pack, checkout });
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).name, "my-pack-dev-main");
    const b = worktree("b");
    const same = { ...b.checkout, label: "main" };
    assert.equal(
        linkInstance({ pandora, lock, pack: b.pack, checkout: same }).name,
        "my-pack-dev-main-2",
    );
    assert.equal(linkOf("my-pack-dev"), realpathSync(a.pack.dir));
});

test("a real .minecraft folder and a foreign link are never touched", () => {
    mkdirSync(join(instance, ".minecraft", "saves"), { recursive: true });
    const foreign = join(pandora, "instances", "my-pack-dev-main");
    mkdirSync(foreign);
    symlinkSync(join(root, "gone"), join(foreign, ".minecraft"), "junction");
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).name, "my-pack-dev-main-2");
    assert.ok(existsSync(join(instance, ".minecraft", "saves")));
    assert.ok(!existsSync(join(instance, "info_v1.json")));
    assert.ok(lstatSync(join(foreign, ".minecraft")).isSymbolicLink());
});

test("an instance whose checkout is gone is taken over with its settings", () => {
    const a = worktree("old");
    linkInstance({ pandora, lock, pack: a.pack, checkout });
    writeFileSync(
        join(instance, "info_v1.json"),
        JSON.stringify({ ...info(), memory: { max: 1 } }),
    );
    rmSync(a.base, { recursive: true });
    const r = linkInstance({ pandora, pack, lock, checkout });
    assert.deepEqual([r.name, r.change], ["my-pack-dev", "updated"]);
    assert.equal(linkOf("my-pack-dev"), realpathSync(pack.dir));
    assert.deepEqual((info() as { memory: unknown }).memory, { max: 1 });
});

test("an orphan with moved mods is not taken over: Pandora would move them into the pack", () => {
    const a = worktree("old");
    linkInstance({ pandora, lock, pack: a.pack, checkout });
    mkdirSync(join(instance, "original_mods"));
    rmSync(a.base, { recursive: true });
    assert.equal(linkInstance({ pandora, pack, lock, checkout }).name, "my-pack-dev-main");
});

test("a worktree starts with the settings of the main checkout's instance", () => {
    const main = resolve(pack.dir, "..", "..");
    linkInstance({ pandora, pack, lock, checkout });
    writeFileSync(
        join(instance, "info_v1.json"),
        JSON.stringify({ ...info(), memory: { max: 1 }, preferred_loader_version: "1" }),
    );
    const { dir } = linkInstance({ pandora, lock, ...worktree("a", main) });
    const own = JSON.parse(readFileSync(join(dir, "info_v1.json"), "utf8"));
    assert.deepEqual(own.memory, { max: 1 });
    assert.equal(own.preferred_loader_version, "21.1.264");
});

test("only instances of deleted checkouts are orphans, and removing one spares the packs", () => {
    const gone = worktree("gone");
    const branch = worktree("other-branch");
    linkInstance({ pandora, pack, lock, checkout });
    linkInstance({ pandora, lock, ...gone });
    linkInstance({ pandora, lock, ...branch });
    assert.deepEqual(orphanedInstances(pandora), []);
    rmSync(gone.base, { recursive: true });
    // The checkout is still there, on a branch without this pack.
    rmSync(branch.pack.dir, { recursive: true });
    assert.deepEqual(
        orphanedInstances(pandora).map((o) => o.name),
        ["my-pack-dev-gone"],
    );
    removeInstance(pandora, "my-pack-dev-gone");
    assert.deepEqual(names(), ["my-pack-dev", "my-pack-dev-other-branch"]);
    removeInstance(pandora, "my-pack-dev");
    assert.ok(existsSync(join(pack.dir, "pakku-lock.json")));
});

test("no data folder means no instance", () => {
    assert.equal(findInstance(join(root, "none"), pack.dir), undefined);
    assert.deepEqual(orphanedInstances(join(root, "none")), []);
});
