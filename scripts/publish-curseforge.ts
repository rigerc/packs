import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { unzipSync } from "fflate";
import { extractSection } from "./lib/changelog.ts";
import {
    createCurseForgeClient,
    resolveGameVersionIds,
    type CurseForgeClient,
    type UploadMetadata,
} from "./lib/curseforge.ts";
import { BastionError, main } from "./lib/errors.ts";
import { readPackMeta, type PackMeta } from "./lib/pack-meta.ts";
import { gitTags, releaseTag, selectedPack, stripPackPrefix } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import { githubReleaseStore, uploadOnce, type ReleaseStore } from "./lib/release-record.ts";
import { isSemver, previousReleaseTag } from "./lib/semver.ts";
import { notice, releaseType } from "./publish-modrinth.ts";

const DOCS = "docs/troubleshooting.md";

type Manifest = {
    name: string;
    version: string;
    minecraft: { version: string; modLoaders: { id: string; primary?: boolean }[] };
};

function findZip(packDir: string, kind: "curseforge" | "serverpack"): string {
    const dir = join(packDir, "build", kind);
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".zip")) : [];
    if (files.length !== 1) {
        throw new BastionError(`Expected one .zip in ${dir}, found ${files.length}`, {
            hint:
                kind === "curseforge"
                    ? "run `task build VERSION=x.y.z`; the pack needs the multiplatform target"
                    : 'run `task build SERVERPACK=true`; pack.json has "publishServerPack": true',
            docs: `${DOCS}#publish-curseforge-zip-missing`,
        });
    }
    return join(dir, files[0]!);
}

function readManifest(zip: string): Manifest {
    try {
        const raw = unzipSync(new Uint8Array(readFileSync(zip)), {
            filter: (f) => f.name === "manifest.json",
        })["manifest.json"];
        const m = JSON.parse(new TextDecoder().decode(raw)) as Manifest;
        if (m.version && m.name && m.minecraft?.version && m.minecraft.modLoaders.length) return m;
    } catch {
        // reported below
    }
    throw new BastionError(`${zip} has no usable manifest.json`, {
        hint: "re-run `task build`",
        docs: `${DOCS}#publish-curseforge-zip-missing`,
    });
}

export type Published = { status: "dry-run" | "published" | "skipped"; fileIds?: number[] };

export async function publishCurseForge(o: {
    packDir: string;
    version: string;
    meta: PackMeta;
    token?: string;
    dryRun: boolean;
    changelog: string;
    client: CurseForgeClient;
    store: ReleaseStore;
    log?: (msg: string) => void;
}): Promise<Published> {
    const log = o.log ?? notice;
    const projectId = o.meta.curseforgeProjectId.trim();
    if (!o.dryRun && (!o.token || !projectId)) {
        const missing = [
            !o.token && "CURSEFORGE_TOKEN",
            !projectId && "curseforgeProjectId in the pack's pack.json",
        ]
            .filter(Boolean)
            .join(" and ");
        log(`Skipping CurseForge publish: ${missing} not set`);
        return { status: "skipped" };
    }
    if (projectId && !/^\d+$/.test(projectId)) {
        throw new BastionError("curseforgeProjectId must be a number", {
            hint: "copy the Project ID from the project's CurseForge page",
            docs: `${DOCS}#curseforge-project-id`,
        });
    }
    // A dry run may preview a development build, whose version carries build metadata.
    if (!o.dryRun && !isSemver(o.version)) {
        throw new BastionError(`"${o.version}" is not a valid version`, {
            hint: "use MAJOR.MINOR.PATCH with an optional -prerelease",
            docs: `${DOCS}#invalid-version`,
        });
    }
    const zip = findZip(o.packDir, "curseforge");
    const server = o.meta.publishServerPack ? findZip(o.packDir, "serverpack") : undefined;
    const manifest = readManifest(zip);
    if (manifest.version !== o.version) {
        const msg = `The built pack is ${manifest.version}, not ${o.version}`;
        if (!o.dryRun) {
            throw new BastionError(msg, {
                hint: `rebuild with \`task build VERSION=${o.version}\` before publishing`,
                docs: `${DOCS}#publish-version-mismatch`,
            });
        }
        log(`warning: ${msg} (a real publish would refuse this)`);
    }
    const loaderId = (manifest.minecraft.modLoaders.find((l) => l.primary) ??
        manifest.minecraft.modLoaders[0])!.id;
    const loader = loaderId.split("-")[0]!;
    const displayName = `${manifest.name} ${o.version}`;
    const common: Omit<UploadMetadata, "displayName"> = {
        changelog: o.changelog,
        changelogType: "markdown",
        releaseType: releaseType(o.version),
    };

    if (o.dryRun) {
        log("Dry run: nothing will be sent to CurseForge.");
        log(`Token: ${o.token ? "set (hidden)" : "not set"}`);
        log(`Project id: ${projectId || "(curseforgeProjectId not set)"}`);
        log(
            `Game versions (ids are looked up when publishing): ${manifest.minecraft.version}, ${loader}`,
        );
        log(JSON.stringify({ ...common, displayName }, null, 2));
        log(`File: ${basename(zip)} (${statSync(zip).size} bytes)`);
        if (server) {
            log(
                `Server pack, as a child file: ${basename(server)} (${statSync(server).size} bytes)`,
            );
        }
        return { status: "dry-run" };
    }

    const upload = (file: string, metadata: UploadMetadata) =>
        o.client.uploadFile(
            projectId,
            metadata,
            new Blob([readFileSync(file)], { type: "application/zip" }),
            basename(file),
        );
    const report = (what: string, r: { fileId: number; uploaded: boolean }) =>
        log(
            r.uploaded
                ? `Published ${what} to CurseForge (file id ${r.fileId})`
                : `${what} is already on CurseForge (file id ${r.fileId}); skipping`,
        );

    const client = await uploadOnce({
        store: o.store,
        key: `curseforge-${projectId}-client`,
        prepare: async () => {
            const gameVersions = resolveGameVersionIds(
                await o.client.gameVersions(),
                await o.client.gameVersionTypes(),
                manifest.minecraft.version,
                loader,
            );
            return () => upload(zip, { ...common, displayName, gameVersions });
        },
    });
    report(displayName, client);
    const fileIds = [client.fileId];
    let uploaded = client.uploaded;
    if (server) {
        const child = await uploadOnce({
            store: o.store,
            key: `curseforge-${projectId}-server`,
            prepare: async () => () =>
                upload(server, {
                    ...common,
                    displayName: `${displayName} server`,
                    parentFileID: client.fileId,
                }),
        });
        report(`${displayName} server pack`, child);
        fileIds.push(child.fileId);
        uploaded ||= child.uploaded;
    }
    return { status: uploaded ? "published" : "skipped", fileIds };
}

export function parseArgs(argv: string[]): { dryRun: boolean; version?: string } {
    let dryRun = false;
    let version: string | undefined;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]!;
        if (a === "--dry-run") dryRun = true;
        else if (a === "--version") version = argv[++i];
        else if (a.startsWith("--version=")) version = a.slice("--version=".length);
        else {
            throw new BastionError(`Unknown argument: ${a}`, {
                hint: "usage: task publish:curseforge -- [--dry-run] [--version x.y.z]",
                docs: `${DOCS}#publish-usage`,
            });
        }
    }
    return { dryRun, version };
}

if (import.meta.main) {
    main(async () => {
        const root = repoRoot();
        const pack = selectedPack(root);
        const args = parseArgs(process.argv.slice(2));
        const version = args.version
            ? stripPackPrefix(pack.id, args.version)
            : previousReleaseTag(await gitTags(root), pack.id);
        // A dry run of a pack that was never released shows the version of the built zip.
        const resolved =
            version ??
            (args.dryRun ? readManifest(findZip(pack.dir, "curseforge")).version : undefined);
        if (!resolved) {
            throw new BastionError(`No version given and no release tag found for ${pack.id}`, {
                hint: "pass --version x.y.z",
                docs: `${DOCS}#publish-usage`,
            });
        }
        const md = readFileSync(join(pack.dir, "CHANGELOG.md"), "utf8");
        const token = process.env["CURSEFORGE_TOKEN"]?.trim() || undefined;
        await publishCurseForge({
            packDir: pack.dir,
            version: resolved,
            meta: readPackMeta(pack.dir),
            token,
            dryRun: args.dryRun,
            changelog: extractSection(md, resolved) ?? `Release ${resolved}`,
            client: createCurseForgeClient({ token: token ?? "" }),
            store: githubReleaseStore({ tag: releaseTag(pack.id, resolved), cwd: root }),
        });
    });
}
