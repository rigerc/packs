import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml, inARow, nameKey, plural, quoteUrl, sortBy } from "./text.ts";

test("names sort by their first letter or digit, whatever the case", () => {
    const names = ["zoo", "[Let's Do] Vinery", "Apple", "µMod", "3D Skin"];
    assert.deepEqual(sortBy(names, nameKey), [
        "3D Skin",
        "Apple",
        "[Let's Do] Vinery",
        "zoo",
        "µMod",
    ]);
});

test("everything that HTML or an address could read as its own is escaped", () => {
    assert.equal(escapeHtml(`<a b="c">&'`), "&lt;a b=&quot;c&quot;&gt;&amp;&#x27;");
    assert.equal(quoteUrl("a b/(c)'"), "a%20b%2F%28c%29%27");
});

test("lists and counts read as a sentence", () => {
    assert.equal(inARow([], "and"), "");
    assert.equal(inARow(["a"], "and"), "a");
    assert.equal(inARow(["a", "b", "c"], "or"), "a, b or c");
    assert.equal(plural(1, "mod"), "1 mod");
    assert.equal(plural(0, "mod"), "0 mods");
});
