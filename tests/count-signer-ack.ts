import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SignedRow } from "../remote/format2/close.ts";
import type { CountSignRequest } from "../remote/format2/count-signer.ts";
import type { CountSignerClient } from "../remote/format2/count-signer-client.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openTestCountKey } from "../remote/format2/test-count-key.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-store.ts";
import { frame, operatorBytes, setupReport, type Pins } from "../remote/format2/recording.ts";
import { startTestCountSignerEndpoint } from "../remote/format2/test-count-endpoint.ts";
import type { Session } from "./count-signer-recorder.ts";

export interface CountsBackend {
  read(pins: Pins): Promise<Buffer | undefined>;
  rollback(pins: Pins): Promise<() => Promise<void>>;
}
interface Recovery {
  dir: string;
  config: string;
  session: () => Promise<Session>;
  first: CountSignRequest;
  second: CountSignRequest;
  retained: SignedRow;
  backend: CountsBackend;
}
function forbidden(): never {
  throw Error("unexpected signer call");
}
// Construct a second genuine signature outside the guarded path as a fork
// fixture. Install X,B in a stopped copy of the real ledger, so the client
// and the ledger agree even though the signer retained A,B.
async function forkControl(dir: string, config: string, first: CountSignRequest, pairs: Buffer[]) {
  const { binding, request, statement } = first;
  const { pins, keyDigest } = binding;
  const key = openTestCountKey(join(dir, "count-key"));
  const input = frame(statement);
  const prepared = await setupReport(pins, "prepare-record", input);
  const signature = await key.sign(
    "count-row",
    operatorBytes(prepared["message"], 1 << 20),
    pins.election,
  );
  const row = await setupReport(pins, "attach-record", Buffer.concat([input, frame(signature)]));
  const alternate = Buffer.concat([
    frame(operatorBytes(row["entry"], 65535)),
    frame(operatorBytes(row["body"], 1 << 20)),
  ]);
  assert(pairs[0] && !alternate.equals(pairs[0]));
  const forked = pairs.with(0, alternate);
  const file = join(dir, "ledger");
  const fork = join(dir, "fork-ledger");
  copyFileSync(file + ".before", fork);
  const authority = openSqliteCustody(join(dir, "authority"), pins);
  const ledger = openSqliteCloseCustody(fork, pins, authority);
  const images: Buffer[] = [];
  try {
    let state = ledger.snapshot();
    for (const [index, response] of forked.entries())
      state = ledger.change(state, { kind: "append", stage: "counts", request, index, response });
    assert.equal(state.serial, 16);
    images.push(readFileSync(fork));
    const response = Buffer.concat(forked);
    state = ledger.change(state, { kind: "retain", stage: "counts", request, response });
    state = ledger.change(state, { kind: "acknowledge", stage: "counts", request, response });
    assert.equal(state.serial, 18);
    images.push(readFileSync(fork));
  } finally {
    ledger.close();
    authority.close();
  }
  const refuseFork = async (compacted: boolean) => {
    const saved = readFileSync(file);
    const old = images[Number(compacted)];
    assert(old);
    writeFileSync(file, old);
    const checkpoint = openCountSignerCheckpoint(join(dir, "checkpoint"));
    const before = checkpoint.snapshot();
    const child = startTestCountSignerEndpoint(config, keyDigest);
    try {
      await assert.rejects(child.client.observe({ binding, request, pairs: forked, compacted }), {
        message: "count-signer-refused",
      });
      assert.deepEqual(checkpoint.snapshot(), before);
    } finally {
      await child.close();
      checkpoint.close();
      writeFileSync(file, saved);
    }
  };
  return { forked, refuseFork };
}

export async function recoverCounts({
  dir,
  config,
  session,
  first,
  second,
  retained,
  backend,
}: Recovery): Promise<void> {
  const { keyDigest, pins } = second.binding;
  const pairs = [...second.prior, Buffer.concat([frame(retained.entry), frame(retained.body)])];
  const batch = Buffer.concat(pairs);
  const { forked, refuseFork } = await forkControl(dir, config, first, pairs);
  const refused = { message: "count-signer-refused" };
  const partial = {
    binding: second.binding,
    request: second.request,
    pairs: second.prior,
    compacted: false,
  };
  const looseBatch = { ...partial, pairs };
  const packed = { ...looseBatch, compacted: true };
  async function run(work: (current: Session, client: CountSignerClient) => Promise<void>) {
    const current = await session();
    const endpoint = startTestCountSignerEndpoint(config, keyDigest);
    try {
      await work(current, endpoint.client);
    } finally {
      current.close();
      await endpoint.close();
    }
  }
  let requests = 0;
  await run(async (current, client) => {
    await assert.rejects(
      current.tally({
        keyDigest,
        async sign(command) {
          assert.deepEqual(command, second);
          requests++;
          // Warm this same child on A before each competing retry. Neither
          // the current statement nor a pair count identifies its prefix.
          assert.deepEqual(await client.sign(command), retained);
          const a = second.prior[0],
            x = forked[0];
          assert(a && x && a.length === x.length);
          const copy = Buffer.from(a);
          await client.observe({ ...partial, pairs: [copy] });
          x.copy(copy); // The caller owns its buffers after acknowledgment.
          await assert.rejects(client.sign({ ...command, prior: [copy] }), refused);
          const changed = Buffer.from(command.request);
          await client.observe({ ...partial, request: changed });
          const offset = changed.indexOf(first.statement);
          assert(offset >= 0);
          changed.writeUInt8(changed.readUInt8(offset) ^ 1, offset);
          await assert.rejects(client.sign({ ...command, request: changed }), refused);
          await client.observe(partial);
          const row = await client.sign(command);
          assert.deepEqual(row, retained);
          return row;
        },
        async observe(update) {
          await client.observe(update);
          if (update.pairs.length === 2) {
            assert(!update.compacted);
            assert.deepEqual(update.pairs, pairs);
            throw Error("lost-second-ack");
          }
        },
      }),
      { message: "lost-second-ack" },
    );
    assert.equal(requests, 1);
    // A,B and X,B share the entire last pair. Reject both a fork and
    // a shorter acknowledged state without poisoning exact retries.
    await assert.rejects(client.observe({ ...looseBatch, pairs: forked }), refused);
    await client.observe(looseBatch);
    await assert.rejects(client.observe(partial), refused);
    await client.observe(looseBatch);
    await assert.rejects(client.sign(second), refused);
    await client.observe(looseBatch);
    assert.deepEqual(current.ledger.snapshot().countPrefix, pairs);
  });
  const ledger = join(dir, "ledger");
  const loose = readFileSync(ledger);
  const checkpoint = join(dir, "checkpoint");
  const looseCheckpoint = readFileSync(checkpoint);
  await refuseFork(false);
  assert.equal(await backend.read(pins), undefined);

  // Pause immediately after the ledger compacts the batch. This image has
  // no primary count row or acknowledgment, so direct observation must fail.
  await run(async (current, client) => {
    const interrupted: Session["ledger"] = {
      ...current.ledger,
      change(prior, action) {
        const next = current.ledger.change(prior, action);
        if (next.serial === 17) throw Error("before-primary");
        return next;
      },
    };
    await assert.rejects(current.tally({ ...client, sign: forbidden }, interrupted), {
      message: "before-primary",
    });
    assert.equal(current.ledger.snapshot().serial, 17);
    assert.equal(await backend.read(pins), undefined);
    await assert.rejects(client.observe(packed), { message: "count-signer-refused" });
  });
  // Restore the last acknowledged loose prefix after the interrupted write.
  writeFileSync(ledger, loose);
  // The new compacted winner and a cached replay must both notify the key
  // holder. Stop before delivery, then after the signer durably records it.
  for (const deliver of [false, true]) {
    await run(async (current, client) => {
      let resumedLoose = 0;
      await assert.rejects(
        current.tally({
          keyDigest,
          sign: forbidden,
          async observe(update) {
            if (!update.compacted) {
              resumedLoose++;
              assert.deepEqual(update.pairs, pairs);
              return client.observe(update);
            }
            assert.deepEqual(update, packed);
            const state = current.ledger.snapshot();
            assert(state.counts?.acknowledged);
            assert.deepEqual(state.counts.response, batch);
            assert.deepEqual(await backend.read(pins), batch);
            if (deliver) await client.observe(update);
            throw Error("interrupted-compaction");
          },
        }),
        { message: "interrupted-compaction" },
      );
      if (deliver) {
        await assert.rejects(client.observe(looseBatch), refused);
        await client.observe(packed);
      }
      assert.equal(resumedLoose, Number(!deliver));
      assert.equal(current.ledger.snapshot()["count-witness"], null);
    });
  }
  // The recorder already has the exact acknowledged batch. Lose only the
  // independent checkpoint, or give the new signer process its own checkpoint
  // for those same two rows just before compaction. Neither permits release.
  const signer = join(dir, "signer");
  const stopped = readFileSync(signer);
  assert(!readFileSync(checkpoint).equals(looseCheckpoint));
  for (const stale of [false, true]) {
    const held = checkpoint + ".held";
    renameSync(checkpoint, held);
    try {
      if (stale) writeFileSync(checkpoint, looseCheckpoint, { mode: 0o600, flag: "wx" });
      const current = await session();
      const child = startTestCountSignerEndpoint(config, keyDigest);
      try {
        let observations = 0;
        await assert.rejects(
          current.tally({
            keyDigest,
            sign: forbidden,
            async observe(update) {
              observations++;
              assert.deepEqual(update, packed);
              await child.client.observe(update);
            },
          }),
          { message: "count-signer-pipe" },
        );
        assert.equal(observations, 1);
        assert.equal(current.ledger.snapshot().serial, 18);
        assert.equal(current.ledger.snapshot()["count-witness"], null);
        assert.deepEqual(await backend.read(pins), batch);
      } finally {
        current.close();
        await assert.rejects(child.close(), { message: "count-endpoint-closed (1)" });
      }
      assert(readFileSync(signer).equals(stopped));
      if (stale) assert(readFileSync(checkpoint).equals(looseCheckpoint));
      else assert(!existsSync(checkpoint));
    } finally {
      renameSync(held, checkpoint);
    }
  }
  // Same ordered pairs, earlier durable phase. Restore a matching stopped
  // primary and ledger so the key holder independently sees this rollback.
  await refuseFork(true);
  const complete = readFileSync(ledger);
  const restore = await backend.rollback(pins);
  writeFileSync(ledger, loose);
  try {
    await run(async (current, client) => {
      let checks = 0;
      await assert.rejects(
        current.tally({
          keyDigest,
          sign: forbidden,
          async observe(update) {
            checks++;
            assert.deepEqual(update, { ...packed, compacted: false });
            await client.observe(update);
          },
        }),
        { message: "count-signer-refused" },
      );
      assert.equal(checks, 1);
      assert.equal(current.ledger.snapshot().serial, 16);
    });
  } finally {
    await restore();
    writeFileSync(ledger, complete);
  }
  await run(async (current, client) => {
    let observed = 0;
    const result = await current.tally({
      keyDigest,
      sign: forbidden,
      async observe(update) {
        observed++;
        assert.deepEqual(update, packed);
        await client.observe(update);
      },
    });
    assert.equal(observed, 1);
    assert(result.tally.subarray(0, 4).equals(Buffer.from("SVT1")));
    assert.equal(current.ledger.snapshot().serial, 21);
    await assert.rejects(current.rawTally(), { message: "custody-mismatch" });
    await assert.rejects(
      current.tally({ keyDigest: "ff".repeat(32), sign: forbidden, observe: forbidden }),
      { message: "custody-mismatch" },
    );
    const malformed = { ...client, sign: forbidden };
    Object.defineProperty(malformed, "observe", { value: async () => false });
    await assert.rejects(current.tally(malformed), {
      message: "custody-mismatch",
    });
  });
}
