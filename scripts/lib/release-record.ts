import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BastionError } from "./errors.ts";
import { run } from "./exec.ts";

const DOCS = "docs/troubleshooting.md";

/** Assets of one GitHub Release. Editing the release notes does not touch them. */
export type ReleaseStore = {
    list(): Promise<string[]>;
    read(name: string): Promise<string>;
    /** Never replaces: GitHub refuses a second asset of the same name. */
    create(name: string, content: string): Promise<"created" | "exists">;
    remove(name: string): Promise<void>;
};

export function githubReleaseStore(o: {
    tag: string;
    cwd: string;
    runner?: typeof run;
}): ReleaseStore {
    const runner = o.runner ?? run;
    const fail = (what: string, stderr: string) =>
        new BastionError(`Cannot ${what} the GitHub Release ${o.tag}`, {
            hint: stderr.trim() || "check `gh auth status` and that the release exists",
            docs: `${DOCS}#curseforge-release-record`,
        });
    const gh = async (what: string, args: string[]) => {
        const r = await runner("gh", ["release", ...args], { cwd: o.cwd });
        if (r.code !== 0) throw fail(what, r.stderr);
        return r.stdout;
    };
    return {
        async list() {
            const out = await gh("read", ["view", o.tag, "--json", "assets"]);
            return (JSON.parse(out) as { assets: { name: string }[] }).assets.map((a) => a.name);
        },
        read: (name) => gh("read", ["download", o.tag, "--pattern", name, "--output", "-"]),
        async create(name, content) {
            const dir = await mkdtemp(join(tmpdir(), "bp-record-"));
            try {
                const file = join(dir, name);
                await writeFile(file, content);
                const r = await runner("gh", ["release", "upload", o.tag, file], { cwd: o.cwd });
                if (r.code === 0) return "created";
                if (/already[ _]exists/i.test(r.stderr)) return "exists";
                throw fail("write to", r.stderr);
            } finally {
                await rm(dir, { recursive: true, force: true });
            }
        },
        async remove(name) {
            await gh("delete an asset of", ["delete-asset", o.tag, name, "--yes"]);
        },
    };
}

async function readFileId(store: ReleaseStore, record: string): Promise<number> {
    const text = await store.read(record);
    let id: unknown;
    try {
        id = (JSON.parse(text) as { fileId?: unknown }).fileId;
    } catch {
        // reported below
    }
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
        throw new BastionError(`The release asset ${record} holds no file id`, {
            hint: 'it must look like {"fileId": 123}',
            docs: `${DOCS}#curseforge-upload-unrecorded`,
        });
    }
    return id;
}

/**
 * Uploads once per release. CurseForge cannot list a project's files, so the release holds both a
 * claim, made before uploading, and the resulting file id. A claim without an id means an earlier
 * upload may or may not exist, and only a person can tell.
 */
export async function uploadOnce(o: {
    store: ReleaseStore;
    key: string;
    /** Everything that may fail before the upload runs here, ahead of the claim. */
    prepare: () => Promise<() => Promise<number>>;
}): Promise<{ fileId: number; uploaded: boolean }> {
    const record = `${o.key}.json`;
    const claim = `${o.key}.claim.json`;
    const existing = async () =>
        (await o.store.list()).includes(record)
            ? { fileId: await readFileId(o.store, record), uploaded: false }
            : undefined;
    const unrecorded = () =>
        new BastionError(`An earlier upload did not record its result (${claim})`, {
            hint: "check the CurseForge Files page, then follow the linked steps",
            docs: `${DOCS}#curseforge-upload-unrecorded`,
        });

    const done = await existing();
    if (done) return done;
    const upload = await o.prepare();
    if ((await o.store.create(claim, JSON.stringify({ claimed: true }))) === "exists") {
        // Another run holds the claim. It may have finished since the first look.
        const other = await existing();
        if (other) return other;
        throw unrecorded();
    }
    let fileId: number;
    try {
        fileId = await upload();
    } catch (e) {
        // Only a definite refusal frees the claim: after a timeout the file may exist.
        if ((e as { rejected?: boolean }).rejected === true) await o.store.remove(claim);
        throw e;
    }
    try {
        if ((await o.store.create(record, JSON.stringify({ fileId }))) === "exists") {
            throw new BastionError(`${record} already exists`);
        }
    } catch (e) {
        throw new BastionError(
            `Uploaded CurseForge file ${fileId}, but could not record it: ${(e as Error).message}`,
            {
                hint: `add a release asset named ${record} with {"fileId": ${fileId}}; do not upload again`,
                docs: `${DOCS}#curseforge-upload-unrecorded`,
            },
        );
    }
    return { fileId, uploaded: true };
}
