import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { holderIdentities, writeHolderIdentity } from "../scripts/dev/holder-identities.ts";

interface Terminal {
  answer(prompt: string, value: string): Promise<void>;
  valueAfter(label: string): Promise<string>;
  expectLine(pattern: RegExp): Promise<string>;
  send(command: string): void;
  expectPrivate(...values: string[]): void;
}

export async function pairPollDevices(
  cwd: string,
  organizer: Terminal,
  holder: Terminal,
): Promise<void> {
  const identities = holderIdentities();
  for (const [role, identity] of Object.entries(identities)) {
    const folder = join(cwd, role + "-identity");
    writeHolderIdentity(folder, identity);
    identity.key.fill(0);
  }
  await organizer.answer("Enrollment identity folder", join(cwd, "authority-identity"));
  const port = await organizer.valueAfter("Enrollment port");
  assert.match(port, /^[1-9][0-9]{0,4}$/);
  await holder.answer("Enrollment identity folder", join(cwd, "voter-identity"));
  await holder.answer("Enrollment port", port);
}

export async function acceptPairedAssignment(
  holder: Terminal & { folder: string },
  definition: string,
  roll: string,
  election: string,
  handle: string,
): Promise<{ path: string; code: string }> {
  assert.equal(await holder.valueAfter("Approved definition"), definition);
  assert.equal(await holder.valueAfter("Approved roll"), roll);
  assert.equal(await holder.valueAfter("Approved election code"), election);
  assert.match(await holder.valueAfter("Enrollment digest"), /^[0-9a-f]{64}$/);
  await holder.answer("Type enroll to approve", "enroll");
  assert.equal(await holder.valueAfter("Voter handle"), handle);
  const code = await holder.valueAfter("Assignment code");
  await holder.answer("Type bind to approve", "bind");
  const path = await holder.valueAfter("Private assignment file");
  assert.equal(path, join(holder.folder, "assignment.json"));
  assert.equal(hash("sha256", readFileSync(path)), code);
  return { path, code };
}

export async function checkPairedPoll(
  organizer: Terminal,
  holder: Terminal & { expectExit(): Promise<void> },
  assignment: { path: string; code: string },
  folder: string,
  site: string,
): Promise<void> {
  async function checkSecond() {
    organizer.send("second");
    assert.equal(
      await organizer.expectLine(/^(The second voter|Second assignment)/),
      "The second voter received their assignment on their own device.",
    );
    organizer.send("second " + assignment.path);
    assert.equal(
      await organizer.expectLine(/^(The second voter|SHA-256)/),
      "The second voter signs on their own device.",
    );
    assert(!existsSync(join(folder, "Second.json")));
    organizer.expectPrivate(assignment.code, assignment.path, "Second assignment ");
  }
  await checkSecond();
  organizer.send("restart");
  assert.equal(await organizer.valueAfter("Poll reopened"), site);
  await checkSecond();
  await holder.answer("Voter site", "quit");
  await holder.expectExit();
}
