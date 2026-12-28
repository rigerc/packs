import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BastionError } from "../errors.ts";
import type { LockProject } from "../lock.ts";
import type { Pack } from "../packs.ts";
import { inWords, Names, plainText, readNames, refreshNames } from "./names.ts";
import {
    capitalize,
    compareKeys,
    isObject,
    plural,
    sortBy,
    upperFirst,
    type SortKey,
} from "./text.ts";

/**
 * Reads a pack's Ember's Questing quests and puts them into words for its page. Only what a player
 * may read is taken from the files: hidden quests, commands and answers never leave this module.
 */

/** Where the mod keeps its quests, in the pack and in the game. */
export const EMBERS = "config/embersquesting";

/** Any of these keeps a quest, or its text, from players until later, so the page leaves it out. */
const HIDING_FIELDS = [
    "hide_text_until_complete",
    "invisible_until_complete",
    "invisible_until_deps_visible",
    "invisible_until_quests",
    "invisible_until_tasks",
    "show_flag",
];
const MAIN_BOOK = "main";
const WHOLE_CHAPTER = "chapter:";

type Data = Record<string, unknown>;

/** Quests that decide whether another one opens. A target without a slash is a whole chapter. */
export type QuestLink = {
    kind: "all" | "any" | "min" | "exclusive";
    targets: string[];
    count: number;
};

export type Quest = {
    /** `<chapter>/<name>`, unique within the pack. */
    id: string;
    title: string;
    description: string[];
    optional: boolean;
    tasks: string[];
    rewards: string[];
    links: QuestLink[];
};

export type Chapter = {
    id: string;
    title: string;
    /** In an order in which they can be played. */
    quests: Quest[];
};

type Book = {
    name: string;
    settings: Data;
    /** Quest files by chapter and name. The name "chapter" is the chapter itself. */
    chapters: Map<string, Map<string, Data>>;
};

type Reader = {
    names: Names;
    macros: [string, string][];
    tables: Map<string, Data>;
    /** Types of tasks and rewards that got no wording of their own. */
    unknown: Set<string>;
};

// Quest files are written by hand and by the game, so every field may have any type.
const object = (value: unknown): Data => (isObject(value) ? value : {});
const objects = (value: unknown): Data[] => (Array.isArray(value) ? value.filter(isObject) : []);
const string = (value: unknown): string => (typeof value === "string" ? value : "");
const number = (value: unknown): number => (typeof value === "number" ? value : 0);
const count = (value: unknown): number => (Number.isInteger(value) ? Number(value) : 1);

/** Whether a field is set: 0, "", [] and {} are not. */
function isSet(value: unknown): boolean {
    if (Array.isArray(value)) return value.length > 0;
    return isObject(value) ? Object.keys(value).length > 0 : Boolean(value);
}

const word = (value: unknown, fallback: string): string =>
    String(isSet(value) ? value : fallback).toLowerCase();

function invalid(message: string): BastionError {
    return new BastionError(message, {
        hint: "fix the file, or restore it from git",
        docs: "docs/troubleshooting.md#site-quests-invalid",
    });
}

function readData(pack: Pack, file: string): Data {
    const name = `packs/${pack.id}/${relative(pack.dir, file).replaceAll("\\", "/")}`;
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        throw invalid(`${name} is not valid JSON: ${(e as Error).message}`);
    }
    if (!isObject(raw)) throw invalid(`${name} must be a JSON object`);
    return raw;
}

const namesIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

const foldersIn = (dir: string): string[] =>
    namesIn(dir).filter((name) => statSync(join(dir, name)).isDirectory());

/** The JSON files of a folder, by name without the extension. */
const dataIn = (pack: Pack, dir: string): [string, Data][] =>
    namesIn(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => [name.slice(0, -".json".length), readData(pack, join(dir, name))]);

/** The main book first, then the others in the order of their tabs. */
function readBooks(pack: Pack): Book[] {
    const root = join(pack.dir, EMBERS);
    const books = [...new Set([MAIN_BOOK, ...foldersIn(join(root, "books"))])].map((name): Book => {
        const settings: Data = {};
        const chapters: Book["chapters"] = new Map();
        // The main book may also be in the quest folder itself, and that copy wins.
        for (const dir of [join(root, "books", name), ...(name === MAIN_BOOK ? [root] : [])]) {
            const file = join(dir, "book.json");
            if (existsSync(file)) Object.assign(settings, readData(pack, file));
            for (const chapter of foldersIn(join(dir, "chapters"))) {
                const files = chapters.get(chapter) ?? new Map<string, Data>();
                for (const [quest, data] of dataIn(pack, join(dir, "chapters", chapter))) {
                    files.set(quest, data);
                }
                if (files.size > 0) chapters.set(chapter, files);
            }
        }
        for (const [chapter, files] of chapters) {
            if (!files.has("chapter")) {
                throw invalid(`packs/${pack.id}: the quest chapter ${chapter} has no chapter.json`);
            }
        }
        return { name, settings, chapters };
    });
    return sortBy(books, (b) => [b.name !== MAIN_BOOK, number(b.settings["order"]), b.name]);
}

function readTables(pack: Pack): Map<string, Data> {
    const root = join(pack.dir, EMBERS);
    const books = sortBy(foldersIn(join(root, "books")), (name) => [name === MAIN_BOOK, name]);
    const dirs = [...books.map((name) => join(root, "books", name)), root];
    return new Map(dirs.flatMap((dir) => dataIn(pack, join(dir, "reward_tables"))));
}

/** Takes colours, tags and Markdown out of a title or a line of a description. */
export function cleanText(text: string, names: Names): string {
    if (/^[{[]/.test(text)) {
        try {
            return plainText(JSON.parse(text), new Map()).trim();
        } catch {
            // Text that only starts like a component.
        }
    }
    return (
        text
            // Characters after a backslash are meant literally, so they are out of reach until the end.
            .replace(/\\([!-/:-@[-`{-~])/g, (_, char: string) =>
                String.fromCharCode(0xe000 + char.charCodeAt(0)),
            )
            .replace(/[&§](#[0-9a-fA-F]{6}|[0-9a-fk-or])/g, "")
            .replace(
                /<item\s[^>]*?value=["']?([a-z0-9_.:/-]+?)["']?(\s[^>]*)?\/?>/g,
                (_, id: string) => names.find("items", id),
            )
            .replace(/<key\s[^>]*?value=["']?([\w.]+)["']?[^>]*>/g, (_, key: string) =>
                key.split(".").at(-1)!.replaceAll("_", " "),
            )
            .replace(/<\/?[a-z]+(\s[^<>]*)?\/?>/g, "")
            .replace(/^\s*(-{3,}|\*{3,}|_{3,}|`{3}.*)\s*$/, "")
            .replace(/^\s*(#{1,6}|>)\s+/, "")
            .replace(/^\s*[-*+]\s+/, "• ")
            .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
            .replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
            .replace(/(?<![\p{L}\p{N}_])(__?)(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, "$2")
            .replace(/\*(?=\S)([^*]+?)(?<=\S)\*/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/[\ue021-\ue07e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xe000))
            .replace(/\s+/g, " ")
            .trim()
    );
}

const clean = (value: unknown, reader: Reader): string => cleanText(string(value), reader.names);

function general(kind: string, what: "task" | "reward", reader: Reader): string {
    reader.unknown.add(`${kind} ${what}`);
    return upperFirst(inWords(kind));
}

function itemName(identifier: string, { names }: Reader): string {
    // Drops what follows the ID: data in braces, or a block's state in brackets.
    const id = identifier.split(/[{[]/)[0]!;
    return id.startsWith("#")
        ? `any ${names.find("tags", id.slice(1))}`
        : upperFirst(names.find("items", id));
}

function wantedItems(task: Data, reader: Reader): string {
    const item = string(task["item"]);
    if (item) return itemName(item, reader);
    const tag = string(task["tag"]);
    if (tag) return itemName(`#${tag.replace(/^#/, "")}`, reader);
    const items = Array.isArray(task["items"]) ? task["items"] : [];
    return items
        .filter((id) => typeof id === "string")
        .map((id) => itemName(id, reader))
        .join(" or ");
}

/** Follows the wording of the quest book in the game. */
function taskWords(task: Data, reader: Reader): string {
    const kind = String(task["type"] ?? "unknown");
    const { names } = reader;
    const handIn = task["mode"] === "consume";
    const amount = `${count(task["count"])} ×`;
    const verbs = new Map([
        ["item", handIn ? "Hand in" : "Gather"],
        ["craft", "Craft"],
        ["pickup", "Pick up"],
        ["use_item", "Use"],
        ["eat", "Consume"],
    ]);
    const verb = verbs.get(kind);
    if (verb) {
        const items = wantedItems(task, reader);
        if (items) return `${verb} ${amount} ${items}`;
    }
    const block = string(task["block"]);
    if ((kind === "break_block" || kind === "place_block") && block) {
        const does = kind === "break_block" ? "Break" : "Place";
        return `${does} ${amount} ${itemName(block, reader)}`;
    }
    const entity = string(task["entity"]);
    const tag = string(task["tag"]);
    if (kind === "kill" && (entity || tag)) {
        const name = entity ? names.find("entities", entity) : `any ${inWords(tag)}`;
        return `Kill ${amount} ${name}`;
    }
    const advancement = string(task["advancement"]);
    if (kind === "advancement" && advancement) {
        return upperFirst(names.find("advancements", advancement));
    }
    if (kind === "location") {
        const biome = string(task["biome"]);
        const places = [
            ...(biome ? [names.find("biomes", biome)] : []),
            ...[string(task["structure"]), string(task["dimension"])].filter(Boolean).map(inWords),
        ];
        if (places.length) return `Visit ${places.join(", ")}`;
    }
    if (kind === "xp") {
        return "levels" in task
            ? `${handIn ? "Hand in" : "Reach"} ${plural(count(task["levels"]), "level")}`
            : `${handIn ? "Hand in" : "Collect"} ${count(task["points"])} XP`;
    }
    if (kind === "checkmark") return "Tick it off in the quest book";
    return general(kind, "task", reader);
}

function options(source: Data, mode: string, reader: Reader): string {
    const all = objects(source["options"]).map((option) => rewardWords(option, reader));
    if (all.length === 0) return "Random reward";
    if (mode === "all") return all.join(", ");
    // Commas are taken: they stand between rewards.
    const choices = all.join(" or ");
    if (mode === "choice") return `your choice of ${choices}`;
    const rolls = count(source["rolls"]);
    const chance = isSet(source["empty"]) ? " or nothing" : "";
    return `${rolls === 1 ? "one" : rolls} at random from ${choices}${chance}`;
}

function rewardWords(reward: Data, reader: Reader): string {
    const title = clean(reward["title"], reader);
    if (title) return title;
    const kind = String(reward["type"] ?? "unknown");
    const item = string(reward["item"]);
    if (kind === "item" && item) return `${count(reward["count"])} × ${itemName(item, reader)}`;
    if (kind === "xp" && ("levels" in reward || "points" in reward)) {
        return [
            ...("levels" in reward ? [plural(count(reward["levels"]), "level")] : []),
            ...("points" in reward ? [`${count(reward["points"])} XP`] : []),
        ].join(" and ");
    }
    if (kind === "choice" || kind === "random") return options(reward, kind, reader);
    if (kind === "table") {
        const table = reader.tables.get(String(reward["table"]));
        if (!table || isSet(table["hide_contents"])) return "Random reward";
        return options(table, word(reward["mode"], "random"), reader);
    }
    if (kind === "loot_table") return "Random loot";
    return general(kind, "reward", reader);
}

function questLinks(chapter: string, deps: Data): QuestLink[] {
    const targets = (value: unknown): string[] =>
        (Array.isArray(value) ? value : [])
            .filter((item) => typeof item === "string")
            .map((item) => {
                if (item.startsWith(WHOLE_CHAPTER)) return item.slice(WHOLE_CHAPTER.length);
                return item.includes("/") ? item : `${chapter}/${item}`;
            });
    const least = object(deps["min"]);
    const links: QuestLink[] = [
        { kind: "all", targets: targets(deps["all"]), count: 0 },
        { kind: "any", targets: targets(deps["any"]), count: 0 },
        { kind: "min", targets: targets(least["of"]), count: count(least["count"]) },
        { kind: "exclusive", targets: targets(deps["exclusive"]), count: 0 },
    ];
    return links.filter((link) => link.targets.length > 0);
}

function readQuest(chapter: string, name: string, data: Data, reader: Reader): Quest {
    const raw = data["description"];
    const lines = Array.isArray(raw) ? raw : [raw];
    const description = lines
        // Of the blocks, only labels are text. The others are pictures, buttons and the like.
        .map((line) => (isObject(line) && line["type"] === "label" ? line["text"] : line))
        .map((line) => {
            let text = string(line);
            for (const [macro, value] of reader.macros) text = text.replaceAll(macro, () => value);
            return clean(text, reader);
        });
    return {
        id: `${chapter}/${name}`,
        title: clean(data["title"], reader) || capitalize(inWords(name)),
        description: description.filter(Boolean),
        optional: data["optional"] === true,
        tasks: objects(data["tasks"]).map((task) => {
            const words = clean(task["title"], reader) || taskWords(task, reader);
            return task["optional"] === true ? `${words} (optional)` : words;
        }),
        rewards: objects(data["rewards"]).map((reward) => rewardWords(reward, reader)),
        links: questLinks(chapter, object(data["deps"])),
    };
}

/** Puts each quest after those it depends on, and otherwise in the order of the game's map. */
function inPlayOrder(chapter: string, quests: Map<string, Data>): string[] {
    const place = (name: string): SortKey => {
        const data = quests.get(name)!;
        return [number(data["x"]), number(data["y"]), name];
    };
    const waiting = new Map(
        [...quests].map(([name, data]) => {
            const links = questLinks(chapter, object(data["deps"]));
            const before = links.filter((l) => l.kind !== "exclusive").flatMap((l) => l.targets);
            const needs = [...quests.keys()].filter(
                (other) => other !== name && before.includes(`${chapter}/${other}`),
            );
            return [name, new Set(needs)];
        }),
    );
    const order: string[] = [];
    while (waiting.size > 0) {
        const ready = [...waiting.keys()].filter((name) => waiting.get(name)!.size === 0);
        // If none is ready, the quests that are left depend on each other in a circle.
        const from = ready.length ? ready : [...waiting.keys()];
        const next = from.reduce((a, b) => (compareKeys(place(a), place(b)) <= 0 ? a : b));
        order.push(next);
        waiting.delete(next);
        for (const needs of waiting.values()) needs.delete(next);
    }
    return order;
}

const isHidden = (data: Data): boolean =>
    word(data["visibility"], "full") !== "full" || HIDING_FIELDS.some((f) => isSet(data[f]));

/** Drops links to quests that are not on the page, so that they do not give a hidden quest away. */
function withoutDeadLinks(chapters: Chapter[]): Chapter[] {
    const known = new Set(chapters.flatMap((c) => [c.id, ...c.quests.map((quest) => quest.id)]));
    const keep = (link: QuestLink): QuestLink[] => {
        const targets = link.targets.filter((target) => known.has(target));
        // "After A or B" would be wrong if C were left out of it.
        const isChoice = link.kind === "any" || link.kind === "min";
        const isWrong = isChoice && targets.length < link.targets.length;
        return targets.length === 0 || isWrong ? [] : [{ ...link, targets }];
    };
    return chapters.map((chapter) => ({
        ...chapter,
        quests: chapter.quests.map((quest) => ({ ...quest, links: quest.links.flatMap(keep) })),
    }));
}

type Loaded = { chapters: Chapter[]; hidden: number; unknown: Set<string> };

function load(books: Book[], tables: Map<string, Data>, names: Names): Loaded {
    const macros = new Map(
        books
            .toReversed()
            .flatMap((book) => Object.entries(object(book.settings["macros"])))
            .filter((macro): macro is [string, string] => typeof macro[1] === "string"),
    );
    const reader: Reader = { names, macros: [...macros], tables, unknown: new Set() };
    const chapters: Chapter[] = [];
    let hidden = 0;
    for (const { settings, chapters: found } of books) {
        const inOrder = sortBy(found, ([id, files]) => [
            number(files.get("chapter")!["order"]),
            id,
        ]);
        for (const [id, files] of inOrder) {
            const chapter = files.get("chapter")!;
            const quests = [...files].filter(([name]) => name !== "chapter");
            const defaults = { ...object(settings["defaults"]), ...object(chapter["defaults"]) };
            const group = object(object(settings["groups"])[String(chapter["group"])]);
            const isOpen =
                ["auto", "visible"].includes(word(chapter["visibility"], "auto")) &&
                !isSet(group["hidden"]);
            const shown = new Map(
                quests.filter(([, data]) => isOpen && !isHidden({ ...defaults, ...data })),
            );
            hidden += quests.length - shown.size;
            if (shown.size === 0) continue;
            chapters.push({
                id,
                title: clean(chapter["title"], reader) || id,
                quests: inPlayOrder(id, shown).map((name) =>
                    readQuest(id, name, shown.get(name)!, reader),
                ),
            });
        }
    }
    return { chapters: withoutDeadLinks(chapters), hidden, unknown: reader.unknown };
}

/** By file name, because the platforms name the project differently. */
export function hasEmbers(projects: LockProject[]): boolean {
    return projects.some((project) =>
        project.files.some((file) => /^embersquesting-.*\.jar$/.test(file.file_name)),
    );
}

/** The chapters with quests that players can see. */
export function loadChapters(o: {
    root: string;
    pack: Pack;
    mcVersion: string;
    log: (line: string) => void;
    refreshNames?: boolean;
    minecraftJar?: string;
}): Chapter[] {
    const { pack, log } = o;
    const books = readBooks(pack);
    const tables = readTables(pack);
    let names = readNames(pack);
    let loaded = load(books, tables, names);
    if (o.refreshNames && names.used.length > 0) {
        names = refreshNames({
            root: o.root,
            pack,
            mcVersion: o.mcVersion,
            used: names.used,
            minecraftJar: o.minecraftJar,
        });
        loaded = load(books, tables, names);
    }
    if (loaded.hidden) log(`${pack.id}: left out ${plural(loaded.hidden, "hidden quest")}.`);
    if (loaded.unknown.size) {
        const kinds = [...loaded.unknown].sort().join(", ");
        log(`${pack.id}: shown in general words only: ${kinds}.`);
    }
    const { missing } = names;
    if (missing.length) {
        const some = missing.slice(0, 5).join(", ") + (missing.length > 5 ? ", ..." : "");
        log(
            `Warning: ${pack.id} has no names for ${plural(missing.length, "ID")} in its quests (${some}). ` +
                `Read them from the mods with: task site:build PACK=${pack.id} -- --refresh-names`,
        );
    }
    return loaded.chapters;
}
