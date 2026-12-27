import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./errors.ts";
import { emptyPackMeta, readPackMeta } from "./pack-meta.ts";

let dir: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "pack-meta-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const put = (value: unknown) =>
    writeFileSync(
        join(dir, "pack.json"),
        typeof value === "string" ? value : JSON.stringify(value),
    );
const invalid = (e: unknown) =>
    e instanceof BastionError && (e.docs ?? "").endsWith("#pack-meta-invalid");

test("reads the empty shape and a filled one", () => {
    put(emptyPackMeta());
    assert.deepEqual(readPackMeta(dir), emptyPackMeta());
    const filled = {
        modrinthProjectId: "AABBCCDD",
        curseforgeProjectId: "123",
        publishServerPack: true,
        bundled: { curseforge: { "some-mod": "MIT" }, modrinth: {} },
    };
    put(filled);
    assert.deepEqual(readPackMeta(dir), filled);
});

test("missing file, bad JSON and wrong types are rejected", () => {
    assert.throws(() => readPackMeta(dir), invalid);
    for (const bad of [
        "{nope",
        "[]",
        {},
        { ...emptyPackMeta(), modrinthProjectId: 1 },
        { ...emptyPackMeta(), publishServerPack: "yes" },
        { ...emptyPackMeta(), bundled: { curseforge: {} } },
        { ...emptyPackMeta(), bundled: { curseforge: { x: "" }, modrinth: {} } },
    ]) {
        put(bad);
        assert.throws(() => readPackMeta(dir), invalid, JSON.stringify(bad));
    }
});
