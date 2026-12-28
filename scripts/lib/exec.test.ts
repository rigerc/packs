import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run, spawnLines, startDetached } from "./exec.ts";

const win = { skip: process.platform !== "win32" };

test("run merges opts.env with the parent environment", async () => {
    const r = await run(process.execPath, ["-p", "process.env.FOO + '|' + process.env.PATH"], {
        env: { FOO: "1" },
    });
    const [foo, path] = r.stdout.trim().split("|");
    assert.equal(foo, "1");
    assert.ok(path && path.length > 0);
});

test("run executes .cmd shims on Windows", win, async () => {
    const r = await run("npm", ["--version"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout.trim(), /^\d+\.\d+\.\d+/);
});

test("run round-trips awkward arguments through a .cmd shim", win, async () => {
    const dir = mkdtempSync(join(tmpdir(), "bastion-exec-"));
    try {
        writeFileSync(join(dir, "p.js"), "console.log(JSON.stringify(process.argv.slice(2)));");
        writeFileSync(join(dir, "shim.cmd"), `@"${process.execPath}" "%~dp0p.js" %*\r\n`);
        const args = ["a b", 'say "hi"', "x&y|z", "100%", "trailing\\", "(p)^"];
        const r = await run(join(dir, "shim.cmd"), args);
        assert.equal(r.code, 0, r.stderr);
        assert.deepEqual(JSON.parse(r.stdout), args);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test("startDetached leaves a program that keeps running", async () => {
    const r = await startDetached(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        settleMs: 500,
    });
    try {
        assert.equal(r.running, true);
        assert.ok(process.kill(r.pid, 0));
    } finally {
        process.kill(r.pid);
    }
});

test("startDetached reports a program that exits at once", async () => {
    const r = await startDetached(
        process.execPath,
        ["-e", 'process.stderr.write("no display");process.exitCode = 3'],
        { settleMs: 30_000 },
    );
    assert.deepEqual([r.running, r.code, r.stderr], [false, 3, "no display"]);
});

test("startDetached rejects a program that does not exist", async () => {
    await assert.rejects(
        startDetached("bastion-no-such-program", [], { settleMs: 30_000 }),
        /was not found/,
    );
});

test("spawnLines talks to a child line by line", async () => {
    const child = spawnLines(process.execPath, [
        "-e",
        'process.stdout.write("rea");process.stdout.write("dy\\n");process.stdin.once("data",d=>{process.stderr.write("got "+d.toString().trim());process.exit(3)})',
    ]);
    const lines: string[] = [];
    const ready = new Promise<void>((resolve) => {
        child.onLine((l) => {
            lines.push(l);
            if (l === "ready") resolve();
        });
    });
    await ready;
    child.send("stop");
    assert.equal(await child.exit, 3);
    assert.deepEqual(lines, ["ready", "got stop"]);
    child.send("too late");
});

test("spawnLines can kill a child and reports a missing tool", async () => {
    const child = spawnLines(process.execPath, ["-e", "setInterval(()=>{}, 1000)"]);
    child.kill();
    assert.notEqual(await child.exit, 0);
    await assert.rejects(async () => spawnLines("no-such-tool-xyz", []).exit, /was not found/);
});
