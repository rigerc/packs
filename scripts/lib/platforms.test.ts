import assert from "node:assert/strict";
import { test } from "node:test";
import { BastionError } from "./errors.ts";
import type { LockProject, PakkuLock } from "./lock.ts";
import { platformFindings, requireCurseForgeKey } from "./platforms.ts";

const file = (type: string, sha1: string, id = "1234567", url = "") => ({
    type,
    file_name: "a.jar",
    id,
    url,
    hashes: { sha1 },
});

function project(slug: string, ...files: ReturnType<typeof file>[]): LockProject {
    return {
        pakku_id: slug,
        type: "MOD",
        slug: { modrinth: slug },
        name: {},
        id: {},
        files,
    };
}

const lock = (target: string, ...projects: LockProject[]): PakkuLock => ({
    target,
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "1" },
    projects,
});

const url = (path: string) => `https://edge.forgecdn.net/files/${path}/a.jar`;

test("warns about unlinked mods, differing files and wrong download addresses", () => {
    const messages = platformFindings(
        lock(
            "multiplatform",
            project("alone", file("modrinth", "x")),
            project("differs", file("modrinth", "x"), file("curseforge", "y")),
            project("wrong", file("curseforge", "x", "10124526", url("10124/526"))),
            project("right", file("curseforge", "x", "10144400", url("1014/4400"))),
        ),
    ).map((f) => f.message);
    assert.equal(messages.length, 5);
    assert.ok(messages.some((m) => m.startsWith("alone: not linked on curseforge")));
    assert.ok(messages.some((m) => m.startsWith("differs: the Modrinth and CurseForge")));
    assert.ok(messages.some((m) => m.startsWith("wrong: Pakku stored a wrong")));
    assert.ok(!messages.some((m) => m.startsWith("right: Pakku")));
});

test("a Modrinth-only pack has no linking warnings", () => {
    assert.deepEqual(platformFindings(lock("modrinth", project("a", file("modrinth", "x")))), []);
});

test("a CurseForge key is required only for a pack that targets CurseForge", () => {
    const none = () => false;
    requireCurseForgeKey("modrinth", { HOME: "/h" }, none);
    assert.throws(
        () => requireCurseForgeKey("multiplatform", { HOME: "/h" }, none),
        (e: unknown) => e instanceof BastionError && /curseforge-key-missing/.test(e.docs!),
    );
    requireCurseForgeKey("multiplatform", { CURSEFORGE_API_KEY: "k" }, none);
    requireCurseForgeKey("multiplatform", { HOME: "/h" }, (p) => p.includes(".pakku"));
});

test("a blank key variable is removed so it cannot hide the stored key", () => {
    const env: NodeJS.ProcessEnv = { CURSEFORGE_API_KEY: " ", HOME: "/h" };
    requireCurseForgeKey("multiplatform", env, () => true);
    assert.ok(!("CURSEFORGE_API_KEY" in env));
});
