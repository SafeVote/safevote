// A signer can answer only after seeing the candidate. Compare the complete
// two-response transcript, including the exact ordinary public history bytes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setImmediate } from "node:timers/promises";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { revisionInputs, revisionPackets } from "../specs/mbt/revision-rival-runner.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import { badWitness } from "./pending-fixture.ts";

const exe = ".lake/build/bin/safevote";
const stream = "recording-stream";
const precheck = "proposal-stream";
const ready = Buffer.from("ready\n");
const { pin, election, view, valid, prefixes } = amendedFixture();
const { evidence, submission } = draftFixture();
const note = view.rules.note;
const args = ["test", pin, election];
const limit = 16 << 20;
const noteLimit = 1 << 20;
function word(size: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(size);
  return bytes;
}
const frame = (bytes: Buffer) => Buffer.concat([word(bytes.length), bytes]);
const request = (prior: Buffer, ballot: Buffer) => Buffer.concat([frame(prior), frame(ballot)]);
const refusal = (reason: string) => Buffer.from("refuse " + reason + "\n");

function run(command: string, params: string[], input: Buffer, status: number) {
  const result = runPublicVerifier(exe, [command, ...params], input, 2 << 20);
  if (result.error) throw result.error;
  assert.equal(result.status, status, command);
  assert.equal(result.stderr.length, 0);
  return result.stdout;
}

function ordinary(params: string[], prior: Buffer, ballot: Buffer, signed: Buffer) {
  const start = request(prior, ballot);
  const proposal = run("propose-recording", params, Buffer.concat([frame(prior), ballot]), 0);
  const recorded = run("check-recording", params, Buffer.concat([start, signed]), 0);
  for (const [bytes, check] of [
    [proposal, "candidate"],
    [recorded, "recorded"],
  ] as const) {
    assert(/^[^\r\n]+\n$/.test(bytes.toString()));
    assert.equal(fieldsOf(parse(bytes.toString()))["check"], check);
  }
  assert(run(precheck, params, start, 0).equals(Buffer.concat([ready, proposal])));
  return { start, proposal, recorded };
}

const { start, proposal, recorded } = ordinary(args, evidence, submission, note);
assert(fieldsOf(parse(recorded.toString()))["history"] === valid.toString("base64"));

// The signed replacement ballot follows two amendments and two prior ballots.
// A read-to-EOF implementation cannot pass this exchange.
async function interactive(command: string) {
  const child = spawn(exe, [command, ...args], { timeout: 60000 });
  const exit = once(child, "close");
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (bytes: Buffer) => stdout.push(bytes));
  child.stderr.on("data", (bytes: Buffer) => stderr.push(bytes));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function send(bytes: Buffer) {
    // Split both the u32 and payload, without relying on pipe read sizes.
    const framed = frame(bytes);
    for (const part of [framed.subarray(0, 2), framed.subarray(2, 11), framed.subarray(11)]) {
      if (!child.stdin.write(part)) await once(child.stdin, "drain");
      await setImmediate();
    }
  }
  try {
    await send(evidence);
    if (command === precheck) {
      const first = await lines.next();
      assert(!first.done && first.value === "ready", "ready before ballot");
    }
    await send(submission);
    if (command === stream) {
      const candidate = await lines.next();
      assert(
        !candidate.done && candidate.value + "\n" === proposal.toString(),
        "proposal before note",
      );
      await send(note);
    }
    child.stdin.end();
    assert.deepEqual(await exit, [0, null]);
    assert.equal(Buffer.concat(stderr).length, 0);
    const expected = command === stream ? [proposal, recorded] : [ready, proposal];
    assert(Buffer.concat(stdout).equals(Buffer.concat(expected)), command + " transcript");
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
await interactive(stream);
await interactive(precheck);

function refused(input: Buffer, why: string, prefix: Buffer = Buffer.alloc(0), params = args) {
  const actual = run(stream, params, input, 1);
  assert(actual.equals(Buffer.concat([prefix, refusal(why)])), "expected " + why);
}

// Invalid argv may be rejected without reading any stdin.
for (const invalid of [
  ["live", pin, election],
  ["test", pin],
  [...args, "extra"],
  ["test", pin.slice(2), election],
]) {
  refused(Buffer.alloc(0), "invalid-arguments", Buffer.alloc(0), invalid);
  assert(run(precheck, invalid, Buffer.alloc(0), 1).equals(refusal("invalid-arguments")));
}

const damaged = Buffer.from(submission);
damaged.writeUInt8(damaged.readUInt8(damaged.length - 1) ^ 1, damaged.length - 1);
for (const [prior, ballot, why, params] of [
  [evidence, damaged, "ballot.part", args],
  [badWitness(evidence), submission, "log.signature", args],
  [item(prefixes, 3), submission, "ballot.credential", args],
  [valid, submission, "ballot.revision", args],
  [evidence, submission, "row.body-digest", ["test", election, election]],
  [evidence, submission, "lock.code", ["test", pin, pin]],
] as const) {
  const expected = run("propose-recording", [...params], Buffer.concat([frame(prior), ballot]), 1);
  assert(expected.equals(refusal(why)), why);
  refused(request(prior, ballot), why, Buffer.alloc(0), [...params]);
  assert(
    run(precheck, [...params], request(prior, ballot), 1).equals(Buffer.concat([ready, expected])),
  );
}

// Preparing a bad history cannot change which error the ordinary checker
// reports first. A malformed ballot is parsed before the history verdict.
const malformed = Buffer.of(0);
const ballotError = run("propose-recording", args, Buffer.concat([frame(evidence), malformed]), 1);
assert(!ballotError.equals(refusal("log.signature")));
for (const prior of [badWitness(evidence), malformed]) {
  assert(
    run(precheck, args, request(prior, malformed), 1).equals(Buffer.concat([ready, ballotError])),
  );
}
const historyError = run(
  "propose-recording",
  args,
  Buffer.concat([frame(malformed), submission]),
  1,
);
assert(
  run(precheck, args, request(malformed, submission), 1).equals(
    Buffer.concat([ready, historyError]),
  ),
);

function rejectedNote(
  params: string[],
  initial: Buffer,
  candidate: Buffer,
  signed: Buffer,
  why: string,
) {
  const expected = run("check-recording", params, Buffer.concat([initial, signed]), 1);
  assert(expected.equals(refusal(why)), why);
  refused(Buffer.concat([initial, frame(signed)]), why, candidate, params);
}
rejectedNote(args, start, proposal, badWitness(note), "log.signature");

// Plain signed history. Two valid revision-two proposals share a predecessor,
// but the other branch's signed checkpoint cannot finish this candidate.
const rows = revisionInputs();
const { pins, initial, a } = revisionPackets(rows, item(rows, 35));
const plain = ["test", pins.definition, pins.election];
const next = item(rows, 6);
const step = ordinary(plain, initial, a.submission, next);
assert(
  run(stream, plain, Buffer.concat([step.start, frame(next)]), 0).equals(
    Buffer.concat([step.proposal, step.recorded]),
  ),
);
rejectedNote(plain, step.start, step.proposal, item(rows, 31), "log.root");

// A declared length at the cap is a truncated frame here. One byte more
// must be rejected on the length alone, before waiting for the payload.
for (const [before, bytes, cap, sent] of [
  [Buffer.alloc(0), evidence, limit, Buffer.alloc(0)],
  [frame(evidence), submission, limit, Buffer.alloc(0)],
  [start, note, noteLimit, proposal],
] as const) {
  for (const [tail, why] of [
    [Buffer.alloc(0), "invalid-wire"],
    [word(0), "invalid-wire"],
    [word(1).subarray(0, 3), "invalid-wire"],
    [word(cap), "invalid-wire"],
    [frame(bytes).subarray(0, -1), "invalid-wire"],
    [word(cap + 1), "limits.exceeded"],
  ] as const) {
    const input = Buffer.concat([before, tail]);
    refused(input, why, sent);
    if (cap === limit) {
      const expected = before.length === 0 ? refusal(why) : Buffer.concat([ready, refusal(why)]);
      assert(run(precheck, args, input, 1).equals(expected));
    }
  }
}
refused(Buffer.concat([start, frame(note), Buffer.of(0)]), "invalid-wire", proposal);
// A second ballot after a valid request invalidates the whole attempt.
assert(
  run(precheck, args, Buffer.concat([start, frame(submission)]), 1).equals(
    Buffer.concat([ready, refusal("invalid-wire")]),
  ),
);
console.log(
  "Checked proposal and recording streams, signed plain and amended ballots, refusals and EOF.",
);
