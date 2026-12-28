import { copyFileSync, existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BastionError, main } from "./lib/errors.ts";
import { createModrinthClient, defaultUserAgent, type ModrinthClient } from "./lib/modrinth.ts";
import { gitTags, listPacks, resolvePack, type Pack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import {
    addVersions,
    gitFiles,
    loadPage,
    type LoadDeps,
    type LoadOptions,
} from "./lib/site/page.ts";
import { renderIndex, renderPage, TEMPLATES } from "./lib/site/render.ts";
import { sortBy } from "./lib/site/text.ts";
import { writeAtomic } from "./lib/site/write.ts";

const DOCS = "docs/troubleshooting.md";
const FONT_FILES = ["cabin.woff2", "cabin-OFL.txt"];
/** In every page. Pages without it are not ours to remove. */
const GENERATOR = '<meta name="generator" content="bastionpack">';
/** Modrinth takes the IDs in the address, which has a limit. */
const BATCH_SIZE = 100;

function usage(message: string): BastionError {
    return new BastionError(message, {
        hint: "usage: task site:build [PACK=<id>] [-- --refresh-meta --require-meta --refresh-names --minecraft-jar <file>]",
        docs: `${DOCS}#site-usage`,
    });
}

/** `cwd` is where the user typed the command, which a relative path refers to. */
export function parseSiteArgs(argv: string[], cwd: string): LoadOptions {
    try {
        const { values } = parseArgs({
            args: argv,
            options: {
                "refresh-meta": { type: "boolean" },
                "require-meta": { type: "boolean" },
                "refresh-names": { type: "boolean" },
                "minecraft-jar": { type: "string" },
            },
        });
        const jar = values["minecraft-jar"];
        return {
            refreshMeta: values["refresh-meta"],
            requireMeta: values["require-meta"],
            refreshNames: values["refresh-names"],
            minecraftJar: jar && resolve(cwd, jar),
        };
    } catch (e) {
        throw usage((e as Error).message);
    }
}

/** Looks things up in Modrinth's API, a batch at a time. */
export function modrinthLookups(
    client: Pick<ModrinthClient, "getProjects" | "getVersionsByHash">,
): Pick<LoadDeps, "fetchProjects" | "fetchVersions"> {
    const inBatches =
        (look: (keys: string[]) => Promise<[string, unknown][]>) => async (keys: string[]) => {
            const found = new Map<string, unknown>();
            for (let at = 0; at < keys.length; at += BATCH_SIZE) {
                for (const [key, value] of await look(keys.slice(at, at + BATCH_SIZE))) {
                    found.set(key, value);
                }
            }
            return found;
        };
    return {
        fetchProjects: inBatches(async (ids) =>
            (await client.getProjects(ids)).map((project) => [project.id, project]),
        ),
        fetchVersions: inBatches(async (hashes) =>
            Object.entries(await client.getVersionsByHash(hashes)).map(([sha1, version]) => [
                sha1,
                version.version_number,
            ]),
        ),
    };
}

const siteDir = (root: string): string => join(root, "site");

function writePage(dir: string, html: string, deps: LoadDeps): string {
    const file = join(dir, "index.html");
    writeAtomic(file, html);
    for (const name of FONT_FILES) copyFileSync(join(TEMPLATES, name), join(dir, name));
    deps.log(file);
    return file;
}

/** Writes one pack's page, also of an unlisted pack, and leaves the rest of the site as it is. */
export async function buildPage(
    root: string,
    pack: Pack,
    options: LoadOptions,
    deps: LoadDeps,
): Promise<string> {
    const page = await loadPage(root, pack, options, deps);
    // Links to the front page only where it exists and has this pack, so that no link is dead.
    const front = join(siteDir(root), "index.html");
    const text = page.listed && existsSync(front) ? readFileSync(front, "utf8") : "";
    const home = text.includes(`href="${pack.id}/index.html`);
    const html = renderPage(page, { home, compare: home && text.includes('id="with"') });
    return writePage(join(siteDir(root), pack.id), html, deps);
}

/** Removes the pages of packs that are gone or not listed. Deletes only what this script writes. */
function removeStale(root: string, keep: string[], deps: LoadDeps): void {
    for (const entry of readdirSync(siteDir(root), { withFileTypes: true })) {
        const dir = join(siteDir(root), entry.name);
        const page = join(dir, "index.html");
        if (!entry.isDirectory() || keep.includes(entry.name) || !existsSync(page)) continue;
        if (!readFileSync(page, "utf8").includes(GENERATOR)) continue;
        for (const name of ["index.html", ...FONT_FILES]) rmSync(join(dir, name), { force: true });
        const isEmpty = readdirSync(dir).length === 0;
        if (isEmpty) rmdirSync(dir);
        deps.log(isEmpty ? `Removed ${dir}` : `Removed the page in ${dir}, kept its other files`);
    }
}

/** Writes the front page and the page of every listed pack, and removes the others. */
export async function buildSite(
    root: string,
    options: LoadOptions,
    deps: LoadDeps,
): Promise<string> {
    const packs = listPacks(root).map((id) => resolvePack({ root, pack: id }));
    const loaded = [];
    // Everything is loaded before anything is written, so a failure keeps the old site.
    for (const pack of packs)
        loaded.push({ pack, page: await loadPage(root, pack, options, deps) });
    const listed = sortBy(
        loaded.filter(({ page }) => page.listed),
        ({ page }) => [page.name.toLowerCase(), page.id],
    );
    if (listed.length === 0) {
        throw new BastionError("There are no packs to list", {
            hint: 'create one with `task packs:new -- <id>`, or remove "listed": false from a site.json',
            docs: `${DOCS}#site-no-packs`,
        });
    }
    const compare = listed.length > 1;
    let pages = listed.map(({ page }) => page);
    if (compare) {
        pages = [];
        for (const { pack, page } of listed) {
            pages.push(await addVersions(pack, page, options, deps));
        }
    }
    const front = renderIndex(pages);
    for (const page of pages) {
        writePage(join(siteDir(root), page.id), renderPage(page, { home: true, compare }), deps);
    }
    const file = writePage(siteDir(root), front, deps);
    removeStale(
        root,
        pages.map((page) => page.id),
        deps,
    );
    return file;
}

if (import.meta.main) {
    main(async () => {
        const root = repoRoot();
        const options = parseSiteArgs(
            process.argv.slice(2),
            process.env["PACK_CWD"] || process.cwd(),
        );
        const client = createModrinthClient({ userAgent: await defaultUserAgent(root) });
        const deps: LoadDeps = {
            ...modrinthLookups(client),
            log: (line) => console.log(line),
            tags: await gitTags(root),
            listFiles: gitFiles,
        };
        // Unlike pack tasks this never goes by the folder: without PACK it builds the whole site.
        const id = process.env["TASK_PACK"];
        if (id) await buildPage(root, resolvePack({ root, pack: id }), options, deps);
        else await buildSite(root, options, deps);
    });
}
