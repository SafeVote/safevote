// Real guarded admissions, with independently reopened primary, prefix,
// reservation and per-position signer records. Only the test retains keys.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkAdmissionSigner, createAdmissionSigner } from "../remote/format2/admission-signer.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead, type Reissued } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { provisionTestElection, type CheckpointKeys } from "../remote/format2/setup.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { checkedCheckpointKeys } from "../remote/format2/witness-signer.ts";
import { item } from "./helpers.ts";
import { unexpected } from "./recorder-crash.ts";
import { encode } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";

const authorities = createTestAuthorities();
async function setup() {
  const proposal = freshTestProposal();
  const roll = await openTestRoll(proposal, authorities);
  try {
    return await provisionTestElection(roll.keys, authorities, proposal);
  } finally {
    await roll.close();
  }
}
const { pins, history, reissue, primary, replacement, checkpointKeys } = await setup();
const head = await verifyHead(pins, history);
const writer = "supervisor";
const dir = mkdtempSync(join(tmpdir(), "sv-admission-signer-"));
const mismatch = { message: "witness-signer-mismatch" };
const unresolved = { message: "witness-signer-unresolved" };
const start = 1800000000;
type Role = "intake" | "witness";

async function instrument(after?: (role: Role) => Promise<void>) {
  const samples: number[] = [];
  const calls: Role[] = [];
  const signatures: Buffer[] = [];
  function key(role: Role) {
    const original = checkpointKeys[role];
    return {
      publicKey: original.publicKey,
      async sign(message: Uint8Array) {
        calls.push(role);
        const result = await original.sign(message);
        signatures.push(Buffer.from(result));
        await after?.(role);
        return result;
      },
    };
  }
  const keys = await checkedCheckpointKeys(pins, history, {
    ...checkpointKeys,
    intake: key("intake"),
    witness: key("witness"),
    now() {
      const time = start + samples.length;
      samples.push(time);
      return time;
    },
  });
  return { keys, samples, calls, signatures };
}

async function open(folder: string, keys: CheckpointKeys, create = false, pause = false) {
  if (create) mkdirSync(folder);
  const opened = create ? history : undefined;
  const authority = openSqliteCustody(
    join(folder, "reservation.sqlite"),
    pins,
    create ? { writer, head } : undefined,
  );
  const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins, opened);
  const raw = await openRecordingStore(join(folder, "primary.sqlite"), pins, opened, unexpected, {
    writer,
    authority,
  });
  const store = withRetention(raw, pins, prefix);
  const bound: SQLiteCustody = pause
    ? {
        ...authority,
        change(prior, action) {
          // Roll back grant two, after both copies committed signature one.
          if (action.kind === "checkpoint" && action.next.revision === 4)
            throw Error("before-witness");
          return authority.change(prior, action);
        },
      }
    : authority;
  const args = [folder, pins, writer, bound, prefix, keys] as const;
  const signer = createAdmissionSigner(...args);
  return {
    store,
    signer,
    authority,
    check: () => checkAdmissionSigner(...args),
    request: () => store.reissue(head, reissue, replacement.credential, signer),
    close() {
      store.close();
      prefix.close();
      authority.close();
    },
  };
}

// A second valid position uses the same primary handle but reverses the
// credential change. Both authorities sign this distinct statement.
async function reverse(first: Reissued) {
  const fields = [
    primary.handle,
    Buffer.from(first.newCredential, "hex"),
    Buffer.from(first.oldCredential, "hex"),
    "void-earlier",
    "lost",
  ];
  const limits = { depth: 16, size: 1 << 20 };
  const request = encode(limits, [Buffer.from(pins.election, "hex"), "roll-amend", 1n, fields]);
  assert(request.ok);
  const message = Buffer.concat([Buffer.from("sv2/id\0"), request.bytes]);
  const signatures = await Promise.all(
    [authorities.issuer, authorities.reviewer].map(({ row }) =>
      row.sign("roll-amend", message, pins.election),
    ),
  );
  const result = encode(limits, [...fields, signatures]);
  assert(result.ok);
  return result.bytes;
}

function checkNote(authority: SQLiteCustody, signatures: Buffer[], round: number) {
  const { winner, pending, signer } = authority.snapshot();
  assert(winner && !pending && !signer);
  const { lines } = readNote(winner.note);
  assert.equal(lines.length, 2);
  for (const [index, line] of lines.entries()) {
    const bytes = Buffer.from(line.signature);
    assert.equal(bytes.readBigUInt64BE(), BigInt(start + round));
    assert.deepEqual(bytes.subarray(8), item(signatures, 2 * round + index));
  }
}

async function resumePartial(otherFile: string) {
  const folder = join(dir, "partial");
  const { keys, calls, samples, signatures } = await instrument();
  const first = await open(folder, keys, true, true);
  const file = join(folder, `admission-${head.size}-signer.sqlite`);
  try {
    await first.check();
    assert(!existsSync(file));
    await assert.rejects(first.request(), /before-witness/);
    assert.equal(first.authority.snapshot().signer?.revision, 3);
    assert.deepEqual(calls, ["intake"]);
  } finally {
    first.close();
  }
  // A missing file or a real signer from another reservation cannot be
  // replaced or adopted by either startup inspection or live replay.
  renameSync(file, file + ".saved");
  for (const substitute of [false, true]) {
    if (substitute) renameSync(otherFile, file);
    const blocked = await open(folder, keys);
    try {
      await assert.rejects(blocked.check(), mismatch);
      await assert.rejects(blocked.store.resume(blocked.signer), mismatch);
      assert.equal(existsSync(file), substitute);
      assert.deepEqual(calls, ["intake"]);
      assert.equal(blocked.authority.snapshot().signer?.revision, 3);
    } finally {
      blocked.close();
    }
  }
  renameSync(file, otherFile);
  renameSync(file + ".saved", file);
  const resumed = await open(folder, keys);
  try {
    await resumed.check();
    const changed = await resumed.store.resume(resumed.signer);
    assert(changed && "handle" in changed);
    assert.deepEqual(await resumed.request(), changed);
    checkNote(resumed.authority, signatures, 0);
    assert.deepEqual(samples, [start]);
    assert.deepEqual(calls, ["intake", "witness"]);
    const restored = await resumed.store.reissue(
      await resumed.store.head(),
      await reverse(changed),
      primary.credential,
      resumed.signer,
    );
    assert.equal(restored.position, head.size + 1);
    assert.equal(restored.newCredential, changed.oldCredential);
    checkNote(resumed.authority, signatures, 1);
    assert.deepEqual(samples, [start, start + 1]);
    assert.deepEqual(calls, ["intake", "witness", "intake", "witness"]);
    assert(existsSync(join(folder, `admission-${head.size + 1}-signer.sqlite`)));
    await resumed.check();
  } finally {
    resumed.close();
  }
}

async function lostReply(role: Role) {
  const folder = join(dir, role);
  const { keys, calls, samples } = await instrument(async (key) => {
    if (key === role) throw Error("lost-reply");
  });
  const first = await open(folder, keys, true);
  try {
    await assert.rejects(first.request(), /lost-reply/);
  } finally {
    first.close();
  }
  const retry = await open(folder, keys);
  try {
    const saved = retry.authority.snapshot();
    assert.equal(saved.signer?.revision, role === "intake" ? 2 : 4);
    await assert.rejects(retry.check(), unresolved);
    await assert.rejects(retry.store.resume(retry.signer), unresolved);
    assert.deepEqual(retry.authority.snapshot(), saved);
    assert.deepEqual(await retry.store.head(), { ...head, history });
    assert.deepEqual(calls, role === "intake" ? ["intake"] : ["intake", "witness"]);
    assert.deepEqual(samples, [start]);
  } finally {
    retry.close();
  }
  return join(folder, `admission-${head.size}-signer.sqlite`);
}

async function concurrent() {
  const folder = join(dir, "concurrent");
  const called = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { keys, calls, samples, signatures } = await instrument(async (key) => {
    if (key === "witness" && calls.length === 2) {
      called.resolve();
      await release.promise;
    }
  });
  const first = await open(folder, keys, true);
  const second = await open(folder, keys);
  try {
    const pending = first.request();
    try {
      await Promise.race([called.promise, pending.then(() => assert.fail("missing grant"))]);
      assert.equal(second.authority.snapshot().signer?.revision, 4);
      await assert.rejects(second.request(), unresolved);
    } finally {
      release.resolve();
    }
    const won = await pending;
    assert.deepEqual(await second.request(), won);
    checkNote(second.authority, signatures, 0);
    assert.deepEqual(calls, ["intake", "witness"]);
    assert.deepEqual(samples, [start]);
  } finally {
    first.close();
    second.close();
  }
}

try {
  const other = await lostReply("intake");
  await lostReply("witness");
  await resumePartial(other);
  await concurrent();
  console.log(
    "Admission signing resumed saved replies and stopped on missing or uncertain grants.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
