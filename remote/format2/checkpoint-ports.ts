// Public test-election coordinator only. Its caller authenticates the
// definition, the proposed history and the association of names with keys.
import { hash } from "node:crypto";
import { frame, operatorBytes, setupReport } from "./recording.ts";

/** The only checkpoint capability handed to the coordinator. Each deployment
 * controls the authorization and durable policy of its own signers. */
export interface CheckpointSigner {
  readonly publicKey: Uint8Array;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

interface TimedSigner {
  readonly signer: CheckpointSigner;
  readonly signedAt: number;
}

export interface CheckpointPorts {
  readonly mode: "test";
  readonly origin: string;
  readonly text: Uint8Array;
  readonly intake: TimedSigner;
  readonly witnesses: readonly (TimedSigner & { readonly name: string })[];
}

/** Intake is slot zero. A caller resuming an interrupted operation must
 * match the digest and verify each retained signature before advancing.
 * This adapter does not journal requests or limit calls to a signing key. */
export interface PreparedCheckpointPorts {
  readonly length: number;
  readonly digest: string;
  sign(index: number): Promise<Buffer>;
  verify(index: number, signature: Uint8Array): Promise<void>;
  finish(signatures: readonly Uint8Array[]): Promise<Buffer>;
}

const signatureSize = 3405;
function signature(raw: unknown): Uint8Array {
  if (!(raw instanceof Uint8Array) || raw.length > signatureSize) throw Error("limits.exceeded");
  if (raw.length !== signatureSize) throw Error("invalid-wire");
  return raw;
}

/** Lean checks the text and roster before any callback. Bind all messages
 * and callbacks once, even when the supervisor resumes with saved parts. */
export async function prepareCheckpointPorts(
  request: CheckpointPorts,
): Promise<PreparedCheckpointPorts> {
  const { origin, intake, witnesses } = request;
  const count = Array.isArray(witnesses) ? witnesses.length : 0;
  if (request.mode !== "test" || count < 1 || count >= 100)
    throw Error("Invalid test checkpoint request");
  const signers = Array.from({ length: count + 1 }, (_, index) => {
    const member =
      index === 0
        ? { name: origin, signer: intake.signer, signedAt: intake.signedAt }
        : witnesses[index - 1];
    if (!member) throw Error("Invalid test checkpoint signer");
    const { name, signedAt, signer } = member;
    if (
      typeof name !== "string" ||
      name.length > 255 ||
      !Number.isSafeInteger(signedAt) ||
      signedAt < 0
    )
      throw Error("Invalid test checkpoint signer");
    const encoded = Buffer.from(name);
    if (encoded.toString() !== name) throw Error("Invalid test checkpoint name");
    const time = Buffer.alloc(8);
    time.writeBigUInt64BE(BigInt(signedAt));
    return {
      sign: signer.sign.bind(signer),
      fields: [frame(encoded, 255), frame(signer.publicKey, 2049), frame(time, 8)],
    };
  });
  const n = Buffer.alloc(4);
  n.writeUInt32BE(signers.length);
  const input = Buffer.concat([frame(request.text, 318), n, ...signers.flatMap((s) => s.fields)]);
  const prepared = await setupReport(undefined, "prepare-checkpoint", input);
  const messages = prepared["messages"];
  if (
    Object.keys(prepared).length !== 1 ||
    !Array.isArray(messages) ||
    messages.length !== signers.length
  )
    throw Error("verifier-failure");
  const parts = signers.map(({ sign }, i) => ({ sign, message: operatorBytes(messages[i], 600) }));
  function at(index: number) {
    const part = Number.isInteger(index) && index >= 0 && index < parts.length && parts[index];
    if (!part) throw Error("invalid-wire");
    return part;
  }
  return Object.freeze({
    length: parts.length,
    digest: hash("sha256", input),
    async sign(index: number) {
      const part = at(index);
      const raw = await part.sign(new Uint8Array(part.message));
      const copy = Buffer.alloc(signatureSize);
      copy.set(signature(raw));
      return copy;
    },
    async verify(index: number, raw: Uint8Array) {
      at(index);
      const slot = Buffer.alloc(4);
      slot.writeUInt32BE(index);
      const report = await setupReport(
        undefined,
        "verify-checkpoint-part",
        Buffer.concat([input, slot, frame(signature(raw), signatureSize)]),
      );
      if (Object.keys(report).length !== 1 || report["verified"] !== true)
        throw Error("verifier-failure");
    },
    async finish(signatures: readonly Uint8Array[]) {
      if (!Array.isArray(signatures) || signatures.length !== parts.length)
        throw Error("invalid-wire");
      const frames = parts.map((_, i) => frame(signature(signatures[i]), signatureSize));
      const reply = await setupReport(
        undefined,
        "finish-checkpoint",
        Buffer.concat([input, ...frames]),
      );
      if (Object.keys(reply).length !== 1) throw Error("verifier-failure");
      return operatorBytes(reply["note"], 1024 * 1024);
    },
  });
}

/** The ordinary one-shot coordinator still requests all signatures in
 * parallel. Lean verifies the complete assembled note in either path. */
export async function signWithCheckpointPorts(
  request: CheckpointPorts,
): Promise<Uint8Array<ArrayBuffer>> {
  const prepared = await prepareCheckpointPorts(request);
  const signatures = await Promise.all(
    Array.from({ length: prepared.length }, (_, i) => prepared.sign(i)),
  );
  return new Uint8Array(await prepared.finish(signatures));
}
