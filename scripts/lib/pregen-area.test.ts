import assert from "node:assert/strict";
import { test } from "node:test";
import { areaChunks, chunkCount } from "./pregen-area.ts";

const sections = (chunks: [number, number][]) =>
    new Set(chunks.map(([x, z]) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`));

// Checked against the FullData table of a real run with Distant Horizons 3.5.0.
test("radius 32 is the square -7..8 of sections and one more", () => {
    const chunks = areaChunks(0, 0, 32);
    const found = sections(chunks);
    assert.equal(chunkCount(32), 4112);
    assert.equal(chunks.length, 4112);
    assert.equal(found.size, 257);
    const extra = [...found].filter((s) => {
        const [x, z] = s.split(",").map(Number) as [number, number];
        return x < -7 || x > 8 || z < -7 || z > 8;
    });
    assert.equal(extra.length, 1);
    for (let x = -7; x <= 8; x++) {
        for (let z = -7; z <= 8; z++) assert.ok(found.has(`${x},${z}`), `${x},${z}`);
    }
});

test("the center is the section that holds the position, also below zero", () => {
    assert.deepEqual(areaChunks(-1, 64, 32)[0], [-4, 4]);
    assert.deepEqual(areaChunks(63, -64, 32)[0], [0, -4]);
});

test("an odd radius is rounded up to whole sections", () => {
    assert.equal(chunkCount(33), (17 * 17 + 1) * 16);
});
