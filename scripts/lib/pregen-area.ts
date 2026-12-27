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

export function sectionCount(radius: number): number {
    // Distant Horizons includes both ends of the spiral, hence one more than the square.
    return Math.ceil(radius / 2) ** 2 + 1;
}

export function chunkCount(radius: number): number {
    return sectionCount(radius) * SECTION_CHUNKS ** 2;
}

/**
 * The chunks that `dh pregen start <dimension> <x> <z> <radius>` generates. The area is not quite
 * centered on the position, so it must be derived the same way the mod does it.
 */
export function areaChunks(x: number, z: number, radius: number): Pos[] {
    const cx = Math.floor(x / SECTION_BLOCKS);
    const cz = Math.floor(z / SECTION_BLOCKS);
    const chunks: Pos[] = [];
    for (let i = 0; i < sectionCount(radius); i++) {
        const [dx, dz] = spiral(i);
        for (let a = 0; a < SECTION_CHUNKS; a++) {
            for (let b = 0; b < SECTION_CHUNKS; b++) {
                chunks.push([(cx + dx) * SECTION_CHUNKS + a, (cz + dz) * SECTION_CHUNKS + b]);
            }
        }
    }
    return chunks;
}
