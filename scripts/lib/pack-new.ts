import {
    cpSync,
    existsSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { freshChangelog } from "./changelog.ts";
import { BastionError } from "./errors.ts";
import { run } from "./exec.ts";
import { readConfig, writeConfig } from "./lock.ts";
import { parseGithubRemote } from "./modrinth.ts";
import { checkBaseline } from "./pack-baseline.ts";
import { emptyPackMeta } from "./pack-meta.ts";
import { listPacks, packDir, resolvePack } from "./packs.ts";

const DOCS = "docs/troubleshooting.md";
const NICKNAME = /^[A-Za-z0-9_]{3,16}$/;
const CRASH_ASSISTANT_CONFIG = "config/crash_assistant/config.toml";

export type NewPackOptions = {
    id: string;
    from: string;
    name?: string;
    author?: string;
    /** Minecraft nicknames of the pack's creators, comma-separated. */
    creators?: string;
    description?: string;
};

export type PackAnswers = {
    name: string;
    author?: string;
    creators: string;
    description: string;
    /** Where Crash Assistant's help button sends players. */
    helpLink?: string;
};

function invalid(message: string, hint: string): BastionError {
    return new BastionError(message, { hint, docs: `${DOCS}#packs-new-invalid-input` });
}

function parseCreators(raw: string): string[] {
    const names = raw.split(",").map((n) => n.trim());
    const bad = names.find((n) => !NICKNAME.test(n));
    if (bad !== undefined) {
        throw invalid(
            bad === ""
                ? "At least one creator nickname is required"
                : `"${bad}" is not a valid Minecraft nickname`,
            'pass e.g. --creators "Steve,Alex" (3-16 letters, digits or _, comma-separated)',
        );
    }
    return names;
}

function validate(a: PackAnswers): void {
    const line = (value: string, what: string, flag: string) => {
        if (value.trim() === "" || /[\r\n]/.test(value)) {
            throw invalid(`The ${what} must be a non-empty single line`, `pass ${flag} "..."`);
        }
    };
    line(a.name, "pack name", "--name");
    line(a.description, "description", "--description");
    if (a.author !== undefined) line(a.author, "author", "--author");
    parseCreators(a.creators);
}

const tomlString = (v: string) => `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** Replaces only the value on the `key = ...` line, keeping indentation, comments and line endings. */
function setTomlValue(text: string, key: string, value: string): string {
    const re = new RegExp(`^([ \t]*${key}[ \t]*=[ \t]*)[^\r\n]*`, "m");
    return text.replace(re, (_m, head: string) => head + value);
}

/** Every pack-specific value is rewritten, so nothing of the source pack's identity survives. */
export function renderCrashAssistantConfig(text: string, a: PackAnswers): string {
    const creators = parseCreators(a.creators).map(tomlString).join(", ");
    const link = a.helpLink ?? "CHANGE_ME";
    const github = link.startsWith("https://github.com/");
    let out = setTomlValue(text, "modpack_name", tomlString(a.name));
    out = setTomlValue(out, "modpack_creators", `[${creators}]`);
    out = setTomlValue(out, "help_link", tomlString(link));
    return setTomlValue(out, "formulation_type", tomlString(github ? "GITHUB" : "DISCORD"));
}

/** `https://github.com/<owner>/<repo>/issues` for a GitHub origin remote, otherwise undefined. */
export async function defaultHelpLink(root: string): Promise<string | undefined> {
    try {
        const r = await run("git", ["remote", "get-url", "origin"], { cwd: root });
        const gh = r.code === 0 ? parseGithubRemote(r.stdout) : null;
        return gh ? `https://github.com/${gh.owner}/${gh.repo}/issues` : undefined;
    } catch {
        return undefined;
    }
}

export function renderReadme(id: string, a: PackAnswers): string {
    return `# ${a.name}

${a.description}

## Install

Import the \`.mrpack\` with your launcher.

## Develop

\`task build PACK=${id}\` builds the pack. See [getting started](../../docs/getting-started.md).
`;
}

/** `my-pack` becomes `My Pack`. */
function titleFromId(id: string): string {
    return id
        .split("-")
        .filter(Boolean)
        .map((w) => w[0]!.toUpperCase() + w.slice(1))
        .join(" ");
}

async function trackedFiles(root: string, pack: string): Promise<string[]> {
    const r = await run("git", ["ls-files", "-z", "--", `packs/${pack}`], { cwd: root });
    if (r.code !== 0) {
        throw new BastionError("git ls-files failed", {
            hint: r.stderr.trim() || "packs:new needs a git checkout",
            docs: `${DOCS}#packs-new-failed`,
        });
    }
    // A tracked file deleted in the working tree is not part of the pack any more.
    return r.stdout.split("\0").filter((f) => f !== "" && existsSync(join(root, f)));
}

function render(dir: string, o: NewPackOptions, a: PackAnswers): void {
    const config = readConfig(dir);
    writeConfig(dir, {
        ...config,
        name: a.name,
        version: "0.0.0-dev",
        description: a.description,
        author: a.author,
    });
    writeFileSync(join(dir, "CHANGELOG.md"), freshChangelog());
    writeFileSync(join(dir, "README.md"), renderReadme(o.id, a));
    writeFileSync(join(dir, "pack.json"), `${JSON.stringify(emptyPackMeta(), null, 4)}\n`);
    // Tagline, links and texts of the source pack's public page.
    rmSync(join(dir, "site.json"), { force: true });
    const crash = join(dir, CRASH_ASSISTANT_CONFIG);
    if (existsSync(crash)) {
        writeFileSync(crash, renderCrashAssistantConfig(readFileSync(crash, "utf8"), a));
    }
}

/**
 * Creates packs/<id> from the Git-tracked files of an existing pack. It is built in a dot folder,
 * which is never listed as a pack, and renamed at the end, so a failure leaves nothing behind.
 */
export async function newPack(root: string, o: NewPackOptions): Promise<string> {
    const dest = packDir(root, o.id);
    const source = resolvePack({ root, pack: o.from });
    if (listPacks(root).includes(o.id) || existsSync(dest)) {
        throw new BastionError(`packs/${o.id} already exists`, {
            hint: "choose another ID, or delete that folder if it is left over",
            docs: `${DOCS}#pack-exists`,
        });
    }
    const helpLink = await defaultHelpLink(root);
    const answers: PackAnswers = {
        name: o.name ?? titleFromId(o.id),
        creators: o.creators ?? "CHANGE_ME",
        description: o.description ?? "A Minecraft NeoForge modpack.",
        ...(o.author === undefined ? {} : { author: o.author }),
        ...(helpLink === undefined ? {} : { helpLink }),
    };
    validate(answers);
    const files = await trackedFiles(root, source.id);
    const missing = ["pakku.json", "pakku-lock.json"].find(
        (f) => !files.includes(`packs/${source.id}/${f}`),
    );
    if (missing !== undefined) {
        throw new BastionError(`packs/${source.id}/${missing} is not tracked by Git`, {
            hint: "commit the source pack first: only tracked files are copied",
            docs: `${DOCS}#packs-new-failed`,
        });
    }

    const tmp = mkdtempSync(join(dirname(dest), `.new-${o.id}-`));
    try {
        for (const file of files) {
            cpSync(join(root, file), join(tmp, relative(`packs/${source.id}`, file)), {
                verbatimSymlinks: true,
            });
        }
        render(tmp, o, answers);
        const problems = checkBaseline(tmp);
        if (problems.length) {
            throw new BastionError(
                `packs/${source.id} lacks what every pack needs: ${problems.map((p) => p.message).join("; ")}`,
                { hint: "fix the source pack, commit, and retry", docs: problems[0]!.docs },
            );
        }
        renameSync(tmp, dest);
    } catch (e) {
        rmSync(tmp, { recursive: true, force: true });
        if (e instanceof BastionError) throw e;
        throw new BastionError(`Creating the pack failed: ${(e as Error).message}`, {
            hint: "fix the cause and run `task packs:new` again; nothing was left behind",
            docs: `${DOCS}#packs-new-failed`,
        });
    }
    return dest;
}
