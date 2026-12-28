import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Writes the file complete or not at all. */
export function writeAtomic(file: string, content: string): void {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, file);
}
