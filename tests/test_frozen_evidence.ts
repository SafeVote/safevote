// Exercise the stopped comparison without a PostgreSQL cluster. The primary
// identity, manifest digest and login change stand in for the owner transaction.
// The five committed rows, custody journals, signatures and checkpoints are real.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeStages, emptyClosePrimary } from "../remote/format2/close-custody.ts";
import { authorizeCount } from "../remote/format2/count-signer-adapter.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { makeTestCountSigner } from "../remote/format2/count-signer.ts";
import { frozenCountCustody } from "../remote/format2/frozen-count-custody.ts";
import {
  frozenEvidenceDigest,
  frozenPhase,
  verifyFrozenEvidence,
  type FrozenEvidence,
  type FrozenPhase,
} from "../remote/format2/frozen-evidence.ts";
import { frozenSigner } from "../remote/format2/frozen-signer.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { frame } from "../remote/format2/recording.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openTestCountKey } from "../remote/format2/test-count-key.ts";
import { prepareSignerRecorder, writer } from "./count-signer-recorder.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-frozen-evidence-"));
const path = (name: string) => join(dir, name);
const resources = new Set<{ close(): void }>();
function keep<T extends { close(): void }>(resource: T) {
  resources.add(resource);
  return resource;
}
function readRows() {
  const db = new DatabaseSync(path("primary"), { readOnly: true });
  try {
    const rows = emptyClosePrimary();
    const read = db.prepare("SELECT request,response FROM journal WHERE stage=?");
    for (const stage of closeStages) {
      const row = read.get(stage);
      if (!row) continue;
      const request = row["request"],
        response = row["response"];
      assert(request instanceof Uint8Array && response instanceof Uint8Array);
      rows[stage] = { request: Buffer.from(request), response: Buffer.from(response) };
    }
    return rows;
  } finally {
    db.close();
  }
}

try {
  const { session, pins, keyDigest } = await prepareSignerRecorder(
    dir,
    (scope, initial, binding) =>
      openRecordingStore(path("primary"), scope, initial, undefined, binding),
    "external",
    3,
  );
  const recorder = keep(await session(true));
  const { binding, ledger } = recorder;
  const authority = keep(openSqliteCustody(path("authority"), pins));
  const pin = authority.closeBinding();
  assert(pin?.acknowledged);
  function provision(name: string) {
    const checkpoint = keep(openCountSignerCheckpoint(path(name + "-checkpoint"), true));
    const store = keep(openCountSignerStore(path(name), checkpoint, binding, writer));
    const anchor = checkpoint.snapshot();
    assert(anchor);
    const key = openTestCountKey(path("count-key"));
    const signer = makeTestCountSigner(store, key, authorizeCount(authority, ledger));
    return {
      identity: anchor.identity,
      admin: frozenSigner(store, anchor.identity),
      sign: signer.writer(writer, 0),
      observe: signer.observer(writer, 0),
    };
  }
  const original = provision("signer");
  // An independent signer instance with the same key can retain a different
  // genuine signature over the same first statement.
  const rival = provision("rival");
  let alternate: Buffer | undefined;
  await assert.rejects(
    recorder.tally({
      keyDigest,
      observe: original.observe,
      async sign(command) {
        if (command.index === 2) throw Error("paused");
        if (command.index === 0) {
          const row = await rival.sign(command);
          alternate = Buffer.concat([frame(row.entry), frame(row.body)]);
        }
        return original.sign(command);
      },
    }),
    { message: "paused" },
  );
  for (const item of [recorder, authority]) {
    item.close();
    resources.delete(item);
  }

  const destination = "sv_next";
  const primaryIdentity = "ab".repeat(32);
  const scope = {
    binding,
    source: writer,
    destination,
    primaryIdentity,
    signerIdentity: original.identity,
  };
  const admin = frozenCountCustody(
    path("authority"),
    path("ledger"),
    pin.binding,
    writer,
    destination,
  );
  const retained = await readRetainedSnapshot(path("prefix"), pins);
  let primary = {
    ...pin.binding,
    source: writer,
    destination,
    identity: primaryIdentity,
    digest: "cd".repeat(32),
    writer,
    slots: 0,
    history: Buffer.from(retained.history),
    high: null,
    rows: readRows(),
  };
  const start = { ...admin.snapshot(scope), signer: original.admin.snapshot(), primary, retained };
  const digest = await verifyFrozenEvidence(scope, start);
  const mismatch = { message: "custody-mismatch" };
  const refuse = (patch: Partial<FrozenEvidence>, message = "custody-mismatch") =>
    assert.throws(() => frozenEvidenceDigest(scope, { ...start, ...patch }), { message });
  refuse({ retained: { ...retained, high: 1 } });
  // Agreement on a spurious clock still contradicts this signed manual election.
  await assert.rejects(
    verifyFrozenEvidence(scope, {
      ...start,
      retained: { ...retained, high: 1 },
      primary: { ...primary, high: 1 },
    }),
    mismatch,
  );
  refuse({ primary: { ...primary, identity: "00".repeat(32) } });
  refuse({ primary: { ...primary, slots: 1 } });
  refuse({ primary: { ...primary, source: "sv_wrong" } });
  refuse({ primary: { ...primary, destination: "sv_wrong" } });
  refuse({ primary: { ...primary, rows: { ...primary.rows, guardians: null } } });
  refuse({ primary: { ...primary, writer: destination } });
  refuse({ custody: { ...start.custody, fenced: true } });
  refuse({ signer: rival.admin.snapshot() });
  const { anchor } = start.signer;
  refuse(
    { signer: { ...start.signer, anchor: { ...anchor, revision: anchor.revision - 1 } } },
    "count-signer-mismatch",
  );
  const [first, last] = start.ledger.countPrefix;
  assert(first && last && alternate && !first.equals(alternate));
  refuse({ ledger: { ...start.ledger, countPrefix: [alternate, last] } }, "count-signer-mismatch");
  assert.notEqual(
    frozenEvidenceDigest(scope, { ...start, primary: { ...primary, digest: "ef".repeat(32) } }),
    digest,
  );

  const check = (phase: FrozenPhase) => {
    const input = {
      ...admin.snapshot(scope),
      primary,
      retained,
      signer: original.admin.snapshot(),
    };
    assert.equal(frozenPhase(scope, input), phase);
    assert.equal(frozenEvidenceDigest(scope, input), digest);
    return input;
  };
  const approved = () => assert.equal(frozenEvidenceDigest(scope, start), digest);
  original.admin.fence(check("active").signer);
  original.admin.acknowledgeFence(check("draining").signer);
  admin.change(check("fenced"), "fence", approved, scope);
  admin.change(check("paused"), "rebind", approved, scope);
  check("rebound");
  primary = { ...primary, writer: destination };
  original.admin.promote(check("moved").signer, destination, approved);
  admin.change(check("promoted"), "activate", approved, scope);
  assert.equal(await verifyFrozenEvidence(scope, check("activated")), digest);
  console.log(
    "All eight frozen handoff phases preserved the exact signed two-row prefix and approval.",
  );
} finally {
  for (const item of [...resources].toReversed()) item.close();
  rmSync(dir, { recursive: true, force: true });
}
