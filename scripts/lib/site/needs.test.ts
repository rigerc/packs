import assert from "node:assert/strict";
import { test } from "node:test";
import { entry } from "./fixture.ts";
import { mapNeeds } from "./needs.ts";
import { countThemes, mainMods, mapThemes } from "./themes.ts";

const needing = (name: string, needs: number[], categories: string[] = []) =>
    entry(name, { needs, categories });

test("a mod is listed under its nearest line", () => {
    // 0 Base <- 1 Middle <- 2, 3, 4
    const needs = mapNeeds([
        needing("Base", []),
        needing("Middle", [0]),
        needing("A", [1]),
        needing("B", [1]),
        needing("C", [1, 1, 4]),
    ]);
    assert.deepEqual(needs.lines, [0, 1]);
    assert.equal(needs.byPosition.get(0)!.dependents, 4);
    assert.deepEqual(needs.byPosition.get(2), {
        id: "a",
        dependents: 0,
        direct: [1],
        indirect: [0],
        group: 1,
    });
    // What needs itself does not count.
    assert.deepEqual(needs.byPosition.get(4)!.direct, [1]);
});

test("real mods are nearer than libraries, and circles end", () => {
    const needs = mapNeeds([
        needing("Lib", [], ["library"]),
        needing("Game", []),
        needing("A", [0, 1, 3]),
        needing("B", [0, 1, 2]),
        needing("C", [0, 1]),
    ]);
    assert.equal(needs.byPosition.get(4)!.group, 1);
    assert.equal(needs.byPosition.get(2)!.direct.includes(2), false);
});

test("IDs are unique, and only mods have one", () => {
    const needs = mapNeeds([
        entry("X", { slug: "same" }),
        entry("Y", { slug: "same" }),
        entry("!", { slug: "" }),
        entry("Pack", { type: "RESOURCE_PACK" }),
    ]);
    assert.deepEqual(
        [...needs.byPosition.values()].map((need) => need.id),
        ["same", "same-2", "mod"],
    );
});

test("themes show the mods that define them, the best known first", () => {
    const projects = [
        entry("Small", { categories: ["magic"], downloads: 1 }),
        entry("Big", { categories: ["magic"], downloads: 9 }),
        entry("Looks", { categories: ["magic"], downloads: 99, side: "CLIENT" }),
        entry("Lib", { categories: ["magic", "library"], downloads: 99 }),
        entry("Food 1", { categories: ["food"] }),
        entry("Food 2", { categories: ["food"] }),
    ];
    const needs = mapNeeds(projects);
    assert.deepEqual(mapThemes(projects, needs), [{ category: "magic", count: 4, mods: [1, 0] }]);
    assert.deepEqual(countThemes(projects), [
        ["magic", 4],
        ["food", 2],
    ]);
    assert.deepEqual(mainMods(projects, needs), [1, 0]);
});

test("one series does not fill a theme", () => {
    const projects = ["YUNG's A", "YUNG's B", "YUNG's C", "Other"].map((name, at) =>
        entry(name, { categories: ["worldgen"], downloads: 10 - at }),
    );
    assert.deepEqual(mapThemes(projects, mapNeeds(projects))[0]!.mods, [0, 1, 3, 2]);
});
