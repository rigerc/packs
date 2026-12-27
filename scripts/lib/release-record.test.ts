import assert from "node:assert/strict";
import { test } from "node:test";
import { BastionError } from "./errors.ts";
import { githubReleaseStore, uploadOnce, type ReleaseStore } from "./release-record.ts";

function memory(initial: Record<string, string> = {}) {
    const assets = new Map(Object.entries(initial));
    const store: ReleaseStore = {
        list: async () => [...assets.keys()],
        read: async (n) => assets.get(n)!,
        create: async (n, c) => {
            if (assets.has(n)) return "exists";
            assets.set(n, c);
            return "created";
        },
        remove: async (n) => void assets.delete(n),
    };
    return { assets, store };
}

const once = (store: ReleaseStore, upload: () => Promise<number>) =>
    uploadOnce({ store, key: "k", prepare: async () => upload });

const unrecorded = (e: unknown) =>
    e instanceof BastionError && /curseforge-upload-unrecorded/.test(e.docs ?? "");

test("records the file id and does not upload again", async () => {
    const m = memory();
    let uploads = 0;
    const upload = async () => (uploads++, 7);
    assert.deepEqual(await once(m.store, upload), { fileId: 7, uploaded: true });
    assert.deepEqual(await once(m.store, upload), { fileId: 7, uploaded: false });
    assert.equal(uploads, 1);
});

test("two racing runs upload once", async () => {
    const m = memory();
    let uploads = 0;
    const upload = async () => (uploads++, 7);
    const results = await Promise.allSettled([once(m.store, upload), once(m.store, upload)]);
    assert.equal(uploads, 1);
    assert.ok(results.some((r) => r.status === "fulfilled"));
});

test("a rejected upload frees the claim, an unknown outcome keeps it", async () => {
    const m = memory();
    const rejected = Object.assign(new Error("no"), { rejected: true });
    await assert.rejects(
        once(m.store, () => Promise.reject(rejected)),
        /no/,
    );
    assert.equal(m.assets.size, 0);
    await assert.rejects(
        once(m.store, () => Promise.reject(new Error("timeout"))),
        /timeout/,
    );
    await assert.rejects(
        once(m.store, async () => assert.fail("must not upload")),
        unrecorded,
    );
});

test("a failed record names the file id and blocks a second upload", async () => {
    const m = memory();
    const store: ReleaseStore = {
        ...m.store,
        create: async (n, c) => {
            if (n === "k.json") throw new Error("network");
            return m.store.create(n, c);
        },
    };
    await assert.rejects(
        once(store, async () => 9),
        /file 9/,
    );
    await assert.rejects(
        once(store, async () => assert.fail("must not upload")),
        unrecorded,
    );
});

test("an unreadable record stops instead of uploading", async () => {
    const m = memory({ "k.json": "gone" });
    await assert.rejects(
        once(m.store, async () => assert.fail("must not upload")),
        unrecorded,
    );
});

test("nothing is claimed when preparing fails", async () => {
    const m = memory();
    await assert.rejects(
        uploadOnce({ store: m.store, key: "k", prepare: () => Promise.reject(new Error("x")) }),
    );
    assert.equal(m.assets.size, 0);
});

test("the GitHub store never clobbers and recognises an existing asset", async () => {
    const calls: string[][] = [];
    const store = githubReleaseStore({
        tag: "p/1.0.0",
        cwd: ".",
        runner: async (_cmd, args) => {
            calls.push(args);
            if (args[1] === "upload") {
                return { code: 1, stdout: "", stderr: "asset under the same name already exists" };
            }
            return { code: 0, stdout: '{"assets":[{"name":"a"}]}', stderr: "" };
        },
    });
    assert.deepEqual(await store.list(), ["a"]);
    assert.equal(await store.create("k.json", "{}"), "exists");
    assert.ok(!calls.flat().includes("--clobber"));
});
