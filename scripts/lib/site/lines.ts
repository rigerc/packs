import type { Needs } from "./needs.ts";
import type { Page, ProjectEntry } from "./page.ts";
import type { Chapter } from "./quests.ts";
import { capitalize, countAll, sortBy } from "./text.ts";

/** The coloured lines of the pages: categories, packs, mods that others need, and quest chapters. */

/** Above this many quest chapters, the last ones share a line. */
const MAX_LINES = 14;
const OTHER = "other";

type Colors = readonly [light: string, dark: string];

/** A category has the same colour in every pack. */
export const CATEGORY_COLORS: Record<string, Colors> = {
    adventure: ["#0f7a3d", "#38c172"],
    cursed: ["#7a4b4b", "#d3a6a6"],
    decoration: ["#c21f6a", "#ff5fa2"],
    economy: ["#7a5c00", "#ffd54a"],
    equipment: ["#a32440", "#e8505b"],
    food: ["#b0307a", "#ff7ab8"],
    "game-mechanics": ["#6a42d6", "#a78bfa"],
    library: ["#5d687d", "#b9c2d3"],
    magic: ["#8e24b8", "#d58bff"],
    management: ["#46556f", "#7f8ea8"],
    minigame: ["#b03a12", "#ff8a65"],
    mobs: ["#5a6e00", "#b5d334"],
    optimization: ["#0b62c4", "#3d9bff"],
    social: ["#00706a", "#6ee7d8"],
    storage: ["#7d5a1c", "#d6a35c"],
    technology: ["#c9200f", "#ff3b30"],
    transportation: ["#a35400", "#ff9f1c"],
    utility: ["#51658f", "#8fa3c8"],
    worldgen: ["#0b7479", "#19c3c9"],
    [OTHER]: ["#3a4255", "#e6ebfa"],
};

/** The front page gives each pack one of these, in the order the packs are listed. */
export const PACK_COLORS: readonly Colors[] = [
    ["#c9200f", "#ff3b30"],
    ["#8a5a00", "#ffb800"],
    ["#0b7479", "#19c3c9"],
    ["#6a42d6", "#a78bfa"],
    ["#0f7a3d", "#38c172"],
    ["#c21f6a", "#ff5fa2"],
    ["#0b62c4", "#3d9bff"],
    ["#a35400", "#ff9f1c"],
];

/** Mods and quest chapters have no colour of their own, so their lines take these in order. */
export const NEED_COLORS = [
    "technology",
    "optimization",
    "transportation",
    "worldgen",
    "decoration",
    "adventure",
    "game-mechanics",
    "economy",
    "equipment",
    "mobs",
    "social",
    "magic",
    "storage",
    "library",
] as const;

export type Line = {
    id: string;
    label: string;
    count: number;
    css: string;
    /** Of a pack: its version, Minecraft's, and the loader with its version. */
    facts?: string[];
};

export type LineMap = {
    lines: Line[];
    /** Maps each category, pack or chapter to the position of its line. */
    positions: Map<string, number>;
};

/** Makes a value safe for space-separated attributes and for the address. */
export const token = (value: string): string => value.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

export const categoryLabel = (slug: string): string =>
    capitalize(slug.split(/[-_]/).filter(Boolean).join(" "));

export const categoryClass = (slug: string): string =>
    `k-${Object.hasOwn(CATEGORY_COLORS, slug) ? slug : OTHER}`;

const mapLines = (lines: Line[]): LineMap => ({
    lines,
    positions: new Map(lines.map((line, at) => [line.id, at])),
});

/** The lines that hold any of the members, for an attribute. */
export function lineIds(map: LineMap, members: readonly string[]): string {
    const positions = members.map((m) => map.positions.get(m)).filter((at) => at !== undefined);
    return [...new Set(positions)]
        .sort((a, b) => a - b)
        .map((at) => map.lines[at]!.id)
        .join(" ");
}

/** Gives each category a line, the most common first. */
export function categoryLines(projects: readonly ProjectEntry[]): LineMap {
    const counts = countAll(projects.flatMap((project) => project.categories));
    const ordered = sortBy(counts, ([slug, count]) => [
        -count,
        categoryLabel(slug).toLowerCase(),
        slug,
    ]);
    return {
        lines: ordered.map(([slug, count]) => ({
            id: token(slug),
            label: categoryLabel(slug),
            count,
            css: categoryClass(slug),
        })),
        positions: new Map(ordered.map(([slug], at) => [slug, at])),
    };
}

/** Packs with the same name add their version, or their ID if that does not tell them apart. */
function packLabels(pages: readonly Page[]): string[] {
    return pages.map((page) => {
        const same = pages.filter((other) => other.name === page.name);
        if (same.length === 1) return page.name;
        const versions = new Set(same.map((other) => other.version));
        const isClear = versions.size === same.length && !versions.has(null);
        return isClear ? `${page.name} ${page.version}` : `${page.name} (${page.id})`;
    });
}

export function packLines(pages: readonly Page[]): LineMap {
    const labels = packLabels(pages);
    return mapLines(
        pages.map((page, at) => ({
            id: page.id,
            label: labels[at]!,
            count: page.projects.length,
            css: `p-${at % PACK_COLORS.length}`,
            facts: [page.version ?? "Not released yet", page.mcVersion, page.loader],
        })),
    );
}

/** Gives a line to each mod that enough others need, and counts those. */
export function needLines(projects: readonly ProjectEntry[], needs: Needs): LineMap {
    return mapLines(
        needs.lines.map((mod, at) => {
            const { id, dependents } = needs.byPosition.get(mod)!;
            const css = categoryClass(NEED_COLORS[at]!);
            return { id, label: projects[mod]!.name, count: dependents, css };
        }),
    );
}

export const countQuests = (chapters: readonly Chapter[]): number =>
    chapters.reduce((sum, chapter) => sum + chapter.quests.length, 0);

/** Gives each quest chapter a line. If there are too many, the last ones share a line. */
export function chapterLines(chapters: readonly Chapter[]): LineMap {
    const named = chapters.length <= MAX_LINES ? chapters : chapters.slice(0, MAX_LINES - 1);
    const rest = chapters.slice(named.length);
    const map = mapLines(
        named.map((chapter, at) => ({
            id: chapter.id,
            label: chapter.title,
            count: chapter.quests.length,
            css: categoryClass(NEED_COLORS[at]!),
        })),
    );
    if (rest.length > 0) {
        for (const chapter of rest) map.positions.set(chapter.id, named.length);
        // The slash keeps this apart from every chapter.
        const css = categoryClass(OTHER);
        map.lines.push({ id: "/other", label: "Other chapters", count: countQuests(rest), css });
    }
    return map;
}

export function colorCss(): string {
    const named = [
        ...Object.entries(CATEGORY_COLORS).map(([slug, colors]) => [`k-${slug}`, colors] as const),
        ...PACK_COLORS.map((colors, at) => [`p-${at}`, colors] as const),
    ];
    const values = named.map(([css, [light, dark]]) => `--${css}:light-dark(${light},${dark});`);
    const rules = named.map(([css]) => `.${css}{--c:var(--${css})}\n`);
    return `:root{${values.join("")}}\n${rules.join("")}`;
}

/** The lines that the script filters by. Written so that no name can end the script element. */
export function lineData(maps: Record<string, LineMap>): string {
    const data = Object.fromEntries(
        Object.entries(maps)
            .filter(([, map]) => map.lines.length > 0)
            .map(([name, map]) => [
                name,
                map.lines.map(({ id, label, css, facts }) => ({ id, label, css, facts })),
            ]),
    );
    return JSON.stringify(data).replaceAll("<", "\\u003c");
}
