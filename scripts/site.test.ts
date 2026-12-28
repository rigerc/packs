import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { makeDeps, makePack, makeRoot, onModrinth, put } from "./lib/site/fixture.ts";
import { buildPage, buildSite, modrinthLookups, parseSiteArgs } from "./site.ts";

let root: string;
beforeEach(() => {
    root = makeRoot();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (file: string) => readFileSync(join(root, "site", file), "utf8");
const exists = (file: string) => existsSync(join(root, "site", file));

test("arguments: flags, a path from where the user is, and nothing else", () => {
    assert.deepEqual(parseSiteArgs(["--require-meta", "--minecraft-jar", "a.jar"], "/here"), {
        refreshMeta: undefined,
        requireMeta: true,
        refreshNames: undefined,
        minecraftJar: "/here/a.jar",
    });
    assert.throws(() => parseSiteArgs(["tea"], "/"), /tea/);
    assert.throws(() => parseSiteArgs(["--nope"], "/"), /--nope/);
});

test("Modrinth is asked a batch at a time", async () => {
    const sizes: number[] = [];
    const lookups = modrinthLookups({
        getProjects: async (ids) => {
            sizes.push(ids.length);
            return ids.map((id) => ({ id }) as never);
        },
        getVersionsByHash: async (hashes) =>
            Object.fromEntries(hashes.map((h) => [h, { id: h, version_number: `v-${h}` }])),
    });
    const ids = Array.from({ length: 250 }, (_, at) => String(at));
    assert.equal((await lookups.fetchProjects(ids)).size, 250);
    assert.deepEqual(sizes, [100, 100, 50]);
    assert.equal((await lookups.fetchVersions(["x"])).get("x"), "v-x");
});

test("the site has a front page and a page for each listed pack, linked both ways", async () => {
    makePack(root, "b", { projects: [onModrinth("T")] });
    makePack(root, "a", { projects: [onModrinth("T")] });
    makePack(root, "wip", { site: { listed: false } });
    await buildSite(root, {}, makeDeps());
    assert.deepEqual(readdirSync(join(root, "site")).sort(), [
        "a",
        "b",
        "cabin-OFL.txt",
        "cabin.woff2",
        "index.html",
    ]);
    assert.match(read("index.html"), /href="a\/index\.html"/);
    assert.match(read("index.html"), /1 of 1 are in more than one pack/);
    assert.doesNotMatch(read("index.html"), /wip/);
    assert.match(read("a/index.html"), /href="\.\.\/index\.html#line=a"/);
    assert.ok(exists("a/cabin.woff2"));
});

test("one page at a time only links to what is there", async () => {
    const tea = makePack(root, "tea");
    const wip = makePack(root, "wip", { site: { listed: false } });
    await buildPage(root, tea, {}, makeDeps());
    assert.doesNotMatch(read("tea/index.html"), /\.\.\/index\.html/);
    await buildSite(root, {}, makeDeps());
    await buildPage(root, tea, {}, makeDeps());
    assert.match(read("tea/index.html"), /href="\.\.\/index\.html" target/);
    assert.doesNotMatch(read("tea/index.html"), /#line=tea/);
    await buildPage(root, wip, {}, makeDeps());
    assert.doesNotMatch(read("wip/index.html"), /\.\.\/index\.html/);
});

test("building twice gives the same bytes", async () => {
    makePack(root, "a", { projects: [onModrinth("T")] });
    await buildSite(root, {}, makeDeps());
    const before = read("index.html") + read("a/index.html");
    await buildSite(root, {}, makeDeps());
    assert.equal(read("index.html") + read("a/index.html"), before);
});

test("pages of packs that are gone are removed, and nothing else", async () => {
    makePack(root, "a");
    makePack(root, "gone");
    makePack(root, "kept");
    await buildSite(root, {}, makeDeps());
    for (const id of ["gone", "kept"]) rmSync(join(root, "packs", id), { recursive: true });
    put(root, "site/kept/mine.txt", "mine");
    put(root, "site/foreign/index.html", "<p>not ours</p>");
    await buildSite(root, {}, makeDeps());
    assert.equal(exists("gone"), false);
    assert.deepEqual(readdirSync(join(root, "site/kept")), ["mine.txt"]);
    assert.ok(exists("foreign/index.html"));
});

test("a failure keeps the old site", async () => {
    makePack(root, "a", { projects: [onModrinth("T")] });
    await buildSite(root, {}, makeDeps());
    const before = read("a/index.html");
    makePack(root, "a", { projects: [onModrinth("New")], config: { name: "Renamed" } });
    const offline = {
        ...makeDeps(),
        fetchProjects: async () => {
            throw new Error("offline");
        },
    };
    await assert.rejects(buildSite(root, { requireMeta: true }, offline), /offline/);
    assert.equal(read("a/index.html"), before);
    await buildSite(root, {}, offline);
    assert.match(read("a/index.html"), /Renamed/);
});

test("a site needs a pack to list", async () => {
    makePack(root, "wip", { site: { listed: false } });
    await assert.rejects(buildSite(root, {}, makeDeps()), /no packs to list/);
    assert.equal(exists("index.html"), false);
});
