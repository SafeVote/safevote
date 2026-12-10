// Browser-only controller for the fixed offline test. No host files or network.
import type { draftFixture } from "../tests/draft-fixture.ts";
import { onBackground } from "./draft-lifecycle.ts";
import { beginDraft, presentDraft } from "./draft-worker.ts";

export type Sample = Record<
  Exclude<
    keyof ReturnType<typeof draftFixture>,
    "changedEvidence" | "selection" | "staleSelection"
  >,
  string
> & {
  wasmSha256: string;
  wasm: string;
  thread: string;
};

function field(source: unknown, key: string): unknown {
  if (!source || typeof source !== "object") throw Error("object");
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}
function label(source: unknown, key: string) {
  const value = field(source, key);
  if (typeof value !== "string") throw Error("label");
  return value;
}
function text(tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}
export function install(data: Sample): void {
  const run = document.querySelector<HTMLButtonElement>("#run");
  const cancel = document.querySelector<HTMLButtonElement>("#cancel");
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  const ballot = document.querySelector<HTMLElement>("#ballot");
  const presentTime = document.querySelector("#present-time");
  const beginTime = document.querySelector("#begin-time");
  const finishTime = document.querySelector("#finish-time");
  if (!run || !cancel || !status || !result || !ballot || !presentTime || !beginTime || !finishTime)
    throw Error("missing-controls");
  const decode = (key: keyof Sample) => Uint8Array.from(atob(data[key]), (ch) => ch.charCodeAt(0));
  const moduleBytes = decode("wasm");
  const review = decode("review");
  const expected = decode("submission");
  const matches = (actual: Uint8Array, reference: Uint8Array = expected) =>
    actual.length === reference.length && actual.every((b, i) => b === reference[i]);
  const show = (state: string, message: string) => {
    status.dataset["state"] = state;
    status.textContent = message;
  };
  function clearDisplay() {
    ballot?.replaceChildren();
    ballot?.setAttribute("hidden", "");
    for (const timer of [presentTime, beginTime, finishTime]) {
      if (timer) timer.textContent = "—";
    }
  }
  // Only the built-in sample is accepted. Read the human-facing labels
  // from Lean's reply after comparing every byte with the independent vector.
  function display(bytes: Uint8Array) {
    if (!ballot || !matches(bytes, decode("presentation"))) throw Error("presentation");
    const view: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const fragment = document.createDocumentFragment();
    fragment.append(text("span", "Sample ballot"), text("h2", label(view, "title")));
    const contests = field(view, "contests");
    if (!Array.isArray(contests)) throw Error("contests");
    for (const contest of contests) {
      fragment.append(
        text("h3", label(contest, "title")),
        text("p", "Choose up to " + label(contest, "votesAllowed")),
      );
      const options = field(contest, "options");
      if (!Array.isArray(options)) throw Error("options");
      const list = document.createElement("ul");
      for (const option of options) list.append(text("li", label(option, "title")));
      fragment.append(list);
    }
    ballot.replaceChildren(fragment);
    ballot.hidden = false;
  }
  let active: AbortController | undefined;
  async function trial() {
    if (active || !run || !cancel || !result || !presentTime || !beginTime || !finishTime) return;
    const controller = new AbortController();
    active = controller;
    run.disabled = true;
    cancel.disabled = false;
    result.textContent = "";
    clearDisplay();
    show("presenting", "Checking which ballot belongs to this test voter…");
    const input = {
      pin: decode("pin"),
      code: decode("code"),
      handle: decode("handle"),
      credential: decode("credential"),
      evidence: decode("evidence"),
    };
    const signature = decode("signature");
    try {
      const options = { signal: controller.signal, timeoutMs: 600000 };
      const reading = performance.now();
      const shown = await presentDraft(moduleBytes, data.thread, input, options);
      if (!shown.ok) throw Error("presentation");
      display(shown.presentation);
      const presentMs = Math.round(performance.now() - reading);
      presentTime.textContent = (presentMs / 1000).toFixed(2) + " s";
      show("preparing", "Preparing the built-in test choices…");
      const request = { ...input, seed: decode("seed"), choices: decode("choices") };
      const start = performance.now();
      const candidate = await beginDraft(moduleBytes, data.thread, request, options);
      const midpoint = performance.now();
      if (
        !candidate.ok ||
        !matches(candidate.tracker, review.subarray(4, 36)) ||
        !matches(candidate.signingInput, review.subarray(36))
      )
        throw Error("review");
      const beginMs = Math.round(midpoint - start);
      beginTime.textContent = (beginMs / 1000).toFixed(2) + " s";
      show("finishing", "Checking the test signature and the completed ballot…");
      const finish = performance.now();
      const completed = await candidate.finish({
        pin: input.pin,
        code: input.code,
        evidence: input.evidence,
        signature,
      });
      const finishMs = Math.round(performance.now() - finish);
      if (!completed.ok || !matches(completed.submission)) throw Error("completion");
      finishTime.textContent = (finishMs / 1000).toFixed(2) + " s";
      result.textContent = JSON.stringify(
        {
          fixture: "synthetic-draft",
          wasmSha256: data.wasmSha256,
          presentMs,
          beginMs,
          finishMs,
          matched: true,
        },
        null,
        2,
      );
      show(
        "passed",
        "Passed. The ballot display, signing bytes, tracker and completed ballot all match.",
      );
    } catch {
      clearDisplay();
      if (controller.signal.aborted) show("cancelled", "Cancelled. Run again for a fresh test.");
      else
        show(
          "failed",
          "Test incomplete. Check that this browser supports local WebAssembly workers and retry.",
        );
    } finally {
      controller.abort();
      active = undefined;
      run.disabled = false;
      cancel.disabled = true;
    }
  }
  run.addEventListener("click", () => void trial());
  cancel.addEventListener("click", () => active?.abort());
  onBackground(() => {
    // Clear synchronously, including on a page preserved in the back/forward cache.
    active?.abort();
    clearDisplay();
    result.textContent = "";
    show("ready", "Test cleared. Run again for a fresh test.");
  });
  show("ready", "Ready to test this device.");
  run.disabled = false;
}
