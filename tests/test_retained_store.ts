// The primary and its independent copy can fail at different points. Use the
// signed West replacement and its next ballot, with a real SQLite primary.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPrefix, type PrefixStore } from "../remote/format2/prefix.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openRecordingStore, type Witness } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { readNote } from "./reference/log.ts";
import { setupTestElection } from "./setup-election.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { pin, election, view, prefixes, valid } = amendedFixture(fields);
const pins = { definition: pin, election };
const opening = item(prefixes, 3);
const replaced = item(prefixes, 4);
const [, body, credential] = item(view.replacements, 0);
const { submission } = draftFixture();
function witness(note: Buffer): Witness {
  return async (text) => {
    assert(text.equals(readNote(note).text));
    return note;
  };
}
const replacement = witness(item(fields, 47));
const ballot = witness(view.rules.note);
function unexpected(): never {
  throw Error("unexpected-signer");
}
const retired = { voting: unexpected, canvass: unexpected, count: unexpected, witness: unexpected };
const offline: Witness = async () => {
  throw Error("witness-offline");
};

async function interruptedRetention(dir: string) {
  const path = join(dir, "primary.sqlite");
  const backup = join(dir, "before-ballot.sqlite");
  const independent = join(dir, "retained.sqlite");
  const prefix = await openPrefix(independent, pins, opening);
  const first = withRetention(await openRecordingStore(path, pins, opening), pins, prefix);
  const before = await first.head();

  // Pause a second connection after it reads the primary but before it
  // compares that snapshot with the prefix. An intervening append is safe.
  const connection = await openRecordingStore(path, pins);
  const captured = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const reader = withRetention(
    {
      ...connection,
      async state() {
        const current = await connection.state();
        captured.resolve();
        await release.promise;
        return current;
      },
    },
    pins,
    prefix,
  );
  const reading = reader.head();
  await Promise.race([captured.promise, reading]);
  const change = await first.reissue(before, body, credential, replacement);
  release.resolve();
  const prior = await reading;
  assert(change.history.equals(replaced));
  assert(prior.history.equals(replaced));
  assert.deepEqual(await prefix.read(), prior);
  reader.close();
  first.close();
  // Back up a complete, closed primary. Its history is valid on its own.
  copyFileSync(path, backup);
  const primary = await openRecordingStore(path, pins);
  const failing: PrefixStore = {
    ...prefix,
    async retain(history) {
      if (history.equals(valid)) throw Error("retention-offline");
      return prefix.retain(history);
    },
  };
  const interrupted = withRetention(primary, pins, failing);
  try {
    await assert.rejects(interrupted.record(prior, submission, ballot), /retention-offline/);
    assert((await primary.head()).history.equals(valid));
    assert.deepEqual(await prefix.read(), prior);
  } finally {
    interrupted.close();
    prefix.close();
  }

  const retained = await openPrefix(independent, pins);
  const recovered = withRetention(await openRecordingStore(path, pins), pins, retained);
  try {
    // Retry the exact request with the old head and no signer. It must
    // retain the committed history before returning the original receipt.
    const receipt = await recovered.record(prior, submission, unexpected);
    assert.equal(receipt.position, prior.size);
    assert(receipt.history.equals(valid));
    const final = await retained.read();
    assert.deepEqual(final, { size: prior.size + 1, root: receipt.root, history: valid });
    assert.deepEqual(await recovered.reissue(before, body, credential, unexpected), change);
    assert.deepEqual(await retained.read(), final);
    assert.deepEqual(await recovered.freeze(final), final);
    assert.deepEqual(await retained.state(), { ...final, frozen: true });
    assert.deepEqual(await recovered.record(prior, submission, unexpected), receipt);
    assert.deepEqual(await recovered.reissue(before, body, credential, unexpected), change);
    assert.deepEqual(await recovered.recoverPoll(opening, body, credential, unexpected), {
      head: final,
      frozen: true,
      replacement: { before, result: change },
    });
  } finally {
    recovered.close();
  }

  // Restore the old primary, including its slots and freeze state. The
  // independent copy is now the only evidence of the missing ballot.
  copyFileSync(backup, path);
  const restored = await openRecordingStore(path, pins);
  assert.deepEqual(await restored.head(), prior);
  const guarded = withRetention(restored, pins, retained);
  try {
    const rollback = /stale-prefix|log\.consistency/;
    await assert.rejects(guarded.head(), rollback);
    await assert.rejects(guarded.record(prior, submission, unexpected), rollback);
    await assert.rejects(guarded.recoverPoll(opening, body, credential, unexpected), rollback);
    await assert.rejects(guarded.freeze(prior), rollback);
    assert((await retained.read()).history.equals(valid));
    assert.equal(await restored.resume(unexpected), undefined);
  } finally {
    guarded.close();
    retained.close();
  }
}

async function refusedRestart(dir: string) {
  const primary = await openRecordingStore(join(dir, "restart.sqlite"), pins, opening);
  const prefix = await openPrefix(join(dir, "restart-prefix.sqlite"), pins, opening);
  const store = withRetention(primary, pins, prefix);
  try {
    const before = await primary.state();
    await primary.reissue(before, body, credential, replacement);
    const latest = await primary.head();
    await primary.freeze(latest);
    await assert.rejects(
      store.recoverPoll(opening, body, credential, unexpected, before),
      /stale-head/,
    );
    await assert.rejects(
      store.recoverPoll(replaced, body, credential, unexpected),
      /wrong-opening/,
    );
    await assert.rejects(
      store.recoverPoll(opening, body.subarray(1), credential, unexpected),
      /unexpected-replacement/,
    );
    assert.deepEqual(await prefix.state(), before);
    assert.equal((await store.recoverPoll(opening, body, credential, unexpected)).frozen, true);
    assert.deepEqual(await prefix.state(), { ...latest, frozen: true });
  } finally {
    store.close();
    prefix.close();
  }
}

async function pendingSlots(dir: string) {
  const path = join(dir, "pending.sqlite");
  const independent = join(dir, "pending-prefix.sqlite");
  const prefix = await openPrefix(independent, pins, opening);
  const first = withRetention(await openRecordingStore(path, pins, opening), pins, prefix);
  const before = await first.head();
  try {
    await assert.rejects(first.reissue(before, body, credential, offline), /witness-offline/);
    assert.deepEqual(await prefix.read(), before);
  } finally {
    first.close();
  }
  const store = withRetention(await openRecordingStore(path, pins), pins, prefix);
  try {
    const state = await store.recoverPoll(opening, body, credential, replacement);
    assert.equal(state.frozen, false);
    assert(state.replacement?.result.history.equals(replaced));
    assert.deepEqual(await prefix.read(), state.head);
    await assert.rejects(store.record(state.head, submission, offline), /witness-offline/);
    await assert.rejects(store.freeze(state.head), /recording-pending/);
    const resumed = await store.resume(ballot);
    assert(resumed?.history.equals(valid));
    assert((await prefix.read()).history.equals(valid));
    assert.equal(await store.resume(unexpected), undefined);
  } finally {
    store.close();
    prefix.close();
  }
}

async function lostPrefix(dir: string) {
  const path = join(dir, "lost-prefix.sqlite");
  const independent = join(dir, "missing.sqlite");
  const prefix = await openPrefix(independent, pins, opening);
  const primary = await openRecordingStore(path, pins, opening);
  // Remove the prefix between the preflight check and the call to the
  // signer. The primary can reserve the slot, but must not obtain a note.
  const store = withRetention(
    {
      ...primary,
      reissue(...args) {
        unlinkSync(independent);
        return primary.reissue(...args);
      },
    },
    pins,
    prefix,
  );
  try {
    const before = await store.head();
    const missing = { code: "ENOENT" };
    await assert.rejects(store.reissue(before, body, credential, unexpected), missing);
    await assert.rejects(store.resume(unexpected), missing);
    await assert.rejects(store.recoverPoll(opening, body, credential, unexpected), missing);
    await assert.rejects(store.freeze(before), missing);
    await assert.rejects(store.finalize(before, retired, "rehearsal"), missing);
    assert.deepEqual(await primary.head(), before);
    await assert.rejects(primary.freeze(before), /recording-pending/);
  } finally {
    store.close();
    prefix.close();
  }
}

async function lostFreeze(dir: string) {
  const path = join(dir, "freeze-primary.sqlite");
  const backup = join(dir, "before-freeze.sqlite");
  const primary = await openRecordingStore(path, pins, opening);
  const head = await primary.head();
  primary.close();
  copyFileSync(path, backup);
  // Simulate a crash between the primary commit and the separate marker.
  const writer = await openRecordingStore(path, pins);
  await writer.freeze(head);
  writer.close();
  const frozen = { ...head, frozen: true };
  for (const method of ["head", "recoverPoll", "freeze"]) {
    const prefix = await openPrefix(join(dir, method + ".sqlite"), pins, opening);
    const store = withRetention(await openRecordingStore(path, pins), pins, prefix);
    try {
      assert.deepEqual(await prefix.state(), { ...head, frozen: false });
      if (method === "head") assert.deepEqual(await store.head(), head);
      else if (method === "freeze") assert.deepEqual(await store.freeze(head), head);
      else
        assert.deepEqual(await store.recoverPoll(opening, body, credential, unexpected), {
          head,
          frozen: true,
        });
      assert.deepEqual(await prefix.state(), frozen);
    } finally {
      store.close();
      prefix.close();
    }
  }

  // The original pre-freeze backup has exactly the right witnessed bytes.
  // Do not let the primary silently unfreeze, even without a supervisor.
  const retained = await openPrefix(join(dir, "head.sqlite"), pins);
  const restored = await openRecordingStore(backup, pins);
  const guard = withRetention(restored, pins, retained);
  try {
    const active = { ...head, frozen: false };
    assert.deepEqual(await restored.state(), active);
    const stale = /stale-prefix/;
    await assert.rejects(guard.head(), stale);
    await assert.rejects(guard.state(), stale);
    await assert.rejects(guard.reissue(head, body, credential, unexpected), stale);
    await assert.rejects(guard.freeze(head), stale);
    await assert.rejects(guard.finalize(head, retired, "rehearsal"), stale);
    assert.deepEqual(await restored.state(), active);
    assert.equal(await restored.resume(unexpected), undefined);

    // Even an otherwise resumable pending slot must not reach a witness.
    await assert.rejects(restored.reissue(head, body, credential, offline), /witness-offline/);
    await assert.rejects(guard.resume(unexpected), stale);
    await assert.rejects(guard.recoverPoll(opening, body, credential, unexpected), stale);
    assert.deepEqual(await retained.state(), frozen);
    assert.deepEqual(await restored.state(), active);
  } finally {
    guard.close();
    retained.close();
  }
}

async function interruptedClose(dir: string) {
  const { pins: scope, history, operators } = await setupTestElection();
  const path = join(dir, "close.sqlite");
  const marker = join(dir, "close-prefix.sqlite");
  const primary = await openRecordingStore(path, scope, history);
  const prefix = await openPrefix(marker, scope, history);
  const head = await primary.head();
  const frozen = { ...head, frozen: true };
  try {
    // No separate freeze call. Direct finalization must retain the marker
    // before the first signer, even when the primary is already frozen.
    for (const committed of [false, true]) {
      const interrupted = withRetention(primary, scope, {
        ...prefix,
        async freeze(expected) {
          assert.deepEqual(await primary.state(), frozen);
          if (committed) await prefix.freeze(expected);
          throw Error("lost-freeze-reply");
        },
      });
      await assert.rejects(interrupted.finalize(head, retired, "rehearsal"), /lost-freeze-reply/);
      assert.deepEqual(await prefix.state(), { ...head, frozen: committed });
    }
  } finally {
    primary.close();
    prefix.close();
  }
  const saved = await openPrefix(marker, scope);
  const resumed = withRetention(await openRecordingStore(path, scope), scope, saved);
  try {
    assert.deepEqual(await saved.state(), frozen);
    const result = await resumed.finalize(head, operators, "rehearsal");
    assert.deepEqual(await resumed.finalize(head, retired, "rehearsal"), result);
    assert.deepEqual(await resumed.state(), frozen);
  } finally {
    resumed.close();
    saved.close();
  }
}

const dir = mkdtempSync(join(tmpdir(), "sv2-retained-"));
try {
  await interruptedRetention(dir);
  await refusedRestart(dir);
  await pendingSlots(dir);
  await lostPrefix(dir);
  await lostFreeze(dir);
  await interruptedClose(dir);
  console.log(
    "Retained histories and freezes survived interrupted writes, retries and primary rollback.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
