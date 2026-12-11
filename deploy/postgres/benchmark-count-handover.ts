// Disposable PostgreSQL only, via deploy/test-postgres.sh. Fixed two-contest
// district election, a reconnect, and a stopped transfer after one signed row.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { mkdtempSync, rmSync } from "node:fs";
import { Socket } from "node:net";
import { join } from "node:path";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { checkAuthorityEvidence } from "../../remote/format2/count-signer-adapter.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../../remote/format2/count-signer-store.ts";
import type { CountObservation, CountSignerBinding } from "../../remote/format2/count-signer.ts";
import { frozenCountCustody } from "../../remote/format2/frozen-count-custody.ts";
import { openFrozenDecision } from "../../remote/format2/frozen-decision.ts";
import { frozenSigner } from "../../remote/format2/frozen-signer.ts";
import { transferFrozenCount } from "../../remote/format2/frozen-transfer.ts";
import { keyVerifier } from "../../remote/format2/key-verifier.ts";
import { readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import { frame } from "../../remote/format2/recording.ts";
import { startTestCountSignerEndpoint } from "../../remote/format2/test-count-endpoint.ts";
import {
  prepareSignerRecorder,
  writeSignerConfig,
  writer,
  type Session,
} from "../../tests/count-signer-recorder.ts";
import { replayPipe } from "../../tests/benchmark_count_pipe.ts";
import { fieldsOf, item, parse } from "../../tests/helpers.ts";
import { openPostgresRecordingStore } from "./format2.ts";
import { frozenPrimary } from "./transfer.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
const destination = "sv_next";
const source = connect(writer);
const target = connect(destination);
const round = (n: number) => Math.round(n * 1000) / 1000;
const elapsed = (start: number) => round(performance.now() - start);

// Observe the real endpoint for this synchronous launch only. Read socket
// counters, never the command line, key material, or individual pipe frames.
function endpoint(config: string, key: string) {
  const event = channel("tracing:child_process.spawn:start");
  let child: ChildProcess | undefined;
  function observe(e: unknown) {
    if (e && typeof e === "object" && "process" in e && e.process instanceof ChildProcess)
      child = e.process;
  }
  event.subscribe(observe);
  try {
    const client = startTestCountSignerEndpoint(config, key);
    return {
      ...client,
      bytes() {
        assert(child?.stdin instanceof Socket && child.stdout instanceof Socket);
        return { upstream: child.stdin.bytesWritten, downstream: child.stdout.bytesRead };
      },
    };
  } finally {
    event.unsubscribe(observe);
  }
}

function signer(dir: string, binding: CountSignerBinding, create = false) {
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"), create);
  const store = openCountSignerStore(
    join(dir, "signer"),
    checkpoint,
    binding,
    create ? writer : undefined,
  );
  const anchor = checkpoint.snapshot();
  assert(anchor);
  return {
    identity: anchor.identity,
    admin: frozenSigner(store, anchor.identity),
    close() {
      store.close();
      checkpoint.close();
    },
  };
}

async function handover(dir: string, binding: CountSignerBinding, signerIdentity: string) {
  const { pins, head, closeId: id, reservationId, historyDigest } = binding;
  const primary = frozenPrimary(owner, writer, destination, pins);
  const before = await primary.read();
  const handle = signer(dir, binding);
  const decision = openFrozenDecision(join(dir, "decision"), true);
  try {
    await transferFrozenCount(
      { binding, source: writer, destination, signerIdentity, primaryIdentity: before.identity },
      {
        signer: handle.admin,
        decision,
        primary,
        custody: frozenCountCustody(
          join(dir, "authority"),
          join(dir, "ledger"),
          { pins, head, id, reservationId, historyDigest },
          writer,
          destination,
        ),
        retained: () => readRetainedSnapshot(join(dir, "prefix"), pins),
      },
    );
    assert.deepEqual(await primary.read(), { ...before, writer: destination });
    const { state } = handle.admin.snapshot();
    assert(state.writer === destination && state.generation === 1 && state.slots.length === 1);
  } finally {
    handle.close();
    decision.close();
  }
}

// Repeat the same pair operations in memory after the tally. One pass
// detaches each prefix once, then compares each copied pair to its winner.
// Report the two timers separately. They are not subtractions from live time.
function measurePrefixes(requests: readonly (readonly Buffer[])[], winners: readonly Buffer[]) {
  assert.deepEqual(
    requests.map((p) => p.length),
    [0, 0, 1, 1, 1, 1, 2, 2],
  );
  const pairs = requests.flat();
  const expected = requests.flatMap((p) => winners.slice(0, p.length));
  const passes = 1000;
  let copyMs = 0,
    compareMs = 0;
  for (let i = 0; i < passes; i++) {
    const start = performance.now();
    const copies = pairs.map((pair) => Buffer.from(pair));
    const compare = performance.now();
    const same = copies.every((pair, j) => pair.equals(item(expected, j)));
    copyMs += compare - start;
    compareMs += performance.now() - compare;
    assert(same);
  }
  return {
    passes,
    pairsPerPass: pairs.length,
    pairBytesPerPass: pairs.reduce((n, p) => n + p.length, 0),
    copyMs: round(copyMs),
    compareMs: round(compareMs),
  };
}

async function run(dir: string, turnout: "east" | "west" | "both") {
  const start = performance.now();
  const { pins, session, keyDigest } = await prepareSignerRecorder(
    dir,
    (p, h, b) => openPostgresRecordingStore(b.writer === writer ? source : target, p, h, b),
    "rehearsal",
    "districts",
    turnout,
  );
  const original = await session(true);
  const { binding, ballots } = original;
  const init = signer(dir, binding, true);
  init.close();
  const config = writeSignerConfig(dir, binding);
  const winners: Buffer[] = [];
  const requests: (readonly Buffer[])[] = [];
  const connections: { upstream: number; downstream: number }[] = [];
  let saved: CountObservation | undefined;
  let appendMs = 0,
    appendCount = 0;
  async function count(recorder: Session, path: string, pause: boolean) {
    const port = endpoint(path, keyDigest);
    const ledger = recorder.ledger;
    try {
      return await recorder.tally(
        {
          keyDigest,
          async observe(update) {
            assert.deepEqual(update.pairs, winners);
            requests.push(update.pairs);
            await port.client.observe(update);
            if (pause && update.pairs.length === 1) {
              saved = update;
              throw Error("after-first-ack");
            }
          },
          async sign(command) {
            assert.equal(command.index, pause ? 0 : 1);
            assert.deepEqual(command.prior, winners);
            requests.push(command.prior);
            const row = await port.client.sign(command);
            winners.push(Buffer.concat([frame(row.entry), frame(row.body)]));
            return row;
          },
        },
        {
          ...ledger,
          change(prior, action) {
            if (action.kind !== "append") return ledger.change(prior, action);
            const at = performance.now();
            const result = ledger.change(prior, action);
            appendMs += performance.now() - at;
            appendCount++;
            return result;
          },
        },
      );
    } finally {
      connections.push(port.bytes());
      await port.close();
    }
  }
  const setupMs = elapsed(start);
  const first = performance.now();
  try {
    await assert.rejects(count(original, config, true), { message: "after-first-ack" });
    assert.deepEqual(original.ledger.snapshot().countPrefix, winners);
  } finally {
    original.close();
  }
  const sourceMs = elapsed(first);
  assert(saved && winners.length === 1);
  const reconnect = performance.now();
  const same = endpoint(config, keyDigest);
  try {
    requests.push(saved.pairs);
    await same.client.observe(saved);
    connections.push(same.bytes());
  } finally {
    await same.close();
  }
  const reconnectMs = elapsed(reconnect);
  const change = performance.now();
  await handover(dir, binding, init.identity);
  const handoverMs = elapsed(change);
  const next = performance.now();
  const successor = await session(false, destination);
  let tally, ledger;
  try {
    const result = await count(successor, writeSignerConfig(dir, binding, destination), false);
    tally = result.tally;
    ledger = successor.ledger.snapshot();
  } finally {
    successor.close();
  }
  const successorMs = elapsed(next);
  assert.equal(appendCount, 2);
  assert.equal(ledger.serial, 21);
  assert.deepEqual(ledger.counts?.response, Buffer.concat(winners));
  const completed = signer(dir, binding);
  try {
    const { state } = completed.admin.snapshot();
    assert(state.ack && state.ack !== "unknown" && state.ack.count === 2 && state.ack.compacted);
    assert.deepEqual(
      state.slots.map((slot) => slot.pair),
      winners,
    );
  } finally {
    completed.close();
  }
  const verify = performance.now();
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", pins.definition, pins.election],
    tally,
    1024 * 1024,
  );
  assert.equal(result.status, 0);
  const report = fieldsOf(parse(result.stdout.toString()));
  const verifyMs = elapsed(verify);
  const east = turnout !== "west",
    west = turnout !== "east";
  const voters = Number(east) + Number(west);
  assert.equal(report["counted"], voters);
  assert.deepEqual(
    report["ballots"],
    ballots.map(({ position, revision, tracker }) => ({
      position,
      revision,
      tracker,
      counted: !west || position !== 7,
    })),
  );
  const ward = { unit: "ward", category: "voter" };
  const annex = { unit: "annex", category: "voter" };
  assert.deepEqual(report["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [
        {
          cells: [...(west ? [ward] : []), ...(east ? [annex] : [])],
          ballots: voters,
          totals: [Number(east), Number(west)],
        },
      ],
    },
    {
      id: "library",
      unknown: [],
      groups: west ? [{ cells: [ward], ballots: 1, totals: [1, 0] }] : [],
    },
  ]);
  const { closed, statements } = await checkAuthorityEvidence(binding, ledger);
  const stream = performance.now();
  const verifier = keyVerifier(pins, closed, statements);
  try {
    for (const [index, pair] of winners.entries())
      await verifier.candidate(winners.slice(0, index), pair);
  } finally {
    await verifier.close();
  }
  const streamMs = elapsed(stream);
  // Compare the interrupted run to the same signed rows over one fresh
  // uninterrupted replay pipe. A new host cannot reuse another pipe's ACK.
  const plain = await replayPipe(saved.request, statements, winners);
  const repeat = 62 + saved.request.length + 4 + item(winners, 0).length;
  const upstream = connections.reduce((n, c) => n + c.upstream, 0);
  const downstream = connections.reduce((n, c) => n + c.downstream, 0);
  assert.equal(item(connections, 1).upstream, repeat);
  assert.equal(upstream, plain.upstreamBytes + 2 * repeat);
  assert.equal(downstream, 37 * requests.length + Buffer.concat(winners).length);
  const prefixes = measurePrefixes(requests, winners);
  console.log(
    JSON.stringify({
      turnout,
      voters,
      groups: [1, Number(west)],
      setupMs,
      sourceMs,
      reconnectMs,
      handoverMs,
      successorMs,
      appendMs: round(appendMs),
      verifyMs,
      streamMs,
      uninterruptedUpstream: plain.upstreamBytes,
      replayPipeMs: round(plain.ms),
      upstream,
      downstream,
      connections,
      prefixes,
    }),
  );
}

try {
  await install(owner, writer, destination);
  for (const turnout of ["east", "west", "both"] as const) {
    const dir = mkdtempSync(join(socket, "bench-"));
    try {
      await run(dir, turnout);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
} finally {
  await Promise.all([owner.end(), source.end(), target.end()]);
}
