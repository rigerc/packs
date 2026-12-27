import assert from "node:assert/strict";
import { test } from "node:test";
import { nbtValue } from "./nbt.ts";
import { nbtCompound, nbtInt, nbtString } from "./region-fixture.ts";

/** A list of compounds and a long array, which have to be skipped over. */
function tag(type: number, name: string, payload: number[]): Buffer {
    return Buffer.from([type, 0, name.length, ...Buffer.from(name), ...payload]);
}

test("nbtValue finds a value behind lists, arrays and nested compounds", () => {
    const data = nbtCompound(
        "",
        tag(9, "list", [10, 0, 0, 0, 2, 0, 0]),
        tag(9, "bytes", [1, 0, 0, 0, 2, 5, 6]),
        tag(12, "longs", [0, 0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8]),
        nbtCompound("Other", nbtString("Status", "nested")),
        nbtCompound("Data", nbtInt("SpawnX", -96)),
        nbtString("Status", "minecraft:full"),
    );
    assert.equal(nbtValue(data, ["Status"]), "minecraft:full");
    assert.equal(nbtValue(data, ["Data", "SpawnX"]), -96);
    assert.equal(nbtValue(data, ["Data", "SpawnZ"]), undefined);
    assert.equal(nbtValue(data, ["Missing"]), undefined);
});

test("nbtValue throws on truncated data", () => {
    const data = nbtCompound("", nbtInt("a", 1));
    assert.throws(() => nbtValue(data.subarray(0, data.length - 3), ["b"]), RangeError);
});
