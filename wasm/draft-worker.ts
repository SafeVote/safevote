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
  | { kind: "challenge"; fields: [Bytes, Bytes] }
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
  challenge(statement: Uint8Array, tracker: Uint8Array): Promise<boolean>;
  cancel(): Promise<void>;
}
const mib = 1024 * 1024;
function clear(bytes: Uint8Array | undefined) {
  // Transferred buffers have already detached. The receiving thread owns them.
  if (bytes?.byteLength) bytes.fill(0);
}

// Construct and post synchronously. Even if validation, worker setup or
// postMessage throws, clear every private allocation still owned by this side.
interface Inputs {
  copy: (input: Uint8Array, max: number, exact?: boolean) => Bytes;
  pin: (input: Uint8Array) => Bytes;
  own: (bytes: Bytes) => Bytes;
}
function dispatch<T>(post: (inputs: Inputs) => Promise<T>): Promise<T> {
  const owned: Bytes[] = [];
  function own(bytes: Bytes) {
    owned.push(bytes);
    return bytes;
  }
  function copy(input: Uint8Array, max: number, exact = false) {
    if (
      !(input instanceof Uint8Array) ||
      !(input.buffer instanceof ArrayBuffer) ||
      input.byteLength > max ||
      (exact && input.byteLength !== max)
    )
      throw RangeError("invalid-draft-input");
    return own(new Uint8Array(input));
  }
  try {
    return post({ copy, pin: (input) => copy(input, 32, true), own });
  } finally {
    for (const bytes of owned) clear(bytes);
  }
}
export function isReviewReply(b: Uint8Array): boolean {
  return (
    b.length > 36 &&
    b.length <= mib + 36 &&
    new DataView(b.buffer, b.byteOffset, b.length).getUint32(0) === 0x53565031
  );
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

/** Trusted host transport. Each factory starts a fresh, isolated worker.
 * postMessage transfers synchronously and replies give the host ownership. */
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
  let closed: Error | undefined;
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
    closed = error;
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
  function checkActive() {
    if (signal?.aborted || (browser && document.hidden)) abort();
    if (closed) throw closed;
  }
  function receive(data: unknown) {
    const reply =
      data &&
      typeof data === "object" &&
      "reply" in data &&
      data.reply instanceof Uint8Array &&
      data.reply.buffer instanceof ArrayBuffer
        ? data.reply
        : undefined;
    try {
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
        !reply?.length ||
        reply.length > 16 * mib
      ) {
        stop(Error("wasm-reply"));
        return;
      }
      const copy = new Uint8Array(reply);
      clearTimeout(pending.timer);
      pending.resolve(copy);
      pending = undefined;
    } catch {
      // A failed allocation in a message listener cannot reject send() by itself.
      stop(Error("wasm-worker"));
    } finally {
      clear(reply);
    }
  }
  try {
    worker.subscribe(receive, () => stop(Error("wasm-worker")));
    checkActive();
  } catch (error) {
    stop();
    throw error;
  }
  function send(job: Job): Promise<Bytes> {
    checkActive();
    if (pending) throw Error("session.consumed");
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
    let bytes: Bytes | undefined;
    try {
      bytes = await dispatch(({ copy, pin }) =>
        send({
          kind: "finish",
          fields: [
            pin(request.pin),
            pin(request.code),
            copy(request.evidence, 16 * mib),
            copy(request.signature, 3405),
          ],
        }),
      );
      checkActive();
      const error = refusal(bytes);
      if (error) return error;
      checkSubmission(bytes);
      const submission = bytes;
      bytes = undefined;
      return { ok: true, submission };
    } finally {
      clear(bytes);
      stop();
    }
  }
  async function challenge(statement: Uint8Array, tracker: Uint8Array) {
    take();
    let bytes: Bytes | undefined;
    try {
      bytes = await dispatch(({ copy, pin }) =>
        send({ kind: "challenge", fields: [copy(statement, mib), pin(tracker)] }),
      );
      checkActive();
      const result = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      if (result === "matched") return true;
      if (result === "draft-mismatch") return false;
      throw Error("wasm-reply");
    } finally {
      clear(bytes);
      stop();
    }
  }
  async function cancel() {
    take();
    let bytes: Bytes | undefined;
    try {
      bytes = await send({ kind: "cancel", fields: [] });
      checkActive();
      if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== "cancelled")
        throw Error("wasm-reply");
    } finally {
      clear(bytes);
      stop();
    }
  }
  return { send, stop, finish, challenge, cancel, checkActive };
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

function presentationFields(input: PresentationInput, { copy, pin }: Inputs): PresentationFields {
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
  return dispatch((inputs) =>
    readPresentation(source, signal, timeoutMs, {
      kind: "present",
      binary: inputs.copy(binary, 16 * mib),
      fields: presentationFields(input, inputs),
    }),
  );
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
  return dispatch((inputs) =>
    readPresentation(source, signal, timeoutMs, {
      kind: "refresh",
      binary: inputs.copy(binary, 16 * mib),
      fields: [...presentationFields(input, inputs), inputs.copy(input.nextEvidence, 16 * mib)],
    }),
  );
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
  return dispatch((inputs) =>
    readPresentation(source, signal, timeoutMs, {
      kind: "reissue",
      binary: inputs.copy(binary, 16 * mib),
      fields: [
        ...presentationFields(input, inputs),
        inputs.copy(input.nextEvidence, 16 * mib),
        inputs.copy(input.replacement, mib),
      ],
    }),
  );
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function readPresentation(
  source: DraftSource,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  job: Extract<Job, { kind: "present" | "refresh" | "reissue" }>,
): Promise<Refusal | { ok: true; presentation: Bytes }> {
  // The request buffers transfer to the worker. Keep only its two public pins
  // to check all presentation, refresh and credential replacement replies.
  const definition = hex(job.fields[0]),
    election = hex(job.fields[1]);
  const worker = channel(source, signal, timeoutMs);
  let presentation: Bytes | undefined;
  try {
    presentation = await worker.send(job);
    worker.checkActive();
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
      value.version !== 3 ||
      !("definitionPin" in value) ||
      value.definitionPin !== definition ||
      !("electionCode" in value) ||
      value.electionCode !== election ||
      !("mode" in value) ||
      value.mode !== "test"
    )
      throw Error("wasm-reply");
    const result = presentation;
    presentation = undefined;
    return { ok: true, presentation: result };
  } finally {
    clear(presentation);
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
  return dispatch(({ copy, pin }) =>
    openReview(source, signal, timeoutMs, {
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
    }),
  );
}

// Check the transport shape and a lower bound on encoded length before
// allocating JSON. Only Lean interprets identifiers, ordering and vote limits.
function selectionBytes(rows: SelectionInput["selections"], own: Inputs["own"]) {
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
  const packet = own(
    new TextEncoder().encode(prefix + "0".repeat(64) + '",' + JSON.stringify(snapshot) + "]"),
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
  return dispatch(({ copy, pin, own }) => {
    const { packet, digestOffset } = selectionBytes(input.selections, own);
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
  });
}

async function openReview(
  source: DraftSource,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  job: Extract<Job, { kind: "select" | "begin" }>,
): Promise<Review | Refusal> {
  const worker = channel(source, signal, timeoutMs);
  let b: Bytes | undefined;
  try {
    b = await worker.send(job);
    worker.checkActive();
    const error = refusal(b);
    if (error) {
      worker.stop();
      return error;
    }
    if (!isReviewReply(b)) throw Error("wasm-reply");
    return {
      ok: true,
      tracker: b.slice(4, 36),
      signingInput: b.slice(36),
      finish: worker.finish,
      cancel: worker.cancel,
      challenge: worker.challenge,
    };
  } catch (error) {
    worker.stop();
    throw error;
  } finally {
    clear(b);
  }
}
