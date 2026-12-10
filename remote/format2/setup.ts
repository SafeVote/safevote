// Test election authority. Voter devices supply an already verified roll.
// No voter signing capability is passed in or returned by this module.
import { consumeEnrollment, type VoterKeys } from "./enrollment-proof.ts";
import { generateTestKey, testPublicKey, signCheckpoint } from "./checkpoint.ts";
import { createTestSigner, type TestSigner } from "./signing.ts";
import { frame, operatorBytes, setupReport, type Pins } from "./recording.ts";
import { isFields } from "../results.ts";
import type { Operators } from "./operator.ts";

export interface PublicAccount {
  readonly handle: Buffer;
  readonly credential: Buffer;
}
export interface PublicElection {
  readonly pins: Pins;
  readonly history: Buffer;
  readonly reissue: Buffer;
  readonly primary: PublicAccount;
  readonly second: PublicAccount;
  readonly replacement: PublicAccount;
  readonly operators: Operators;
}

function pair() {
  return { row: createTestSigner("row"), record: createTestSigner("record") };
}
function digest(s: unknown) {
  if (typeof s !== "string" || !/^[0-9a-f]{64}$/.test(s)) throw Error("verifier-failure");
  return s;
}
function account(item: unknown): PublicAccount {
  if (!isFields(item)) throw Error("verifier-failure");
  const handle = operatorBytes(item["handle"], 32);
  if (handle.length !== 32) throw Error("verifier-failure");
  return {
    handle,
    credential: operatorBytes(item["credential"], 1048576),
  };
}
function signer(pins: Pins, role: "voting" | "canvass" | "count", key: TestSigner) {
  return async (statement: Uint8Array) => {
    const input = frame(statement);
    const request = await setupReport(pins, "prepare-record", input);
    if (request["role"] !== role) throw Error("unexpected-role");
    const message = operatorBytes(request["message"], 16 * 1024 * 1024);
    const signature = key.sign(role === "count" ? "count-row" : "close-row", message);
    const result = await setupReport(
      pins,
      "attach-record",
      Buffer.concat([input, frame(signature)]),
    );
    return {
      entry: operatorBytes(result["entry"], 65535),
      body: operatorBytes(result["body"], 16 * 1024 * 1024),
    };
  };
}

/** Entirely synthetic. The test guardians use publicly known exponents.
 * Every invocation creates distinct signing keys and a new definition pin. */
export async function provisionTestElection(roll: VoterKeys): Promise<PublicElection> {
  const voterKeys = consumeEnrollment(roll);
  const issuer = pair(),
    reviewer = pair(),
    intake = generateTestKey(),
    witness = generateTestKey(),
    witnessRecord = createTestSigner("record"),
    authority = pair(),
    east = pair(),
    west = pair();
  const keys = Buffer.concat(
    [
      issuer.row.publicKey,
      issuer.record.publicKey,
      reviewer.row.publicKey,
      reviewer.record.publicKey,
      testPublicKey(intake),
      testPublicKey(witness),
      witnessRecord.publicKey,
      authority.row.publicKey,
      authority.record.publicKey,
      east.row.publicKey,
      east.record.publicKey,
      west.row.publicKey,
      west.record.publicKey,
      ...voterKeys,
    ].map((k) => frame(k, 2097)),
  );
  const plan = await setupReport(undefined, "prepare-test", keys);
  const pins = Object.freeze({
    definition: digest(plan["definition"]),
    election: digest(plan["election"]),
  });
  // Keep role assignment local. A response cannot ask a key to sign
  // another row type or add an extra request.
  const roles = [
    ["east-row", "ceremony-commit", east.row],
    ["west-row", "ceremony-commit", west.row],
    ["east-row", "ceremony-share", east.row],
    ["west-row", "ceremony-share", west.row],
    ["east-record", "ceremony-final", east.record],
    ["west-record", "ceremony-final", west.record],
    ["issuer-record", "lock", issuer.record],
    ["reviewer-record", "lock", reviewer.record],
    ["issuer-row", "roll-amend", issuer.row],
    ["reviewer-row", "roll-amend", reviewer.row],
  ] as const;
  const requests = plan["requests"];
  if (!Array.isArray(requests) || requests.length !== roles.length) throw Error("verifier-failure");
  const signatures = roles.map(([role, kind, key], index) => {
    const request: unknown = requests[index];
    if (!isFields(request) || request["role"] !== role || request["kind"] !== kind)
      throw Error("unexpected-role");
    return frame(key.sign(kind, operatorBytes(request["message"], 1048576)), 19629);
  });
  const signed = Buffer.concat([keys, ...signatures]);
  const proposal = await setupReport(pins, "propose-test", signed);
  const attest = async (text: Uint8Array) => {
    const signedAt = Math.floor(Date.now() / 1000);
    return Buffer.from(
      await signCheckpoint({
        mode: "test",
        origin: "log.example/lock",
        text,
        intake: { key: intake, signedAt },
        witnesses: [{ key: witness, name: "witness.example/review", signedAt }],
      }),
    );
  };
  const note = await attest(operatorBytes(proposal["checkpoint"], 318));
  const final = await setupReport(pins, "finish-test", Buffer.concat([signed, frame(note)]));
  const voters = final["voters"];
  if (!Array.isArray(voters) || voters.length !== 4) throw Error("verifier-failure");
  return {
    pins,
    history: operatorBytes(final["history"], 16 * 1024 * 1024),
    reissue: operatorBytes(final["reissue"], 1048576),
    primary: account(voters[0]),
    second: account(voters[2]),
    replacement: account(voters[3]),
    operators: {
      voting: signer(pins, "voting", witnessRecord),
      canvass: signer(pins, "canvass", authority.record),
      count: signer(pins, "count", authority.record),
      witness: attest,
    },
  };
}
