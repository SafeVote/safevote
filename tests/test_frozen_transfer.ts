// Focus on the interval between two durable writes, approval and rebind.
// Use a real stopped count and decision file. Only the PostgreSQL owner
// snapshot is simulated, and no case here should reach the primary move.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeStages, emptyClosePrimary } from "../remote/format2/close-custody.ts";
import { authorizeCount } from "../remote/format2/count-signer-adapter.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import { makeTestCountSigner } from "../remote/format2/count-signer.ts";
import { frozenCountCustody } from "../remote/format2/frozen-count-custody.ts";
import { openFrozenDecision } from "../remote/format2/frozen-decision.ts";
import { frozenSigner } from "../remote/format2/frozen-signer.ts";
import { transferFrozenCount, type FrozenPorts } from "../remote/format2/frozen-transfer.ts";
import { readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openTestCountKey } from "../remote/format2/test-count-key.ts";
import { prepareSignerRecorder, writer as source } from "./count-signer-recorder.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-frozen-transfer-"));
const path = (name: string) => join(dir, name);
const destination = "sv_next";
const resources = new Set<{ close(): void }>();
function keep<T extends { close(): void }>(resource: T) {
  resources.add(resource);
  return resource;
}

try {
  const { session, keyDigest, pins } = await prepareSignerRecorder(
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
  const checkpoint = keep(openCountSignerCheckpoint(path("checkpoint"), true));
  const store = keep(openCountSignerStore(path("signer"), checkpoint, binding, source));
  const anchor = checkpoint.snapshot();
  assert(anchor);
  const key = openTestCountKey(path("count-key"));
  const client = makeTestCountSigner(store, key, authorizeCount(authority, ledger));
  const sign = client.writer(source, 0);
  await assert.rejects(
    recorder.tally({
      keyDigest,
      observe: client.observer(source, 0),
      async sign(command) {
        if (command.index === 2) throw Error("paused");
        return sign(command);
      },
    }),
    { message: "paused" },
  );
  for (const item of [recorder, authority]) {
    item.close();
    resources.delete(item);
  }

  const primaryIdentity = "ab".repeat(32);
  const scope = { binding, source, destination, primaryIdentity, signerIdentity: anchor.identity };
  const custody = frozenCountCustody(
    path("authority"),
    path("ledger"),
    pin.binding,
    source,
    destination,
  );
  const signer = frozenSigner(store, anchor.identity);
  const retained = () => readRetainedSnapshot(path("prefix"), pins);
  const { history, high } = await retained();
  const rows = emptyClosePrimary();
  const initial = custody.snapshot(scope);
  for (const stage of closeStages) {
    const slot = initial.ledger[stage];
    if (slot?.response) rows[stage] = { request: slot.request, response: slot.response };
  }
  const primary = {
    ...pin.binding,
    source,
    destination,
    identity: primaryIdentity,
    digest: "cd".repeat(32),
    writer: source,
    slots: 0,
    history,
    high,
    rows,
  };
  signer.acknowledgeFence(signer.fence(signer.snapshot()));
  custody.change(initial, "fence", () => undefined, scope);
  const paused = custody.snapshot(scope);
  const fenced = signer.snapshot();
  const mismatch = { message: "custody-mismatch" };
  const allReads = new Set(["primary", "retained", "custody", "signer"]);

  // Independent trials start from the same stopped A/0. In the first, the
  // owner reports a different storage commitment as soon as approval lands.
  // In the second, the supervisor loses the reply and reopens the decision.
  for (const trial of ["changed", "lost"]) {
    const file = path(trial);
    let decision = keep(openFrozenDecision(file, true));
    const reads = new Set<string>();
    let changed = false;
    const ports: FrozenPorts = {
      primary: {
        async read() {
          reads.add("primary");
          return changed ? { ...primary, digest: "ef".repeat(32) } : primary;
        },
        async move() {
          assert.fail("unexpected primary move");
        },
      },
      retained() {
        reads.add("retained");
        return retained();
      },
      signer: {
        ...signer,
        snapshot() {
          reads.add("signer");
          return signer.snapshot();
        },
      },
      custody: {
        ...custody,
        snapshot(expected) {
          reads.add("custody");
          return custody.snapshot(expected);
        },
        change(prior, action, check, expected) {
          assert.deepEqual(expected, scope);
          assert.equal(action, "rebind");
          assert(!changed, "rebind attempted despite changed evidence");
          assert.deepEqual(reads, allReads);
          assert.deepEqual(prior.custody, paused.custody);
          assert.deepEqual(prior.ledger, paused.ledger);
          check();
          throw Error("ready-to-rebind");
        },
      },
      decision: {
        read: () => decision.read(),
        authorize(digest) {
          const first = decision.read() === null;
          decision.authorize(digest);
          reads.clear();
          if (!first) return;
          if (trial === "lost") throw Error("lost-approval");
          changed = true;
        },
      },
    };
    await assert.rejects(
      transferFrozenCount(scope, ports),
      trial === "lost" ? { message: "lost-approval" } : mismatch,
    );
    const approved = decision.read();
    assert(approved);
    assert.deepEqual(custody.snapshot(scope), paused);
    assert.deepEqual(signer.snapshot(), fenced);

    if (trial === "changed") {
      assert.deepEqual(reads, allReads);
      continue;
    }

    decision.close();
    resources.delete(decision);
    decision = keep(openFrozenDecision(file));
    assert.equal(decision.read(), approved);
    changed = true;
    await assert.rejects(transferFrozenCount(scope, ports), mismatch);
    assert.deepEqual(custody.snapshot(scope), paused);
    assert.deepEqual(signer.snapshot(), fenced);
    changed = false;
    reads.clear();
    await assert.rejects(transferFrozenCount(scope, ports), { message: "ready-to-rebind" });
    assert.equal(decision.read(), approved);
  }
  console.log(
    "The frozen supervisor rechecked every stopped copy between approval and ledger rebind.",
  );
} finally {
  for (const item of [...resources].toReversed()) item.close();
  rmSync(dir, { recursive: true, force: true });
}
