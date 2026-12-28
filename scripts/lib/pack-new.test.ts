import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { BastionError } from "./errors.ts";
import { freshChangelog } from "./changelog.ts";
import { run } from "./exec.ts";
import { parseGithubRemote } from "./modrinth.ts";
import { emptyPackMeta, readPackMeta } from "./pack-meta.ts";
import { defaultHelpLink, newPack, renderCrashAssistantConfig } from "./pack-new.ts";
import { BASE_OPTIONS } from "./pack-baseline.ts";
import { listPacks } from "./packs.ts";

const CA = "config/crash_assistant/config.toml";
const caToml = [
    "[general]",
    '\thelp_link = "https://github.com/old/pack/issues"',
    '\tformulation_type = "GITHUB"',
    "\t#modpack_name = comment",
    '\tmodpack_name = "Source"',
    '\tmodpack_creators = ["Old"]',
    "\tkill_old_app = true",
    "",
].join("\n");
const config = {
    name: "Source",
    version: "1.2.3",
    author: "Old",
    overrides: ["config"],
    projects: { probejs: { side: "CLIENT", export: false } },
};

let root: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
function put(rel: string, text: string) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
}
const lock = JSON.stringify({
    target: "modrinth",
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "1" },
    projects: [{ slug: { modrinth: "default-options" } }],
});
const defaults = BASE_OPTIONS.map((key) => `${key}:x\n`).join("");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pack-new-"));
    git("init", "-q");
    put("packs/.gitignore", "/*/mods/\n");
    put("packs/source/pakku.json", JSON.stringify(config));
    put("packs/source/pakku-lock.json", lock);
    put("packs/source/config/defaultoptions/options.txt", defaults);
    put("packs/source/site.json", '{"tagline":"Source\'s own words"}');
    put("packs/source/CHANGELOG.md", "old history");
    put(`packs/source/${CA}`, caToml);
    put("packs/source/kubejs/server_scripts/a.js", "// a");
    put("packs/source/mods/x.jar", "ignored");
    git("add", ".");
    put("packs/source/untracked.txt", "not committed");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("copies tracked files and writes fresh metadata", async () => {
    await newPack(root, {
        id: "tea",
        from: "source",
        name: "Engineer's Tea",
        author: "Ann",
        creators: "Ann_1, bob",
        description: 'A "cozy" pack',
    });
    assert.deepEqual(listPacks(root), ["source", "tea"]);
    const cfg = JSON.parse(read("packs/tea/pakku.json"));
    assert.deepEqual(cfg, {
        ...config,
        name: "Engineer's Tea",
        author: "Ann",
        description: 'A "cozy" pack',
        version: "0.0.0-dev",
    });
    assert.equal(read("packs/tea/pakku-lock.json"), lock);
    assert.equal(read("packs/tea/config/defaultoptions/options.txt"), defaults);
    assert.equal(read("packs/tea/kubejs/server_scripts/a.js"), "// a");
    assert.equal(read("packs/tea/CHANGELOG.md"), freshChangelog());
    assert.match(read("packs/tea/README.md"), /^# Engineer's Tea$/m);
    assert.match(read("packs/tea/README.md"), /PACK=tea/);
    assert.deepEqual(readPackMeta(join(root, "packs/tea")), emptyPackMeta());
    assert.equal(existsSync(join(root, "packs/tea/site.json")), false);
    assert.equal(existsSync(join(root, "packs/tea/mods")), false);
    assert.equal(existsSync(join(root, "packs/tea/untracked.txt")), false);
    const ca = read(`packs/tea/${CA}`);
    assert.match(ca, /^\tmodpack_name = "Engineer's Tea"$/m);
    assert.match(ca, /^\tmodpack_creators = \["Ann_1", "bob"\]$/m);
    assert.match(ca, /^\thelp_link = "CHANGE_ME"$/m);
    assert.match(ca, /^\tformulation_type = "DISCORD"$/m);
    assert.match(ca, /kill_old_app = true/);
    // the source pack is untouched
    assert.equal(read("packs/source/pakku.json"), JSON.stringify(config));
    assert.equal(read(`packs/source/${CA}`), caToml);
});

test("without flags the source pack's identity does not carry over", async () => {
    await newPack(root, { id: "green-tea", from: "source" });
    const cfg = JSON.parse(read("packs/green-tea/pakku.json"));
    assert.equal(cfg.name, "Green Tea");
    assert.equal("author" in cfg, false);
    assert.match(read(`packs/green-tea/${CA}`), /^\tmodpack_creators = \["CHANGE_ME"\]$/m);
});

test("bad input leaves nothing behind", async () => {
    const before = readdirSync(join(root, "packs")).sort();
    const cases: [Parameters<typeof newPack>[1], string][] = [
        [{ id: "../x", from: "source" }, "pack-id-invalid"],
        [{ id: "Tea", from: "source" }, "pack-id-invalid"],
        [{ id: "tea", from: "nope" }, "pack-not-found"],
        [{ id: "source", from: "source" }, "pack-exists"],
        [{ id: "tea", from: "source", name: "a\nb" }, "packs-new-invalid-input"],
        [{ id: "tea", from: "source", author: " " }, "packs-new-invalid-input"],
        [{ id: "tea", from: "source", creators: "Ann," }, "packs-new-invalid-input"],
    ];
    for (const [options, anchor] of cases) {
        await assert.rejects(
            newPack(root, options),
            (e: unknown) => e instanceof BastionError && (e.docs ?? "").endsWith(`#${anchor}`),
            anchor,
        );
    }
    assert.deepEqual(readdirSync(join(root, "packs")).sort(), before);
});

test("a failure while writing removes the temporary folder", async () => {
    put("packs/source/pakku.json", "{broken");
    const before = readdirSync(join(root, "packs")).sort();
    await assert.rejects(newPack(root, { id: "tea", from: "source" }), BastionError);
    assert.deepEqual(readdirSync(join(root, "packs")).sort(), before);
});

test("a source pack below the baseline is refused and leaves nothing behind", async () => {
    put("packs/source/config/defaultoptions/options.txt", "autoJump:false\n");
    const before = readdirSync(join(root, "packs")).sort();
    await assert.rejects(
        newPack(root, { id: "tea", from: "source" }),
        (e: unknown) => e instanceof BastionError && /default-options-missing/.test(e.docs!),
    );
    assert.deepEqual(readdirSync(join(root, "packs")).sort(), before);
});

test("an uncommitted source pack is refused", async () => {
    put("packs/fresh/pakku.json", JSON.stringify(config));
    await assert.rejects(newPack(root, { id: "tea", from: "fresh" }), /not tracked by Git/);
    assert.equal(existsSync(join(root, "packs/tea")), false);
});

test("Crash Assistant: GitHub links use GitHub wording and values are escaped", () => {
    const out = renderCrashAssistantConfig(caToml, {
        name: String.raw`Say "hi" \o/`,
        creators: "Ann",
        description: "d",
        helpLink: "https://github.com/ann/pack/issues",
    });
    assert.ok(out.includes("\tmodpack_name = " + String.raw`"Say \"hi\" \\o/"`));
    assert.match(out, /^\thelp_link = "https:\/\/github\.com\/ann\/pack\/issues"$/m);
    assert.match(out, /^\tformulation_type = "GITHUB"$/m);
    assert.match(out, /^\t#modpack_name = comment$/m);
});

test("parseGithubRemote handles https and ssh remotes", () => {
    assert.deepEqual(parseGithubRemote("https://github.com/ann/pack.git\n"), {
        owner: "ann",
        repo: "pack",
    });
    assert.deepEqual(parseGithubRemote("git@github.com:ann/pack"), { owner: "ann", repo: "pack" });
    assert.equal(parseGithubRemote("https://gitlab.com/ann/pack"), null);
});

test("defaultHelpLink derives the issues URL from a GitHub origin", async () => {
    assert.equal(await defaultHelpLink(root), undefined);
    await run("git", ["remote", "add", "origin", "git@github.com:ann/pack.git"], { cwd: root });
    assert.equal(await defaultHelpLink(root), "https://github.com/ann/pack/issues");
    await run("git", ["remote", "set-url", "origin", "https://example.com/x/y.git"], { cwd: root });
    assert.equal(await defaultHelpLink(root), undefined);
});
