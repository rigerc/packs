import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./errors.ts";
import type { LockProject, PakkuLock } from "./lock.ts";
import { assertWebServerOff, BASE_OPTIONS, checkBaseline } from "./pack-baseline.ts";
import { listPacks, packDir } from "./packs.ts";
import { repoRoot } from "./paths.ts";

const proj = (slug: string): LockProject => ({
    pakku_id: slug,
    type: "MOD",
    slug: { modrinth: slug },
    name: {},
    id: {},
    files: [],
});
const lockOf = (...slugs: string[]): PakkuLock => ({
    target: "modrinth",
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "1" },
    projects: slugs.map(proj),
});
const lock = lockOf("default-options", "kubejs");
const OPTIONS = "config/defaultoptions/options.txt";
const WEB = "kubejs/config/web_server.json";
const OFF = { enabled: false, port: 61423, public_address: "", auth: "" };

let dir: string;
const put = (rel: string, text: string) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
};
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "baseline-"));
    put(OPTIONS, BASE_OPTIONS.map((k) => `${k}:x\r\n`).join(""));
    put(WEB, JSON.stringify(OFF));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("a complete pack has no problems", () => {
    assert.deepEqual(checkBaseline(dir, lock), []);
});

test("the mod, the file and each base option are required", () => {
    assert.match(checkBaseline(dir, lockOf("kubejs"))[0]!.message, /Default Options mod/);
    put(OPTIONS, "autoJump:false\ntutorialStep:none\n");
    const [p] = checkBaseline(dir, lock);
    assert.match(
        p!.message,
        /skipMultiplayerWarning, onboardAccessibility, guiScale, soundCategory_master$/,
    );
    assert.ok(p!.docs.endsWith("#default-options-missing"));
    rmSync(join(dir, OPTIONS));
    assert.match(checkBaseline(dir, lock)[0]!.message, /is missing/);
});

test("an enabled, tokened, broken or missing web server file stops the build", () => {
    const token = "s3cret-token";
    for (const text of [
        JSON.stringify({ ...OFF, enabled: true }),
        JSON.stringify({ ...OFF, auth: token }),
        `{"auth": "${token}"`,
        undefined,
    ]) {
        if (text === undefined) rmSync(join(dir, WEB));
        else put(WEB, text);
        assert.throws(
            () => assertWebServerOff(dir, lock),
            (e: BastionError) =>
                e.docs!.endsWith("#kubejs-web-server-enabled") &&
                !`${e.message} ${e.hint}`.includes(token),
        );
        assert.equal(checkBaseline(dir, lock).length, 1);
    }
});

test("a pack without KubeJS needs no web server file", () => {
    rmSync(join(dir, WEB));
    assert.deepEqual(checkBaseline(dir, lockOf("default-options")), []);
    assertWebServerOff(dir, lockOf());
});

test("every pack in the repository meets the baseline", () => {
    const root = repoRoot();
    const problems = listPacks(root).flatMap((id) =>
        checkBaseline(packDir(root, id)).map((p) => `${id}: ${p.message}`),
    );
    assert.deepEqual(problems, []);
});
