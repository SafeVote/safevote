// Typed boundaries for the hosted adapters. PostgreSQL rows, archive objects and
// files arrive as unknown values and are narrowed here before use.
import type { Pool, PoolClient } from "pg";
import { verify } from "../../remote/shared.ts";
import type { BoxTrust, ProposedClose, Receipt } from "../../remote/shared.ts";

export function need(ok: unknown, code: string): asserts ok {
  if (!ok) throw Error(code);
}

// A stored return as far as these adapters read it. Lean alone judges the
// encrypted contests, so they stay opaque here.
export type Packet = [
  body: [voter: string, revision: string, contests: unknown],
  signature: string,
];
export type Roles = { intake: string; archive: string; close: string };
export type Stored = { bytes: Buffer; version: string };
export type Archive = {
  read(key: string): Promise<Stored | null>;
  createOnce(key: string, bytes: Buffer): Promise<void>;
};
export type Sign = (message: Uint8Array) => Promise<string> | string;
export type WriterGate = {
  binding: string;
  run<T>(
    primary: Pool,
    action: (binding: string, client: PoolClient) => Promise<T>,
    catchupSlot?: number,
  ): Promise<T>;
  offer(slot: number, bytes: Buffer): Promise<Buffer>;
  retain(primary: Pool, slot: number, version: string, hash: Buffer): Promise<void>;
  consumeStatus(primary: Pool, nonce: Buffer, second: number): Promise<void>;
};
// The verifier's proposed close plus the SHA-256 of the exact board bytes.
export type FrozenBoard = ProposedClose & { boardHash: string };
export type Evidence = { slot: string; object_version: string; body_hash: Buffer };
export type Link = Evidence & { head: Buffer };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

// The same shape test and error code as the shared wire reader.
export function tuple(value: unknown, length: number): unknown[] {
  need(Array.isArray(value) && value.length === length, "invalid-wire");
  return value;
}
export function at(value: unknown, index: number): unknown {
  const items: unknown[] = Array.isArray(value) ? value : [];
  return items[index];
}
export function record(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}
export function strings(value: unknown, code: string): string[] {
  need(isStrings(value), code);
  return value;
}

// Lean checks the whole configuration against its pin. The shape test after it
// only tells the compiler what the verifier has already established.
export function checkedTrust(value: unknown): BoxTrust {
  verify("box-config", value, []);
  need(isTrust(value), "invalid-record");
  return value;
}
function isTrust(value: unknown): value is BoxTrust {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const pin: unknown = value[0],
    config: unknown = value[1];
  if (typeof pin !== "string" || !Array.isArray(config) || config.length !== 10) return false;
  const fields: unknown[] = config;
  return (
    [0, 1, 3, 4, 5, 6, 8].every((i) => typeof fields[i] === "string") &&
    Array.isArray(fields[2]) &&
    Array.isArray(fields[7]) &&
    isStrings(fields[9])
  );
}

// Shape tests only. Each caller folds them into its own rejection code.
export function isPacket(value: unknown): value is Packet {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const body: unknown = value[0],
    signature: unknown = value[1];
  return (
    Array.isArray(body) &&
    body.length === 3 &&
    typeof body[0] === "string" &&
    typeof body[1] === "string" &&
    typeof signature === "string"
  );
}
export function isTicket(value: unknown): value is Receipt {
  return isStrings(value) && value.length === 5;
}
export function isCastRow(value: unknown): value is ["cast", Packet, Receipt] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value[0] === "cast" &&
    isPacket(value[1]) &&
    isTicket(value[2])
  );
}
// The receipt position of one retained archive line, whatever else it holds.
export function retainedTicket(line: Buffer): unknown {
  return at(JSON.parse(line.toString("utf8")), 2);
}

// node-postgres returns one object per row. bigint, text and name columns arrive
// as strings, bytea as a Buffer and boolean as a boolean.
export type Row = Record<string, unknown>;
export async function rows(
  db: Pool | PoolClient,
  sql: string,
  values: unknown[] = [],
): Promise<Row[]> {
  return (await db.query<Row>(sql, values)).rows;
}
export function text(row: Row, column: string): string {
  const value = row[column];
  need(typeof value === "string", "invalid-database-row");
  return value;
}
export function optionalText(row: Row, column: string): string | null {
  return row[column] == null ? null : text(row, column);
}
export function bytea(row: Row, column: string): Buffer {
  const value = row[column];
  need(Buffer.isBuffer(value), "invalid-database-row");
  return value;
}
export function optionalBytea(row: Row, column: string): Buffer | null {
  return row[column] == null ? null : bytea(row, column);
}
export function evidenceOf(row: Row): Evidence {
  return {
    slot: text(row, "slot"),
    object_version: text(row, "object_version"),
    body_hash: bytea(row, "body_hash"),
  };
}
export function linkOf(row: Row): Link {
  return {
    slot: text(row, "slot"),
    object_version: text(row, "object_version"),
    body_hash: bytea(row, "body_hash"),
    head: bytea(row, "head"),
  };
}
