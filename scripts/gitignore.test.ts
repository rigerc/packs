import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

const root = resolve(import.meta.dirname, "..");
let repo: string;

// A scratch repository holding only our .gitignore files, so neither the developer's global
// excludes nor files in the real checkout affect the answer.
before(() => {
    repo = mkdtempSync(join(tmpdir(), "bastion-ignore-"));
    execFileSync("git", ["init", "-q", repo]);
    mkdirSync(join(repo, "packs"));
    copyFileSync(join(root, ".gitignore"), join(repo, ".gitignore"));
    copyFileSync(join(root, "packs", ".gitignore"), join(repo, "packs", ".gitignore"));
});
after(() => rmSync(repo, { recursive: true, force: true }));

const ignored = (path: string) =>
    spawnSync("git", ["-c", "core.excludesFile=", "check-ignore", "--no-index", "-q", "--", path], {
        cwd: repo,
    }).status === 0;

test("generated, personal and secret files are ignored in every pack", () => {
    for (const path of [
        "options.txt",
        "mods/x.jar",
        "resourcepacks/x.zip",
        "shaderpacks/x.zip",
        "datapacks/x.zip",
        "saves/world/level.dat",
        "build/modrinth/x.mrpack",
        "config/sodium-options.json",
    ]) {
        for (const pack of ["bastionpack", "other"]) {
            assert.ok(ignored(`packs/${pack}/${path}`), `${pack}/${path} must be ignored`);
        }
    }
    assert.ok(ignored("server/.env"));
    assert.ok(ignored("server/bastionpack.env"));
});

test("shipped files stay tracked", () => {
    for (const path of [
        "config/defaultoptions/options.txt",
        "kubejs/config/web_server.json", // committed switched off, so KubeJS starts no server
        "config/defaultoptions/extra/config/some-client.toml",
        ".pakku/overrides/mods/x.jar",
        "icon.png",
        "pakku.json",
        "pakku-lock.json",
        "pack.json",
    ]) {
        assert.ok(!ignored(`packs/bastionpack/${path}`), `${path} must not be ignored`);
    }
    assert.ok(!ignored("server/.env.example"));
});
