// Developer-only. Build with make wasm-compare, then run e.g.
// SV_ENGINE=webkit node ui/compare/benchmark.ts 3
// Time the real offline page with its built-in synthetic test fixtures. No
// caller paths, packet bytes, pins, roots, labels or signatures in the output.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { amendedTallyFixture } from "../../tests/amended-tally-fixture.ts";
import { chosenEngine, launchBrowser, type Page } from "../../tests/browser.ts";
import { districtsFixture } from "../../tests/districts-fixture.ts";

// Prefix the test page's worker only. Wasm linear memory cannot shrink, so
// the completed call's final buffer size is its high-water mark. This does
// not include packet copies, JS heaps, browser or process resident memory.
function observe(): void {
  const post: (message: object) => void = self.postMessage.bind(self);
  const instantiate = WebAssembly.instantiate;
  let memory: WebAssembly.Memory | undefined;
  Object.defineProperty(WebAssembly, "instantiate", {
    value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);
      const linear = instance.exports["memory"];
      if (!(linear instanceof WebAssembly.Memory)) throw Error("missing-memory");
      memory = linear;
      return instance;
    },
  });
  // The first message initializes Lean. The second delivers the paired
  // evidence. A separate event lets the page cancel at that boundary.
  let received = 0;
  self.addEventListener("message", () => {
    if (++received === 2) post({ paired: true });
  });
  Object.defineProperty(self, "postMessage", {
    value: (reply: object) => post({ ...reply, linearBytes: memory?.buffer.byteLength ?? 0 }),
  });
}

async function measure(page: Page, cancel: boolean) {
  return page.evaluate(
    async ({ observer, interrupt }) => {
      const submit = document.querySelector('[data-testid="compare"]');
      const status = document.querySelector('[data-testid="status"]');
      if (!(submit instanceof HTMLButtonElement) || submit.disabled || !status)
        throw Error("not-ready");
      const original = globalThis.Worker;
      const create = URL.createObjectURL.bind(URL);
      const now = performance.now.bind(performance);
      let started = 0;
      let ready = 0;
      let dispatched = 0;
      let stopped = 0;
      let initialBytes = 0;
      let finalBytes = 0;
      let created = 0;
      let terminated = 0;
      URL.createObjectURL = (blob) =>
        blob instanceof Blob && blob.type === "text/javascript"
          ? create(new Blob(["(", observer, ")();\n", blob], { type: blob.type }))
          : create(blob);
      globalThis.Worker = class extends original {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          created++;
          this.addEventListener(
            "message",
            (event: MessageEvent<{ paired?: boolean; linearBytes?: number }>) => {
              if (event.data?.paired) {
                // Keep the probe event out of the verifier's strict reply channel.
                event.stopImmediatePropagation();
                dispatched = now();
                if (interrupt)
                  document.querySelector<HTMLButtonElement>('[data-testid="cancel"]')?.click();
              } else if (!ready) {
                ready = now();
                initialBytes = event.data?.linearBytes ?? 0;
              } else {
                finalBytes = event.data?.linearBytes ?? 0;
              }
            },
          );
        }
        override terminate(): void {
          super.terminate();
          stopped = now();
          terminated++;
        }
      };
      let timer = 0;
      let watch: MutationObserver | undefined;
      try {
        const finished = await new Promise<number>((resolve, reject) => {
          // Leave the page's own per-request timeout intact. Bound the
          // harness separately in case the UI never reaches a terminal state.
          timer = window.setTimeout(() => reject(Error("benchmark-timeout")), 1_230_000);
          watch = new MutationObserver(() => {
            if (status.getAttribute("data-state") !== "running") resolve(now());
          });
          watch.observe(status, { attributes: true, attributeFilter: ["data-state"] });
          started = now();
          submit.click();
          if (status.getAttribute("data-state") !== "running") reject(Error("not-running"));
        });
        const result = status.getAttribute("data-state");
        const hasResult = Boolean(document.querySelector('[data-testid="result"]'));
        if (
          result !== (interrupt ? "idle" : "agreed") ||
          hasResult === interrupt ||
          !ready ||
          !dispatched ||
          !initialBytes ||
          stopped < dispatched ||
          created !== 1 ||
          terminated !== 1 ||
          (interrupt ? finalBytes !== 0 : finalBytes < initialBytes)
        )
          throw Error("unexpected-comparison");
        const ms = (end: number, begin = started) => Math.round((end - begin) * 10) / 10;
        return {
          outcome: interrupt ? "cancelled" : "agreed",
          elapsedMs: ms(finished),
          clickToReadyMs: ms(ready),
          clickToPairMs: ms(dispatched),
          cancelToIdleMs: interrupt ? ms(finished, dispatched) : null,
          cancelToTerminateCallMs: interrupt ? ms(stopped, dispatched) : null,
          initialLinearBytes: initialBytes,
          peakLinearBytes: interrupt ? null : finalBytes,
          terminated,
        };
      } finally {
        watch?.disconnect();
        clearTimeout(timer);
        globalThis.Worker = original;
        URL.createObjectURL = create;
      }
    },
    { observer: observe.toString(), interrupt: cancel },
  );
}

async function run(trials: number) {
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const context = await browser.newContext({ offline: true });
    const url = pathToFileURL("build/wasm/compare.html").href;
    let unexpected = false;
    context.on("request", (request) => {
      if (request.url() !== url && !request.url().startsWith("blob:")) unexpected = true;
    });
    const page = await context.newPage();
    page.on("websocket", () => {
      unexpected = true;
    });
    page.on("pageerror", () => {
      unexpected = true;
    });
    const ordinary = districtsFixture();
    const amended = amendedTallyFixture();
    const cases = [
      ["SVT1", ordinary, ordinary.freshWitness],
      ["SVX1", amended, amended.valid],
    ] as const;
    for (let trial = 1; trial <= trials; trial++) {
      for (const [format, fixture, second] of trial % 2 ? cases : cases.toReversed()) {
        await page.goto(url);
        await page.getByTestId("mode").selectOption("test");
        await page.getByTestId("format").selectOption(format);
        await page.getByTestId("pin").fill(fixture.pin);
        await page.getByTestId("code").fill(fixture.election);
        for (const [side, buffer] of [
          ["left", fixture.valid],
          ["right", second],
        ] as const) {
          await page
            .getByTestId(side)
            .setInputFiles({ name: side + ".bin", mimeType: "application/octet-stream", buffer });
        }
        const cancelled = await measure(page, true);
        const retry = await measure(page, false);
        assert(!unexpected);
        console.log(
          JSON.stringify({
            engine: chosenEngine(),
            version: browser.version(),
            format,
            trial,
            cancelled,
            retry,
          }),
        );
      }
    }
  } finally {
    await browser.close();
  }
}

const count = process.argv[2] ?? "1";
assert(
  process.argv.length <= 3 && /^[1-8]$/.test(count),
  "usage: node ui/compare/benchmark.ts [1-8]",
);
try {
  await run(Number(count));
} catch {
  console.error(
    "Comparison benchmark failed. Build the offline page and install the test browser first.",
  );
  process.exitCode = 1;
}
