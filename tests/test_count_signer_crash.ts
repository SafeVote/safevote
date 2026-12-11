// SIGKILL a signer with real synthetic key material. Independent probes count
// key invocations and preserve the candidate signature solely as a test oracle.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { authorizeCount } from "../remote/format2/count-signer-adapter.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import {
  type CountAuthorization,
  type CountSignRequest,
  makeTestCountSigner,
} from "../remote/format2/count-signer.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { frame, operatorBytes, setupReport, type Pins } from "../remote/format2/recording.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openTestCountKey, provisionTestCountKey } from "../remote/format2/test-count-key.ts";
import { signerFixture, signerSession, writer } from "./count-signer-recorder.ts";
import { crash, killAtCommit, unexpected } from "./recorder-crash.ts";

function stop(phase: string): never {
  writeSync(1, phase);
  process.kill(process.pid, "SIGKILL");
  assert.fail("signer survived SIGKILL");
}
function probe(dir: string) {
  const key = openTestCountKey(join(dir, "count-key"));
  return {
    publicKey: key.publicKey,
    async sign(kind: string, message: Uint8Array, scope: string) {
      appendFileSync(join(dir, "calls"), "1", { flush: true });
      const sig = await key.sign(kind, message, scope);
      writeFileSync(join(dir, "signature"), sig, { flag: "wx", flush: true });
      return sig;
    },
  };
}
function counter(dir: string) {
  return existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "";
}
async function interrupt(dir: string, phase: string, pins: Pins) {
  const saving = phase === "beforeResultCheckpoint" || phase === "afterResultCheckpoint";
  assert(saving || ["afterGrant", "afterKey", "afterRetain", "beforeAppend"].includes(phase));
  const key = probe(dir);
  const authority = openSqliteCustody(join(dir, "authority"), pins);
  const ledger = openSqliteCloseCustody(join(dir, "ledger"), pins, authority);
  const pin = authority.closeBinding();
  const slot = ledger.snapshot().counts;
  assert(pin?.acknowledged && slot && !slot.response);
  const approved = pin.binding;
  const first: CountSignRequest = {
    binding: {
      pins,
      head: approved.head,
      closeId: approved.id,
      reservationId: approved.reservationId,
      historyDigest: approved.historyDigest,
      keyDigest: createHash("sha256").update(key.publicKey).digest("hex"),
    },
    request: slot.request,
    index: 0,
    prior: [],
    statement: readFileSync(join(dir, "statement")),
  };
  if (saving || phase === "beforeAppend") {
    const service = signerSession(dir, first, key);
    const prefix = await openPrefix(join(dir, "prefix"), pins);
    const raw = await openRecordingStore(join(dir, "primary"), pins, undefined, unexpected, {
      writer,
      authority,
    });
    const store = withRetention(raw, pins, prefix);
    assert(store.prepareTally);
    killAtCommit(phase, (db) => {
      if (saving) {
        // Revision 1 observes the empty prefix, 2 grants the key operation,
        // and 3 pins the verified result while the signer write is uncommitted.
        if (db.location() !== join(dir, "checkpoint")) return undefined;
        if (!db.prepare("SELECT 1 FROM checkpoint WHERE revision=3").get()) return undefined;
        return phase === "beforeResultCheckpoint" ? "before" : "after";
      }
      // The key holder has committed and returned its winner. Kill the caller
      // with that exact row inserted in the ledger, just before SQLite COMMIT.
      if (db.location() !== join(dir, "ledger")) return undefined;
      const pair = db.prepare("SELECT pair FROM count_prefix WHERE ordinal=0").get()?.["pair"];
      if (!pair) return undefined;
      assert(pair instanceof Uint8Array);
      writeFileSync(join(dir, "uncommitted"), pair, { flag: "wx", flush: true });
      return "before";
    });
    await store.prepareTally(approved.head, ledger, "rehearsal", {
      voting: unexpected,
      canvass: unexpected,
      witness: unexpected,
      countSigner: {
        keyDigest: first.binding.keyDigest,
        sign: service.signer.writer(writer, 0),
        observe: service.signer.observer(writer, 0),
      },
    });
    assert.fail("recorder survived the first ledger append");
  }
  ledger.close();
  authority.close();
  const child = signerSession(dir, first, key, { [phase]: () => stop(phase) });
  await child.dispatch(first);
  assert.fail("signer returned without reaching requested boundary");
}
function checkInterruptedSave(dir: string, first: CountSignRequest, advanced: boolean) {
  const { binding } = first;
  const authority = openSqliteCustody(join(dir, "authority"), binding.pins);
  const ledger = openSqliteCloseCustody(join(dir, "ledger"), binding.pins, authority);
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"));
  const path = join(dir, "signer");
  // Let SQLite roll back the interrupted signer transaction before inspection.
  const local = new DatabaseSync(path);
  try {
    const row = local.prepare("SELECT revision, length(pairs) AS bytes FROM signer").get();
    assert.equal(row?.["revision"], 2);
    assert.equal(row["bytes"], 0);
    const prior = ledger.snapshot();
    assert.equal(prior.serial, 16);
    assert.deepEqual(prior.counts?.request, first.request);
    assert.equal(prior.counts?.response, null);
    assert.deepEqual(prior.countPrefix, []);
    const anchor = checkpoint.snapshot();
    assert.equal(anchor?.revision, advanced ? 3 : 2);
    if (advanced) {
      // The checkpoint knows the winning digest, but cannot recover its bytes.
      assert.throws(() => openCountSignerStore(path, checkpoint, binding), {
        message: "count-signer-mismatch",
      });
      assert.deepEqual(checkpoint.snapshot(), anchor);
    }
  } finally {
    local.close();
    checkpoint.close();
    ledger.close();
    authority.close();
  }
}
async function crashed(dir: string, first: CountSignRequest, phase: string) {
  crash(import.meta.url, dir, first.binding.pins, phase);
  const calls = phase === "afterGrant" ? "" : "1";
  assert.equal(counter(dir), calls);
  if (phase === "beforeResultCheckpoint" || phase === "afterResultCheckpoint") {
    const advanced = phase === "afterResultCheckpoint";
    checkInterruptedSave(dir, first, advanced);
    if (advanced) return;
  }
  const resumed = signerSession(dir, first, probe(dir));
  try {
    if (phase === "afterRetain") {
      const { entry, body } = await resumed.dispatch(first);
      const saved = readFileSync(join(dir, "signature"));
      const row = await setupReport(
        first.binding.pins,
        "attach-record",
        Buffer.concat([frame(first.statement), frame(saved)]),
      );
      assert.deepEqual(entry, operatorBytes(row["entry"], 65535));
      assert.deepEqual(body, operatorBytes(row["body"], 1 << 20));
    } else {
      await assert.rejects(resumed.dispatch(first), { message: "count-signer-unresolved" });
      resumed.signer.fence(writer, 0);
      assert.throws(() => resumed.signer.acknowledgeFence(writer, 0), {
        message: "count-signer-unresolved",
      });
      assert.throws(() => resumed.signer.promote(writer, 0, "sv_successor"));
    }
    assert.equal(counter(dir), calls);
  } finally {
    resumed.close();
  }
}
async function interruptedAppend(dir: string, fixture: Awaited<ReturnType<typeof signerFixture>>) {
  const { first, pins, keyDigest, session } = fixture;
  crash(import.meta.url, dir, pins, "beforeAppend");
  assert.equal(counter(dir), "1");
  const original = readFileSync(join(dir, "uncommitted"));
  const recorder = await session();
  const key = openTestCountKey(join(dir, "count-key"));
  let calls = 0;
  const resumed = signerSession(dir, first, {
    publicKey: key.publicKey,
    sign(kind, message, scope) {
      calls++;
      return key.sign(kind, message, scope);
    },
  });
  try {
    const prior = recorder.ledger.snapshot();
    assert.equal(prior.serial, 16);
    assert.deepEqual(prior.countPrefix, []);
    assert.equal(prior.counts?.response, null);
    const pairs: Buffer[] = [];
    const result = await recorder.tally({
      keyDigest,
      observe: resumed.signer.observer(writer, 0),
      async sign(command) {
        assert.equal(command.index, pairs.length);
        assert.deepEqual(command.prior, pairs);
        if (!command.index) assert.deepEqual(command, first);
        const row = await resumed.dispatch(command);
        const pair = Buffer.concat([frame(row.entry), frame(row.body)]);
        if (!command.index) {
          assert.equal(calls, 0);
          assert.deepEqual(pair, original);
        }
        pairs.push(pair);
        return row;
      },
    });
    assert(result.tally.length);
    assert.equal(pairs.length, 2);
    assert.equal(calls, 1);
    const complete = recorder.ledger.snapshot();
    assert.equal(complete.serial, 21);
    assert.deepEqual(complete.counts?.response, Buffer.concat(pairs));
  } finally {
    resumed.close();
    recorder.close();
  }
}
async function fences(dir: string, first: CountSignRequest) {
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"));
  const store = openCountSignerStore(join(dir, "signer"), checkpoint, first.binding);
  const admitted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const successor = "sv_successor";
  let promoted = false;
  // This seam models an independently authenticated successor. The live
  // recorder's frozen reservation authority has its own handoff policy.
  const authority = openSqliteCustody(join(dir, "authority"), first.binding.pins);
  const ledger = openSqliteCloseCustody(join(dir, "ledger"), first.binding.pins, authority);
  const evidence = authorizeCount(authority, ledger);
  const authorized: CountAuthorization = Object.assign(
    (
      binding: CountSignRequest["binding"],
      caller: string,
      generation: number,
      command: CountSignRequest,
    ) => {
      assert.deepEqual(binding, first.binding);
      assert.deepEqual(command, first);
      assert.equal(caller, promoted ? successor : writer);
      assert.equal(generation, Number(promoted));
    },
    {
      observe: evidence.observe.bind(evidence),
      approve: evidence.approve.bind(evidence),
      verifyPair: evidence.verifyPair.bind(evidence),
    },
  );
  const core = makeTestCountSigner(store, probe(dir), authorized, {
    async afterGrant() {
      admitted.resolve();
      await release.promise;
    },
    authorizePromotion(binding, old, generation, next, state) {
      assert.deepEqual(binding, first.binding);
      assert.equal(old, writer);
      assert.equal(generation, 0);
      assert.equal(next, successor);
      assert.equal(state.slots.length, 1);
      assert(state.slots[0]?.pair);
    },
  });
  try {
    const old = core.writer(writer, 0);
    const inflight = old(first);
    await admitted.promise;
    assert.equal(counter(dir), "");
    core.fence(writer, 0);
    assert.throws(() => core.acknowledgeFence(writer, 0), { message: "count-signer-unresolved" });
    await assert.rejects(old(first), { message: "count-signer-mismatch" });
    assert.equal(counter(dir), "");
    release.resolve();
    await assert.rejects(inflight, { message: "count-signer-mismatch" });
    assert.equal(counter(dir), "1");
    core.acknowledgeFence(writer, 0);
    core.promote(writer, 0, successor);
    promoted = true;
    await assert.rejects(old(first), { message: "count-signer-mismatch" });
    await assert.rejects(core.writer(successor, 0)(first), { message: "count-signer-mismatch" });
    const resumed = await core.writer(successor, 1)(first);
    const row = await setupReport(
      first.binding.pins,
      "attach-record",
      Buffer.concat([frame(first.statement), frame(readFileSync(join(dir, "signature")))]),
    );
    assert.deepEqual(resumed.entry, operatorBytes(row["entry"], 65535));
    assert.deepEqual(resumed.body, operatorBytes(row["body"], 1 << 20));
    assert.equal(counter(dir), "1");
  } finally {
    store.close();
    checkpoint.close();
    ledger.close();
    authority.close();
  }
}

async function badSignature(dir: string, first: CountSignRequest, wrongKey: boolean) {
  const path = join(dir, wrongKey ? "different-key" : "count-key");
  if (wrongKey) provisionTestCountKey(path);
  const key = openTestCountKey(path);
  const enrolled = openTestCountKey(join(dir, "count-key"));
  let calls = 0;
  const service = signerSession(
    dir,
    first,
    {
      publicKey: enrolled.publicKey,
      async sign(kind, message, scope) {
        calls++;
        const bytes = Buffer.from(await key.sign(kind, message, scope));
        if (!wrongKey) bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
        return bytes;
      },
    },
    undefined,
    true,
  );
  try {
    await assert.rejects(service.dispatch(first));
    assert.equal(calls, 1);
    await assert.rejects(service.dispatch(first), { message: "count-signer-unresolved" });
    assert.equal(calls, 1);
  } finally {
    service.close();
  }
}
async function run() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sv-signer-crash-")));
  const base = mkdtempSync(join(root, "initial-"));
  try {
    const fixture = await signerFixture(base, (pins, initial, binding) =>
      openRecordingStore(join(base, "primary"), pins, initial, undefined, binding),
    );
    const { first } = fixture;
    writeFileSync(join(base, "statement"), first.statement);
    for (const kind of ["corrupt-signature", "wrong-key"]) {
      const dir = join(root, kind);
      cpSync(base, dir, { recursive: true });
      await badSignature(dir, first, kind === "wrong-key");
    }
    const fresh = signerSession(base, first, probe(base), undefined, true);
    fresh.close();
    for (const phase of [
      "afterGrant",
      "afterKey",
      "beforeResultCheckpoint",
      "afterResultCheckpoint",
      "afterRetain",
      "fences",
    ]) {
      const dir = join(root, phase);
      // Each scenario begins at the same independently provisioned state.
      cpSync(base, dir, { recursive: true, preserveTimestamps: true });
      if (phase === "fences") await fences(dir, first);
      else await crashed(dir, first, phase);
    }
    await interruptedAppend(base, fixture);
    console.log(
      "Five signer process deaths distinguished unresolved key use, a checkpoint ahead of storage and a retained signature. A killed recorder recovered the exact first row and signed only the second. A draining fence waited for the winner and its authenticated successor reused it.",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const [, , dir, definition, election, phase] = process.argv;
if (dir && definition && election && phase) await interrupt(dir, phase, { definition, election });
else await run();
