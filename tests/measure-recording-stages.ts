// After make poll-cli: node tests/measure-recording-stages.ts BEFORE AFTER [--control]
// One signed election, one plain branch, one rule change, one key change and
// the retired key on the changed roll. BEFORE runs two ordinary commands;
// AFTER splits recording-stream at the proposal LF. Both run the native
// check-pending receipt command on success. Total is wall time across those
// processes, including startup and pipe I/O. Full verify-admissions replay,
// validation and note signing run outside measurement. --control repeats both
// paths using AFTER and the same fixture. No packets, identifiers or paths in output.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpus, loadavg, release, totalmem } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { appendDigest } from "./measure-append.ts";
import { runRecording } from "./measure-recording-stream.ts";
import { pendingInput } from "./pending-fixture.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";

const branches = ["fixed", "replaced", "amended", "retired"] as const;
type Branch = (typeof branches)[number];
const rounded = (ms: number) => Math.round(ms * 100) / 100;
const obj = (bytes: Buffer) => fieldsOf(parse(bytes.toString("utf8")));
const same = (actual: unknown, expected: unknown) =>
  assert(isDeepStrictEqual(actual, expected), "Unexpected verifier report");
const refused = Buffer.from("refuse ballot.credential\n");

async function trial(branch: Branch, pins: Pins, fields: Buffer[], files: string[]) {
  const prior = item(fields, 0),
    entry = item(fields, 1),
    header = item(fields, 2);
  const key = item(fields, 3),
    part = item(fields, 4),
    tracker = item(fields, 5);
  const note = item(fields, 6),
    history = item(fields, 7);
  const ballot = Buffer.concat([
    Buffer.from("SVB1"),
    frame(entry),
    frame(header),
    frame(key),
    Buffer.of(0, 0, 0, 1),
    frame(part),
  ]);
  const proposal = Buffer.concat([frame(prior), ballot]);
  const first = Buffer.concat([frame(prior), frame(ballot)]);
  const confirmation = Buffer.concat([first, note]);
  const signed = frame(note, 1 << 20);
  const position = branch === "fixed" ? 7 : 8;
  const amendments = Number(branch === "amended");
  const replacements = Number(branch === "retired" || branch === "replaced");
  const invalid = branch === "retired";
  const replay = async (exe: string, input: Buffer, code = 0) =>
    (await runRecording(exe, pins, "verify-admissions", input, undefined, code)).output;
  const startHead = obj(await replay(item(files, 0), prior));
  assert(
    typeof startHead["root"] === "string" &&
      startHead["size"] === position &&
      startHead["state"] === amendments &&
      startHead["replacements"] === replacements,
  );
  same(startHead["ballots"], []);
  const old = { root: startHead["root"], size: position };
  const text = Buffer.from(readNote(note).text);
  const next = { size: position + 1, root: Buffer.from(readCheckpoint(text).root).toString("hex") };
  const selection = { position, tracker: tracker.toString("hex"), revision: 1 };
  const receipt = pendingInput(old, tracker, ballot, history);
  const expected = { ...next, position, revision: 1, status: "exact", resolution: "seen" };
  let canonical: Buffer | undefined;
  for (const exe of files) {
    same(obj(await replay(exe, prior)), startHead);
    const full = await replay(exe, history, Number(invalid));
    if (invalid) {
      assert(full.equals(refused));
      // Even with a genuine next checkpoint, confirmation and receipt must
      // independently refuse. Neither is part of this failed cast's elapsed time.
      for (const [command, packet] of [
        ["check-recording", confirmation],
        ["check-pending", receipt],
      ] as const)
        assert(
          (await runRecording(exe, pins, command, packet, undefined, 1)).output.equals(refused),
        );
    } else {
      const report = obj(full);
      assert(
        report["size"] === next.size &&
          report["root"] === next.root &&
          report["state"] === amendments &&
          report["replacements"] === replacements,
      );
      const ballots = itemsOf(report["ballots"]);
      assert.equal(ballots.length, 1);
      const match = fieldsOf(item(ballots, 0));
      same(
        { position: match["position"], revision: match["revision"], tracker: match["tracker"] },
        selection,
      );
    }
    if (canonical) assert(full.equals(canonical), "Full replay disagrees");
    canonical = full;
  }

  let transcript: Buffer | undefined;
  let receiptBytes: Buffer | undefined;
  async function sample(stream: boolean) {
    const exe = item(files, Number(stream));
    const start = performance.now();
    let elapsed: number, proposalMs: number, output: Buffer;
    if (stream) {
      const attempt = await runRecording(
        exe,
        pins,
        "recording-stream",
        first,
        invalid ? undefined : signed,
        Number(invalid),
      );
      ({ total: elapsed, proposal: proposalMs, output } = attempt);
    } else {
      const candidate = await runRecording(
        exe,
        pins,
        "propose-recording",
        proposal,
        undefined,
        Number(invalid),
      );
      proposalMs = candidate.total;
      const confirm = invalid
        ? undefined
        : await runRecording(exe, pins, "check-recording", confirmation);
      elapsed = proposalMs + (confirm?.total ?? 0);
      output = confirm ? Buffer.concat([candidate.output, confirm.output]) : candidate.output;
    }
    const checked = invalid ? undefined : await runRecording(exe, pins, "check-pending", receipt);
    const total = performance.now() - start;
    if (invalid) assert(output.equals(refused));
    else {
      const [candidate, recorded, end, ...extra] = output.toString("utf8").split("\n");
      assert(candidate && recorded && end === "" && !extra.length && checked);
      same(parse(candidate), {
        ...selection,
        root: old.root,
        check: "candidate",
        checkpoint: text.toString("base64"),
      });
      same(parse(recorded), {
        ...selection,
        root: next.root,
        check: "recorded",
        history: history.toString("base64"),
        windowHead: { ...next, window: null },
      });
      same(obj(checked.output), expected);
      if (receiptBytes)
        assert(checked.output.equals(receiptBytes), "Receipt differs between trials");
      receiptBytes = checked.output;
    }
    if (transcript)
      assert(output.equals(transcript), "Recording transcript differs between trials");
    transcript = output;
    return {
      proposalMs: rounded(proposalMs),
      confirmationMs: invalid ? null : rounded(elapsed - proposalMs),
      receiptMs: checked ? rounded(checked.total) : null,
      totalMs: rounded(total),
    };
  }
  const samples = [];
  for (let pass = 0; pass <= 4; pass++) {
    const afterFirst = pass % 2 === 1;
    const one = await sample(afterFirst);
    const two = await sample(!afterFirst);
    if (pass)
      samples.push({
        first: afterFirst ? "stream" : "ordinary",
        ordinary: afterFirst ? two : one,
        stream: afterFirst ? one : two,
      });
  }
  return {
    branch,
    priorRows: position,
    amendments,
    replacements,
    result: invalid ? "ballot.credential" : "recorded",
    samples,
  };
}

async function main() {
  const [before, after, option, ...rest] = process.argv.slice(2);
  assert(
    before && after && !rest.length && (option === undefined || option === "--control"),
    "Expected BEFORE AFTER [--control]",
  );
  const files = [before, after];
  const digests = files.map(appendDigest);
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--recording-stages"], {
      encoding: "utf8",
      stdio: "pipe",
      maxBuffer: 16 << 20,
    }),
  );
  assert.equal(fields.length, 2 + 8 * branches.length);
  const pins = {
    definition: item(fields, 0).toString("hex"),
    election: item(fields, 1).toString("hex"),
  };
  const cases = branches.map((branch, i) => ({
    branch,
    fields: fields.slice(2 + i * 8, 10 + i * 8),
  }));
  const retired = item(cases, 3).fields;
  assert(
    item(retired, 0).equals(item(item(cases, 1).fields, 0)),
    "Retired and active trials need the same replaced roll",
  );
  for (const i of [1, 2, 3, 4, 5])
    assert(
      item(retired, i).equals(item(item(cases, 0).fields, i)),
      "Retired trial needs the exact original submission",
    );
  const timings = [];
  const control = [];
  const oneMinuteLoadBefore = loadavg()[0];
  const startedAt = new Date().toISOString();
  for (const c of cases) {
    timings.push(await trial(c.branch, pins, c.fields, files));
    // The same signed bytes and AFTER executable isolate the command-path change.
    if (option) control.push(await trial(c.branch, pins, c.fields, [after, after]));
  }
  same(files.map(appendDigest), digests);
  console.log(
    JSON.stringify(
      {
        startedAt,
        finishedAt: new Date().toISOString(),
        before: digests[0],
        after: digests[1],
        host: {
          node: process.version,
          platform: process.platform,
          release: release(),
          arch: process.arch,
          cpu: item(cpus(), 0).model,
          logicalCpus: cpus().length,
          memoryBytes: totalmem(),
          oneMinuteLoadBefore,
          oneMinuteLoadAfter: loadavg()[0],
        },
        warmupPairsPerBranch: 1,
        measuredPairsPerBranch: 4,
        timings,
        ...(option && { afterBuildControl: control }),
      },
      null,
      2,
    ),
  );
}

try {
  await main();
} catch {
  console.error(
    "Signed stage comparison failed. Check the executables, fixture generation and verifier parity.",
  );
  process.exitCode = 1;
}
