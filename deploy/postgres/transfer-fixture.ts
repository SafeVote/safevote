// Shared by the disposable PostgreSQL writer transfer tests. The signed
// fixture has a reissue at position 11 and a revision-two ballot at 12.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import type { Witness } from "../../remote/format2/coordinator.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { definitionLines } from "../../tests/definition-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { item } from "../../tests/helpers.ts";
import { readNote } from "../../tests/reference/log.ts";
import { grantFormat2 } from "./format2.ts";

export const socket: string = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
export function connect(user: string): Pool {
  return new Pool({
    host: socket,
    port: 5432,
    user,
    database: "postgres",
    ssl: false,
    max: 1,
    connectionTimeoutMillis: 10000,
    lock_timeout: 10000,
  });
}
export async function install(owner: Pool, ...names: string[]): Promise<void> {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  for (const role of names) {
    assert.match(role, /^[a-z][a-z0-9_]*$/);
    await owner.query("CREATE ROLE " + role + " LOGIN");
    await grantFormat2(owner, role);
  }
}

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes } = amendedFixture(fields);
const draft = draftFixture();
const change = item(view.replacements, 0);
export const pins: { definition: string; election: string } = { definition: pin, election };
export const before: Buffer = item(prefixes, 3);
export const body: Buffer = change[1];
export const key: Buffer = change[2];
export const reissueNote: Buffer = item(fields, 47);
export const evidence: Buffer = draft.evidence;
export const submission: Buffer = draft.submission;
export const ballotNote: Buffer = view.rules.note;
export const changedEvidence: Buffer = draft.changedEvidence;

export const unexpected: Witness = async () => {
  throw Error("unexpected witness request");
};
export function signed(note: Buffer): Witness {
  const expected = readNote(note).text;
  return async (text) => {
    assert.deepEqual(text, Buffer.from(expected), "wrong checkpoint proposed");
    return note;
  };
}
