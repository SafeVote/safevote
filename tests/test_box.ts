/* A real loopback return and two offline recounts. No permanent test keys or network dependencies. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { auditRecord } from "../remote/evidence.ts";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { B, W, read, verify, audit, signature } from "../remote/shared.ts";
import { setup, witness, seal, decrypt, tally, publish } from "../remote/operations.ts";
import { contribute, distribute, receive, release } from "../remote/guardians.ts";
import { serve } from "../remote/server.ts";
import { openIntake, checkFrozen } from "../remote/intake.ts";
const C = SafeVoteCount;
const tmp = mkdtempSync(join(tmpdir(), "sv-box-"));
const file = (name) => join(tmp, name);
const d = file("poll"),
  intake = join(d, "intake");
const contents = (f) => readFileSync(f, "utf8");
const flip = (h) => (h[0] === "f" ? "0" : "f") + h.slice(1);
const encode = (rows) => rows.map((r) => JSON.stringify(r) + "\n").join("");
let time = 1700000000;
const clock = () => time;
let host;
const launch = async () => {
  host = await serve(intake, { port: 0, clock });
};
const stop = async () => {
  if (host) await new Promise((resolve) => host.server.close(resolve));
  host = null;
};
async function post(data, path = "/cast", extra = {}) {
  const r = await fetch(host.origin + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify(data),
  });
  return [r.status, await r.json()];
}
const keyfile = (role, i) => join(d, role, i + ".json");
const credential = async (i) =>
  B.unlock(read(keyfile("voters", i)), contents(join(d, "voters", i + ".pass")).trim());
function* fragments(text) {
  for (let i = 0; i < text.length; i += 1297) yield text.slice(i, i + 1297);
}
const web = (pin, text, ticket?: unknown) => C.recount(pin, C.lines(fragments(text)), ticket);
async function exercise() {
  const { pin, stop: deadline } = await setup(d, { start: time, seconds: 200 });
  await launch();
  const trust = await (await fetch(host.origin + "/election")).json(),
    e = await B.election(pin, trust[1]);
  assert.equal(W.group(verify("box-config", trust, []).key), e.key);
  const wrong = structuredClone(trust);
  wrong[1][1] = "44";
  assert.throws(() => verify("box-config", wrong, []), /pin-mismatch/);
  wrong[1][7][0][0][1][0] = flip(wrong[1][7][0][0][1][0]);
  wrong[0] = await B.pinFor(wrong[1]);
  assert.throws(() => verify("box-config", wrong, []), /knowledge-proof/);
  await assert.rejects(B.election(wrong[0], wrong[1]), /knowledge-proof/);
  const a = await credential(1),
    b = await credential(2);
  await assert.rejects(B.unlock(read(keyfile("voters", 1)), "wrong passphrase"));
  const draft = await B.prepare(e, a.voter, 1, [0, 1]);
  await B.challengeDraft(e, draft, [0, 1]);
  await assert.rejects(B.challengeDraft(e, draft, [1, 1]), /opening-mismatch/);
  const packet = async (v, r, marks) =>
    B.authorize(e, v, (await B.prepare(e, v.voter, r, marks)).body);
  const old = await packet(a, 1, [0, 1]),
    second = await packet(b, 1, [1, 2]);
  const next = await packet(a, 2, [2, 0]),
    rival = await packet(a, 2, [3, 1]);
  const proof = await B.statusRequest(e, a);
  assert.equal((await post(a.voter, "/status"))[0], 400);
  assert.equal((await post([b.voter, ...proof.slice(1)], "/status"))[0], 403);
  assert.equal((await post(await B.statusRequest(e, a, 1), "/status"))[0], 403);
  assert.deepEqual(await post(proof, "/status"), [200, null]);
  assert.equal((await post(proof, "/status"))[0], 403);
  assert.equal((await post(old, "/cast", { origin: "https://wrong.example" }))[0], 403);
  assert.equal((await post(next))[0], 409);
  const invalid = structuredClone(old);
  invalid[0][0] = "f".repeat(512);
  assert.equal((await post(invalid))[0], 403);
  assert.equal((await post([old[0], flip(old[1])]))[0], 400);
  const broken = structuredClone(old[0]);
  broken[2][0][1][1] = flip(broken[2][0][1][1]);
  assert.equal((await post(await B.authorize(e, a, broken)))[1].error, "invalid-contest-proof");
  const switched = structuredClone(old[0]);
  switched[2][0][0].reverse();
  assert.equal((await post(await B.authorize(e, a, switched)))[1].error, "invalid-selection-proof");
  const [code, r1] = await post(old);
  assert.equal(code, 200);
  assert.equal((await post([old[0], flip(old[1])]))[0], 400);
  assert.equal(verify("box-receipt", trust, r1).tracker, r1[3]);
  await B.receipt(e, r1, W.hex(await B.tracker(e, old[0])));
  assert.throws(() => host.box.freeze(file("too-early")), /still-open/);
  await stop();
  await launch();
  assert.deepEqual(await post(old), [200, r1]);
  assert.deepEqual(await post(await B.statusRequest(e, a), "/status"), [200, [old, r1]]);
  time++;
  const [r2, r2retry] = await Promise.all([post(second), post(second)]);
  assert.equal(r2[0], 200);
  assert.deepEqual(r2, r2retry);
  time++;
  const raced = await Promise.all([post(next), post(rival)]);
  assert.deepEqual(raced.map((x) => x[0]).sort(), [200, 409]);
  const which = raced.findIndex((x) => x[0] === 200),
    r3 = raced[which][1];
  const expected = which === 0 ? [0, 1, 1, 0, 1, 0, 1] : [0, 1, 0, 1, 0, 1, 1];
  assert.equal(r3[1], "2");
  time = deadline;
  assert.equal((await post(await packet(b, 2, [1, 0])))[0], 410);
  const board = file("board"),
    sealed = file("sealed"),
    final = file("final");
  host.box.freeze(board);
  assert.deepEqual(await post(old), [200, r1]);
  await stop();
  await launch();
  const backup = file("backup");
  host.box.freeze(backup);
  assert.equal(contents(backup), contents(board));
  const first = audit("inspect", pin, board);
  assert.equal(first.admissions, 3);
  assert.equal(first.turnout, 2);
  const witnessKeys = [1, 2, 4].map((i) => keyfile("witnesses", i));
  await assert.rejects(
    witness(witnessKeys[0], board, () => time - 1),
    /wrong-witness-or-time/,
  );
  const signatures = await Promise.all(witnessKeys.map((k) => witness(k, board, clock)));
  assert.throws(() => seal(pin, board, file("few"), signatures.slice(1)), /invalid-quorum/);
  assert.throws(
    () => seal(pin, board, file("repeat"), [signatures[0], ...signatures.slice(0, 2)]),
    /invalid-quorum/,
  );
  const rows = contents(board)
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const short = file("short");
  writeFileSync(short, encode(rows.slice(0, -1)));
  await assert.rejects(witness(witnessKeys[0], short, clock), /conflicting-close/);
  assert.throws(() => seal(pin, short, file("omitted"), signatures), /invalid-quorum/);
  const aggregate = seal(pin, board, sealed, signatures);
  const guardians = [1, 2, 3].map((i) => keyfile("guardians", i));
  const shares = await Promise.all(guardians.map((k) => decrypt(k, sealed, clock)));
  for (const pair of [
    [0, 1],
    [1, 2],
    [2, 0],
  ]) {
    const s = pair.map((i) => shares[i]);
    const out = pair[0] === 0 ? final : file("pair" + pair[0]);
    const result = await tally(pin, sealed, out, s);
    assert.deepEqual(result.totals, expected);
    assert.deepEqual(await web(pin, contents(out)), result);
  }
  const record = contents(final);
  // The private line is an input to the verifier, never a row of the public record.
  const streamTicket = (input: string) => {
    const child = spawnSync(".lake/build/bin/safevote", ["recount-with-receipt", pin], {
      input,
      encoding: "utf8",
    });
    assert.ifError(child.error);
    const reply = JSON.parse(child.stdout);
    assert.equal(child.status, reply.ok ? 0 : 1);
    return reply;
  };
  assert.equal(streamTicket("").error, "invalid-receipt");
  assert.equal(streamTicket("not-json\n" + record).error, "invalid-receipt");
  assert.equal(streamTicket(" ".repeat(1048577) + "\n").error, "request-limit");
  assert.equal(streamTicket(JSON.stringify(r1) + "\n").error, "empty-record");
  assert.equal(
    streamTicket(JSON.stringify(r1) + "\n" + record.slice(0, -1)).error,
    "truncated-record",
  );
  assert.equal(
    streamTicket(JSON.stringify([...r1.slice(0, 4), flip(r1[4])]) + "\n" + record).error,
    "invalid-receipt",
  );
  for (const [r, status] of [
    [r1, "superseded"],
    [r2[1], "counted"],
    [r3, "counted"],
  ]) {
    const { result } = await auditRecord(pin, final, r);
    assert.equal(result.receipt, status);
    assert.deepEqual(streamTicket(JSON.stringify(r) + "\n" + record).result, result);
    assert.deepEqual(await web(pin, record, r), result);
  }
  for (const [position, status] of [
    [0, "slot-conflict"],
    [3, "outside-close"],
  ]) {
    const fake = W.hex(B.random(32)),
      t = time - 1;
    const signed = [
      pin,
      String(position),
      String(t),
      fake,
      signature(read(join(intake, "key.json")), await B.message(e, position, t, fake)),
    ];
    assert.equal((await auditRecord(pin, final, signed)).result.receipt, status);
    assert.equal((await web(pin, record, signed)).receipt, status);
  }
  await assert.rejects(
    auditRecord(pin, final, [...r1.slice(0, 4), flip(r1[4])]),
    /invalid-receipt/,
  );
  assert.throws(() => audit("recount", flip(pin), final), /pin-mismatch/);
  assert.throws(() => audit("recount", pin, sealed), /wrong-record-stage/);
  assert.throws(() => audit("aggregate", pin, final), /wrong-record-stage/);
  const all = record
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const bad = async (edit, reason) => {
    const copy = structuredClone(all);
    edit(copy);
    const text = encode(copy);
    writeFileSync(file("bad"), text);
    assert.throws(() => audit("recount", pin, file("bad")), reason);
    await assert.rejects(web(pin, text));
  };
  await bad((xs) => {
    xs[2] = xs[1];
  }, /invalid-roll/);
  await bad((xs) => {
    [xs[4], xs[5]] = [xs[5], xs[4]];
  }, /invalid-order/);
  await bad((xs) => {
    xs[4][2][4] = flip(xs[4][2][4]);
  }, /invalid-receipt/);
  await bad((xs) => {
    xs[4][1][1] = flip(xs[4][1][1]);
  }, /voter-signature/);
  await bad((xs) => {
    xs.at(-1)[2][0] = "2";
  }, /wrong-total/);
  await bad((xs) => {
    xs.at(-1)[1].pop();
  }, /need-two/);
  await bad((xs) => {
    xs.at(-1)[1][1] = xs.at(-1)[1][0];
  }, /duplicate-guardian/);
  await bad((xs) => {
    const s = xs.at(-1)[1][1][1][0][1];
    s[1] = flip(s[1]);
  }, /invalid-share-proof/);
  await bad((xs) => xs.push(xs.at(-1)), /unexpected-row/);
  for (const [s, reason] of [
    [record.slice(0, -1), /truncated-record/],
    ["0".repeat(1048577), /request-limit/],
  ] as const) {
    writeFileSync(file("bad"), s);
    assert.throws(() => audit("recount", pin, file("bad")), reason);
    await assert.rejects(web(pin, s));
  }

  // Two malicious guardians can correctly decrypt a substituted aggregate using
  // A's first ballot. A verifier must independently derive the real inputs.
  const xs = await B.checkBody(e, old[0]),
    ys = await B.checkBody(e, second[0]);
  const substituted = {
    ...aggregate,
    aggregate: xs.map((ct, i) => B.product([ct, ys[i]]).map(W.chunks)),
  };
  const malicious = await Promise.all(
    guardians.slice(0, 2).map((k) => release(e, substituted, read(k))),
  );
  const wrongCounts = await C.tabulate(e, substituted, malicious);
  assert.deepEqual(wrongCounts, ["1", "1", "0", "0", "0", "1", "1"]);
  await bad((xs) => {
    xs[xs.length - 1] = ["tally", malicious, wrongCounts];
  }, /invalid-share-proof/);
  assert.throws(
    () => checkFrozen(intake, { electionPin: pin, close: flip(first.close) }),
    /wrong-frozen-board/,
  );
  assert.equal(publish(intake, final).close, first.close);
  assert.equal(await (await fetch(host.origin + "/record")).text(), record);
  assert.equal((await fetch(host.origin + "/key.json")).status, 404);
  assert(!record.includes("PRIVATE KEY") && !record.includes(read(keyfile("voters", 1))[4]));
  await stop();
  console.log(
    "Public recount, replacement, retries, conflicts, close, all guardian pairs and alternate tally passed.",
  );
}
async function empty() {
  const dir = file("zero");
  const { pin } = await setup(dir, { start: time - 60, seconds: 60, participants: 1 });
  const db = await openIntake(join(dir, "intake"), clock);
  const board = file("zero-board"),
    sealed = file("zero-sealed"),
    final = file("zero-result");
  db.freeze(board);
  db.close();
  const sigs = await Promise.all(
    [1, 2, 3].map((i) => witness(join(dir, "witnesses", i + ".json"), board, clock)),
  );
  seal(pin, board, sealed, sigs);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(join(dir, "guardians", i + ".json"), sealed, clock)),
  );
  const result = await tally(pin, sealed, final, shares);
  assert.deepEqual(result.totals, Array(7).fill(0));
  assert.deepEqual(result, await web(pin, contents(final)));
  console.log("Empty turnout passed.");
}
async function ceremony() {
  const epoch = W.hex(B.random(32));
  const actors = await Promise.all([1, 2, 3].map((i) => contribute(epoch, i)));
  const peers = actors.map((a) => a.announcement);
  const encrypted = await Promise.all(actors.map((a) => distribute(a.local, peers)));
  const inbox = encrypted.map((row) => row[0]);
  await receive(actors[0].local, peers, inbox);
  await assert.rejects(receive(actors[1].local, peers, inbox));
  await assert.rejects(receive(actors[0].local, peers, [flip(inbox[0]), ...inbox.slice(1)]));
  actors[1].local.secrets[0] = W.scalar(2n);
  inbox[1] = (await distribute(actors[1].local, peers))[0];
  await assert.rejects(receive(actors[0].local, peers, inbox), /invalid-contribution/);
  console.log("Guardian exchange rejected corrupt, misdirected and inconsistent contributions.");
}
try {
  await ceremony();
  await exercise();
  await empty();
} finally {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
}
