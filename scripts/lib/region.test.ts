import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeRegions } from "./region-fixture.ts";
import { unfinishedChunks } from "./region.ts";

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), "region-"));
    try {
        await fn(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test("counts full chunks in every compression, across regions and in .mcc files", () =>
    withDir(async (dir) => {
        writeRegions(dir, [
            { pos: [0, 0], compression: 1 },
            { pos: [1, 0], compression: 2 },
            { pos: [2, 0], compression: 3 },
            { pos: [-1, -33], external: true },
            { pos: [3, 0], status: "minecraft:features" },
        ]);
        const left = await unfinishedChunks(dir, [
            [0, 0],
            [1, 0],
            [2, 0],
            [-1, -33],
            [3, 0],
            [4, 0],
            [100, 100],
        ]);
        assert.deepEqual(left, [
            [3, 0],
            [4, 0],
            [100, 100],
        ]);
    }));

test("damaged, truncated and missing data count as unfinished", () =>
    withDir(async (dir) => {
        writeRegions(dir, [{ pos: [0, 0] }, { pos: [1, 0], external: true }]);
        rmSync(join(dir, "c.1.0.mcc"));
        writeFileSync(join(dir, "r.1.0.mca"), Buffer.alloc(100));
        assert.equal(
            (
                await unfinishedChunks(dir, [
                    [1, 0],
                    [32, 0],
                ])
            ).length,
            2,
        );
        assert.equal((await unfinishedChunks(join(dir, "none"), [[0, 0]])).length, 1);
    }));

test("an unknown compression is a clear error", () =>
    withDir(async (dir) => {
        writeRegions(dir, [{ pos: [0, 0], compression: 4 }]);
        await assert.rejects(unfinishedChunks(dir, [[0, 0]]), /unknown compression 4/);
    }));
