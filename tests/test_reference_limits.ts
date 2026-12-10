// Retain the native historical reader’s large-roll and boundary cases.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { contribute, distribute, receive, release } from "../remote/guardians.ts";
import { assemble } from "../remote/operations.ts";
import {
  B,
  W,
  privateKey,
  publicKey,
  signature,
  type Aggregate,
  type Ciphertext,
} from "../remote/shared.ts";
import { item, parse } from "./helpers.ts";

interface Trial {
  pin: string;
  prefix: boolean;
  tail: string;
  error: string | null;
}

// Only the two voters who cast need keys. Distinct, odd 2048-bit values
// fill the rest of the roll so it crosses the one-line input limit.
const voters = [privateKey(), privateKey()];
const registered = voters.map(publicKey);
for (let i = 0; i < 2046; i++)
  registered.push("8" + "0".repeat(503) + (2 * i + 1).toString(16).padStart(8, "0"));

const epoch = W.hex(B.random(32));
const guardians = await Promise.all([1, 2, 3].map((i) => contribute(epoch, i)));
const peers = guardians.map((g) => g.announcement);
const deliveries = await Promise.all(guardians.map((g) => distribute(g.local, peers)));
const intake = privateKey();
const witnesses = Array.from({ length: 4 }, privateKey);
const { e, roll, trust } = await assemble(
  epoch,
  { title: "Long roll", contests: [["Measure", ["Yes", "No"]]] },
  1700000000,
  600,
  registered,
  peers,
  publicKey(intake),
  witnesses.map(publicKey),
);
const [pin] = trust;
const rows = [
  JSON.stringify(["sv-box-1", trust[1]]),
  ...roll.map((key) => JSON.stringify(["key", key])),
];
let head = await B.hash("start", e.bytes);
const effective = new Map<number, Ciphertext[]>();
// The first voter replaces Yes with No. The second voter leaves a blank.
const casts = [
  [0, 1, 0, 10],
  [1, 1, 2, 10],
  [0, 2, 1, 42],
] as const;
for (const [slot, [person, revision, mark, offset]] of casts.entries()) {
  const key = item(voters, person);
  const { body } = await B.prepare(e, publicKey(key), revision, [mark]);
  effective.set(person, await B.checkBody(e, body));
  const tracker = await B.tracker(e, body);
  const time = e.start + offset;
  const message = await B.message(e, slot, time, W.hex(tracker));
  const receipt = [pin, String(slot), String(time), W.hex(tracker), signature(intake, message)];
  rows.push(JSON.stringify(["cast", [body, signature(key, tracker)], receipt]));
  head = await B.hash("link", head, message);
}
const close = await B.hash("close", e.bytes, W.word(casts.length), head);
rows.push(JSON.stringify(["close", witnesses.map((key, i) => [String(i), signature(key, close)])]));
const summary = {
  electionPin: pin,
  close: W.hex(close),
  admissions: 3,
  turnout: 2,
  totals: [0, 1, 1],
};
const aggregate: Aggregate = {
  ...summary,
  check: "witnessed-aggregate",
  aggregate: Array.from({ length: e.width }, (_, i) => {
    const [a, b] = B.product([...effective.values()].map((ballot) => item(ballot, i)));
    return [W.chunks(a), W.chunks(b)];
  }),
};
const shares = await Promise.all(
  [3, 1].map(async (id) => {
    const share = await receive(
      item(guardians, id - 1).local,
      peers,
      deliveries.map((row) => item(row, id - 1)),
    );
    return release(e, aggregate, share);
  }),
);
rows.push(JSON.stringify(["tally", shares, summary.totals.map(String)]));
const firstCast = rows.findIndex((row) => row.startsWith('["cast",'));
assert.equal(firstCast, 2049);
const prefix = rows.slice(0, firstCast - 1).join("\n") + "\n";
assert(Buffer.byteLength(prefix) > 1048576);
const last = item(rows, firstCast - 1) + "\n";
const cast = item(rows, firstCast) + "\n";
const remainder = rows.slice(firstCast).join("\n") + "\n";
// A fresh, sorted, modulus-shaped key rules out a duplicate or an ordering error.
const extra = JSON.stringify(["key", "ff".repeat(256)]) + "\n";
assert(last < extra);
const trials: Trial[] = [
  { pin, prefix: true, tail: last + remainder, error: null },
  { pin, prefix: true, tail: "", error: "incomplete-roll" },
  { pin, prefix: true, tail: cast, error: "invalid-record-size" },
  { pin, prefix: true, tail: extra, error: "roll-mismatch" },
  { pin, prefix: true, tail: last + extra, error: "invalid-roll" },
  { pin, prefix: true, tail: last + remainder + cast, error: "unexpected-row" },
];
// Re-pin each header so the size check is actually reached. The largest
// representable declaration must wait for keys, without reserving the roll.
for (const [eligible, error] of [
  ["0", "invalid-election-bounds"],
  ["4294967295", "incomplete-roll"],
  ["4294967296", "range-limit"],
] as const) {
  const config = structuredClone(trust[1]);
  config[5] = eligible;
  trials.push({
    pin: await B.pinFor(config),
    prefix: false,
    tail: JSON.stringify(["sv-box-1", config]) + "\n",
    error,
  });
}
for (const trial of trials) {
  const native = runPublicVerifier(
    ".lake/build/bin/safevote-reference",
    ["recount", trial.pin],
    Buffer.from((trial.prefix ? prefix : "") + trial.tail),
    1 << 20,
  );
  if (native.error) throw native.error;
  assert.equal(native.status, trial.error === null ? 0 : 1, native.stderr.toString());
  const reply = native.stdout.toString();
  assert.deepEqual(
    parse(reply),
    trial.error === null
      ? {
          ok: true,
          version: 1,
          result: { ...summary, check: "verified-recount", receipt: "not-requested" },
        }
      : { ok: false, version: 1, error: trial.error },
  );
}
console.log("Native reference roll and eight boundary cases passed.");
