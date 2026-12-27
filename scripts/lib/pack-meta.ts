import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BastionError } from "./errors.ts";

/** Publishing metadata. It is not in pakku.json because Pakku deletes keys it does not know. */
export type PackMeta = {
    modrinthProjectId: string;
    curseforgeProjectId: string;
    publishServerPack: boolean;
    /** Mods that may ship as a jar on each platform, mapped to why that is allowed. */
    bundled: { curseforge: Record<string, string>; modrinth: Record<string, string> };
};

export function emptyPackMeta(): PackMeta {
    return {
        modrinthProjectId: "",
        curseforgeProjectId: "",
        publishServerPack: false,
        bundled: { curseforge: {}, modrinth: {} },
    };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);

const isReasons = (v: unknown) =>
    isObject(v) && Object.values(v).every((x) => typeof x === "string" && x.trim() !== "");

export function readPackMeta(dir: string): PackMeta {
    const file = join(dir, "pack.json");
    const fail = (why: string): never => {
        throw new BastionError(`${file}: ${why}`, {
            hint: "restore it from git, or copy the shape shown in the linked page",
            docs: "docs/troubleshooting.md#pack-meta-invalid",
        });
    };
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
        fail(`cannot be read as JSON (${(e as Error).message})`);
    }
    if (!isObject(value)) return fail("expected a JSON object");
    const bundled = value["bundled"];
    if (typeof value["modrinthProjectId"] !== "string")
        fail('"modrinthProjectId" must be a string');
    if (typeof value["curseforgeProjectId"] !== "string") {
        fail('"curseforgeProjectId" must be a string');
    }
    if (typeof value["publishServerPack"] !== "boolean") {
        fail('"publishServerPack" must be true or false');
    }
    if (
        !isObject(bundled) ||
        !isReasons(bundled["curseforge"]) ||
        !isReasons(bundled["modrinth"])
    ) {
        fail('"bundled" must hold "curseforge" and "modrinth" objects of mod-to-reason strings');
    }
    return value as unknown as PackMeta;
}
