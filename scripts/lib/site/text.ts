/** Small text and ordering helpers shared by the pack pages. */

export type SortKey = readonly (string | number | boolean)[];

/** Compares by the first part that differs; a key that is the start of another comes first. */
export function compareKeys(a: SortKey, b: SortKey): number {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i]! < b[i]!) return -1;
        if (a[i]! > b[i]!) return 1;
    }
    return a.length - b.length;
}

export function sortBy<T>(items: Iterable<T>, key: (item: T) => SortKey): T[] {
    return [...items]
        .map((item) => ({ item, key: key(item) }))
        .sort((a, b) => compareKeys(a.key, b.key))
        .map(({ item }) => item);
}

/** Sorts by the first letter or digit, so that "[Let's Do] Vinery" is under L. */
export function nameKey(name: string): [string, string] {
    return [name.replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase(), name];
}

export function countAll<T>(items: Iterable<T>): Map<T, number> {
    const counts = new Map<T, number>();
    for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
    return counts;
}

const ENTITIES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#x27;",
};

export const escapeHtml = (value: string): string =>
    value.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

/** Percent-encodes everything except letters, digits and `-._~`. */
export const quoteUrl = (value: string): string =>
    encodeURIComponent(value).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );

export const upperFirst = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

export const capitalize = (text: string): string => upperFirst(text.toLowerCase());

export const singular = (label: string): string => label.replace(/s$/, "");

export const plural = (count: number, noun: string): string =>
    `${count} ${noun}${count === 1 ? "" : "s"}`;

/** "a, b and c" */
export function inARow(parts: readonly string[], word: string): string {
    if (parts.length < 2) return parts.join("");
    return `${parts.slice(0, -1).join(", ")} ${word} ${parts.at(-1)}`;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
