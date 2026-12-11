// A stopped, guarded SQLite rehearsal. The private ruling and approval use
// are supplied facts. No issuer, reviewer, successor or voter is authorized.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { proposeReissue, verifyHead } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import {
  checkDisplacementFiles,
  type DisplacementScope,
  type SpentCopy,
} from "../scripts/check-displacement.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { item } from "./helpers.ts";

const { pin, election, prefixes, view } = amendedFixture();
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const [position, payload, credential] = item(view.replacements, 0);
const pending = { position, payload, credential };
const head = await verifyHead(pins, opening);
const change = await proposeReissue(pins, opening, payload, credential);
assert.equal(change.effect, "void-earlier");
assert.equal(position, head.size);
const writer = "original";
const dir = mkdtempSync(join(tmpdir(), "sv-displacement-"));
const path = (file: string) => join(dir, file);
const files = {
  primary: path("primary"),
  reservation: path("reservation"),
  prefix: path("prefix"),
};
const mismatch = { message: "custody-mismatch" };

async function prepare(): Promise<DisplacementScope> {
  const authority = openSqliteCustody(files.reservation, pins, { writer, head });
  const prefix = await openPrefix(files.prefix, pins, opening);
  try {
    const binding = { writer, authority };
    const first = await openRecordingStore(files.primary, pins, opening, undefined, binding);
    first.close();
    copyFileSync(files.primary, path("earlier"));
    const raw = await openRecordingStore(files.primary, pins, undefined, undefined, binding);
    const guarded = withRetention(raw, pins, prefix);
    try {
      await assert.rejects(
        guarded.reissue(head, payload, credential, async () => {
          throw Error("stop-before-signing");
        }),
        /stop-before-signing/,
      );
      assert.deepEqual(authority.snapshot().pending, pending);
    } finally {
      guarded.close();
    }
    // A synthetic independent reference for this case. The rehearsal
    // defines no canonical case encoding and makes no signature claim.
    const approvalDigest = hash(
      "sha256",
      JSON.stringify([
        "case-1",
        pins,
        change.handle,
        1,
        head,
        head,
        head,
        change.oldCredential,
        change.newCredential,
        hash("sha256", payload),
        writer,
        0,
        200,
      ]),
    );
    return { pins, head, writer, approvalDigest, pending, reservationId: authority.id };
  } finally {
    prefix.close();
    authority.close();
  }
}

function snapshot() {
  return readdirSync(dir)
    .toSorted()
    .map((name) => [
      name,
      statSync(path(name), { bigint: true }).ctimeNs,
      hash("sha256", readFileSync(path(name))),
    ]);
}

try {
  const scope = await prepare();
  const spent: SpentCopy = { approvalDigest: scope.approvalDigest, used: true, successor: null };
  const check = (copy: SpentCopy | null, primary = files.primary) =>
    checkDisplacementFiles(scope, copy, { ...files, primary }, opening);
  await assert.rejects(check(spent), mismatch); // no independent fence yet
  const authority = openSqliteCustody(files.reservation, pins);
  try {
    authority.change(authority.snapshot(), { kind: "fence" });
  } finally {
    authority.close();
  }
  for (const column of ["payload", "credential"]) {
    copyFileSync(files.primary, path(column));
    const db = new DatabaseSync(path(column));
    try {
      assert.equal(db.prepare("UPDATE slots SET " + column + "=x'00'").run().changes, 1);
    } finally {
      db.close();
    }
  }
  // Even byte-for-byte agreement cannot substitute for Lean checking
  // the amendment. The old credential is genuine but is not its target.
  const wrong = { ...pending, credential: item(view.leaves, 0)[1] };
  const other = { ...files, primary: path("wrong"), reservation: path("wrong-reservation") };
  copyFileSync(files.primary, other.primary);
  const journal = openSqliteCustody(other.reservation, pins, { writer, head });
  const replacement = { ...scope, pending: wrong, reservationId: journal.id };
  const db = new DatabaseSync(other.primary);
  try {
    const reserved = journal.change(journal.snapshot(), { kind: "reserve", reservation: wrong });
    journal.change(reserved, { kind: "fence" });
    db.prepare("UPDATE election SET custody_id=?").run(journal.id);
    db.prepare("UPDATE slots SET credential=?").run(wrong.credential);
  } finally {
    db.close();
    journal.close();
  }
  const before = snapshot();
  await assert.rejects(checkDisplacementFiles(replacement, spent, other, opening), {
    message: "amend.credential",
  });
  await check(spent);
  // The backup still has the original witnessed head, clock, election
  // and journal identity, but it never reserved the approved amendment.
  await assert.rejects(check(spent, path("earlier")), mismatch);
  await assert.rejects(check(spent, path("payload")), mismatch);
  await assert.rejects(check(spent, path("credential")), mismatch);
  await assert.rejects(check(null), mismatch);
  await assert.rejects(check({ ...spent, used: false }), mismatch);
  await assert.rejects(check({ ...spent, approvalDigest: "01".repeat(32) }), mismatch);
  await assert.rejects(check({ ...spent, successor: "successor" }), mismatch);
  for (const changed of [
    { ...scope, writer: "other" },
    { ...scope, reservationId: "12".repeat(32) },
    { ...scope, head: { ...head, root: "34".repeat(32) } },
    { ...scope, pending: { ...pending, credential: Buffer.alloc(0) } },
  ])
    await assert.rejects(checkDisplacementFiles(changed, spent, files, opening), mismatch);
  await assert.rejects(
    checkDisplacementFiles(scope, spent, files, item(prefixes, 2)),
    /wrong-opening/,
  );
  await check(spent);
  assert.deepEqual(snapshot(), before);
  console.log(
    "Compared a spent case with the independent reservation and fence, refusing a same-head backup without the slot.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
