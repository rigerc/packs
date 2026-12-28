import { BastionError } from "./errors.ts";
import type { LockProject, PakkuLock } from "./lock.ts";
import type { PackMeta } from "./pack-meta.ts";
import { fileOn, missingPlatform, projectKeys, unlinked, type Platform } from "./platforms.ts";

const DOCS = "docs/troubleshooting.md";
const PLATFORMS: Platform[] = ["modrinth", "curseforge"];
const NAMES: Record<Platform, string> = { modrinth: "Modrinth", curseforge: "CurseForge" };
const SIMILAR_SHOWN = 5;
/** Each takes two requests, and ModDex allows 60 a minute. */
const MAX_SUGGESTED = 20;

export type ModdexListing = {
    id: string | number;
    slug: string | null;
    url: string | null;
    delisted_at?: string | null;
};

type Listings = { modrinth: ModdexListing | null; curseforge: ModdexListing | null };

export type ModdexProject = Listings & {
    id: number;
    name: string;
    summary: string | null;
    available: boolean;
    rating: { average: number | null; count: number; written_count: number };
    links: { web: string; reviews: string };
    minecraft_versions: string[];
    loaders: { slug: string }[];
};

export type ModdexFile = {
    file_name: string;
    release_type: string;
    released_at: string | null;
};

export type ModdexDependency = {
    name: string;
    modrinth_id: string | null;
    curseforge_id: number | null;
    project: Listings | null;
};

type LookupKey = "modrinth_id" | "modrinth_slug" | "curseforge_id" | "curseforge_slug" | "url";

export type ModdexClient = {
    /** Null when ModDex does not have the mod. */
    lookup(key: LookupKey, value: string): Promise<ModdexProject | null>;
    /** The newest files first. */
    files(
        id: number,
        f: { platform: Platform; gameVersion: string; loader: string; limit: number },
    ): Promise<ModdexFile[]>;
    /** What the mod's listing on this platform declares as incompatible. */
    incompatible(id: number, platform: Platform): Promise<ModdexDependency[]>;
    similar(id: number): Promise<ModdexProject[]>;
};

export function createModdexClient(
    opts: { baseUrl?: string; token?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): ModdexClient {
    const base = opts.baseUrl ?? "https://moddex.gg/api/v2";
    const doFetch = opts.fetchImpl ?? fetch;
    const token = opts.token?.trim();
    const timeoutMs = opts.timeoutMs ?? 15_000;

    /** The parsed body, or null for a 404. */
    async function request<T>(path: string, params: Record<string, string>): Promise<T | null> {
        const headers: Record<string, string> = {
            Accept: "application/json",
            "User-Agent": "modpack-tools",
        };
        if (token) headers["Authorization"] = `Bearer ${token}`;
        let res: Response;
        try {
            res = await doFetch(`${base}${path}?${new URLSearchParams(params)}`, {
                headers,
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch {
            throw new BastionError("Can't reach ModDex", {
                hint: `check your connection or https://moddex.gg (requests time out after ${timeoutMs / 1000}s)`,
                docs: `${DOCS}#moddex-unreachable`,
            });
        }
        if (res.status === 404) return null;
        if (res.status === 429) {
            const seconds = Number(res.headers.get("Retry-After"));
            throw new BastionError("ModDex rate limit hit (HTTP 429)", {
                hint: `wait ${seconds > 0 ? `${seconds} seconds` : "a minute"} and retry; a MODDEX_TOKEN raises the limit`,
                docs: `${DOCS}#moddex-rate-limited`,
            });
        }
        if (res.status === 401 || res.status === 403) {
            throw new BastionError(`ModDex rejected the request (HTTP ${res.status})`, {
                hint: "renew or remove MODDEX_TOKEN in .env; it is optional and expires after 90 days",
                docs: `${DOCS}#moddex-auth`,
            });
        }
        const failed = (message: string) =>
            new BastionError(message, {
                hint: "retry later; `task mods:find` and the other mods tasks do not need ModDex",
                docs: `${DOCS}#moddex-request-failed`,
            });
        if (!res.ok) throw failed(`ModDex returned HTTP ${res.status}`);
        try {
            return (await res.json()) as T;
        } catch {
            throw failed("ModDex returned an unreadable response");
        }
    }

    return {
        async lookup(key, value) {
            const r = await request<{ data: ModdexProject }>("/lookup", {
                [key]: value,
                type: "mod",
            });
            return r?.data ?? null;
        },
        async files(id, f) {
            const r = await request<{ data: ModdexFile[] }>(`/projects/${id}/files`, {
                platform: f.platform,
                minecraft_version: f.gameVersion,
                loader: f.loader,
                per_page: String(f.limit),
            });
            return r?.data ?? [];
        },
        async incompatible(id, platform) {
            const r = await request<{ incompatible: ModdexDependency[] }>(
                `/projects/${id}/dependencies`,
                { platform, per_page: "1" },
            );
            return r?.incompatible ?? [];
        },
        async similar(id) {
            const r = await request<{ data: ModdexProject[] }>(`/projects/${id}/similar`, {
                per_page: "50",
            });
            return r?.data ?? [];
        },
    };
}

/** The pack's mod with one of these platform IDs. */
function inPack(
    lock: PakkuLock,
    ids: { modrinth?: string | number | null; curseforge?: string | number | null },
): LockProject | undefined {
    return lock.projects.find((p) =>
        PLATFORMS.some((platform) => ids[platform] && p.id[platform] === String(ids[platform])),
    );
}

const listingInPack = (lock: PakkuLock, m: Listings) =>
    inPack(lock, { modrinth: m.modrinth?.id, curseforge: m.curseforge?.id });

/** The names come from other people, so nothing in them may control the terminal. */
const clean = (text: string) =>
    text
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .replace(/ +/g, " ")
        .trim();

const stars = (r: ModdexProject["rating"]) =>
    r.average === null || r.count === 0
        ? "not rated"
        : `${r.average}/5 from ${r.count} ${r.count === 1 ? "rating" : "ratings"}`;

/** `query` is a link, or a slug on either platform. */
async function findProject(
    client: ModdexClient,
    lock: PakkuLock,
    query: string,
): Promise<ModdexProject | null> {
    if (query.includes("/")) return client.lookup("url", query);
    // The pack knows which mod a slug means, while the platforms can use one slug for two mods.
    const locked = lock.projects.find((p) => PLATFORMS.some((x) => p.slug[x] === query));
    if (locked?.id["modrinth"]) return client.lookup("modrinth_id", locked.id["modrinth"]);
    if (locked?.id["curseforge"]) return client.lookup("curseforge_id", locked.id["curseforge"]);
    return (
        (await client.lookup("modrinth_slug", query)) ??
        (await client.lookup("curseforge_slug", query))
    );
}

/** What ModDex knows about a mod, compared with the pack. Changes nothing. */
export async function modInfo(
    client: ModdexClient,
    lock: PakkuLock,
    target: { gameVersion: string; loader: string },
    query: string,
): Promise<string[]> {
    const mod = await findProject(client, lock, query);
    if (!mod) {
        throw new BastionError(`ModDex has no mod "${query}"`, {
            hint: "look up the slug with `task mods:find -- <query>`, or pass the mod's Modrinth or CurseForge link",
            docs: `${DOCS}#moddex-mod-not-found`,
        });
    }
    const { gameVersion, loader } = target;
    const listed = PLATFORMS.filter((p) => mod[p]);
    const [files, incompatible, similar] = await Promise.all([
        Promise.all(
            listed.map((platform) =>
                client.files(mod.id, { platform, gameVersion, loader, limit: 1 }),
            ),
        ),
        Promise.all(listed.map((platform) => client.incompatible(mod.id, platform))),
        client.similar(mod.id),
    ]);

    const own = listingInPack(lock, mod);
    const lines = [clean(mod.name)];
    if (mod.summary) lines.push(`  ${clean(mod.summary)}`);
    const row = (label: string, value: string) => lines.push(`  ${label.padEnd(12)}${value}`);
    row("In the pack", own ? "yes" : "no");
    const written = mod.rating.written_count;
    row(
        "Rating",
        `${stars(mod.rating)}${written ? `, ${written} written: ${clean(mod.links.reviews)}` : ""}`,
    );
    for (const platform of PLATFORMS) {
        const listing = mod[platform];
        if (!listing) {
            row(NAMES[platform], "not listed");
            continue;
        }
        const gone = listing.delisted_at || !listing.url;
        row(NAMES[platform], gone ? "delisted" : clean(listing.url!));
        const file = files[listed.indexOf(platform)]?.[0];
        row(
            "",
            file
                ? `${clean(file.file_name)} (${clean(file.release_type)}, ${file.released_at?.slice(0, 10) ?? "no date"})`
                : `no ${loader} file for ${gameVersion}`,
        );
    }

    const conflicts = new Set<string>();
    for (const dep of incompatible.flat()) {
        const p =
            inPack(lock, { modrinth: dep.modrinth_id, curseforge: dep.curseforge_id }) ??
            (dep.project ? listingInPack(lock, dep.project) : undefined);
        if (p && p !== own) conflicts.add(clean(dep.name));
    }
    row(
        "Conflicts",
        conflicts.size
            ? `declares it is incompatible with these mods in the pack: ${[...conflicts].join(", ")}`
            : "it declares none with this pack's mods (few authors declare them)",
    );

    const others = similar
        .filter(
            (m) =>
                m.available &&
                m.minecraft_versions.includes(gameVersion) &&
                m.loaders.some((l) => l.slug === loader),
        )
        .slice(0, SIMILAR_SHOWN);
    if (others.length) {
        lines.push(`  Similar mods for ${loader} ${gameVersion}:`);
        for (const m of others) {
            const where = PLATFORMS.filter((p) => m[p]?.slug)
                .map((p) => `${NAMES[p]} ${clean(m[p]!.slug!)}`)
                .join(", ");
            const note = listingInPack(lock, m) ? "; in the pack" : "";
            lines.push(`    ${clean(m.name)} (${where}; ${stars(m.rating)}${note})`);
        }
    }
    return lines;
}

/**
 * `mods:link` pairs for mods the pack has on one platform only, where ModDex knows a page with
 * another slug that has the same file. Mods that pack.json allows to be bundled are left out:
 * they are unlinked on purpose. Only a hint, so mods that ModDex cannot answer for are skipped.
 */
export async function linkSuggestions(
    client: Pick<ModdexClient, "lookup" | "files">,
    lock: PakkuLock,
    bundled: PackMeta["bundled"],
): Promise<string[]> {
    const gameVersion = lock.mc_versions[0];
    const loader = Object.keys(lock.loaders)[0];
    if (!gameVersion || !loader) return [];

    async function pairFor(p: LockProject): Promise<string | undefined> {
        const missing = missingPlatform(p)!;
        const has: Platform = missing === "modrinth" ? "curseforge" : "modrinth";
        const id = p.id[has];
        if (!id) return undefined;
        const mod = await client.lookup(`${has}_id`, id);
        const listing = mod?.[missing];
        if (!mod || !listing?.url || listing.delisted_at) return undefined;
        const slugs = { [has]: p.slug[has], [missing]: listing.slug };
        // Pakku already looked for the same slug. The pair is made to be pasted in a shell.
        if (slugs["modrinth"] === slugs["curseforge"]) return undefined;
        if (!Object.values(slugs).every((s) => /^\w[\w-]*$/.test(s ?? ""))) return undefined;
        const files = await client.files(mod.id, {
            platform: missing,
            gameVersion,
            loader,
            limit: 50,
        });
        const same = files.some((f) => f.file_name === fileOn(p, has)?.file_name);
        return same ? `${slugs["modrinth"]}=${slugs["curseforge"]}` : undefined;
    }

    const open = unlinked(lock).filter(
        (p) => !projectKeys(p).some((k) => k in bundled[missingPlatform(p)!]),
    );
    const found = await Promise.allSettled(open.slice(0, MAX_SUGGESTED).map(pairFor));
    const pairs = new Set(found.flatMap((r) => (r.status === "fulfilled" && r.value) || []));
    if (!pairs.size) return [];
    return [
        "ModDex lists the same file under another slug. Compare the pages with `task mods:info`, then run:",
        `  task mods:link -- ${[...pairs].join(" ")}`,
    ];
}
