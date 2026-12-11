// After make poll-cli: node tests/measure-recording-stream.ts
// Measure only the recorder's proposal and confirmation. The independent
// signer, storage and network are outside this comparison. Both paths use
// identical signed fields prepared before the first warm-up. Ordinary time
// sums two spawn-to-close intervals. Streaming splits a single such interval
// at receipt of the first LF, immediately before writing the prepared note.
// Compare bytes after timing and keep all ballot material out of the report.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpus, release } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { item, parse } from "./helpers.ts";
import { appendDigest, type AppendCase } from "./measure-append.ts";
import { recordingRequests } from "./measure-recording.ts";

const exe = ".lake/build/bin/safevote";
const round = (ms: number) => Math.round(ms * 100) / 100;
export function runRecording(
  executable: string,
  pins: Pins,
  command: string,
  input: Buffer,
  note?: Buffer,
  expectedStatus = 0,
): Promise<{ output: Buffer; total: number; proposal: number }> {
  const args = [command, "test", pins.definition, pins.election];
  return new Promise<{ output: Buffer; total: number; proposal: number }>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let proposal: number | undefined;
    const start = performance.now();
    const child = spawn(executable, args, { env: {}, timeout: 120000 });
    const fail = () => {
      child.kill();
      reject(Error("Recording CLI failed"));
    };
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stderr.on("data", fail);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 24 << 20) return fail();
      chunks.push(chunk);
      if (note && proposal === undefined && chunk.includes(10)) {
        // Give the stream its pre-signed answer only after a complete line.
        proposal = performance.now() - start;
        child.stdin.end(note);
      }
    });
    child.on("close", (status, signal) => {
      const total = performance.now() - start;
      if (status !== expectedStatus || signal !== null || (note && proposal === undefined))
        return fail();
      resolve({ output: Buffer.concat(chunks), total, proposal: proposal ?? total });
    });
    if (note) child.stdin.write(input);
    else child.stdin.end(input);
  });
}

async function measure({ pins, proposal, input, expected, ballots }: AppendCase) {
  // check-recording receives frame(prior) || frame(ballot) || note.
  const priorEnd = 4 + input.readUInt32BE(0);
  const ballotStart = priorEnd + 4;
  const noteStart = ballotStart + input.readUInt32BE(priorEnd);
  const first = input.subarray(0, noteStart);
  const last = frame(input.subarray(noteStart), 1 << 20);
  assert(
    Buffer.concat([first.subarray(0, priorEnd), first.subarray(ballotStart)]).equals(
      proposal.input,
    ),
  );

  async function ordinary() {
    const a = await runRecording(exe, pins, "propose-recording", proposal.input);
    const b = await runRecording(exe, pins, "check-recording", input);
    return {
      output: Buffer.concat([a.output, b.output]),
      total: a.total + b.total,
      proposal: a.total,
    };
  }
  const streaming = () => runRecording(exe, pins, "recording-stream", first, last);
  const samples = [];
  let reference: Buffer | undefined;
  // Warm both paths, then four pairs with two in each execution order.
  for (let pass = 0; pass <= 4; pass++) {
    const streamFirst = pass % 2 === 1;
    const [a, b] = streamFirst
      ? [await streaming(), await ordinary()]
      : [await ordinary(), await streaming()];
    if (!reference) {
      const lines = new TextDecoder("utf-8", { fatal: true }).decode(a.output).split("\n");
      assert(lines.length === 3 && lines[2] === "");
      assert(isDeepStrictEqual(parse(item(lines, 0)), proposal.expected));
      assert(isDeepStrictEqual(parse(item(lines, 1)), expected));
      reference = a.output;
    }
    assert(reference.equals(a.output) && reference.equals(b.output), "Recording replies differ");
    if (pass) {
      const times = ({ total, proposal: elapsed }: typeof a) => ({
        proposalMs: round(elapsed),
        confirmationMs: round(total - elapsed),
        totalMs: round(total),
      });
      samples.push({
        first: streamFirst ? "streaming" : "ordinary",
        ordinary: times(streamFirst ? b : a),
        streaming: times(streamFirst ? a : b),
      });
    }
  }
  return {
    ballots,
    priorBytes: priorEnd - 4,
    ballotBytes: noteStart - ballotStart,
    noteBytes: last.length - 4,
    samples,
  };
}

async function main() {
  const sha256 = appendDigest(exe);
  const requests = await recordingRequests(24);
  assert.deepEqual(
    requests.map((r) => r.ballots),
    [1, 8, 16, 24],
  );
  const timings = [];
  for (const request of requests) timings.push(await measure(request));
  assert.equal(appendDigest(exe), sha256);
  console.log(
    JSON.stringify(
      {
        command: "node tests/measure-recording-stream.ts",
        sha256,
        host: {
          node: process.version,
          platform: process.platform,
          release: release(),
          arch: process.arch,
          cpu: item(cpus(), 0).model,
        },
        recordingVoters: 24,
        warmupPairsPerSize: 1,
        timings,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main)
  try {
    await main();
  } catch {
    console.error(
      "Recording stream comparison failed. Check setup, executable and reply equality.",
    );
    process.exitCode = 1;
  }
