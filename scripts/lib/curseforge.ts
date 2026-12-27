import { BastionError } from "./errors.ts";

/**
 * CurseForge's upload API, as documented at
 * https://support.curseforge.com/en/support/solutions/articles/9000197321-curseforge-upload-api
 * The version types endpoint is not on that page; it is what mc-publish uses to tell equal version
 * names apart.
 */
const BASE_URL = "https://minecraft.curseforge.com";
const DOCS = "docs/troubleshooting.md";

export type GameVersion = { id: number; gameVersionTypeID: number; name: string; slug: string };
export type GameVersionType = { id: number; name: string; slug: string };

export type UploadMetadata = {
    changelog: string;
    changelogType: "markdown";
    displayName: string;
    releaseType: "alpha" | "beta" | "release";
    /** The API refuses game versions on a child file. */
    gameVersions?: number[];
    parentFileID?: number;
};

/** `rejected` is true when CurseForge answered that it did not take the file. */
export class CurseForgeError extends BastionError {
    rejected: boolean;

    constructor(message: string, rejected: boolean, hint: string, docs: string) {
        super(message, { hint, docs });
        this.rejected = rejected;
    }
}

export type CurseForgeClient = {
    gameVersions(): Promise<GameVersion[]>;
    gameVersionTypes(): Promise<GameVersionType[]>;
    uploadFile(
        projectId: string,
        metadata: UploadMetadata,
        file: Blob,
        fileName: string,
    ): Promise<number>;
};

export function createCurseForgeClient(opts: {
    token: string;
    fetchImpl?: typeof fetch;
}): CurseForgeClient {
    const doFetch = opts.fetchImpl ?? fetch;
    const hide = (text: string) => (opts.token ? text.replaceAll(opts.token, "***") : text);

    async function request(path: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
        let res: Response;
        try {
            res = await doFetch(BASE_URL + path, {
                ...init,
                headers: { "X-Api-Token": opts.token },
                signal: AbortSignal.timeout(timeoutMs),
            });
        } catch {
            throw new CurseForgeError(
                "Can't reach CurseForge",
                false,
                "check your connection and retry",
                `${DOCS}#curseforge-unreachable`,
            );
        }
        const text = await res.text().catch(() => "");
        if (res.ok) {
            try {
                return JSON.parse(text);
            } catch {
                throw new CurseForgeError(
                    "CurseForge returned an unreadable response",
                    false,
                    "retry later",
                    `${DOCS}#curseforge-request-failed`,
                );
            }
        }
        const rejected = res.status >= 400 && res.status < 500;
        const auth = res.status === 401 || res.status === 403;
        throw new CurseForgeError(
            `CurseForge request failed (HTTP ${res.status}): ${hide(text).slice(0, 500)}`,
            rejected,
            auth
                ? "check CURSEFORGE_TOKEN and that its owner may upload to this project"
                : "read the message above",
            auth ? `${DOCS}#curseforge-auth` : `${DOCS}#curseforge-request-failed`,
        );
    }

    return {
        gameVersions: async () =>
            (await request("/api/game/versions", {}, 30_000)) as GameVersion[],
        gameVersionTypes: async () =>
            (await request("/api/game/version-types", {}, 30_000)) as GameVersionType[],
        async uploadFile(projectId, metadata, file, fileName) {
            const form = new FormData();
            form.append("metadata", JSON.stringify(metadata));
            form.append("file", file, fileName);
            const r = (await request(
                `/api/projects/${encodeURIComponent(projectId)}/upload-file`,
                { method: "POST", body: form },
                600_000,
            )) as { id?: unknown };
            if (!Number.isSafeInteger(r.id)) {
                throw new CurseForgeError(
                    "CurseForge accepted the upload but returned no file id",
                    false,
                    "look on the project's Files page before trying again",
                    `${DOCS}#curseforge-upload-unrecorded`,
                );
            }
            return r.id as number;
        },
    };
}

/** The ids of a Minecraft version and a mod loader. Never picks between several matches. */
export function resolveGameVersionIds(
    versions: GameVersion[],
    types: GameVersionType[],
    minecraft: string,
    loader: string,
): number[] {
    const find = (name: string, typePrefix: string): number => {
        const wanted = types.filter((t) => t.slug.startsWith(typePrefix)).map((t) => t.id);
        const found = versions.filter(
            (v) =>
                v.name.toLowerCase() === name.toLowerCase() && wanted.includes(v.gameVersionTypeID),
        );
        if (found.length !== 1) {
            throw new BastionError(
                `CurseForge has ${found.length} game versions named "${name}" of type "${typePrefix}"`,
                {
                    hint: "nothing was uploaded; compare with the versions CurseForge offers for a modpack",
                    docs: `${DOCS}#curseforge-game-version`,
                },
            );
        }
        return found[0]!.id;
    };
    return [find(minecraft, "minecraft"), find(loader, "modloader")];
}
