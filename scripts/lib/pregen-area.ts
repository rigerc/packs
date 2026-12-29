import type { Pos } from "./region.ts";

/** Distant Horizons generates sections of 4 by 4 chunks. */
const SECTION_CHUNKS = 4;
const SECTION_BLOCKS = SECTION_CHUNKS * 16;

/**
 * The offsets of section `index` from the center, as `sectionPosOnSpiral` of Distant Horizons
 * computes them.
 */
function spiral(index: number): Pos {
    if (index === 0) return [0, 0];
    let i = index - 1;
    const ring = Math.round(Math.sqrt(Math.floor(i / 4) + 1));
    i -= (ring * 8 * (ring - 1)) / 2;
    const half = i % (ring * 4);
    const x = -ring + 1 + Math.min(half, ring * 2 - 1);
    const z = ring - Math.max(0, half - ring * 2 + 1);
    return i >= ring * 4 ? [-x, -z] : [x, z];
}

/** Sections along one side of the square. */
function side(radius: number): number {
    return Math.ceil(radius / 2);
}

export function chunkCount(radius: number): number {
    return (side(radius) * SECTION_CHUNKS) ** 2;
}

/**
 * The square that `dh pregen start <dimension> <x> <z> <radius>` covers. It is not quite centered on
 * the position, so it must be derived the same way the mod does it. The mod also generates the first
 * section of the next ring, which is left out here.
 */
export function areaChunks(x: number, z: number, radius: number): Pos[] {
    const cx = Math.floor(x / SECTION_BLOCKS);
    const cz = Math.floor(z / SECTION_BLOCKS);
    const chunks: Pos[] = [];
    for (let i = 0; i < side(radius) ** 2; i++) {
        const [dx, dz] = spiral(i);
        for (let a = 0; a < SECTION_CHUNKS; a++) {
            for (let b = 0; b < SECTION_CHUNKS; b++) {
                chunks.push([(cx + dx) * SECTION_CHUNKS + a, (cz + dz) * SECTION_CHUNKS + b]);
            }
        }
    }
    return chunks;
}

/** Chunks along one side of a part. */
export const PART_CHUNKS = 32;

/**
 * The north-west corners, in chunks, of square parts that together cover `areaChunks`. The last ones
 * of a row or column overlap the ones before when the side is not a multiple of a part.
 */
export function areaParts(x: number, z: number, radius: number): Pos[] {
    const chunks = areaChunks(x, z, radius);
    const corner = (axis: 0 | 1) => chunks.reduce((min, c) => Math.min(min, c[axis]), Infinity);
    const width = side(radius) * SECTION_CHUNKS;
    const offsets: number[] = [];
    for (let i = 0; i < width; i += PART_CHUNKS) offsets.push(Math.min(i, width - PART_CHUNKS));
    const [minX, minZ] = [corner(0), corner(1)];
    return offsets.flatMap((dz) => offsets.map((dx): Pos => [minX + dx, minZ + dz]));
}
