import assert from "node:assert/strict";
import { test } from "node:test";
import { createCurseForgeClient, CurseForgeError, resolveGameVersionIds } from "./curseforge.ts";
import { BastionError } from "./errors.ts";

const types = [
    { id: 1, name: "Minecraft 1.21", slug: "minecraft-1-21" },
    { id: 2, name: "Modloader", slug: "modloader" },
    { id: 3, name: "Addons", slug: "addons" },
];
const version = (id: number, gameVersionTypeID: number, name: string) => ({
    id,
    gameVersionTypeID,
    name,
    slug: name,
});

test("resolves ids by name and type, ignoring the same name elsewhere", () => {
    const versions = [
        version(10, 3, "1.21.1"),
        version(11, 1, "1.21.1"),
        version(20, 2, "NeoForge"),
    ];
    assert.deepEqual(resolveGameVersionIds(versions, types, "1.21.1", "neoforge"), [11, 20]);
});

test("refuses no match and several matches", () => {
    assert.throws(() => resolveGameVersionIds([], types, "1.21.1", "neoforge"), BastionError);
    const twice = [version(1, 1, "1.21.1"), version(2, 1, "1.21.1"), version(3, 2, "NeoForge")];
    assert.throws(() => resolveGameVersionIds(twice, types, "1.21.1", "neoforge"), BastionError);
});

test("uploads with the token in a header only, and returns the file id", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const client = createCurseForgeClient({
        token: "SECRET",
        fetchImpl: async (url, init) => {
            seen = { url: String(url), init: init! };
            return new Response('{"id": 42}');
        },
    });
    const metadata = {
        changelog: "c",
        changelogType: "markdown" as const,
        displayName: "P 1.0.0",
        releaseType: "release" as const,
        gameVersions: [1],
    };
    assert.equal(await client.uploadFile("5", metadata, new Blob(["z"]), "p.zip"), 42);
    assert.equal(seen!.url, "https://minecraft.curseforge.com/api/projects/5/upload-file");
    assert.deepEqual(seen!.init.headers, { "X-Api-Token": "SECRET" });
    const form = seen!.init.body as FormData;
    assert.deepEqual(JSON.parse(form.get("metadata") as string), metadata);
    assert.equal((form.get("file") as File).name, "p.zip");
});

test("errors never carry the token, and only a 4xx counts as rejected", async () => {
    for (const [status, rejected] of [
        [400, true],
        [403, true],
        [500, false],
    ] as const) {
        const client = createCurseForgeClient({
            token: "SECRET",
            fetchImpl: async () => new Response("bad token SECRET", { status }),
        });
        await assert.rejects(client.gameVersions(), (e: unknown) => {
            assert.ok(e instanceof CurseForgeError);
            assert.equal(e.rejected, rejected);
            assert.doesNotMatch(`${e.message} ${e.hint}`, /SECRET/);
            return true;
        });
    }
});
