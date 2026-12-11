// Run only on the disposable cluster created by deploy/test-postgres.sh.
// Each supervisor attempt loses one reply after a real commit. Neither
// recorder has a handle to the signer key, checkpoint or transfer decision.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../../remote/format2/count-signer-store.ts";
import type { CountSignerBinding, CountSignRequest } from "../../remote/format2/count-signer.ts";
import { frozenCountCustody } from "../../remote/format2/frozen-count-custody.ts";
import { openFrozenDecision } from "../../remote/format2/frozen-decision.ts";
import type { FrozenScope } from "../../remote/format2/frozen-evidence.ts";
import { frozenSigner } from "../../remote/format2/frozen-signer.ts";
import { transferFrozenCount, type FrozenPorts } from "../../remote/format2/frozen-transfer.ts";
import { readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { frame } from "../../remote/format2/recording.ts";
import { startTestCountSignerEndpoint } from "../../remote/format2/test-count-endpoint.ts";
import {
  prepareSignerRecorder,
  writeSignerConfig,
  writer,
} from "../../tests/count-signer-recorder.ts";
import { fieldsOf, parse } from "../../tests/helpers.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { frozenPrimary } from "./transfer.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const dir = mkdtempSync(join(socket, "handoff-"));
const owner = connect("sv_owner");
const destination = "sv_successor";
const other = "sv_alternative";
const source = connect(writer);
const target = connect(destination);
const ledger = join(dir, "ledger");
const prefix = join(dir, "prefix");
const decisionPath = join(dir, "decision");

function openSigner(binding: CountSignerBinding, create = false, directory = dir) {
  const checkpoint = openCountSignerCheckpoint(join(directory, "checkpoint"), create);
  const store = openCountSignerStore(
    join(directory, "signer"),
    checkpoint,
    binding,
    create ? writer : undefined,
  );
  const anchor = checkpoint.snapshot();
  assert(anchor);
  return {
    signer: frozenSigner(store, anchor.identity),
    close() {
      store.close();
      checkpoint.close();
    },
  };
}

function snapshot(binding: CountSignerBinding, create = false, directory = dir) {
  const handle = openSigner(binding, create, directory);
  try {
    return handle.signer.snapshot();
  } finally {
    handle.close();
  }
}

function custodyFor({ binding, source: from, destination: to }: FrozenScope, directory = dir) {
  const { pins, head, reservationId, historyDigest, closeId: id } = binding;
  return frozenCountCustody(
    join(directory, "authority"),
    join(directory, "ledger"),
    { pins, head, reservationId, historyDigest, id },
    from,
    to,
  );
}

// Reopen every independent store. Unexpected writes fail before mutation,
// including on the final, read-only replay after activation.
async function attempt(
  scope: FrozenScope,
  interrupt?: string,
  configured: { custody?: string; primary?: string } = {},
) {
  const { binding, destination: next } = scope;
  const { pins } = binding;
  const custody = custodyFor({ ...scope, destination: configured.custody ?? next });
  const primary = frozenPrimary(owner, writer, configured.primary ?? next, pins);
  const decision = openFrozenDecision(decisionPath);
  const handle = openSigner(binding);
  const { signer } = handle;
  function commit(step: string, operation: () => void): never {
    assert.equal(step, interrupt, "unexpected handoff mutation");
    operation();
    throw Error("lost-" + step);
  }
  const ports: FrozenPorts = {
    retained: () => readRetainedSnapshot(prefix, pins),
    custody: {
      snapshot: (expected) => custody.snapshot(expected),
      change: (prior, action, check, expected) =>
        commit(action, () => custody.change(prior, action, check, expected)),
    },
    signer: {
      snapshot: () => signer.snapshot(),
      fence: (prior) => commit("drain", () => signer.fence(prior)),
      acknowledgeFence: (prior) => commit("confirm", () => signer.acknowledgeFence(prior)),
      promote: (prior, to, check) => commit("promote", () => signer.promote(prior, to, check)),
    },
    decision: {
      read: () => decision.read(),
      authorize(digest) {
        if (decision.read() !== null) return decision.authorize(digest);
        commit("authorize", () => decision.authorize(digest));
      },
    },
    primary: {
      read: () => primary.read(),
      async move(expected, check) {
        assert.equal(interrupt, "move");
        await primary.move(expected, check);
        throw Error("lost-move");
      },
    },
  };
  try {
    await transferFrozenCount(scope, ports);
  } finally {
    handle.close();
    decision.close();
  }
}

async function lose(scope: FrozenScope, step: string) {
  await assert.rejects(attempt(scope, step), { message: "lost-" + step });
}

// B and C are both legitimate, empty PostgreSQL logins pointing at the same
// stopped A. Neither port may silently choose C for an A-to-B authorization.
async function refuseMisdirectedPorts(scope: FrozenScope) {
  const { binding, source: from, destination: to } = scope;
  const { pins } = binding;
  const primary = frozenPrimary(owner, from, to, pins);
  const alternative = frozenPrimary(owner, from, other, pins);
  const mismatch = { message: "custody-mismatch" };
  async function copies() {
    const decision = openFrozenDecision(decisionPath);
    try {
      return {
        primary: await primary.read(),
        alternative: await alternative.read(),
        ...custodyFor(scope).snapshot(scope),
        retained: await readRetainedSnapshot(prefix, pins),
        signer: snapshot(binding),
        decision: decision.read(),
      };
    } finally {
      decision.close();
    }
  }
  const before = await copies();
  assert.equal(before.primary.writer, from);
  assert.equal(before.alternative.writer, from);
  assert.equal(before.signer.state.gate, "active");
  assert.equal(before.custody.fenced, false);
  assert.equal(before.decision, null);
  for (const configured of [
    { primary: other },
    { custody: other },
    { primary: other, custody: other },
  ]) {
    await assert.rejects(attempt(scope, undefined, configured), mismatch);
    assert.deepEqual(await copies(), before);
  }
  for (const pair of [{ source: other }, { destination: other }]) {
    await assert.rejects(
      primary.move({ ...before.primary, ...pair }, () => assert.fail("unexpected approval")),
      mismatch,
    );
    assert.deepEqual(await copies(), before);
  }
}

async function move(scope: FrozenScope) {
  const { binding } = scope;
  const mismatch = { message: "custody-mismatch" };
  await assert.rejects(frozenPrimary(source, writer, destination, binding.pins).read(), {
    message: "not-owner",
  });
  await refuseMisdirectedPorts(scope);
  // A newly provisioned signer for the same public key has no claim on the
  // original checkpoint. Its identity cannot stand in for the trusted one.
  const alternate = openSigner(binding, true, mkdtempSync(join(dir, "alternate-")));
  try {
    const signerIdentity = alternate.signer.snapshot().anchor.identity;
    assert.notEqual(signerIdentity, scope.signerIdentity);
    await assert.rejects(attempt({ ...scope, signerIdentity }), mismatch);
  } finally {
    alternate.close();
  }
  const initial = snapshot(binding);
  await lose(scope, "drain");
  const handle = openSigner(binding);
  try {
    assert.throws(() => handle.signer.acknowledgeFence(initial), {
      message: "count-signer-mismatch",
    });
  } finally {
    handle.close();
  }
  for (const step of ["confirm", "fence", "authorize"]) await lose(scope, step);
  // Even a fully provisioned alternative login cannot reuse this decision.
  await assert.rejects(attempt({ ...scope, destination: other }), mismatch);
  // This authentic earlier ledger has the same serial, head and pending
  // request but only the first row. Restore the stopped original afterwards.
  const saved = join(dir, "saved");
  renameSync(ledger, saved);
  copyFileSync(join(dir, "short"), ledger);
  // One row is a valid partial batch, but the signer acknowledged two.
  await assert.rejects(attempt(scope), { message: "count-signer-mismatch" });
  renameSync(saved, ledger);
  await lose(scope, "rebind");

  // Drop a real predecessor from the stopped primary, then restore it.
  const { definition, election } = binding.pins;
  const args = [writer, definition, election];
  const removed = await owner.query<{ request: Buffer; response: Buffer }>(
    "DELETE FROM sv_format2.journal WHERE tenant=$1 AND definition=$2 AND code=$3 AND stage='guardians' RETURNING request,response",
    args,
  );
  const guardian = removed.rows[0];
  assert(guardian);
  await assert.rejects(attempt(scope), mismatch);
  await owner.query(
    "INSERT INTO sv_format2.journal(tenant,definition,code,stage,request,response) VALUES($1,$2,$3,'guardians',$4,$5)",
    [...args, guardian.request, guardian.response],
  );
  await lose(scope, "move");
  const paused = openSigner(binding);
  try {
    const prior = paused.signer.snapshot();
    assert.throws(
      () =>
        paused.signer.promote(prior, destination, () => {
          throw Error("no-approval");
        }),
      { message: "no-approval" },
    );
    assert.deepEqual(paused.signer.snapshot(), prior);
  } finally {
    paused.close();
  }
  await lose(scope, "promote");
  await lose(scope, "activate");
  await attempt(scope);
  const active = snapshot(binding);
  assert.equal(active.state.writer, destination);
  assert.equal(active.state.generation, 1);
  assert.equal(active.anchor.identity, initial.anchor.identity);
  assert.equal(active.anchor.revision, initial.anchor.revision + 3);
  assert.deepEqual(active.state.slots, initial.state.slots);
  assert.deepEqual(active.state.ack, initial.state.ack);
  return active;
}

// Lose the reply to the populated primary commit. Check the actual
// predecessor bytes including the superseded vote, outside the adapter.
async function moveDistricts(scope: FrozenScope, directory: string) {
  const { binding } = scope;
  const { pins } = binding;
  const primary = frozenPrimary(owner, writer, destination, pins);
  const decisionFile = join(directory, "decision");
  const rows = async (tenant: string) => {
    const key = [tenant, pins.definition, pins.election];
    const where = " WHERE tenant=$1 AND definition=$2 AND code=$3";
    const history = await owner.query<{ size: number; root: string; history: Buffer }>(
      "SELECT size,root,history FROM sv_format2.history" + where + " ORDER BY size",
      key,
    );
    const slots = await owner.query<{
      position: number;
      payload: Buffer;
      credential: Buffer;
      note: Buffer;
    }>(
      "SELECT position,payload,credential,note FROM sv_format2.slots" +
        where +
        " ORDER BY position",
      key,
    );
    return { history: history.rows, slots: slots.rows };
  };
  const prior = await rows(writer);
  assert.deepEqual(
    prior.history.map((row) => row.size),
    [7, 8, 9, 10, 11],
  );
  assert.deepEqual(
    prior.slots.map((row) => [row.position, row.credential.length > 0]),
    [
      [7, false],
      [8, true],
      [9, false],
      [10, false],
    ],
  );
  const transfer = async (interrupt: boolean) => {
    const decision = openFrozenDecision(decisionFile);
    const handle = openSigner(binding, false, directory);
    try {
      await transferFrozenCount(scope, {
        signer: handle.signer,
        decision,
        custody: custodyFor(scope, directory),
        retained: () => readRetainedSnapshot(join(directory, "prefix"), pins),
        primary: {
          read: () => primary.read(),
          async move(expected, approve) {
            assert(interrupt, "repeated primary move");
            await primary.move(expected, approve);
            throw Error("lost-move");
          },
        },
      });
    } finally {
      handle.close();
      decision.close();
    }
  };
  await assert.rejects(transfer(true), { message: "lost-move" });
  assert.deepEqual(await rows(writer), { history: [], slots: [] });
  assert.deepEqual(await rows(destination), prior);
  await transfer(false);
  return snapshot(binding, false, directory);
}

async function exercise(districts: boolean) {
  const directory = districts ? mkdtempSync(join(dir, "districts-")) : dir;
  const prefixLength = districts ? 1 : 2;
  openFrozenDecision(join(directory, "decision"), true).close();
  const { pins, session, keyDigest } = await prepareSignerRecorder(
    directory,
    (trusted, opening, binding) =>
      openPostgresRecordingStore(
        binding.writer === writer ? source : target,
        trusted,
        opening,
        binding,
      ),
    districts ? "rehearsal" : "external",
    districts ? "districts" : 3,
  );
  const original = await session(true);
  const binding = original.binding;
  const identity = snapshot(binding, true, directory).anchor.identity;
  const config = writeSignerConfig(directory, binding);
  const first = startTestCountSignerEndpoint(config, keyDigest);
  const winners: Buffer[] = [];
  const requests: number[] = [];
  let queued: CountSignRequest | undefined;
  try {
    await assert.rejects(
      original.tally({
        keyDigest,
        async observe(update) {
          await first.client.observe(update);
          if (!districts && update.pairs.length === 1) {
            assert.equal(original.ledger.snapshot().serial, 16);
            copyFileSync(ledger, join(dir, "short"));
          }
        },
        async sign(command) {
          if (command.index === prefixLength) {
            queued = command;
            throw Error("paused-before-last");
          }
          requests.push(command.index);
          const row = await first.client.sign(command);
          winners.push(Buffer.concat([frame(row.entry), frame(row.body)]));
          return row;
        },
      }),
      { message: "paused-before-last" },
    );
    const stopped = original.ledger.snapshot();
    assert(queued);
    assert.equal(stopped.serial, 16);
    assert.deepEqual(stopped.counts?.request, queued.request);
    assert.deepEqual(stopped.countPrefix, winners);
    assert.deepEqual(queued.prior, winners);
  } finally {
    original.close();
    await first.close();
  }
  const before = snapshot(binding, false, directory);
  assert.deepEqual(
    before.state.slots.map((slot) => slot.pair),
    winners,
  );
  assert.deepEqual(requests, districts ? [0] : [0, 1]);
  const primary = frozenPrimary(owner, writer, destination, pins);
  const stopped = await primary.read();
  assert.equal(stopped.slots, districts ? 4 : 0);
  const scope = {
    binding,
    source: writer,
    destination,
    signerIdentity: identity,
    primaryIdentity: stopped.identity,
  };
  const active = districts ? await moveDistricts(scope, directory) : await move(scope);
  assert.deepEqual(await primary.read(), { ...stopped, writer: destination });
  await assert.rejects(
    source.query("SELECT * FROM sv_format2.lock_election($1,$2)", [pins.definition, pins.election]),
    { message: "writer-retired" },
  );
  const stale = startTestCountSignerEndpoint(config, keyDigest);
  try {
    await assert.rejects(stale.client.sign(queued), { message: "count-signer-refused" });
  } finally {
    await stale.close();
  }
  assert.deepEqual(snapshot(binding, false, directory), active);

  const successor = await session(false, destination);
  const second = startTestCountSignerEndpoint(
    writeSignerConfig(directory, binding, destination),
    keyDigest,
  );
  try {
    const result = await successor.tally({
      ...second.client,
      async sign(command) {
        assert.deepEqual(command, queued);
        requests.push(command.index);
        const row = await second.client.sign(command);
        winners.push(Buffer.concat([frame(row.entry), frame(row.body)]));
        return row;
      },
    });
    assert.deepEqual(requests, districts ? [0, 1] : [0, 1, 2]);
    const completed = successor.ledger.snapshot();
    assert.equal(completed.serial, 21);
    assert.deepEqual(completed.counts?.response, Buffer.concat(winners));
    const counts = await target.query<{ request: Buffer; response: Buffer }>(
      "SELECT request,response FROM sv_format2.journal WHERE definition=$1 AND code=$2 AND stage='counts'",
      [pins.definition, pins.election],
    );
    assert.deepEqual(counts.rows, [{ request: queued.request, response: Buffer.concat(winners) }]);
    const cached = await successor.tally({
      ...second.client,
      async sign() {
        assert.fail("re-signing completed count");
      },
    });
    assert.deepEqual(cached.tally, result.tally);
    const verified = runPublicVerifier(
      ".lake/build/bin/safevote",
      [districts ? "verify-disposition" : "verify-tally", "test", pins.definition, pins.election],
      result.tally,
      1024 * 1024,
    );
    assert.equal(verified.status, 0, verified.stdout.toString());
    const report = fieldsOf(parse(verified.stdout.toString()));
    if (districts) {
      assert.equal(report["counted"], 2);
      assert.deepEqual(
        original.ballots.map(({ position, revision }) => [position, revision]),
        [
          [7, 1],
          [9, 1],
          [10, 2],
        ],
      );
      assert.deepEqual(
        report["ballots"],
        original.ballots.map(({ position, revision, tracker }) => ({
          position,
          revision,
          tracker,
          counted: position !== 7,
        })),
      );
      // The sum producer combines all participating units into one group
      // per contest. East votes city Yes. The replacement West ballot votes
      // city No and library Yes, reversing both of its earlier marks.
      const ward = { unit: "ward", category: "voter" };
      const annex = { unit: "annex", category: "voter" };
      assert.deepEqual(report["contests"], [
        { id: "city", unknown: [], groups: [{ cells: [ward, annex], ballots: 2, totals: [1, 1] }] },
        { id: "library", unknown: [], groups: [{ cells: [ward], ballots: 1, totals: [1, 0] }] },
      ]);
    } else {
      assert.equal(report["counted"], 0);
      assert.deepEqual(
        report["contests"],
        [1, 2, 3].map((index) => ({ id: "measure-" + index, unknown: [], groups: [] })),
      );
    }
  } finally {
    successor.close();
    await second.close();
  }
  const completed = snapshot(binding, false, directory);
  assert.deepEqual(
    completed.state.slots.map((slot) => slot.pair),
    winners,
  );
  // One intent, one retained signature, one prefix ACK, then compaction.
  assert.equal(completed.anchor.revision, active.anchor.revision + 4);
  assert(completed.state.ack && completed.state.ack !== "unknown" && completed.state.ack.compacted);
  console.log(
    districts
      ? "PostgreSQL carried all four admissions across a lost move reply and verified the replacement, district totals and both signed rows."
      : "PostgreSQL resumed all eight interrupted handoff steps and verified three rows with only the last signed by the successor.",
  );
}

try {
  await install(owner, writer, destination, other);
  await exercise(false);
  await exercise(true);
} finally {
  await Promise.all([owner.end(), source.end(), target.end()]);
  rmSync(dir, { recursive: true, force: true });
}
