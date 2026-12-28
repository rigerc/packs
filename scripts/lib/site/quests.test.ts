import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Pack } from "../packs.ts";
import { EMBERS_JAR, makeDeps, makePack, makeRoot, put } from "./fixture.ts";
import { Names } from "./names.ts";
import { loadPage } from "./page.ts";
import { cleanText, loadChapters } from "./quests.ts";

let root: string;
let pack: Pack;
let lines: string[];
const BOOK = "packs/tea/config/embersquesting/books/main";

beforeEach(() => {
    root = makeRoot();
    lines = [];
    pack = makePack(root, "tea", {
        config: { overrides: ["config"] },
        projects: [{ pakku_id: "e", files: [{ type: "modrinth", file_name: EMBERS_JAR }] }],
    });
    put(root, `${BOOK}/chapters/start/chapter.json`, { title: "Start" });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const quest = (name: string, data: unknown, chapter = "start") =>
    put(root, `${BOOK}/chapters/${chapter}/${name}.json`, data);
const load = (more: { refreshNames?: boolean; minecraftJar?: string } = {}) =>
    loadChapters({ root, pack, mcVersion: "1.21.1", log: (line) => lines.push(line), ...more });
const quests = () => load().flatMap((chapter) => chapter.quests);
const idsOf = () => quests().map(({ id }) => id);

test("quests need the mod and an exported folder", async () => {
    quest("a", { title: "A" });
    const chapters = async (p: Pack) => (await loadPage(root, p, {}, makeDeps())).chapters.length;
    assert.equal(await chapters(pack), 1);
    makePack(root, "tea", { config: { overrides: ["config"] } });
    assert.equal(await chapters(pack), 0);
    makePack(root, "tea", {
        projects: [{ pakku_id: "e", files: [{ type: "modrinth", file_name: EMBERS_JAR }] }],
    });
    assert.equal(await chapters(pack), 0);
});

test("quests come after what they need, and circles are all shown", () => {
    quest("a", { deps: { all: ["c"] } });
    quest("b", { x: 5 });
    quest("c", { x: 9 });
    assert.deepEqual(idsOf(), ["start/b", "start/c", "start/a"]);
    quest("b", { deps: { all: ["c"] } });
    quest("c", { deps: { all: ["b"] } });
    assert.equal(idsOf().length, 3);
});

for (const [name, data] of Object.entries({
    visibility: { visibility: "hidden" },
    "a field that hides it until later": { invisible_until_deps_visible: true },
    "hidden text": { hide_text_until_complete: true },
})) {
    test(`a quest hidden by ${name} leaves no trace`, () => {
        quest("secret", { title: "Dragon", ...data });
        quest("open", { title: "Open", deps: { all: ["secret"], any: ["secret", "other"] } });
        quest("other", { title: "Other" });
        const text = JSON.stringify(load()) + lines.join("\n");
        assert.doesNotMatch(text, /secret|Dragon/);
        // Without the hidden one, "after secret or other" would be wrong.
        assert.deepEqual(quests().find(({ id }) => id === "start/open")!.links, []);
        assert.match(lines.join("\n"), /left out 1 hidden quest\./);
    });
}

test("chapters, groups and defaults can hide quests too", () => {
    quest("a", {});
    put(root, `${BOOK}/chapters/start/chapter.json`, { visibility: "hidden" });
    assert.deepEqual(load(), []);
    put(root, `${BOOK}/chapters/start/chapter.json`, { group: "g" });
    put(root, `${BOOK}/book.json`, { groups: { g: { hidden: true } } });
    assert.deepEqual(load(), []);
    put(root, `${BOOK}/book.json`, { defaults: { invisible_until_complete: true } });
    assert.deepEqual(load(), []);
});

test("tasks and rewards read like the quest book", () => {
    put(root, "packs/tea/site-names.json", { items: { "minecraft:oak_log": "Oak Log" } });
    quest("a", {
        tasks: [
            { type: "item", item: "oak_log", count: 4 },
            { type: "item", item: "minecraft:oak_log", mode: "consume", optional: true },
            { type: "kill", entity: "minecraft:zombie", count: 2 },
            { type: "location", structure: "minecraft:village" },
            { type: "xp", levels: 1 },
            { type: "own_task" },
        ],
        rewards: [
            { type: "item", item: "oak_log", count: 3 },
            {
                type: "choice",
                options: [
                    { type: "xp", points: 5 },
                    { type: "xp", levels: 2 },
                ],
            },
            { type: "table", table: "closed" },
            { type: "command", command: "/op someone" },
        ],
    });
    put(root, `${BOOK}/reward_tables/closed.json`, {
        hide_contents: true,
        options: [{ type: "item", item: "minecraft:elytra" }],
    });
    const [found] = quests();
    assert.deepEqual(found!.tasks, [
        "Gather 4 × Oak Log",
        "Hand in 1 × Oak Log (optional)",
        "Kill 2 × zombie",
        "Visit village",
        "Reach 1 level",
        "Own task",
    ]);
    assert.deepEqual(found!.rewards, [
        "3 × Oak Log",
        "your choice of 5 XP or 2 levels",
        "Random reward",
        "Command",
    ]);
    assert.doesNotMatch(JSON.stringify(found), /elytra|\/op/);
    assert.match(lines.join("\n"), /general words only: command reward, own_task task/);
});

test("markup becomes plain text", () => {
    const cases: [string, string][] = [
        ["&aGreen §lbold", "Green bold"],
        ["## Title", "Title"],
        ["- **one** and *two*", "• one and two"],
        ["[here](https://x.example)", "here"],
        ["snake_case_word", "snake_case_word"],
        ["2 \\* 3", "2 * 3"],
        ["---", ""],
        ['{"text":"Hi ","extra":["you"]}', "Hi you"],
        ['take <item value="minecraft:iron_ingot"/>', "take iron ingot"],
    ];
    for (const [text, expected] of cases) assert.equal(cleanText(text, new Names()), expected);
});

test("broken files are named", () => {
    quest("a", "{");
    assert.throws(load, /start\/a\.json is not valid JSON/);
    rmSync(join(root, BOOK, "chapters/start"), { recursive: true });
    quest("a", {});
    assert.throws(load, /chapter start has no chapter\.json/);
});

test("names are read from the jars once and kept in the pack", () => {
    quest("a", {
        tasks: [
            { type: "item", item: "tea:cup" },
            { type: "eat", item: "apple" },
        ],
    });
    const jar = (file: string, files: Record<string, Uint8Array>) => {
        mkdirSync(join(root, "packs/tea/mods"), { recursive: true });
        writeFileSync(join(root, file), zipSync(files));
    };
    const language = (names: Record<string, string>) => strToU8(JSON.stringify(names));
    assert.throws(() => load({ refreshNames: true }), /no mods to read names from/);
    // The mod with the names is inside another one.
    const inner = zipSync({
        "assets/tea/lang/en_us.json": language({ "item.tea.cup": "§aTea Cup" }),
    });
    jar("packs/tea/mods/outer.jar", { "META-INF/jarjar/inner.jar": inner });
    assert.throws(() => load({ refreshNames: true }), /Found no Minecraft 1\.21\.1 jar/);
    jar("client.jar", {
        "assets/minecraft/lang/en_us.json": language({ "item.minecraft.apple": "Apple" }),
    });
    load({ refreshNames: true, minecraftJar: join(root, "client.jar") });
    const file = join(root, "packs/tea/site-names.json");
    assert.ok(existsSync(file));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
        items: { "minecraft:apple": "Apple", "tea:cup": "Tea Cup" },
    });
    lines.length = 0;
    assert.deepEqual(quests()[0]!.tasks, ["Gather 1 × Tea Cup", "Consume 1 × Apple"]);
    assert.deepEqual(lines, []);
});

test("site-names.json must hold names", () => {
    quest("a", {});
    put(root, "packs/tea/site-names.json", { items: { a: 1 } });
    assert.throws(load, /site-names\.json is not a list of names/);
});
