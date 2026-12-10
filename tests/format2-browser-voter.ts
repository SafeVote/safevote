// Test-only voter origin. Each voter key stays in a separate device process.
// The page can only read public election evidence and submit signed ballots.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import type { Browser } from "playwright-core";
import type { Head, Pins } from "../remote/format2/recording.ts";
import type { createBallotClient } from "../scripts/dev/ballot.ts";
import { item } from "./helpers.ts";

declare global {
  var VoterBallot: { createBallotClient: typeof createBallotClient };
  var signPracticeReturn: (message: number[]) => Promise<number[]>;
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

export async function voterAssets(): Promise<
  ReadonlyMap<string, { type: string; bytes: Uint8Array }>
> {
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Test voter</title><script src="/app.js" defer></script><body></body></html>';
  const app = await bundle("scripts/dev/ballot.ts", "VoterBallot");
  return new Map([
    ["/", { type: "text/html; charset=utf-8", bytes: Buffer.from(html) }],
    ["/app.js", { type: "text/javascript; charset=utf-8", bytes: Buffer.from(app) }],
  ]);
}

type Sign = (message: Uint8Array) => Promise<Uint8Array>;
interface VoterView {
  readonly history: Buffer;
  readonly credential: Buffer;
}

export async function voteTwice(
  browser: Browser,
  origin: string,
  election: VoterView & { pins: Pins; handle: Buffer },
  primary: Sign,
  replace: (expected: Head) => Promise<VoterView & { sign: Sign }>,
): Promise<{ head: Head; trackers: string[] }> {
  const page = await browser.newPage();
  try {
    let diagnostics = 0;
    page.on("pageerror", () => diagnostics++);
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol === "blob:") return;
      if (
        url.origin !== origin ||
        url.search ||
        url.hash ||
        !["/", "/app.js", "/api/head", "/api/cast"].includes(url.pathname)
      )
        diagnostics++;
    });
    const response = await page.goto(origin + "/");
    assert(response?.ok() && page.url() === origin + "/");
    // Permit one signature per explicit host action. The page never selects
    // an identity, obtains a signing key or calls an approval HTTP route.
    let signer: Sign | undefined = primary;
    await page.exposeFunction("signPracticeReturn", async (message: number[]) => {
      const sign = signer;
      assert(sign, "unexpected signing request");
      signer = undefined;
      return [...(await sign(Uint8Array.from(message)))];
    });
    const cast = await page.evaluateHandle(
      (data) => {
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this closure into the browser.
        const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const client = VoterBallot.createBallotClient({
          draft: decode(data.draft),
          draftThread: data.draftThread,
          publicCore: decode(data.publicCore),
          publicThread: data.publicThread,
        });
        const pins = { pin: decode(data.pin), code: decode(data.code) };
        const initial = {
          ...pins,
          credential: decode(data.credential),
          handle: decode(data.handle),
          evidence: decode(data.history),
        };
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- Page requests run on the real voter origin.
        async function post(path: string, body: string) {
          const reply = await fetch("/api/" + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            body,
          });
          if (!reply.ok || reply.headers.get("cache-control") !== "no-store")
            throw Error("voter " + path + " " + reply.status);
          const value: unknown = await reply.json();
          if (
            !value ||
            typeof value !== "object" ||
            !("history" in value) ||
            typeof value.history !== "string"
          )
            throw Error("missing history");
          return { ...value, history: value.history };
        }
        async function head(history: string) {
          const current = await post("head", JSON.stringify(data.pins));
          if (
            !("size" in current) ||
            typeof current.size !== "number" ||
            !("root" in current) ||
            typeof current.root !== "string" ||
            current.history !== history
          )
            throw Error("unexpected voter head");
          return { size: current.size, root: current.root };
        }
        let first: { body: string; history: string; tracker: Uint8Array } | undefined;
        return async (after?: { credential: string; history: string }) => {
          const before = await head(after?.history ?? data.history);
          const input = after
            ? { ...initial, evidence: decode(after.history), credential: decode(after.credential) }
            : initial;
          if (after)
            await client.checkReissue({
              ...initial,
              nextEvidence: input.evidence,
              replacement: input.credential,
            });
          const draft = await client.prepare(input, after ? "no" : "yes", async (message) =>
            Uint8Array.from(await globalThis.signPracticeReturn([...message])),
          );
          const body = JSON.stringify({
            ...data.pins,
            head: before,
            submission: btoa(String.fromCharCode(...draft.submission)),
          });
          const { history } = await post("cast", body);
          const evidence = decode(history);
          const checked = await client.verifyRecording({ ...pins, evidence }, draft.tracker);
          if (
            checked.position !== before.size ||
            checked.size !== before.size + 1 ||
            checked.revision !== (after ? 2 : 1)
          )
            throw Error("unexpected recording");
          if (!first) first = { body, history, tracker: draft.tracker };
          // Repeat the exact first return before and after reissue. The receipt
          // stays pinned to the original snapshot and never advances the head.
          if ((await post("cast", first.body)).history !== first.history)
            throw Error("changed retry");
          const latest = await head(history);
          if (latest.size !== checked.size || latest.root !== checked.root)
            throw Error("unverified head");
          if (after) {
            const prior = await client.verifyRecording({ ...pins, evidence }, first.tracker);
            if (prior.root !== latest.root || prior.revision !== 1) throw Error("missing original");
          }
          return { head: latest, tracker: checked.tracker };
        };
      },
      {
        pins: { ...election.pins },
        pin: Buffer.from(election.pins.definition, "hex").toString("base64"),
        code: Buffer.from(election.pins.election, "hex").toString("base64"),
        history: election.history.toString("base64"),
        credential: election.credential.toString("base64"),
        handle: election.handle.toString("base64"),
        draft: readFileSync("build/wasm/draft.wasm").toString("base64"),
        publicCore: readFileSync("build/wasm/format2.wasm").toString("base64"),
        draftThread: await bundle("wasm/draft-thread.ts", "DraftThread"),
        publicThread: await bundle("wasm/format2-thread.ts", "PublicThread"),
      },
    );
    const first = await cast.evaluate((run) => run());
    assert.equal(signer, undefined);
    const next = await replace(first.head);
    await page.bringToFront();
    signer = next.sign;
    const second = await cast.evaluate((run, change) => run(change), {
      credential: next.credential.toString("base64"),
      history: next.history.toString("base64"),
    });
    assert.equal(signer, undefined);
    assert.notEqual(first.tracker, second.tracker);
    assert.equal(diagnostics, 0);
    return { head: second.head, trackers: [first.tracker, second.tracker] };
  } finally {
    await page.close();
  }
}
