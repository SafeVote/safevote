// Synthetic only. Playwright bridges a signing gesture to a matching
// ephemeral key. No test key is serialized or passed to the page.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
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
const encoded = (b: Uint8Array) => Buffer.from(b).toString("base64");
async function prepare(page: Page, f: FreshRecording) {
  const voters = [f.primary, f.second];
  const signed = new Set<number>();
  await page.exposeFunction("signSynthetic", (index: number, input: number[]) => {
    assert(!signed.has(index));
    signed.add(index);
    return [...item(voters, index).sign(Uint8Array.from(input))];
  });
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
        const shown = await PrivateDraft.presentDraft(binary, data.thread, input);
        if (!shown.ok) throw Error(shown.error);
        const seed = crypto.getRandomValues(new Uint8Array(32));
        const review = await PrivateDraft.beginSelection(binary, data.thread, {
          ...input,
          presentation: shown.presentation,
          seed,
          selections: [["city", [index === 0 ? "yes" : "no"]]],
        }).finally(() => seed.fill(0));
        if (!review.ok) throw Error(review.error);
        const signature = Uint8Array.from(
          await globalThis.signSynthetic(index, [...review.signingInput]),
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
      evidence: encoded(f.evidence),
      binary: encoded(readFileSync("build/wasm/draft.wasm")),
      thread: await bundle("draft-thread", "DraftThread"),
      voters: voters.map((v) => ({ handle: encoded(v.handle), credential: encoded(v.credential) })),
    },
  );
}

async function replay(page: Page, f: FreshRecording, history: Buffer) {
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
          await worker.verifyAdmissions(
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
      history: encoded(history),
      binary: encoded(readFileSync("build/wasm/format2.wasm")),
      thread: await bundle("format2-thread", "PublicThread"),
    },
  );
  return fieldsOf(parse(output));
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
        return f.witness(text);
      });
      await assert.rejects(other.record(initial, b, blocked), /stale-head/);
      const next = await other.head();
      const second = await other.record(next, b, (text) => f.witness(text));
      assert.equal(first.position, 7);
      assert.equal(second.position, 8);
      assert.deepEqual(await other.record(initial, a, blocked), first);
      const final = await store.head();
      assert.equal(final.size, 9);
      assert.equal(final.root, second.root);
      const report = await replay(page, f, final.history);
      assert.equal(report["registrations"], 3);
      assert.equal(report["root"], second.root);
      const receipts = itemsOf(report["ballots"]);
      assert.equal(receipts.length, 2);
      for (const [index, draft] of drafts.entries()) {
        const receipt = fieldsOf(item(receipts, index));
        assert.equal(receipt["position"], 7 + index);
        assert.equal(receipt["tracker"], Buffer.from(draft.tracker).toString("hex"));
      }
      assert.equal(diagnostics, 0);
    } finally {
      store.close();
      other.close();
    }
    console.log(
      chosenEngine(),
      "recorded two fresh browser ballots, refused a rival reservation and stale head, recovered the first receipt and verified both trackers in Wasm.",
    );
  } finally {
    await browser.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}
