// Browser-only controller for the fixed offline test. No host files or network.
import type { draftFixture } from "../tests/draft-fixture.ts";
import { draftMemory, type LinearBytes } from "./draft-device-memory.ts";
import { onBackground } from "./draft-lifecycle.ts";
import { runPairs, type Timing } from "./draft-pairs.ts";
import { beginDraft, presentDraft, type DraftSource } from "./draft-worker.ts";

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
  pair?: { portable: string; portableSha256: string; fixtureSha256: string };
};

function field(source: unknown, key: string): unknown {
  if (!source || typeof source !== "object") throw Error("object");
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}
function readLabel(source: unknown, key: string) {
  const value = field(source, key);
  if (typeof value !== "string") throw Error("label");
  return value;
}
function text(tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}
function binary(base64: string) {
  const source = atob(base64);
  const bytes = new Uint8Array(source.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = source.charCodeAt(i);
  return bytes;
}

function renderMedians(
  table: HTMLTableElement,
  medians: Awaited<ReturnType<typeof runPairs>>["medians"],
) {
  const body = document.createElement("tbody");
  for (const [key, title] of [
    ["presentMs", "Display"],
    ["beginMs", "Prepare"],
    ["finishMs", "Finish"],
    ["totalMs", "Total"],
  ] as const) {
    const row = body.insertRow();
    const label = text("th", title);
    label.setAttribute("scope", "row");
    row.append(
      label,
      text("td", seconds(medians.portable[key])),
      text("td", seconds(medians.hacl[key])),
    );
  }
  table.querySelector("tbody")?.replaceWith(body);
  table.hidden = false;
}
const seconds = (ms: number) => (ms / 1000).toFixed(2) + " s";

function spread(timings: Timing[], phase: keyof Timing) {
  const values = timings.map((t) => t[phase]);
  values.sort((a, b) => a - b);
  const [min, median, max] = values;
  if (min === undefined || median === undefined || max === undefined) throw Error("incomplete");
  return { min, median, max };
}

export function install(data: Sample): void {
  const select = document.querySelector<HTMLButtonElement>("#select-report");
  const table = document.querySelector("table");
  const timers = document.querySelector("section");
  const run = document.querySelector<HTMLButtonElement>("#run");
  const repeat = document.querySelector<HTMLButtonElement>("#repeat");
  const cancel = document.querySelector<HTMLButtonElement>("#cancel");
  const status = document.querySelector("output");
  const result = document.querySelector("pre");
  const ballot = document.querySelector<HTMLElement>("#ballot");
  const presentTime = document.querySelector("#present-time");
  const beginTime = document.querySelector("#begin-time");
  const finishTime = document.querySelector("#finish-time");
  if (
    (data.pair && (!timers || !table || !select)) ||
    !run ||
    !repeat ||
    !cancel ||
    !status ||
    !result ||
    !ballot ||
    !presentTime ||
    !beginTime ||
    !finishTime
  )
    throw Error("missing-controls");
  const decode = (key: Exclude<keyof Sample, "pair">) => binary(data[key]);
  const installed = decode("wasm");
  const portable = data.pair && binary(data.pair.portable);
  const review = decode("review");
  const expected = decode("submission");
  const matches = (actual: Uint8Array, reference: Uint8Array = expected) =>
    actual.length === reference.length && actual.every((b, i) => b === reference[i]);
  const show = (state: string, message: string) => {
    status.dataset["state"] = state;
    status.textContent = message;
  };
  function clearDisplay() {
    if (select) select.hidden = true;
    if (timers) timers.hidden = false;
    if (table) {
      table.hidden = true;
      table.querySelector("tbody")?.replaceChildren();
    }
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
    fragment.append(text("span", "Sample ballot"), text("h2", readLabel(view, "title")));
    const contests = field(view, "contests");
    if (!Array.isArray(contests)) throw Error("contests");
    for (const contest of contests) {
      fragment.append(
        text("h3", readLabel(contest, "title")),
        text("p", "Choose up to " + readLabel(contest, "votesAllowed")),
      );
      const options = field(contest, "options");
      if (!Array.isArray(options)) throw Error("options");
      const list = document.createElement("ul");
      for (const option of options) list.append(text("li", readLabel(option, "title")));
      fragment.append(list);
    }
    ballot.replaceChildren(fragment);
    ballot.hidden = false;
  }
  let active: AbortController | undefined;
  async function measure(
    controller: AbortController,
    progress: string,
    moduleBytes: Uint8Array<ArrayBuffer>,
    source: DraftSource = data.thread,
  ): Promise<Timing> {
    if (!presentTime || !beginTime || !finishTime) throw Error("missing-controls");
    clearDisplay();
    show("presenting", progress + "Checking which ballot belongs to this test voter…");
    const input = {
      pin: decode("pin"),
      code: decode("code"),
      handle: decode("handle"),
      credential: decode("credential"),
      evidence: decode("evidence"),
    };
    const signature = decode("signature");
    const options = { signal: controller.signal, timeoutMs: 600000 };
    const reading = performance.now();
    const shown = await presentDraft(moduleBytes, source, input, options);
    controller.signal.throwIfAborted();
    if (!shown.ok) throw Error("presentation");
    display(shown.presentation);
    const presentMs = Math.round(performance.now() - reading);
    presentTime.textContent = seconds(presentMs);
    show("preparing", progress + "Preparing the built-in test choices…");
    const request = { ...input, seed: decode("seed"), choices: decode("choices") };
    const start = performance.now();
    const candidate = await beginDraft(moduleBytes, source, request, options);
    const midpoint = performance.now();
    controller.signal.throwIfAborted();
    if (
      !candidate.ok ||
      !matches(candidate.tracker, review.subarray(4, 36)) ||
      !matches(candidate.signingInput, review.subarray(36))
    )
      throw Error("review");
    const beginMs = Math.round(midpoint - start);
    beginTime.textContent = seconds(beginMs);
    show("finishing", progress + "Checking the test signature and the completed ballot…");
    const finish = performance.now();
    const completed = await candidate.finish({
      pin: input.pin,
      code: input.code,
      evidence: input.evidence,
      signature,
    });
    const finishMs = Math.round(performance.now() - finish);
    controller.signal.throwIfAborted();
    if (!completed.ok || !matches(completed.submission)) throw Error("completion");
    return { presentMs, beginMs, finishMs, totalMs: Math.round(performance.now() - reading) };
  }
  async function trial(count: 1 | 3) {
    if (
      active ||
      !run ||
      !repeat ||
      !cancel ||
      !result ||
      !presentTime ||
      !beginTime ||
      !finishTime
    )
      return;
    const controller = new AbortController();
    active = controller;
    run.disabled = true;
    repeat.disabled = true;
    cancel.disabled = false;
    result.textContent = "";
    const linearBytes: LinearBytes[] = [];
    const common = {
      fixture: "synthetic-draft",
      wasmSha256: data.wasmSha256,
      matched: true,
      linearBytes,
    };
    async function installedTrial(progress: string) {
      const memory = draftMemory(data.thread, controller);
      const time = await measure(controller, progress, installed, memory.open);
      linearBytes.push(memory.report());
      return time;
    }
    try {
      // Timings belong to this click only. Each measurement repeats all
      // three independent byte comparisons and opens fresh workers.
      if (data.pair && portable && table && timers && select) {
        const pairs = count === 1 ? 2 : 4;
        const report = await runPairs(
          pairs,
          {
            portableSha256: data.pair.portableSha256,
            haclSha256: data.wasmSha256,
            fixtureSha256: data.pair.fixtureSha256,
          },
          navigator.userAgent,
          controller.signal,
          (backend, i) => {
            const label = backend === "portable" ? "Portable" : "HACL*";
            const prefix = `Test ${i + 1} of ${pairs * 2} · ${label}. `;
            return measure(controller, prefix, backend === "portable" ? portable : installed);
          },
        );
        controller.signal.throwIfAborted();
        result.textContent = JSON.stringify(report, null, 2);
        timers.hidden = true;
        renderMedians(table, report.medians);
        select.hidden = false;
        show(
          "passed",
          `All ${pairs} pairs matched the signed sample. Open Test details for the full report.`,
        );
      } else if (count === 1) {
        const { presentMs, beginMs, finishMs } = await installedTrial("");
        controller.signal.throwIfAborted();
        finishTime.textContent = seconds(finishMs);
        result.textContent = JSON.stringify({ ...common, presentMs, beginMs, finishMs }, null, 2);
        show(
          "passed",
          "Passed. The ballot display, signing bytes, tracker and completed ballot all match.",
        );
      } else {
        const timings: Timing[] = [];
        for (let i = 1; i <= count; i++) {
          const measured = await installedTrial("Test " + i + " of " + count + ". ");
          controller.signal.throwIfAborted();
          timings.push(measured);
        }
        const presentMs = spread(timings, "presentMs");
        const beginMs = spread(timings, "beginMs");
        const finishMs = spread(timings, "finishMs");
        const totalMs = spread(timings, "totalMs");
        presentTime.textContent = seconds(presentMs.median);
        beginTime.textContent = seconds(beginMs.median);
        finishTime.textContent = seconds(finishMs.median);
        result.textContent = JSON.stringify(
          { ...common, trials: count, presentMs, beginMs, finishMs, totalMs },
          null,
          2,
        );
        show(
          "passed",
          "All 3 tests passed. Median total time was " +
            seconds(totalMs.median) +
            ". Each step shows its median time.",
        );
      }
    } catch {
      result.textContent = "";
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
      repeat.disabled = false;
      cancel.disabled = true;
    }
  }
  select?.addEventListener("click", () => {
    result.focus();
    window.getSelection()?.selectAllChildren(result);
  });
  run.addEventListener("click", () => void trial(1));
  repeat.addEventListener("click", () => void trial(3));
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
  repeat.disabled = false;
}
