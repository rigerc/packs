import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promoteUnreleased, validateRelease } from "./lib/changelog.ts";
import { BastionError, main } from "./lib/errors.ts";
import { run, type RunResult } from "./lib/exec.ts";
import { assertPackId, releaseTag, selectedPack, stripPackPrefix } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";

export type Runner = (cmd: string, args: string[], opts?: { cwd?: string }) => Promise<RunResult>;

async function git(runner: Runner, root: string, args: string[]): Promise<string> {
    const r = await runner("git", args, { cwd: root });
    if (r.code !== 0) {
        throw new BastionError(`git ${args.join(" ")} failed`, {
            hint: r.stderr.trim() || "see the git output above",
            docs: "docs/troubleshooting.md#release-git-failed",
        });
    }
    return r.stdout.trim();
}

const GIT_FAILED = "docs/troubleshooting.md#release-git-failed";

/** Runs a git step after CHANGELOG.md was written; on failure explains the local state and how to recover. */
async function step(
    runner: Runner,
    root: string,
    args: string[],
    state: string,
    recovery: string,
): Promise<void> {
    const r = await runner("git", args, { cwd: root });
    if (r.code === 0) return;
    const detail = (r.stderr.trim() || r.stdout.trim() || "no output").slice(0, 2000);
    throw new BastionError(`git ${args.join(" ")} failed: ${detail}`, {
        hint: `${state} ${recovery}`,
        docs: GIT_FAILED,
    });
}

const USAGE = "usage: task release PACK=<id> -- x.y.z";

/** The only accepted argument is the version; anything else must not start a release. */
export function parseReleaseArgs(args: string[]): string {
    const [version, ...extra] = args;
    if (!version) {
        throw new BastionError("Missing version", {
            hint: USAGE,
            docs: "docs/troubleshooting.md#invalid-version",
        });
    }
    if (extra.length > 0) {
        throw new BastionError(`Unknown argument: ${extra[0]}`, {
            hint: USAGE,
            docs: "docs/troubleshooting.md#invalid-version",
        });
    }
    return version;
}

export async function release(
    root: string,
    id: string,
    version: string,
    runner: Runner = run,
    today: string = new Date().toISOString().slice(0, 10),
): Promise<void> {
    const changelogPath = `packs/${assertPackId(id)}/CHANGELOG.md`;
    const tag = releaseTag(id, version);
    const file = join(root, changelogPath);
    const changelog = readFileSync(file, "utf8");
    const fetched = await runner("git", ["fetch", "--tags", "origin"], { cwd: root });
    if (fetched.code !== 0) {
        throw new BastionError("Can't reach origin to check for remote changes", {
            hint: fetched.stderr.trim() || "check your network and the `origin` remote",
            docs: GIT_FAILED,
        });
    }
    const state = {
        id,
        version,
        branch: await git(runner, root, ["rev-parse", "--abbrev-ref", "HEAD"]),
        clean: (await git(runner, root, ["status", "--porcelain"])) === "",
        tags: (await git(runner, root, ["tag", "--list"])).split(/\r?\n/).filter(Boolean),
        changelog,
    };
    validateRelease(state);
    const hasRemoteMain = await runner(
        "git",
        ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"],
        { cwd: root },
    );
    if (hasRemoteMain.code === 0) {
        const anc = await runner("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"], {
            cwd: root,
        });
        if (anc.code !== 0) {
            throw new BastionError("Local main is behind or diverged from origin/main", {
                hint: "run `git pull --rebase`, then release again",
                docs: "docs/troubleshooting.md#release-out-of-date",
            });
        }
    }
    writeFileSync(file, promoteUnreleased(changelog, version, today));
    const restore = `git restore --staged --worktree ${changelogPath}`;
    await step(
        runner,
        root,
        ["add", changelogPath],
        `${changelogPath} was modified.`,
        `To undo: \`${restore}\`.`,
    );
    await step(
        runner,
        root,
        ["commit", "-m", `chore(${id}): release ${version}`],
        `${changelogPath} was modified and staged, but no commit was made.`,
        `Fix the cause (hook, signing, identity) and rerun, or undo with \`${restore}\`.`,
    );
    await step(
        runner,
        root,
        ["tag", tag],
        "The release commit exists locally but is not tagged.",
        `Undo with \`git reset --hard HEAD~1\`, or fix the cause and run \`git tag ${tag} && git push --atomic origin main ${tag}\`.`,
    );
    await step(
        runner,
        root,
        ["push", "--atomic", "origin", "main", tag],
        "The release commit and tag exist locally but were not pushed.",
        `Retry with \`git push --atomic origin main ${tag}\`, or undo with \`git tag -d ${tag}\` and \`git reset --hard HEAD~1\`.`,
    );
    console.log(`Released ${tag}; CI will build and publish from the tag.`);
}

if (import.meta.main) {
    main(async () => {
        const version = parseReleaseArgs(process.argv.slice(2));
        const root = repoRoot();
        const { id } = selectedPack(root);
        await release(root, id, stripPackPrefix(id, version));
    });
}
