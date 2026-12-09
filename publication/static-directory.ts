// Target (b): a directory of small immutable files for any static web host or
// object store. Copy the whole directory; nothing in it is secret.
//
//   index.json
//     {"format":"safevote-publication-index-1","entries":[{"path":..,"anchor":..,"publishedAt":..}]}
//     Entries are in strictly ascending path order.
//   commitments/PIN/STAGE-POSITION-ANCHOR.json
//     {"format":"safevote-publication-record-1","publishedAt":SECONDS,"commitment":{...},"anchor":HEX}
//
// A record's path is derived from its commitment, so a reader with a commitment
// knows where to look without the index. Records are created once and never
// replaced. The index is a derived convenience and is rewritten atomically.
// Verification reads a local copy. Fetching a mirror is left to the auditor's
// own tools, so this module needs no network code.
import { mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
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
import { createOnce, readOptional, replace, withLock } from "./files.ts";
import type { PublicationReceipt, PublishedEntry, Target, Verification } from "./target.ts";
import {
  errorCode,
  locator,
  maximumSecond,
  now,
  reasonOf,
  receiptFields,
  receiptFormat,
} from "./target.ts";

const indexFormat = "safevote-publication-index-1";
const recordFormat = "safevote-publication-record-1";
const recordPath =
  /^commitments\/[0-9a-f]{64}\/(?:opened|checkpoint|final)-\d{10}-[0-9a-f]{64}\.json$/;

export interface StaticDirectoryReceipt extends PublicationReceipt {
  readonly kind: "static-directory";
  /** Record path relative to the directory root, with forward slashes. */
  readonly path: string;
}

export interface StaticDirectoryEntry extends PublishedEntry {
  readonly path: string;
}

interface IndexEntry {
  readonly path: string;
  readonly anchor: Digest;
  readonly publishedAt: number;
}

/** Where a commitment's record lives, relative to the root. */
export function recordPathOf(commitment: Commitment): string {
  const c = parseCommitment(commitment);
  const position = String(c.position).padStart(10, "0");
  return `commitments/${c.pin}/${c.stage}-${position}-${anchorOf(c)}.json`;
}

function recordBytes(commitment: Commitment, publishedAt: number): string {
  return (
    `{"format":"${recordFormat}","publishedAt":${publishedAt},` +
    `"commitment":${commitmentJson(commitment)},"anchor":"${anchorOf(commitment)}"}\n`
  );
}

function parseRecord(bytes: Uint8Array, path: string): StaticDirectoryEntry {
  const code = "record-invalid";
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    fail(code);
  }
  const r = exactRecord(parsed, ["format", "publishedAt", "commitment", "anchor"], code);
  if (r["format"] !== recordFormat) fail(code);
  let commitment: Commitment;
  try {
    commitment = parseCommitment(r["commitment"]);
  } catch {
    fail(code);
  }
  const publishedAt = count(r["publishedAt"], code, maximumSecond);
  // Exact bytes: the stored anchor, the path and the spelling must all follow from the commitment.
  if (
    !Buffer.from(bytes).equals(Buffer.from(recordBytes(commitment, publishedAt))) ||
    recordPathOf(commitment) !== path
  )
    fail("record-changed");
  return { commitment, anchor: anchorOf(commitment), publishedAt, path };
}

function indexBytes(entries: readonly IndexEntry[]): string {
  const rows = entries.map(
    (e) => `{"path":"${e.path}","anchor":"${e.anchor}","publishedAt":${e.publishedAt}}`,
  );
  return `{"format":"${indexFormat}","entries":[${rows.join(",")}]}\n`;
}

function parseIndex(bytes: Uint8Array | undefined): IndexEntry[] {
  if (bytes === undefined) return [];
  const code = "index-invalid";
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    fail(code);
  }
  const r = exactRecord(parsed, ["format", "entries"], code);
  const rows: unknown = r["entries"];
  if (r["format"] !== indexFormat || !Array.isArray(rows)) fail(code);
  const entries: IndexEntry[] = [];
  for (const row of rows) {
    const e = exactRecord(row, ["path", "anchor", "publishedAt"], code);
    const path = e["path"];
    if (typeof path !== "string" || !recordPath.test(path)) fail(code);
    const anchor = digest(e["anchor"], code);
    if (!path.endsWith(`-${anchor}.json`)) fail(code);
    entries.push({ path, anchor, publishedAt: count(e["publishedAt"], code, maximumSecond) });
  }
  // Reordering or repeating a row is a change, even when every row is individually valid.
  if (entries.some((e, i) => i > 0 && (entries[i - 1]?.path ?? "") >= e.path))
    fail("index-not-canonical");
  if (!Buffer.from(bytes).equals(Buffer.from(indexBytes(entries)))) fail(code);
  return entries;
}

export function parseStaticDirectoryReceipt(value: unknown): StaticDirectoryReceipt {
  const { base, rest } = receiptFields(value, "static-directory", ["path"]);
  const path = rest["path"];
  if (typeof path !== "string" || !recordPath.test(path)) fail("invalid-receipt");
  return { ...base, path };
}

export interface StaticDirectoryOptions {
  /** Label used in fan-out reports. Defaults to "static-directory". */
  readonly name?: string;
  /**
   * Public base URL or mirror name to record in receipts instead of the local
   * path. Nothing is fetched from it.
   */
  readonly location?: string;
  /** Seconds since the Unix epoch. Tests supply a fixed clock. */
  readonly clock?: () => number;
}

export class StaticDirectory implements Target<StaticDirectoryReceipt> {
  readonly kind = "static-directory";
  readonly name: string;
  readonly root: string;
  readonly location: string;
  readonly #clock: () => number;

  constructor(root: string, options: StaticDirectoryOptions = {}) {
    this.root = resolve(root);
    this.location = locator(options.location ?? this.root, "invalid-target-location");
    this.name = options.name ?? this.kind;
    this.#clock = options.clock ?? now;
  }

  #file(path: string): string {
    return join(this.root, ...path.split("/"));
  }

  async #index(): Promise<IndexEntry[]> {
    return parseIndex(await readOptional(join(this.root, "index.json")));
  }

  #receipt(entry: IndexEntry): StaticDirectoryReceipt {
    return {
      format: receiptFormat,
      kind: this.kind,
      location: this.location,
      anchor: entry.anchor,
      publishedAt: entry.publishedAt,
      path: entry.path,
    };
  }

  async publish(commitment: Commitment): Promise<StaticDirectoryReceipt> {
    const checked = parseCommitment(commitment);
    const path = recordPathOf(checked);
    await mkdir(join(this.root, "commitments", checked.pin), { recursive: true });
    return withLock(join(this.root, ".lock"), async () => {
      const index = await this.#index();
      const stored = await readOptional(this.#file(path));
      let entry: IndexEntry;
      if (stored) {
        // A retry, possibly after a crash between the record and the index.
        entry = parseRecord(stored, path);
      } else {
        const publishedAt = count(this.#clock(), "invalid-clock", maximumSecond);
        await createOnce(this.#file(path), recordBytes(checked, publishedAt));
        entry = { path, anchor: anchorOf(checked), publishedAt };
      }
      const listed = index.find((e) => e.path === path);
      if (!listed) {
        const next = [...index, { path, anchor: entry.anchor, publishedAt: entry.publishedAt }];
        next.sort((a, b) => (a.path < b.path ? -1 : 1));
        await replace(join(this.root, "index.json"), indexBytes(next));
      } else if (listed.anchor !== entry.anchor || listed.publishedAt !== entry.publishedAt)
        fail("index-entry-differs");
      return this.#receipt(entry);
    });
  }

  async verify(commitment: Commitment, receipt: StaticDirectoryReceipt): Promise<Verification> {
    try {
      const anchor = anchorOf(commitment);
      const expected = parseStaticDirectoryReceipt(receipt);
      const path = recordPathOf(commitment);
      if (expected.anchor !== anchor || expected.path !== path)
        return { ok: false, reason: "receipt-for-another-commitment" };
      const stored = await readOptional(this.#file(path));
      if (!stored) return { ok: false, reason: "record-missing" };
      const record = parseRecord(stored, path);
      if (record.publishedAt !== expected.publishedAt)
        return { ok: false, reason: "record-changed" };
      const listed = (await this.#index()).find((e) => e.path === path);
      if (!listed) return { ok: false, reason: "index-entry-missing" };
      if (listed.anchor !== anchor || listed.publishedAt !== record.publishedAt)
        return { ok: false, reason: "index-entry-differs" };
      return { ok: true, anchor, publishedAt: record.publishedAt };
    } catch (err) {
      return { ok: false, reason: reasonOf(err, "directory-unreadable") };
    }
  }

  /** Check the index against every record, in both directions. */
  async list(): Promise<readonly StaticDirectoryEntry[]> {
    const index = await this.#index();
    const entries = await Promise.all(
      index.map(async (row): Promise<StaticDirectoryEntry> => {
        const stored = await readOptional(this.#file(row.path));
        if (!stored) fail("record-missing");
        const record = parseRecord(stored, row.path);
        if (record.anchor !== row.anchor || record.publishedAt !== row.publishedAt)
          fail("index-entry-differs");
        return record;
      }),
    );
    const listed = new Set(index.map((e) => e.path));
    const pins = await readdir(join(this.root, "commitments")).catch((err: unknown) =>
      errorCode(err) === "ENOENT" ? [] : Promise.reject(err),
    );
    const found = await Promise.all(
      pins.map(async (pin) =>
        (await readdir(join(this.root, "commitments", pin))).map(
          (name) => `commitments/${pin}/${name}`,
        ),
      ),
    );
    if (found.flat().some((path) => path.endsWith(".json") && !listed.has(path)))
      fail("index-entry-missing");
    return entries;
  }
}
