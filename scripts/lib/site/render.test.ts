import assert from "node:assert/strict";
import { test } from "node:test";
import { entry, page } from "./fixture.ts";
import { CATEGORY_COLORS, chapterLines, lineData, PACK_COLORS } from "./lines.ts";
import { fillTemplate, MIN_LETTERED, renderIndex, renderPage } from "./render.ts";
import type { Chapter, Quest } from "./quests.ts";

const EVIL = `<script>alert("1")</script>&'`;
const quest = (id: string, more: Partial<Quest> = {}): Quest => ({
    id,
    title: id,
    description: [],
    optional: false,
    tasks: [],
    rewards: [],
    links: [],
    ...more,
});

test("no text of a pack can become markup", () => {
    const chapter: Chapter = {
        id: "c",
        title: EVIL,
        quests: [
            quest("c/a", { title: EVIL, tasks: [EVIL], rewards: [EVIL], description: [EVIL] }),
        ],
    };
    const evil = entry(EVIL, {
        description: EVIL,
        categories: [EVIL],
        links: [{ label: "Modrinth", url: `https://x.example/${EVIL}` }],
        iconUrl: `https://x.example/${EVIL}`,
    });
    const full = page("tea", [evil], {
        name: EVIL,
        tagline: EVIL,
        description: [EVIL],
        links: [{ label: EVIL, url: `https://x.example/${EVIL}` }],
        configs: [{ name: EVIL, description: EVIL, tags: [EVIL], file: EVIL }],
        configGroups: [{ name: EVIL, files: [EVIL, `${EVIL}/a`, `${EVIL}/b`, `${EVIL}/c`] }],
        chapters: [chapter],
    });
    for (const html of [renderPage(full), renderIndex([full, page("other", [evil])])]) {
        assert.doesNotMatch(html, /<script>alert/);
        assert.doesNotMatch(html, /alert\("1"\)/);
    }
});

test("a template field in a pack's text stays text, and an unknown field fails", () => {
    assert.match(renderPage(page("tea", [], { name: "{{css}}" })), /<h1[^>]*>.*\{\{css\}\}/s);
    assert.throws(() => fillTemplate("{{nope}}", { css: "" }), /Unknown page template field: nope/);
});

test("line names cannot end the script element", () => {
    const line = { id: "x", label: "</script>", count: 1, css: "k-other" };
    const json = lineData({ "": { lines: [line], positions: new Map() } });
    assert.doesNotMatch(json, /</);
    assert.equal(JSON.parse(json)[""][0].label, "</script>");
});

test("the page leaves out what is internal", () => {
    const tea = entry("Tea", { keys: ["modrinth SECRETID", "sha1 abcdef123"], downloads: 987654 });
    const packs = [page("a", [{ ...tea, version: "1" }]), page("b", [{ ...tea, version: "2" }])];
    const html = renderPage(packs[0]!) + renderIndex(packs);
    assert.doesNotMatch(html, /SECRETID|abcdef123|987654/);
});

test("a pack without a release says so", () => {
    assert.match(
        renderPage(page("tea")),
        /Not released yet, Minecraft 1\.21\.1, NeoForge 21\.1\.1/,
    );
    assert.match(renderPage(page("tea", [], { version: "1.2.0" })), /Version 1\.2\.0, Minecraft/);
    assert.match(renderPage(page("tea")), /This pack has no projects yet/);
});

test("needs are links that work without the script", () => {
    const base = entry("Base");
    const others = ["A", "B", "C"].map((name) => entry(name, { needs: [0] }));
    const html = renderPage(page("tea", [base, ...others]));
    assert.match(html, /id="mod\/base" data-id="base"/);
    assert.match(html, /<a href="#mod\/base" target="_self">Base<\/a>/);
    assert.match(html, /Needed by 3 mods/);
});

test("the front page compares versions without giving hashes", () => {
    const tea = (version: string, sha1: string) =>
        entry("Tea", { keys: ["modrinth T", `sha1 ${sha1}`], version });
    const row = (a: string, b: string) =>
        /data-copies="([^"]*)"/.exec(
            renderIndex([page("a", [tea("1", a)]), page("b", [tea("2", b)])]),
        )?.[1];
    assert.equal(row("x", "x"), undefined);
    assert.equal(row("x", "y"), "{&quot;a&quot;:[&quot;1&quot;],&quot;b&quot;:[&quot;2&quot;]}");
});

test("packs with one name can be told apart", () => {
    const named = (id: string, version: string | null) => page(id, [], { name: "Tea", version });
    assert.match(renderIndex([named("a", "1.0.0"), named("b", "2.0.0")]), />Tea 1\.0\.0<\/a>/);
    assert.match(renderIndex([named("a", null), named("b", null)]), />Tea \(b\)<\/a>/);
});

test("one pack has nothing to compare with", () => {
    assert.doesNotMatch(renderIndex([page("a")]), /<select id="with"/);
    assert.match(renderIndex([page("a"), page("b")]), /<select id="with"/);
});

test("long lists have letters", () => {
    const many = Array.from({ length: MIN_LETTERED }, (_, at) =>
        entry(`${at < 5 ? "1" : "B"} ${at}`),
    );
    const letters = renderPage(page("tea", many)).match(
        /<li class="letter"><h3 tabindex="-1">[^<]*/g,
    );
    assert.deepEqual(
        letters?.map((heading) => heading.at(-1)),
        ["#", "B"],
    );
    assert.doesNotMatch(renderPage(page("tea", many.slice(1))), /<li class="letter">/);
});

test("many chapters share the last line", () => {
    const chapters = Array.from({ length: 16 }, (_, at) => ({
        id: `c${at}`,
        title: `C${at}`,
        quests: [quest(`c${at}/a`)],
    }));
    const { lines, positions } = chapterLines(chapters);
    assert.equal(lines.length, 14);
    assert.equal(lines[13]!.count, 3);
    assert.equal(positions.get("c15"), 13);
});

test("line colours are readable on both backgrounds", () => {
    const luminance = (hex: string) => {
        const [r, g, b] = [1, 3, 5]
            .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
            .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
        const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
        return (light! + 0.05) / (dark! + 0.05);
    };
    for (const [light, dark] of [...Object.values(CATEGORY_COLORS), ...PACK_COLORS]) {
        // Pills have white text in the light theme and dark text in the dark one.
        assert.ok(contrast(light, "#ffffff") >= 4.5, light);
        assert.ok(contrast(dark, "#0b0d14") >= 4.5, dark);
    }
});
