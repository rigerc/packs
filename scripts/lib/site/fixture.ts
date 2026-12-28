import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import type { PakkuConfig } from "../lock.ts";
import { resolvePack, type Pack } from "../packs.ts";
import type { LoadDeps, Page, ProjectEntry } from "./page.ts";

/** Small packs and pages for the tests of the pack pages. */

export const EMBERS_JAR = "embersquesting-1.0.jar";

export type TestProject = {
    pakku_id: string;
    type?: string;
    side?: string;
    name?: Record<string, string>;
    slug?: Record<string, string>;
    id?: Record<string, string>;
    files?: unknown[];
    pakku_links?: string[];
    export?: boolean;
};

export const makeRoot = (): string => mkdtempSync(join(tmpdir(), "site-"));

export function put(root: string, file: string, content: unknown): void {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
}

/** A project on Modrinth whose ID, slug and name all come from `id`. */
export function onModrinth(id: string, more: Partial<TestProject> = {}): TestProject {
    return {
        pakku_id: `pakku-${id}`,
        name: { modrinth: id },
        slug: { modrinth: id.toLowerCase() },
        id: { modrinth: id },
        files: [{ type: "modrinth", file_name: `${id}.jar`, hashes: { sha1: `hash-${id}` } }],
        ...more,
    };
}

export function makePack(
    root: string,
    id: string,
    o: {
        projects?: TestProject[];
        config?: Partial<PakkuConfig> & Record<string, unknown>;
        site?: unknown;
        files?: Record<string, unknown>;
    } = {},
): Pack {
    const dir = `packs/${id}`;
    put(root, `${dir}/pakku.json`, { name: id, version: "0.0.0-dev", ...o.config });
    put(root, `${dir}/pakku-lock.json`, {
        target: "multiplatform",
        mc_versions: ["1.21.1"],
        loaders: { neoforge: "21.1.1" },
        projects: (o.projects ?? []).map((project) => ({
            type: "MOD",
            side: "BOTH",
            name: {},
            slug: {},
            id: {},
            files: [],
            ...project,
        })),
    });
    if (o.site !== undefined) put(root, `${dir}/site.json`, o.site);
    for (const [file, content] of Object.entries(o.files ?? {})) {
        put(root, `${dir}/${file}`, content);
    }
    return resolvePack({ root, pack: id });
}

export type TestDeps = LoadDeps & { lines: string[]; asked: string[][] };

/** Answers from `projects` instead of Modrinth, and lists every file instead of asking Git. */
export function makeDeps(
    projects: Record<string, unknown> = {},
    versions: Record<string, unknown> = {},
    tags: string[] = [],
): TestDeps {
    const lines: string[] = [];
    const asked: string[][] = [];
    const answer = (known: Record<string, unknown>) => async (keys: string[]) => {
        asked.push(keys);
        return new Map(keys.filter((key) => key in known).map((key) => [key, known[key]]));
    };
    return {
        lines,
        asked,
        log: (line) => void lines.push(line),
        fetchProjects: answer(projects),
        fetchVersions: answer(versions),
        tags,
        listFiles: async (dir) =>
            readdirSync(dir, { recursive: true, withFileTypes: true })
                .filter((entry) => entry.isFile())
                .map((entry) => relative(dir, join(entry.parentPath, entry.name))),
    };
}

export function entry(name: string, more: Partial<ProjectEntry> = {}): ProjectEntry {
    const slug = name.toLowerCase().replaceAll(" ", "-");
    return {
        name,
        description: "",
        monogram: name.slice(0, 2).toUpperCase(),
        type: "MOD",
        side: "BOTH",
        categories: [],
        iconUrl: null,
        links: [{ label: "Modrinth", url: `https://modrinth.com/mod/${slug}` }],
        keys: [`modrinth ${name}`],
        slug,
        needs: [],
        downloads: 0,
        version: "",
        ...more,
    };
}

export function page(id: string, projects: ProjectEntry[] = [], more: Partial<Page> = {}): Page {
    return {
        id,
        name: id,
        version: null,
        mcVersion: "1.21.1",
        loader: "NeoForge 21.1.1",
        platforms: ["CurseForge", "Modrinth"],
        description: [],
        links: [],
        configs: [],
        listed: true,
        configGroups: [],
        projects,
        chapters: [],
        ...more,
    };
}
