// A single mutually authenticated rehearsal session. Only the enrollment
// proof crosses back to the authority. Ballot signing stays on the device.
import type { TestDevice } from "../../remote/format2/device.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import { readOriginalAssignmentInput } from "../../ui/format2-voter/assignment.ts";
import { answerEnrollment, enrollmentKey } from "./enrollment-files.ts";
import type { HolderChannel } from "./holder-channel.ts";
import { start, fixed } from "./holder-frames.ts";

export interface HolderApproval {
  enroll(scope: EnrollmentScope, digest: string): Promise<boolean>;
  bind(handle: string, digest: string): Promise<boolean>;
}

const requestSize = 4 * 32 + 32 + 4 * 2049;
const assignmentLimit = 46 * 1024 * 1024;

/** Approve the exact Lean transcript, then verify the original roster binding
 * before offering the voter a permanent activation. No retry store is opened. */
export async function activateHolder(
  channel: HolderChannel,
  device: TestDevice,
  consent: HolderApproval,
  signal: AbortSignal,
  persist?: (file: File) => Promise<void>,
): Promise<{ file: File; expected: string }> {
  signal.throwIfAborted();
  start(channel);
  const key = enrollmentKey(device).bytes;
  await channel.send(key);
  const request = await fixed(channel, requestSize);
  const scope = Object.freeze({
    definition: request.toString("hex", 0, 32),
    roll: request.toString("hex", 32, 64),
    code: request.toString("hex", 64, 96),
  });
  const digest = request.toString("hex", 96, 128);
  const proof = await answerEnrollment(
    {
      publicKey: key,
      async enroll(pins, message) {
        signal.throwIfAborted();
        const approved: unknown = await consent.enroll(scope, digest);
        if (approved !== true) throw Error("declined");
        signal.throwIfAborted();
        return device.enroll(pins, message);
      },
    },
    scope,
    digest,
    request.subarray(128),
    signal,
  );
  await channel.send(proof);
  const expected = (await fixed(channel, 32)).toString("hex");
  const bytes = await channel.receive(assignmentLimit);
  try {
    signal.throwIfAborted();
    const file = new File([Uint8Array.from(bytes)], "assignment.json");
    const { pins, input } = await readOriginalAssignmentInput(file, expected);
    if (pins.definition !== scope.definition || pins.election !== scope.code)
      throw Error("assignment-mismatch");
    await checkDeviceAssignment(pins, input.evidence, input.handle, input.credential, key);
    signal.throwIfAborted();
    const accepted: unknown = await consent.bind(
      Buffer.from(input.handle).toString("hex"),
      expected,
    );
    if (accepted !== true) throw Error("declined");
    signal.throwIfAborted();
    await device.bind(scope.code, input.handle);
    signal.throwIfAborted();
    await persist?.(file);
    signal.throwIfAborted();
    await channel.send(Buffer.from(expected, "hex"));
    return { file, expected };
  } finally {
    bytes.fill(0);
  }
}
