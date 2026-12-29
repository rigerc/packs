import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { BastionError } from "./errors.ts";

export type HashAlgorithm = "sha1" | "sha256" | "sha512";

export type Checksum = { algorithm: HashAlgorithm; value: string };

export async function verifyChecksum(file: string, expected: Checksum): Promise<boolean> {
    try {
        const hash = createHash(expected.algorithm)
            .update(await readFile(file))
            .digest("hex");
        return hash === expected.value.toLowerCase();
    } catch {
        return false;
    }
}

export async function verifySha256(file: string, expected: string): Promise<boolean> {
    return verifyChecksum(file, { algorithm: "sha256", value: expected });
}

export interface DownloadVerifiedOptions {
    url: string;
    dest: string;
    checksum: Checksum;
    /** Human name used in messages, e.g. "Pakku". */
    label: string;
    /** File name used in the checksum message, e.g. "pakku.jar". */
    fileName: string;
    /** Retry hint for network failures and timeouts. */
    retryHint: string;
    /** Hint for a checksum mismatch. */
    checksumHint: string;
    /** `docs/troubleshooting.md#...` anchors. */
    downloadDocs: string;
    checksumDocs: string;
    fetchImpl?: typeof fetch;
    /** Abort a stalled download after this many ms (default 120 s). */
    timeoutMs?: number;
}

/** Downloads `url` to `dest` through a `.part` file, verifying its checksum before the final rename. */
export async function downloadVerified(
    opts: DownloadVerifiedOptions,
): Promise<"present" | "downloaded"> {
    if (await verifyChecksum(opts.dest, opts.checksum)) return "present";
    const part = `${opts.dest}.part`;
    const doFetch = opts.fetchImpl ?? fetch;
    try {
        const res = await doFetch(opts.url, {
            signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
        });
        if (!res.ok) {
            throw new BastionError(`Failed to download ${opts.label} (HTTP ${res.status})`, {
                hint: `check your network and that ${opts.url} exists`,
                docs: opts.downloadDocs,
            });
        }
        await writeFile(part, Buffer.from(await res.arrayBuffer()));
        if (!(await verifyChecksum(part, opts.checksum))) {
            throw new BastionError(`${opts.fileName} checksum mismatch`, {
                hint: opts.checksumHint,
                docs: opts.checksumDocs,
            });
        }
        await rename(part, opts.dest);
        return "downloaded";
    } catch (e) {
        await rm(part, { force: true });
        if (e instanceof BastionError) throw e;
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
            throw new BastionError(`Downloading ${opts.label} timed out`, {
                hint: opts.retryHint,
                docs: opts.downloadDocs,
            });
        }
        throw new BastionError(`Failed to download ${opts.label}: ${(e as Error).message}`, {
            hint: opts.retryHint,
            docs: opts.downloadDocs,
        });
    }
}
