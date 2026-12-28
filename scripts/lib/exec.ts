import { spawn } from "node:child_process";
import {
    closeSync,
    existsSync,
    mkdtempSync,
    openSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { BastionError } from "./errors.ts";

export interface RunOptions {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    inherit?: boolean;
    /** With `inherit`: close the child's input, so a prompt ends instead of waiting. */
    noInput?: boolean;
}

export interface RunResult {
    code: number;
    stdout: string;
    stderr: string;
}

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

function escapeForCmd(arg: string, doubleEscape: boolean): string {
    // CRT-style quoting first (what the child process parses), then caret-escape for cmd.exe.
    let a = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
    a = `"${a}"`.replace(CMD_META, "^$1");
    return doubleEscape ? a.replace(CMD_META, "^$1") : a;
}

/** Resolves a command through PATH + PATHEXT (win32 only); undefined if not found. */
function resolveWindows(cmd: string, env: NodeJS.ProcessEnv): string | undefined {
    const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
    const hasDir = isAbsolute(cmd) || /[\\/]/.test(cmd);
    const dirs = hasDir ? [""] : (env[pathKey] ?? "").split(delimiter);
    const hasExt = extname(cmd) !== "";
    for (const dir of dirs) {
        const base = dir ? join(dir, cmd) : cmd;
        const candidates = hasExt ? [base] : exts.map((e) => base + e);
        for (const c of candidates) {
            if (existsSync(c) && statSync(c).isFile()) return c;
        }
    }
    return undefined;
}

function missing(cmd: string): BastionError {
    return new BastionError(`${cmd} was not found`, {
        hint: `is ${cmd} installed? run \`mise install\``,
        docs: "docs/troubleshooting.md#tool-missing",
    });
}

interface Launch {
    file: string;
    argv: string[];
    env: NodeJS.ProcessEnv;
    verbatim: boolean;
}

/** How to start `cmd` on this platform: on Windows, PATH lookup and the cmd.exe detour for batch files. */
function launch(cmd: string, args: string[], extraEnv?: NodeJS.ProcessEnv): Launch {
    const env = { ...process.env, ...extraEnv };
    if (process.platform !== "win32") return { file: cmd, argv: args, env, verbatim: false };
    const resolved = resolveWindows(cmd, env);
    if (!resolved) throw missing(cmd);
    if (!/\.(cmd|bat)$/i.test(resolved)) {
        return { file: resolved, argv: args, env, verbatim: false };
    }
    const line = [escapeForCmd(resolved, false), ...args.map((a) => escapeForCmd(a, true))].join(
        " ",
    );
    const argv = ["/d", "/s", "/c", `"${line}"`];
    return { file: env.ComSpec ?? "cmd.exe", argv, env, verbatim: true };
}

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
    return new Promise((resolve, reject) => {
        const { file, argv, env, verbatim } = launch(cmd, args, opts.env);
        const child = spawn(file, argv, {
            cwd: opts.cwd,
            env,
            stdio: opts.inherit
                ? [opts.noInput ? "ignore" : "inherit", "inherit", "inherit"]
                : ["ignore", "pipe", "pipe"],
            windowsVerbatimArguments: verbatim,
        });
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
        child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
        child.on("error", (err: NodeJS.ErrnoException) => {
            reject(err.code === "ENOENT" ? missing(cmd) : err);
        });
        child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
    });
}

export type DetachedResult = {
    pid: number;
    running: boolean;
    code: number;
    /** What it wrote to stderr, if it exited early. */
    stderr: string;
};

/**
 * Starts a program that outlives this script. It waits `settleMs` for an early exit, so that a
 * program that fails at once is not reported as started. Its stdout is discarded.
 */
export function startDetached(
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: NodeJS.ProcessEnv; settleMs: number },
): Promise<DetachedResult> {
    // Not a pipe: it would break when this script ends, and take a program that logs to it down.
    const dir = mkdtempSync(join(tmpdir(), "bastion-start-"));
    const log = join(dir, "stderr.txt");
    const fd = openSync(log, "w");
    return new Promise<DetachedResult>((resolve, reject) => {
        const child = spawn(cmd, args, {
            cwd: opts.cwd,
            env: { ...process.env, ...opts.env },
            stdio: ["ignore", "ignore", fd],
            detached: true,
        });
        const timer = setTimeout(() => {
            child.removeAllListeners("exit");
            child.unref();
            resolve({ pid: child.pid!, running: true, code: 0, stderr: "" });
        }, opts.settleMs);
        child.on("error", (err: NodeJS.ErrnoException) => {
            clearTimeout(timer);
            reject(err.code === "ENOENT" ? missing(cmd) : err);
        });
        child.on("exit", (code) => {
            clearTimeout(timer);
            const stderr = readFileSync(log, "utf8");
            resolve({ pid: child.pid!, running: false, code: code ?? 1, stderr });
        });
    }).finally(() => {
        closeSync(fd);
        try {
            rmSync(dir, { recursive: true, force: true });
        } catch {
            // Windows keeps a file that the running program still has open.
        }
    });
}

/** A child that is talked to through its console. */
export interface LineProcess {
    /** Writes one line to its input; ignored once it has exited. */
    send(line: string): void;
    /** Every complete line of stdout and stderr. */
    onLine(listener: (line: string) => void): void;
    /** Resolves with the exit code, or rejects when it could not be started. */
    exit: Promise<number>;
    kill(): void;
}

/**
 * Starts a child in its own process group, so that Ctrl+C in the terminal reaches only this
 * script, which can then stop the child properly. It is killed if this script exits first.
 */
export function spawnLines(
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): LineProcess {
    const { file, argv, env, verbatim } = launch(cmd, args, opts.env);
    const child = spawn(file, argv, {
        cwd: opts.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: true,
        windowsHide: true,
        windowsVerbatimArguments: verbatim,
    });
    const listeners: ((line: string) => void)[] = [];
    for (const stream of [child.stdout, child.stderr]) {
        let rest = "";
        stream.setEncoding("utf8");
        stream.on("data", (data: string) => {
            const lines = (rest + data).split(/\r?\n/);
            rest = lines.pop()!;
            for (const line of lines) for (const fn of listeners) fn(line);
        });
        stream.on("end", () => {
            if (rest) for (const fn of listeners) fn(rest);
        });
    }
    // A write that races the child's exit must not crash the script.
    child.stdin.on("error", () => {});
    const kill = () => void child.kill("SIGKILL");
    process.once("exit", kill);
    const exit = new Promise<number>((resolve, reject) => {
        child.on("error", (err: NodeJS.ErrnoException) => {
            process.removeListener("exit", kill);
            reject(err.code === "ENOENT" ? missing(cmd) : err);
        });
        child.on("close", (code) => {
            process.removeListener("exit", kill);
            resolve(code ?? 1);
        });
    });
    exit.catch(() => {});
    return {
        send: (line) => {
            if (child.stdin.writable) child.stdin.write(`${line}\n`);
        },
        onLine: (fn) => void listeners.push(fn),
        exit,
        kill,
    };
}
