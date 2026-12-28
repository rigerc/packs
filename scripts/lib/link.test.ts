import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BastionError } from "./errors.ts";
import { linkMods, parsePairs } from "./link.ts";

type Mod = { mr?: string; cf?: string; v?: string };

const entry = ({ mr, cf, v = "1" }: Mod) => ({
    pakku_id: `${mr}-${cf}`,
    type: "MOD",
    slug: { ...(mr && { modrinth: mr }), ...(cf && { curseforge: cf }) },
    name: {},
    id: { ...(mr && { modrinth: `mr-${mr}` }), ...(cf && { curseforge: `cf-${cf}` }) },
    files: [
        ...(mr ? [{ type: "modrinth", id: `m${v}`, file_name: `${mr}-${v}.jar` }] : []),
        ...(cf ? [{ type: "curseforge", id: `c${v}`, file_name: `${cf}-${v}.jar` }] : []),
    ],
});

function fixture(mods: Mod[], target = "multiplatform") {
    const dir = mkdtempSync(join(tmpdir(), "bp-link-"));
    const write = (list: Mod[]) =>
        writeFileSync(
            join(dir, "pakku-lock.json"),
            JSON.stringify({
                target,
                mc_versions: ["1.21.1"],
                loaders: { neoforge: "1" },
                projects: list.map(entry),
            }),
        );
    write(mods);
    return { dir, write };
}

function deps(onAdd: (args: string[]) => void) {
    const calls: string[][] = [];
    const logs: string[] = [];
    return {
        calls,
        logs,
        deps: {
            env: { CURSEFORGE_API_KEY: "k" },
            log: (l: string) => void logs.push(l),
            pakku: async (args: string[]) => {
                calls.push(args);
                onAdd(args);
                return { code: 0, stdout: "", stderr: "" };
            },
        },
    };
}

test("re-adds only unlinked mods, uses pairs, and reports version changes", async () => {
    const f = fixture([{ mr: "done", cf: "done" }, { mr: "a" }, { mr: "ferrite-core" }]);
    const state: Mod[] = [{ mr: "done", cf: "done" }, { mr: "a" }, { mr: "ferrite-core" }];
    const d = deps((args) => {
        if (args[2] === "a") state[1] = { mr: "a", cf: "a", v: "2" };
        if (args[2] === "prj") state[2] = { mr: "ferrite-core", cf: "ferritecore" };
        f.write(state);
    });
    await linkMods(f.dir, ["ferrite-core=ferritecore"], d.deps);
    assert.deepEqual(d.calls, [
        ["-y", "add", "a"],
        ["-y", "add", "prj", "--mr", "ferrite-core", "--cf", "ferritecore"],
        ["fetch"],
    ]);
    assert.ok(d.logs.some((l) => l.includes("a: modrinth a-1.jar -> a-2.jar")));
    assert.ok(!d.logs.some((l) => l.includes("Found on one platform only")));
});

test("lists what is left, and merges two half entries with one pair", async () => {
    const f = fixture([{ mr: "dh" }, { cf: "distant-horizons" }, { mr: "lonely" }]);
    const d = deps((args) => {
        if (args[2] === "prj") f.write([{ mr: "dh", cf: "distant-horizons" }, { mr: "lonely" }]);
    });
    await linkMods(f.dir, ["dh=distant-horizons"], {
        ...d.deps,
        suggest: async (lock) => [`suggestions for ${lock.projects.length} mods`],
    });
    assert.equal(d.logs.at(-1), "suggestions for 2 mods");
    assert.equal(d.calls.filter((c) => c[2] === "prj").length, 1);
    assert.ok(d.logs.includes("  lonely: missing on curseforge"));
    assert.match(readFileSync(join(f.dir, "pakku-lock.json"), "utf8"), /cf-distant-horizons/);
});

test("refuses a Modrinth-only pack, a missing key and an unknown pair", async () => {
    const none = deps(() => assert.fail("Pakku must not run"));
    const docs = (anchor: RegExp) => (e: unknown) =>
        e instanceof BastionError && anchor.test(e.docs!);
    await assert.rejects(
        linkMods(fixture([{ mr: "a" }], "modrinth").dir, [], none.deps),
        docs(/mods-link-target/),
    );
    await assert.rejects(
        linkMods(fixture([{ mr: "a" }]).dir, [], { ...none.deps, env: { HOME: "/nowhere" } }),
        docs(/curseforge-key-missing/),
    );
    await assert.rejects(
        linkMods(fixture([{ mr: "a" }]).dir, ["x=y"], none.deps),
        docs(/mods-usage/),
    );
});

test("parsePairs rejects anything that is not slug=slug", () => {
    assert.deepEqual([...parsePairs(["a=b"])], [["a", "b"]]);
    for (const bad of ["a", "a=", "-y=b", "a=b=c"]) {
        assert.throws(() => parsePairs([bad]), BastionError);
    }
});
