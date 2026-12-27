/** Builds small world files for tests. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, gzipSync } from "node:zlib";
import type { Pos } from "./region.ts";

function named(type: number, name: string, payload: Buffer): Buffer {
    const head = Buffer.alloc(3 + name.length);
    head[0] = type;
    head.writeUInt16BE(name.length, 1);
    head.write(name, 3);
    return Buffer.concat([head, payload]);
}

export function nbtString(name: string, value: string): Buffer {
    const data = Buffer.alloc(2 + value.length);
    data.writeUInt16BE(value.length, 0);
    data.write(value, 2);
    return named(8, name, data);
}

export function nbtInt(name: string, value: number): Buffer {
    const data = Buffer.alloc(4);
    data.writeInt32BE(value);
    return named(3, name, data);
}

export function nbtCompound(name: string, ...tags: Buffer[]): Buffer {
    return named(10, name, Buffer.concat([...tags, Buffer.from([0])]));
}

export function levelDat(x: number, z: number): Buffer {
    return gzipSync(nbtCompound("", nbtCompound("Data", nbtInt("SpawnX", x), nbtInt("SpawnZ", z))));
}

export type FixtureChunk = {
    pos: Pos;
    status?: string;
    /** 1 gzip, 2 zlib, 3 none. */
    compression?: number;
    /** Stored in a .mcc file of its own. */
    external?: boolean;
};

/** Writes the region files that hold `chunks` into `dir`, replacing what was there. */
export function writeRegions(dir: string, chunks: FixtureChunk[]): void {
    const regions = new Map<string, FixtureChunk[]>();
    for (const c of chunks) {
        const name = `r.${c.pos[0] >> 5}.${c.pos[1] >> 5}.mca`;
        regions.set(name, [...(regions.get(name) ?? []), c]);
    }
    for (const [name, list] of regions) {
        const header = Buffer.alloc(8192);
        const sectors: Buffer[] = [];
        for (const {
            pos: [x, z],
            status = "minecraft:full",
            compression = 2,
            external,
        } of list) {
            const nbt = nbtCompound("", nbtInt("DataVersion", 3955), nbtString("Status", status));
            const data =
                compression === 1 ? gzipSync(nbt) : compression === 2 ? deflateSync(nbt) : nbt;
            const body = external ? Buffer.alloc(0) : data;
            if (external) writeFileSync(join(dir, `c.${x}.${z}.mcc`), data);
            const sector = Buffer.alloc(4096);
            sector.writeUInt32BE(body.length + 1, 0);
            sector[4] = compression | (external ? 0x80 : 0);
            body.copy(sector, 5);
            header.writeUIntBE(2 + sectors.length, 4 * ((x & 31) + (z & 31) * 32), 3);
            header[4 * ((x & 31) + (z & 31) * 32) + 3] = 1;
            sectors.push(sector);
        }
        writeFileSync(join(dir, name), Buffer.concat([header, ...sectors]));
    }
}
