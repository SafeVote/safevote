// After make poll-cli wasm browser-install, run under Node 24 with two
// trusted local builds: node tests/measure-pending.ts BEFORE.wasm AFTER.wasm
// Set SV_ENGINE=webkit for Playwright WebKit. Chromium is the default.
// Add --scale to exercise a fresh eight-voter election instead of the fixed
// signed amendment fixture. Compare the same synthetic packets in memory.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, frame, propose, verifyHead } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { item, parse } from "./helpers.ts";
import { preparedRoll } from "./measure-poll-roll.ts";
import { pendingInput } from "./pending-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";

const b64 = (bytes: Buffer) => bytes.toString("base64");
function amended() {
  const { pin, election, prefixes, valid, view } = amendedFixture();
  const head = (size: number) => ({
    size,
    root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
  });
  // The first ballot at the final head still needs the original rules before a later amendment.
  const cases = (
    [
      [7, 8, 0],
      [9, 10, 1],
      [12, 13, 2],
      [7, 13, 0],
    ] as const
  ).map(([position, size, index]) => {
    const entry = item(view.rules.entries, position);
    const decoded = decode({ depth: 16, size: 65535 }, entry);
    assert(decoded.ok && Array.isArray(decoded.value));
    const tracker: unknown = decoded.value[3];
    assert(tracker instanceof Uint8Array);
    const [header, key, parts] = item(view.ballots, index);
    assert.equal(parts.length, 1);
    const ballot = Buffer.concat([
      Buffer.from("SVB1"),
      frame(entry),
      frame(header),
      frame(key),
      Buffer.of(0, 0, 0, 1),
      frame(item(parts, 0)),
    ]);
    const evidence = size === 13 ? valid : item(prefixes, size - 8);
    return {
      input: b64(pendingInput(head(position), Buffer.from(tracker), ballot, evidence)),
      expected: { ...head(size), position, revision: index === 2 ? 2 : 1 },
    };
  });
  return { pin, election, cases };
}

async function growing() {
  const { pins, history, ballots, checkpointKeys: keys } = await preparedRoll(8);
  const cases = [];
  let current = history;
  let prior = await verifyHead(pins, current);
  for (const [index, { submission, tracker }] of ballots.entries()) {
    const { checkpoint, position } = await propose(pins, current, submission);
    assert.equal(position, prior.size);
    const signedAt = keys.now();
    const note = await signWithCheckpointPorts({
      mode: "test",
      origin: keys.origin,
      text: checkpoint,
      intake: { signer: keys.intake, signedAt },
      witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
    });
    const recorded = await checkRecording(pins, current, submission, Buffer.from(note));
    current = recorded.history;
    assert.equal(recorded.tracker, tracker.toString("hex"));
    const head = { size: position + 1, root: recorded.root };
    if ([1, 2, 4, 8].includes(index + 1))
      cases.push({
        input: b64(pendingInput(prior, tracker, submission, current)),
        expected: { ...head, position, revision: 1 },
      });
    prior = head;
  }
  return { pin: pins.definition, election: pins.election, cases };
}

async function bundle(file: string, globalName: string) {
  const result = await build({
    entryPoints: ["wasm/" + file + ".ts"],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}
const [before, after, scale, ...rest] = process.argv.slice(2);
assert(
  before && after && !rest.length && (scale === undefined || scale === "--scale"),
  "Expected BEFORE.wasm AFTER.wasm [--scale]",
);
const engine = chosenEngine();
const binaries = [before, after].map((path) => readFileSync(path));
const { pin, election, cases } = scale ? await growing() : amended();
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  await page.addScriptTag({ content: await bundle("format2-worker", "Format2Worker") });
  const readings = await page.evaluate(
    async ({ files, inputs, definition, code, thread }) => {
      const decode64 = window.atob.bind(window);
      const unbase = (s: string) => Uint8Array.from(decode64(s), (c) => c.charCodeAt(0));
      const pinBytes = unbase(definition),
        electionBytes = unbase(code);
      const packets = inputs.map(unbase);
      const workers = await Promise.all(
        files.map((b) =>
          Format2Worker.createFormat2Worker(unbase(b), thread, { timeoutMs: 120000 }),
        ),
      );
      const rows = packets.map((packet) => ({
        packet,
        answer: "",
        ms: workers.map(() => [] as number[]),
      }));
      try {
        // Exclude worker startup and one pass for each build. Alternate the
        // first worker each pass. No overlapping calls or timing thresholds.
        for (let pass = 0; pass < 4; pass++) {
          for (const row of rows) {
            for (const index of pass % 2 === 0 ? [0, 1] : [1, 0]) {
              const worker = workers[index],
                times = row.ms[index];
              if (!worker || !times) throw Error("missing worker");
              const start = performance.now();
              const reply = await worker.checkPending("test", pinBytes, electionBytes, row.packet);
              const elapsed = performance.now() - start;
              const answer = new TextDecoder().decode(reply);
              if (row.answer && answer !== row.answer) throw Error("pending report mismatch");
              row.answer = answer;
              if (pass) times.push(Math.round(10 * elapsed) / 10);
            }
          }
        }
        return rows.map(({ answer, ms }) => ({ answer, ms }));
      } finally {
        for (const worker of workers) worker.close();
      }
    },
    {
      files: binaries.map(b64),
      inputs: cases.map((c) => c.input),
      definition: b64(Buffer.from(pin, "hex")),
      code: b64(Buffer.from(election, "hex")),
      thread: await bundle("format2-thread", "Format2Thread"),
    },
  );
  assert.equal(readings.length, cases.length);
  const timings = readings.map(({ answer, ms }, index) => {
    const expected = item(cases, index).expected;
    assert.deepEqual(parse(answer), { ...expected, status: "exact", resolution: "seen" });
    return {
      size: expected.size,
      position: expected.position,
      medianMs: ms.map((times) =>
        item(
          times.toSorted((a, b) => a - b),
          1,
        ),
      ),
      samplesMs: ms,
    };
  });
  console.log(
    JSON.stringify({
      engine,
      browser: browser.version(),
      sha256: binaries.map((b) => hash("sha256", b)),
      timings,
    }),
  );
} finally {
  await browser.close();
}
