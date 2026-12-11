// Replay the same frame sizes over a second local pipe. Both endpoints use
// a fixed synthetic binding. The child has the completed public rows and
// compares the prefix in memory, with no keys, database or Lean process.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { Socket } from "node:net";
import {
  countSignerPipeClient,
  serveCountSignerPipe,
} from "../remote/format2/count-signer-pipe.ts";
import { unpackCountPair } from "../remote/format2/count-signer.ts";

const digest = "ab".repeat(32);
const binding = {
  pins: { definition: digest, election: digest },
  head: { size: 7, root: digest },
  keyDigest: digest,
  reservationId: digest,
  closeId: digest,
  historyDigest: digest,
};

if (import.meta.main && process.argv[2] === "--replay-pipe") {
  const input: unknown = (await once(process, "message"))[0];
  assert(Array.isArray(input) && input.every((pair: unknown) => Buffer.isBuffer(pair)));
  const winners: readonly Buffer[] = input;
  let index = 0;
  function compare(pairs: readonly Buffer[]) {
    assert.equal(pairs.length, index);
    for (const [i, pair] of pairs.entries()) {
      const expected = winners[i];
      assert(expected && pair.equals(expected));
    }
  }
  process.send?.("ready");
  await serveCountSignerPipe(
    binding,
    {
      async sign(command) {
        compare(command.prior);
        const winner = winners[index++];
        assert(winner);
        return unpackCountPair(winner);
      },
      async observe(observation) {
        compare(observation.pairs);
      },
    },
    process.stdin,
    process.stdout,
  );
  assert.equal(index, winners.length);
  process.disconnect();
}

export async function replayPipe(
  request: Buffer,
  statements: readonly Buffer[],
  winners: readonly Buffer[],
): Promise<{ ms: number; upstreamBytes: number }> {
  const child = fork(import.meta.filename, ["--replay-pipe"], {
    serialization: "advanced",
    execArgv: [],
    stdio: ["pipe", "pipe", "inherit", "ipc"],
    env: {},
  });
  const exited = once(child, "close");
  try {
    assert(child.stdout && child.stdin instanceof Socket);
    const client = countSignerPipeClient(binding.keyDigest, child.stdout, child.stdin);
    const ready = once(child, "message");
    child.send(winners);
    assert.equal((await Promise.race([ready, exited]))[0], "ready");
    const pairs: Buffer[] = [];
    // The readiness handshake and completed rows travel over the separate
    // IPC channel. Count only framed recorder commands on the actual pipe.
    const before = child.stdin.bytesWritten;
    const start = performance.now();
    await client.observe({ binding, request, pairs, compacted: false });
    for (const [index, statement] of statements.entries()) {
      await client.sign({ binding, request, statement, index, prior: pairs });
      const pair = winners[index];
      assert(pair);
      pairs.push(pair);
      await client.observe({ binding, request, pairs, compacted: false });
    }
    await client.observe({ binding, request, pairs, compacted: true });
    const elapsed = performance.now() - start;
    const upstreamBytes = child.stdin.bytesWritten - before;
    // One full empty observation, a relative sign and append per contest,
    // then the relative compaction marker. All sizes include outer framing.
    const signBytes = statements.reduce((n, s) => n + 93 + s.length, 0);
    const appendBytes = winners.reduce((n, pair) => n + 94 + pair.length, 0);
    assert.equal(upstreamBytes, 62 + request.length + signBytes + appendBytes + 90);
    child.stdin.end();
    assert.deepEqual(await exited, [0, null]);
    return { ms: elapsed, upstreamBytes };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}
