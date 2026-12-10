// Public test-election coordinator only. Its caller authenticates the
// definition, the proposed history and the association of names with keys.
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

/** Lean checks the proposed text and roster before any callback, then verifies
 * all returned signatures under that same roster. Each signer receives only
 * a detached copy of its own role-specific message. */
export async function signWithCheckpointPorts(
  request: CheckpointPorts,
): Promise<Uint8Array<ArrayBuffer>> {
  if (request.mode !== "test" || !request.witnesses.length || request.witnesses.length >= 100)
    throw Error("Invalid test checkpoint request");
  const { origin, intake, witnesses } = request;
  const signers = [
    { signer: intake.signer, signedAt: intake.signedAt, name: origin },
    ...witnesses,
  ].map(({ name, signedAt, signer }) => {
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
  const messages: unknown = (await setupReport(undefined, "prepare-checkpoint", input))["messages"];
  if (!Array.isArray(messages) || messages.length !== signers.length)
    throw Error("verifier-failure");
  const signatures = await Promise.all(
    signers.map(async ({ sign }, i) => {
      const message = new Uint8Array(operatorBytes(messages[i], 600));
      return frame(await sign(message), 3405);
    }),
  );
  const reply = await setupReport(
    undefined,
    "finish-checkpoint",
    Buffer.concat([input, ...signatures]),
  );
  return new Uint8Array(operatorBytes(reply["note"], 1024 * 1024));
}
