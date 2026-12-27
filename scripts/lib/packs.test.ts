import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./errors.ts";
import { changedPacks, listPacks, resolvePack, selectedPack, stripPackPrefix } from "./packs.ts";

let root: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "packs-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(rel: string, text = "{}") {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
}
const pack = (id: string) => put(`packs/${id}/pakku.json`);
const anchor = (name: string) => (e: unknown) =>
    e instanceof BastionError && (e.docs ?? "").endsWith(`#${name}`);

test("listPacks lists folders with a pakku.json and a valid ID", () => {
    pack("tea");
    pack("coffee-2");
    pack(".new-tmp");
    pack("Bad_Name");
    put("packs/empty/readme.txt");
    assert.deepEqual(listPacks(root), ["coffee-2", "tea"]);
});

test("the only pack is selected without PACK", () => {
    pack("tea");
    assert.deepEqual(resolvePack({ root, cwd: root }), {
        id: "tea",
        dir: join(root, "packs", "tea"),
    });
});

test("with several packs: PACK, else the pack folder of cwd, else an error", () => {
    pack("tea");
    pack("coffee");
    mkdirSync(join(root, "packs/coffee/config"));
    const cwd = join(root, "packs/coffee/config");
    assert.equal(resolvePack({ root, cwd }).id, "coffee");
    assert.equal(resolvePack({ root, cwd, pack: "tea" }).id, "tea");
    for (const elsewhere of [root, join(root, "packs"), tmpdir()]) {
        assert.throws(() => resolvePack({ root, cwd: elsewhere }), anchor("pack-not-selected"));
    }
});

test("unknown and invalid IDs are rejected", () => {
    pack("tea");
    assert.throws(() => resolvePack({ root, pack: "nope" }), anchor("pack-not-found"));
    for (const bad of ["../tea", "Tea", "tea/x", "-tea", "."]) {
        assert.throws(() => resolvePack({ root, pack: bad }), anchor("pack-id-invalid"), bad);
    }
});

test("no packs at all", () => {
    assert.throws(() => resolvePack({ root, cwd: root }), anchor("pack-not-found"));
});

test("TASK_PACK wins over an exported PACK", () => {
    pack("tea");
    pack("coffee");
    assert.equal(selectedPack(root, { PACK: "tea", TASK_PACK: "coffee" }).id, "coffee");
    assert.equal(selectedPack(root, { PACK: "tea", TASK_PACK: "" }).id, "tea");
    assert.equal(selectedPack(root, { PACK_CWD: join(root, "packs/coffee") }).id, "coffee");
});

test("stripPackPrefix takes this pack's tag and refuses another's", () => {
    assert.equal(stripPackPrefix("tea", "tea/1.2.0"), "1.2.0");
    assert.equal(stripPackPrefix("tea", "1.2.0"), "1.2.0");
    assert.throws(() => stripPackPrefix("tea", "coffee/1.2.0"), anchor("invalid-version"));
});

const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function repo() {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("config", "commit.gpgsign", "false");
    pack("tea");
    pack("coffee");
    put("scripts/a.ts", "a");
    put("docs/a.md", "a");
    git("add", ".");
    git("commit", "-qm", "init");
}

test("changedPacks lists only the packs that differ from the base", async () => {
    repo();
    assert.deepEqual(await changedPacks(root, "HEAD"), []);
    put("docs/a.md", "b");
    assert.deepEqual(await changedPacks(root, "HEAD"), []);
    put("packs/tea/pakku.json", '{"a":1}');
    assert.deepEqual(await changedPacks(root, "HEAD"), ["tea"]);
});

test("changedPacks selects every pack when shared files changed", async () => {
    repo();
    for (const shared of ["scripts/a.ts", "Taskfile.yml", "mise.toml", ".github/x.yml"]) {
        put(shared, "changed");
        git("add", ".");
        git("commit", "-qm", shared);
        assert.deepEqual(await changedPacks(root, "HEAD~1"), ["coffee", "tea"], shared);
    }
});

test("changedPacks ignores what only the base branch changed", async () => {
    repo();
    git("switch", "-qc", "feature");
    put("packs/tea/x.txt", "x");
    git("add", ".");
    git("commit", "-qm", "tea");
    git("switch", "-q", "main");
    put("scripts/a.ts", "main moved");
    git("commit", "-qam", "main");
    git("switch", "-q", "feature");
    assert.deepEqual(await changedPacks(root, "main"), ["tea"]);
});

test("changedPacks reports an unknown base", async () => {
    repo();
    await assert.rejects(changedPacks(root, "no-such-ref"), anchor("packs-changed-failed"));
});
