// Offline, synthetic, in-memory only. Never include fixture values in diagnostics.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { amendedFixture } from "../tests/amended-fixture.ts";
import { definitionLines } from "../tests/definition-fixture.ts";
import { amendmentPractice, draftFixture, reissuePractice } from "../tests/draft-fixture.ts";
import { item } from "../tests/helpers.ts";
import { printNote, readNote } from "../tests/reference/log.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { suiteBinary } from "./test-binary.ts";
import type * as Client from "./draft-worker.ts";
import type * as Reactor from "./reactor.ts";

declare global {
  var PrivateDraft: typeof Client;
  var DraftTestReactor: typeof Reactor;
}
async function bundle(file: string) {
  const result = await build({
    entryPoints: [file === "reactor" ? "wasm/reactor.ts" : "wasm/draft-" + file + ".ts"],
    bundle: true,
    format: "iife",
    globalName: file === "reactor" ? "DraftTestReactor" : "PrivateDraft",
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}
const b64 = (bytes: Buffer) => bytes.toString("base64");
const wasm = suiteBinary("draft");
const browser = await launchBrowser(process.env["CHROMIUM"]);
const scratch = mkdtempSync(join(tmpdir(), "safevote-draft-"));
try {
  // A file origin provides WebCrypto to the worker in both engines.
  // The temporary page contains no script, input, or result bytes.
  const pagePath = join(scratch, "empty.html");
  writeFileSync(pagePath, "<!doctype html>");
  const file = pathToFileURL(pagePath).href;
  const context = await browser.newContext({ offline: true });
  let unexpected = false;
  context.on("request", (r) => {
    if (r.url() !== file && !r.url().startsWith("blob:")) unexpected = true;
  });
  const page = await context.newPage();
  page.on("console", () => {
    unexpected = true;
  });
  page.on("pageerror", () => {
    unexpected = true;
  });
  page.on("websocket", () => {
    unexpected = true;
  });
  await page.goto(file);
  await page.addScriptTag({ content: await bundle("worker") });
  await page.addScriptTag({ content: await bundle("reactor") });
  const f = draftFixture();
  // Change only the order of signatures on the size-12 checkpoint. The
  // independently signed header, ballot parts and tracker stay unchanged.
  const amended = definitionLines("tests/fixtures/amended-audit.txt");
  const checkpoint = readNote(item(amended, 47));
  const note = Buffer.from(
    printNote({ text: checkpoint.text, lines: checkpoint.lines.toReversed() }),
  );
  const renewed = item(amendedFixture(amended.with(47, note)).prefixes, 4);
  assert(!renewed.equals(f.evidence));
  const reissue = reissuePractice();
  const amendment = amendmentPractice();
  const { reissued, ...result } = await page.evaluate(
    async (data) => {
      // These helpers run inside a separate browser realm. Playwright
      // serializes this function without its enclosing module's bindings.
      /* oxlint-disable unicorn/consistent-function-scoping */
      const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const binary = decode(data.wasm);
      const presentationInput = () => ({
        pin: decode(data.pin),
        code: decode(data.code),
        handle: decode(data.handle),
        credential: decode(data.credential),
        evidence: decode(data.evidence),
      });
      const fresh = () => ({
        ...presentationInput(),
        seed: decode(data.seed),
        choices: decode(data.choices),
      });
      const refresh = () => ({
        pin: decode(data.pin),
        code: decode(data.code),
        evidence: decode(data.evidence),
        signature: decode(data.signature),
      });
      const same = (a: Uint8Array, b: Uint8Array) =>
        a.length === b.length && a.every((byte, i) => byte === b[i]);
      async function rejects(p: Promise<unknown>, reason: string) {
        try {
          await p;
        } catch (e) {
          if (e instanceof Error && (e.message === reason || e.name === reason)) return;
        }
        throw Error("expected " + reason);
      }
      const callable = (fn: unknown): fn is (...args: number[]) => unknown =>
        typeof fn === "function";
      /* oxlint-enable unicorn/consistent-function-scoping */
      const begin = (input: Client.DraftInput) =>
        PrivateDraft.beginDraft(binary, data.thread, input);
      async function review() {
        const fields = fresh();
        const promise = begin(fields);
        for (const bytes of Object.values(fields)) bytes.fill(0);
        const r = await promise;
        if (!r.ok) throw Error("review refused: " + r.error);
        const expected = decode(data.review);
        if (!same(r.tracker, expected.slice(4, 36)) || !same(r.signingInput, expected.slice(36)))
          throw Error("review mismatch");
        return r;
      }
      const present = (input: Client.PresentationInput) =>
        PrivateDraft.presentDraft(binary, data.thread, input);
      const fields = presentationInput();
      const presenting = present(fields);
      for (const field of Object.values(fields)) field.fill(0);
      const shown = await presenting;
      if (!shown.ok || !same(shown.presentation, decode(data.presentation)))
        throw Error("presentation mismatch");
      const update = (nextEvidence: Uint8Array) => ({ ...presentationInput(), nextEvidence });
      const replay = (request: ReturnType<typeof update>) =>
        PrivateDraft.refreshDraft(binary, data.thread, request);
      const snapshot = update(decode(data.evidence));
      const replaying = replay(snapshot);
      for (const field of Object.values(snapshot)) field.fill(0);
      const refreshed = await replaying;
      if (!refreshed.ok || !same(refreshed.presentation, shown.presentation))
        throw Error("refreshed presentation mismatch");
      for (const [request, reason] of [
        [update(decode(data.changedEvidence)), "ballot.replacement"],
        [update(Uint8Array.of(0)), "invalid-wire"],
        [{ ...update(decode(data.evidence)), evidence: new Uint8Array(0) }, "invalid-wire"],
      ] as const) {
        const refusal = await replay(request);
        if (refusal.ok || refusal.error !== reason) throw Error("wrong refresh refusal");
      }
      const earlierAccount = {
        ...presentationInput(),
        handle: decode(data.quietHandle),
        credential: decode(data.quietCredential),
        evidence: decode(data.before),
      };
      const later = { ...earlierAccount, evidence: decode(data.after) };
      const forward = await replay({ ...earlierAccount, nextEvidence: later.evidence });
      const amendedView = await present(later);
      if (!forward.ok || !amendedView.ok || !same(forward.presentation, amendedView.presentation))
        throw Error("amended ballot mismatch");
      const rollback = await replay({ ...later, nextEvidence: earlierAccount.evidence });
      if (rollback.ok || rollback.error !== "log.consistency") throw Error("rollback not refused");
      const keyChange = {
        pin: decode(data.reissue.pin),
        code: decode(data.reissue.code),
        handle: decode(data.reissue.handle),
        credential: decode(data.reissue.oldCredential),
        evidence: decode(data.reissue.evidence),
        nextEvidence: decode(data.reissue.nextEvidence),
        replacement: decode(data.reissue.newCredential),
      };
      const checkKey = (input: typeof keyChange) =>
        PrivateDraft.checkReissue(binary, data.thread, input);
      const changedKey = await checkKey(keyChange);
      const nextAccount = {
        ...keyChange,
        evidence: keyChange.nextEvidence,
        credential: keyChange.replacement,
      };
      const newView = await present(nextAccount);
      if (!changedKey.ok || !newView.ok || !same(changedKey.presentation, newView.presentation))
        throw Error("reissue mismatch");
      const retired = await replay(keyChange);
      if (retired.ok || retired.error !== "row.body-digest")
        throw Error("accepted retired credential");
      for (const [input, reason] of [
        [{ ...keyChange, replacement: keyChange.credential }, "row.body-digest"],
        [
          { ...keyChange, nextEvidence: keyChange.evidence, replacement: keyChange.credential },
          "ballot.credential",
        ],
        [
          { ...nextAccount, nextEvidence: keyChange.evidence, replacement: keyChange.credential },
          "log.consistency",
        ],
        [{ ...keyChange, replacement: decode(data.credential) }, "row.body-digest"],
      ] as const) {
        const refused = await checkKey(input);
        if (refused.ok || refused.error !== reason) throw Error("wrong reissue refusal");
      }
      await rejects(
        checkKey({ ...keyChange, replacement: new Uint8Array(1048577) }),
        "invalid-draft-input",
      );
      const oversize = new Uint8Array(16777217);
      await rejects(replay(update(oversize)), "invalid-draft-input");
      await rejects(
        replay({ ...update(decode(data.evidence)), evidence: oversize }),
        "invalid-draft-input",
      );
      const interrupt = new AbortController();
      const updating = PrivateDraft.refreshDraft(
        binary,
        data.thread,
        update(decode(data.evidence)),
        {
          signal: interrupt.signal,
        },
      );
      interrupt.abort();
      await rejects(updating, "AbortError");
      const selection = (names: string[] = ["yes"]) => ({
        ...presentationInput(),
        presentation: shown.presentation.slice(),
        seed: decode(data.seed),
        selections: [["city", names]] as const,
      });
      const select = (input: Client.SelectionInput) =>
        PrivateDraft.beginSelection(binary, data.thread, input);
      // Exercise raw byte ranges that the structured worker API cannot send.
      // Each refusal must have no token to cancel, even after a host error.
      const cap = 160 * 1024;
      const staleWire = decode(data.staleSelection);
      for (const [seedSize, wire, expected] of [
        [31, new Uint8Array(cap + 1), null],
        [31, new Uint8Array(cap), null],
        [32, new Uint8Array(cap + 1), null],
        [32, new Uint8Array(cap), "refuse invalid-wire"],
        [32, Uint8Array.from([...staleWire, 0]), "refuse invalid-wire"],
        [32, staleWire, "refuse ballot.handle"],
      ] as const) {
        const r = await DraftTestReactor.instantiate(binary);
        const memory = r["memory"];
        if (!(memory instanceof WebAssembly.Memory)) throw Error("wasm-memory");
        function call(key: string, ...args: number[]): number {
          const fn = r[key];
          if (!callable(fn)) throw Error("missing operation");
          const answer: unknown = fn(...args);
          if (typeof answer !== "number") throw Error("unexpected ABI");
          return answer;
        }
        const init = r["_initialize"];
        const free = r["free"];
        if (!callable(free) || !callable(init)) throw Error("wasm-init");
        init();
        if (call("start") !== 1) throw Error("wasm-init");
        const { pin, code, credential, evidence } = presentationInput();
        const args: number[] = [];
        try {
          for (const bytes of [
            pin,
            code,
            new Uint8Array(32),
            credential,
            new Uint8Array(seedSize),
            wire,
            evidence,
          ]) {
            const ptr = call("malloc", bytes.length);
            if (!ptr) throw Error("wasm-memory");
            args.push(ptr, bytes.length);
            new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
          }
          const ptr = call("draft_select", ...args);
          const size = call("draft_size");
          if (
            expected === null
              ? ptr !== 0 || size !== 0
              : !ptr ||
                !same(new Uint8Array(memory.buffer, ptr, size), new TextEncoder().encode(expected))
          )
            throw Error("raw selection refusal");
          if (call("draft_cancel") !== 0 || call("draft_size") !== 0)
            throw Error("unexpected token after refusal");
        } finally {
          for (const [i, ptr] of args.entries()) if (i % 2 === 0) free(ptr);
        }
      }
      const names = ["yes"];
      const input = selection(names);
      const opening = select(input);
      names[0] = "no";
      for (const bytes of Object.values(input)) if (bytes instanceof Uint8Array) bytes.fill(0);
      const selected = await opening;
      const expected = decode(data.review);
      if (
        !selected.ok ||
        !same(selected.tracker, expected.slice(4, 36)) ||
        !same(selected.signingInput, expected.slice(36))
      )
        throw Error("named review mismatch");
      const candidate = await selected.finish(refresh());
      if (!candidate.ok || !same(candidate.submission, decode(data.submission)))
        throw Error("named candidate mismatch");
      await rejects(selected.cancel(), "session.consumed");

      const other = selection(["no"]);
      crypto.getRandomValues(other.seed);
      const changed = await select(other);
      if (
        !changed.ok ||
        same(selected.tracker, changed.tracker) ||
        same(selected.signingInput, changed.signingInput)
      )
        throw Error("unchanged named review");
      const cancelling = changed.cancel();
      await rejects(changed.finish(refresh()), "session.consumed");
      await cancelling;
      await rejects(changed.finish(refresh()), "session.consumed");

      // Only the named choice differs in these two synthetic reviews.
      // Detach both caller-owned fields before sending either worker finish.
      const [yes, no] = await Promise.all([select(selection()), select(selection(["no"]))]);
      if (
        !yes.ok ||
        !no.ok ||
        same(yes.tracker, no.tracker) ||
        same(yes.signingInput, no.signingInput)
      )
        throw Error("named sessions not distinct");
      const sent = structuredClone(
        { tracker: yes.tracker, signingInput: yes.signingInput },
        { transfer: [yes.tracker.buffer, yes.signingInput.buffer] },
      );
      if (
        yes.tracker.byteLength ||
        yes.signingInput.byteLength ||
        !same(sent.tracker, expected.slice(4, 36)) ||
        !same(sent.signingInput, expected.slice(36))
      )
        throw Error("transferred review mismatch");
      // Both receive the original yes signature. Finish consumes each token
      // immediately, even while its worker is still checking that signature.
      const approved = yes.finish({ ...refresh(), evidence: decode(data.renewed) });
      const crossed = no.finish(refresh());
      await Promise.all([
        rejects(yes.cancel(), "session.consumed"),
        rejects(no.finish(refresh()), "session.consumed"),
      ]);
      const [signed, wrongChoice] = await Promise.all([approved, crossed]);
      if (
        !signed.ok ||
        !same(signed.submission, decode(data.submission)) ||
        wrongChoice.ok ||
        wrongChoice.error !== "ballot.signature"
      )
        throw Error("named review and finish mismatch");
      await rejects(yes.finish(refresh()), "session.consumed");
      await rejects(no.cancel(), "session.consumed");
      const stale = selection();
      stale.presentation[0] = (stale.presentation[0] ?? 0) ^ 1;
      const changedEvidence = decode(data.changedEvidence);
      const originalWorker = Worker;
      const active = new Set<Worker>();
      let starts = 0;
      globalThis.Worker = class extends originalWorker {
        constructor(url: URL | string, options?: WorkerOptions) {
          super(url, options);
          starts++;
          active.add(this);
        }
        override terminate() {
          active.delete(this);
          super.terminate();
        }
      };
      try {
        const wrongRows = [["other", ["yes", "unknown"]]] as const;
        for (const [supplied, reason] of [
          [{ ...stale, selections: [], evidence: changedEvidence }, "invalid-wire"],
          [{ ...stale, evidence: changedEvidence }, "ballot.replacement"],
          [{ ...stale, handle: new Uint8Array(32) }, "ballot.handle"],
          [{ ...stale, selections: wrongRows }, "ballot.state"],
          [stale, "ballot.state"],
          [{ ...selection(), selections: wrongRows }, "ballot.style"],
          [selection(["yes", "unknown"]), "ballot.overvote"],
          [selection(["yes", "no"]), "ballot.overvote"],
        ] as const) {
          const before = starts;
          const refused = await select(supplied);
          if (refused.ok || refused.error !== reason || "finish" in refused || "cancel" in refused)
            throw Error("wrong selection refusal");
          if (starts !== before + 1 || active.size) throw Error("selection worker leak");
        }
        const before = starts;
        await rejects(select(selection(["x".repeat(cap)])), "invalid-draft-input");
        await rejects(
          select({ ...stale, seed: new Uint8Array(31), selections: [] }),
          "invalid-draft-input",
        );
        if (starts !== before) throw Error("worker started on host refusal");
      } finally {
        globalThis.Worker = originalWorker;
        for (const worker of active) worker.terminate();
      }
      const ctrl = new AbortController();
      const preparing = PrivateDraft.beginSelection(binary, data.thread, selection(), {
        signal: ctrl.signal,
      });
      ctrl.abort();
      await rejects(preparing, "AbortError");
      const missing = await present({ ...presentationInput(), evidence: new Uint8Array(0) });
      if (missing.ok || missing.error !== "invalid-wire") throw Error("presentation refusal");
      await rejects(
        present({ ...presentationInput(), handle: new Uint8Array(31) }),
        "invalid-draft-input",
      );
      await rejects(
        present({ ...presentationInput(), credential: new Uint8Array(1048577) }),
        "invalid-draft-input",
      );
      for (const payload of [
        '{"version":3,"mode":"live"}',
        '{"version":1,"mode":"test"}',
        "{}",
        "not json",
      ]) {
        await rejects(
          PrivateDraft.presentDraft(
            binary,
            "onmessage=()=>postMessage({kind:'present',reply:new TextEncoder().encode(" +
              JSON.stringify(payload) +
              ")})",
            presentationInput(),
          ),
          "wasm-reply",
        );
      }
      const stop = new AbortController();
      const pending = PrivateDraft.presentDraft(binary, data.thread, presentationInput(), {
        signal: stop.signal,
      });
      stop.abort();
      await rejects(pending, "AbortError");
      // Browser automation cannot suspend a real tab portably. Override only
      // the visibility flag, dispatch on the actual event targets, and use
      // independent real workers for each stage. No sleeps or worker races.
      const original = Object.getOwnPropertyDescriptor(document, "hidden");
      let hidden = false;
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      try {
        hidden = true;
        await rejects(present(presentationInput()), "AbortError");
        await rejects(replay(update(decode(data.evidence))), "AbortError");
        await rejects(begin(fresh()), "AbortError");
        await rejects(select(selection()), "AbortError");
        hidden = false;
        for (const event of ["visibilitychange", "pagehide", "freeze"]) {
          const [idle, signing] = await Promise.all([review(), review()]);
          const interrupted = Promise.all([
            rejects(present(presentationInput()), "AbortError"),
            rejects(replay(update(decode(data.evidence))), "AbortError"),
            rejects(begin(fresh()), "AbortError"),
            rejects(select(selection()), "AbortError"),
            rejects(signing.finish(refresh()), "AbortError"),
          ]);
          hidden = event === "visibilitychange";
          const target = event === "pagehide" ? window : document;
          target.dispatchEvent(new Event(event));
          await interrupted;
          hidden = false;
          document.dispatchEvent(new Event("visibilitychange"));
          for (const expired of [idle, signing]) {
            await rejects(expired.finish(refresh()), "session.consumed");
            await rejects(expired.cancel(), "session.consumed");
          }
        }
      } finally {
        if (original) Object.defineProperty(document, "hidden", original);
        else Reflect.deleteProperty(document, "hidden");
      }
      // A worker can disappear during finish or cancel without sending an error event.
      // Simulate a completed review followed by silent termination. There
      // must be a deadline and no retry against the same session.
      for (const operation of ["finish", "cancel"]) {
        const dropped = await PrivateDraft.beginDraft(
          binary,
          `onmessage=({data})=>{
          if (data.kind !== 'begin') return self.close();
          const reply=Uint8Array.from(atob('${data.review}'),c=>c.charCodeAt(0));
          postMessage({kind:'begin',reply});
        }`,
          fresh(),
          { timeoutMs: 1500 },
        );
        if (!dropped.ok) throw Error("missing synthetic review");
        const last = operation === "finish" ? dropped.finish(refresh()) : dropped.cancel();
        await rejects(last, "wasm-timeout");
        await rejects(dropped.cancel(), "session.consumed");
        await rejects(dropped.finish(refresh()), "session.consumed");
      }
      // A fresh visible session still completes after all interruptions.
      const start = performance.now();
      const first = await review();
      document.dispatchEvent(new Event("visibilitychange"));
      const prepared = performance.now();
      const next = refresh();
      const done = first.finish(next);
      for (const bytes of Object.values(next)) bytes.fill(0);
      await rejects(first.finish(refresh()), "session.consumed");
      const actual = await done;
      const completed = performance.now();
      if (!actual.ok || !same(actual.submission, decode(data.submission)))
        throw Error("signed candidate mismatch");
      await rejects(first.cancel(), "session.consumed");
      const cancelled = await review();
      await cancelled.cancel();
      await rejects(cancelled.finish(refresh()), "session.consumed");
      const bad = refresh();
      bad.signature[0] = (bad.signature[0] ?? 0) ^ 1;
      for (const [change, reason] of [
        [{ evidence: decode(data.changedEvidence) }, "session.changed"],
        [{ evidence: Uint8Array.of(0) }, "invalid-wire"],
        [{ signature: bad.signature }, "ballot.signature"],
        // This is the transport limit. The fixture uses a hybrid credential,
        // so its narrower signing format must still be refused by Lean.
        [{ signature: new Uint8Array(4213) }, "ballot.signature"],
      ] as const) {
        const r = await review();
        const refused = await r.finish({ ...refresh(), ...change });
        if (refused.ok || refused.error !== reason) throw Error("wrong completion outcome");
        await rejects(r.finish(refresh()), "session.consumed");
      }
      const malformed = await review();
      await rejects(
        malformed.finish({ ...refresh(), code: new Uint8Array(31) }),
        "invalid-draft-input",
      );
      await rejects(malformed.finish(refresh()), "session.consumed");
      const malformedChoices = await begin({ ...fresh(), choices: Uint8Array.of(0) });
      if (malformedChoices.ok || malformedChoices.error !== "invalid-wire")
        throw Error("choice framing");
      await rejects(begin({ ...fresh(), seed: new Uint8Array(33) }), "invalid-draft-input");
      await rejects(begin({ ...fresh(), choices: new Uint8Array(163841) }), "invalid-draft-input");
      await rejects(
        begin({ ...fresh(), evidence: new Uint8Array(16777217) }),
        "invalid-draft-input",
      );
      const controller = new AbortController();
      const abort = PrivateDraft.beginDraft(binary, data.thread, fresh(), {
        signal: controller.signal,
      });
      controller.abort();
      await rejects(abort, "AbortError");
      await rejects(
        PrivateDraft.beginDraft(binary, "onmessage=()=>{}", fresh(), { timeoutMs: 20 }),
        "wasm-timeout",
      );
      await rejects(
        PrivateDraft.beginDraft(
          binary,
          "onmessage=()=>postMessage({kind:'begin',reply:new Uint8Array(37)})",
          fresh(),
        ),
        "wasm-reply",
      );
      return {
        reissued: [...changedKey.presentation],
        beginMs: Math.round(prepared - start),
        finishMs: Math.round(completed - prepared),
      };
    },
    {
      wasm,
      thread: await bundle("thread"),
      pin: b64(f.pin),
      code: b64(f.code),
      handle: b64(f.handle),
      credential: b64(f.credential),
      seed: b64(f.seed),
      choices: b64(f.choices),
      evidence: b64(f.evidence),
      signature: b64(f.signature),
      presentation: b64(f.presentation),
      staleSelection: b64(f.staleSelection),
      review: b64(f.review),
      submission: b64(f.submission),
      changedEvidence: b64(f.changedEvidence),
      renewed: b64(renewed),
      reissue: {
        pin: b64(reissue.pin),
        code: b64(reissue.code),
        handle: b64(reissue.handle),
        oldCredential: b64(reissue.oldCredential),
        newCredential: b64(reissue.newCredential),
        evidence: b64(reissue.evidence),
        nextEvidence: b64(reissue.nextEvidence),
      },
      quietHandle: b64(amendment.handle),
      quietCredential: b64(amendment.credential),
      before: b64(amendment.evidence),
      after: b64(amendment.next),
    },
  );
  // This key changed at the opening, before any ballot was recorded.
  assert.equal(readPresentation(Uint8Array.from(reissued)).ballot.revision, "1");
  assert(!unexpected, "unexpected browser activity");
  console.log(
    chosenEngine(),
    "private test presentation, named selection, review, signature, refresh, reissue, lifecycle and one-shot checks passed",
    result,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
  await browser.close();
}
