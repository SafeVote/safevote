// Test device orchestration. Only the enrollment receipt crosses into setup.
// A failed or interrupted round retires every ephemeral signer it started.
import { randomBytes } from "node:crypto";
import { ballotProfileFields, enrollmentScope, type TestProposal } from "./setup.ts";
import { scheduleFields } from "./schedule.ts";
import type { TestAuthorities } from "./authorities.ts";
import { openTestDevice, type TestDevice } from "./device.ts";
import {
  beginEnrollment,
  requireEnrollmentScope,
  type EnrollmentScope,
  type EnrollmentClaim,
  type VoterKeys,
} from "./enrollment-proof.ts";

/** The second voter owns this key. Only the public enrollment round crosses
 * the boundary. The holder can reconstruct slot 2 with prepareEnrollment. */
export interface ExternalEnrollment {
  readonly publicKey: Uint8Array;
  enroll(
    scope: EnrollmentScope,
    message: Uint8Array,
    challenge: Uint8Array,
    keys: readonly Uint8Array[],
  ): Promise<Uint8Array>;
}

export interface TestRoll {
  readonly keys: VoterKeys;
  readonly primary: TestDevice;
  readonly second: TestDevice;
  readonly replacement: TestDevice;
  bind(code: string): Promise<void>;
  close(): Promise<void>;
}
export function freshTestProposal(): TestProposal {
  const handles = Array.from({ length: 3 }, () => randomBytes(32)).toSorted((a, b) =>
    Buffer.compare(a, b),
  );
  return {
    title: "Cedar County library vote",
    question: "Should the library open on Sundays?",
    salt: randomBytes(32),
    registrations: handles.map((handle, i) => ({ handle, style: i === 2 ? "east" : "west" })),
  };
}
export interface PendingRoll {
  readonly scope: EnrollmentScope;
  readonly proposal: TestProposal;
  enroll(approved: EnrollmentScope, claim: EnrollmentClaim): Promise<TestRoll>;
  close(): Promise<void>;
}

// Buffers cannot be frozen. Neither the original proposal nor a copy exposed
// for review may alias the private snapshot, even through a pooled buffer.
function exact(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw Error("invalid-wire");
  const result = Buffer.alloc(32);
  result.set(bytes);
  return result;
}
function copyProposal(proposal: TestProposal): TestProposal {
  const { title, question, salt, registrations } = proposal;
  if (!Array.isArray(registrations) || registrations.length !== 3) throw Error("invalid-wire");
  return {
    title,
    question,
    ...scheduleFields(proposal),
    ...ballotProfileFields(proposal),
    salt: exact(salt),
    registrations: Array.from(
      registrations,
      ({ handle, style }: TestProposal["registrations"][number]) => ({
        handle: exact(handle),
        style,
      }),
    ),
  };
}

// Review needs just the authority roster. Capture the public components before
// opening the devices and make an accidental signing request fail closed.
function snapshot({ publicKey }: { readonly publicKey: Uint8Array }) {
  if (
    !(publicKey instanceof Uint8Array) ||
    (publicKey.length !== 2049 && publicKey.length !== 2097)
  )
    throw Error("invalid-authority-key");
  return {
    publicKey: new Uint8Array(publicKey),
    async sign(): Promise<never> {
      throw Error("unexpected-role");
    },
  };
}
function reviewPair({ row, record }: TestAuthorities["issuer"]) {
  return { row: snapshot(row), record: snapshot(record) };
}
function reviewKeys(ports: TestAuthorities): TestAuthorities {
  return {
    issuer: reviewPair(ports.issuer),
    reviewer: reviewPair(ports.reviewer),
    authority: reviewPair(ports.authority),
    east: reviewPair(ports.east),
    west: reviewPair(ports.west),
    intake: snapshot(ports.intake),
    witness: snapshot(ports.witness),
    witnessRecord: snapshot(ports.witnessRecord),
  };
}

async function externalOnly(): Promise<never> {
  throw Error("external-device");
}

// Preserve TestRoll's interface without giving the organizer a callback
// for signing ballots, binding a handle, or retiring the holder's device.
function externalSeat(participant: ExternalEnrollment) {
  const publicKey = participant?.publicKey;
  if (
    !(publicKey instanceof Uint8Array) ||
    publicKey.length !== 2049 ||
    typeof participant.enroll !== "function"
  )
    throw Error("invalid-external-enrollment");
  const key = Buffer.from(publicKey);
  const seat: TestDevice = Object.freeze({
    get publicKey() {
      return Buffer.from(key);
    },
    enroll: externalOnly,
    bind: externalOnly,
    sign: externalOnly,
    close: () => Promise.resolve(),
  });
  return { seat, enroll: participant.enroll.bind(participant) };
}

export async function prepareTestRoll(
  proposal: TestProposal,
  authorities: TestAuthorities,
  externalSecond?: ExternalEnrollment,
): Promise<PendingRoll> {
  const saved = copyProposal(proposal);
  const roster = reviewKeys(authorities);
  const external = externalSecond === undefined ? undefined : externalSeat(externalSecond);
  const devices: TestDevice[] = [];
  let closed: Promise<void> | undefined;
  function close() {
    return (closed ??= Promise.all(devices.map((device) => device.close())).then(() => undefined));
  }
  try {
    const starts = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) =>
        i === 2 && external ? Promise.resolve(external.seat) : openTestDevice(),
      ),
    );
    for (const result of starts) if (result.status === "fulfilled") devices.push(result.value);
    for (const result of starts) if (result.status === "rejected") throw result.reason;
    const [primary, quiet, second, replacement] = devices;
    if (!primary || !quiet || !second || !replacement) throw Error("device-unavailable");
    const publicKeys = devices.map((device) => device.publicKey);
    const scope = await enrollmentScope(saved, roster, publicKeys);
    let used = false;
    let transferred = false;
    return Object.freeze({
      scope,
      get proposal() {
        return copyProposal(saved);
      },
      close() {
        return transferred ? Promise.resolve() : close();
      },
      async enroll(approved: EnrollmentScope, claim: EnrollmentClaim): Promise<TestRoll> {
        // Claim the attempt synchronously. A losing duplicate never enters
        // cleanup and cannot retire devices belonging to the winning caller.
        if (closed || used) throw Error("roll-unavailable");
        used = true;
        try {
          requireEnrollmentScope(scope, approved);
          // The claim callback owns its copy and may overwrite it. Keep the
          // holder's copy separate, releasing it only after a successful claim.
          let challenge: Uint8Array | undefined;
          const enrollment = await beginEnrollment(scope, publicKeys, (pins, bytes) => {
            if (external) challenge = new Uint8Array(bytes);
            return claim(pins, bytes);
          });
          if (closed) throw Error("roll-unavailable");
          const signatures = await Promise.all(
            devices.map(async (device, i) => {
              const message = enrollment.messages[i];
              if (!message) throw Error("verifier-failure");
              if (external && i === 2) {
                if (!challenge) throw Error("enrollment-unavailable");
                const response = await external.enroll(
                  scope,
                  new Uint8Array(message),
                  challenge,
                  publicKeys.map((key) => new Uint8Array(key)),
                );
                if (!(response instanceof Uint8Array) || response.length !== 3405)
                  throw Error("invalid-wire");
                return Buffer.from(response);
              }
              return device.enroll(scope, message);
            }),
          );
          if (closed) throw Error("roll-unavailable");
          const keys = await enrollment.complete(signatures);
          // The nonvoting slot has no ballot-signing role in this rehearsal.
          await quiet.close();
          if (closed) throw Error("roll-unavailable");
          let bound = false;
          transferred = true;
          return {
            keys,
            primary,
            second,
            replacement,
            close,
            async bind(code) {
              if (closed || bound) throw Error("roll-unavailable");
              bound = true;
              try {
                // Replacement changes the key for the same approved voter.
                const [first, , last] = saved.registrations;
                if (!first || !last) throw Error("invalid-wire");
                await Promise.all([
                  primary.bind(code, first.handle),
                  ...(!external ? [second.bind(code, last.handle)] : []),
                  replacement.bind(code, first.handle),
                ]);
              } catch (error) {
                await close();
                throw error;
              }
            },
          };
        } catch (error) {
          await close();
          throw error;
        }
      },
    });
  } catch (error) {
    await close();
    throw error;
  }
}

/** Local tests and the developer rehearsal explicitly auto-approve their
 * own proposal. A reviewing caller uses prepareTestRoll and enroll instead. */
export async function openTestRoll(
  proposal: TestProposal,
  authorities: TestAuthorities,
): Promise<TestRoll> {
  const pending = await prepareTestRoll(proposal, authorities);
  return pending.enroll(pending.scope, () => true);
}
