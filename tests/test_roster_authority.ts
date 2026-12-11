// Only the test parent holds keys. Claimants get a public signature and
// independently check it with the native verifier before racing or stopping.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { parentPort, Worker } from "node:worker_threads";
import { requestRosterApproval } from "../remote/format2/roster-approval.ts";
import {
  importRosterCheckpoint,
  openRosterAuthority,
  openRosterGroup,
} from "../remote/organizer/roster-authority.ts";
import { killAtCommit } from "./recorder-crash.ts";

const denied = /roster\.unavailable/;
const digest = (name: string) => hash("sha256", name);
const challenge = (name: string) => hash("sha256", name, "buffer");
const nonce = challenge("original");

function stage(issuer: string, id: string, revision: number, reference = digest("reference")) {
  return {
    id,
    policy: { issuer, reference, revision, roster: digest("roster-" + id) },
    scope: {
      definition: digest("definition"),
      roll: digest("roll-" + id),
      code: digest("code-" + id),
    },
  };
}

async function approval(id: string, revision: number, reference?: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  const proposal = stage(Buffer.from(x, "base64url").toString("hex"), id, revision, reference);
  const request = await requestRosterApproval(proposal.policy, proposal.scope);
  const signature = sign(null, request.statement, privateKey);
  return {
    proposal,
    signature: signature.toString("hex"),
    statement: request.statement.toString("hex"),
    grant: await request.verify(signature),
  };
}

function pair(a: ReturnType<typeof stage>, b: ReturnType<typeof stage>) {
  return [a, b].map((review) => ({ original: review.policy, reviews: [review] }));
}

async function claimant(
  path: string,
  id: string,
  original: string,
  successor: string,
  signature: string,
  phase: string,
  otherSignature?: string,
) {
  const a = stage(original, "a", 1);
  const b = stage(successor, "b", 2, otherSignature ? digest("other") : undefined);
  const right = otherSignature && phase === "right";
  const target = right ? b : a;
  const request = await requestRosterApproval(target.policy, target.scope);
  const grant = await request.verify(Buffer.from(right ? otherSignature : signature, "hex"));
  const group = openRosterGroup(
    path,
    otherSignature ? pair(a, b) : [{ original: a.policy, reviews: [a, b] }],
    { id },
  );
  const db = group.authority(target.policy.reference);
  const channel = parentPort;
  if (channel) {
    channel.once("message", () => {
      let outcome = "claimed";
      try {
        db.claim(target.id, grant, otherSignature ? nonce : challenge(phase));
      } catch (error) {
        assert(error instanceof Error && error.message === "roster.unavailable");
        outcome = "refused";
      } finally {
        group.close();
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

async function race(argv: string[], ...extra: string[]) {
  const workers = ["left", "right"].map(
    (label) => new Worker(new URL(import.meta.url), { argv: [...argv, label, ...extra] }),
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

function interrupt(argv: string[], phase: string, ...extra: string[]) {
  const child = spawnSync(process.execPath, [import.meta.filename, ...argv, phase, ...extra], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(child.stdout, phase);
}

function reviewFiles(folder: string) {
  return {
    path: join(folder, "portable.sqlite"),
    earlier: join(folder, "before-withdrawal.sqlite"),
    copy: join(folder, "review.dat"),
  };
}

// A fresh process gets a packet on disk and separately supplied public pins.
// Reconstruct the reviewed plans without any objects from the claiming process.
async function reviewCheckpoint() {
  const [, , , folder, identity, issuerA, issuerB, pin] = process.argv;
  assert(folder && identity && issuerA && issuerB && pin);
  const { path, earlier, copy } = reviewFiles(folder);
  const a = stage(issuerA, "a", 1);
  const b = stage(issuerB, "b", 2, digest("other"));
  const plans = pair(a, b);
  const bytes = readFileSync(copy);
  const checked = await importRosterCheckpoint(bytes, plans, { id: identity, digest: pin });
  assert.throws(() => openRosterGroup(earlier, plans, checked), denied);
  const current = openRosterGroup(path, plans, checked);
  try {
    assert.deepEqual(current.exportCheckpoint(), { bytes, digest: pin });
    assert.equal(current.authority(a.policy.reference).latest().issuer, null);
    const active = current.authority(b.policy.reference);
    const head = active.latest();
    active.copy(head);
    assert(!active.hasPending());
    assert.throws(() => active.dispatch({ serial: head.serial }), denied);
    process.stdout.write(pin);
  } finally {
    current.close();
  }
}

// The reviewer keeps the digest separately and uses independently staged
// plans. Neither the SQLite file nor an embedded issuer identifies the custodian.
async function portable(
  folder: string,
  a: Awaited<ReturnType<typeof approval>>,
  b: Awaited<ReturnType<typeof approval>>,
) {
  const plans = pair(a.proposal, b.proposal);
  const { path, earlier, copy } = reviewFiles(folder);
  const start = openRosterGroup(path, plans, "create");
  const { id } = start;
  start.authority(a.proposal.policy.reference).claim("a", a.grant, nonce);
  const first = start.exportCheckpoint();
  start.close();
  copyFileSync(path, earlier);
  const saved = await importRosterCheckpoint(first.bytes, plans, { id, digest: first.digest });
  const next = openRosterGroup(path, plans, saved);
  const retired = next.authority(a.proposal.policy.reference);
  retired.change(retired.latest(), null);
  const other = next.authority(b.proposal.policy.reference);
  const token = other.claim("b", b.grant, challenge("different"));
  const packet = next.exportCheckpoint();
  const heads = next.checkpoint();
  next.close();
  writeFileSync(copy, packet.bytes, { flag: "wx", mode: 0o600 });
  const child = spawnSync(
    process.execPath,
    [
      import.meta.filename,
      "--review",
      folder,
      id,
      a.proposal.policy.issuer,
      b.proposal.policy.issuer,
      packet.digest,
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, packet.digest);
  // Even a valid later extension must be reviewed before reopening a stopped copy.
  assert.throws(() => openRosterGroup(path, plans, saved), denied);
  const expected = { id, digest: packet.digest };
  const bytes = readFileSync(copy);
  const checking = importRosterCheckpoint(bytes, plans.toReversed(), {
    ...expected,
    prior: saved.prior,
  });
  bytes.fill(0);
  const checked = await checking;
  assert.deepEqual(checked.prior, heads);
  assert(Object.isFrozen(checked) && Object.isFrozen(checked.prior));
  assert.throws(() => openRosterGroup(earlier, plans, checked), denied);
  const reopened = openRosterGroup(path, plans, checked);
  try {
    assert.deepEqual(reopened.exportCheckpoint(), packet);
    const restored = reopened.authority(b.proposal.policy.reference);
    restored.copy(restored.latest());
    assert(!restored.hasPending());
    assert.throws(() => restored.dispatch(token), denied);
  } finally {
    reopened.close();
  }
  await assert.rejects(
    () =>
      importRosterCheckpoint(first.bytes, plans, {
        id,
        digest: first.digest,
        prior: checked.prior,
      }),
    denied,
  );
  await assert.rejects(
    () =>
      importRosterCheckpoint(packet.bytes, plans, { ...expected, id: digest("other authority") }),
    denied,
  );
  await assert.rejects(
    () => importRosterCheckpoint(packet.bytes, plans, { id, digest: first.digest }),
    denied,
  );
  await assert.rejects(
    () => importRosterCheckpoint(packet.bytes, plans.slice(1), expected),
    denied,
  );
  const changed = { ...b.proposal, scope: { ...b.proposal.scope, roll: digest("changed roll") } };
  await assert.rejects(
    () => importRosterCheckpoint(packet.bytes, pair(a.proposal, changed), expected),
    denied,
  );
  // Even a correctly pinned packet cannot replace an earlier claim at the same serial.
  const fork = first.bytes.toString().replace(digest("original"), digest("rival"));
  await assert.rejects(
    () =>
      importRosterCheckpoint(Buffer.from(fork), plans, {
        id,
        digest: digest(fork),
        prior: saved.prior,
      }),
    denied,
  );
  // Supply matching digests so each case reaches the actual format or replay check.
  const tag = "SafeVote/roster-group/v2\0" + id;
  const text = tag + JSON.stringify(heads);
  assert(packet.bytes.equals(Buffer.from(text)));
  // The custodian attests to its own observation. A sample just inside the
  // signed window passes even after expiry. The boundary itself fails below.
  const lastSecond = text.replace('"claimed":1800000007', '"claimed":1800000906');
  assert.notEqual(lastSecond, text);
  await importRosterCheckpoint(Buffer.from(lastSecond), plans, { id, digest: digest(lastSecond) });
  for (const bad of [
    text.replace("/v2", "/v1"),
    text.slice(0, -1),
    text + "\n",
    text.replace('"serial":', '"serial":1,"serial":'),
    text.replace('"serial":', '"extra":1,"serial":'),
    text.replace('"term":1', '"term":2'),
    text.replace(b.signature, "00"),
    // Even an authenticated packet must contain each actual registrar's
    // signature and canonical statement, including the withdrawn registrar.
    text.replace(a.signature, b.signature),
    text.replace(b.signature, a.signature),
    text.replace(b.statement, a.statement),
    text.replace('"issued":1800000007', '"issued":1800000006'),
    text.replace('"claimed":1800000007', '"claimed":1800000006'),
    text.replace('"claimed":1800000007', '"claimed":1800000907'),
    text.replace('"claimed":1800000007,', ""),
    text.replace(digest("different"), digest("original")),
    tag + " ".repeat((1 << 20) + 1),
  ]) {
    assert.notEqual(text, bad);
    await assert.rejects(
      () => importRosterCheckpoint(Buffer.from(bad), plans, { id, digest: digest(bad) }),
      denied,
    );
  }
}

async function crossElection(folder: string) {
  const a = await approval("a", 1);
  const b = await approval("b", 2, digest("other"));
  await portable(folder, a, b);
  const plans = pair(a.proposal, b.proposal);
  const path = join(folder, "group.sqlite");
  const backup = join(folder, "old-group.sqlite");
  assert.throws(() => openRosterGroup(path, [], "create"), denied);
  assert.throws(() => openRosterGroup(path, pair(a.proposal, a.proposal), "create"), denied);
  assert.throws(
    () =>
      openRosterGroup(path, pair(a.proposal, { ...b.proposal, scope: a.proposal.scope }), "create"),
    denied,
  );
  const start = openRosterGroup(path, plans, "create");
  const { id } = start;
  const initial = start.checkpoint();
  start.close();
  copyFileSync(path, backup);
  const args = [a.proposal.policy.issuer, b.proposal.policy.issuer, a.signature];
  const side = await race([path, id, ...args], b.signature);
  const [winner, loser] = side === "left" ? ([a, b] as const) : ([b, a] as const);
  const resumed = openRosterGroup(path, plans.toReversed(), { id, prior: initial });
  try {
    const first = resumed.authority(winner.proposal.policy.reference);
    const second = resumed.authority(loser.proposal.policy.reference);
    assert.throws(() => resumed.authority(digest("unknown")), denied);
    const prior = resumed.checkpoint();
    assert(Object.isFrozen(prior));
    assert.deepEqual(
      prior.flatMap((head) => head.log),
      [
        {
          ...winner.proposal,
          challenge: nonce.toString("hex"),
          issued: 1_800_000_007,
          claimed: 1_800_000_007,
          statement: winner.statement,
          signature: winner.signature,
        },
      ],
    );
    // Even the unspent reference must not reopen on its own or against
    // the genuine old group file when the other claim is missing.
    assert.throws(
      () => openRosterAuthority(path, loser.proposal.policy, [loser.proposal], { id }),
      denied,
    );
    assert.throws(() => openRosterGroup(path, plans, { id, prior: prior.slice(1) }), denied);
    assert.throws(() => openRosterGroup(backup, plans, { id, prior }), denied);
    assert(!first.hasPending() && !second.hasPending());
    first.change(first.latest(), null);
    const withdrawn = resumed.checkpoint();
    assert.throws(() => second.claim(loser.proposal.id, loser.grant, nonce), denied);
    assert.deepEqual(resumed.checkpoint(), withdrawn);
    assert(!second.hasPending());
    const token = second.claim(loser.proposal.id, loser.grant, challenge("fresh"));
    second.copy(second.latest());
    first.change(first.latest(), loser.proposal.policy.issuer);
    assert.equal(second.dispatch(token).challenge, digest("fresh"));
    assert.deepEqual(
      resumed
        .checkpoint()
        .flatMap((s) => s.log.map((c) => c.challenge))
        .toSorted(),
      [digest("original"), digest("fresh")].toSorted(),
    );
  } finally {
    resumed.close();
  }

  // The second election can spend the challenge only if the first claim
  // never committed. A lost reply after COMMIT cannot grant a second use.
  for (const phase of ["before", "after"]) {
    const file = join(folder, phase + ".sqlite");
    const made = openRosterGroup(file, plans, "create");
    made.close();
    interrupt([file, made.id, ...args], phase, b.signature);
    const saved = openRosterGroup(file, plans, { id: made.id });
    try {
      const second = saved.authority(b.proposal.policy.reference);
      const claim = () => second.claim("b", b.grant, nonce);
      if (phase === "after") assert.throws(claim, denied);
      else claim();
      assert.deepEqual(
        saved.checkpoint().flatMap((head) => head.log.map((entry) => entry.id)),
        [phase === "before" ? "b" : "a"],
      );
    } finally {
      saved.close();
    }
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
    interrupt([path, id, ...args], phase);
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
            issued: 1_800_000_007,
            claimed: 1_800_000_007,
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

const [, , path, id, original, successor, signature, phase, otherSignature] = process.argv;
// Review well after the original 15-minute grant expired.
mock.method(Date, "now", () => (path === "--review" ? 1_800_086_407_000 : 1_800_000_007_000));
if (path === "--review") {
  await reviewCheckpoint();
} else if (path) {
  assert(id && original && successor && signature && phase);
  await claimant(path, id, original, successor, signature, phase, otherSignature);
} else {
  const folder = mkdtempSync(join(tmpdir(), "sv-roster-authority-"));
  try {
    await exercise(folder);
    await crossElection(folder);
    console.log(
      "Registrar custody survived interrupted commits, competing claims across elections and rotation. A separate reviewer process blocked a stale restore.",
    );
  } finally {
    mock.reset();
    rmSync(folder, { recursive: true, force: true });
  }
}
