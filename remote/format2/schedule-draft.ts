// Prepare a proposed extension for the private supervisor. Installation and
// activation have separate authorization and a separate witnessed checkpoint.
import type { TestAuthorities } from "./authorities.ts";
import {
  frame,
  operatorBytes,
  proposeSchedule,
  schedulePayload,
  setupReport,
  type Pins,
} from "./recording.ts";

export async function draftExtension(
  pins: Pins,
  prior: Buffer,
  closes: number,
  notice: string,
  signers: Pick<TestAuthorities, "issuer" | "reviewer">,
): Promise<{ body: Buffer; definition: Buffer }> {
  if (
    !Number.isSafeInteger(closes) ||
    closes < 0 ||
    typeof notice !== "string" ||
    !notice ||
    notice.length > 256 ||
    !notice.isWellFormed() ||
    Buffer.byteLength(notice, "utf8") > 256
  )
    throw Error("invalid-wire");
  const scope = { definition: pins.definition, election: pins.election };
  const history = frame(prior);
  const seconds = Buffer.alloc(8);
  seconds.writeBigUInt64BE(BigInt(closes));
  const request = Buffer.concat([history, frame(seconds), frame(Buffer.from(notice), 256)]);
  const issuer = signers.issuer.record,
    reviewer = signers.reviewer.record;
  const prepared = await setupReport(scope, "prepare-schedule-extension", request);
  if (Object.keys(prepared).length !== 2) throw Error("verifier-failure");
  const definition = operatorBytes(prepared["definition"], 1 << 20);
  const message = operatorBytes(prepared["message"], 1 << 20);
  const signatures = [];
  for (const signer of [issuer, reviewer]) {
    const signature = await signer.sign("definition-amend", Buffer.from(message), scope.election);
    signatures.push(frame(signature, 19629));
  }
  const assembled = await setupReport(
    scope,
    "assemble-schedule-extension",
    Buffer.concat([request, ...signatures]),
  );
  if (
    Object.keys(assembled).length !== 2 ||
    !definition.equals(operatorBytes(assembled["definition"], 1 << 20))
  )
    throw Error("verifier-failure");
  const body = operatorBytes(assembled["body"], 1 << 20);
  const verified = await proposeSchedule(
    scope,
    history.subarray(4),
    schedulePayload(body),
    definition,
  );
  if (verified.closes !== closes) throw Error("schedule-mismatch");
  return { body, definition };
}
