// Real guarded admissions, with independently reopened primary, prefix,
// reservation and per-position signer records. Only the test retains keys.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type AdmissionWitnessCustody,
  admissionScope,
  checkAdmissionSigner,
  createAdmissionSigner,
} from "../remote/format2/admission-signer.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint-ports.ts";
import { freshTestProposal, openTestRoll } from "../remote/format2/enrollment.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import {
  checkReissue,
  proposeReissue,
  verifyHead,
  type Reissued,
} from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { provisionTestElection, type CheckpointKeys } from "../remote/format2/setup.ts";
import { openSqliteCustody, type SQLiteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";
import { checkedCheckpointKeys } from "../remote/format2/witness-signer.ts";
import { prepareAdmissionCustody } from "../scripts/admission-witness-custody.ts";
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

async function open(
  folder: string,
  keys: CheckpointKeys,
  create = false,
  pause?: 1 | 2 | 4 | "winner",
  custody?: AdmissionWitnessCustody,
) {
  if (create) mkdirSync(folder);
  const opened = create ? history : undefined;
  const authority = openSqliteCustody(
    join(folder, "reservation.sqlite"),
    pins,
    create ? { writer, head } : undefined,
  );
  const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins, opened);
  const bound: SQLiteCustody = pause
    ? {
        ...authority,
        change(prior, action) {
          if (action.kind === "checkpoint" && action.next.revision === pause)
            throw Error("before-checkpoint");
          if (action.kind === "retain" && pause === "winner") {
            authority.change(prior, action);
            throw Error("after-winner");
          }
          return authority.change(prior, action);
        },
      }
    : authority;
  const raw = await openRecordingStore(join(folder, "primary.sqlite"), pins, opened, unexpected, {
    writer,
    authority: bound,
  });
  const store = withRetention(raw, pins, prefix);
  const args = [folder, pins, writer, bound, prefix, keys] as const;
  const signer = createAdmissionSigner(...args, custody);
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

function compare(
  folder: string,
  file: string,
  checkpoint: string,
  signer: "matching" | "different" | "refused" = "matching",
  fenced = false,
  alternate?: "note" | "history",
) {
  const result = spawnSync(
    process.execPath,
    [
      "--no-warnings",
      "scripts/dev/compare-poll.ts",
      pins.definition,
      pins.election,
      join(dir, "opening.sva"),
      join(folder, "primary.sqlite"),
      join(folder, "prefix.sqlite"),
      "--reservation",
      join(folder, "reservation.sqlite"),
      "--signer",
      file,
      ...(alternate === "history"
        ? ["--witness-history", join(dir, "renewed.sva")]
        : alternate
          ? ["--witness", join(dir, "renewed.note")]
          : []),
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(result.error);
  if (signer === "refused") {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(
      result.stderr,
      "Comparison failed. Check the pins, opening and stopped copies. Authority unknown.\n",
    );
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert(
    result.stdout ===
      JSON.stringify({
        history: "identical",
        clock: "manual",
        freeze: "equal",
        pending: true,
        stages: [],
        authority: "unknown",
        reservation: {
          primary: "exact",
          checkpoint,
          winner: checkpoint === "both-saved",
          fenced,
          signer,
          ...(alternate && { witness: "different" }),
        },
      }) +
        "\n",
    "unexpected signer report",
  );
}

// A storage-level writer could commit identical digests in both files
// without checking a signature. The stopped reader must still require Lean.
async function invalidIntake(folder: string, path: string) {
  const { checkpoint } = await proposeReissue(pins, history, reissue, replacement.credential);
  const a = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
  try {
    const state = a.snapshot();
    const reservation = state.pending;
    assert(reservation);
    const scope = admissionScope(a.id, state, hash("sha256", history), checkpoint, checkpointKeys);
    const store = openWitnessStore(
      path,
      {
        snapshot: () => a.snapshot().signer,
        change(prior, next) {
          const current = a.snapshot();
          assert.deepEqual(current.signer, prior);
          a.change(current, { kind: "checkpoint", reservation, next });
        },
      },
      scope,
    );
    try {
      const saved = store.snapshot();
      assert(saved);
      store.begin(saved.requestDigest, saved.signedAt);
      store.grant(0, () => {});
      store.retain(0, Buffer.alloc(3405));
    } finally {
      store.close();
    }
  } finally {
    a.close();
  }
  compare(folder, path, "intake-saved", "refused");
}

async function stopped() {
  // Different signatures and a different time on exactly the same proposed
  // extension. Prepare this independent control before starting the recorder.
  const { checkpoint } = await proposeReissue(pins, history, reissue, replacement.credential);
  const { origin, intake, witness, name } = checkpointKeys;
  const renewed = await signWithCheckpointPorts({
    mode: "test",
    origin,
    text: checkpoint,
    intake: { signer: intake, signedAt: start + 7 },
    witnesses: [{ signer: witness, name, signedAt: start + 7 }],
  });
  writeFileSync(join(dir, "renewed.note"), renewed, { flag: "wx", mode: 0o600 });
  const issued = await checkReissue(
    pins,
    history,
    reissue,
    replacement.credential,
    Buffer.from(renewed),
  );
  writeFileSync(join(dir, "renewed.sva"), issued.history, { flag: "wx", mode: 0o600 });
  for (const pause of [1, 2, "winner"] as const) {
    const folder = join(dir, "stopped-" + pause);
    const { keys, calls } = await instrument();
    const recorder = await open(folder, keys, true, pause);
    try {
      await assert.rejects(
        recorder.request(),
        pause === "winner" ? /after-winner/ : /before-checkpoint/,
      );
      if (pause === "winner") {
        const a = recorder.authority;
        a.change(a.snapshot(), { kind: "fence" });
      }
    } finally {
      recorder.close();
    }
    const path = join(folder, `admission-${head.size}-signer.sqlite`);
    if (pause === "winner") {
      compare(folder, path, "both-saved", "matching", true);
      compare(folder, path, "both-saved", "matching", true, "note");
      compare(folder, path, "both-saved", "matching", true, "history");
      const changed = path + ".changed";
      copyFileSync(path, changed);
      const db = new DatabaseSync(changed);
      try {
        db.exec("UPDATE witness SET signed_at=signed_at+1");
      } finally {
        db.close();
      }
      compare(folder, changed, "both-saved", "different", true);
      writeFileSync(changed + "-wal", "unfinished");
      compare(folder, changed, "both-saved", "refused");
    } else {
      compare(folder, path, pause === 1 ? "provisioned" : "time-fixed");
      if (pause === 2) await invalidIntake(folder, path);
    }
    assert.deepEqual(calls, pause === "winner" ? ["intake", "witness"] : []);
  }
}

async function resumePartial(otherFile: string) {
  const folder = join(dir, "partial");
  const { keys, calls, samples, signatures } = await instrument();
  const first = await open(folder, keys, true, 4);
  const file = join(folder, `admission-${head.size}-signer.sqlite`);
  try {
    await first.check();
    assert(!existsSync(file));
    await assert.rejects(first.request(), /before-checkpoint/);
    assert.equal(first.authority.snapshot().signer?.revision, 3);
    assert.deepEqual(calls, ["intake"]);
  } finally {
    first.close();
  }
  compare(folder, file, "intake-saved");
  compare(folder, otherFile, "intake-saved", "different");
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

// One holder approves a fixed public checkpoint and second independently.
// A failed delivery after a key call leaves the grant unanswered even if a
// complete note is subsequently found outside the signer.
async function custodyFailure() {
  const { checkpoint } = await proposeReissue(pins, history, reissue, replacement.credential);
  const holder = join(dir, "holder");
  mkdirSync(holder, { mode: 0o700 });
  const target = join(holder, "admission.note");
  const wrong = await prepareAdmissionCustody(holder, pins, history, checkpoint, start + 1);
  const test = await instrument();
  const unapproved = await open(join(dir, "unapproved"), test.keys, true, undefined, wrong);
  try {
    await assert.rejects(unapproved.request(), mismatch);
    assert.equal(unapproved.authority.snapshot().signer?.revision, 0);
    assert.deepEqual(test.calls, []);
    assert.deepEqual(readdirSync(holder), []);
  } finally {
    unapproved.close();
  }

  const archive = await prepareAdmissionCustody(holder, pins, history, checkpoint, start);
  const folder = join(dir, "undelivered");
  const { keys, calls, samples, signatures } = await instrument();
  const partial = await open(folder, keys, true, 4, archive);
  try {
    await assert.rejects(partial.request(), /before-checkpoint/);
    assert.equal(partial.authority.snapshot().signer?.revision, 3);
    assert.deepEqual(calls, ["intake"]);
    assert.deepEqual(readdirSync(holder), []);
  } finally {
    partial.close();
  }
  // A genuine different checkpoint for this proposal already occupies the
  // destination. Resume with the saved intake reply and the original time.
  const other = readFileSync(join(dir, "renewed.note"));
  writeFileSync(target, other, { flag: "wx", mode: 0o600 });
  const resumed = await open(folder, keys, false, undefined, archive);
  try {
    await assert.rejects(resumed.store.resume(resumed.signer), /witness-custody-mismatch/);
    assert.equal(resumed.authority.snapshot().signer?.revision, 4);
    assert.deepEqual(readdirSync(holder), ["admission.note"]);
    assert(readFileSync(target).equals(other));
    await assert.rejects(resumed.check(), unresolved);
  } finally {
    resumed.close();
  }

  renameSync(target, join(dir, "previous.note"));
  const first = item(signatures, 0);
  const second = item(signatures, 1);
  await assert.rejects(archive.retain(second, first));
  await assert.rejects(wrong.retain(first, second));
  assert.deepEqual(readdirSync(holder), []);
  await archive.retain(first, second);
  const kept = statSync(target);
  await archive.retain(first, second);
  assert.equal(statSync(target).ino, kept.ino);
  await checkReissue(pins, history, reissue, replacement.credential, readFileSync(target));
  const retry = await open(folder, keys);
  try {
    await assert.rejects(retry.check(), unresolved);
    await assert.rejects(retry.store.resume(retry.signer), unresolved);
    assert.equal(retry.authority.snapshot().signer?.revision, 4);
    assert.deepEqual(calls, ["intake", "witness"]);
    assert.deepEqual(samples, [start]);
  } finally {
    retry.close();
  }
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
  writeFileSync(join(dir, "opening.sva"), history, { flag: "wx", mode: 0o600 });
  await stopped();
  await custodyFailure();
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
