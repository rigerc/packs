import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "../errors.ts";
import { makeDeps, makePack, makeRoot, onModrinth, put } from "./fixture.ts";
import { addVersions, gitFiles, inventoryConfigs, loadPage, readSiteJson } from "./page.ts";

let root: string;
beforeEach(() => {
    root = makeRoot();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const load = (pack: ReturnType<typeof makePack>, deps = makeDeps()) =>
    loadPage(root, pack, {}, deps);

test("shows exported projects with their Modrinth metadata, by name", async () => {
    const pack = makePack(root, "tea", {
        projects: [
            onModrinth("B"),
            onModrinth("Dev", { export: false }),
            onModrinth("Off"),
            onModrinth("A"),
        ],
        config: { projects: { off: { export: false }, b: { side: "CLIENT", type: "SHADER" } } },
    });
    const meta = { A: { title: "Zebra", categories: ["mobs"], icon_url: "https://x.example/i" } };
    const found = await load(pack, makeDeps(meta, {}, ["tea/1.0.0", "tea/1.2.0", "other/9.0.0"]));
    assert.deepEqual(
        found.projects.map((p) => [p.name, p.type, p.side, p.links[0]!.url]),
        [
            ["B", "SHADER", "CLIENT", "https://modrinth.com/shader/b"],
            ["Zebra", "MOD", "BOTH", "https://modrinth.com/mod/a"],
        ],
    );
    assert.deepEqual(found.projects[1]!.categories, ["mobs"]);
    assert.equal(found.version, "1.2.0");
    assert.equal(found.loader, "NeoForge 21.1.1");
    assert.deepEqual(found.platforms, ["CurseForge", "Modrinth"]);
});

test("a pack without a release has no version", async () => {
    assert.equal((await load(makePack(root, "tea"))).version, null);
});

test("Pakku's placeholders are neither names nor links", async () => {
    const pack = makePack(root, "tea", {
        projects: [
            {
                pakku_id: "x",
                name: { curseforge: "project-12" },
                slug: { curseforge: "project-12" },
            },
        ],
    });
    const [project] = (await load(pack)).projects;
    assert.equal(project!.name, "Unnamed mod");
    assert.deepEqual(project!.links, []);
});

test("needs come from both platforms and from links", async () => {
    const pack = makePack(root, "tea", {
        projects: [
            onModrinth("A", {
                files: [
                    { type: "modrinth", file_name: "a.jar", required_dependencies: ["C", "gone"] },
                ],
            }),
            onModrinth("B", { pakku_links: ["pakku-C", "pakku-B"] }),
            onModrinth("C"),
        ],
    });
    assert.deepEqual(
        (await load(pack)).projects.map((project) => project.needs),
        [[2], [2], []],
    );
});

test("versions are asked for by hash, and kept", async () => {
    const pack = makePack(root, "tea", { projects: [onModrinth("A"), onModrinth("B")] });
    const deps = makeDeps({}, { "hash-a": "1.5" });
    const found = await addVersions(pack, await load(pack, deps), {}, deps);
    assert.deepEqual(
        found.projects.map((project) => project.version),
        ["1.5", ""],
    );
});

test("lists the config files the pack ships, and nothing else", () => {
    const { groups, inventory } = inventoryConfigs(
        { name: "x", version: "1", overrides: ["config", "!config/secret/**", "options.txt"] },
        [
            "config/a.toml",
            "config/.hidden/b.toml",
            "config/secret/c.toml",
            "config/embersquesting/books/main/chapters/one/spoiler.json",
            "options.txt",
            "README.md",
            ".pakku/overrides/config/d.toml",
            ".pakku/overrides/mods/own.jar",
        ],
    );
    assert.deepEqual(groups, [
        { name: "config", files: ["a.toml"] },
        { name: "Game folder", files: ["options.txt"] },
        { name: ".pakku/overrides", files: ["config/d.toml"] },
    ]);
    // Known, so that quests are found, but not listed.
    assert.ok([...inventory].some((file) => file.endsWith("spoiler.json")));
    assert.ok(![...inventory].some((file) => file.includes("secret")));
});

test("files that Git ignores never reach the page", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    put(root, ".gitignore", "local.toml\n");
    put(root, "packs/tea/config/local.toml", "");
    put(root, "packs/tea/config/shared é.toml", "");
    assert.deepEqual(await gitFiles(join(root, "packs/tea")), ["config/shared é.toml"]);
});

const failsWith = (site: unknown, message: RegExp) => {
    const pack = makePack(root, "tea", { site });
    assert.throws(
        () => readSiteJson(pack),
        (e: BastionError) => {
            assert.ok(e instanceof BastionError);
            assert.match(e.message, message);
            assert.match(e.docs!, /#site-json-invalid$/);
            return true;
        },
    );
};

test("site.json names its mistakes", () => {
    failsWith("{", /not valid JSON/);
    failsWith([], /the file must be an object/);
    failsWith({ taglin: "x" }, /unknown keys: taglin/);
    failsWith({ tagline: "" }, /tagline must be a non-empty string/);
    failsWith({ tagline: "x".repeat(161) }, /tagline is longer than 160/);
    failsWith({ listed: "no" }, /listed must be true or false/);
    failsWith({ links: [{ label: "x" }] }, /links\[0\] needs url/);
    for (const url of ["http://x.example", "javascript:alert(1)", "https://", "https://a b"]) {
        failsWith({ links: [{ label: "x", url }] }, /https URL/);
    }
    for (const file of ["../x", "/etc/passwd", "C:\\x"]) {
        failsWith({ configs: [{ name: "a", description: "b", file }] }, /unsafe path/);
    }
});

test("a highlighted config must be one that the pack ships", async () => {
    const files = { "config/a.toml": "", "notes.txt": "" };
    const site = (file: string) => ({ configs: [{ name: "A", description: "B", file }] });
    const config = { overrides: ["config"] };
    const good = makePack(root, "tea", { config, files, site: site("config/a.toml") });
    assert.equal((await load(good)).configs[0]!.file, "config/a.toml");
    const bad = makePack(root, "tea", { config, files, site: site("notes.txt") });
    await assert.rejects(load(bad), /names a file the pack does not ship: notes\.txt/);
});
