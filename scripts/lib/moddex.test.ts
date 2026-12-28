import assert from "node:assert/strict";
import { test } from "node:test";
import { BastionError } from "./errors.ts";
import type { LockProject, PakkuLock } from "./lock.ts";
import { createModdexClient, linkSuggestions, modInfo } from "./moddex.ts";

const locked = (slug: string, modrinth: string, curseforge?: string): LockProject => ({
    pakku_id: slug,
    type: "MOD",
    slug: { modrinth: slug, ...(curseforge && { curseforge: slug }) },
    name: { modrinth: slug },
    id: { modrinth, ...(curseforge && { curseforge }) },
    files: [],
});
const lock = (...projects: LockProject[]): PakkuLock => ({
    target: "multiplatform",
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "1" },
    projects,
});
const TARGET = { gameVersion: "1.21.1", loader: "neoforge" };

const project = (o: Record<string, unknown> = {}) => ({
    id: 7,
    name: "Mod A",
    summary: "Does things",
    available: true,
    rating: { average: 4.5, count: 3, written_count: 1 },
    links: { web: "https://moddex.gg/mod/a", reviews: "https://moddex.gg/mod/a#reviews" },
    minecraft_versions: ["1.21.1"],
    loaders: [{ slug: "neoforge" }],
    modrinth: { id: "AAAA", slug: "mod-a", url: "https://modrinth.com/mod/mod-a" },
    curseforge: { id: 11, slug: "a-mod", url: "https://www.curseforge.com/a-mod" },
    ...o,
});

type Route = { status?: number; body?: unknown; headers?: Record<string, string> };

/** Answers each request with the route for its path; the rest is a 404. */
function stub(route: (url: URL) => Route | undefined) {
    const calls: { url: URL; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        calls.push({ url, headers: init!.headers as Record<string, string> });
        const r = route(url) ?? { status: 404, body: {} };
        const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {});
        return new Response(body, { status: r.status ?? 200, headers: r.headers });
    }) as typeof fetch;
    return { calls, fetchImpl };
}

function modRoutes(o: { mod?: unknown; incompatible?: unknown[]; similar?: unknown[] } = {}) {
    return (url: URL): Route | undefined => {
        const path = url.pathname;
        if (path.endsWith("/lookup")) return { body: { data: o.mod ?? project() } };
        if (path.endsWith("/files")) {
            const file_name = `${url.searchParams.get("platform")}.jar`;
            return {
                body: {
                    data: [
                        { file_name, release_type: "beta", released_at: "2026-01-02T03:04:05Z" },
                    ],
                },
            };
        }
        if (path.endsWith("/dependencies")) {
            return { body: { data: [], incompatible: o.incompatible ?? [] } };
        }
        if (path.endsWith("/similar")) return { body: { data: o.similar ?? [] } };
        return undefined;
    };
}

test("info shows the rating, pages and newest files", async () => {
    const { fetchImpl, calls } = stub(modRoutes());
    const text = (await modInfo(createModdexClient({ fetchImpl }), lock(), TARGET, "mod-a")).join(
        "\n",
    );
    assert.match(text, /^Mod A\n {2}Does things\n {2}In the pack +no\n/);
    assert.match(text, /4\.5\/5 from 3 ratings, 1 written: https:\/\/moddex\.gg\/mod\/a#reviews/);
    assert.match(text, /https:\/\/modrinth\.com\/mod\/mod-a\n +modrinth\.jar \(beta, 2026-01-02\)/);
    assert.match(text, /curseforge\.jar/);
    assert.match(text, /declares none/);
    const files = calls.find((c) => c.url.pathname.endsWith("/files"))!.url.searchParams;
    assert.equal(files.get("minecraft_version"), "1.21.1");
    assert.equal(files.get("loader"), "neoforge");
});

test("a slug in the pack is looked up by its platform ID", async () => {
    const { fetchImpl, calls } = stub(modRoutes());
    const lines = await modInfo(
        createModdexClient({ fetchImpl }),
        lock(locked("mod-a", "AAAA")),
        TARGET,
        "mod-a",
    );
    assert.equal(calls[0]!.url.searchParams.get("modrinth_id"), "AAAA");
    assert.match(lines.join("\n"), /In the pack +yes/);
});

test("a slug falls back to CurseForge, and a link is passed on", async () => {
    const routes = modRoutes();
    const { fetchImpl, calls } = stub((url) =>
        url.searchParams.has("modrinth_slug") ? undefined : routes(url),
    );
    const client = createModdexClient({ fetchImpl });
    await modInfo(client, lock(), TARGET, "a-mod");
    assert.equal(calls[1]!.url.searchParams.get("curseforge_slug"), "a-mod");
    calls.length = 0;
    await modInfo(client, lock(), TARGET, "https://modrinth.com/mod/mod-a");
    assert.equal(calls[0]!.url.searchParams.get("url"), "https://modrinth.com/mod/mod-a");
});

test("conflicts are only with mods in the pack, matched on either platform", async () => {
    const dep = (name: string, modrinth_id: string | null, curseforge_id: number | null) => ({
        name,
        modrinth_id,
        curseforge_id,
        project: null,
    });
    const { fetchImpl } = stub(
        modRoutes({
            incompatible: [
                dep("By Modrinth", "BBBB", null),
                dep("By CurseForge", null, 33),
                {
                    ...dep("By ModDex", "OLD", null),
                    project: { modrinth: { id: "DDDD" }, curseforge: null },
                },
                dep("Elsewhere", "ZZZZ", null),
            ],
        }),
    );
    const pack = lock(locked("b", "BBBB"), locked("c", "CCCC", "33"), locked("d", "DDDD"));
    const lines = await modInfo(createModdexClient({ fetchImpl }), pack, TARGET, "mod-a");
    const row = lines.find((l) => l.includes("Conflicts"))!;
    assert.match(row, /: By Modrinth, By CurseForge, By ModDex$/);
});

test("similar mods must fit the pack; those in it are marked", async () => {
    const other = (name: string, id: string, o = {}) =>
        project({ name, modrinth: { id, slug: name, url: "u" }, curseforge: null, ...o });
    const { fetchImpl } = stub(
        modRoutes({
            similar: [
                other("fits", "F"),
                other("fabric-only", "X", { loaders: [{ slug: "fabric" }] }),
                other("old", "O", { minecraft_versions: ["1.12.2"] }),
                other("gone", "G", { available: false }),
                other("mine", "M"),
            ],
        }),
    );
    const client = createModdexClient({ fetchImpl });
    const text = (await modInfo(client, lock(locked("mine", "M")), TARGET, "mod-a")).join("\n");
    assert.match(text, /fits \(Modrinth fits; 4\.5\/5 from 3 ratings\)/);
    assert.match(text, /mine \(.*; in the pack\)/);
    assert.doesNotMatch(text, /fabric-only|old|gone/);
});

test("missing and delisted pages, no file and no rating are said", async () => {
    const routes = modRoutes({
        mod: project({
            rating: { average: null, count: 0, written_count: 0 },
            modrinth: null,
            curseforge: { id: 1, slug: "a", url: null, delisted_at: "2026-01-01" },
        }),
    });
    const { fetchImpl, calls } = stub((url) =>
        url.pathname.endsWith("/files") ? { body: { data: [] } } : routes(url),
    );
    const client = createModdexClient({ fetchImpl });
    const text = (await modInfo(client, lock(), TARGET, "mod-a")).join("\n");
    assert.match(text, /Rating +not rated\n/);
    assert.match(text, /Modrinth +not listed\n/);
    assert.match(text, /CurseForge +delisted\n +no neoforge file for 1\.21\.1/);
    assert.ok(!calls.some((c) => c.url.searchParams.get("platform") === "modrinth"));
});

test("control characters in names do not reach the terminal", async () => {
    const { fetchImpl } = stub(modRoutes({ mod: project({ name: "A\u001b[31m\nB\u202e" }) }));
    const client = createModdexClient({ fetchImpl });
    assert.equal((await modInfo(client, lock(), TARGET, "a"))[0], "A [31m B");
});

test("an unknown mod is its own error", async () => {
    const client = createModdexClient({ fetchImpl: stub(() => undefined).fetchImpl });
    await assert.rejects(
        modInfo(client, lock(), TARGET, "nope"),
        (e: BastionError) => e instanceof BastionError && /moddex-mod-not-found/.test(e.docs!),
    );
});

test("the token is optional and sent as a bearer token", async () => {
    for (const [token, expected] of [
        ["t", "Bearer t"],
        [" ", undefined],
        [undefined, undefined],
    ] as const) {
        const { fetchImpl, calls } = stub(modRoutes());
        await createModdexClient({ fetchImpl, token }).lookup("modrinth_slug", "a");
        assert.equal(calls[0]!.headers["Authorization"], expected);
    }
});

test("HTTP failures map to their troubleshooting section", async () => {
    for (const [route, docs, hint] of [
        [{ status: 429, headers: { "Retry-After": "12" } }, /#moddex-rate-limited$/, /12 seconds/],
        [{ status: 429 }, /#moddex-rate-limited$/, /a minute/],
        [{ status: 401 }, /#moddex-auth$/, /MODDEX_TOKEN/],
        [{ status: 503 }, /#moddex-request-failed$/, /later/],
        [{ status: 200, body: "<html>" }, /#moddex-request-failed$/, /later/],
    ] as [Route, RegExp, RegExp][]) {
        const client = createModdexClient({ fetchImpl: stub(() => route).fetchImpl });
        await assert.rejects(client.lookup("modrinth_slug", "a"), (e: BastionError) => {
            assert.match(e.docs!, docs);
            assert.match(e.hint!, hint);
            return true;
        });
    }
});

test("a network failure is reported as unreachable", async () => {
    const fetchImpl = (async () => {
        throw new TypeError("fetch failed");
    }) as typeof fetch;
    await assert.rejects(
        createModdexClient({ fetchImpl }).lookup("modrinth_slug", "a"),
        (e: BastionError) => e.docs!.endsWith("#moddex-unreachable"),
    );
});

const NONE = { modrinth: {}, curseforge: {} };
const single = (platform: string, slug: string, id: string, file = `${slug}.jar`): LockProject => ({
    pakku_id: slug,
    type: "MOD",
    slug: { [platform]: slug },
    name: { [platform]: slug },
    id: { [platform]: id },
    files: [{ type: platform, id: "1", file_name: file }],
});
/** ModDex as in modRoutes: mod-a on Modrinth is a-mod on CurseForge, with `<platform>.jar`. */
const suggest = (projects: LockProject[], bundled = NONE, mod?: unknown) =>
    linkSuggestions(
        createModdexClient({ fetchImpl: stub(modRoutes({ mod })).fetchImpl }),
        lock(...projects),
        bundled,
    );

test("a pair is suggested in Modrinth=CurseForge order from either platform, once", async () => {
    const mr = single("modrinth", "mod-a", "AAAA", "curseforge.jar");
    const cf = single("curseforge", "a-mod", "11", "modrinth.jar");
    for (const projects of [[mr], [cf], [mr, cf]]) {
        assert.equal((await suggest(projects))[1], "  task mods:link -- mod-a=a-mod");
    }
});

test("no pair for another file, a bundled mod, the same slug, a delisted page or odd slugs", async () => {
    const mod = single("modrinth", "mod-a", "AAAA", "curseforge.jar");
    assert.deepEqual(await suggest([single("modrinth", "mod-a", "AAAA", "other.jar")]), []);
    assert.deepEqual(await suggest([mod], { ...NONE, curseforge: { "mod-a": "MIT" } }), []);
    assert.equal((await suggest([mod], { ...NONE, modrinth: { "mod-a": "MIT" } })).length, 2);
    for (const page of [
        { slug: "mod-a", url: "u" },
        { slug: "a-mod", url: "u", delisted_at: "2026-01-01" },
        { slug: "a-mod", url: null },
        { slug: "$(rm)", url: "u" },
        null,
    ]) {
        const project_ = project({ curseforge: page && { id: 11, ...page } });
        assert.deepEqual(await suggest([mod], NONE, project_), []);
    }
});

test("mods ModDex cannot answer for do not hide the others", async () => {
    const routes = modRoutes();
    const { fetchImpl } = stub((url) =>
        url.searchParams.get("modrinth_id") === "DOWN" ? { status: 503 } : routes(url),
    );
    const lines = await linkSuggestions(
        createModdexClient({ fetchImpl }),
        lock(
            single("modrinth", "down", "DOWN"),
            single("modrinth", "mod-a", "AAAA", "curseforge.jar"),
        ),
        NONE,
    );
    assert.equal(lines[1], "  task mods:link -- mod-a=a-mod");
});
