import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { recordedFixture, revisionFixture, viewFixture } from "../tests/recorded-fixture.ts";

export async function testRecorded(page: Page, wasm: string, thread: string): Promise<void> {
  const {
    definition,
    election,
    evidence,
    first: offset,
    width: span,
    expectedRecording,
  } = recordedFixture();
  const results = await page.evaluate(
    async (setup) => {
      const { source, first, width } = setup;
      const decode = (key: "encoded" | "definition" | "election" | "wire") =>
        Uint8Array.from(atob(setup[key]), (c) => c.charCodeAt(0));
      const binary = decode("encoded");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, source, { timeoutMs: 120000 });
      const pin = decode("definition"),
        code = decode("election"),
        input = decode("wire");
      const wrongIndex = input.slice();
      new DataView(wrongIndex.buffer).setUint32(0, 8);
      const trailing = new Uint8Array(input.length + 1);
      trailing.set(input);
      const swapped = input.slice();
      swapped.set(input.subarray(first + width, first + 2 * width), first);
      swapped.set(input.subarray(first, first + width), first + width);
      const wrongPart = input.slice();
      wrongPart[wrongPart.length - 1] = (wrongPart.at(-1) ?? 0) ^ 1;
      const checked = [];
      try {
        for (const client of [direct, worker]) {
          for (const [a, b, data] of [
            [pin.slice(1), code, input],
            [pin, new Uint8Array(33), input],
            [pin, code, new Uint8Array(4 * 1024 * 1024 + 1)],
          ] as const) {
            try {
              await client.verifyRecorded("test", a, b, data);
              throw Error("unbounded recorded input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          for (const [mode, digest, data, expected] of [
            ["live", pin, input, "definition.invalid"],
            ["test", code, input, "row.body-digest"],
            ["test", pin, wrongIndex, "log.inclusion"],
            ["test", pin, input.subarray(0, -1), "invalid-wire"],
            ["test", pin, trailing, "invalid-wire"],
            ["test", pin, swapped, "row.body-digest"],
          ] as const) {
            const result = await client.verifyRecorded(mode, digest, code, data);
            if (result.ok || result.error !== expected)
              throw Error(
                "expected " + expected + ", got " + (result.ok ? "success" : result.error),
              );
          }
          // Split late failures across the two paths to limit full ceremony replays.
          const late =
            client === direct
              ? direct.verifyRecorded("test", pin, pin, input)
              : await worker.verifyRecorded("test", pin, code, wrongPart);
          const reason = client === direct ? "lock.code" : "ballot.part";
          if (late.ok || late.error !== reason)
            throw Error("expected " + reason + ", got " + (late.ok ? "success" : late.error));
          const saved = Uint8Array.from(setup.tracker);
          for (const malformed of [saved.subarray(1), new Uint8Array(33)]) {
            try {
              await client.verifyMyRecording("test", pin, code, input, malformed);
              throw Error("accepted malformed tracker");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const wrong = saved.slice();
          wrong[31] = (wrong[31] ?? 0) ^ 1;
          const refused = await client.verifyMyRecording("test", pin, code, trailing, wrong);
          if (refused.ok || refused.error !== "invalid-wire" || "source" in refused)
            throw Error("saved tracker masked a verifier refusal");

          // Restoring the right tracker after dispatch must not turn a mismatch into success.
          const mismatch = client.verifyMyRecording("test", pin, code, input, wrong);
          wrong.set(saved);
          const different = await mismatch;
          if (
            different.ok ||
            !("source" in different) ||
            different.source !== "host" ||
            different.error !== "host.tracker-mismatch"
          )
            throw Error("expected a local tracker mismatch");

          // A subarray of a larger store is a valid receipt. Overwrite the store
          // after dispatch to check that the comparison uses the original bytes.
          const store = new Uint8Array(64);
          store.set(saved, 16);
          const pending = client.verifyMyRecording(
            "test",
            pin,
            code,
            input,
            store.subarray(16, 48),
          );
          store.fill(0);
          const result = await pending;
          if (!result.ok) throw Error("recorded ballot refused: " + result.error);
          checked.push({
            index: result.index,
            tracker: [...result.tracker],
            root: [...result.root],
          });
        }
        return checked;
      } finally {
        worker.close();
      }
    },
    {
      encoded: wasm,
      source: thread,
      definition,
      election,
      wire: evidence.toString("base64"),
      tracker: expectedRecording.tracker,
      first: offset,
      width: span,
    },
  );
  assert.deepEqual(results, [expectedRecording, expectedRecording]);
}

const hex = (text: string) => Buffer.from(text, "hex").toString("base64");

// Compare two different ballots under the same election code and signed
// checkpoint. The saved tracker identifies which recording belongs to us.
export async function testRevision(page: Page, wasm: string, thread: string): Promise<void> {
  const f = revisionFixture();
  const damaged = f.refusals.find(([name]) => name === "substituted earlier part");
  assert.ok(damaged);
  const results = await page.evaluate(
    async (data) => {
      const bytes = (key: keyof typeof data) =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const moduleBytes = bytes("wasm");
      const direct = await SafeVoteFormat2.createFormat2(moduleBytes);
      const worker = await Format2Worker.createFormat2Worker(moduleBytes, data.thread, {
        timeoutMs: 120000,
      });
      const pin = bytes("pin"),
        code = bytes("code"),
        current = bytes("current");
      const first = bytes("earlier"),
        saved = bytes("saved"),
        old = bytes("old");
      const checked = [];
      try {
        for (const client of [direct, worker]) {
          const vote = await client.verifyMyRecording("test", pin, code, current, saved);
          if (!vote.ok) throw Error("reissued ballot refused " + vote.error);
          checked.push({ index: vote.index, root: [...vote.root], tracker: [...vote.tracker] });
        }
        const earlier = await worker.verifyMyRecording("test", pin, code, first, old);
        if (!earlier.ok) throw Error("original recording refused " + earlier.error);
        checked.push({
          index: earlier.index,
          root: [...earlier.root],
          tracker: [...earlier.tracker],
        });
        const other = direct.verifyMyRecording("test", pin, code, first, saved);
        if (other.ok || !("source" in other) || other.error !== "host.tracker-mismatch")
          throw Error("earlier ballot accepted for a later receipt");
        const result = await worker.verifyRecorded("test", pin, code, bytes("damaged"));
        if (result.ok || result.error !== "ballot.part") throw Error("prior part substitution");
        return checked;
      } finally {
        worker.close();
      }
    },
    {
      wasm,
      thread,
      pin: hex(f.pin),
      code: hex(f.election),
      saved: hex(f.tracker),
      old: hex(f.earlierTracker),
      current: f.current.toString("base64"),
      earlier: f.earlier.toString("base64"),
      damaged: damaged[1].toString("base64"),
    },
  );
  const root = [...Buffer.from(f.root, "hex")];
  const latest = { index: 9, root, tracker: [...Buffer.from(f.tracker, "hex")] };
  assert.deepEqual(results, [
    latest,
    latest,
    { index: 7, root, tracker: [...Buffer.from(f.earlierTracker, "hex")] },
  ]);
}

// The two ten-entry checkpoints both extend the signed eight-entry view.
// They disagree at the last ballot. All signatures and proofs remain valid.
export async function testViews(page: Page, wasm: string, thread: string): Promise<void> {
  const f = viewFixture();
  const results = await page.evaluate(
    async (data) => {
      const bytes = (key: keyof typeof data) =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const binary = bytes("wasm");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const pin = bytes("pin"),
        code = bytes("code"),
        old = bytes("old"),
        later = bytes("later"),
        fork = bytes("fork");
      const checked = [];
      try {
        for (const client of [direct, worker]) {
          const huge = new Uint8Array(4 * 1024 * 1024 + 1);
          for (const [a, b, x, y] of [
            [pin.slice(1), code, old, later],
            [pin, code.slice(1), old, later],
            [pin, code, new Uint8Array(), later],
            [pin, code, old, new Uint8Array()],
            [pin, code, huge, later],
            [pin, code, old, huge],
          ] as const) {
            try {
              await client.verifyExtension("test", a, b, x, y);
              throw Error("unbounded extension input");
            } catch (error) {
              if (!(error instanceof RangeError)) throw error;
            }
          }
          const truncated = await client.verifyExtension(
            "test",
            pin,
            code,
            old.slice(0, -1),
            later,
          );
          if (truncated.ok || truncated.error !== "invalid-wire")
            throw Error("truncated earlier view");
          const mismatched = await client.verifyExtension("test", code, code, old, later);
          if (mismatched.ok || mismatched.error !== "row.body-digest")
            throw Error("incorrect definition pin");
          const first = old.slice();
          const next = (client === direct ? later : fork).slice();
          const pending = client.verifyExtension("test", pin, code, first, next);
          first.fill(0);
          next.fill(0);
          const result = await pending;
          if (!result.ok) throw Error("extension refused " + result.error);
          checked.push({
            earlierSize: result.earlierSize,
            laterSize: result.laterSize,
            earlierRoot: [...result.earlierRoot],
            laterRoot: [...result.laterRoot],
          });
          const inconsistent = await client.verifyExtension(
            "test",
            pin,
            code,
            later,
            client === direct ? old : fork,
          );
          if (inconsistent.ok || inconsistent.error !== "log.consistency")
            throw Error("inconsistent view accepted");
        }
        return checked;
      } finally {
        worker.close();
      }
    },
    {
      wasm,
      thread,
      pin: hex(f.pin),
      code: hex(f.election),
      old: f.old.toString("base64"),
      later: f.later.toString("base64"),
      fork: f.fork.toString("base64"),
    },
  );
  assert.notEqual(f.laterRoot, f.forkRoot);
  assert.deepEqual(
    results,
    [f.laterRoot, f.forkRoot].map((root) => ({
      earlierSize: 8,
      laterSize: 10,
      earlierRoot: [...Buffer.from(f.oldRoot, "hex")],
      laterRoot: [...Buffer.from(root, "hex")],
    })),
  );
}
