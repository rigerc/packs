import assert from "node:assert/strict";
import { test } from "node:test";
import { entry, page } from "./fixture.ts";
import { compareCopies, matchProjects } from "./match.ts";

test("projects are joined by platform ID or file, never by name", () => {
    const shared = matchProjects([
        page("a", [
            entry("Tea", { keys: ["modrinth T", "sha1 1"] }),
            entry("Same name", { keys: ["modrinth X"] }),
        ]),
        page("b", [
            entry("Tea (CF)", { keys: ["curseforge MOD tea", "sha1 1"], description: "Hot" }),
            entry("Same name", { keys: ["modrinth Y"] }),
        ]),
        page("c", [entry("Tea again", { keys: ["curseforge MOD tea"] })]),
    ]);
    assert.deepEqual(
        shared.map(({ project, packs }) => [project.name, packs.map(({ id }) => id)]),
        [
            ["Same name", ["a"]],
            ["Same name", ["b"]],
            ["Tea (CF)", ["a", "b", "c"]],
        ],
    );
});

test("a project without keys is never joined", () => {
    const lone = entry("Lone", { keys: [] });
    assert.equal(matchProjects([page("a", [lone]), page("b", [lone])]).length, 2);
});

test("versions only differ if that is certain", () => {
    const copy = (version: string, ...files: string[]) => ({
        name: "x",
        version,
        files: new Set(files),
    });
    assert.equal(compareCopies(copy("1", "f"), copy("2", "f")), "same");
    assert.equal(compareCopies(copy("1", "f"), copy("1", "g")), "same");
    assert.equal(compareCopies(copy("1", "f"), copy("2", "g")), "different");
    assert.equal(compareCopies(copy("", "f"), copy("2", "g")), "unclear");
    assert.equal(compareCopies(copy("", "f"), copy("", "g")), "unclear");
});
