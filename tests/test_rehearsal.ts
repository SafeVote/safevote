// No generated vectors, fixed message bytes or TypeScript cryptography.
// The browser only receives public enrollment, signing replies and evidence.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openRehearsal, type View, type PublicAccount } from "../scripts/dev/election.ts";
import type { BallotClient, createBallotClient } from "../scripts/dev/ballot.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { chosenEngine, launchBrowser } from "./browser.ts";
import { item, parse } from "./helpers.ts";

declare global {
  var DeskBallot: { createBallotClient: typeof createBallotClient };
  var exercise: BallotClient;
  var approveLocal: (revision: 1 | 2, bytes: number[]) => Promise<number[]>;
}

async function bundle(entry: string, globalName: string) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    globalName,
    format: "iife",
    target: "es2022",
    write: false,
    metafile: true,
  });
  for (const path of Object.keys(result.metafile.inputs))
    assert(!/^(tests|engine|remote)\//.test(path), path);
  return item(result.outputFiles, 0).text;
}
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const scratch = mkdtempSync(join(tmpdir(), "sv2-walk-"));
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  // Only the store clock is controlled. Every mark is sealed in browser
  // Wasm and the same signed packet crosses both sides of opening.
  const schedule = {
    opens: 1900000000,
    closes: 1900003600,
    publicUntil: 1900007200,
    archiveUntil: 1900086400,
  };
  let now = schedule.opens - 1;
  const session = await openRehearsal(
    (pins, initial) => openRecordingStore(join(scratch, "record.sqlite"), pins, initial, () => now),
    schedule,
  );
  try {
    const page = await browser.newPage({ offline: true });
    const file = join(scratch, "offline.html");
    writeFileSync(file, "<!doctype html>");
    const url = pathToFileURL(file).href;
    let diagnostics = 0;
    page.on("console", () => diagnostics++);
    page.on("pageerror", () => diagnostics++);
    page.on("request", (request) => {
      if (request.url() !== url && !request.url().startsWith("blob:")) diagnostics++;
    });
    await page.goto(url);
    await page.addScriptTag({ content: await bundle("scripts/dev/ballot.ts", "DeskBallot") });
    const calls: number[] = [];
    await page.exposeFunction("approveLocal", async (revision: 1 | 2, bytes: number[]) => {
      calls.push(revision);
      return [...(await session.sign(revision, Uint8Array.from(bytes)))];
    });
    await page.evaluate(
      (data) => {
        const binary = (name: "draft" | "publicCore") =>
          Uint8Array.from(atob(data[name]), (c) => c.charCodeAt(0));
        globalThis.exercise = DeskBallot.createBallotClient({
          ...data,
          draft: binary("draft"),
          publicCore: binary("publicCore"),
        });
      },
      {
        draft: encode(readFileSync("build/wasm/draft.wasm")),
        publicCore: encode(readFileSync("build/wasm/format2.wasm")),
        draftThread: await bundle("wasm/draft-thread.ts", "DraftThread"),
        publicThread: await bundle("wasm/format2-thread.ts", "PublicThread"),
      },
    );
    const trusted = {
      pin: Buffer.from(session.pins.definition, "hex"),
      code: Buffer.from(session.pins.election, "hex"),
    };
    const prepare = async (view: View, voter: PublicAccount, revision: 1 | 2) =>
      page.evaluate(
        async (data) => {
          const bytes = (key: "pin" | "code" | "history" | "handle" | "credential") =>
            Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
          const draft = await exercise.prepare(
            {
              pin: bytes("pin"),
              code: bytes("code"),
              evidence: bytes("history"),
              handle: bytes("handle"),
              credential: bytes("credential"),
            },
            data.revision === 1 ? "yes" : data.finalChoice,
            async (message) =>
              Uint8Array.from(await globalThis.approveLocal(data.revision, [...message])),
          );
          return { packet: [...draft.submission], tracker: [...draft.tracker] };
        },
        {
          pin: encode(trusted.pin),
          code: encode(trusted.code),
          history: encode(view.history),
          handle: encode(voter.handle),
          credential: encode(voter.credential),
          revision,
          finalChoice: chosenEngine() === "chromium" ? ("no" as const) : null,
        },
      );
    const initial = session.initial;
    const first = await prepare(initial, session.voter, 1);
    await assert.rejects(session.cast(initial, Buffer.from(first.packet)), /outside-window/);
    now = schedule.opens;
    const saved = await session.cast(initial, Buffer.from(first.packet));
    assert.equal(saved.tracker, Buffer.from(first.tracker).toString("hex"));
    const before = { size: saved.position + 1, root: saved.root };
    await assert.rejects(session.finish(before), /still-open/);
    const change = await session.replace(before);
    assert.deepEqual(await session.replace(before), change);
    const reissued = await page.evaluate(
      async (data) => {
        const bytes = (key: keyof typeof data) =>
          Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
        const presentation = await exercise.checkReissue({
          pin: bytes("pin"),
          code: bytes("code"),
          handle: bytes("handle"),
          credential: bytes("credential"),
          evidence: bytes("initial"),
          nextEvidence: bytes("changed"),
          replacement: bytes("replacement"),
        });
        return [...presentation];
      },
      {
        pin: encode(trusted.pin),
        code: encode(trusted.code),
        handle: encode(session.voter.handle),
        credential: encode(session.voter.credential),
        initial: encode(initial.history),
        changed: encode(change.view.history),
        replacement: encode(change.voter.credential),
      },
    );
    assert.equal(readPresentation(Uint8Array.from(reissued)).ballot.revision, "2");
    const second = await prepare(change.view, change.voter, 2);
    now = schedule.closes - 1;
    const latest = await session.cast(change.view, Buffer.from(second.packet));
    const head = { size: latest.position + 1, root: latest.root };
    assert.deepEqual(calls, [1, 2]);
    await assert.rejects(session.finish(before), /stale-head/);
    await assert.rejects(session.finish(head), /still-open/);
    now = schedule.closes;
    assert.deepEqual(await session.cast(change.view, Buffer.from(second.packet)), latest);
    const { tally } = await session.finish(head);
    assert.deepEqual((await session.finish(head)).tally, tally);
    assert.deepEqual(await session.cast(initial, Buffer.from(first.packet)), saved);
    const outcome = await page.evaluate(
      async (data) => {
        const bytes = (key: "pin" | "code" | "history" | "tally") =>
          Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
        const common = { pin: bytes("pin"), code: bytes("code") };
        const recorded = [];
        for (const tracker of data.trackers)
          recorded.push(
            await exercise.verifyRecording(
              { ...common, evidence: bytes("history") },
              Uint8Array.from(tracker),
            ),
          );
        return {
          recorded,
          report: await exercise.verifyDisposition({ ...common, evidence: bytes("tally") }),
        };
      },
      {
        pin: encode(trusted.pin),
        code: encode(trusted.code),
        history: encode(latest.history),
        tally: encode(tally),
        trackers: [first.tracker, second.tracker],
      },
    );
    const native = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-disposition", "test", session.pins.definition, session.pins.election],
      tally,
      32768,
    );
    assert.equal(native.status, 0, native.stdout.toString().slice(0, 100));
    assert.deepEqual(outcome.report, parse(native.stdout.toString()));
    assert.equal(outcome.report.counted, 1);
    assert.deepEqual(
      outcome.report.ballots,
      [saved, latest].map(({ position, revision, tracker }, i) => ({
        position,
        revision,
        tracker,
        counted: i === 1,
      })),
    );
    assert.deepEqual(
      outcome.recorded.map((r) => r.tracker),
      [saved.tracker, latest.tracker],
    );
    assert.deepEqual(
      item(item(outcome.report.contests, 0).groups, 0).totals,
      chosenEngine() === "chromium" ? [0, 1] : [0, 0],
    );
    assert.equal(diagnostics, 0);
    console.log(
      chosenEngine(),
      "fresh setup, both signed submissions, reissue and final tracker dispositions matched native Lean.",
    );
  } finally {
    await session.close();
  }
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
