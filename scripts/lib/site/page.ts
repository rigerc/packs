import { existsSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob, posix } from "node:path";
import { BastionError } from "../errors.ts";
import { run } from "../exec.ts";
import { readConfig, readLock, type LockProject, type PakkuConfig } from "../lock.ts";
import type { Pack } from "../packs.ts";
import { isExported, sideOf, typeOf, type Platform } from "../platforms.ts";
import { previousReleaseTag } from "../semver.ts";
import { HASH_KEY } from "./match.ts";
import { parseProject, parseVersion, resolveCached, type ProjectMeta } from "./meta.ts";
import { EMBERS, hasEmbers, loadChapters, type Chapter } from "./quests.ts";
import {
    capitalize,
    countAll,
    isObject,
    nameKey,
    quoteUrl,
    singular,
    sortBy,
    upperFirst,
} from "./text.ts";

/** Collects what the public pages show about a pack. render.ts turns it into HTML. */

const DOCS = "docs/troubleshooting.md";

type TypeInfo = {
    label: string;
    /** Pakku's key in pakku.json "paths", and its default folder. */
    paths: [string, string];
    /** The part of the project's address. Without one there is no link rather than a guess. */
    modrinth?: string;
    curseforge?: string;
};

/** Every project type Pakku knows, in the order of the page. */
export const TYPES: Record<string, TypeInfo> = {
    MOD: { label: "Mods", paths: ["mods", "mods"], modrinth: "mod", curseforge: "mc-mods" },
    RESOURCE_PACK: {
        label: "Resource packs",
        paths: ["resource_packs", "resourcepacks"],
        modrinth: "resourcepack",
        curseforge: "texture-packs",
    },
    SHADER: {
        label: "Shaders",
        paths: ["shader_packs", "shaderpacks"],
        modrinth: "shader",
        curseforge: "shaders",
    },
    DATA_PACK: { label: "Data packs", paths: ["data_packs", "datapacks"], modrinth: "datapack" },
    WORLD: { label: "Worlds", paths: ["worlds", "saves"] },
};

const PLATFORMS: readonly Platform[] = ["modrinth", "curseforge"];
const PLATFORM_LABELS: Record<Platform, string> = {
    curseforge: "CurseForge",
    modrinth: "Modrinth",
};
const LOADER_LABELS: Record<string, string> = { neoforge: "NeoForge" };

/** What Pakku writes as name and slug when CurseForge gave it neither. */
const PLACEHOLDER = /^project-\d+$/;

/** The group of files that are in no folder. */
const GAME_FOLDER = "Game folder";
const OVERRIDE_TREES = [".pakku/overrides", ".pakku/client-overrides", ".pakku/server-overrides"];

const TAGLINE_MAX = 160;
const DESCRIPTION_MAX = 1200;
const LINK_LABEL_MAX = 40;
const URL_MAX = 500;
const CONFIG_NAME_MAX = 80;
const CONFIG_DESCRIPTION_MAX = 280;
const CONFIG_FILE_MAX = 300;
const TAG_MAX = 30;
const MAX_TAGS = 8;

export type PageLink = { label: string; url: string };

export type ConfigHighlight = {
    name: string;
    description: string;
    tags: string[];
    file?: string;
};

export type ConfigGroup = { name: string; files: string[] };

export type ProjectEntry = {
    name: string;
    description: string;
    monogram: string;
    type: string;
    side: string;
    categories: string[];
    iconUrl: string | null;
    links: PageLink[];
    /** Identifies the same project in another pack, by platform and by file. Internal: never rendered. */
    keys: string[];
    /** The name in the project's platform address. */
    slug: string;
    /** The projects this one cannot run without, as positions in Page.projects. */
    needs: number[];
    /** Modrinth's download count, to put well-known projects first. Internal: never rendered. */
    downloads: number;
    /** The version of its file, or "" if that is not known. */
    version: string;
};

export type SiteJson = {
    tagline?: string;
    /** Paragraphs. */
    description: string[];
    links: PageLink[];
    configs: ConfigHighlight[];
    listed: boolean;
};

export type Page = SiteJson & {
    id: string;
    name: string;
    /** The latest release, or null if there is none. */
    version: string | null;
    mcVersion: string;
    loader: string;
    platforms: string[];
    configGroups: ConfigGroup[];
    projects: ProjectEntry[];
    chapters: Chapter[];
};

export type LoadOptions = {
    refreshMeta?: boolean;
    /** Fail when Modrinth cannot be reached, instead of using what is cached. */
    requireMeta?: boolean;
    refreshNames?: boolean;
    minecraftJar?: string;
};

export type LoadDeps = {
    log: (line: string) => void;
    /** Modrinth's projects by ID; those it does not have are left out. */
    fetchProjects: (ids: string[]) => Promise<Map<string, unknown>>;
    /** The version numbers of files by SHA-1; those Modrinth does not have are left out. */
    fetchVersions: (hashes: string[]) => Promise<Map<string, unknown>>;
    /** Every tag of the repository; the pack's own ones say which version is the latest. */
    tags: string[];
    /** The pack's files that belong to it, relative to its folder and with forward slashes. */
    listFiles: (dir: string) => Promise<string[]>;
};

/**
 * What Git tracks or would track. The game also runs from the pack folder, and what it leaves there
 * for one player is ignored by Git and must not reach a public page.
 */
export async function gitFiles(dir: string): Promise<string[]> {
    const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
    const r = await run("git", args, { cwd: dir });
    if (r.code !== 0) {
        throw new BastionError(`git ls-files failed in ${dir}`, {
            hint: r.stderr.trim() || "the pack pages need a git checkout",
            docs: `${DOCS}#site-git-failed`,
        });
    }
    // A tracked file deleted in the working tree is not part of the pack any more.
    return [...new Set(r.stdout.split("\0"))].filter((f) => f !== "" && existsSync(join(dir, f)));
}

export const typeLabel = (type: string): string =>
    TYPES[type]?.label ?? capitalize(type.replaceAll("_", " "));

const isInside = (file: string, folder: string): boolean => file.startsWith(`${folder}/`);

/** A clean relative path, or undefined if it could lead out of the pack. */
function relativePath(value: string): string | undefined {
    if (/[\\:]/.test(value) || value.startsWith("/")) return undefined;
    const path = posix.normalize(value).replace(/\/$/, "");
    return path === "." || value.split("/").includes("..") ? undefined : path;
}

/** Checks packs/<id>/site.json by hand, so that a mistake is named instead of published. */
export function readSiteJson(pack: Pack): SiteJson {
    const file = join(pack.dir, "site.json");
    const fail = (message: string): never => {
        throw new BastionError(`packs/${pack.id}/site.json: ${message}`, {
            hint: "see the fields in docs/guides/pack-site.md",
            docs: `${DOCS}#site-json-invalid`,
        });
    };
    if (!existsSync(file)) return { description: [], links: [], configs: [], listed: true };

    const text = (value: unknown, where: string, max: number): string => {
        if (typeof value !== "string" || !value.trim()) {
            return fail(`${where} must be a non-empty string`);
        }
        const trimmed = value.trim();
        return [...trimmed].length > max
            ? fail(`${where} is longer than ${max} characters`)
            : trimmed;
    };
    const fields = (
        value: unknown,
        where: string,
        required: string[],
        optional: string[],
    ): Record<string, unknown> => {
        if (!isObject(value)) return fail(`${where} must be an object`);
        const allowed = [...required, ...optional];
        const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
        if (unknown.length) fail(`${where} has unknown keys: ${unknown.sort().join(", ")}`);
        const missing = required.filter((key) => !(key in value));
        if (missing.length) fail(`${where} needs ${missing.join(" and ")}`);
        return value;
    };
    const list = (value: unknown, where: string): unknown[] => {
        if (value === undefined) return [];
        return Array.isArray(value) ? value : fail(`${where} must be a list`);
    };
    const httpsUrl = (value: unknown, where: string): string => {
        const url = text(value, where, URL_MAX);
        return /^https:\/\/\S+$/i.test(url) && URL.canParse(url)
            ? url
            : fail(`${where} must be an https URL`);
    };

    let json: unknown;
    try {
        json = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        fail(`not valid JSON (${(e as Error).message})`);
    }
    const raw = fields(
        json,
        "the file",
        [],
        ["tagline", "description", "links", "configs", "listed"],
    );
    const listed = raw["listed"] ?? true;
    if (typeof listed !== "boolean") return fail("listed must be true or false");

    return {
        ...("tagline" in raw ? { tagline: text(raw["tagline"], "tagline", TAGLINE_MAX) } : {}),
        description:
            "description" in raw
                ? text(raw["description"], "description", DESCRIPTION_MAX)
                      .split(/\n\s*\n/)
                      .map((paragraph) => paragraph.trim())
                : [],
        links: list(raw["links"], "links").map((value, i) => {
            const link = fields(value, `links[${i}]`, ["label", "url"], []);
            return {
                label: text(link["label"], `links[${i}].label`, LINK_LABEL_MAX),
                url: httpsUrl(link["url"], `links[${i}].url`),
            };
        }),
        configs: list(raw["configs"], "configs").map((value, i) => {
            const where = `configs[${i}]`;
            const item = fields(value, where, ["name", "description"], ["tags", "file"]);
            const tags = list(item["tags"], `${where}.tags`);
            if (tags.length > MAX_TAGS) fail(`${where}.tags has more than ${MAX_TAGS} tags`);
            const highlight: ConfigHighlight = {
                name: text(item["name"], `${where}.name`, CONFIG_NAME_MAX),
                description: text(
                    item["description"],
                    `${where}.description`,
                    CONFIG_DESCRIPTION_MAX,
                ),
                tags: tags.map((tag, n) => text(tag, `${where}.tags[${n}]`, TAG_MAX)),
            };
            if (!("file" in item)) return highlight;
            const named = text(item["file"], `${where}.file`, CONFIG_FILE_MAX);
            const path = relativePath(named) ?? fail(`${where}.file is an unsafe path: ${named}`);
            return { ...highlight, file: path };
        }),
        listed,
    };
}

/**
 * Whether Pakku ships the file. A pattern that fits a folder chooses all files in it, and one that
 * starts with "!" leaves them out. The last pattern counts, and one for a file goes before one for
 * its folder.
 */
function isChosen(file: string, patterns: string[]): boolean {
    for (let path = file; path !== "."; path = dirname(path)) {
        const rule = patterns.findLast((p) =>
            matchesGlob(path, p.replace(/^!/, "").replace(/^\.\//, "").replace(/\/$/, "")),
        );
        if (rule !== undefined) return !rule.startsWith("!");
    }
    return false;
}

/** The config files the pack ships, by folder. `inventory` also has the quest files. */
export function inventoryConfigs(
    config: PakkuConfig,
    files: string[],
): { groups: ConfigGroup[]; inventory: Set<string> } {
    const lists = [config.overrides, config.client_overrides, config.server_overrides];
    // Mods, resource packs, shaders and so on that the pack bundles itself are not config files.
    const bundled = Object.values(TYPES).map(({ paths: [key, dir] }) => config.paths?.[key] ?? dir);
    const inventory = new Set<string>();
    const groups = new Map<string, string[]>();
    const add = (group: string, path: string, inGame: string) => {
        if (path.split("/").some((part) => part.startsWith("."))) return;
        inventory.add(group === GAME_FOLDER ? path : `${group}/${path}`);
        // Quests have a tab of their own, and a file name can give a hidden quest away.
        if (isInside(inGame, EMBERS)) return;
        groups.set(group, [...(groups.get(group) ?? []), path]);
    };
    for (const file of files.toSorted()) {
        if (!lists.some((patterns) => isChosen(file, patterns ?? []))) continue;
        const slash = file.indexOf("/");
        if (slash === -1) add(GAME_FOLDER, file, file);
        else add(file.slice(0, slash), file.slice(slash + 1), file);
    }
    // Pakku copies these as whole trees, without a setting.
    for (const tree of OVERRIDE_TREES) {
        for (const file of files.filter((f) => isInside(f, tree)).sort()) {
            const path = file.slice(tree.length + 1);
            if (!bundled.some((folder) => isInside(path, folder))) add(tree, path, path);
        }
    }
    return { groups: [...groups].map(([name, paths]) => ({ name, files: paths })), inventory };
}

const platformValue = (
    project: LockProject,
    field: "name" | "slug" | "id",
    platform: Platform,
): string => project[field]?.[platform]?.trim() ?? "";

/** The SHA-1 of each file. Modrinth's own comes first, because Modrinth knows its version. */
function hashesOf(project: LockProject): string[] {
    const files = sortBy(project.files, (file) => [file.type !== "modrinth"]);
    const hashes = files.map((file) => file.hashes?.["sha1"]?.toLowerCase());
    return [...new Set(hashes.filter((sha1) => sha1 !== undefined))];
}

function monogram(name: string): string {
    const words = (name.match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => [...w]);
    if (words.length === 0) return "?";
    const letters = words.length === 1 ? words[0]!.slice(0, 2) : [words[0]![0], words[1]![0]];
    return letters.join("").toUpperCase();
}

function projectEntry(
    project: LockProject,
    config: PakkuConfig,
    meta: Map<string, ProjectMeta>,
): ProjectEntry {
    const type = typeOf(config, project);
    const modrinthId = platformValue(project, "id", "modrinth");
    const found = meta.get(modrinthId);
    const isReal = (value: string) => value !== "" && !PLACEHOLDER.test(value);
    const values = (field: "name" | "slug") =>
        PLATFORMS.map((platform) => platformValue(project, field, platform)).filter(isReal);
    // An internal ID says nothing to a player.
    const unnamed = `Unnamed ${singular(TYPES[type]?.label ?? "Projects").toLowerCase()}`;
    const name = found?.title ?? values("name")[0] ?? values("slug")[0] ?? unnamed;

    const curseforgeSlug = platformValue(project, "slug", "curseforge");
    const addresses = {
        modrinth: ["https://modrinth.com", TYPES[type]?.modrinth],
        curseforge: ["https://www.curseforge.com/minecraft", TYPES[type]?.curseforge],
    } as const;
    return {
        name,
        description: found?.description ?? "",
        monogram: monogram(name),
        type,
        side: sideOf(config, project),
        categories: found?.categories ?? [],
        iconUrl: found?.icon_url ?? null,
        links: PLATFORMS.flatMap((platform) => {
            const slug = platformValue(project, "slug", platform);
            const [base, path] = addresses[platform];
            if (!isReal(slug) || path === undefined) return [];
            return [{ label: PLATFORM_LABELS[platform], url: `${base}/${path}/${quoteUrl(slug)}` }];
        }),
        keys: [
            ...(modrinthId ? [`modrinth ${modrinthId}`] : []),
            // CurseForge slugs are unique only within one project type.
            ...(curseforgeSlug ? [`curseforge ${type} ${curseforgeSlug}`] : []),
            ...hashesOf(project).map((sha1) => `${HASH_KEY}${sha1}`),
        ],
        slug: values("slug")[0] ?? "",
        needs: [],
        downloads: found?.downloads ?? 0,
        version: "",
    };
}

/** What each project needs, as positions. Leaves out anything that is not in the pack. */
function findNeeds(projects: LockProject[]): number[][] {
    const positions = new Map<string, number>();
    projects.forEach((project, at) => {
        positions.set(`pakku ${project.pakku_id}`, at);
        for (const [platform, id] of Object.entries(project.id)) {
            positions.set(`${platform} ${id}`, at);
        }
    });
    return projects.map((project, at) => {
        const wanted = [
            ...(project.pakku_links ?? []).map((id) => `pakku ${id}`),
            ...project.files.flatMap((file) =>
                (file.required_dependencies ?? []).map((id) => `${file.type} ${id}`),
            ),
        ];
        const found = new Set(wanted.map((key) => positions.get(key)));
        return [...found].filter((n) => n !== undefined && n !== at).sort((a, b) => a! - b!);
    }) as number[][];
}

/** The page data from the pack, its optional site.json and the cached Modrinth metadata. */
export async function loadPage(
    root: string,
    pack: Pack,
    options: LoadOptions,
    deps: LoadDeps,
): Promise<Page> {
    const lock = readLock(pack.dir);
    const config = readConfig(pack.dir);
    const site = readSiteJson(pack);
    const files = await deps.listFiles(pack.dir);
    const { groups, inventory } = inventoryConfigs(config, files);
    for (const { name, file } of site.configs) {
        if (file === undefined || inventory.has(file)) continue;
        throw new BastionError(
            `packs/${pack.id}/site.json: "${name}" names a file the pack does not ship: ${file}`,
            {
                hint: "give the path of a tracked file in an override folder, such as config/some-mod.toml",
                docs: `${DOCS}#site-json-invalid`,
            },
        );
    }

    const exported = lock.projects.filter((project) => isExported(config, project));
    const lookup = {
        log: deps.log,
        refresh: options.refreshMeta,
        required: options.requireMeta,
    };
    const meta = await resolveCached({
        ...lookup,
        cacheFile: join(pack.dir, "build", "site-meta.json"),
        keys: exported.map((project) => platformValue(project, "id", "modrinth")),
        parse: parseProject,
        fetch: deps.fetchProjects,
    });
    const entries = sortBy(
        exported.map((project) => ({ project, entry: projectEntry(project, config, meta) })),
        ({ project, entry }) => [...nameKey(entry.name), project.pakku_id],
    );
    const needs = findNeeds(entries.map(({ project }) => project));

    const shipsQuests = [...inventory].some((file) => isInside(file, EMBERS));
    const [loader = "", loaderVersion = ""] = Object.entries(lock.loaders)[0] ?? [];
    const platforms: Platform[] =
        lock.target === "multiplatform" ? ["curseforge", "modrinth"] : [lock.target as Platform];
    return {
        ...site,
        id: pack.id,
        name: config.name,
        version: previousReleaseTag(deps.tags, pack.id),
        mcVersion: lock.mc_versions[0] ?? "",
        loader: `${LOADER_LABELS[loader] ?? upperFirst(loader)} ${loaderVersion}`,
        platforms: platforms.map((platform) => PLATFORM_LABELS[platform] ?? platform),
        configGroups: groups,
        projects: entries.map(({ entry }, at) => ({ ...entry, needs: needs[at]! })),
        chapters:
            shipsQuests && hasEmbers(exported)
                ? loadChapters({
                      root,
                      pack,
                      mcVersion: lock.mc_versions[0] ?? "",
                      log: deps.log,
                      refreshNames: options.refreshNames,
                      minecraftJar: options.minecraftJar,
                  })
                : [],
    };
}

/** Adds the version of each project's file. Only a comparison of packs needs them. */
export async function addVersions(
    pack: Pack,
    page: Page,
    options: LoadOptions,
    deps: LoadDeps,
): Promise<Page> {
    const hashes = (project: ProjectEntry) =>
        project.keys.filter((k) => k.startsWith(HASH_KEY)).map((k) => k.slice(HASH_KEY.length));
    const versions = await resolveCached({
        log: deps.log,
        refresh: options.refreshMeta,
        required: options.requireMeta,
        cacheFile: join(pack.dir, "build", "site-versions.json"),
        keys: page.projects.flatMap(hashes),
        parse: parseVersion,
        fetch: deps.fetchVersions,
    });
    const versionOf = (project: ProjectEntry) =>
        hashes(project)
            .map((sha1) => versions.get(sha1))
            .find(Boolean) ?? "";
    return {
        ...page,
        projects: page.projects.map((project) => ({ ...project, version: versionOf(project) })),
    };
}

export const configFileCount = (page: Page): number =>
    page.configGroups.reduce((sum, group) => sum + group.files.length, 0);

/** The number of projects of each type, in the order of the page. */
export function typeCounts(projects: readonly ProjectEntry[]): [string, number][] {
    const order = Object.keys(TYPES);
    return sortBy(countAll(projects.map((project) => project.type)), ([type]) => [
        order.includes(type) ? order.indexOf(type) : order.length,
        type,
    ]);
}
