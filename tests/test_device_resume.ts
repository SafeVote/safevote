// Enroll two voter-owned keys in one rehearsal. Check both the original
// device and competing children with shared and independently restored grants.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  copyFileSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import {
  openRetainableTestDevice,
  openTestDevice,
  resumeTestDevice,
} from "../remote/format2/device.ts";
import {
  createSigningCheckpoint,
  readSigningCheckpoint,
  readVault,
} from "../remote/format2/device-vault.ts";
import { checkNewUnlockFolder } from "../remote/format2/device-unlock.ts";
import { freshTestProposal } from "../remote/format2/enrollment.ts";
import { beginEnrollment } from "../remote/format2/enrollment-proof.ts";
import { propose } from "../remote/format2/recording.ts";
import {
  enrollmentScope,
  provisionTestElection,
  type PublicAccount,
} from "../remote/format2/setup.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { item } from "./helpers.ts";

const root = mkdtempSync(join(tmpdir(), "sv-resume-device-"));
const devices: { close(): Promise<void> }[] = [];
async function own<T extends { close(): Promise<void> }>(opening: Promise<T>) {
  const device = await opening;
  devices.push(device);
  return device;
}
function storage() {
  return [mkdtempSync(join(root, "holder-")), mkdtempSync(join(root, "unlock-"))] as const;
}
function privateFiles([folder, unlock]: readonly [string, string]) {
  for (const [path, names] of [
    [folder, ["device.sqlite"]],
    [unlock, ["safevote-unlock.bin", "unlock-grant.sqlite"]],
  ] as const) {
    assert.deepEqual(readdirSync(path).toSorted(), names);
    for (const name of names) {
      const info = lstatSync(join(path, name));
      assert(info.isFile());
      assert.equal(info.mode & 0o077, 0);
    }
  }
}

const refused = /device-refused/;
const invalid = /Invalid test signing input/;
try {
  const primary = await own(openRetainableTestDevice());
  const second = await own(openRetainableTestDevice());
  const voters = [primary, await own(openTestDevice()), second, await own(openTestDevice())];
  const proposal = freshTestProposal();
  const authorities = createTestAuthorities();
  const keys = voters.map((device) => device.publicKey);
  const scope = await enrollmentScope(proposal, authorities, keys);
  const round = await beginEnrollment(scope, keys, () => true);
  const proofs = await Promise.all(
    voters.map((device, i) => device.enroll(scope, item(round.messages, i))),
  );
  const {
    pins,
    history,
    primary: firstAccount,
    second: secondAccount,
  } = await provisionTestElection(await round.complete(proofs), authorities, proposal);
  async function assignment(account: PublicAccount) {
    const bytes = privateAssignment(pins, account.handle, { ...account, history });
    const digest = hash("sha256", bytes);
    const file = new File([Uint8Array.from(bytes)], "assignment.json");
    const { input } = await readOriginalAssignmentInput(file, digest);
    return { input, digest };
  }
  const first = await assignment(firstAccount);
  const other = await assignment(secondAccount);
  const a = storage(),
    b = storage(),
    unused = storage();
  await assert.rejects(second.retain(...b, other.digest), refused);
  await primary.bind(scope.code, firstAccount.handle);
  await second.bind(scope.code, secondAccount.handle);
  for (const malformed of ["A".repeat(64), other.digest.slice(1), other.digest + "0"])
    await assert.rejects(second.retain(...b, malformed), refused);
  // A separately held public grant is bound into the sealed key's AAD.
  const checkpoint = mkdtempSync(join(root, "checkpoint-"));
  const wrong = mkdtempSync(join(root, "other-checkpoint-"));
  createSigningCheckpoint(wrong);
  await assert.rejects(checkNewUnlockFolder(...b, b[0]));
  await assert.rejects(checkNewUnlockFolder(...b, b[1]));
  await assert.rejects(checkNewUnlockFolder(...b, wrong));
  await checkNewUnlockFolder(...b, checkpoint);
  await second.retain(...b, other.digest, checkpoint);
  const marker = readSigningCheckpoint(checkpoint);
  assert.equal(marker.length, 32);
  assert.deepEqual(readdirSync(checkpoint), ["signing-checkpoint.sqlite"]);
  const clonePair = () => {
    const target = storage();
    for (const index of [0, 1] as const) {
      for (const name of readdirSync(b[index]))
        copyFileSync(join(b[index], name), join(target[index], name));
    }
    return target;
  };
  const backup = clonePair();
  const restored = clonePair();
  await assert.rejects(second.retain(...unused, other.digest), refused);
  privateFiles(b);
  const publicKey = second.publicKey;
  await second.close();
  await assert.rejects(second.sign(Buffer.of(1)), /device-closed/);

  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  const original = await draft.prepare(first.input, "yes", async (message) => {
    // Even a valid ballot cannot bypass retention on an opt-in device.
    await assert.rejects(primary.sign(message), invalid);
    await primary.retain(...a, first.digest);
    privateFiles(a);
    // A valid unlock key cannot substitute for a missing or unrelated grant.
    const grant = join(a[1], "unlock-grant.sqlite");
    const saved = join(root, "saved-grant");
    renameSync(grant, saved);
    await assert.rejects(own(resumeTestDevice(...a, first.digest)), refused);
    copyFileSync(join(b[1], "unlock-grant.sqlite"), grant);
    await assert.rejects(own(resumeTestDevice(...a, first.digest)), refused);
    renameSync(saved, grant);

    // Both copies open before approval. Only the unlock-side grant is shared.
    const clone = mkdtempSync(join(root, "cloned-"));
    copyFileSync(join(a[0], "device.sqlite"), join(clone, "device.sqlite"));
    const peer = await own(resumeTestDevice(...a, first.digest));
    const otherCopy = await own(resumeTestDevice(clone, a[1], first.digest));
    const signature = await primary.sign(message);
    await assert.rejects(peer.sign(message), invalid);
    await assert.rejects(otherCopy.sign(message), invalid);
    assert.throws(() => readVault(a[0]), /device-vault-spent/);
    // The losing clone is an intact pre-signing backup. Restoring it cannot
    // authorize a new session against the already spent unlock folder.
    copyFileSync(join(clone, "device.sqlite"), join(a[0], "device.sqlite"));
    assert.deepEqual(readVault(a[0]), readVault(clone));
    await assert.rejects(primary.sign(message), invalid);
    await assert.rejects(primary.retain(...unused, first.digest), refused);
    return signature;
  });
  const verified = await propose(pins, history, Buffer.from(original.submission));
  assert.equal(verified.tracker, Buffer.from(original.tracker).toString("hex"));
  await assert.rejects(own(resumeTestDevice(...a, first.digest)), refused);
  for (const path of unused) assert.deepEqual(readdirSync(path), []);

  // A fresh assignment for the very same key has a different retry secret.
  const changed = await assignment(secondAccount);
  assert.notEqual(changed.digest, other.digest);
  const before = readVault(b[0]);
  await assert.rejects(own(resumeTestDevice(...b, changed.digest, checkpoint)), refused);
  await assert.rejects(own(resumeTestDevice(...b, other.digest)), refused);
  await assert.rejects(own(resumeTestDevice(...b, other.digest, wrong)), refused);
  await assert.rejects(own(resumeTestDevice(...b, other.digest, b[1])), refused);
  await assert.rejects(own(resumeTestDevice(b[0], a[1], other.digest)), refused);
  const open = () => own(resumeTestDevice(...b, other.digest, checkpoint));
  const left = await open();
  const peer = await open();
  // Open two independent copies before either process has spent anything.
  // Only the final checkpoint is shared, so the two local pairs can both commit.
  const right = await own(resumeTestDevice(...restored, other.digest, checkpoint));
  for (const device of [left, peer, right]) {
    assert.deepEqual(new Set(Reflect.ownKeys(device)), new Set(["close", "publicKey", "sign"]));
    assert.deepEqual(device.publicKey, publicKey);
    await assert.rejects(device.sign(item(round.messages, 2)), invalid);
  }
  assert.deepEqual(readVault(b[0]), before);
  assert.deepEqual(readSigningCheckpoint(checkpoint), marker);
  const resumed = await draft.prepare(other.input, "no", async (message) => {
    const results = await Promise.allSettled([
      left.sign(message),
      peer.sign(message),
      right.sign(message),
    ]);
    const winners = results.filter((result) => result.status === "fulfilled");
    assert.equal(winners.length, 1);
    const loser = results.find((result) => result.status === "rejected");
    assert(loser && loser.reason instanceof Error);
    assert.match(loser.reason.message, invalid);
    await assert.rejects(left.sign(message), invalid);
    await assert.rejects(peer.sign(message), invalid);
    await assert.rejects(right.sign(message), invalid);
    return item(winners, 0).value;
  });
  const checked = await propose(pins, history, Buffer.from(resumed.submission));
  assert.equal(checked.tracker, Buffer.from(resumed.tracker).toString("hex"));
  await Promise.all([left.close(), peer.close(), right.close()]);
  await assert.rejects(open(), refused);
  assert.throws(() => readVault(b[0]), /device-vault-spent/);
  privateFiles(b);
  assert.throws(() => readVault(restored[0]), /device-vault-spent/);
  assert.throws(() => readSigningCheckpoint(checkpoint), /device-vault-spent/);
  // Both folders survived intact in this backup. No new signer may use it,
  // even if the operator provides a new empty grant or omits the checkpoint.
  assert.deepEqual(readVault(backup[0]), before);
  for (const input of [checkpoint, wrong, undefined])
    await assert.rejects(own(resumeTestDevice(...backup, other.digest, input)), refused);
} finally {
  await Promise.all(devices.map((device) => device.close()));
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Lean verified both ballots. A separate checkpoint blocked a second signature after both local stores were restored.",
);
