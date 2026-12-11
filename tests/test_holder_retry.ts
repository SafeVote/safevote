// Two terminal handles must agree on one encrypted submission, including
// when the same logical packet is saved again while an old clear is paused.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openHolderAssignment } from "../scripts/dev/holder-retry.ts";
import { openRetry, type Pending, type Retry } from "../ui/format2-voter/retry.ts";
import { itemsOf, parse, textOf } from "./helpers.ts";

const pins = { definition: "12".repeat(32), election: "34".repeat(32) };
const current = { credential: Buffer.of(1), history: Buffer.of(2) };
const handle = Buffer.alloc(32, 5);
const original = privateAssignment(pins, handle, current);
const fields = itemsOf(parse(original.toString()));
const code = (raw: Buffer) => hash("sha256", raw);
const folder = mkdtempSync(join(tmpdir(), "sv-holder-retry-"));
const path = join(folder, "retry.sqlite");
const unavailable = { message: "retry-unavailable" };
const conflict = { message: "retry-conflict" };
const mismatch = { message: "assignment-mismatch" };

async function open(create = false, raw = original, expected = code(raw)) {
  const file = new File([Uint8Array.from(raw)], "original.json");
  const assignment = await openHolderAssignment(file, expected, folder, create);
  assert.deepEqual(assignment.pins, pins);
  assert.deepEqual(assignment.input.handle, Uint8Array.from(handle));
  assert.equal(assignment.prior, null);
  return assignment.retry;
}
function packet(n: number): Pending {
  return {
    head: { root: "ab".repeat(32), size: 7 },
    tracker: new Uint8Array(32).fill(n),
    submission: new Uint8Array(120).fill(n + 1),
  };
}
function ciphertext() {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const bytes = db.prepare("SELECT pending FROM retry").get()?.["pending"];
    assert(bytes instanceof Uint8Array);
    return bytes;
  } finally {
    db.close();
  }
}

async function staleClear(a: Retry, b: Retry, saved: Pending) {
  const seen = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  crypto.subtle.decrypt = async (...args) => {
    crypto.subtle.decrypt = decrypt;
    seen.resolve();
    await resume.promise;
    return decrypt(...args);
  };
  const delayed = assert.rejects(a.clear(saved), conflict);
  await seen.promise;
  try {
    const before = ciphertext();
    await b.clear(saved);
    await b.save(saved);
    assert.notDeepEqual(ciphertext(), before);
  } finally {
    resume.resolve();
  }
  await delayed;
  assert.deepEqual(await a.read(), saved);
}

// A stalled read must not keep the pending comparison packet live after close.
async function interruptedClear() {
  const waiting = Promise.withResolvers<undefined>();
  const retry = await openRetry(code(original), new Uint8Array(32).fill(7), async () => ({
    access: () => waiting.promise,
    close() {},
  }));
  const pending = packet(19);
  const set = mock.method(Uint8Array.prototype, "set");
  try {
    const clearing = retry.clear(pending);
    const comparison = set.mock.calls.find((call) => call.arguments[0] === pending.tracker)?.this;
    assert(comparison instanceof Uint8Array && comparison[36] === 19 && comparison[68] === 20);
    retry.close();
    assert(comparison.every((byte) => byte === 0));
    assert.deepEqual(pending, packet(19));
    waiting.reject(Error("interrupted"));
    await assert.rejects(clearing, /interrupted/);
  } finally {
    set.mock.restore();
  }
}

async function run() {
  await interruptedClear();
  await assert.rejects(open(), unavailable);
  await assert.rejects(open(true, original, "ff".repeat(32)), mismatch);
  await assert.rejects(open(true, privateAssignment(pins, handle, current, current)), {
    message: "assignment",
  });
  assert(!existsSync(path));
  chmodSync(folder, 0o755);
  await assert.rejects(open(true), unavailable);
  chmodSync(folder, 0o700);
  const a = await open(true);
  const b = await open();
  let winner: Pending;
  try {
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.equal(await a.read(), undefined);
    await assert.rejects(open(true), unavailable);
    const candidates = [packet(12), packet(24)] as const;
    const results = await Promise.allSettled([a.save(candidates[0]), b.save(candidates[1])]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const lost = results.find((r) => r.status === "rejected");
    assert(lost?.reason instanceof Error && lost.reason.message === "retry-conflict");
    winner = results[0].status === "fulfilled" ? candidates[0] : candidates[1];
    assert.deepEqual(await b.read(), winner);
    await assert.rejects(a.save(winner), conflict);
    for (const changed of [
      { head: { ...winner.head, size: 8 } },
      { tracker: packet(31).tracker },
      { submission: packet(31).submission },
    ])
      await assert.rejects(a.clear({ ...winner, ...changed }), conflict);
    await staleClear(a, b, winner);
  } finally {
    a.close();
    b.close();
  }
  await assert.rejects(a.read(), unavailable);

  const stored = readFileSync(path);
  const key = Buffer.from(textOf(fields[8]), "base64");
  for (const secret of [key, winner.submission, winner.tracker, Buffer.from(code(original))])
    assert(!stored.includes(Buffer.from(secret)));
  // The browser envelope can authenticate the terminal bytes as-is.
  const shared = await openRetry(
    code(Buffer.from(JSON.stringify(fields.slice(0, 5)))),
    key,
    async () => ({
      access: async () => Uint8Array.from(ciphertext()),
      close() {},
    }),
  );
  try {
    assert.deepEqual(await shared.read(), winner);
  } finally {
    shared.close();
    key.fill(0);
  }
  for (const changed of [
    privateAssignment(pins, handle, current),
    Buffer.from(JSON.stringify(fields.with(5, "Aw=="))),
    Buffer.from(JSON.stringify(fields.with(3, "99".repeat(32)))),
  ])
    await assert.rejects(open(false, changed), mismatch);

  const saved = path + ".saved";
  renameSync(path, saved);
  symlinkSync(saved, path);
  await assert.rejects(open(), unavailable);
  unlinkSync(path);
  linkSync(saved, path);
  await assert.rejects(open(), unavailable);
  unlinkSync(path);
  renameSync(saved, path);
  chmodSync(path, 0o644);
  await assert.rejects(open(), unavailable);
  chmodSync(path, 0o600);

  const restarted = await open();
  try {
    assert.deepEqual(await restarted.read(), winner);
    // Even an open handle must not clear a replaced path or a file that
    // has stopped being private.
    renameSync(path, saved);
    try {
      await assert.rejects(restarted.clear(winner), unavailable);
    } finally {
      renameSync(saved, path);
    }
    chmodSync(folder, 0o755);
    await assert.rejects(restarted.clear(winner), unavailable);
    chmodSync(folder, 0o700);
    assert.deepEqual(await restarted.read(), winner);
    const bytes = ciphertext();
    const damaged = bytes.slice();
    damaged[0] = (damaged[0] ?? 0) ^ 1;
    const db = new DatabaseSync(path);
    try {
      const replace = db.prepare("UPDATE retry SET pending=?");
      replace.run(damaged);
      await assert.rejects(restarted.read(), unavailable);
      await assert.rejects(restarted.clear(winner), unavailable);
      await assert.rejects(restarted.save(winner), conflict);
      assert.deepEqual(ciphertext(), damaged);
      replace.run(bytes);
      await restarted.clear(winner);
      await assert.rejects(restarted.clear(winner), conflict);
      const empty = await open();
      try {
        assert.equal(await empty.read(), undefined);
      } finally {
        empty.close();
      }
      db.exec("DELETE FROM retry");
      await assert.rejects(restarted.read(), unavailable);
      await assert.rejects(open(), unavailable);
    } finally {
      db.close();
    }
  } finally {
    restarted.close();
  }
}

try {
  await run();
  console.log(
    "Terminal retry kept one encrypted packet across restart and refused stale clears, changed assignments and corruption.",
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
