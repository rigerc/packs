import type { Page, ProjectEntry } from "./page.ts";
import { nameKey, sortBy } from "./text.ts";

/** Finds out which projects of several packs are the same. */

/** What a key starts with if it is the hash of a file. */
export const HASH_KEY = "sha1 ";

/** A project as one pack has it. */
export type Copy = {
    name: string;
    /** "" if it is not known. */
    version: string;
    /** The keys of its files. A project on two platforms may have a file from each. */
    files: Set<string>;
};

export type SharedProject = {
    project: ProjectEntry;
    packs: Page[];
    /** By the pack's ID. */
    copies: Map<string, Copy>;
    /** The keys that no other project has. */
    keys: Set<string>;
};

/**
 * Says whether two packs have the same version. templates/site/site.js has the same rule.
 *
 * A mod can have the same version in different files, one for each platform. So different files are
 * only different versions if both have a version number.
 */
export function compareCopies(one: Copy, other: Copy): "same" | "different" | "unclear" {
    if ([...one.files].some((file) => other.files.has(file))) return "same";
    if (one.version && one.version === other.version) return "same";
    return one.version && other.version ? "different" : "unclear";
}

/**
 * Lists every project once with the packs that hold it. Projects are the same if they share a
 * platform ID or a file. Names are never compared, because different mods can have the same one.
 */
export function matchProjects(pages: readonly Page[]): SharedProject[] {
    const groups = new Set<{ keys: Set<string>; items: { page: Page; project: ProjectEntry }[] }>();
    for (const page of pages) {
        for (const project of page.projects) {
            // One project can connect others that had nothing in common so far.
            const same = [...groups].filter(({ keys }) =>
                project.keys.some((key) => keys.has(key)),
            );
            for (const group of same) groups.delete(group);
            groups.add({
                keys: new Set([...same.flatMap(({ keys }) => [...keys]), ...project.keys]),
                items: [...same.flatMap(({ items }) => items), { page, project }],
            });
        }
    }
    const shared = [...groups].map(({ keys, items }): SharedProject => {
        const copies = new Map<string, Copy>();
        for (const { page, project } of items) {
            const files = project.keys.filter((key) => key.startsWith(HASH_KEY));
            const copy = copies.get(page.id);
            copies.set(page.id, {
                name: copy?.name ?? project.name,
                version: copy?.version || project.version,
                files: new Set([...(copy?.files ?? []), ...files]),
            });
        }
        return {
            project: items.find((item) => item.project.description)?.project ?? items[0]!.project,
            packs: pages.filter((page) => copies.has(page.id)),
            copies,
            keys,
        };
    });
    return sortBy(shared, ({ project }) => [...nameKey(project.name), ...project.keys]);
}
