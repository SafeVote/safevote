// An authenticated channel upgrades one approved slot to an external device.
// The organizer never loads the voter host or its private retry store.
import { hash } from "node:crypto";
import type { ExternalEnrollment } from "../../remote/format2/enrollment.ts";
import type { EnrollmentScope } from "../../remote/format2/enrollment-proof.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import { privateAssignment } from "./assignment.ts";
import { authenticatedEnrollment } from "./enrollment-files.ts";
import type { HolderChannel } from "./holder-channel.ts";
import { start, fixed } from "./holder-frames.ts";

const approval = new WeakMap<HolderChannel, { scope: EnrollmentScope; key: Buffer }>();

/** Supply the authenticated device to the existing proposal and roll ceremony. */
export async function receiveEnrollment(channel: HolderChannel): Promise<ExternalEnrollment> {
  start(channel);
  const key = await fixed(channel, 2049);
  let issued = false;
  return authenticatedEnrollment(key, async ({ bytes, digest }, scope) => {
    if (issued) throw Error("enrollment-used");
    issued = true;
    const fields = [scope.definition, scope.roll, scope.code, digest];
    await channel.send(Buffer.concat([...fields.map((s) => Buffer.from(s, "hex")), bytes]));
    const reply = await fixed(channel, 32 + 3405);
    if (reply.toString("hex", 0, 32) !== digest) throw Error("unverified-enrollment");
    approval.set(channel, { scope, key });
    return reply;
  });
}

/** Called only after the organizer has verified the complete roll and witnessed history. */
export async function deliverAssignment(
  channel: HolderChannel,
  election: PublicElection,
): Promise<void> {
  const grant = approval.get(channel);
  approval.delete(channel);
  const { pins, second, history } = election;
  if (!grant || pins.definition !== grant.scope.definition || pins.election !== grant.scope.code)
    throw Error("unverified-enrollment");
  // Materialize once. Check the same immutable assignment that will be sent.
  const bytes = privateAssignment(pins, second.handle, { credential: second.credential, history });
  try {
    const digest = Buffer.from(hash("sha256", bytes), "hex");
    await checkDeviceAssignment(pins, history, second.handle, second.credential, grant.key);
    await channel.send(digest);
    await channel.send(bytes);
    const ack = await fixed(channel, 32);
    if (!ack.equals(digest)) throw Error("assignment-mismatch");
  } finally {
    bytes.fill(0);
  }
}
