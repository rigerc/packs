import { BastionError, main } from "./lib/errors.ts";
import { run } from "./lib/exec.ts";
import { readConfig, readLock } from "./lib/lock.ts";
import { newPack, type NewPackOptions } from "./lib/pack-new.ts";
import { changedPacks, gitTags, listPacks, resolvePack, selectedPack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import { previousReleaseTag } from "./lib/semver.ts";

const USAGE_DOCS = "docs/troubleshooting.md#packs-usage";
const NEW_USAGE =
    "usage: task packs:new -- <id> [--from bastionpack] [--name N] [--author A] [--creators C] [--description D]";

function usage(message: string, hint: string): BastionError {
    return new BastionError(message, { hint, docs: USAGE_DOCS });
}

const NEW_FLAGS = ["from", "name", "author", "creators", "description"] as const;

export function parseNewArgs(argv: string[]): NewPackOptions {
    let id: string | undefined;
    const flags: Partial<Record<(typeof NEW_FLAGS)[number], string>> = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (!arg.startsWith("-") && id === undefined) {
            id = arg;
            continue;
        }
        const eq = arg.indexOf("=");
        const flag = eq === -1 ? arg : arg.slice(0, eq);
        const key = NEW_FLAGS.find((f) => flag === `--${f}`);
        if (key === undefined) throw usage(`Unknown argument "${arg}"`, NEW_USAGE);
        const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
        if (value === undefined) throw usage(`${flag} needs a value`, NEW_USAGE);
        flags[key] = value;
    }
    if (id === undefined) throw usage("Missing the new pack's ID", NEW_USAGE);
    return { ...flags, id, from: flags.from ?? "bastionpack" };
}

export function formatTable(rows: string[][]): string {
    const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
    return rows
        .map((r) =>
            r
                .map((c, i) => c.padEnd(widths[i]!))
                .join("  ")
                .trimEnd(),
        )
        .join("\n");
}

async function list(root: string, json: boolean): Promise<void> {
    const ids = listPacks(root);
    if (json) {
        console.log(JSON.stringify(ids));
        return;
    }
    const tags = await gitTags(root);
    const rows = [["id", "name", "minecraft", "loader", "latest release"]];
    for (const id of ids) {
        const { dir } = resolvePack({ root, pack: id });
        const lock = readLock(dir);
        rows.push([
            id,
            readConfig(dir).name,
            lock.mc_versions.join(", "),
            Object.entries(lock.loaders)
                .map(([loader, version]) => `${loader} ${version}`)
                .join(", "),
            previousReleaseTag(tags, id) ?? "-",
        ]);
    }
    console.log(formatTable(rows));
}

/** Type-checks the selected pack's KubeJS scripts against its ProbeJS typings. */
async function types(root: string): Promise<void> {
    const { id } = selectedPack(root);
    const r = await run(
        "pnpm",
        [
            "exec",
            "tsc",
            "-p",
            `packs/${id}/kubejs/jsconfig.json`,
            "--noEmit",
            "--allowJs",
            "--checkJs",
        ],
        { cwd: root, inherit: true },
    );
    process.exitCode = r.code;
}

if (import.meta.main) {
    main(async () => {
        const [cmd, ...rest] = process.argv.slice(2);
        const root = repoRoot();
        switch (cmd) {
            case "list": {
                const extra = rest.find((a) => a !== "--json");
                if (extra !== undefined) {
                    throw usage(`Unknown argument "${extra}"`, "usage: list [--json]");
                }
                await list(root, rest.includes("--json"));
                break;
            }
            case "changed": {
                const at = rest.indexOf("--base");
                const base = at === -1 ? undefined : rest[at + 1];
                const extra = rest.filter((a, i) => a !== "--json" && i !== at && i !== at + 1);
                if (!base || extra.length > 0) {
                    throw usage(
                        "packs changed needs a base ref",
                        "usage: node scripts/packs.ts changed --base <git ref> [--json]",
                    );
                }
                const ids = await changedPacks(root, base);
                console.log(rest.includes("--json") ? JSON.stringify(ids) : ids.join("\n"));
                break;
            }
            case "new": {
                const options = parseNewArgs(rest);
                await newPack(root, options);
                console.log(
                    `Created packs/${options.id} from ${options.from}. Review it, then commit; the ID is permanent.`,
                );
                break;
            }
            case "types":
                await types(root);
                break;
            default:
                throw usage(
                    `Unknown packs command: ${cmd ?? "(none)"}`,
                    "use list, changed, new or types",
                );
        }
    });
}
