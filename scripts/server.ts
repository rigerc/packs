import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { downloadVerified } from "./lib/download.ts";
import { BastionError, main } from "./lib/errors.ts";
import { run } from "./lib/exec.ts";
import { listPacks, packEnv, selectedPack } from "./lib/packs.ts";
import { repoRoot } from "./lib/paths.ts";
import { findMrpack } from "./publish-modrinth.ts";

const DOCS = "docs/troubleshooting.md";
const AUTHLIB_JAR = "authlib-injector.jar";

/**
 * Reads one `KEY=value` from dotenv text (comments and blank lines ignored, optional quotes
 * stripped). The last assignment wins, as in Docker Compose.
 */
export function parseEnvValue(text: string, key: string): string {
    let value = "";
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq < 0 || line.slice(0, eq).trim() !== key) continue;
        let v = line.slice(eq + 1).trim();
        if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1);
        value = v;
    }
    return value;
}

const HOSTNAME =
    /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

/** AUTH_SERVER ends up in a JVM flag: only a hostname or an https:// URL without spaces or quotes. */
export function validateAuthServer(value: string): string {
    const ok = value.startsWith("https://")
        ? value.length > 8 && !/[\s"'`\\]/.test(value)
        : HOSTNAME.test(value);
    if (!ok) {
        throw new BastionError("AUTH_SERVER in server/.env is not valid", {
            hint: "use a hostname such as ely.by, or an https:// URL, with no spaces or quotes",
            docs: `${DOCS}#auth-server-invalid`,
        });
    }
    return value;
}

export function authJvmOpts(authServer: string): string {
    return authServer ? `-javaagent:/authlib/${AUTHLIB_JAR}=${authServer}` : "";
}

/** `server/.env`, then the optional per-pack `server/<id>.env`, which wins. */
export function envFiles(root: string, id: string): string[] {
    const own = join(root, "server", `${id}.env`);
    return [join(root, "server", ".env"), ...(existsSync(own) ? [own] : [])];
}

/** Makes sure build/authlib exists (compose mounts it) and, for a custom auth server, holds the pinned jar. */
async function prepareAuthlib(root: string, id: string): Promise<string> {
    const env = envFiles(root, id)
        .map((f) => readFileSync(f, "utf8"))
        .join("\n");
    const authServer = validateAuthServer(parseEnvValue(env, "AUTH_SERVER"));
    const dir = join(root, "build", "authlib");
    await mkdir(dir, { recursive: true });
    if (!authServer) return "";
    const version = process.env["AUTHLIB_VERSION"];
    const sha256 = process.env["AUTHLIB_SHA256"];
    if (!version || !sha256) {
        throw new BastionError("AUTHLIB_VERSION / AUTHLIB_SHA256 are not set", {
            hint: "run through `task server:up` so the Taskfile pins are passed in",
            docs: `${DOCS}#authlib-download`,
        });
    }
    await downloadVerified({
        url: `https://github.com/yushijinhun/authlib-injector/releases/download/v${version}/authlib-injector-${version}.jar`,
        dest: join(dir, AUTHLIB_JAR),
        checksum: { algorithm: "sha256", value: sha256 },
        label: "authlib-injector",
        fileName: AUTHLIB_JAR,
        retryHint: "check your network connection and retry `task server:up`",
        checksumHint:
            "retry `task server:up`; if it persists the release asset changed — check AUTHLIB_SHA256",
        downloadDocs: `${DOCS}#authlib-download`,
        checksumDocs: `${DOCS}#authlib-checksum`,
    });
    return authJvmOpts(authServer);
}

/** One Compose project per pack, so each pack keeps its own world volume. */
export function composeArgs(root: string, id: string, rest: string[]): string[] {
    return [
        "compose",
        "-p",
        id,
        "-f",
        join(root, "server", "compose.yaml"),
        ...envFiles(root, id).flatMap((f) => ["--env-file", f]),
        ...rest,
    ];
}

/**
 * Compose project (or container name) of another server holding port 25565, from
 * `docker ps --format '{{.Label "com.docker.compose.project"}}\t{{.Names}}'`.
 */
export function portHolder(psOutput: string, id: string): string | undefined {
    for (const line of psOutput.split(/\r?\n/)) {
        // Containers started outside Compose have an empty project label.
        const [project = "", name = ""] = line.split("\t");
        if (project !== id && (project || name)) return project || name.trim();
    }
    return undefined;
}

async function assertPortFree(root: string, id: string): Promise<void> {
    const r = await run("docker", [
        "ps",
        "--filter",
        "publish=25565",
        "--format",
        '{{.Label "com.docker.compose.project"}}\t{{.Names}}',
    ]).catch(() => undefined);
    // A missing or stopped Docker is reported by the compose call that follows.
    const holder = r && r.code === 0 ? portHolder(r.stdout, id) : undefined;
    if (holder !== undefined) {
        throw new BastionError(`Port 25565 is taken by the running server "${holder}"`, {
            hint: listPacks(root).includes(holder)
                ? `stop it first with \`task server:down PACK=${holder}\`: only one server can run at a time`
                : "stop that container first: the server needs port 25565",
            docs: `${DOCS}#server-port-taken`,
        });
    }
}

/** A rebuilt local pack can keep its filename (same commit), so local runs always recreate and resync. */
export function upPlan(
    cmd: "up" | "update",
    local: boolean,
): { args: string[]; forceSync: boolean } {
    const force = cmd === "update" || local;
    return { args: ["up", "-d", ...(force ? ["--force-recreate"] : [])], forceSync: force };
}

function requireEnv(root: string): void {
    if (!existsSync(join(root, "server", ".env"))) {
        throw new BastionError("server/.env not found", {
            hint: "copy server/.env.example to server/.env and fill in PLAYIT_SECRET_KEY",
            docs: `${DOCS}#server-env-missing`,
        });
    }
}

async function compose(
    root: string,
    id: string,
    rest: string[],
    env: NodeJS.ProcessEnv = {},
): Promise<void> {
    const args = composeArgs(root, id, rest);
    const r = await run("docker", args, { inherit: true, env }).catch((e) => {
        throw e instanceof BastionError
            ? new BastionError("Docker is not available", {
                  hint: "start Docker Desktop and retry",
                  docs: `${DOCS}#docker-missing`,
              })
            : e;
    });
    if (r.code !== 0) {
        throw new BastionError(`docker compose ${rest[0]} failed (exit ${r.code})`, {
            hint: "see the output above; is Docker Desktop running?",
            docs: `${DOCS}#docker-missing`,
        });
    }
}

async function build(root: string, id: string): Promise<void> {
    const r = await run("node", [join(root, "scripts", "build.ts")], {
        cwd: root,
        inherit: true,
        env: packEnv(id),
    });
    if (r.code !== 0) {
        throw new BastionError("task build failed", {
            hint: "fix the build first, then retry",
            docs: `${DOCS}#export-failed`,
        });
    }
}

if (import.meta.main) {
    main(async () => {
        const root = repoRoot();
        const cmd = process.argv[2];
        const { id, dir } = selectedPack(root);
        requireEnv(root);
        switch (cmd) {
            case "up":
            case "update": {
                await assertPortFree(root, id);
                // Local mode: always serve the freshly built pack. A published slug in .env is used by `update`.
                const local = process.env["SERVER_USE_ENV_PACK"] !== "true";
                const env: NodeJS.ProcessEnv = {};
                env["AUTH_JVM_OPTS"] = await prepareAuthlib(root, id);
                // Compose mounts it; Docker would otherwise create it owned by root.
                await mkdir(join(dir, "build", "modrinth"), { recursive: true });
                if (local) {
                    await build(root, id);
                    env["MODRINTH_MODPACK"] = `/modpacks/${basename(findMrpack(dir))}`;
                }
                const plan = upPlan(cmd, local);
                if (plan.forceSync) env["MODRINTH_FORCE_SYNCHRONIZE"] = "true";
                if (cmd === "update") await compose(root, id, ["pull"], env);
                await compose(root, id, plan.args, env);
                break;
            }
            case "down":
                await compose(root, id, ["down"]);
                break;
            case "logs":
                await compose(root, id, ["logs", "-f", "--tail", "100"]);
                break;
            default:
                throw new BastionError(`Unknown server command: ${cmd ?? ""}`, {
                    hint: "usage: node scripts/server.ts up|update|down|logs",
                    docs: `${DOCS}#server-usage`,
                });
        }
    });
}
