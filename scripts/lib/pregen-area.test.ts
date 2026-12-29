import assert from "node:assert/strict";
import { test } from "node:test";
import { areaChunks, areaParts, chunkCount, PART_CHUNKS } from "./pregen-area.ts";

const sections = (chunks: [number, number][]) =>
    new Set(chunks.map(([x, z]) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`));

// Checked against the FullData table of a real run with Distant Horizons 3.5.0.
test("radius 32 is the square -7..8 of sections", () => {
    const chunks = areaChunks(0, 0, 32);
    const found = sections(chunks);
    assert.equal(chunkCount(32), 4096);
    assert.equal(chunks.length, 4096);
    assert.equal(found.size, 256);
    for (let x = -7; x <= 8; x++) {
        for (let z = -7; z <= 8; z++) assert.ok(found.has(`${x},${z}`), `${x},${z}`);
    }
});

test("the center is the section that holds the position, also below zero", () => {
    assert.deepEqual(areaChunks(-1, 64, 32)[0], [-4, 4]);
    assert.deepEqual(areaChunks(63, -64, 32)[0], [0, -4]);
});

test("an odd radius is rounded up to whole sections", () => {
    assert.equal(chunkCount(33), 17 * 17 * 16);
});

test("the parts cover the area and nothing else", () => {
    assert.deepEqual(areaParts(96, -32, 32), [
        [-24, -32],
        [8, -32],
        [-24, 0],
        [8, 0],
    ]);
    for (const [x, z] of [
        [0, 0],
        [-1000, 777],
    ] as const) {
        for (const radius of [32, 33, 35, 64]) {
            const covered = new Set<string>();
            for (const [px, pz] of areaParts(x, z, radius)) {
                for (let i = 0; i < PART_CHUNKS ** 2; i++) {
                    covered.add(`${px + (i % PART_CHUNKS)},${pz + Math.floor(i / PART_CHUNKS)}`);
                }
            }
            const area = new Set(areaChunks(x, z, radius).map((c) => c.join()));
            assert.deepEqual([...covered].toSorted(), [...area].toSorted(), `${x},${z},${radius}`);
        }
    }
});
