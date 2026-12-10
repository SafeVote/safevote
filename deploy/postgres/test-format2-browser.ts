// Run only through deploy/test-postgres.sh. Exercise the normal Solid page,
// HTTP service and Wasm workers, replacing only the recording store.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Outcome } from "../../remote/format2/operator.ts";
import type { Pins, Recording } from "../../remote/format2/recording.ts";
import { fieldsOf, item, itemsOf, parse } from "../../tests/helpers.ts";
import { runDevBrowser } from "../../tests/test_dev.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const pool = (user: string) =>
  new Pool({ host: socket, port: 5432, user, database: "postgres", ssl: false });
const login = "sv_browser";
type Receipt = Pick<Recording, "position" | "revision" | "tracker">;
type Run = {
  pins: Pins;
  initial: Buffer;
  receipts: Map<number, Receipt>;
  result?: Outcome;
};
const runs: Run[] = [];

const owner = pool("sv_owner");
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  await owner.query("CREATE ROLE sv_browser LOGIN");
  await grantFormat2(owner, login);
} finally {
  await owner.end();
}

const writer = pool(login);
try {
  await runDevBrowser({
    async createStore(pins, initial): Promise<RecordingStore> {
      const run: Run = { pins: { ...pins }, initial: Buffer.from(initial), receipts: new Map() };
      const store = await open(writer, pins, initial);
      runs.push(run);
      // Keep the public replies the browser actually received for independent
      // comparison after its service, signers and database connections close.
      return {
        ...store,
        async record(...args) {
          const reply = await store.record(...args);
          const { position, revision, tracker } = reply;
          const previous = run.receipts.get(position);
          if (previous) assert.deepEqual(previous, { position, revision, tracker });
          run.receipts.set(position, { position, revision, tracker });
          return reply;
        },
        async finalize(...args) {
          const result = await store.finalize(...args);
          if (run.result) {
            assert(result.closed.equals(run.result.closed));
            assert(result.tally.equals(run.result.tally));
          } else {
            run.result = { closed: Buffer.from(result.closed), tally: Buffer.from(result.tally) };
          }
          return result;
        },
      };
    },
  });
} finally {
  await writer.end();
}

function disabled(): never {
  throw Error("recovery requested a signer");
}
const noKeys = { voting: disabled, canvass: disabled, count: disabled, witness: disabled };
const reader = pool(login);
try {
  let verified = 0;
  for (const { pins, initial, receipts, result } of runs) {
    // A restart in the browser creates a new election. Never finish an
    // abandoned run just to discover which election had a verified result.
    const args = [pins.definition, pins.election];
    const first = await reader.query<{ history: Buffer }>(
      "SELECT history FROM sv_format2.history WHERE definition=$1 AND code=$2 ORDER BY size LIMIT 1",
      args,
    );
    assert(first.rows[0]?.history.equals(initial));
    const frozen = await reader.query<{ size: number; root: string }>(
      "SELECT size,root FROM sv_format2.frozen WHERE definition=$1 AND code=$2",
      args,
    );
    assert.equal(frozen.rowCount, result ? 1 : 0);
    if (!result) continue;
    const store = await open(reader, pins);
    try {
      const head = await store.head();
      assert.deepEqual(item(frozen.rows, 0), { size: head.size, root: head.root });
      assert.equal(head.size, 10);
      const replay = await store.finalize(head, noKeys, "rehearsal");
      assert(replay.closed.equals(result.closed));
      assert(replay.tally.equals(result.tally));
      const answer = runPublicVerifier(
        ".lake/build/bin/safevote",
        ["verify-disposition", "test", ...args],
        replay.tally,
        4096,
      );
      assert.equal(answer.status, 0);
      const report = fieldsOf(parse(answer.stdout.toString()));
      assert.equal(report["counted"], 1);
      const ballots = itemsOf(report["ballots"]);
      assert.equal(ballots.length, 2);
      assert.equal(receipts.size, 2);
      // The signed credential change occupies position 8 between the ballots.
      for (const [position, revision, counted] of [
        [7, 1, false],
        [9, 2, true],
      ] as const) {
        const receipt = receipts.get(position);
        assert(receipt && receipt.revision === revision);
        assert.deepEqual(item(ballots, revision - 1), { ...receipt, counted });
      }
      verified++;
    } finally {
      store.close();
    }
  }
  assert(verified > 0, "no completed browser election in PostgreSQL");
  console.log(
    "PostgreSQL replay reproduced the browser’s signed close and tally without signing keys. Native Lean counted only the replacement.",
  );
} finally {
  await reader.end();
}
