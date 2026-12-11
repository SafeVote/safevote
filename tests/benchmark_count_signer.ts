// Run after make poll-cli. Default sizes are 1 and 8. Larger runs are opt-in.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import {
  openCountSignerCheckpoint,
  openCountSignerStore,
} from "../remote/format2/count-signer-store.ts";
import type { CountSignerBinding } from "../remote/format2/count-signer.ts";
import { checkAuthorityEvidence } from "../remote/format2/count-signer-adapter.ts";
import { keyVerifier } from "../remote/format2/key-verifier.ts";
import type { SQLiteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { frame } from "../remote/format2/recording.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startTestCountSignerEndpoint } from "../remote/format2/test-count-endpoint.ts";
import { replayPipe } from "./benchmark_count_pipe.ts";
import { prepareSignerRecorder, writeSignerConfig, writer } from "./count-signer-recorder.ts";
import { fieldsOf, parse } from "./helpers.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !["1", "8", "28", "100", "256"].includes(args[0] ?? "")))
  throw Error("Usage: node tests/benchmark_count_signer.ts [1|8|28|100|256]");

// The supervisor creates and later reopens the same signer and checkpoint.
// Only the independent child holds open handles during the timed tally.
function signerState(dir: string, binding: CountSignerBinding, create: boolean) {
  const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"), create);
  try {
    const store = openCountSignerStore(
      join(dir, "signer"),
      checkpoint,
      binding,
      create ? writer : undefined,
    );
    try {
      return store.atomic((state) => state);
    } finally {
      store.close();
    }
  } finally {
    checkpoint.close();
  }
}

const round = (ms: number) => Math.round(ms * 1000) / 1000;
for (const contests of args.length ? [Number(args[0])] : [1, 8]) {
  const start = performance.now();
  const dir = mkdtempSync(join(tmpdir(), "sv-count-signer-bench-"));
  try {
    const { pins, session, keyDigest } = await prepareSignerRecorder(
      dir,
      (trusted, opening, binding) =>
        openRecordingStore(join(dir, "primary"), trusted, opening, undefined, binding),
      "external",
      contests,
    );
    const recorder = await session(true);
    try {
      const empty = signerState(dir, recorder.binding, true);
      assert.deepEqual(empty.slots, []);
      const config = writeSignerConfig(dir, recorder.binding);
      const fixtureMs = performance.now() - start;
      const tallyStart = performance.now();
      const endpoint = startTestCountSignerEndpoint(config, keyDigest);
      const signingMs: number[] = [];
      const observationMs: number[] = [];
      const winners: Buffer[] = [];
      let fullPrefixBytes = 0;
      let appendMs = 0;
      let appends = 0;
      const ledgerPort: SQLiteCloseCustody = {
        ...recorder.ledger,
        change(prior, action) {
          if (action.kind !== "append") return recorder.ledger.change(prior, action);
          const before = performance.now();
          const saved = recorder.ledger.change(prior, action);
          appendMs += performance.now() - before;
          appends++;
          return saved;
        },
      };
      let outcome;
      let tallyMs;
      try {
        outcome = await recorder.tally(
          {
            keyDigest,
            async observe(observation) {
              assert.equal(observation.pairs.length, winners.length);
              for (const pair of observation.pairs) fullPrefixBytes += pair.length + 4;
              assert.equal(observation.compacted, observationMs.length === contests + 1);
              const before = performance.now();
              await endpoint.client.observe(observation);
              observationMs.push(performance.now() - before);
            },
            async sign(command) {
              assert.equal(command.index, signingMs.length);
              for (const pair of command.prior) fullPrefixBytes += pair.length + 4;
              assert.equal(observationMs.length, command.index + 1);
              const before = performance.now();
              const row = await endpoint.client.sign(command);
              signingMs.push(performance.now() - before);
              winners.push(Buffer.concat([frame(row.entry), frame(row.body)]));
              return row;
            },
          },
          ledgerPort,
        );
        tallyMs = performance.now() - tallyStart;
      } finally {
        await endpoint.close();
      }
      assert.equal(signingMs.length, contests);
      assert.equal(appends, contests);
      assert.equal(observationMs.length, contests + 2);
      // Full-prefix reference regardless of the current pipe encoding.
      // Row i is sent with each later signature, every observation from
      // its own append onward, and the final compaction acknowledgement.
      assert.equal(
        fullPrefixBytes,
        winners.reduce((bytes, pair, i) => bytes + 2 * (contests - i) * (pair.length + 4), 0),
      );
      const ledger = recorder.ledger.snapshot();
      assert.equal(ledger.serial, 21);
      assert.deepEqual(ledger.counts?.response, Buffer.concat(winners));
      const durable = signerState(dir, recorder.binding, false);
      assert.deepEqual(
        durable.slots.map((slot) => slot.pair),
        winners,
      );
      assert(durable.ack && durable.ack !== "unknown");
      assert.equal(durable.ack.count, contests);
      assert.equal(durable.ack.compacted, true);
      const verified = runPublicVerifier(
        ".lake/build/bin/safevote",
        ["verify-tally", "test", pins.definition, pins.election],
        outcome.tally,
        1024 * 1024,
      );
      if (verified.error) throw verified.error;
      assert.equal(verified.status, 0, verified.stdout.toString());
      const report = fieldsOf(parse(verified.stdout.toString()));
      assert.equal(report["counted"], 0);
      assert.equal(report["size"], recorder.binding.head.size + 2 + contests);
      assert.deepEqual(report["votingUnknown"], []);
      assert.deepEqual(report["canvassUnknown"], []);
      assert.deepEqual(
        report["contests"],
        Array.from({ length: contests }, (_, i) => ({
          id: "measure-" + String(i + 1),
          unknown: [],
          groups: [],
        })),
      );
      // Independent passes on the same signed bytes after the timed tally.
      const { closed, statements } = await checkAuthorityEvidence(recorder.binding, ledger);
      const streamStart = performance.now();
      const verifier = keyVerifier(pins, closed, statements);
      const prior: Buffer[] = [];
      try {
        await verifier.prefix(prior);
        for (const pair of winners) {
          await verifier.prefix(prior);
          await verifier.candidate(prior, pair);
          prior.push(pair);
          await verifier.prefix(prior);
        }
        await verifier.prefix(prior);
      } finally {
        await verifier.close();
      }
      const streamMs = performance.now() - streamStart;
      assert(ledger.counts?.response);
      const pipe = await replayPipe(ledger.counts.request, statements, winners);
      console.log(
        JSON.stringify({
          contests,
          countedBallots: 0,
          batchBytes: ledger.counts.response.length,
          fullPrefixBytes,
          ledgerAppendMs: round(appendMs),
          replayStreamMs: round(streamMs),
          replayPipeMs: round(pipe.ms),
          replayUpstreamBytes: pipe.upstreamBytes,
          signRequests: signingMs.length,
          observations: observationMs.length,
          verifiedDurableWinners: durable.slots.length,
          fixtureMs: round(fixtureMs),
          tallyMs: round(tallyMs),
          observationRoundTripMs: observationMs.map(round),
          observationRoundTripTotalMs: round(observationMs.reduce((a, b) => a + b, 0)),
          signRoundTripMs: signingMs.map(round),
          signRoundTripTotalMs: round(signingMs.reduce((a, b) => a + b, 0)),
        }),
      );
    } finally {
      recorder.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
