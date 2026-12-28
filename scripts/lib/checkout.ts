import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { run } from "./exec.ts";

/** Where this repository is checked out, next to its other Git worktrees. */
export type Checkout = {
    /** False for the main checkout, and outside Git. */
    worktree: boolean;
    /** The branch without its prefix, else the folder name: `feat/add-x` is `add-x`. */
    label?: string;
    /** Folder of the main checkout, unless this is it. */
    main?: string;
    /** Folders of the other checkouts that still exist, main included. */
    others: string[];
};

const LABEL_LENGTH = 40;

/** Lowercase letters, digits and single dashes, for use in an instance name. */
export function toLabel(text: string): string | undefined {
    const label = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, LABEL_LENGTH)
        .replace(/^-+|-+$/g, "");
    return label || undefined;
}

function real(path: string): string | undefined {
    try {
        return realpathSync(path);
    } catch {
        return undefined;
    }
}

/** Reads the output of `git worktree list --porcelain`; Git lists the main checkout first. */
export function parseCheckout(porcelain: string, root: string): Checkout {
    const entries = porcelain
        .split(/\r?\n\r?\n/)
        .map((block) => block.split(/\r?\n/))
        .flatMap((lines) => {
            const value = (key: string) =>
                lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1);
            const path = value("worktree");
            return path === undefined
                ? []
                : [{ path: real(path), branch: value("branch"), bare: lines.includes("bare") }];
        });
    const here = real(root);
    const index = entries.findIndex((e) => e.path !== undefined && e.path === here);
    if (index === -1) return { worktree: false, others: [] };
    const others = entries.flatMap((e, i) => (i !== index && e.path && !e.bare ? [e.path] : []));
    const branch = entries[index]!.branch;
    const label =
        (branch && toLabel(branch.slice(branch.lastIndexOf("/") + 1))) || toLabel(basename(here!));
    const main = index > 0 && !entries[0]!.bare ? entries[0]!.path : undefined;
    return { worktree: index > 0, label, main, others };
}

export async function readCheckout(root: string, runner: typeof run = run): Promise<Checkout> {
    try {
        const r = await runner("git", ["worktree", "list", "--porcelain"], { cwd: root });
        if (r.code === 0) return parseCheckout(r.stdout, root);
    } catch {
        // No Git: an unpacked archive is its own main checkout.
    }
    return { worktree: false, others: [] };
}
