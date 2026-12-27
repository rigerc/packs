import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Zip, ZipDeflate } from "fflate";
import { BastionError } from "./errors.ts";

/** Sizes and offsets are 32-bit and the file count 16-bit: fflate writes no ZIP64. */
export const ZIP_MAX_BYTES = 0xffff_ffff;
export const ZIP_MAX_FILES = 0xffff;
/** Headers and directory entry of one file, names included, generously. */
const PER_FILE = 1024;

export interface ZipEntry {
    path: string;
    name: string;
    size: number;
}

export function assertZippable(entries: { size: number }[], label: string): void {
    // Data that does not compress grows by a few bytes per block.
    const worst = entries.reduce((sum, e) => sum + e.size + (e.size >> 10) + PER_FILE, 0);
    if (worst < ZIP_MAX_BYTES && entries.length < ZIP_MAX_FILES) return;
    throw new BastionError(
        `${label} is too large for a zip file (${(worst / 1e9).toFixed(1)} GB, ${entries.length} files)`,
        {
            hint: "zip files made here stop at 4 GB; leave out --zip and pack the folder with another tool",
            docs: "docs/troubleshooting.md#pregen-zip-too-large",
        },
    );
}

async function listFiles(dir: string, prefix: string): Promise<ZipEntry[]> {
    const out: ZipEntry[] = [];
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const path = join(dir, e.name);
        const name = `${prefix}/${e.name}`;
        if (e.isDirectory()) out.push(...(await listFiles(path, name)));
        else if (e.isFile()) out.push({ path, name, size: (await stat(path)).size });
    }
    return out;
}

/** Writes `dest` with the folder `rootName/` holding every file of `dir`; complete or not at all. */
export async function zipDirectory(dir: string, rootName: string, dest: string): Promise<void> {
    const entries = await listFiles(dir, rootName);
    assertZippable(entries, rootName);
    await mkdir(dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    const file = await open(part, "w");
    try {
        const chunks: Uint8Array[] = [];
        let failure: Error | undefined;
        const zip = new Zip((error, data) => {
            if (error) failure = error;
            else chunks.push(data);
        });
        const flush = async () => {
            if (failure) throw failure;
            for (const c of chunks.splice(0)) await file.writeFile(c);
        };
        for (const entry of entries) {
            // Most of a world is compressed already: a higher level only takes longer.
            const item = new ZipDeflate(entry.name, { level: 1 });
            zip.add(item);
            for await (const data of createReadStream(entry.path)) {
                item.push(data as Buffer);
                await flush();
            }
            item.push(new Uint8Array(0), true);
            await flush();
        }
        zip.end();
        await flush();
        await file.close();
        await rename(part, dest);
    } catch (e) {
        await file.close().catch(() => {});
        await rm(part, { force: true });
        throw e;
    }
}
