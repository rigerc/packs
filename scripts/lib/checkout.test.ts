import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readCheckout, toLabel } from "./checkout.ts";
import { run } from "./exec.ts";

test("labels are safe in an instance name", () => {
    assert.equal(toLabel("Add_Create & more"), "add-create-more");
    assert.equal(toLabel("--"), undefined);
    assert.equal(toLabel(`${"a".repeat(39)}-b`), "a".repeat(39));
});

test("readCheckout tells the main checkout and its worktrees apart", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "bastion-checkout-")));
    const main = join(root, "main repo");
    // Hooks and GIT_DIR of the repository running this test must not leak in.
    const env = Object.fromEntries(
        Object.keys(process.env)
            .filter((k) => k.startsWith("GIT_"))
            .map((k) => [k, undefined]),
    );
    const git = async (...args: string[]) => {
        const r = await run("git", args, { cwd: main, env });
        assert.equal(r.code, 0, r.stderr);
    };
    const runner: typeof run = (cmd, args, opts) => run(cmd, args, { ...opts, env });
    try {
        mkdirSync(main);
        await git("init", "-q", "-b", "main");
        writeFileSync(join(main, "a"), "");
        await git("add", ".");
        await git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "a");
        const [a, b, gone] = ["wt-a", "wt-b", "gone"].map((d) => join(root, d)) as [
            string,
            string,
            string,
        ];
        await git("worktree", "add", "-q", "-b", "feat/add-create", a);
        await git("worktree", "add", "-q", "--detach", b);
        await git("worktree", "add", "-q", "-b", "gone", gone);
        rmSync(gone, { recursive: true });

        assert.deepEqual(await readCheckout(main, runner), {
            worktree: false,
            label: "main",
            main: undefined,
            others: [a, b],
        });
        assert.deepEqual(await readCheckout(a, runner), {
            worktree: true,
            label: "add-create",
            main,
            others: [main, b],
        });
        assert.equal((await readCheckout(b, runner)).label, "wt-b");
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("without Git, a folder is a main checkout", async () => {
    const none = { worktree: false, others: [] };
    assert.deepEqual(
        await readCheckout("/x", async () => Promise.reject(new Error("no git"))),
        none,
    );
    assert.deepEqual(
        await readCheckout("/x", async () => ({ code: 128, stdout: "", stderr: "" })),
        none,
    );
});
