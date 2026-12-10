// Synthetic benchmark pages only. Both functions are embedded via toString().
import type { Job } from "./worker.ts";

// Prefix only the test page's Blob worker. Preserve the original worker
// program and pull protocol. Mark receipt of one busy chunk in the last trial.
export function observe(target?: number): void {
  const post: (message: object) => void = self.postMessage.bind(self);
  let kind: string | undefined;
  if (target === undefined)
    self.addEventListener(
      "message",
      (event: MessageEvent<Job>) => {
        kind = event.data.operation.kind;
      },
      { once: true },
    );
  else post({ boot: true });
  let received = 0;
  if (target)
    self.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (event.data instanceof Uint8Array && ++received === target) post({ busy: true });
    });
  const instantiate = WebAssembly.instantiate;
  let linear: WebAssembly.Memory | undefined;
  Object.defineProperty(WebAssembly, "instantiate", {
    value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);
      const memory = instance.exports["memory"];
      if (!(memory instanceof WebAssembly.Memory)) throw Error("missing linear memory");
      if (linear) throw Error("unexpected second reactor");
      linear = memory;
      return instance;
    },
  });
  Object.defineProperty(self, "postMessage", {
    value: (message: object) =>
      post({ ...message, ...(kind ? { kind } : {}), linearBytes: linear?.buffer.byteLength ?? 0 }),
  });
}

// Each operation owns a new reactor. Wasm linear memory can grow but cannot
// shrink, so its capacity on the final reply includes any earlier growth.
// This does not measure live allocations, JS memory or process RSS.
export async function withSealMemory<T>(
  run: () => Promise<T>,
  observerSource: string,
): Promise<T & { sealPeakLinearBytes: number; checkPeakLinearBytes: number }> {
  const descriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  if (!descriptor) throw Error("missing worker URL support");
  const create = URL.createObjectURL.bind(URL);
  const OriginalWorker = Worker;
  const samples: number[] = [];
  try {
    URL.createObjectURL = (blob) =>
      create(
        blob instanceof Blob && blob.type === "text/javascript"
          ? new Blob(["(", observerSource, ")();\n", blob], { type: blob.type })
          : blob,
      );
    globalThis.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          "message",
          (event: MessageEvent<{ kind: string; linearBytes: number }>) => {
            const { kind, linearBytes } = event.data;
            const expected = samples.length === 0 ? "seal" : "check-body";
            samples.push(kind === expected ? linearBytes : 0);
          },
        );
      }
    };
    const report = await run();
    const [sealPeakLinearBytes, checkPeakLinearBytes] = samples;
    if (
      samples.length !== 2 ||
      !sealPeakLinearBytes ||
      !checkPeakLinearBytes ||
      !samples.every((n) => Number.isSafeInteger(n) && n > 0 && n % 65536 === 0)
    )
      throw Error("incomplete worker observations");
    return { ...report, sealPeakLinearBytes, checkPeakLinearBytes };
  } finally {
    globalThis.Worker = OriginalWorker;
    Object.defineProperty(URL, "createObjectURL", descriptor);
  }
}
