// Test election authority. Voter devices supply an already verified roll.
// No voter signing capability is passed in or returned by this module.
import { createHash } from "node:crypto";
import {
  consumeEnrollment,
  requireEnrollmentScope,
  type EnrollmentScope,
  type VoterKeys,
} from "./enrollment-proof.ts";
import { signWithCheckpointPorts, type CheckpointSigner } from "./checkpoint-ports.ts";
import type { AuthoritySigner, TestAuthorities } from "./authorities.ts";
import { frame, operatorBytes, setupReport, type Pins } from "./recording.ts";
import { isFields } from "../fields.ts";
import type { Operators } from "./operator.ts";
import { scheduleFields, type TestSchedule } from "./schedule.ts";
import { ballotProfileFields, tallyFields, type TestBallotProfile } from "./ballot-profile.ts";

export interface PublicAccount {
  readonly handle: Buffer;
  readonly credential: Buffer;
}
/** The two independently callable checkpoint keys for this test election. */
export interface CheckpointKeys {
  readonly origin: string;
  readonly name: string;
  readonly intake: CheckpointSigner;
  readonly witness: CheckpointSigner;
  now(): number;
}
export interface PublicElection {
  readonly checkpointKeys: CheckpointKeys;
  readonly pins: Pins;
  readonly history: Buffer;
  readonly reissue: Buffer;
  readonly primary: PublicAccount;
  readonly second: PublicAccount;
  readonly replacement: PublicAccount;
  readonly votingKeyDigest: string;
  readonly canvassKeyDigest: string;
  readonly operators: Operators;
}

// Pin public bytes and callbacks before the first await. Even if a host
// rotates a key mid-ceremony, its replies must match the original definition.
function publicBytes(key: Uint8Array, width: number) {
  if (!(key instanceof Uint8Array) || key.length !== width) throw Error("invalid-authority-key");
  return Buffer.from(key);
}
function capture(port: AuthoritySigner, width: number): AuthoritySigner {
  return { publicKey: publicBytes(port.publicKey, width), sign: port.sign.bind(port) };
}
function checkpoint(port: CheckpointSigner): CheckpointSigner {
  return { publicKey: publicBytes(port.publicKey, 2049), sign: port.sign.bind(port) };
}
function pair(port: TestAuthorities["issuer"]) {
  return { row: capture(port.row, 2049), record: capture(port.record, 2097) };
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
function signer(pins: Pins, role: "voting" | "canvass" | "count", key: AuthoritySigner) {
  return async (statement: Uint8Array) => {
    const input = frame(statement);
    const request = await setupReport(pins, "prepare-record", input);
    if (request["role"] !== role) throw Error("unexpected-role");
    const message = operatorBytes(request["message"], 16 * 1024 * 1024);
    const signature = await key.sign(
      role === "count" ? "count-row" : "close-row",
      message,
      pins.election,
    );
    const result = await setupReport(
      pins,
      "attach-record",
      Buffer.concat([input, frame(signature, 19629)]),
    );
    return {
      entry: operatorBytes(result["entry"], 65535),
      body: operatorBytes(result["body"], 16 * 1024 * 1024),
    };
  };
}

export type { TestSchedule } from "./schedule.ts";
export { ballotProfileFields, type TestBallotProfile } from "./ballot-profile.ts";

export interface TestProposal {
  readonly title: string;
  readonly question: string;
  readonly schedule?: TestSchedule;
  readonly ballotProfile?: TestBallotProfile;
  readonly tally?: "open";
  readonly salt: Uint8Array;
  readonly registrations: readonly {
    readonly handle: Uint8Array;
    readonly style: "east" | "west";
  }[];
}

type ProposalOptions = Pick<TestProposal, "schedule" | "ballotProfile" | "tally">;

/** The open rehearsal has a manual close and the ordinary hybrid credentials. */
export function proposalOptions(proposal: TestProposal): ProposalOptions {
  return {
    ...tallyFields(proposal),
    ...scheduleFields(proposal),
    ...ballotProfileFields(proposal),
  };
}

function scheduleFrame({ schedule, ballotProfile }: ProposalOptions) {
  const profileTag = ballotProfile === "mixed-test" ? 0x80 : 0;
  if (!schedule) return frame(Buffer.of(profileTag));
  const bytes = Buffer.alloc(33);
  bytes[0] = profileTag | 1;
  bytes.writeBigUInt64BE(BigInt(schedule.opens), 1);
  bytes.writeBigUInt64BE(BigInt(schedule.closes), 9);
  bytes.writeBigUInt64BE(BigInt(schedule.publicUntil), 17);
  bytes.writeBigUInt64BE(BigInt(schedule.archiveUntil), 25);
  return frame(bytes);
}

function labelFrame(value: string) {
  if (typeof value !== "string" || value.length > 256 || !value.isWellFormed())
    throw Error("invalid-wire");
  return frame(Buffer.from(value), 256);
}
function proposalFrames(proposal: TestProposal, options: ProposalOptions) {
  if (!Array.isArray(proposal.registrations) || proposal.registrations.length !== 3)
    throw Error("invalid-wire");
  return [
    labelFrame(proposal.title),
    labelFrame(proposal.question),
    scheduleFrame(options),
    frame(proposal.salt, 32),
    ...proposal.registrations.flatMap(
      ({ handle, style }: TestProposal["registrations"][number]) => [
        frame(handle, 32),
        labelFrame(style),
      ],
    ),
  ];
}

// Prepare once for enrollment and again from the actual setup inputs.
// No signing callback is invoked until both Lean results agree.
async function prepare(
  proposal: TestProposal,
  signers: TestAuthorities,
  voterKeys: readonly Uint8Array[],
  proof?: Buffer,
) {
  const options = proposalOptions(proposal);
  const issuer = pair(signers.issuer),
    reviewer = pair(signers.reviewer),
    intake = checkpoint(signers.intake),
    witness = checkpoint(signers.witness),
    witnessRecord = capture(signers.witnessRecord, 2097),
    authority = pair(signers.authority),
    east = pair(signers.east),
    west = pair(signers.west);
  const keys = Buffer.concat([
    ...proposalFrames(proposal, options),
    ...[
      issuer.row.publicKey,
      issuer.record.publicKey,
      reviewer.row.publicKey,
      reviewer.record.publicKey,
      intake.publicKey,
      witness.publicKey,
      witnessRecord.publicKey,
      authority.row.publicKey,
      authority.record.publicKey,
      east.row.publicKey,
      east.record.publicKey,
      west.row.publicKey,
      west.record.publicKey,
      ...voterKeys,
    ].map((k) => frame(k, 2097)),
    ...(proof ? [proof] : []),
  ]);
  const open = options.tally === "open";
  const review = open ? "review-open-test" : "review-test";
  const prepareProof = open ? "prepare-open-test" : "prepare-test";
  const plan = await setupReport(undefined, proof ? prepareProof : review, keys);
  const pins = Object.freeze({
    definition: digest(plan["definition"]),
    election: digest(plan["election"]),
  });
  const scope = Object.freeze({
    definition: pins.definition,
    roll: digest(plan["roll"]),
    code: pins.election,
  });
  return {
    open,
    scope,
    pins,
    keys,
    plan,
    issuer,
    reviewer,
    intake,
    witness,
    witnessRecord,
    authority,
    east,
    west,
  };
}

export async function enrollmentScope(
  proposal: TestProposal,
  signers: TestAuthorities,
  voterKeys: readonly Uint8Array[],
): Promise<EnrollmentScope> {
  return (await prepare(proposal, signers, voterKeys)).scope;
}

/** The test ceremony uses public guardian exponents. */
export async function provisionTestElection(
  roll: VoterKeys,
  signers: TestAuthorities,
  proposal: TestProposal,
): Promise<PublicElection> {
  const evidence = consumeEnrollment(roll.scope, roll);
  const {
    open,
    scope,
    pins,
    keys,
    plan,
    issuer,
    reviewer,
    intake,
    witness,
    witnessRecord,
    authority,
    east,
    west,
  } = await prepare(proposal, signers, evidence.keys, evidence.proof);
  requireEnrollmentScope(roll.scope, scope);
  // Bind each role to a reviewed pin independently of the requested message.
  // Lean derives the ceremony and lock context from the definition pin.
  const roles = [
    ["east-row", "ceremony-commit", east.row, pins.definition],
    ["west-row", "ceremony-commit", west.row, pins.definition],
    ["east-row", "ceremony-share", east.row, pins.definition],
    ["west-row", "ceremony-share", west.row, pins.definition],
    ["east-record", "ceremony-final", east.record, pins.definition],
    ["west-record", "ceremony-final", west.record, pins.definition],
    ["issuer-record", "lock", issuer.record, pins.definition],
    ["reviewer-record", "lock", reviewer.record, pins.definition],
    ["issuer-row", "roll-amend", issuer.row, pins.election],
    ["reviewer-row", "roll-amend", reviewer.row, pins.election],
  ] as const;
  const requests = plan["requests"];
  if (!Array.isArray(requests) || requests.length !== roles.length) throw Error("verifier-failure");
  const jobs = roles.map(([role, kind, key, pin], index) => {
    const request: unknown = requests[index];
    if (!isFields(request) || request["role"] !== role || request["kind"] !== kind)
      throw Error("unexpected-role");
    return { key, kind, pin, message: operatorBytes(request["message"], 1048576) };
  });
  // A signer can be a single serialized device. Never overlap two
  // operations on it or start another request after a refusal.
  const signatures: Buffer[] = [];
  for (const { key, kind, pin, message } of jobs)
    signatures.push(frame(await key.sign(kind, message, pin), 19629));
  const signed = Buffer.concat([keys, ...signatures]);
  const checkpointProposal = await setupReport(
    pins,
    open ? "propose-open-test" : "propose-test",
    signed,
  );
  const checkpointKeys: CheckpointKeys = {
    origin: "log.example/lock",
    name: "witness.example/review",
    intake: checkpoint(intake),
    witness: checkpoint(witness),
    now: () => Math.floor(Date.now() / 1000),
  };
  const attest = async (text: Uint8Array) => {
    const signedAt = checkpointKeys.now();
    return Buffer.from(
      await signWithCheckpointPorts({
        mode: "test",
        origin: checkpointKeys.origin,
        text,
        intake: { signer: intake, signedAt },
        witnesses: [{ signer: witness, name: checkpointKeys.name, signedAt }],
      }),
    );
  };
  const note = await attest(operatorBytes(checkpointProposal["checkpoint"], 318));
  const final = await setupReport(
    pins,
    open ? "finish-open-test" : "finish-test",
    Buffer.concat([signed, frame(note)]),
  );
  const voters = final["voters"];
  if (!Array.isArray(voters) || voters.length !== 4) throw Error("verifier-failure");
  return {
    pins,
    checkpointKeys,
    history: operatorBytes(final["history"], 16 * 1024 * 1024),
    reissue: operatorBytes(final["reissue"], 1048576),
    primary: account(voters[0]),
    second: account(voters[2]),
    replacement: account(voters[3]),
    canvassKeyDigest: createHash("sha256").update(authority.record.publicKey).digest("hex"),
    votingKeyDigest: createHash("sha256").update(witnessRecord.publicKey).digest("hex"),
    operators: {
      voting: signer(pins, "voting", witnessRecord),
      canvass: signer(pins, "canvass", authority.record),
      count: signer(pins, "count", authority.record),
      witness: attest,
    },
  };
}
