// Target (a): an append-only, hash-chained NDJSON log on a local filesystem.
//
// Each line is one canonical JSON object followed by LF:
//
//   {"format":"safevote-publication-log-1","index":N,"previous":HEX,"publishedAt":SECONDS,
//    "commitment":{...},"entry":HEX}
//
//   entry = SHA-256(UTF8("SafeVote/publication-log-1") || 0x00 || previous (32 bytes)
//           || index (4 bytes BE) || publishedAt (8 bytes BE) || anchor (32 bytes))
//
// The first `previous` is 32 zero bytes. A reader recomputes every hash, so an
// edited, removed or reordered line breaks the chain. Cutting whole lines off
// the end leaves a valid shorter chain: only a receipt or a remembered head
// held somewhere else detects that. Keep receipts away from the log.
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Commitment, Digest } from "./commitment.ts";
import {
  anchorOf,
  commitmentJson,
  count,
  digest,
  exactRecord,
  fail,
  parseCommitment,
} from "./commitment.ts";
import { readOptional, syncDirectory, withLock } from "./files.ts";
import type { PublicationReceipt, PublishedEntry, Target, Verification } from "./target.ts";
import { locator, maximumSecond, now, reasonOf, receiptFields, receiptFormat } from "./target.ts";

const entryFormat = "safevote-publication-log-1";
const domain = Buffer.from("SafeVote/publication-log-1\0", "utf8");
const genesis = digest("00".repeat(32));

export interface FileLogReceipt extends PublicationReceipt {
  readonly kind: "file-log";
  /** Zero-based line number of the entry. */
  readonly index: number;
  /** Chain hash of that entry. It commits to every earlier line. */
  readonly entryHash: Digest;
}

export interface FileLogEntry extends PublishedEntry {
  readonly index: number;
  readonly previous: Digest;
  readonly entryHash: Digest;
}

/** Size and latest chain hash. A later head must extend an earlier one. */
export interface FileLogHead {
  readonly size: number;
  readonly head: Digest;
}

function entryHash(previous: Digest, index: number, publishedAt: number, anchor: Digest): Digest {
  const numbers = Buffer.alloc(12);
  numbers.writeUInt32BE(index, 0);
  numbers.writeBigUInt64BE(BigInt(publishedAt), 4);
  return digest(
    createHash("sha256")
      .update(domain)
      .update(Buffer.from(previous, "hex"))
      .update(numbers)
      .update(Buffer.from(anchor, "hex"))
      .digest("hex"),
  );
}

function line(entry: FileLogEntry): string {
  return (
    `{"format":"${entryFormat}","index":${entry.index},"previous":"${entry.previous}",` +
    `"publishedAt":${entry.publishedAt},"commitment":${commitmentJson(entry.commitment)},` +
    `"entry":"${entry.entryHash}"}\n`
  );
}

/** Parse and verify complete log bytes. Throws a reason code on any defect. */
export function parseFileLog(bytes: Uint8Array): FileLogEntry[] {
  const text = Buffer.from(bytes).toString("utf8");
  if (text === "") return [];
  // A final line without LF is an interrupted or truncated write.
  if (!text.endsWith("\n")) fail("log-truncated");
  const entries: FileLogEntry[] = [];
  let previous = genesis;
  let latest = 0;
  for (const raw of text.slice(0, -1).split("\n")) {
    const code = "log-entry-invalid";
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      fail(code);
    }
    const r = exactRecord(
      parsed,
      ["format", "index", "previous", "publishedAt", "commitment", "entry"],
      code,
    );
    if (r["format"] !== entryFormat) fail(code);
    let commitment: Commitment;
    try {
      commitment = parseCommitment(r["commitment"]);
    } catch {
      fail(code);
    }
    const anchor = anchorOf(commitment);
    const entry: FileLogEntry = {
      index: count(r["index"], code),
      previous: digest(r["previous"], code),
      publishedAt: count(r["publishedAt"], code, maximumSecond),
      commitment,
      anchor,
      entryHash: digest(r["entry"], code),
    };
    // One spelling only: whitespace, key order or number format cannot vary.
    if (line(entry) !== raw + "\n") fail(code);
    if (entry.index !== entries.length || entry.previous !== previous) fail("log-chain-broken");
    if (entry.entryHash !== entryHash(previous, entry.index, entry.publishedAt, anchor))
      fail("log-entry-changed");
    if (entry.publishedAt < latest) fail("log-time-regressed");
    if (entries.some((e) => e.anchor === anchor)) fail("log-duplicate-entry");
    entries.push(entry);
    previous = entry.entryHash;
    latest = entry.publishedAt;
  }
  return entries;
}

export function parseFileLogReceipt(value: unknown): FileLogReceipt {
  const { base, rest } = receiptFields(value, "file-log", ["index", "entryHash"]);
  return {
    ...base,
    index: count(rest["index"], "invalid-receipt"),
    entryHash: digest(rest["entryHash"], "invalid-receipt"),
  };
}

export interface FileLogOptions {
  /** Label used in fan-out reports. Defaults to "file-log". */
  readonly name?: string;
  /** Seconds since the Unix epoch. Tests supply a fixed clock. */
  readonly clock?: () => number;
}

export class FileLog implements Target<FileLogReceipt> {
  readonly kind = "file-log";
  readonly name: string;
  readonly path: string;
  readonly #clock: () => number;

  constructor(path: string, options: FileLogOptions = {}) {
    this.path = locator(resolve(path), "invalid-target-location");
    this.name = options.name ?? this.kind;
    this.#clock = options.clock ?? now;
  }

  async #read(): Promise<FileLogEntry[]> {
    return parseFileLog((await readOptional(this.path)) ?? Buffer.alloc(0));
  }

  #receipt(entry: FileLogEntry): FileLogReceipt {
    return {
      format: receiptFormat,
      kind: this.kind,
      location: this.path,
      anchor: entry.anchor,
      publishedAt: entry.publishedAt,
      index: entry.index,
      entryHash: entry.entryHash,
    };
  }

  /** Append after re-verifying the whole chain. The line is synchronized before returning. */
  async publish(commitment: Commitment): Promise<FileLogReceipt> {
    const checked = parseCommitment(commitment);
    const anchor = anchorOf(checked);
    return withLock(this.path + ".lock", async () => {
      const entries = await this.#read();
      const existing = entries.find((e) => e.anchor === anchor);
      if (existing) return this.#receipt(existing);
      const last = entries.at(-1);
      const index = entries.length;
      const previous = last?.entryHash ?? genesis;
      const publishedAt = Math.max(
        count(this.#clock(), "invalid-clock", maximumSecond),
        last?.publishedAt ?? 0,
      );
      const entry: FileLogEntry = {
        index,
        previous,
        publishedAt,
        commitment: checked,
        anchor,
        entryHash: entryHash(previous, index, publishedAt, anchor),
      };
      const out = await open(this.path, "a", 0o644);
      try {
        await out.appendFile(line(entry));
        await out.sync();
      } finally {
        await out.close();
      }
      if (!last) await syncDirectory(dirname(this.path));
      return this.#receipt(entry);
    });
  }

  async verify(commitment: Commitment, receipt: FileLogReceipt): Promise<Verification> {
    try {
      const anchor = anchorOf(commitment);
      const expected = parseFileLogReceipt(receipt);
      if (expected.anchor !== anchor)
        return { ok: false, reason: "receipt-for-another-commitment" };
      const entry = (await this.#read())[expected.index];
      // A valid but shorter chain means lines were removed after the receipt was issued.
      if (!entry) return { ok: false, reason: "log-entry-missing" };
      if (
        entry.entryHash !== expected.entryHash ||
        entry.anchor !== anchor ||
        entry.publishedAt !== expected.publishedAt
      )
        return { ok: false, reason: "log-entry-differs" };
      return { ok: true, anchor, publishedAt: entry.publishedAt };
    } catch (err) {
      return { ok: false, reason: reasonOf(err, "log-unreadable") };
    }
  }

  async list(): Promise<readonly FileLogEntry[]> {
    return this.#read();
  }

  /** Remember this value elsewhere to detect a later truncation or rewrite. */
  async head(): Promise<FileLogHead> {
    const entries = await this.#read();
    return { size: entries.length, head: entries.at(-1)?.entryHash ?? genesis };
  }

  /** True when the log still contains the remembered head at the remembered size. */
  async extends(earlier: FileLogHead): Promise<boolean> {
    const entries = await this.#read();
    if (earlier.size === 0) return earlier.head === genesis;
    return entries[earlier.size - 1]?.entryHash === earlier.head;
  }
}
