// Test-election key holder. Only its trusted supervisor may issue writer
// capabilities or administer the fence. Election rows keep their normal wire format.
import { createHash } from "node:crypto";
import type { AuthoritySigner } from "./authorities.ts";
import { requestLimit, responseLimit } from "./close-custody.ts";
import type { SignedRow } from "./close.ts";
import { closeContext } from "./finalize.ts";
import { frame, operatorBytes, setupReport, type Head, type Pins } from "./recording.ts";

export interface CountSignerBinding {
  pins: Pins;
  head: Head;
  historyDigest: string;
  reservationId: string;
  closeId: string;
  keyDigest: string;
}
export interface CountSignRequest {
  binding: CountSignerBinding;
  request: Buffer;
  index: number;
  prior: readonly Buffer[];
  statement: Buffer;
}
export interface CountSignerState {
  writer: string;
  generation: number;
  gate: "active" | "draining" | "fenced";
  slots: { id: string; pair: Buffer | null }[];
}
export interface CountSignerStore {
  readonly binding: CountSignerBinding;
  atomic<T>(work: (state: CountSignerState, save: (next: CountSignerState) => void) => T): T;
}
export interface CountAuthorization {
  (
    binding: CountSignerBinding,
    writer: string,
    generation: number,
    request: CountSignRequest,
  ): void;
  /** Re-derive the candidate from the trusted close before taking a signer lock. */
  approve(command: CountSignRequest): Promise<void>;
  /** Authenticate the entire signed prefix against the election’s verified close. */
  verifyPair(command: CountSignRequest, row: SignedRow): Promise<void>;
}
export interface CountSignerHooks {
  afterGrant?(): void | Promise<void>;
  afterKey?(): void | Promise<void>;
  afterRetain?(): void | Promise<void>;
  authorizePromotion?(
    binding: CountSignerBinding,
    writer: string,
    generation: number,
    nextWriter: string,
    state: CountSignerState,
  ): void;
}
export interface TestCountSigner {
  writer(name: string, generation: number): (request: CountSignRequest) => Promise<SignedRow>;
  fence(writer: string, generation: number): void;
  acknowledgeFence(writer: string, generation: number): void;
  promote(writer: string, generation: number, nextWriter: string): void;
}

const limit = responseLimit("counts");
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error("invalid-count-signer");
}
function match(ok: unknown): asserts ok {
  if (!ok) throw Error("count-signer-mismatch");
}
function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest();
}
export function copyCountSignerBinding(b: CountSignerBinding): CountSignerBinding {
  valid(
    b &&
      b.pins &&
      b.head &&
      Number.isSafeInteger(b.head.size) &&
      b.head.size >= 1 &&
      b.head.size <= 256,
  );
  for (const hex of [
    b.pins.definition,
    b.pins.election,
    b.head.root,
    b.historyDigest,
    b.reservationId,
    b.closeId,
    b.keyDigest,
  ])
    valid(typeof hex === "string" && /^[0-9a-f]{64}$/.test(hex));
  return Object.freeze({
    pins: Object.freeze({ definition: b.pins.definition, election: b.pins.election }),
    head: Object.freeze({ size: b.head.size, root: b.head.root }),
    historyDigest: b.historyDigest,
    reservationId: b.reservationId,
    closeId: b.closeId,
    keyDigest: b.keyDigest,
  });
}
function sameBinding(a: CountSignerBinding, b: CountSignerBinding) {
  return (
    a.pins.definition === b.pins.definition &&
    a.pins.election === b.pins.election &&
    a.head.size === b.head.size &&
    a.head.root === b.head.root &&
    a.historyDigest === b.historyDigest &&
    a.reservationId === b.reservationId &&
    a.closeId === b.closeId &&
    a.keyDigest === b.keyDigest
  );
}
function bounded(b: Buffer, max: number): Buffer {
  valid(Buffer.isBuffer(b) && b.length > 0 && b.length <= max);
  return Buffer.from(b);
}
function field(data: Buffer, offset: number, max: number): Buffer {
  valid(offset + 4 <= data.length);
  const size = data.readUInt32BE(offset);
  valid(size > 0 && size <= max && offset + 4 + size <= data.length);
  return data.subarray(offset + 4, offset + 4 + size);
}
export function unpackCountPair(bytes: Buffer): SignedRow {
  valid(Buffer.isBuffer(bytes) && bytes.length <= limit);
  const entry = field(bytes, 0, 65535);
  const body = field(bytes, 4 + entry.length, limit);
  valid(8 + entry.length + body.length === bytes.length);
  return { entry: Buffer.from(entry), body: Buffer.from(body) };
}
function inspect(input: CountSignRequest, binding: CountSignerBinding) {
  valid(input && typeof input === "object");
  match(sameBinding(copyCountSignerBinding(input.binding), binding));
  const { index } = input;
  valid(
    Number.isInteger(index) &&
      index >= 0 &&
      index < 256 &&
      Array.isArray(input.prior) &&
      input.prior.length === index,
  );
  const request = bounded(input.request, requestLimit("counts"));
  const statement = bounded(input.statement, limit);
  let remaining = limit;
  const supplied: readonly Buffer[] = input.prior;
  const prior = supplied.map((r) => {
    const bytes = bounded(r, remaining);
    remaining -= bytes.length;
    return bytes;
  });
  const context = field(request, 0, 1024);
  match(
    (["rehearsal", "external"] as const).some((m) =>
      closeContext(binding.pins, binding.head, m).equals(request.subarray(0, 4 + context.length)),
    ),
  );
  const stage = field(request, 4 + context.length, 32);
  match(stage.equals(Buffer.from("counts")));
  const raw = field(request, 8 + context.length + stage.length, limit);
  valid(12 + context.length + stage.length + raw.length === request.length);
  // Fixed-width component digests and an explicit index bind each slot to
  // the entire authorized batch and the exact ordered signed predecessor.
  const batch = digest(request);
  const prefix = createHash("sha256");
  const ids: string[] = [];
  let offset = 0;
  let n = 0;
  while (offset < raw.length) {
    valid(n < 256);
    const message = field(raw, offset, limit);
    if (n <= index) {
      if (n === index) match(message.equals(statement));
      const ordinal = Buffer.alloc(4);
      ordinal.writeUInt32BE(n);
      ids.push(
        createHash("sha256")
          .update("SafeVote/test-count-signer/1\0")
          .update(batch)
          .update(ordinal)
          .update(prefix.copy().digest())
          .update(digest(message))
          .digest("hex"),
      );
      if (n < index) {
        const pair = prior[n];
        valid(pair);
        prefix.update(pair);
      }
    }
    offset += 4 + message.length;
    n++;
  }
  match(index < n);
  return {
    evidence: { binding: copyCountSignerBinding(binding), request, index, prior, statement },
    ids,
    remaining,
  };
}
function requireIdentity(s: CountSignerState, writer: string, generation: number) {
  match(s.writer === writer && s.generation === generation);
}
function requirePrior(s: CountSignerState, r: CountSignRequest, ids: string[]) {
  match(s.slots.length === r.index || s.slots.length === r.index + 1);
  for (const [i, bytes] of r.prior.entries()) {
    const slot = s.slots[i];
    match(slot && slot.id === ids[i] && slot.pair?.equals(bytes));
  }
  const slot = s.slots[r.index];
  if (slot) match(slot.id === ids[r.index]);
  return slot;
}

/** The store and authorize callback come from trusted provisioning. A writer
 * capability is handed only to its authenticated caller. */
export function makeTestCountSigner(
  store: CountSignerStore,
  key: AuthoritySigner,
  authorize: CountAuthorization,
  hooks: CountSignerHooks = {},
): TestCountSigner {
  const binding = copyCountSignerBinding(store.binding);
  const publicKey = key.publicKey;
  valid(
    publicKey instanceof Uint8Array &&
      publicKey.length === 2097 &&
      typeof authorize === "function" &&
      typeof authorize.approve === "function" &&
      typeof authorize.verifyPair === "function",
  );
  match(digest(publicKey).toString("hex") === binding.keyDigest);
  const sign = key.sign.bind(key);
  function atomic<T>(work: (s: CountSignerState, save: (next: CountSignerState) => void) => T): T {
    return store.atomic((s, save) => {
      match(sameBinding(binding, copyCountSignerBinding(store.binding)));
      return work(s, save);
    });
  }
  async function signRequest(
    writer: string,
    generation: number,
    input: CountSignRequest,
  ): Promise<SignedRow> {
    const { evidence, ids, remaining } = inspect(input, binding);
    const { index, statement } = evidence;
    const last = ids[index];
    valid(last);
    match((await authorize.approve(evidence)) === undefined);
    const framed = frame(statement);
    const prepared = await setupReport(binding.pins, "prepare-record", framed);
    match(prepared["role"] === "count");
    const message = operatorBytes(prepared["message"], limit);
    function authorizeCaller(s: CountSignerState) {
      requireIdentity(s, writer, generation);
      match(s.gate === "active");
      match(authorize(binding, writer, generation, evidence) === undefined);
      return requirePrior(s, evidence, ids);
    }
    const saved = atomic((s, save) => {
      const slot = authorizeCaller(s);
      if (slot) {
        if (!slot.pair) throw Error("count-signer-unresolved");
        return Buffer.from(slot.pair);
      }
      save({ ...s, slots: [...s.slots, { id: last, pair: null }] });
      return null;
    });
    function release(pair: Buffer) {
      return atomic((s) => {
        const slot = authorizeCaller(s);
        match(slot && slot.pair && slot.pair.equals(pair));
        return unpackCountPair(slot.pair);
      });
    }
    if (saved) {
      match((await authorize.verifyPair(evidence, unpackCountPair(saved))) === undefined);
      return release(saved);
    }
    await hooks.afterGrant?.();
    // An acknowledged fence cannot pass this durable intent. The key service
    // completes this admitted operation, including when a fence is draining.
    atomic((s) => {
      requireIdentity(s, writer, generation);
      match(s.gate !== "fenced" && requirePrior(s, evidence, ids)?.pair === null);
      match(authorize(binding, writer, generation, evidence) === undefined);
    });
    const signature = await sign("count-row", message, binding.pins.election);
    await hooks.afterKey?.();
    const row = await setupReport(
      binding.pins,
      "attach-record",
      Buffer.concat([framed, frame(signature, 19629)]),
    );
    const entry = operatorBytes(row["entry"], 65535);
    const body = operatorBytes(row["body"], limit);
    valid(8 + entry.length + body.length <= remaining);
    const pair = Buffer.concat([frame(entry, 65535), frame(body)]);
    // Matching the attachment to its unsigned message is insufficient. Verify
    // its count-authority signature and election membership before retaining it.
    match((await authorize.verifyPair(evidence, unpackCountPair(pair))) === undefined);
    atomic((s, save) => {
      requireIdentity(s, writer, generation);
      match(s.gate !== "fenced" && requirePrior(s, evidence, ids)?.pair === null);
      save({ ...s, slots: s.slots.with(index, { id: last, pair }) });
    });
    await hooks.afterRetain?.();
    return release(pair);
  }
  return {
    writer(name, generation) {
      valid(
        typeof name === "string" &&
          /^[a-z_][a-z0-9_]{0,62}$/.test(name) &&
          (generation === 0 || generation === 1),
      );
      return (request) => signRequest(name, generation, request);
    },
    fence(writer, generation) {
      atomic((s, save) => {
        requireIdentity(s, writer, generation);
        if (s.gate === "active") save({ ...s, gate: "draining" });
      });
    },
    acknowledgeFence(writer, generation) {
      atomic((s, save) => {
        requireIdentity(s, writer, generation);
        match(s.gate !== "active");
        if (s.slots.some((slot) => slot.pair === null)) throw Error("count-signer-unresolved");
        if (s.gate === "draining") save({ ...s, gate: "fenced" });
      });
    },
    promote(writer, generation, nextWriter) {
      atomic((s, save) => {
        requireIdentity(s, writer, generation);
        match(
          s.gate === "fenced" &&
            s.generation === 0 &&
            nextWriter !== writer &&
            typeof nextWriter === "string" &&
            /^[a-z_][a-z0-9_]{0,62}$/.test(nextWriter) &&
            s.slots.every((slot) => slot.pair !== null),
        );
        match(
          hooks.authorizePromotion &&
            hooks.authorizePromotion(binding, writer, generation, nextWriter, s) === undefined,
        );
        save({ ...s, writer: nextWriter, generation: 1, gate: "active" });
      });
    },
  };
}
