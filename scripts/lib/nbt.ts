/** Payload sizes of the fixed-size NBT tag types. */
const FIXED: Record<number, number> = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 4, 6: 8 };
/** Item sizes of the byte, int and long arrays. */
const ARRAYS: Record<number, number> = { 7: 1, 11: 4, 12: 8 };

/** Offset just after the payload of a tag of `type` that starts at `at`. */
function skip(data: Buffer, type: number, at: number): number {
    if (type in FIXED) return at + FIXED[type]!;
    if (type in ARRAYS) return at + 4 + data.readInt32BE(at) * ARRAYS[type]!;
    if (type === 8) return at + 2 + data.readUInt16BE(at);
    if (type === 9) {
        const item = data[at]!;
        const count = data.readInt32BE(at + 1);
        let next = at + 5;
        if (item in FIXED) return next + count * FIXED[item]!;
        for (let i = 0; i < count; i++) next = skip(data, item, next);
        return next;
    }
    if (type === 10) {
        let next = at;
        while (data.readUInt8(next) !== 0) {
            next = skip(data, data[next]!, next + 3 + data.readUInt16BE(next + 1));
        }
        return next + 1;
    }
    throw new RangeError(`unknown NBT tag type ${type}`);
}

/**
 * One string or number in uncompressed NBT, found by the names of the compounds that lead to it,
 * without building the rest of the tree. Undefined when absent; throws on damaged data.
 */
export function nbtValue(data: Buffer, path: string[]): string | number | undefined {
    if (data[0] !== 10) return undefined;
    let at = 3 + data.readUInt16BE(1);
    let depth = 0;
    while (data.readUInt8(at) !== 0) {
        const type = data[at]!;
        const length = data.readUInt16BE(at + 1);
        const name = data.toString("utf8", at + 3, at + 3 + length);
        const payload = at + 3 + length;
        if (name === path[depth]) {
            if (depth < path.length - 1) {
                if (type !== 10) return undefined;
                depth++;
                at = payload;
                continue;
            }
            if (type === 8) {
                return data.toString("utf8", payload + 2, payload + 2 + data.readUInt16BE(payload));
            }
            return type === 3 ? data.readInt32BE(payload) : undefined;
        }
        at = skip(data, type, payload);
    }
    return undefined;
}
