/* A real loopback return and file and stream adapters for the Lean recount. No permanent test keys or network dependencies. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { auditRecord } from "../remote/evidence.ts";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { B, W, read, verify, audit, signature } from "../remote/shared.ts";
import type {
  CastRow,
  CipherWire,
  Credential,
  Election,
  Envelope,
  RecordRow,
  RecountSummary,
} from "../remote/shared.ts";
import { setup, witness, seal, decrypt, tally, publish } from "../remote/operations.ts";
import { contribute, distribute, receive, release } from "../remote/guardians.ts";
import type { GuardianKey } from "../remote/guardians.ts";
import { serve } from "../remote/server.ts";
import type { Served } from "../remote/server.ts";
import { openIntake, checkFrozen } from "../remote/intake.ts";
import { checkUnpublishedIntake } from "./intake-routes.ts";
import {
  boxTrustOf,
  credentialFileOf,
  fieldsOf,
  item,
  localBox,
  parse,
  receiptOf,
  recordRowsOf,
  tallyRow,
  textOf,
} from "./helpers.ts";
import { tabulate } from "../remote/recount.ts";
const C = SafeVoteCount;
const tmp = mkdtempSync(join(tmpdir(), "sv-box-"));
const file = (name: string): string => join(tmp, name);
const d = file("poll"),
  intake = join(d, "intake");
const contents = (f: string): string => readFileSync(f, "utf8");
const flip = (h: string): string => (h[0] === "f" ? "0" : "f") + h.slice(1);
const encode = (rows: readonly unknown[]): string =>
  rows.map((r) => JSON.stringify(r) + "\n").join("");
let time = 1700000000;
const clock = (): number => time;
let host: Served | null = null;
function live(): Served {
  assert(host);
  return host;
}
const closed = (served: Served): Promise<unknown> =>
  new Promise((resolve) => served.server.close(resolve));
const launch = async (): Promise<void> => {
  host = await serve(intake, { port: 0, clock });
};
const stop = async (): Promise<void> => {
  if (host) await closed(host);
  host = null;
};
type Reply = [status: number, body: unknown];
async function send(
  origin: string,
  path: string,
  data: unknown,
  extra: Record<string, string> = {},
): Promise<Reply> {
  const r = await fetch(origin + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify(data),
  });
  const body: unknown = await r.json();
  return [r.status, body];
}
const post = (data: unknown, path = "/cast", extra: Record<string, string> = {}): Promise<Reply> =>
  send(live().origin, path, data, extra);
const refusal = ([, body]: Reply): unknown => fieldsOf(body)["error"];
const keyfile = (role: string, i: number): string => join(d, role, i + ".json");
const credential = async (i: number): Promise<Credential> =>
  B.unlock(read(keyfile("voters", i)), contents(join(d, "voters", i + ".pass")).trim());
// A well-formed voting key that no roll has ever listed.
const outsider = async (): Promise<Credential> => {
  const pass = W.hex(B.random(12));
  return B.unlock(await B.register(pass), pass);
};
function guardianKey(path: string): GuardianKey {
  const { id, secret } = fieldsOf(read(path));
  assert(typeof id === "number" && typeof secret === "string");
  return { id, secret };
}
function castRow(rows: readonly RecordRow[], index: number): CastRow {
  const row = rows[index];
  assert(row?.[0] === "cast");
  return row;
}
function* fragments(whole: string): Generator<string, void, undefined> {
  for (let i = 0; i < whole.length; i += 1297) yield whole.slice(i, i + 1297);
}
const streamed = (pin: string, record: string, ticket?: unknown): Promise<RecountSummary> =>
  C.recount(pin, C.lines(fragments(record)), ticket);
// A stalled producer cannot hold a cancelled recount or suppress a complete
// Lean refusal. The verifier uses 64 KiB reads, so supply a full chunk before
// blocking when exercising an early exit. Never depend on the speed of a pipe.
async function streamLifetime(pin: string, ticket: unknown) {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const pending = Promise.withResolvers<IteratorResult<string>>();
    let returned = 0;
    const rows = cancel ? [] : ["]", "x".repeat(65535)];
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const row = rows.shift();
            if (row !== undefined) return Promise.resolve({ done: false as const, value: row });
            if (cancel) controller.abort(Error("cancel-during-read"));
            return pending.promise;
          },
          async return() {
            returned++;
            throw Error("late source cleanup");
          },
        };
      },
    };
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    await assert.rejects(
      C.recount(pin, source, ticket, signal),
      cancel ? /cancel-during-read/ : /invalid-wire/,
    );
    assert.equal(returned, 1);
    if (cancel) pending.reject(Error("late read"));
  }
  await assert.rejects(
    C.recount(pin, [], ticket, AbortSignal.abort(Error("pre-cancelled"))),
    /pre-cancelled/,
  );
  await assert.rejects(C.recount(pin, ["[]\n[]"]), /request-limit/);
  await assert.rejects(
    C.recount(pin, [], {
      toJSON: () => {
        throw Error("private detail");
      },
    }),
    /^Error: invalid-receipt$/,
  );
}
// A status request from a key outside the roll is refused as an unknown key
// before its nonce can cost anything. Each one is sent twice: had the first been
// remembered, the second would be refused as a replay instead, and enough of
// them would fill the bounded replay table and lock enrolled voters out.
async function refuseOutsiders(e: Election, enrolled: Credential): Promise<void> {
  const refused = [403, { error: "unknown-key" }];
  const keys = await Promise.all([outsider(), outsider(), outsider()]);
  for (let round = 0; round < 32; round++) {
    for (const key of keys) {
      const stray = await B.statusRequest(e, key);
      assert.deepEqual(await post(stray, "/status"), refused);
      assert.deepEqual(await post(stray, "/status"), refused);
    }
  }
  assert.deepEqual(await post(await B.statusRequest(e, enrolled), "/status"), [200, null]);
  // A hosted box keeps its replay state in a database, behind consumeStatus.
  // The same refusal must come before that write.
  // Its lookup replays stored proofs, so a replayed request must stop at the nonce.
  const spent: string[] = [];
  let lookups = 0;
  const hosted = await serve(intake, {
    port: 0,
    hostedBox: {
      ...live().box,
      consumeStatus: async (nonce) => {
        if (spent.includes(nonce)) throw Error("invalid-status-proof");
        spent.push(nonce);
      },
      lookup: (voter) => {
        lookups++;
        return live().box.lookup(voter);
      },
      close: () => undefined,
    },
  });
  try {
    const stray = await B.statusRequest(e, item(keys, 0));
    assert.deepEqual(await send(hosted.origin, "/status", stray), refused);
    assert.deepEqual(await send(hosted.origin, "/status", stray), refused);
    assert.deepEqual(spent, []);
    assert.equal(lookups, 0);
    const fresh = await B.statusRequest(e, enrolled);
    assert.deepEqual(await send(hosted.origin, "/status", fresh), [200, null]);
    assert.deepEqual(spent, [fresh[2]]);
    assert.deepEqual(await send(hosted.origin, "/status", fresh), [
      403,
      { error: "invalid-status-proof" },
    ]);
    assert.equal(lookups, 1);
  } finally {
    await closed(hosted);
  }
}
// A verifier that runs out of time is the service’s condition, and so is a
// writer gate that finds its database a step behind. The voter is told to try
// again, not that the ballot was wrong. The operator's log names each reason
// the voter was not told, once a second at most, and never quotes a request.
async function reportServiceConditions(): Promise<void> {
  const reasons = [
    "verifier-timeout",
    "authority-prefix-disagreement",
    "authority-prefix-disagreement",
    "revision-conflict",
    "writer-fenced",
    "Unexpected token 'x', \"secret\" is not valid JSON",
    "authority-prefix-disagreement",
  ];
  const lines: string[] = [];
  let second = 1000;
  const slow = await serve(intake, {
    port: 0,
    clock: () => second,
    log: (line) => lines.push(line),
    hostedBox: {
      ...live().box,
      accept: () => Promise.reject(new Error(reasons.shift())),
      close: () => undefined,
    },
  });
  try {
    const busy = [503, { error: "busy" }],
      failed = [400, { error: "request-failed" }];
    const cast = (): Promise<unknown> => send(slow.origin, "/cast", []);
    assert.deepEqual(await cast(), busy);
    assert.deepEqual(await cast(), busy);
    assert.deepEqual(await cast(), busy);
    assert.deepEqual(await cast(), [409, { error: "revision-conflict" }]);
    assert.deepEqual(await cast(), failed);
    assert.deepEqual(await cast(), failed);
    second++;
    assert.deepEqual(await cast(), busy);
    assert.deepEqual(lines, [
      "Refused /cast verifier-timeout",
      "Refused /cast authority-prefix-disagreement",
      "Refused /cast writer-fenced",
      "Refused /cast operation-failed",
      "Refused /cast authority-prefix-disagreement and 1 more",
    ]);
  } finally {
    await closed(slow);
  }
}
async function exercise(): Promise<void> {
  const { pin, stop: deadline } = await setup(d, { start: time, seconds: 200 });
  await launch();
  await checkUnpublishedIntake(live().origin);
  const electionReply = await fetch(live().origin + "/election");
  assert.equal(electionReply.status, 200);
  assert.equal(electionReply.headers.get("SafeVote-Intake-Time"), String(time));
  const trust = boxTrustOf(await electionReply.json()),
    e = await B.election(pin, trust[1]);
  assert.equal(W.group(verify("box-config", trust, []).key), e.key);
  const wrong = structuredClone(trust);
  wrong[1][1] = "44";
  assert.throws(() => verify("box-config", wrong, []), /pin-mismatch/);
  const knowledge = item(wrong[1][7], 0)[0][1];
  knowledge[0] = flip(knowledge[0]);
  wrong[0] = await B.pinFor(wrong[1]);
  assert.throws(() => verify("box-config", wrong, []), /knowledge-proof/);
  await assert.rejects(B.election(wrong[0], wrong[1]), /knowledge-proof/);
  const a = await credential(1),
    b = await credential(2);
  await assert.rejects(B.unlock(read(keyfile("voters", 1)), "wrong passphrase"));
  const draft = await B.prepare(e, a.voter, 1, [0, 1]);
  await B.challengeDraft(e, draft, [0, 1]);
  await assert.rejects(B.challengeDraft(e, draft, [1, 1]), /opening-mismatch/);
  const packet = async (v: Credential, r: number, marks: readonly number[]): Promise<Envelope> =>
    B.authorize(e, v, (await B.prepare(e, v.voter, r, marks)).body);
  const original = (await B.prepare(e, a.voter, 1, [0, 1])).body;
  const editable = structuredClone(original);
  const signing = B.authorize(e, a, editable);
  editable[1] = "2";
  item(editable[2], 0)[0].reverse();
  const old = await signing;
  assert.deepEqual(old[0], original, "signing returned a body changed after dispatch");
  const second = await packet(b, 1, [1, 2]);
  const next = await packet(a, 2, [2, 0]),
    rival = await packet(a, 2, [3, 1]);
  const proof = await B.statusRequest(e, a);
  assert.equal((await post(a.voter, "/status"))[0], 400);
  assert.equal((await post([b.voter, ...proof.slice(1)], "/status"))[0], 403);
  assert.equal((await post(await B.statusRequest(e, a, 1), "/status"))[0], 403);
  assert.deepEqual(await post(proof, "/status"), [200, null]);
  assert.equal((await post(proof, "/status"))[0], 403);
  await refuseOutsiders(e, a);
  await reportServiceConditions();
  assert.equal((await post(old, "/cast", { origin: "https://wrong.example" }))[0], 403);
  assert.equal((await post(next))[0], 409);
  const invalid = structuredClone(old);
  invalid[0][0] = "f".repeat(512);
  // Substituting a key invalidates the signature before the roll is read.
  assert.deepEqual(await post(invalid), [400, { error: "invalid-voter-signature" }]);
  assert.equal((await post([old[0], flip(old[1])]))[0], 400);
  const broken = structuredClone(old[0]);
  const contestProof = item(broken[2], 0)[1];
  contestProof[1] = flip(contestProof[1]);
  assert.equal(refusal(await post(await B.authorize(e, a, broken))), "invalid-contest-proof");
  const switched = structuredClone(old[0]);
  item(switched[2], 0)[0].reverse();
  assert.equal(refusal(await post(await B.authorize(e, a, switched))), "invalid-selection-proof");
  const [code, accepted] = await post(old);
  assert.equal(code, 200);
  const r1 = receiptOf(accepted);
  assert.equal((await post([old[0], flip(old[1])]))[0], 400);
  assert.equal(verify("box-receipt", trust, r1).tracker, r1[3]);
  await B.receipt(e, r1, W.hex(await B.tracker(e, old[0])));
  assert.throws(() => localBox(live()).freeze(file("too-early")), /still-open/);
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
  assert.deepEqual(
    raced.map((x) => x[0]).toSorted((x, y) => x - y),
    [200, 409],
  );
  const which = raced.findIndex((x) => x[0] === 200),
    r3 = receiptOf(item(raced, which)[1]);
  const expected = which === 0 ? [0, 1, 1, 0, 1, 0, 1] : [0, 1, 0, 1, 0, 1, 1];
  assert.equal(r3[1], "2");
  time = deadline;
  const late = await packet(b, 2, [1, 0]);
  assert.equal((await post(late))[0], 410);
  // The deadline is a latch. This intake has read its clock at the deadline, so
  // a clock that steps back into the window admits nothing more, before a
  // restart or after one. A return it admitted still gets its receipt.
  time = deadline - 1;
  const latched = await fetch(live().origin + "/election");
  assert.equal(latched.headers.get("SafeVote-Intake-Time"), String(deadline));
  assert.deepEqual(await latched.json(), trust);
  const ended = [410, { error: "outside-window" }];
  assert.deepEqual(await post(late), ended);
  await stop();
  await launch();
  assert.deepEqual(await post(late), ended);
  assert.deepEqual(await post(old), [200, r1]);
  assert.throws(() => localBox(live()).freeze(file("stepped-back")), /still-open/);
  time = deadline;
  const board = file("board"),
    sealed = file("sealed"),
    final = file("final");
  localBox(live()).freeze(board);
  assert.deepEqual(await post(old), [200, r1]);
  await stop();
  await launch();
  const backup = file("backup");
  localBox(live()).freeze(backup);
  assert.equal(contents(backup), contents(board));
  const first = audit("inspect", pin, board);
  assert.equal(first.admissions, 3);
  assert.equal(first.turnout, 2);
  const witnessKeys = [1, 2, 4].map((i) => keyfile("witnesses", i));
  await assert.rejects(
    witness(item(witnessKeys, 0), board, () => time - 1),
    /wrong-witness-or-time/,
  );
  const signatures = await Promise.all(witnessKeys.map((k) => witness(k, board, clock)));
  assert.throws(() => seal(pin, board, file("few"), signatures.slice(1)), /invalid-quorum/);
  assert.throws(
    () => seal(pin, board, file("repeat"), [signatures[0], ...signatures.slice(0, 2)]),
    /invalid-quorum/,
  );
  const rows = contents(board).trimEnd().split("\n").map(parse);
  const short = file("short");
  writeFileSync(short, encode(rows.slice(0, -1)));
  await assert.rejects(witness(item(witnessKeys, 0), short, clock), /conflicting-close/);
  assert.throws(() => seal(pin, short, file("omitted"), signatures), /invalid-quorum/);
  const aggregate = seal(pin, board, sealed, signatures);
  const guardians = [1, 2, 3].map((i) => keyfile("guardians", i));
  const shares = await Promise.all(guardians.map((k) => decrypt(k, sealed, clock)));
  for (const pair of [
    [0, 1],
    [1, 2],
    [2, 0],
  ] as const) {
    const s = pair.map((i) => shares[i]);
    const out = pair[0] === 0 ? final : file("pair" + pair[0]);
    const result = await tally(pin, sealed, out, s);
    assert.deepEqual(result.totals, expected);
    assert.deepEqual(await streamed(pin, contents(out)), result);
  }
  const record = contents(final);
  await streamLifetime(pin, r1);
  // The private line is an input to the verifier, never a row of the public record.
  // Lean stops reading at the first refusal and exits. If the rest of the input is not yet
  // written, that write fails with EPIPE. Only a refusal may leave input unread.
  const streamTicket = (input: string): Record<string, unknown> => {
    const child = spawnSync(".lake/build/bin/safevote-reference", ["recount-with-receipt", pin], {
      input,
      encoding: "utf8",
    });
    const unread =
      child.error !== undefined && "code" in child.error && child.error.code === "EPIPE";
    if (!unread) assert.ifError(child.error);
    const reply = fieldsOf(parse(child.stdout));
    if (unread) assert.equal(reply["ok"], false);
    assert.equal(child.status, reply["ok"] ? 0 : 1);
    return reply;
  };
  assert.equal(streamTicket("")["error"], "invalid-receipt");
  assert.equal(streamTicket("not-json\n" + record)["error"], "invalid-receipt");
  assert.equal(streamTicket(" ".repeat(1048577) + "\n")["error"], "request-limit");
  assert.equal(streamTicket(JSON.stringify(r1) + "\n")["error"], "empty-record");
  assert.equal(
    streamTicket(JSON.stringify(r1) + "\n" + record.slice(0, -1))["error"],
    "truncated-record",
  );
  assert.equal(
    streamTicket(JSON.stringify([...r1.slice(0, 4), flip(r1[4])]) + "\n" + record)["error"],
    "invalid-receipt",
  );
  for (const [r, status] of [
    [r1, "superseded"],
    [r2[1], "counted"],
    [r3, "counted"],
  ] as const) {
    const { result } = await auditRecord(pin, final, r);
    assert.equal(result.receipt, status);
    assert.deepEqual(streamTicket(JSON.stringify(r) + "\n" + record)["result"], result);
    assert.deepEqual(await streamed(pin, record, r), result);
  }
  const intakeKey = textOf(read(join(intake, "key.json")));
  for (const [position, status] of [
    [0, "slot-conflict"],
    [3, "outside-close"],
  ] as const) {
    const fake = W.hex(B.random(32)),
      t = time - 1;
    const signed = [
      pin,
      String(position),
      String(t),
      fake,
      signature(intakeKey, await B.message(e, position, t, fake)),
    ];
    assert.equal((await auditRecord(pin, final, signed)).result.receipt, status);
    assert.equal((await streamed(pin, record, signed)).receipt, status);
  }
  await assert.rejects(
    auditRecord(pin, final, [...r1.slice(0, 4), flip(r1[4])]),
    /invalid-receipt/,
  );
  assert.throws(() => audit("recount", flip(pin), final), /pin-mismatch/);
  assert.throws(() => audit("recount", pin, sealed), /wrong-record-stage/);
  assert.throws(() => audit("aggregate", pin, final), /wrong-record-stage/);
  const all = recordRowsOf(record);
  const bad = async (edit: (rows: RecordRow[]) => void, reason: RegExp): Promise<void> => {
    const copy = structuredClone(all);
    edit(copy);
    const text = encode(copy);
    writeFileSync(file("bad"), text);
    assert.throws(() => audit("recount", pin, file("bad")), reason);
    await assert.rejects(streamed(pin, text), reason);
  };
  await bad((xs) => {
    xs[2] = item(xs, 1);
  }, /invalid-roll/);
  await bad((xs) => {
    [xs[4], xs[5]] = [item(xs, 5), item(xs, 4)];
  }, /invalid-order/);
  await bad((xs) => {
    const receipt = castRow(xs, 4)[2];
    receipt[4] = flip(receipt[4]);
  }, /invalid-receipt/);
  await bad((xs) => {
    const envelope = castRow(xs, 4)[1];
    envelope[1] = flip(envelope[1]);
  }, /voter-signature/);
  await bad((xs) => {
    tallyRow(xs)[2][0] = "2";
  }, /wrong-total/);
  await bad((xs) => {
    tallyRow(xs)[1].pop();
  }, /need-two/);
  await bad((xs) => {
    const released = tallyRow(xs)[1];
    released[1] = item(released, 0);
  }, /duplicate-guardian/);
  await bad((xs) => {
    const s = item(item(tallyRow(xs)[1], 1)[1], 0)[1];
    s[1] = flip(s[1]);
  }, /invalid-share-proof/);
  await bad((xs) => {
    xs.push(item(xs, -1));
  }, /unexpected-row/);
  for (const [s, reason] of [
    [record.slice(0, -1), /truncated-record/],
    ["0".repeat(1048577), /request-limit/],
    // Every line is one canonical row. Other line endings and blank lines are refused.
    [record.replaceAll("\n", "\r\n"), /noncanonical-record/],
    [record.replace("\n", " \n"), /noncanonical-record/],
    [record.replace("\n", "\n\n"), /invalid-wire/],
    ["\n" + record, /invalid-wire/],
    [record + "\n", /invalid-wire/],
  ] as const) {
    writeFileSync(file("bad"), s);
    assert.throws(() => audit("recount", pin, file("bad")), reason);
    await assert.rejects(streamed(pin, s), reason);
  }
  // A line the JSON parser cannot read and a label that is not UTF-8 are refused with the same
  // code by both adapters. Neither answers with a parser's or a decoder's own message.
  const unreadable = structuredClone(all);
  const [start] = unreadable;
  assert(start?.[0] === "sv-box-1");
  start[1][1] = "80";
  for (const [fingerprint, s, reason] of [
    [pin, "[\n", /invalid-wire/],
    [pin, record.replace("]\n", "\n"), /invalid-wire/],
    [await B.pinFor(start[1]), encode(unreadable), /invalid-label/],
  ] as const) {
    writeFileSync(file("bad"), s);
    assert.throws(() => audit("recount", fingerprint, file("bad")), reason);
    await assert.rejects(streamed(fingerprint, s), reason);
  }

  // Two malicious guardians can correctly decrypt a substituted aggregate using
  // A's first ballot. A verifier must independently derive the real inputs.
  const stale = await B.checkBody(e, old[0]),
    kept = await B.checkBody(e, second[0]);
  const substituted = {
    ...aggregate,
    aggregate: stale.map((ct, i): CipherWire => {
      const [x, y] = B.product([ct, item(kept, i)]);
      return [W.chunks(x), W.chunks(y)];
    }),
  };
  const malicious = await Promise.all(
    guardians.slice(0, 2).map((k) => release(e, substituted, guardianKey(k))),
  );
  // Valid shares isolate each operator bound. None of these candidate
  // changes can be fixed by a subsequent successful record replay.
  const pair = shares.slice(0, 2);
  await assert.rejects(
    tabulate(pin, trust[1], { ...aggregate, turnout: e.eligible + 1 }, pair),
    /invalid-turnout/,
  );
  await assert.rejects(
    tabulate(pin, trust[1], { ...aggregate, turnout: 0 }, pair),
    /count-out-of-range/,
  );
  const columns = aggregate.aggregate;
  await assert.rejects(
    tabulate(pin, trust[1], { ...aggregate, aggregate: columns.slice(1) }, pair),
    /wrong-total-size/,
  );
  await assert.rejects(
    tabulate(pin, trust[1], { ...aggregate, aggregate: [...columns, item(columns, 0)] }, pair),
    /collection-limit/,
  );
  const zeroPoint = structuredClone(columns);
  item(zeroPoint, 0)[0] = W.chunks(0n);
  await assert.rejects(
    tabulate(pin, trust[1], { ...aggregate, aggregate: zeroPoint }, pair),
    /invalid-aggregate/,
  );
  await assert.rejects(
    tabulate(pin, trust[1], aggregate, [item(pair, 0), item(pair, 0)]),
    /duplicate-guardian/,
  );
  const wrongCounts = await tabulate(pin, trust[1], substituted, malicious);
  assert.deepEqual(wrongCounts, ["1", "1", "0", "0", "0", "1", "1"]);
  await bad((xs) => {
    xs[xs.length - 1] = ["tally", malicious, wrongCounts];
  }, /invalid-share-proof/);
  assert.throws(
    () => checkFrozen(intake, { electionPin: pin, close: flip(first.close) }),
    /wrong-frozen-board/,
  );
  assert.equal(publish(intake, final).close, first.close);
  const published = await fetch(live().origin + "/record");
  assert.equal(published.status, 200);
  assert.equal(published.headers.get("content-type"), "application/x-ndjson");
  assert.equal(await published.text(), record);
  assert.equal((await fetch(live().origin + "/key.json")).status, 404);
  assert(
    !record.includes("PRIVATE KEY") &&
      !record.includes(credentialFileOf(read(keyfile("voters", 1)))[4]),
  );
  await stop();
  console.log(
    "Public recount, replacement, retries, conflicts, close, all guardian pairs and alternate tally passed.",
  );
}
async function empty(): Promise<void> {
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
  const aggregate = seal(pin, board, sealed, sigs);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(join(dir, "guardians", i + ".json"), sealed, clock)),
  );
  const header = item(recordRowsOf(contents(sealed)), 0);
  assert(header[0] === "sv-box-1");
  assert.deepEqual(await tabulate(pin, header[1], aggregate, shares), Array(7).fill("0"));
  // All zero columns fit this larger bound, but the contest totals do not.
  await assert.rejects(
    tabulate(pin, header[1], { ...aggregate, turnout: 1 }, shares),
    /contest-total-mismatch/,
  );
  const result = await tally(pin, sealed, final, shares);
  assert.deepEqual(result.totals, Array(7).fill(0));
  assert.deepEqual(result, await streamed(pin, contents(final)));
  console.log("Empty turnout passed.");
}
async function ceremony(): Promise<void> {
  const epoch = W.hex(B.random(32));
  const actors = await Promise.all([1, 2, 3].map((i) => contribute(epoch, i)));
  const first = item(actors, 0).local,
    second = item(actors, 1).local;
  const peers = actors.map((a) => a.announcement);
  const encrypted = await Promise.all(actors.map((a) => distribute(a.local, peers)));
  const inbox = encrypted.map((row) => item(row, 0));
  await receive(first, peers, inbox);
  await assert.rejects(receive(second, peers, inbox));
  await assert.rejects(receive(first, peers, [flip(item(inbox, 0)), ...inbox.slice(1)]));
  second.secrets[0] = W.scalar(2n);
  inbox[1] = item(await distribute(second, peers), 0);
  await assert.rejects(receive(first, peers, inbox), /invalid-contribution/);
  console.log("Guardian exchange rejected corrupt, misdirected and inconsistent contributions.");
}
// A passphrase that is too short is refused before any key is made. A phone
// spends seconds on an RSA key, and this one could never be wrapped.
async function passphrase(): Promise<void> {
  const made = mock.method(crypto.subtle, "generateKey");
  try {
    await assert.rejects(B.register("eleven char"), /passphrase-too-short/);
    assert.equal(made.mock.callCount(), 0);
    const password = "twelve chars";
    await B.unlock(await B.register(password), password);
    assert.equal(made.mock.callCount(), 1);
  } finally {
    made.mock.restore();
  }
  console.log("A short passphrase was refused before a voting key was made.");
}
try {
  await passphrase();
  await ceremony();
  await exercise();
  await empty();
} finally {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
}
