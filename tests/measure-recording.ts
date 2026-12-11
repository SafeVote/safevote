// After make poll-cli: node tests/measure-recording.ts BEFORE AFTER
// Two trusted local safevote executables. A fresh process for every check.
// Report only binary digests, public workload sizes and elapsed times.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, frame, propose, verifyHead } from "../remote/format2/recording.ts";
import { item, parse } from "./helpers.ts";
import { preparedRoll } from "./measure-poll-roll.ts";

// Generate and sign once. These revision-one ballots use a single locked
// definition and an eight-voter roll, without amendments or replacements.
async function requests() {
  const { pins, history, ballots, checkpointKeys: keys } = await preparedRoll(8);
  const args = ["check-recording", "test", pins.definition, pins.election];
  const cases = [];
  let prior = history;
  const opening = await verifyHead(pins, prior);
  for (const [index, { submission, tracker }] of ballots.entries()) {
    const { checkpoint, position } = await propose(pins, prior, submission);
    assert.equal(position, opening.size + index);
    const signedAt = keys.now();
    const note = Buffer.from(
      await signWithCheckpointPorts({
        mode: "test",
        text: checkpoint,
        origin: keys.origin,
        intake: { signer: keys.intake, signedAt },
        witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
      }),
    );
    const next = await checkRecording(pins, prior, submission, note);
    assert(
      next.position === position && next.revision === 1 && next.tracker === tracker.toString("hex"),
    );
    const count = index + 1;
    if ([1, 2, 4, 8].includes(count)) {
      const input = Buffer.concat([frame(prior), frame(submission), note]);
      const expected = {
        check: "recorded",
        ...next,
        history: next.history.toString("base64"),
        windowHead: { size: position + 1, root: next.root, window: null },
      };
      cases.push({ count, input, expected });
    }
    prior = next.history;
  }
  assert.equal(cases.length, 4);
  return { args, cases };
}

function measure(executable: string, args: string[], input: Buffer) {
  return new Promise<{ reply: Buffer; ms: number }>((done, reject) => {
    const fail = () => reject(Error("check-recording failed"));
    const start = performance.now();
    const child = execFile(
      executable,
      args,
      {
        env: {},
        encoding: "buffer",
        timeout: 120000,
        maxBuffer: 24 * 1024 * 1024,
      },
      (error, reply, stderr) => {
        const ms = performance.now() - start;
        if (error || stderr.length) return fail();
        done({ reply, ms });
      },
    );
    if (!child.stdin) return fail();
    child.stdin.on("error", fail);
    child.stdin.end(input);
  });
}

const digest = (file: string) => hash("sha256", readFileSync(file));
const round = (n: number) => Math.round(n * 100) / 100;
async function main() {
  const files = process.argv.slice(2).map((file) => resolve(file));
  const sha256 = files.map(digest);
  const { args, cases } = await requests();
  const timings = [];
  for (const { count, input, expected } of cases) {
    let reference: Buffer | undefined;
    const samples: number[][] = [[], []];
    // Warm both builds. Alternate which runs first across four measured
    // pairs so each runs twice in each position. Never overlap calls.
    for (let pass = 0; pass <= 4; pass++) {
      for (const index of pass % 2 ? [1, 0] : [0, 1]) {
        const { reply, ms } = await measure(item(files, index), args, input);
        if (!reference) {
          assert(isDeepStrictEqual(parse(reply.toString("utf8")), expected));
          reference = reply;
        }
        assert(reference.equals(reply), "Recording reply bytes differ");
        if (pass) item(samples, index).push(ms);
      }
    }
    timings.push({
      ballots: count,
      medianMs: samples.map((times) => {
        const sorted = times.toSorted((a, b) => a - b);
        return round((item(sorted, 1) + item(sorted, 2)) / 2);
      }),
      samplesMs: samples.map((times) => times.map(round)),
    });
  }
  assert(isDeepStrictEqual(sha256, files.map(digest)));
  console.log(JSON.stringify({ sha256, timings }, null, 2));
}

if (process.argv.length !== 4) {
  console.error("Usage: node tests/measure-recording.ts BEFORE AFTER");
  process.exitCode = 1;
} else {
  await main().catch(() => {
    console.error("Recording comparison failed. Check setup, binaries and reply equality.");
    process.exitCode = 1;
  });
}
