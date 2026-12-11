// Only the test parent holds keys. Claimants get a public signature and
// independently check it with the native verifier before racing or stopping.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { parentPort, Worker } from "node:worker_threads";
import { requestRosterApproval } from "../remote/format2/roster-approval.ts";
import { openRosterAuthority } from "../remote/organizer/roster-authority.ts";
import { killAtCommit } from "./recorder-crash.ts";

const denied = /roster\.unavailable/;
const digest = (name: string) => hash("sha256", name);
const challenge = (name: string) => hash("sha256", name, "buffer");
const nonce = challenge("original");

function stage(issuer: string, id: string, revision: number) {
  return {
    id,
    policy: { issuer, reference: digest("reference"), revision, roster: digest("roster-" + id) },
    scope: {
      definition: digest("definition"),
      roll: digest("roll-" + id),
      code: digest("code-" + id),
    },
  };
}

async function approval(id: string, revision: number) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  const proposal = stage(Buffer.from(x, "base64url").toString("hex"), id, revision);
  const request = await requestRosterApproval(proposal.policy, proposal.scope);
  const signature = sign(null, request.statement, privateKey);
  return {
    proposal,
    signature: signature.toString("hex"),
    statement: request.statement.toString("hex"),
    grant: await request.verify(signature),
  };
}

async function claimant(
  path: string,
  id: string,
  original: string,
  successor: string,
  signature: string,
  phase: string,
) {
  const a = stage(original, "a", 1);
  const request = await requestRosterApproval(a.policy, a.scope);
  const grant = await request.verify(Buffer.from(signature, "hex"));
  const db = openRosterAuthority(path, a.policy, [a, stage(successor, "b", 2)], { id });
  const channel = parentPort;
  if (channel) {
    channel.once("message", () => {
      let outcome = "claimed";
      try {
        db.claim("a", grant, challenge(phase));
      } catch (error) {
        assert(error instanceof Error && error.message === "roster.unavailable");
        outcome = "refused";
      } finally {
        db.close();
      }
      channel.postMessage(outcome, []);
    });
    channel.postMessage("ready", []);
    return;
  }
  assert(phase === "before" || phase === "after");
  killAtCommit(phase, (sql) => {
    const row = sql.prepare("SELECT body FROM roster_checkpoint").get();
    const body = row?.["body"];
    assert(body instanceof Uint8Array);
    for (const bytes of [nonce.toString("hex"), signature, request.statement.toString("hex")])
      assert(Buffer.from(body).includes(bytes));
    if (phase === "before") assert(statSync(path + "-journal").size > 0);
    return phase;
  });
  db.claim("a", grant, nonce);
  assert.fail("interrupted claimant returned a permission");
}

async function race(argv: string[]) {
  const workers = ["left", "right"].map(
    (label) => new Worker(new URL(import.meta.url), { argv: [...argv, label] }),
  );
  try {
    let ready = 0;
    const replies = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<string>((resolve, reject) => {
            worker.once("error", reject);
            worker.once("exit", () => reject(Error("missing claim reply")));
            worker.on("message", (result: unknown) => {
              if (result === "ready") {
                if (++ready === workers.length)
                  for (const other of workers) other.postMessage("go", []);
              } else if (typeof result === "string") resolve(result);
              else reject(Error("unexpected reply"));
            });
          }),
      ),
    );
    assert.deepEqual(replies.toSorted(), ["claimed", "refused"]);
    return replies.indexOf("claimed") === 0 ? "left" : "right";
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

async function exercise(folder: string) {
  const a = await approval("a", 1);
  const b = await approval("b", 2);
  const policy = a.proposal.policy;
  const reviews = [a.proposal, b.proposal];
  const args = [policy.issuer, b.proposal.policy.issuer, a.signature];
  const path = join(folder, "checkpoint.sqlite");
  const earlier = join(folder, "earlier.sqlite");
  const created = openRosterAuthority(path, policy, reviews, "create");
  const { id } = created;
  const initial = created.latest();
  created.close();
  assert.equal(statSync(path).mode & 0o077, 0);
  assert.throws(() => openRosterAuthority(path, policy, reviews, "create"), { code: "EEXIST" });
  assert.throws(() => openRosterAuthority(earlier, policy, reviews, { id }), { code: "ENOENT" });
  copyFileSync(path, earlier);

  for (const phase of ["before", "after"]) {
    const child = spawnSync(process.execPath, [import.meta.filename, path, id, ...args, phase], {
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(child.error);
    assert.equal(child.signal, "SIGKILL", child.stderr);
    assert.equal(child.stdout, phase);
    const saved = openRosterAuthority(path, policy, reviews, { id });
    try {
      assert(!saved.hasPending());
      if (phase === "before") assert.deepEqual(saved.latest(), initial);
      else {
        const head = saved.latest();
        assert.deepEqual(head.log, [
          {
            ...a.proposal,
            challenge: nonce.toString("hex"),
            statement: a.statement,
            signature: a.signature,
          },
        ]);
        saved.copy(head);
        assert.throws(() => saved.dispatch({ serial: head.serial }), denied);
        assert.throws(() => saved.claim("a", a.grant, challenge("fresh")), denied);
      }
    } finally {
      saved.close();
    }
  }

  const first = openRosterAuthority(path, policy, reviews, { id });
  const other = openRosterAuthority(path, policy, reviews, { id });
  try {
    const spent = first.latest();
    first.change(spent, null);
    assert.throws(() => other.change(spent, null), denied);
    other.change(other.latest(), b.proposal.policy.issuer);
    first.update(first.latest(), 2, b.proposal.policy.roster);
    other.copy(other.latest());
    assert.throws(() => other.claim("b", b.grant, nonce), denied);
    const token = other.claim("b", b.grant, challenge("new"));
    other.copy(other.latest());
    first.change(first.latest(), null);
    assert.throws(() => other.dispatch(token), denied);
  } finally {
    first.close();
    other.close();
  }
  const resumed = openRosterAuthority(path, policy, reviews, { id });
  const retired = resumed.latest();
  resumed.close();
  assert.equal(retired.issuer, null);
  assert.equal(retired.log.length, 2);
  assert.equal(retired.serial, 6);
  assert.throws(() => openRosterAuthority(path, policy, [a.proposal], { id }), denied);
  // A genuine earlier file has the same ID. An outside floor distinguishes it.
  assert.throws(
    () => openRosterAuthority(earlier, policy, reviews, { id, prior: retired }),
    denied,
  );
  const original = openRosterAuthority(earlier, policy, reviews, { id });
  assert.deepEqual(original.latest(), initial);
  original.close();

  const rival = join(folder, "second.sqlite");
  const second = openRosterAuthority(rival, policy, reviews, "create");
  second.close();
  assert.throws(() => openRosterAuthority(rival, policy, reviews, { id }), denied);
  const side = await race([rival, second.id, ...args]);
  const winner = openRosterAuthority(rival, policy, reviews, { id: second.id });
  try {
    assert.deepEqual(
      winner.latest().log.map((c) => c.challenge),
      [challenge(side).toString("hex")],
    );
    const edited = new DatabaseSync(rival);
    try {
      for (const sql of [
        "UPDATE roster_checkpoint SET body=zeroblob(length(body))",
        "DELETE FROM roster_checkpoint",
      ]) {
        edited.exec(sql);
        assert.throws(() => winner.latest(), denied);
        assert.throws(() => openRosterAuthority(rival, policy, reviews, { id: second.id }), denied);
      }
    } finally {
      edited.close();
    }
  } finally {
    winner.close();
  }
}

mock.method(Date, "now", () => 1_800_000_007_000);
const [, , path, id, original, successor, signature, phase] = process.argv;
if (path) {
  assert(id && original && successor && signature && phase);
  await claimant(path, id, original, successor, signature, phase);
} else {
  const folder = mkdtempSync(join(tmpdir(), "sv-roster-authority-"));
  try {
    await exercise(folder);
    console.log(
      "Registrar custody survived interrupted commits, competing claims and rotation. An independent prior blocked a stale restore.",
    );
  } finally {
    mock.reset();
    rmSync(folder, { recursive: true, force: true });
  }
}
