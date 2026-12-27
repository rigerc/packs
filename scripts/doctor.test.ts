import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
    checkConfigProjects,
    checkCrashAssistant,
    checkDefaultOptions,
    checkPandora,
    compareSides,
    findDuplicateOverrides,
    parseCrashAssistantConfig,
    runDoctor,
} from "./doctor.ts";
import type { LockProject, PakkuConfig, PakkuLock } from "./lib/lock.ts";
import type { ModrinthProject } from "./lib/modrinth.ts";
import { linkInstance } from "./pandora.ts";

function proj(slug: string, id: string, side?: LockProject["side"]): LockProject {
    return {
        pakku_id: `pk-${slug}`,
        type: "MOD",
        side,
        slug: { modrinth: slug },
        name: { modrinth: slug.toUpperCase() },
        id: { modrinth: id },
        files: [],
    };
}
const lockOf = (...projects: LockProject[]): PakkuLock => ({
    target: "modrinth",
    mc_versions: ["1.21.1"],
    loaders: { neoforge: "21.1.264" },
    projects,
});
const mr = (slug: string, id: string, client: string, server: string): ModrinthProject => ({
    id,
    slug,
    title: slug,
    downloads: 1,
    client_side: client,
    server_side: server,
    updated: "",
    license: { id: "MIT" },
});
const cfg = (
    projects?: PakkuConfig["projects"],
    extra: Partial<PakkuConfig> = {},
): PakkuConfig => ({
    name: "t",
    version: "0",
    projects,
    ...extra,
});

test("client-only mod with side BOTH warns with the exact snippet", () => {
    const f = compareSides(lockOf(proj("sodium", "AANobbMI", "BOTH")), cfg(), [
        mr("sodium", "AANobbMI", "required", "unsupported"),
    ]);
    assert.equal(f.length, 1);
    assert.equal(f[0]!.level, "warn");
    assert.ok(f[0]!.message.includes('"sodium": { "side": "CLIENT" }'));
    assert.equal(f[0]!.docs, "docs/guides/wrong-mod-side.md");
});

test("config override already CLIENT: no finding", () => {
    const f = compareSides(
        lockOf(proj("sodium", "AANobbMI", "BOTH")),
        cfg({ sodium: { side: "CLIENT" } }),
        [mr("sodium", "AANobbMI", "required", "unsupported")],
    );
    assert.deepEqual(f, []);
});

test("Create: lock SERVER but Modrinth optional/required expects BOTH", () => {
    const f = compareSides(lockOf(proj("create", "LNytGWDc", "SERVER")), cfg(), [
        mr("create", "LNytGWDc", "optional", "required"),
    ]);
    assert.equal(f.length, 1);
    assert.ok(f[0]!.message.includes('"create": { "side": "BOTH" }'));
});

test("server-only mod matching lock SERVER: no finding", () => {
    const f = compareSides(lockOf(proj("noisium", "KuNKN7d2", "SERVER")), cfg(), [
        mr("noisium", "KuNKN7d2", "unsupported", "required"),
    ]);
    assert.deepEqual(f, []);
});

test("explicit config restriction of a both-sides mod is not flagged", () => {
    const f = compareSides(
        lockOf(proj("probejs", "abc", "CLIENT")),
        cfg({ probejs: { side: "CLIENT" } }),
        [mr("probejs", "abc", "required", "required")],
    );
    assert.deepEqual(f, []);
});

test("config key may be the project id", () => {
    const f = compareSides(
        lockOf(proj("sodium", "AANobbMI")),
        cfg({ AANobbMI: { side: "CLIENT" } }),
        [mr("sodium", "AANobbMI", "required", "unsupported")],
    );
    assert.deepEqual(f, []);
});

let root: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "doctor-test-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (rel: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), "x");
};

test("duplicate override file names the file", () => {
    put("config/foo.toml");
    put(".pakku/server-overrides/config/foo.toml");
    put(".pakku/server-overrides/config/only-server.toml");
    const f = findDuplicateOverrides(root, cfg(undefined, { overrides: ["config", "!config/x"] }));
    assert.equal(f.length, 1);
    assert.equal(f[0]!.level, "warn");
    assert.ok(f[0]!.message.includes("config/foo.toml"));
});

test("no server-overrides dir: no findings", () => {
    assert.deepEqual(findDuplicateOverrides(root, cfg(undefined, { overrides: ["config"] })), []);
});

test("stale config project warns; slug, name and id keys are fine", () => {
    const lock = lockOf(proj("sodium", "AANobbMI"));
    const f = checkConfigProjects(
        lock,
        cfg({
            oldmod: { side: "CLIENT" },
            sodium: {},
            SODIUM: {},
            AANobbMI: {},
        }),
    );
    assert.equal(f.length, 1);
    assert.equal(f[0]!.level, "warn");
    assert.ok(f[0]!.message.includes("oldmod"));
});

test("negated override is applied", () => {
    put("config/x/a.toml");
    put(".pakku/server-overrides/config/x/a.toml");
    const f = findDuplicateOverrides(root, cfg(undefined, { overrides: ["config", "!config/x"] }));
    assert.deepEqual(f, []);
});

test("glob override entries match", () => {
    put("config/sub/a.toml");
    put(".pakku/server-overrides/config/sub/a.toml");
    const f = findDuplicateOverrides(root, cfg(undefined, { overrides: ["config/**/*.toml"] }));
    assert.equal(f.length, 1);
    assert.ok(f[0]!.message.includes("config/sub/a.toml"));
});

test("unknown Modrinth side is skipped", () => {
    const f = compareSides(lockOf(proj("m", "id1", "SERVER")), cfg(), [
        mr("m", "id1", "unknown", "required"),
    ]);
    assert.deepEqual(f, []);
});

test("malformed lock still reports tool checks and a lock error", async () => {
    writeFileSync(join(root, "pakku-lock.json"), "{nope");
    writeFileSync(join(root, "pakku.json"), JSON.stringify({ name: "t", version: "0" }));
    const f = await runDoctor(root, [{ id: "t", dir: root }], join(root, "pandora"));
    assert.ok(f.some((x) => x.message.includes("Node")));
    assert.ok(f.some((x) => x.level === "error" && x.message.includes("pakku-lock.json")));
});

const CA = "config/crash_assistant/config.toml";
const caToml = (link: string, creators: string) =>
    `[general]\r\n\t#help_link = "ignored"\r\n\thelp_link = ${link}\r\n[modpack_modlist]\r\n\tmodpack_creators = ${creators}\r\n`;
const withCa = lockOf(proj("crash-assistant", "ca1"));
const putCa = (text: string) => {
    mkdirSync(join(root, "config/crash_assistant"), { recursive: true });
    writeFileSync(join(root, CA), text);
};

test("parseCrashAssistantConfig reads help_link and creators, ignoring comments", () => {
    assert.deepEqual(parseCrashAssistantConfig(caToml('"https://x.dev"', '["a", "b\\"c"]')), {
        helpLink: "https://x.dev",
        creators: ["a", 'b"c'],
    });
    assert.deepEqual(parseCrashAssistantConfig(caToml('"x"', "[]")).creators, []);
    assert.deepEqual(parseCrashAssistantConfig("[general]\n"), {});
});

test("Crash Assistant placeholders produce two separate warnings with docs anchors", () => {
    putCa(caToml('"CHANGE_ME"', '["CHANGE_ME"]'));
    const f = checkCrashAssistant(root, withCa);
    assert.equal(f.length, 2);
    assert.ok(
        f.every(
            (x) => x.level === "warn" && x.message.includes("config/crash_assistant/config.toml"),
        ),
    );
    assert.ok(f[0]!.docs!.endsWith("#crash-assistant-creators"));
    assert.ok(f[1]!.docs!.endsWith("#crash-assistant-help-link"));
});

test("empty creators warn; real values do not", () => {
    putCa(caToml('"https://x.dev"', "[]"));
    const f = checkCrashAssistant(root, withCa);
    assert.equal(f.length, 1);
    assert.ok(f[0]!.docs!.endsWith("#crash-assistant-creators"));
    putCa(caToml('"https://x.dev"', '["Ann"]'));
    assert.deepEqual(checkCrashAssistant(root, withCa), []);
});

test("Crash Assistant check is skipped without the mod or without the file", () => {
    putCa(caToml('"CHANGE_ME"', "[]"));
    assert.deepEqual(checkCrashAssistant(root, lockOf(proj("sodium", "s1"))), []);
    rmSync(join(root, CA));
    assert.deepEqual(checkCrashAssistant(root, withCa), []);
});

const DEFAULTS = "config/defaultoptions/options.txt";
const putText = (rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
};

test("options.txt or servers.dat shipped as an override is an error", () => {
    put(".pakku/overrides/options.txt");
    put(".pakku/client-overrides/servers.dat");
    const f = checkDefaultOptions(root, cfg(undefined, { overrides: ["config"] }));
    assert.equal(f.length, 2);
    assert.ok(f.every((x) => x.level === "error"));
    assert.ok(f.every((x) => x.docs!.endsWith("#default-options-override")));
});

test("a pakku.json override entry for a player file is an error unless excluded", () => {
    const errors = (extra: Partial<PakkuConfig>) =>
        checkDefaultOptions(root, cfg(undefined, extra)).length;
    assert.equal(errors({ overrides: ["./options.txt"] }), 1);
    assert.equal(errors({ client_overrides: ["*.dat"] }), 1);
    assert.equal(errors({ overrides: ["*.txt", "!options.txt"] }), 0);
    assert.equal(errors({ overrides: ["config", "config/defaultoptions/options.txt"] }), 0);
});

test("personal values in the defaults warn; empty ones do not", () => {
    putText(DEFAULTS, 'lastServer:\r\nsoundDevice:""\r\nautoJump:false\r\n');
    assert.deepEqual(checkDefaultOptions(root, cfg()), []);
    putText(
        DEFAULTS,
        'lastServer:mc.example.org\nsoundDevice:"Headset"\nfullscreenResolution:1920x1080@60:24\n',
    );
    const f = checkDefaultOptions(root, cfg());
    assert.equal(f.length, 1);
    assert.equal(f[0]!.level, "warn");
    assert.match(f[0]!.message, /lastServer, soundDevice, fullscreenResolution/);
});

const VERSIONS = { ...lockOf(), loaders: { neoforge: "21.1.264" } };
const linked = () => {
    const dir = join(root, "pack");
    mkdirSync(dir);
    const pack = { id: "t", dir };
    const pandora = join(root, "pandora");
    const { dir: instance } = linkInstance({ pandora, pack, lock: VERSIONS });
    return { pack, pandora, instance };
};
const anchors = (f: { docs?: string }[]) => f.map((x) => x.docs?.split("#")[1]);

test("no Pandora instance is fine, and so is a fresh link", () => {
    const none = checkPandora(join(root, "none"), { id: "t", dir: root }, VERSIONS);
    assert.deepEqual(
        none.map((f) => f.level),
        ["ok"],
    );
    const { pack, pandora } = linked();
    assert.deepEqual(
        checkPandora(pandora, pack, VERSIONS).map((f) => f.level),
        ["ok"],
    );
});

test("an outdated instance and leftover original_mods are reported", () => {
    const { pack, pandora, instance } = linked();
    mkdirSync(join(instance, "original_mods"));
    const bumped = { ...VERSIONS, loaders: { neoforge: "21.1.999" } };
    const f = checkPandora(pandora, pack, bumped);
    assert.deepEqual(anchors(f), ["pandora-out-of-sync", "pandora-game-running"]);
});

test("missing, broken and foreign links are reported", () => {
    const { pack, pandora, instance } = linked();
    const link = join(instance, ".minecraft");
    unlinkSync(link);
    assert.deepEqual(anchors(checkPandora(pandora, pack, VERSIONS)), ["pandora-out-of-sync"]);
    symlinkSync(join(root, "gone"), link, "junction");
    assert.match(checkPandora(pandora, pack, VERSIONS)[0]!.message, /broken link/);
    unlinkSync(link);
    mkdirSync(link);
    assert.deepEqual(anchors(checkPandora(pandora, pack, VERSIONS)), ["pandora-link-conflict"]);
});
