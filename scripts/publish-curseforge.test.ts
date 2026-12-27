import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import type { CurseForgeClient, UploadMetadata } from "./lib/curseforge.ts";
import { BastionError } from "./lib/errors.ts";
import { emptyPackMeta } from "./lib/pack-meta.ts";
import type { ReleaseStore } from "./lib/release-record.ts";
import { publishCurseForge } from "./publish-curseforge.ts";

function packDir(version = "1.0.0-beta.1") {
    const dir = mkdtempSync(join(tmpdir(), "bp-cf-"));
    for (const kind of ["curseforge", "serverpack"]) {
        mkdirSync(join(dir, "build", kind), { recursive: true });
    }
    const manifest = {
        name: "P",
        version,
        minecraft: { version: "1.21.1", modLoaders: [{ id: "neoforge-21.1.1", primary: true }] },
    };
    writeFileSync(
        join(dir, "build", "curseforge", "p.zip"),
        zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) }),
    );
    writeFileSync(join(dir, "build", "serverpack", "s.zip"), "server");
    return dir;
}

function fakes() {
    const uploads: UploadMetadata[] = [];
    const assets = new Map<string, string>();
    const client: CurseForgeClient = {
        gameVersions: async () => [
            { id: 11, gameVersionTypeID: 1, name: "1.21.1", slug: "a" },
            { id: 20, gameVersionTypeID: 2, name: "NeoForge", slug: "b" },
        ],
        gameVersionTypes: async () => [
            { id: 1, name: "Minecraft 1.21", slug: "minecraft-1-21" },
            { id: 2, name: "Modloader", slug: "modloader" },
        ],
        uploadFile: async (_project, metadata) => uploads.push(metadata) + 100,
    };
    const store: ReleaseStore = {
        list: async () => [...assets.keys()],
        read: async (n) => assets.get(n)!,
        create: async (n, c) => (assets.has(n) ? "exists" : (assets.set(n, c), "created")),
        remove: async (n) => void assets.delete(n),
    };
    return { uploads, client, store };
}

const meta = (publishServerPack = false) => ({
    ...emptyPackMeta(),
    curseforgeProjectId: "123",
    publishServerPack,
});

const options = (f: ReturnType<typeof fakes>, logs: string[] = []) => ({
    version: "1.0.0-beta.1",
    meta: meta(),
    token: "SECRET",
    dryRun: false,
    changelog: "- stuff",
    client: f.client,
    store: f.store,
    log: (l: string) => void logs.push(l),
});

test("uploads the client file, then skips it on a retry", async () => {
    const f = fakes();
    const dir = packDir();
    const first = await publishCurseForge({ ...options(f), packDir: dir });
    assert.deepEqual(first, { status: "published", fileIds: [101] });
    assert.deepEqual(f.uploads[0], {
        changelog: "- stuff",
        changelogType: "markdown",
        releaseType: "beta",
        displayName: "P 1.0.0-beta.1",
        gameVersions: [11, 20],
    });
    const again = await publishCurseForge({ ...options(f), packDir: dir });
    assert.deepEqual(again, { status: "skipped", fileIds: [101] });
    assert.equal(f.uploads.length, 1);
});

test("the server pack is a child file without game versions", async () => {
    const f = fakes();
    await publishCurseForge({ ...options(f), meta: meta(true), packDir: packDir() });
    assert.equal(f.uploads[1]!.parentFileID, 101);
    assert.equal(f.uploads[1]!.gameVersions, undefined);
});

test("a dry run sends nothing and never prints the token", async () => {
    const logs: string[] = [];
    const f = fakes();
    const fail = async () => assert.fail("no network in a dry run");
    const r = await publishCurseForge({
        ...options(f, logs),
        dryRun: true,
        client: { gameVersions: fail, gameVersionTypes: fail, uploadFile: fail },
        store: { list: fail, read: fail, create: fail, remove: fail },
        packDir: packDir(),
    });
    assert.equal(r.status, "dry-run");
    assert.match(logs.join("\n"), /set \(hidden\)/);
    assert.doesNotMatch(logs.join("\n"), /SECRET/);
});

test("skips without a token or project id, and needs no zip then", async () => {
    const f = fakes();
    for (const o of [{ token: undefined }, { meta: emptyPackMeta() }]) {
        const r = await publishCurseForge({ ...options(f), ...o, packDir: "/nonexistent" });
        assert.equal(r.status, "skipped");
    }
});

test("refuses a wrong version, a bad project id and a missing zip", async () => {
    const f = fakes();
    const docs = (anchor: RegExp) => (e: unknown) =>
        e instanceof BastionError && anchor.test(e.docs!);
    await assert.rejects(
        publishCurseForge({ ...options(f), packDir: packDir("2.0.0") }),
        docs(/publish-version-mismatch/),
    );
    await assert.rejects(
        publishCurseForge({
            ...options(f),
            meta: { ...meta(), curseforgeProjectId: "my-pack" },
            packDir: packDir(),
        }),
        docs(/curseforge-project-id/),
    );
    await assert.rejects(
        publishCurseForge({ ...options(f), packDir: "/nonexistent" }),
        docs(/publish-curseforge-zip-missing/),
    );
    assert.equal(f.uploads.length, 0);
});
