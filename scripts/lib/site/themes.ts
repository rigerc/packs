import { MIN_DEPENDENTS, type Needs } from "./needs.ts";
import type { ProjectEntry } from "./page.ts";
import { countAll, nameKey, sortBy } from "./text.ts";

/** Picks what tells a reader what a pack is about: its biggest themes, and the mods that define them. */

/** Mods in these categories support a pack instead of defining it. */
const SUPPORT_CATEGORIES = ["library", "management", "optimization"];
/** Categories that every pack has. Mods in utility can still define a pack: Create is in it too. */
export const PLAIN_CATEGORIES = [...SUPPORT_CATEGORIES, "utility"];

const MAX_THEMES = 7;
export const MAX_STOPS = 8;
/** A theme needs this many mods, and this many of them must be worth showing. */
const MIN_THEME = 3;
const MIN_STOPS = 2;
/** More mods of one series, such as YUNG's, come after the other mods. */
const MAX_SERIES = 2;

export type Theme = {
    category: string;
    /** All mods in the category, also those that are not shown. */
    count: number;
    /** The mods that define it, as positions, the best known first. */
    mods: number[];
};

/** The categories that say something about the pack, the most common first. */
export function countThemes(projects: readonly ProjectEntry[]): [string, number][] {
    const categories = projects
        .filter((project) => project.type === "MOD")
        .flatMap((project) => project.categories)
        .filter((category) => !PLAIN_CATEGORIES.includes(category));
    return sortBy(countAll(categories), ([category, count]) => [-count, category]);
}

/**
 * Mods that change the game: first those that others are built on, then the most downloaded,
 * utilities last. Leaves out client-only mods, which change how the game looks.
 */
function definingMods(projects: readonly ProjectEntry[], needs: Needs): number[] {
    const found = [...needs.byPosition.keys()].filter((mod) => {
        const { side, categories } = projects[mod]!;
        return side !== "CLIENT" && !categories.some((c) => SUPPORT_CATEGORIES.includes(c));
    });
    return sortBy(found, (mod) => {
        const project = projects[mod]!;
        const { dependents } = needs.byPosition.get(mod)!;
        const isBase = dependents >= MIN_DEPENDENTS;
        return [
            isBase ? -dependents : 0,
            !isBase && project.categories.includes("utility"),
            -project.downloads,
            ...nameKey(project.name),
        ];
    });
}

function spreadSeries(projects: readonly ProjectEntry[], mods: number[]): number[] {
    const seen = new Map<string, number>();
    const first: number[] = [];
    const later: number[] = [];
    for (const mod of mods) {
        const series = nameKey(projects[mod]!.name)[0].split(/\s/)[0]!.replace(/:+$/, "");
        const count = (seen.get(series) ?? 0) + 1;
        seen.set(series, count);
        (count <= MAX_SERIES ? first : later).push(mod);
    }
    return [...first, ...later];
}

export function mapThemes(projects: readonly ProjectEntry[], needs: Needs): Theme[] {
    const known = definingMods(projects, needs);
    return countThemes(projects)
        .map(([category, count]): Theme => {
            const mods = known.filter((mod) => projects[mod]!.categories.includes(category));
            return { category, count, mods: spreadSeries(projects, mods).slice(0, MAX_STOPS) };
        })
        .filter((theme) => theme.count >= MIN_THEME && theme.mods.length >= MIN_STOPS)
        .slice(0, MAX_THEMES);
}

/** The mods that define the whole pack: the first of each theme, the second of each, and so on. */
export function mainMods(projects: readonly ProjectEntry[], needs: Needs): number[] {
    const themes = mapThemes(projects, needs);
    const chosen = new Set<number>();
    for (let rank = 0; rank < MAX_STOPS; rank++) {
        for (const { mods } of themes) {
            if (rank < mods.length && chosen.size < MAX_STOPS) chosen.add(mods[rank]!);
        }
    }
    return definingMods(projects, needs).filter((mod) => chosen.has(mod));
}
