import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { BastionError } from "../errors.ts";
import type { Pack } from "../packs.ts";
import { compareKeys, isObject } from "./text.ts";
import { writeAtomic } from "./write.ts";

/**
 * The English names of what the quests mention, by ID. They come from the mods' jars, which are not
 * in Git, so a pack keeps the names it uses in this file and its page is the same on every computer.
 */
export const NAMES_FILE = "site-names.json";

const DOCS = "docs/troubleshooting.md";

/** Each kind of ID with its translation keys, the first match wins. Advancements have files. */
const KINDS = {
    items: ["item.", "block."],
    tags: ["tag.item."],
    entities: ["entity."],
    biomes: ["biome."],
    advancements: [],
} as const;

export type NameKind = keyof typeof KINDS;
type Known = Partial<Record<NameKind, Record<string, string>>>;

const ADVANCEMENT = /^data\/([^/]+)\/advancements?\/(.+)\.json$/;
const LANGUAGE = /^assets\/[^/]+\/lang\/en_us\.json$/;
const MINECRAFT_LANGUAGE = "assets/minecraft/lang/en_us.json";

/** Turns c:ingots/iron into "iron ingots". */
export function inWords(identifier: string): string {
    const path = identifier.slice(identifier.indexOf(":") + 1);
    return path.split("/").reverse().join(" ").replace(/[_-]/g, " ").trim();
}

/** Looks up names and remembers which ones were asked for. */
export class Names {
    readonly #known: Known;
    readonly #used = new Map<string, [NameKind, string]>();

    constructor(known: Known = {}) {
        this.#known = known;
    }

    #lookup(kind: NameKind, id: string): string | undefined {
        const names = this.#known[kind];
        return names && Object.hasOwn(names, id) ? names[id] : undefined;
    }

    /** The name in the game, or else the ID in plain words. */
    find(kind: NameKind, identifier: string): string {
        const id = identifier.includes(":") ? identifier : `minecraft:${identifier}`;
        this.#used.set(`${kind} ${id}`, [kind, id]);
        return this.#lookup(kind, id) || inWords(id);
    }

    get used(): [NameKind, string][] {
        return [...this.#used.values()].sort(compareKeys);
    }

    /** Few tags have a name, and their ID reads well enough, so they never count. */
    get missing(): string[] {
        const ids = this.used.filter(
            ([kind, id]) => kind !== "tags" && this.#lookup(kind, id) === undefined,
        );
        return [...new Set(ids.map(([, id]) => id))].sort();
    }
}

const isNames = (value: unknown): value is Known =>
    isObject(value) &&
    Object.entries(value).every(
        ([kind, names]) =>
            Object.hasOwn(KINDS, kind) &&
            isObject(names) &&
            Object.values(names).every((name) => typeof name === "string"),
    );

export function readNames(pack: Pack): Names {
    const file = join(pack.dir, NAMES_FILE);
    if (!existsSync(file)) return new Names();
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
        // Reported below, like a file of another shape.
    }
    if (!isNames(raw)) {
        throw new BastionError(`packs/${pack.id}/${NAMES_FILE} is not a list of names`, {
            hint: `restore it from git, or write it again with \`task site:build PACK=${pack.id} -- --refresh-names\``,
            docs: `${DOCS}#site-names-invalid`,
        });
    }
    return new Names(raw);
}

/** The words of one of Minecraft's text components. */
export function plainText(component: unknown, texts: ReadonlyMap<string, string>): string {
    if (typeof component === "string") return component;
    if (Array.isArray(component)) return component.map((part) => plainText(part, texts)).join("");
    if (!isObject(component)) return "";
    const words = [
        texts.get(String(component["translate"])),
        component["text"],
        component["fallback"],
    ].find((value) => typeof value === "string");
    return `${words ?? ""}${plainText(component["extra"], texts)}`;
}

/** What an advancement asks for: its description, or its title if it has none. */
function advancementText(data: unknown, texts: ReadonlyMap<string, string>): string {
    const display = isObject(data) ? data["display"] : undefined;
    if (!isObject(display)) return "";
    return plainText(display["description"], texts) || plainText(display["title"], texts);
}

/** Mod authors leave line breaks in strings, and a few ship files that are no JSON at all. */
function parseLenient(content: string): unknown {
    const json = content.replace(/^\uFEFF/, "").replace(/"(?:[^"\\]|\\.)*"/gs, (string) =>
        // oxlint-disable-next-line no-control-regex
        string.replace(/[\u0000-\u001f]/g, (char) => JSON.stringify(char).slice(1, -1)),
    );
    try {
        return JSON.parse(json);
    } catch {
        return undefined;
    }
}

/** The language files and advancements in a jar and in the jars inside it. */
function* jarFiles(jar: Uint8Array): Generator<[string, string]> {
    const isNested = (name: string) => /^META-INF\/jarjar\/.*\.jar$/.test(name);
    let files: Record<string, Uint8Array>;
    try {
        files = unzipSync(jar, {
            filter: ({ name }) =>
                isNested(name) ||
                LANGUAGE.test(name) ||
                (ADVANCEMENT.test(name) && !name.includes("/recipes/")),
        });
    } catch {
        return; // not a jar
    }
    for (const [name, content] of Object.entries(files)) {
        if (isNested(name)) yield* jarFiles(content);
        else yield [name, strFromU8(content)];
    }
}

function hasMinecraftNames(file: string): boolean {
    try {
        const found = unzipSync(readFileSync(file), {
            filter: ({ name }) => name === MINECRAFT_LANGUAGE,
        });
        return MINECRAFT_LANGUAGE in found;
    } catch {
        return false;
    }
}

function findJars(root: string, pack: Pack, mcVersion: string, given?: string): string[] {
    const unavailable = (message: string, hint: string) =>
        new BastionError(message, { hint, docs: `${DOCS}#site-names-unavailable` });
    const mods = globSync("mods/*.jar", { cwd: pack.dir }).sort();
    if (mods.length === 0) {
        throw unavailable(
            `packs/${pack.id} has no mods to read names from`,
            `download them with \`task setup PACK=${pack.id}\``,
        );
    }
    // `task world:pregen` leaves an installed server, and that jar has the names too.
    const installed = `packs/*/build/pregen/*/server/libraries/net/minecraft/server/${mcVersion}*/server-*.jar`;
    const candidates = given
        ? [given]
        : globSync(installed, { cwd: root })
              .sort()
              .map((file) => join(root, file));
    const minecraft = candidates.find(hasMinecraftNames);
    if (minecraft === undefined) {
        throw unavailable(
            given
                ? `${given} holds no Minecraft language file`
                : `Found no Minecraft ${mcVersion} jar to read names from`,
            `add \`--minecraft-jar <file>\` with the client jar of Minecraft ${mcVersion} from your launcher's folder`,
        );
    }
    // Later jars win, and mods may rename what Minecraft has.
    return [minecraft, ...mods.map((file) => join(pack.dir, file))];
}

/** Reads the names of these IDs from the jars and keeps them in the pack. */
export function refreshNames(o: {
    root: string;
    pack: Pack;
    mcVersion: string;
    used: [NameKind, string][];
    minecraftJar?: string;
}): Names {
    const texts = new Map<string, string>();
    const advancements = new Map<string, unknown>();
    for (const jar of findJars(o.root, o.pack, o.mcVersion, o.minecraftJar)) {
        for (const [name, content] of jarFiles(readFileSync(jar))) {
            const data = parseLenient(content);
            if (!isObject(data)) continue;
            const advancement = ADVANCEMENT.exec(name);
            if (advancement) advancements.set(`${advancement[1]}:${advancement[2]}`, data);
            else {
                for (const [key, value] of Object.entries(data)) {
                    if (typeof value === "string") texts.set(key, value);
                }
            }
        }
    }
    const known: Known = {};
    for (const [kind, id] of o.used) {
        const key = id.replace(/[:/]/g, ".");
        const text =
            kind === "advancements"
                ? advancementText(advancements.get(id), texts)
                : (KINDS[kind].map((form) => texts.get(form + key)).find((t) => t !== undefined) ??
                  "");
        const name = text.replace(/§./g, "").trim();
        if (name) (known[kind] ??= {})[id] = name;
    }
    writeAtomic(join(o.pack.dir, NAMES_FILE), `${JSON.stringify(known, null, 4)}\n`);
    return new Names(known);
}
