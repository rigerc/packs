import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { makeRoot } from "./fixture.ts";
import { parseProject, parseVersion, resolveCached } from "./meta.ts";

let root: string;
let cacheFile: string;
let lines: string[];
let asked: string[][];
beforeEach(() => {
    root = makeRoot();
    cacheFile = join(root, "build", "cache.json");
    lines = [];
    asked = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const resolve = (
    keys: string[],
    known: Record<string, string> | Error,
    more: { refresh?: boolean; required?: boolean } = {},
) =>
    resolveCached({
        cacheFile,
        keys,
        parse: parseVersion,
        fetch: async (wanted) => {
            asked.push(wanted);
            if (known instanceof Error) throw known;
            return new Map(Object.entries(known));
        },
        log: (line) => lines.push(line),
        ...more,
    });

test("asks once, also about what Modrinth does not know", async () => {
    assert.deepEqual([...(await resolve(["b", "a", "a", ""], { a: "1" }))], [["a", "1"]]);
    assert.deepEqual([...(await resolve(["a", "b"], new Error("offline")))], [["a", "1"]]);
    assert.deepEqual(asked, [["a", "b"]]);
    assert.deepEqual(JSON.parse(readFileSync(cacheFile, "utf8")), { a: "1", b: null });
});

test("a refresh asks again and drops what is not wanted any more", async () => {
    await resolve(["a", "b"], { a: "1", b: "1" });
    assert.deepEqual([...(await resolve(["a"], { a: "2" }, { refresh: true }))], [["a", "2"]]);
    assert.deepEqual(JSON.parse(readFileSync(cacheFile, "utf8")), { a: "2" });
});

test("a failed lookup is a warning, or an error if the answers are required", async () => {
    await resolve(["a"], { a: "1" });
    assert.deepEqual([...(await resolve(["a", "b"], new Error("offline")))], [["a", "1"]]);
    assert.match(lines.join("\n"), /Warning: offline; using cached Modrinth metadata/);
    await assert.rejects(resolve(["a", "b"], new Error("offline"), { required: true }), /offline/);
});

test("a damaged cache counts as empty", async () => {
    await resolve(["a"], { a: "1" });
    writeFileSync(cacheFile, "{");
    assert.deepEqual([...(await resolve(["a"], { a: "3" }))], [["a", "3"]]);
});

test("project metadata is normalized", () => {
    assert.deepEqual(
        parseProject({
            title: " Tea ",
            description: null,
            icon_url: "http://insecure.example/x.png",
            categories: ["Food", "food", 3, "adventure"],
            downloads: -4,
            slug: "tea",
        }),
        {
            title: "Tea",
            description: "",
            icon_url: null,
            categories: ["adventure", "food"],
            downloads: 0,
        },
    );
    assert.equal(parseProject({ title: " " }), undefined);
    assert.equal(parseProject(null), undefined);
});
