// Private host bridge for synthetic Format 2 ballots. One worker per review.
// All election, choice, proof and signature checks run in Lean.
import { onBackground } from "./draft-lifecycle.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type PresentationFields = [Bytes, Bytes, Bytes, Bytes, Bytes];
type BeginFields = [Bytes, Bytes, Bytes, Bytes, Bytes, Bytes, Bytes];
export type Job =
  | { kind: "present"; binary: Bytes; fields: PresentationFields }
  | { kind: "reissue"; binary: Bytes; fields: [...PresentationFields, Bytes, Bytes] }
  | { kind: "refresh"; binary: Bytes; fields: [...PresentationFields, Bytes] }
  | { kind: "begin"; binary: Bytes; fields: BeginFields }
  | {
      kind: "select";
      binary: Bytes;
      fields: BeginFields;
      presentation: Bytes;
      digestOffset: number;
    }
  | { kind: "finish"; fields: [Bytes, Bytes, Bytes, Bytes] }
  | { kind: "cancel"; fields: [] };

export interface PresentationInput {
  pin: Uint8Array;
  code: Uint8Array;
  handle: Uint8Array;
  credential: Uint8Array;
  evidence: Uint8Array;
}
export interface DraftInput extends PresentationInput {
  seed: Uint8Array;
  choices: Uint8Array;
}
export interface SelectionInput extends PresentationInput {
  seed: Uint8Array;
  presentation: Uint8Array;
  selections: readonly (readonly [string, readonly string[]])[];
}
export interface Refresh {
  pin: Uint8Array;
  code: Uint8Array;
  evidence: Uint8Array;
  signature: Uint8Array;
}
export interface Refusal {
  ok: false;
  error: string;
}
export interface Review {
  ok: true;
  tracker: Bytes;
  signingInput: Bytes;
  finish(refresh: Refresh): Promise<Refusal | { ok: true; submission: Bytes }>;
  cancel(): Promise<void>;
}
const mib = 1024 * 1024;
function copy(input: Uint8Array, max: number, exact = false): Bytes {
  if (
    !(input instanceof Uint8Array) ||
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength > max ||
    (exact && input.byteLength !== max)
  )
    throw RangeError("invalid-draft-input");
  return new Uint8Array(input);
}
function pin(input: Uint8Array) {
  return copy(input, 32, true);
}
function refusal(b: Bytes): Refusal | undefined {
  if (b.length > 135) return undefined;
  const code = /^refuse ([a-z][a-z0-9.-]{0,127})$/.exec(
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(b),
  )?.[1];
  return code ? { ok: false, error: code } : undefined;
}
function checkSubmission(b: Bytes) {
  const view = new DataView(b.buffer, b.byteOffset, b.length);
  let offset = 4;
  function word() {
    const n = view.getUint32(offset);
    offset += 4;
    return n;
  }
  function frame(cap: number) {
    const n = word();
    if (!n || n > cap || n > b.length - offset) throw Error("wasm-reply");
    offset += n;
  }
  if (view.getUint32(0) !== 0x53564231) throw Error("wasm-reply");
  frame(mib);
  frame(mib);
  frame(mib);
  const count = word();
  if (!count || count > 256) throw Error("wasm-reply");
  for (let i = 0; i < count; i++) frame(16 * mib);
  if (offset !== b.length) throw Error("wasm-reply");
}

/** Trusted host transport. Each factory call must start a fresh, isolated worker. */
export interface DraftPort {
  subscribe(reply: (data: unknown) => void, fail: () => void): void;
  postMessage(job: Job, transfer: ArrayBuffer[]): void;
  terminate(): void;
}
export type DraftSource = string | (() => DraftPort);

function browserPort(source: string): DraftPort {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  return {
    subscribe(reply, fail) {
      worker.addEventListener("error", (event) => {
        event.preventDefault();
        fail();
      });
      worker.addEventListener("messageerror", fail);
      worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => reply(data));
    },
    postMessage: (job, transfer) => worker.postMessage(job, transfer),
    terminate: () => worker.terminate(),
  };
}

// Keep the transport's closure separate from the original private inputs.
function channel(source: DraftSource, signal: AbortSignal | undefined, timeoutMs: number) {
  const browser = typeof source === "string";
  const worker = browser ? browserPort(source) : source();
  let closed = false;
  let pending:
    | {
        kind: Job["kind"];
        resolve: (b: Bytes) => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  function stop(error: Error = Error("session.consumed")) {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    worker.terminate();
    signal?.removeEventListener("abort", abort);
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
  }
  function abort() {
    stop(new DOMException("Cancelled", "AbortError"));
  }
  const unsubscribe = browser ? onBackground(abort) : undefined;
  signal?.addEventListener("abort", abort, { once: true });
  worker.subscribe(
    (data) => {
      if (browser && document.hidden) {
        abort();
        return;
      }
      if (
        !pending ||
        !data ||
        typeof data !== "object" ||
        !("kind" in data) ||
        data.kind !== pending.kind ||
        !("reply" in data) ||
        !(data.reply instanceof Uint8Array) ||
        !(data.reply.buffer instanceof ArrayBuffer) ||
        !data.reply.length ||
        data.reply.length > 16 * mib
      ) {
        stop(Error("wasm-reply"));
        return;
      }
      clearTimeout(pending.timer);
      pending.resolve(new Uint8Array(data.reply));
      pending = undefined;
    },
    () => stop(Error("wasm-worker")),
  );
  function send(job: Job): Promise<Bytes> {
    if (closed || pending) throw Error("session.consumed");
    return new Promise((resolve, reject) => {
      pending = {
        kind: job.kind,
        resolve,
        reject,
        timer: setTimeout(() => stop(Error("wasm-timeout")), timeoutMs),
      };
      try {
        const transfer = job.fields.map((field) => field.buffer);
        if ("binary" in job) transfer.push(job.binary.buffer);
        if (job.kind === "select") transfer.push(job.presentation.buffer);
        worker.postMessage(job, transfer);
      } catch {
        stop(Error("wasm-worker"));
      }
    });
  }
  let used = false;
  function take() {
    if (browser && document.hidden) abort();
    if (used || closed) throw Error("session.consumed");
    used = true;
  }
  async function finish(request: Refresh): ReturnType<Review["finish"]> {
    take();
    try {
      const bytes = await send({
        kind: "finish",
        fields: [
          pin(request.pin),
          pin(request.code),
          copy(request.evidence, 16 * mib),
          copy(request.signature, 3405),
        ],
      });
      const error = refusal(bytes);
      if (error) return error;
      checkSubmission(bytes);
      return { ok: true, submission: bytes };
    } finally {
      stop();
    }
  }
  async function cancel() {
    take();
    try {
      const bytes = await send({ kind: "cancel", fields: [] });
      if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== "cancelled")
        throw Error("wasm-reply");
    } finally {
      stop();
    }
  }
  return { send, stop, finish, cancel };
}

type Options = { signal?: AbortSignal; timeoutMs?: number };

function checkWorker(source: DraftSource, signal: AbortSignal | undefined, timeoutMs: number) {
  if (signal?.aborted || (typeof source === "string" && document.hidden))
    throw new DOMException("Cancelled", "AbortError");
  if (
    (typeof source === "string"
      ? !source.length || source.length > mib
      : typeof source !== "function") ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2147483647
  )
    throw RangeError("invalid-draft-worker");
}

function presentationFields(input: PresentationInput): PresentationFields {
  return [
    pin(input.pin),
    pin(input.code),
    pin(input.handle),
    copy(input.credential, mib),
    copy(input.evidence, 16 * mib),
  ];
}

/** Read the authorized synthetic ballot before collecting choices. Returns
 * owned JSON bytes. The worker terminates even on refusal or malformed output. */
export async function presentDraft(
  binary: Uint8Array,
  source: DraftSource,
  input: PresentationInput,
  { signal, timeoutMs = 120000 }: Options = {},
): Promise<Refusal | { ok: true; presentation: Bytes }> {
  checkWorker(source, signal, timeoutMs);
  return readPresentation(source, signal, timeoutMs, {
    kind: "present",
    binary: copy(binary, 16 * mib),
    fields: presentationFields(input),
  });
}

/** Replay both supplied prefixes in Lean before replacing a presentation.
 * The caller supplies the next evidence and decides how to obtain a fresh view. */
export async function refreshDraft(
  binary: Uint8Array,
  source: DraftSource,
  input: PresentationInput & { nextEvidence: Uint8Array },
  { signal, timeoutMs = 120000 }: Options = {},
): Promise<Refusal | { ok: true; presentation: Bytes }> {
  checkWorker(source, signal, timeoutMs);
  return readPresentation(source, signal, timeoutMs, {
    kind: "refresh",
    binary: copy(binary, 16 * mib),
    fields: [...presentationFields(input), copy(input.nextEvidence, 16 * mib)],
  });
}

/** Verify a signed credential change in a fresh worker. This never resumes
 * an old review. Require an explicit restart before collecting selections. */
export async function checkReissue(
  binary: Uint8Array,
  source: DraftSource,
  input: PresentationInput & { nextEvidence: Uint8Array; replacement: Uint8Array },
  { signal, timeoutMs = 120000 }: Options = {},
): Promise<Refusal | { ok: true; presentation: Bytes }> {
  checkWorker(source, signal, timeoutMs);
  return readPresentation(source, signal, timeoutMs, {
    kind: "reissue",
    binary: copy(binary, 16 * mib),
    fields: [
      ...presentationFields(input),
      copy(input.nextEvidence, 16 * mib),
      copy(input.replacement, mib),
    ],
  });
}

async function readPresentation(
  source: DraftSource,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  job: Extract<Job, { kind: "present" | "refresh" | "reissue" }>,
): Promise<Refusal | { ok: true; presentation: Bytes }> {
  const worker = channel(source, signal, timeoutMs);
  try {
    const presentation = await worker.send(job);
    const error = refusal(presentation);
    if (error) return error;
    let value: unknown;
    try {
      value = JSON.parse(
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(presentation),
      );
    } catch {
      throw Error("wasm-reply");
    }
    if (
      !value ||
      typeof value !== "object" ||
      !("version" in value) ||
      value.version !== 1 ||
      !("mode" in value) ||
      value.mode !== "test"
    )
      throw Error("wasm-reply");
    return { ok: true, presentation };
  } finally {
    worker.stop();
  }
}

/** Supply trusted worker source and module bytes. Abort terminates the worker
 * even while replaying a prefix. Always finish, cancel or abort after review. */
export async function beginDraft(
  binary: Uint8Array,
  source: DraftSource,
  input: DraftInput,
  { signal, timeoutMs = 120000 }: Options = {},
): Promise<Review | Refusal> {
  checkWorker(source, signal, timeoutMs);
  const job: Job = {
    kind: "begin",
    binary: copy(binary, 16 * mib),
    fields: [
      pin(input.pin),
      pin(input.code),
      pin(input.handle),
      copy(input.credential, mib),
      pin(input.seed),
      copy(input.choices, 160 * 1024),
      copy(input.evidence, 16 * mib),
    ],
  };
  return openReview(source, signal, timeoutMs, job);
}

// Check the transport shape and a lower bound on encoded length before
// allocating JSON. Only Lean interprets identifiers, ordering and vote limits.
function selectionBytes(rows: SelectionInput["selections"]) {
  const cap = 160 * 1024;
  let budget = cap;
  function name(value: unknown) {
    if (typeof value !== "string" || (budget -= value.length + 2) < 0)
      throw RangeError("invalid-draft-input");
    return value;
  }
  const snapshot: [string, string[]][] = [];
  if (!Array.isArray(rows)) throw RangeError("invalid-draft-input");
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2 || !Array.isArray(row[1]))
      throw RangeError("invalid-draft-input");
    const contest = name(row[0]);
    const selected: string[] = [];
    for (const option of row[1]) selected.push(name(option));
    snapshot.push([contest, selected]);
  }
  // Reserve exactly 64 ASCII bytes. The worker fills these before entering Lean.
  const prefix = '["sv2/select/1","';
  const packet = new TextEncoder().encode(
    prefix + "0".repeat(64) + '",' + JSON.stringify(snapshot) + "]",
  );
  if (packet.length > cap) throw RangeError("invalid-draft-input");
  return { packet, digestOffset: prefix.length };
}

/** Bind display-order selections to the exact bytes shown to the voter.
 * Requires WebCrypto. The worker snapshots no state across reviews. */
export async function beginSelection(
  binary: Uint8Array,
  source: DraftSource,
  input: SelectionInput,
  { signal, timeoutMs = 120000 }: Options = {},
): Promise<Review | Refusal> {
  checkWorker(source, signal, timeoutMs);
  const { packet, digestOffset } = selectionBytes(input.selections);
  const job: Job = {
    kind: "select",
    binary: copy(binary, 16 * mib),
    presentation: copy(input.presentation, 16 * mib),
    digestOffset,
    fields: [
      pin(input.pin),
      pin(input.code),
      pin(input.handle),
      copy(input.credential, mib),
      pin(input.seed),
      packet,
      copy(input.evidence, 16 * mib),
    ],
  };
  return openReview(source, signal, timeoutMs, job);
}

async function openReview(
  source: DraftSource,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  job: Extract<Job, { kind: "select" | "begin" }>,
): Promise<Review | Refusal> {
  const worker = channel(source, signal, timeoutMs);
  try {
    const b = await worker.send(job);
    const error = refusal(b);
    if (error) {
      worker.stop();
      return error;
    }
    if (b.length <= 36 || b.length > mib + 36 || new DataView(b.buffer).getUint32(0) !== 0x53565031)
      throw Error("wasm-reply");
    return {
      ok: true,
      tracker: b.slice(4, 36),
      signingInput: b.slice(36),
      finish: worker.finish,
      cancel: worker.cancel,
    };
  } catch (error) {
    worker.stop();
    throw error;
  }
}
