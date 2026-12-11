// One supervisor-connected writer capability. The supervisor owns connection
// lifetime and deadlines. Ending a pipe cannot undo an admitted signature.
import { createHash, randomBytes } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { requestLimit, responseLimit } from "./close-custody.ts";
import type { SignedRow } from "./close.ts";
import type { CountSignerClient } from "./count-signer-client.ts";
import {
  copyCountSignerBinding,
  type CountSignerBinding,
  type CountObservation,
  type CountSignRequest,
} from "./count-signer.ts";

const batchLimit = requestLimit("counts");
const rowLimit = responseLimit("counts");
const entryLimit = 65535;
// nonce, binding commitment, operation, count, framed batch, framed pairs,
// then either a framed statement for signing or a single compaction flag.
const commandLimit = 16 + 32 + 1 + 4 + 4 + batchLimit + 255 * 4 + rowLimit + 4 + rowLimit;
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
    .update("SafeVote/test-count-signer-pipe/3\0")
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
type Operation =
  | { kind: "sign"; data: CountSignRequest }
  | { kind: "observe"; data: CountObservation };
type Handler = Pick<CountSignerClient, "sign" | "observe">;

// A base names one acknowledged loose observation on this connection. Its
// nonce-bound command hash also commits to the previous base on a delta.
// This is only a codec dictionary. The handler always sees the full command.
interface Prefix {
  binding: Buffer;
  request: Buffer;
  pairs: readonly Buffer[];
  remaining: number;
}
interface Base extends Prefix {
  id: Buffer;
}

function encode(op: Operation, keyDigest: string, base: Base | undefined) {
  const binding = commitment(op.data.binding);
  requireWire(op.data.binding.keyDigest === keyDigest);
  const pairs: readonly Buffer[] = op.kind === "sign" ? op.data.prior : op.data.pairs;
  requireWire(Array.isArray(pairs) && pairs.length <= 256);
  if (op.kind === "sign") requireWire(op.data.index === pairs.length && pairs.length < 256);
  else
    requireWire(typeof op.data.compacted === "boolean" && (!op.data.compacted || pairs.length > 0));
  // A different or shorter prefix must reach the signer unchanged, never
  // silently replaced by the cached one. Only a loose observation can append.
  const relative =
    base &&
    binding.equals(base.binding) &&
    (pairs.length === base.pairs.length ||
      (op.kind === "observe" && !op.data.compacted && pairs.length === base.pairs.length + 1)) &&
    op.data.request instanceof Uint8Array &&
    base.request.equals(op.data.request) &&
    base.pairs.every((saved, i) => {
      const pair: unknown = pairs[i];
      return Buffer.isBuffer(pair) && saved.equals(pair);
    })
      ? base
      : undefined;
  const batch = relative ? relative.id : field(op.data.request, batchLimit);
  const fields = [
    randomBytes(16),
    binding,
    Buffer.of((op.kind === "sign" ? 0 : 1) + (relative ? 2 : 0)),
    word(pairs.length),
    batch,
  ];
  const saved = relative ? [...relative.pairs] : [];
  let remaining = relative?.remaining ?? rowLimit;
  for (let i = saved.length; i < pairs.length; i++) {
    const pair: unknown = pairs[i];
    requireWire(Buffer.isBuffer(pair));
    const encoded = field(pair, remaining);
    const bytes = encoded.subarray(4);
    decodePair(bytes);
    fields.push(encoded);
    saved.push(bytes);
    remaining -= bytes.length;
  }
  if (op.kind === "sign") fields.push(field(op.data.statement, rowLimit));
  else fields.push(Buffer.of(op.data.compacted ? 1 : 0));
  // Keep only detached bytes from the encoding, never the caller's buffers.
  const prefix: Prefix | undefined =
    op.kind === "observe" && !op.data.compacted
      ? { binding, request: relative?.request ?? batch.subarray(4), pairs: saved, remaining }
      : undefined;
  return { bytes: Buffer.concat(fields), remaining, prefix };
}
function decode(
  bytes: Buffer,
  binding: CountSignerBinding,
  expected: Buffer,
  base: Base | undefined,
): { op: Operation; remaining: number; prefix: Prefix | undefined } {
  const c = cursor(bytes);
  c.take(16);
  requireWire(c.take(32).equals(expected));
  const kind = c.take(1)[0];
  requireWire(kind === 0 || kind === 1 || kind === 2 || kind === 3);
  const sign = kind === 0 || kind === 2;
  const count = c.number();
  requireWire(count <= (sign ? 255 : 256));
  let relative: Base | undefined;
  if (kind >= 2) {
    requireWire(base && c.take(32).equals(base.id));
    requireWire(count === base.pairs.length || (!sign && count === base.pairs.length + 1));
    relative = base;
  }
  const request = relative?.request ?? c.next(batchLimit);
  const pairs = relative ? [...relative.pairs] : [];
  let remaining = relative?.remaining ?? rowLimit;
  while (pairs.length < count) {
    const pair = c.next(remaining);
    decodePair(pair);
    pairs.push(pair);
    remaining -= pair.length;
  }
  // The handler can retain or mutate its arguments. Keep the dictionary private.
  const detached = { binding, request: Buffer.from(request) };
  const prior = pairs.map((pair) => Buffer.from(pair));
  let op: Operation;
  let prefix: Prefix | undefined;
  if (sign) {
    op = {
      kind: "sign",
      data: { ...detached, index: count, prior, statement: c.next(rowLimit) },
    };
  } else {
    const flag = c.take(1)[0];
    requireWire(
      flag === 0 || (flag === 1 && count > 0 && (!relative || count === relative.pairs.length)),
    );
    op = { kind: "observe", data: { ...detached, pairs: prior, compacted: flag === 1 } };
    if (flag === 0) prefix = { binding: expected, request, pairs, remaining };
  }
  c.end();
  return { op, remaining, prefix };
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
  let base: Base | undefined;
  let busy = false;
  async function exchange<T>(op: Operation, decodeResult: (reply: Buffer) => T): Promise<T> {
    if (busy) throw Error("count-signer-busy");
    io.check();
    const { bytes, remaining, prefix } = encode(op, keyDigest, base);
    const id = createHash("sha256").update(bytes).digest();
    busy = true;
    try {
      await io.wait(io.send(bytes));
      const reply = await io.wait(io.receive(33 + (op.kind === "sign" ? remaining : 0)));
      requireWire(reply && reply.length >= 33 && reply.subarray(1, 33).equals(id));
      if (reply[0] === 0) {
        requireWire(reply.length === 33);
        base = undefined;
      } else {
        requireWire(reply[0] === (op.kind === "sign" ? 1 : 2));
        const result = decodeResult(reply.subarray(33));
        if (op.kind === "observe") base = prefix ? { ...prefix, id } : undefined;
        return result;
      }
    } catch {
      base = undefined;
      io.stop();
      throw fault();
    } finally {
      busy = false;
    }
    throw Error("count-signer-refused");
  }
  return Object.freeze({
    keyDigest,
    sign(data: CountSignRequest) {
      return exchange({ kind: "sign", data }, decodePair);
    },
    observe(data: CountObservation) {
      return exchange({ kind: "observe", data }, (reply) => requireWire(reply.length === 0));
    },
  });
}

export async function serveCountSignerPipe(
  binding: CountSignerBinding,
  handler: Handler,
  fromWriter: Readable,
  toWriter: Writable,
): Promise<void> {
  const trusted = copyCountSignerBinding(binding);
  const expected = commitment(trusted);
  const io = channel(fromWriter, toWriter);
  let base: Base | undefined;
  try {
    for (;;) {
      const bytes = await io.wait(io.receive(commandLimit));
      if (!bytes) break;
      const { op, remaining, prefix } = decode(bytes, trusted, expected, base);
      const id = createHash("sha256").update(bytes).digest();
      const result = await io.wait(
        Promise.resolve()
          .then(async () => {
            io.check();
            if (op.kind === "sign") return handler.sign(op.data);
            requireWire((await handler.observe(op.data)) === undefined);
            return undefined;
          })
          .catch(() => null),
      );
      let reply: Buffer;
      if (result === null) reply = Buffer.concat([Buffer.of(0), id]);
      else if (op.kind === "observe") reply = Buffer.concat([Buffer.of(2), id]);
      else {
        requireWire(result);
        const entry = field(result.entry, entryLimit);
        const body = field(result.body, remaining - entry.length - 4);
        reply = Buffer.concat([Buffer.of(1), id, entry, body]);
      }
      await io.wait(io.send(reply));
      if (result === null) base = undefined;
      else if (op.kind === "observe") base = prefix ? { ...prefix, id } : undefined;
    }
    await io.finish();
  } catch {
    io.stop();
    throw fault();
  }
}
