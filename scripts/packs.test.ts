import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { BastionError } from "./lib/errors.ts";
import { listPacks } from "./lib/packs.ts";
import { formatTable, parseNewArgs } from "./packs.ts";

test("parseNewArgs reads the ID and flags, defaulting to bastionpack", () => {
    assert.deepEqual(parseNewArgs(["tea"]), { id: "tea", from: "bastionpack" });
    assert.deepEqual(
        parseNewArgs(["tea", "--from", "coffee", "--name=My Tea", "--creators", "Ann"]),
        { id: "tea", from: "coffee", name: "My Tea", creators: "Ann" },
    );
    for (const bad of [[], ["--name", "x"], ["tea", "--bogus"], ["tea", "--name"], ["a", "b"]]) {
        assert.throws(() => parseNewArgs(bad), BastionError, bad.join(" "));
    }
});

test("formatTable pads columns", () => {
    assert.equal(
        formatTable([
            ["id", "name"],
            ["tea", "x"],
        ]),
        "id   name\ntea  x",
    );
});

test("`list --json` prints only a JSON array of pack IDs", () => {
    const root = resolve(import.meta.dirname, "..");
    const r = spawnSync(process.execPath, [join(root, "scripts", "packs.ts"), "list", "--json"], {
        encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `${JSON.stringify(listPacks(root))}\n`);
});
