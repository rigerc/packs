import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { BastionError } from "./errors.ts";
import { checkExports } from "./exports.ts";
import { emptyPackMeta, type PackMeta } from "./pack-meta.ts";

type Mod = { slug: string; side: "BOTH" | "CLIENT" | "SERVER"; cf: number };

const MODS: Mod[] = [
    { slug: "both", side: "BOTH", cf: 1 },
    { slug: "client", side: "CLIENT", cf: 2 },
    { slug: "probejs", side: "CLIENT", cf: 3 },
];

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "bp-exports-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (path: string, content: string | Uint8Array) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
};

function archive(path: string, entries: Record<string, unknown>) {
    put(
        path,
        zipSync(
            Object.fromEntries(
                Object.entries(entries).map(([k, v]) => [
                    k,
                    strToU8(typeof v === "string" ? v : JSON.stringify(v)),
                ]),
            ),
        ),
    );
}

type Build = {
    index?: string[];
    manifest?: number[];
    server?: string[];
    extra?: Record<string, string>;
    meta?: PackMeta;
    mods?: Mod[];
    exportServerSideToClient?: boolean;
    version?: string;
};

function pack(b: Build = {}) {
    const index = b.index ?? ["both", "client"];
    const manifest = b.manifest ?? [1, 2];
    const mods = b.mods ?? MODS;
    const version = b.version ?? "1.0.0";
    const serverToClient = b.exportServerSideToClient === true;
    put(
        "pakku.json",
        JSON.stringify({
            name: "P",
            version: "0.0.0-dev",
            projects: { probejs: { export: false } },
            ...(b.exportServerSideToClient === undefined
                ? {}
                : { export_server_side_projects_to_client: b.exportServerSideToClient }),
        }),
    );
    put(
        "pakku-lock.json",
        JSON.stringify({
            target: "multiplatform",
            mc_versions: ["1.21.1"],
            loaders: { neoforge: "21.1.1" },
            projects: mods.map((m) => ({
                pakku_id: m.slug,
                type: "MOD",
                side: m.side,
                slug: { modrinth: m.slug },
                name: {},
                id: { curseforge: `${m.cf}0` },
                files: [
                    { type: "modrinth", file_name: `${m.slug}.jar`, id: "v" },
                    { type: "curseforge", file_name: `${m.slug}.jar`, id: String(m.cf) },
                ],
            })),
        }),
    );
    put("pack.json", JSON.stringify(b.meta ?? emptyPackMeta()));
    archive("build/modrinth/p.mrpack", {
        "modrinth.index.json": {
            name: "P",
            versionId: version,
            dependencies: { minecraft: "1.21.1", neoforge: "21.1.1" },
            files: index.map((slug) => {
                const mod = mods.find((m) => m.slug === slug);
                const client = mod?.side !== "SERVER" || serverToClient;
                const server = mod?.side !== "CLIENT";
                return {
                    path: `mods/${slug}.jar`,
                    env: {
                        client: client ? "required" : "unsupported",
                        server: server ? "required" : "unsupported",
                    },
                };
            }),
        },
        ...b.extra,
    });
    archive("build/curseforge/p.zip", {
        "manifest.json": {
            name: "P",
            version: "1.0.0",
            minecraft: {
                version: "1.21.1",
                modLoaders: [{ id: "neoforge-21.1.1", primary: true }],
            },
            files: manifest.map((n) => ({ projectID: n * 10, fileID: n })),
            overrides: "overrides",
        },
        ...b.extra,
    });
    archive("build/serverpack/p.zip", {
        "config/a.toml": "",
        ...Object.fromEntries((b.server ?? ["both"]).map((s) => [`mods/${s}.jar`, "jar"])),
    });
}

const check = () => checkExports({ dir, version: "1.0.0", serverpack: true });

const fails = (...patterns: RegExp[]) =>
    assert.throws(check, (e: unknown) => {
        assert.ok(e instanceof BastionError);
        assert.match(e.docs!, /export-check-failed/);
        for (const p of patterns) assert.match(e.message, p);
        return true;
    });

test("correct exports pass and report their mod counts", () => {
    pack();
    assert.deepEqual(
        check().map((r) => [r.kind, r.mods]),
        [
            ["modrinth", 2],
            ["curseforge", 2],
            ["serverpack", 1],
        ],
    );
});

const SERVER_MOD: Mod = { slug: "server", side: "SERVER", cf: 4 };

test("server-only mods stay client-unsupported in the mrpack by default", () => {
    pack({
        mods: [...MODS, SERVER_MOD],
        index: ["both", "client", "server"],
        server: ["both", "server"],
    });
    check();
});

test("server-only mods exported to clients are required on both sides in the mrpack", () => {
    pack({
        mods: [...MODS, SERVER_MOD],
        exportServerSideToClient: true,
        index: ["both", "client", "server"],
        manifest: [1, 2, 4],
        server: ["both", "server"],
    });
    check();
});

const UNLINKED: Build = {
    manifest: [],
    extra: { "overrides/mods/both.jar": "jar", "overrides/mods/client.jar": "jar" },
};

test("an unlinked pack fails, naming each bundled mod", () => {
    // The mrpack of this fixture also carries the jars, so both platforms complain.
    pack(UNLINKED);
    fails(
        /curseforge: overrides\/mods\/both\.jar \(both\) is bundled/,
        /curseforge: overrides\/mods\/client\.jar \(client\) is bundled/,
    );
});

test("listed bundled jars and jars committed under .pakku pass", () => {
    const meta = emptyPackMeta();
    meta.bundled.curseforge = { both: "MIT" };
    meta.bundled.modrinth = { both: "MIT" };
    put(".pakku/client-overrides/mods/mine.jar", "jar");
    pack({
        meta,
        index: ["client"],
        manifest: [2],
        extra: { "overrides/mods/both.jar": "jar", "client-overrides/mods/mine.jar": "jar" },
    });
    check();
});

test("a missing mod fails", () => {
    pack({ manifest: [1], server: [] });
    fails(/curseforge: client is missing/, /serverpack: both is missing/);
});

test("an unlisted unknown jar fails anywhere in the overrides", () => {
    pack({ extra: { "overrides/config/sneaky.jar": "jar" } });
    fails(/modrinth: overrides\/config\/sneaky\.jar is bundled/);
});

test("export:false and wrong-side mods fail", () => {
    pack({ index: ["both", "client", "probejs"], manifest: [1, 2, 3], server: ["both", "client"] });
    fails(
        /modrinth: probejs must not be included/,
        /curseforge: probejs must not be included/,
        /serverpack: client must not be included: its side is CLIENT/,
    );
});

test("a different version fails, and so does a missing export", () => {
    pack({ version: "2.0.0" });
    fails(/modrinth: the version is "2\.0\.0", expected "1\.0\.0"/);
    rmSync(join(dir, "build", "curseforge"), { recursive: true });
    fails(/curseforge: no \.zip in build\/curseforge/);
});

test("publishing the server pack needs redistributable server mods", () => {
    pack({ meta: { ...emptyPackMeta(), publishServerPack: true } });
    check();
    put(
        "pakku.json",
        JSON.stringify({
            name: "P",
            version: "0.0.0-dev",
            projects: { probejs: { export: false }, both: { redistributable: false } },
        }),
    );
    fails(/both is not redistributable/);
});
