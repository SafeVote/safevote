// Supply a trusted build of the Lean reactor. Each operation owns a worker and
// returns the native JSON envelope, including Lean's refusals. Host failures
// and cancellation reject the promise.
import { runWorker, type Job, type Reply } from "./worker.ts";

const maxLine = 1024 * 1024;
export const maxChunkBytes: number = 65536;

type RecordSource = Uint8Array | AsyncIterable<Uint8Array>;
interface Chunks {
  next(): Promise<IteratorResult<Uint8Array<ArrayBuffer>, void>>;
  close(): Promise<void>;
}

function* split(
  bytes: Uint8Array,
  end = bytes.byteLength,
): Generator<Uint8Array<ArrayBuffer>, void> {
  // Never copy beyond the charged length, even with a resizable backing buffer.
  for (let start = 0; start < end; start += maxChunkBytes)
    yield new Uint8Array(bytes.subarray(start, Math.min(end, start + maxChunkBytes)));
}

function chunks(record: RecordSource, receipt?: Uint8Array, maxRecordBytes?: number): Chunks {
  let reader: AsyncIterator<Uint8Array> | undefined;
  let remaining = maxRecordBytes;

  function* publicBytes(chunk: Uint8Array): Generator<Uint8Array<ArrayBuffer>, void> {
    // Charge before copying or splitting. Subtraction keeps even the largest
    // allowed budget exact, with no running total that can overflow.
    const size = chunk.byteLength;
    if (remaining !== undefined) {
      if (size > remaining) throw Error("record-budget-exceeded");
      remaining -= size;
    }
    yield* split(chunk, size);
  }

  async function* produce(): AsyncGenerator<Uint8Array<ArrayBuffer>, void> {
    if (receipt) yield* split(receipt);
    if (record instanceof Uint8Array) {
      // A resizable buffer may have grown during worker startup.
      yield* publicBytes(record);
      return;
    }
    reader = record[Symbol.asyncIterator]();
    while (reader) {
      const item = await reader.next();
      if (!reader || item.done) {
        reader = undefined;
        return;
      }
      const chunk = item.value;
      if (!(chunk instanceof Uint8Array)) throw Error("invalid-chunk");
      if (chunk.length === 0) yield new Uint8Array();
      else yield* publicBytes(chunk);
    }
  }

  const stream = produce();
  return {
    next: () => stream.next(),
    async close() {
      // A generator's return queues behind an outstanding next. Ask the actual
      // source to close now too, and discard anything a late read supplies.
      const source = reader;
      reader = undefined;
      void stream.return().catch(() => undefined);
      await source?.return?.();
    },
  };
}

async function call(
  wasm: Uint8Array,
  operation: Job["operation"],
  stream: Chunks | undefined,
  signal?: AbortSignal,
): Promise<string> {
  const source = new Blob(["(", runWorker.toString(), ")()"], { type: "text/javascript" });
  const url = URL.createObjectURL(source);
  let worker: Worker | undefined;
  let abort: (() => void) | undefined;
  try {
    worker = new Worker(url);
    const active = worker;
    return await new Promise<string>((resolve, reject) => {
      abort = (): void => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const pull = async (): Promise<void> => {
        if (!stream) throw Error("wasm-protocol");
        const item = await stream.next();
        if (!worker) return;
        if (item.done) active.postMessage(null, []);
        else active.postMessage(item.value, [item.value.buffer]);
      };
      active.addEventListener("message", ({ data }: MessageEvent<Reply>) => {
        if ("next" in data) void pull().catch(reject);
        else if ("result" in data) resolve(data.result);
        else reject(Error(data.error));
      });
      const failed = (): void => reject(Error("wasm-worker"));
      active.addEventListener("messageerror", failed);
      active.addEventListener("error", failed);
      const job: Job = { wasm: new Uint8Array(wasm), operation };
      const transfer = [job.wasm.buffer];
      if (operation.kind !== "recount") transfer.push(operation.input.buffer);
      active.postMessage(job, transfer);
    });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    worker?.terminate();
    worker = undefined;
    // A blocked source must never keep the worker alive or delay cancellation.
    if (stream) void stream.close().catch(() => undefined);
    if (operation.kind !== "recount" && operation.input.byteLength) operation.input.fill(0);
    URL.revokeObjectURL(url);
  }
}

/** An optional receipt is one JSON line with or without its final LF. The
 * caller must leave the record unchanged until its bytes have been consumed.
 * maxRecordBytes counts the public NDJSON including LF, excluding the receipt.
 * Omit it for no aggregate cap. Use a signal to bound time or stalled reads. */
export async function recount(
  wasm: Uint8Array,
  pin: string,
  record: RecordSource,
  receipt?: Uint8Array,
  signal?: AbortSignal,
  maxRecordBytes?: number,
): Promise<string> {
  signal?.throwIfAborted();
  if (pin.includes("\0") || pin.length > 64) throw Error("invalid-pin");
  if (maxRecordBytes !== undefined) {
    if (!Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 0)
      throw RangeError("invalid-record-budget");
    if (record instanceof Uint8Array && record.byteLength > maxRecordBytes)
      throw Error("record-budget-exceeded");
  }
  let ticket: Uint8Array | undefined;
  try {
    if (receipt !== undefined) {
      const size = receipt.length - (receipt.at(-1) === 10 ? 1 : 0);
      if (size > maxLine) throw Error("request-limit");
      ticket = new Uint8Array(size + 1);
      ticket.set(receipt.subarray(0, size));
      if (ticket.includes(10)) throw Error("invalid-receipt");
      ticket[size] = 10;
    }
    return await call(
      wasm,
      { kind: "recount", pin, withReceipt: ticket !== undefined },
      chunks(record, ticket, maxRecordBytes),
      signal,
    );
  } finally {
    ticket?.fill(0);
  }
}

async function local(
  kind: "seal" | "check-body" | "challenge",
  wasm: Uint8Array,
  request: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  if (request.length > maxLine) throw Error("request-limit");
  return call(wasm, { kind, input: new Uint8Array(request) }, undefined, signal);
}

/** Send a prepared sealing request. The caller owns its original random bytes. */
export function seal(wasm: Uint8Array, request: Uint8Array, signal?: AbortSignal): Promise<string> {
  return local("seal", wasm, request, signal);
}

/** Check the unsigned body in a fresh worker, with no marks or opening nonces. */
export function checkBody(
  wasm: Uint8Array,
  request: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  return local("check-body", wasm, request, signal);
}

/** Open a discarded draft locally. The caller must clear the request it owns. */
export function challenge(
  wasm: Uint8Array,
  request: Uint8Array,
  signal?: AbortSignal,
): Promise<string> {
  return local("challenge", wasm, request, signal);
}
