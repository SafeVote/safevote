// Scoped to one serial key-holder connection. The durable signer store,
// gate and approved ledger govern whether a verified row may be released.
import type { SignedRow } from "./close.ts";
import { withCountStream } from "./count-stream.ts";
import { unpackCountPair } from "./count-signer.ts";
import type { Pins } from "./recording.ts";

export interface KeyVerifier {
  prefix(pairs: readonly Buffer[]): Promise<void>;
  candidate(prior: readonly Buffer[], pair: Buffer): Promise<void>;
  active(): void;
  close(): Promise<void>;
}

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

export function keyVerifier(
  pins: Pins,
  closed: Buffer,
  statements: readonly Buffer[],
): KeyVerifier {
  const expected = statements.map((statement) => Buffer.from(statement));
  const ready = Promise.withResolvers<(row: SignedRow) => Promise<Buffer>>();
  let running: (() => void) | undefined;
  const finish = Promise.withResolvers<boolean>();
  const exited = withCountStream(pins, closed, async (accept, assertActive) => {
    running = assertActive;
    ready.resolve(accept);
    if (!(await finish.promise)) throw Error("stream-aborted");
  });
  void exited.catch(ready.reject);
  // Startup can fail before the first request reaches the session.
  void ready.promise.catch(() => {});

  const verified: Buffer[] = [];
  let failed = false;
  let complete = false;
  function active() {
    match(!failed);
    if (!complete) {
      match(!!running);
      running();
    }
  }
  async function check(prior: readonly Buffer[], candidate?: Buffer) {
    // Before observing an append, the durable signer may be one row ahead
    // of the recorder. Only the exact retained winner can fill that gap.
    match(verified.length <= prior.length + 1);
    const pairs = candidate ? [...prior, candidate] : prior;
    match(pairs.length <= expected.length);
    for (const [index, pair] of pairs.entries()) {
      const saved = verified[index];
      if (saved) match(saved.equals(pair));
    }
    const pending = pairs.slice(verified.length).map((bytes) => Buffer.from(bytes));
    const accept = await ready.promise;
    active();
    try {
      for (const pair of pending) {
        const canonical = await accept(unpackCountPair(pair));
        match(expected[verified.length]?.equals(canonical) === true);
        verified.push(pair);
      }
      if (!complete && verified.length === expected.length) {
        finish.resolve(true);
        await exited;
        complete = true;
      }
      active();
    } catch (e) {
      failed = true;
      finish.resolve(false);
      throw e;
    }
  }
  return {
    prefix: check,
    candidate: check,
    active,
    async close() {
      failed = true;
      finish.resolve(false);
      // Startup and final EOF errors already reach the waiting request.
      // Reap even a partial stream without masking that request's failure.
      await Promise.allSettled([exited]);
    },
  };
}
