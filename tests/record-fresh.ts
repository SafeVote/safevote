// Synthetic only. Playwright bridges a signing gesture to a matching
// ephemeral key. No test key is serialized or passed to the page.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { chosenEngine, launchBrowser, type Page } from "./browser.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import type { FreshRecording } from "./fresh-recording.ts";

declare global {
  var signSynthetic: (voter: number, input: number[]) => Promise<number[]>;
}
async function bundle(name: string, globalName: string) {
  const files = await build({
    entryPoints: ["wasm/" + name + ".ts"],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(files.outputFiles, 0).text;
}
// The first ballot is superseded. Only the two later marks contribute.
// Keep the nine expected results independent of the statement producer.
const historyCode = process.env["SV_MARKS"] ?? (chosenEngine() === "webkit" ? "nyb" : "ynn");
assert(/^[ynb]{3}$/.test(historyCode), "SV_MARKS needs three marks (y, n or b for blank)");
const totals = new Map([
  ["yy", [2, 0]],
  ["yn", [1, 1]],
  ["yb", [1, 0]],
  ["ny", [1, 1]],
  ["nn", [0, 2]],
  ["nb", [0, 1]],
  ["by", [1, 0]],
  ["bn", [0, 1]],
  ["bb", [0, 0]],
]);
const scenario = {
  choices: historyCode.split("").map((mark) => (mark === "b" ? [] : [mark === "y" ? "yes" : "no"])),
  totals: totals.get(historyCode.slice(1)),
};
assert(scenario.totals);
const encoded = (b: Uint8Array) => Buffer.from(b).toString("base64");
async function registerSigners(page: Page, f: FreshRecording) {
  const voters = [f.primary, f.second, f.replacement];
  const signed = new Set<number>();
  await page.exposeFunction("signSynthetic", (index: number, input: number[]) => {
    assert(!signed.has(index));
    signed.add(index);
    return [...item(voters, index).sign(Uint8Array.from(input))];
  });
}

async function prepare(page: Page, f: FreshRecording, after?: { before: Buffer; history: Buffer }) {
  const voters = after ? [f.replacement] : [f.primary, f.second];
  return page.evaluate(
    async (data) => {
      // This callback runs in a separate browser realm.
      // oxlint-disable-next-line unicorn/consistent-function-scoping
      const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const binary = decode(data.binary);
      const pin = decode(data.pin),
        code = decode(data.code),
        evidence = decode(data.evidence);
      const result = [];
      for (const [index, v] of data.voters.entries()) {
        const input = {
          pin,
          code,
          evidence,
          handle: decode(v.handle),
          credential: decode(v.credential),
        };
        if (data.after) {
          // A voter cannot start another ballot at the occupied head.
          // Check the replacement against the saved, authorized pre-cast view.
          const occupied = await PrivateDraft.presentDraft(binary, data.thread, {
            ...input,
            credential: decode(data.after.retired),
            evidence: decode(data.after.before),
          });
          if (occupied.ok || occupied.error !== "ballot.replacement")
            throw Error("occupied slot was not refused");
          const checked = await PrivateDraft.checkReissue(binary, data.thread, {
            ...input,
            evidence: decode(data.after.saved),
            credential: decode(data.after.retired),
            nextEvidence: evidence,
            replacement: input.credential,
          });
          if (!checked.ok) throw Error(checked.error);
          const retired = await PrivateDraft.presentDraft(binary, data.thread, {
            ...input,
            credential: decode(data.after.retired),
          });
          if (retired.ok || retired.error !== "row.body-digest")
            throw Error("retired credential was not refused");
        }
        const shown = await PrivateDraft.presentDraft(binary, data.thread, input);
        if (!shown.ok) throw Error(shown.error);
        const seed = crypto.getRandomValues(new Uint8Array(32));
        const review = await PrivateDraft.beginSelection(binary, data.thread, {
          ...input,
          presentation: shown.presentation,
          seed,
          selections: [["city", v.selection]],
        }).finally(() => seed.fill(0));
        if (!review.ok) throw Error(review.error);
        const signature = Uint8Array.from(
          await globalThis.signSynthetic(data.after ? 2 : index, [...review.signingInput]),
        );
        const completed = await review.finish({ pin, code, evidence, signature });
        if (!completed.ok) throw Error(completed.error);
        result.push({ tracker: [...review.tracker], submission: [...completed.submission] });
      }
      return result;
    },
    {
      pin: encoded(f.pin),
      code: encoded(f.code),
      evidence: encoded(after?.history ?? f.evidence),
      after: after
        ? {
            saved: encoded(f.evidence),
            before: encoded(after.before),
            retired: encoded(f.primary.credential),
          }
        : null,
      binary: encoded(readFileSync("build/wasm/draft.wasm")),
      thread: await bundle("draft-thread", "DraftThread"),
      voters: voters.map((v, i) => ({
        handle: encoded(v.handle),
        credential: encoded(v.credential),
        selection: item(scenario.choices, after ? 2 : i),
      })),
    },
  );
}

async function replayText(page: Page, f: FreshRecording, history: Buffer, tally = false) {
  const output = await page.evaluate(
    async (data) => {
      // This callback runs in a separate browser realm.
      // oxlint-disable-next-line unicorn/consistent-function-scoping
      const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const worker = await Format2Worker.createFormat2Worker(decode(data.binary), data.thread, {
        timeoutMs: 120000,
      });
      try {
        return new TextDecoder().decode(
          await worker[data.tally ? "verifyTally" : "verifyAdmissions"](
            "test",
            decode(data.pin),
            decode(data.code),
            decode(data.history),
          ),
        );
      } finally {
        worker.close();
      }
    },
    {
      pin: encoded(f.pin),
      code: encoded(f.code),
      tally,
      history: encoded(history),
      binary: encoded(readFileSync("build/wasm/format2.wasm")),
      thread: await bundle("format2-thread", "PublicThread"),
    },
  );
  return output;
}

async function recount(page: Page, f: FreshRecording, history: Buffer) {
  const election = f.code.toString("hex");
  const definition = f.pin.toString("hex");
  const {
    packet: evidence,
    closed,
    wrongTotal,
    substituted,
    substitutedClosed,
    withCounts,
    changedNote,
    canvassRoot,
    counted,
  } = await f.tally(history);
  const verify = (packet: Buffer, pin: string) =>
    runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", pin, election],
      packet,
      4096,
    );
  const native = verify(evidence, definition);
  assert.equal(native.status, 0, native.stdout.toString());
  const report = fieldsOf(parse(await replayText(page, f, evidence, true)));
  assert.deepEqual(report, parse(native.stdout.toString()));
  assert.equal(report["size"], 14);
  assert.equal(report["counted"], 2);
  assert.equal(report["counted"], counted);
  assert.equal(report["canvassRoot"], canvassRoot);
  assert.deepEqual(report["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [
        { cells: [{ unit: "ward", category: "voter" }], ballots: 2, totals: scenario.totals },
      ],
    },
  ]);
  // A signature and a witnessed root do not make a changed total true.
  for (const [packet, code] of [
    [wrongTotal, "tally.combine"],
    [substituted, "log.root"],
  ] as const) {
    const refusal = verify(packet, definition);
    assert.equal(refusal.status, 1);
    const reason = refusal.stdout.toString().trimEnd();
    assert.equal(reason, "refuse " + code);
    assert.equal((await replayText(page, f, packet, true)).trimEnd(), reason);
  }
  for (const [mode, pin, code, input, expected] of [
    ["test", election, election, closed, "row.body-digest"],
    ["test", definition, definition, closed, "lock.code"],
    ["live", definition, election, closed, "invalid-arguments"],
    ["test", definition, election, withCounts, "tally.suffix"],
    ["test", definition, election, changedNote, "tally.suffix"],
    ["test", definition, election, substitutedClosed, "log.root"],
  ] as const) {
    const r = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["rehearse-sum", mode, pin, code],
      input,
      1 << 20,
    );
    assert.equal(r.status, 1);
    assert.equal(r.stdout.toString().trimEnd(), "refuse " + expected);
  }
  const wrong = verify(evidence, election);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stdout.toString(), /^refuse row.body-digest/);
  const damaged = Buffer.from(evidence);
  damaged.writeUInt8(damaged.readUInt8(damaged.length - 1) ^ 1, damaged.length - 1);
  const altered = verify(damaged, definition);
  assert.equal(altered.status, 1);
  assert.match(altered.stdout.toString(), /^refuse /);
}

const blocked = async () => {
  throw Error("unexpected signing");
};

export async function runFreshRecording(f: FreshRecording): Promise<void> {
  const scratch = mkdtempSync(join(tmpdir(), "sv-fresh-"));
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  const pins = { definition: f.pin.toString("hex"), election: f.code.toString("hex") };
  const path = join(scratch, "record.sqlite");
  try {
    const blank = join(scratch, "empty.html");
    writeFileSync(blank, "<!doctype html>");
    const url = pathToFileURL(blank).href;
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    let diagnostics = 0;
    context.on("request", (r) => {
      if (r.url() !== url && !r.url().startsWith("blob:")) diagnostics++;
    });
    page.on("console", () => diagnostics++);
    page.on("pageerror", () => diagnostics++);
    page.on("websocket", () => diagnostics++);
    await page.goto(url);
    await page.addScriptTag({ content: await bundle("draft-worker", "PrivateDraft") });
    await page.addScriptTag({ content: await bundle("format2-worker", "Format2Worker") });
    await registerSigners(page, f);
    const drafts = await prepare(page, f);
    assert.equal(drafts.length, 2);
    const a = Buffer.from(item(drafts, 0).submission),
      b = Buffer.from(item(drafts, 1).submission);
    const store = await openRecordingStore(path, pins, f.evidence);
    const other = await openRecordingStore(path, pins);
    try {
      const initial = await store.head();
      assert.equal(initial.size, 7);
      // Both submissions are valid at this head. Hold the first witness
      // while a competing writer presents an independently signed ballot.
      const first = await store.record(initial, a, async (text) => {
        await assert.rejects(other.record(initial, b, blocked), /recording-pending/);
        await assert.rejects(
          other.reissue(initial, f.reissue, f.replacement.credential, blocked),
          /recording-pending/,
        );
        return f.witness(text);
      });
      await assert.rejects(other.record(initial, b, blocked), /stale-head/);
      const next = await other.head();
      const second = await other.record(next, b, (text) => f.witness(text));
      assert.equal(first.position, 7);
      assert.equal(second.position, 8);
      assert.deepEqual(await other.record(initial, a, blocked), first);
      const before = await store.head();
      assert.equal(before.size, 9);
      assert.equal(before.root, second.root);
      const credential = f.replacement.credential;
      await assert.rejects(
        store.reissue(before, f.reissue, f.primary.credential, blocked),
        /amend.credential/,
      );
      // Lose the witness reply, then recover the same credential change
      // through the other SQLite connection.
      await assert.rejects(
        store.reissue(before, f.reissue, credential, async () => {
          throw Error("offline");
        }),
        /offline/,
      );
      const changed = await other.resume((text) => f.witness(text));
      assert(changed && "handle" in changed);
      assert.equal(changed.handle, f.primary.handle.toString("hex"));
      assert.equal(changed.effect, "void-earlier");
      assert.equal(changed.position, 9);
      const renewed = await store.head();
      assert.equal(renewed.size, 10);
      assert.equal(renewed.root, changed.root);
      const replacement = item(
        await prepare(page, f, { before: before.history, history: renewed.history }),
        0,
      );
      const third = await other.record(renewed, Buffer.from(replacement.submission), (text) =>
        f.witness(text),
      );
      assert.equal(third.position, 10);
      assert.equal(third.revision, 2);
      assert.deepEqual(await store.record(initial, a, blocked), first);
      assert.deepEqual(await store.reissue(before, f.reissue, credential, blocked), changed);
      const final = await store.head();
      assert.equal(final.size, 11);
      assert.equal(final.root, third.root);
      const report = fieldsOf(parse(await replayText(page, f, final.history)));
      assert.equal(report["registrations"], 3);
      assert.equal(report["replacements"], 1);
      assert.equal(report["root"], third.root);
      const receipts = itemsOf(report["ballots"]);
      assert.equal(receipts.length, 3);
      for (const [index, draft] of [...drafts, replacement].entries()) {
        const receipt = fieldsOf(item(receipts, index));
        assert.equal(receipt["position"], index === 2 ? 10 : 7 + index);
        assert.equal(receipt["tracker"], Buffer.from(draft.tracker).toString("hex"));
      }
      const frozen = await store.freeze(final);
      assert.deepEqual(await other.record(initial, a, blocked), first);
      await recount(page, f, frozen.history);
      assert.equal(diagnostics, 0);
    } finally {
      store.close();
      other.close();
    }
    console.log(
      chosenEngine(),
      historyCode,
      "verified three trackers and counted two ballots after a witnessed credential reissue. Native Lean and Wasm agreed on totals and refusals.",
    );
  } finally {
    await browser.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}
