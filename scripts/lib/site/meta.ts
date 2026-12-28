import { readFileSync } from "node:fs";
import { isObject } from "./text.ts";
import { writeAtomic } from "./write.ts";

/** What a page shows about one project, as Modrinth has it. */
export type ProjectMeta = {
    title: string;
    description: string;
    icon_url: string | null;
    categories: string[];
    /** Only puts projects in order. Never shown, because it is out of date the next day. */
    downloads: number;
};

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Normalizes one Modrinth project; undefined for a malformed one. */
export function parseProject(entry: unknown): ProjectMeta | undefined {
    if (!isObject(entry)) return undefined;
    const title = text(entry["title"]);
    if (!title) return undefined;
    const icon = text(entry["icon_url"]);
    const raw = Array.isArray(entry["categories"]) ? entry["categories"] : [];
    const categories = new Set(raw.map((item) => text(item).toLowerCase()).filter(Boolean));
    const downloads = Number.isInteger(entry["downloads"]) ? Number(entry["downloads"]) : 0;
    return {
        title,
        description: text(entry["description"]),
        icon_url: /^https:\/\/\S+$/.test(icon) ? icon : null,
        categories: [...categories].sort(),
        downloads: Math.max(downloads, 0),
    };
}

/** The version number of a file, as its author wrote it. */
export const parseVersion = (value: unknown): string | undefined => text(value) || undefined;

/** A missing or malformed file counts as empty. */
function readCache<T>(file: string, parse: (value: unknown) => T | undefined) {
    const found = new Map<string, T | null>();
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
        return found;
    }
    for (const [key, value] of Object.entries(isObject(raw) ? raw : {})) {
        const parsed = value === null ? null : parse(value);
        if (parsed !== undefined) found.set(key, parsed);
    }
    return found;
}

const serialize = (entries: Map<string, unknown>): string =>
    `${JSON.stringify(Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;

/**
 * Looks up the keys in the cache, and then on Modrinth what the cache lacks (or everything, with
 * `refresh`). An answer of "unknown" is kept as null, so it is asked again only on a refresh. A
 * failed lookup is a warning, or an error if the answers are required. Keys that are not wanted any
 * more leave the cache.
 */
export async function resolveCached<T>(o: {
    cacheFile: string;
    keys: Iterable<string>;
    parse: (value: unknown) => T | undefined;
    fetch: (keys: string[]) => Promise<Map<string, unknown>>;
    log: (line: string) => void;
    refresh?: boolean;
    required?: boolean;
}): Promise<Map<string, T>> {
    const wanted = [...new Set(o.keys)].filter(Boolean).sort();
    if (wanted.length === 0) return new Map();
    const cached = readCache(o.cacheFile, o.parse);
    const answers = new Map([...cached].filter(([key]) => wanted.includes(key)));
    const needed = o.refresh ? wanted : wanted.filter((key) => !cached.has(key));
    if (needed.length > 0) {
        try {
            const fetched = await o.fetch(needed);
            for (const key of needed) answers.set(key, o.parse(fetched.get(key)) ?? null);
        } catch (e) {
            if (o.required) throw e;
            const instead = answers.size
                ? "using cached Modrinth metadata"
                : "rendering without Modrinth metadata";
            o.log(`Warning: ${(e as Error).message}; ${instead}.`);
        }
    }
    if (answers.size > 0 && serialize(answers) !== serialize(cached)) {
        writeAtomic(o.cacheFile, serialize(answers));
    }
    return new Map([...answers].filter((entry): entry is [string, T] => entry[1] !== null));
}
