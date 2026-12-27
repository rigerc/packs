import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync, inflateSync } from "node:zlib";
import { BastionError } from "./errors.ts";
import { nbtValue } from "./nbt.ts";

export type Pos = [x: number, z: number];

const SECTOR = 4096;
/** Set on the compression byte when the chunk is too large for the region file. */
const EXTERNAL = 0x80;

async function readOptional(file: string): Promise<Buffer | undefined> {
    try {
        return await readFile(file);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw e;
    }
}

/** The status of one chunk in a region file; undefined when it is absent or damaged. */
async function chunkStatus(
    dir: string,
    region: Buffer,
    [x, z]: Pos,
): Promise<string | number | undefined> {
    const slot = 4 * ((x & 31) + (z & 31) * 32);
    if (region.length < 2 * SECTOR) return undefined;
    const sector = region.readUIntBE(slot, 3);
    const start = sector * SECTOR;
    if (sector === 0 || start + 5 > region.length) return undefined;
    const length = region.readUInt32BE(start);
    const flags = region[start + 4]!;
    let data: Buffer | undefined = region.subarray(start + 5, start + 4 + length);
    if (flags & EXTERNAL) data = await readOptional(join(dir, `c.${x}.${z}.mcc`));
    if (!data) return undefined;
    const kind = flags & ~EXTERNAL;
    if (kind < 1 || kind > 3) {
        throw new BastionError(`Chunk ${x}, ${z} in ${dir} has unknown compression ${kind}`, {
            hint: "set region-file-compression=deflate, delete the work folder and generate again",
            docs: "docs/troubleshooting.md#pregen-region-format",
        });
    }
    try {
        const nbt = kind === 1 ? gunzipSync(data) : kind === 2 ? inflateSync(data) : data;
        return nbtValue(nbt, ["Status"]);
    } catch {
        return undefined;
    }
}

/** Those of `chunks` that are not saved as finished in `dir`, a `region` folder of a world. */
export async function unfinishedChunks(dir: string, chunks: Iterable<Pos>): Promise<Pos[]> {
    const files = new Map<string, Pos[]>();
    for (const [x, z] of chunks) {
        const name = `r.${x >> 5}.${z >> 5}.mca`;
        let list = files.get(name);
        if (!list) files.set(name, (list = []));
        list.push([x, z]);
    }
    const left: Pos[] = [];
    for (const [name, wanted] of files) {
        const region = (await readOptional(join(dir, name))) ?? Buffer.alloc(0);
        for (const chunk of wanted) {
            if ((await chunkStatus(dir, region, chunk)) !== "minecraft:full") left.push(chunk);
        }
    }
    return left;
}
