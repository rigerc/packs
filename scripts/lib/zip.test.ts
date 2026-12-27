import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { unzipSync } from "fflate";
import { assertZippable, ZIP_MAX_BYTES, ZIP_MAX_FILES, zipDirectory } from "./zip.ts";

test("zipDirectory puts every file under the root folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    try {
        mkdirSync(join(dir, "world", "region"), { recursive: true });
        const big = randomBytes(300_000);
        writeFileSync(join(dir, "world", "region", "r.0.0.mca"), big);
        writeFileSync(join(dir, "world", "level.dat"), "level");
        writeFileSync(join(dir, "world", "empty"), "");
        const dest = join(dir, "out", "w.zip");
        await zipDirectory(join(dir, "world"), "w", dest);
        const out = unzipSync(new Uint8Array(readFileSync(dest)));
        assert.deepEqual(Object.keys(out).sort(), ["w/empty", "w/level.dat", "w/region/r.0.0.mca"]);
        assert.deepEqual(Buffer.from(out["w/region/r.0.0.mca"]!), big);
        assert.equal(existsSync(`${dest}.part`), false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("archives beyond the zip limits are refused before writing", () => {
    assert.throws(() => assertZippable([{ size: ZIP_MAX_BYTES }], "w"), /too large/);
    const many = Array.from({ length: ZIP_MAX_FILES }, () => ({ size: 1 }));
    assert.throws(() => assertZippable(many, "w"), /too large/);
    assertZippable([{ size: 1e9 }], "w");
});
