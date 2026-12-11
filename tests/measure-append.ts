import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Pins } from "../remote/format2/recording.ts";
import { item, parse } from "./helpers.ts";

export interface AppendCase {
  pins: Pins;
  input: Buffer;
  expected: unknown;
  proposal: { input: Buffer; expected: unknown };
  ballots: number;
  amendments?: number;
}

function measure(executable: string, args: string[], input: Buffer) {
  return new Promise<{ reply: Buffer; ms: number; stderr: Buffer }>((done, reject) => {
    const fail = () => reject(Error("Append verification failed"));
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
        if (error) return fail();
        done({ reply, ms, stderr });
      },
    );
    if (!child.stdin) return fail();
    child.stdin.on("error", fail);
    child.stdin.end(input);
  });
}

export const appendDigest = (file: string): string => hash("sha256", readFileSync(file));
const round = (n: number) => Math.round(n * 100) / 100;
// Every measured pair sees identical signed bytes. Never include setup,
// signing or response comparisons in the CLI wall clock.
export async function compareAppend(
  command: `${"propose" | "check"}-${"recording" | "reissue"}`,
  files: readonly string[],
  { pins, input, expected }: Pick<AppendCase, "pins" | "input" | "expected">,
  profile?: (diagnostics: Buffer, warmup: boolean) => void,
): Promise<[number[], number[]]> {
  assert.equal(files.length, 2);
  const args = [command, "test", pins.definition, pins.election];
  let reference: Buffer | undefined;
  const samples: [number[], number[]] = [[], []];
  // Warm both builds. Alternate which runs first across four measured
  // pairs so each runs twice in each position. Never overlap calls.
  for (let pass = 0; pass <= 4; pass++) {
    for (const index of pass % 2 ? [1, 0] : [0, 1]) {
      const { reply, ms, stderr } = await measure(item(files, index), args, input);
      if (index === 1 && profile) profile(stderr, pass === 0);
      else assert.equal(stderr.length, 0);
      if (!reference) {
        const line = new TextDecoder("utf-8", { fatal: true }).decode(reply);
        assert(/^[^\n\r]+\n$/.test(line) && isDeepStrictEqual(parse(line), expected));
        reference = reply;
      }
      assert(reference.equals(reply), "Append reply bytes differ");
      if (pass) item(samples, index).push(ms);
    }
  }
  return samples;
}

async function main(operation: "recording" | "reissue", requests: () => Promise<AppendCase[]>) {
  const files = process.argv.slice(2).map((file) => resolve(file));
  const sha256 = files.map(appendDigest);
  const cases = await requests();
  assert(cases.length > 0 && cases.length <= 4);
  const timings = [];
  for (const request of cases) {
    const { ballots, amendments } = request;
    const samples = await compareAppend(`check-${operation}`, files, request);
    timings.push({
      ballots,
      ...(amendments !== undefined && { amendments }),
      medianMs: samples.map((times) => {
        const sorted = times.toSorted((a, b) => a - b);
        return round((item(sorted, 1) + item(sorted, 2)) / 2);
      }),
      samplesMs: samples.map((times) => times.map(round)),
    });
  }
  assert(isDeepStrictEqual(sha256, files.map(appendDigest)));
  console.log(JSON.stringify({ sha256, timings }, null, 2));
}

export async function measureAppend(
  operation: "recording" | "reissue",
  requests: () => Promise<AppendCase[]>,
): Promise<void> {
  if (process.argv.length !== 4) {
    console.error("Usage: node tests/measure-" + operation + ".ts BEFORE AFTER");
    process.exitCode = 1;
    return;
  }
  try {
    await main(operation, requests);
  } catch {
    console.error("Append comparison failed. Check setup, binaries and reply equality.");
    process.exitCode = 1;
  }
}
