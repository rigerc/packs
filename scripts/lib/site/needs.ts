import type { ProjectEntry } from "./page.ts";
import { compareKeys, countAll, nameKey, sortBy, type SortKey } from "./text.ts";

/**
 * Groups a pack's mods by the mods that they cannot run without. A mod that enough others need
 * becomes a line, and each mod is listed once, under its nearest line.
 */

/** A mod gets a line when at least this many others need it. */
export const MIN_DEPENDENTS = 3;
export const MAX_NEED_LINES = 14;

export type Need = {
    /** Public and unique within the page: used in addresses and attributes. */
    id: string;
    /** Mods that need this one, directly or through another mod. */
    dependents: number;
    /** What this mod needs, as positions: first directly, then through another mod. */
    direct: number[];
    indirect: number[];
    /** The line it is listed under, as a position. A mod with a line is listed under its own. */
    group: number | undefined;
};

/** Positions are those of the projects that mapNeeds was given. */
export type Needs = {
    byPosition: Map<number, Need>;
    /** Mods with a line, the most needed first. */
    lines: number[];
};

/** Everything a mod needs. Mods that need each other do not end up needing themselves. */
function follow(start: number, direct: Map<number, number[]>): Set<number> {
    const found = new Set<number>();
    const waiting = [...direct.get(start)!];
    for (let mod = waiting.pop(); mod !== undefined; mod = waiting.pop()) {
        if (found.has(mod)) continue;
        found.add(mod);
        waiting.push(...direct.get(mod)!);
    }
    found.delete(start);
    return found;
}

function publicIds(projects: readonly ProjectEntry[], mods: number[]): Map<number, string> {
    const ids = new Map<number, string>();
    const used = new Set<string>();
    for (const mod of mods) {
        const { slug, name } = projects[mod]!;
        const base =
            (slug || name)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "") || "mod";
        let id = base;
        for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
        used.add(id);
        ids.set(mod, id);
    }
    return ids;
}

export function mapNeeds(projects: readonly ProjectEntry[]): Needs {
    const isMod = (at: number) => projects[at]!.type === "MOD";
    const mods = [...projects.keys()].filter(isMod);
    const ascending = (a: number, b: number) => a - b;
    const direct = new Map(
        mods.map((mod) => [
            mod,
            [...new Set(projects[mod]!.needs)]
                .filter((need) => need !== mod && isMod(need))
                .sort(ascending),
        ]),
    );
    const everything = new Map(mods.map((mod) => [mod, follow(mod, direct)]));
    const counts = countAll([...everything.values()].flatMap((needs) => [...needs]));
    const dependents = (mod: number) => counts.get(mod) ?? 0;

    const popular = (mod: number): SortKey => [
        -dependents(mod),
        ...nameKey(projects[mod]!.name),
        mod,
    ];
    const isLibrary = (mod: number) => projects[mod]!.categories.includes("library");

    const candidates = mods.filter((mod) => dependents(mod) >= MIN_DEPENDENTS);
    // Real mods come before libraries, so that a config library does not push out a mod players know.
    const chosen = sortBy(candidates, (mod) => [isLibrary(mod), ...popular(mod)]);
    const lines = sortBy(chosen.slice(0, MAX_NEED_LINES), popular);

    // Two mods that need each other are equally near.
    const isFarther = (line: number, other: number) =>
        everything.get(other)!.has(line) && !everything.get(line)!.has(other);
    const group = (mod: number): number | undefined => {
        if (lines.includes(mod)) return mod;
        const all = lines.filter((line) => everything.get(mod)!.has(line));
        const real = all.filter((line) => !isLibrary(line));
        const reached = real.length ? real : all;
        const nearest = reached.filter((line) => !reached.some((other) => isFarther(line, other)));
        return nearest.sort((a, b) => compareKeys(popular(a), popular(b)))[0];
    };

    const ids = publicIds(projects, mods);
    const byPosition = new Map(
        mods.map((mod): [number, Need] => [
            mod,
            {
                id: ids.get(mod)!,
                dependents: dependents(mod),
                direct: direct.get(mod)!,
                indirect: [...everything.get(mod)!]
                    .filter((need) => !direct.get(mod)!.includes(need))
                    .sort(ascending),
                group: group(mod),
            },
        ]),
    );
    return { byPosition, lines };
}
