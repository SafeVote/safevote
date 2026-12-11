// One supervisor-connected writer capability. The supervisor owns connection
// lifetime and deadlines. Ending a pipe cannot undo an admitted signature.
import { createHash, randomBytes } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { requestLimit, responseLimit } from "./close-custody.ts";
import type { SignedRow } from "./close.ts";
import type { CountSignerClient } from "./count-signer-adapter.ts";
import {
  copyCountSignerBinding,
  type CountSignerBinding,
  type CountSignRequest,
} from "./count-signer.ts";

const batchLimit = requestLimit("counts");
const rowLimit = responseLimit("counts");
const entryLimit = 65535;
// nonce, binding commitment, index, batch, up to 255 framed prior pairs, statement
const commandLimit = 16 + 32 + 4 + 4 + batchLimit + 255 * 4 + rowLimit + 4 + rowLimit;
const fault = () => Error("count-signer-pipe");
function requireWire(ok: unknown): asserts ok {
  if (!ok) throw fault();
}
function word(n: number) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n);
  return b;
}
function field(b: Uint8Array, cap: number) {
  requireWire(b instanceof Uint8Array && b.length > 0 && b.length <= cap);
  return Buffer.concat([word(b.length), b]);
}
function commitment(binding: CountSignerBinding) {
  const b = copyCountSignerBinding(binding);
  const hash = createHash("sha256")
    .update("SafeVote/test-count-signer-pipe/1\0")
    .update(word(b.head.size));
  for (const hex of [
    b.pins.definition,
    b.pins.election,
    b.head.root,
    b.historyDigest,
    b.reservationId,
    b.closeId,
    b.keyDigest,
  ]) {
    hash.update(Buffer.from(hex, "hex"));
  }
  return hash.digest();
}
function cursor(bytes: Buffer) {
  let at = 0;
  function take(n: number) {
    requireWire(at + n <= bytes.length);
    const value = bytes.subarray(at, at + n);
    at += n;
    return value;
  }
  function number() {
    return take(4).readUInt32BE();
  }
  function next(cap: number) {
    const n = number();
    requireWire(n > 0 && n <= cap);
    return take(n);
  }
  return { take, number, next, end: () => requireWire(at === bytes.length) };
}
function decodePair(bytes: Buffer): SignedRow {
  const p = cursor(bytes);
  const entry = p.next(entryLimit);
  const body = p.next(rowLimit);
  p.end();
  return { entry, body };
}
function encode(r: CountSignRequest, keyDigest: string) {
  const binding = commitment(r.binding);
  requireWire(
    r.binding.keyDigest === keyDigest && Number.isInteger(r.index) && r.index >= 0 && r.index < 256,
  );
  requireWire(Array.isArray(r.prior) && r.prior.length === r.index);
  const fields = [randomBytes(16), binding, word(r.index), field(r.request, batchLimit)];
  let remaining = rowLimit;
  const prior: readonly Buffer[] = r.prior;
  for (const pair of prior) {
    requireWire(Buffer.isBuffer(pair));
    const framed = field(pair, remaining);
    decodePair(pair);
    fields.push(framed);
    remaining -= pair.length;
  }
  fields.push(field(r.statement, rowLimit));
  return { bytes: Buffer.concat(fields), remaining };
}
function decode(bytes: Buffer, binding: CountSignerBinding, expected: Buffer) {
  const c = cursor(bytes);
  c.take(16);
  requireWire(c.take(32).equals(expected));
  const index = c.number();
  requireWire(index < 256);
  const request = c.next(batchLimit);
  const prior = [];
  let remaining = rowLimit;
  for (let i = 0; i < index; i++) {
    const pair = c.next(remaining);
    decodePair(pair);
    prior.push(pair);
    remaining -= pair.length;
  }
  const statement = c.next(rowLimit);
  c.end();
  return { command: { binding, request, prior, index, statement }, remaining };
}

// Pull exact lengths without accumulating chunks while the signer is busy.
// Any transport error or partial EOF invalidates both halves of the session.
function channel(input: Readable, output: Writable) {
  const iter: AsyncIterator<unknown> = input[Symbol.asyncIterator]();
  let left: Buffer = Buffer.alloc(0);
  let stopped = false;
  let wake: (() => void) | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    wake?.();
    input.destroy();
    output.destroy();
  }
  input.on("error", stop);
  output.on("error", stop);
  input.on("close", () => {
    if (!input.readableEnded) stop();
  });
  // Node resets stdout's writable state after delivering finish. Preserve
  // that event so its subsequent close cannot invalidate a flushed reply.
  let finished = false;
  output.once("finish", () => {
    finished = true;
  });
  output.on("close", () => {
    if (!finished) stop();
  });
  if (output.destroyed || output.writableEnded || (input.destroyed && !input.readableEnded)) stop();
  function wait<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      wake = () => reject(fault());
      if (stopped) wake();
      void p.then(resolve, reject);
    }).finally(() => {
      wake = undefined;
    });
  }
  async function read(n: number, cleanEof = false) {
    let used = 0;
    let bytes: Buffer | undefined;
    while (used < n) {
      if (!left.length) {
        const chunk = await iter.next();
        if (chunk.done && cleanEof && used === 0) return null;
        requireWire(!chunk.done && Buffer.isBuffer(chunk.value));
        left = chunk.value;
        continue;
      }
      bytes ??= Buffer.allocUnsafe(n);
      const count = left.copy(bytes, used, 0, n - used);
      used += count;
      left = count === left.length ? Buffer.alloc(0) : left.subarray(count);
    }
    requireWire(bytes);
    return bytes;
  }
  async function receive(cap: number) {
    const prefix = await read(4, true);
    if (prefix === null) return null;
    const n = prefix.readUInt32BE();
    requireWire(n > 0 && n <= cap);
    return read(n);
  }
  function check() {
    requireWire(!stopped && !output.destroyed && !output.writableEnded);
  }
  function send(bytes: Buffer) {
    check();
    return new Promise<void>((resolve, reject) => {
      output.write(Buffer.concat([word(bytes.length), bytes]), (error) =>
        error ? reject(fault()) : resolve(),
      );
    });
  }
  async function finish() {
    await wait(
      new Promise<void>((resolve, reject) =>
        output.end((error?: Error | null) => (error ? reject(fault()) : resolve())),
      ),
    );
  }
  return { receive, send, wait, finish, stop, check };
}

export function countSignerPipeClient(
  keyDigest: string,
  fromHost: Readable,
  toHost: Writable,
): CountSignerClient {
  requireWire(typeof keyDigest === "string" && /^[a-f0-9]{64}$/.test(keyDigest));
  const io = channel(fromHost, toHost);
  let busy = false;
  return Object.freeze({
    keyDigest,
    async sign(command: CountSignRequest): Promise<SignedRow> {
      if (busy) throw Error("count-signer-busy");
      io.check();
      const { bytes, remaining } = encode(command, keyDigest);
      const id = createHash("sha256").update(bytes).digest();
      busy = true;
      try {
        await io.wait(io.send(bytes));
        const reply = await io.wait(io.receive(33 + remaining));
        requireWire(reply && reply.length >= 33 && reply.subarray(1, 33).equals(id));
        if (reply[0] === 0) requireWire(reply.length === 33);
        else {
          requireWire(reply[0] === 1 && reply.length - 33 <= remaining);
          return decodePair(reply.subarray(33));
        }
      } catch {
        io.stop();
        throw fault();
      } finally {
        busy = false;
      }
      throw Error("count-signer-refused");
    },
  });
}

export async function serveCountSignerPipe(
  binding: CountSignerBinding,
  sign: (r: CountSignRequest) => Promise<SignedRow>,
  fromWriter: Readable,
  toWriter: Writable,
): Promise<void> {
  const trusted = copyCountSignerBinding(binding);
  const expected = commitment(trusted);
  const io = channel(fromWriter, toWriter);
  try {
    for (;;) {
      const bytes = await io.wait(io.receive(commandLimit));
      if (!bytes) break;
      const { command, remaining } = decode(bytes, trusted, expected);
      const id = createHash("sha256").update(bytes).digest();
      const row = await io.wait(
        Promise.resolve()
          .then(() => {
            io.check();
            return sign(command);
          })
          .catch(() => null),
      );
      let reply: Buffer;
      if (row === null) {
        reply = Buffer.concat([Buffer.of(0), id]);
      } else {
        const entry = field(row.entry, entryLimit);
        const body = field(row.body, remaining - entry.length - 4);
        reply = Buffer.concat([Buffer.of(1), id, entry, body]);
      }
      await io.wait(io.send(reply));
    }
    await io.finish();
  } catch {
    io.stop();
    throw fault();
  }
}
