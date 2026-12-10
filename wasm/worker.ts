// This entire function runs in a fresh dedicated worker. Its source is embedded
// by client.ts, so it must stay self-contained even in an offline HTML bundle.
export type Job = {
  wasm: Uint8Array<ArrayBuffer>;
  operation:
    | { kind: "recount"; pin: string; withReceipt: boolean }
    | { kind: "seal" | "check-body" | "challenge"; input: Uint8Array<ArrayBuffer> };
};

export type Reply = { next: true } | { result: string } | { error: string };

type Reactor = {
  memory: WebAssembly.Memory;
  _initialize(this: void): void;
  start(this: void): number;
  malloc(this: void, size: number): number;
  free(this: void, address: number): void;
  stream_start(this: void, pin: number, receipt: number): number;
  stream_feed(this: void, address: number, size: number): number;
  stream_finish(this: void): number;
  seal(this: void, address: number, size: number): number;
  check_body(this: void, address: number, size: number): number;
  challenge(this: void, address: number, size: number): number;
};

export function runWorker(): void {
  const ebadf = 8;
  const badDescriptor = (): number => ebadf;
  const required = [
    "_initialize",
    "start",
    "malloc",
    "free",
    "stream_start",
    "stream_feed",
    "stream_finish",
    "seal",
    "check_body",
    "challenge",
  ];
  function isReactor(exports: WebAssembly.Exports): exports is WebAssembly.Exports & Reactor {
    return (
      exports["memory"] instanceof WebAssembly.Memory &&
      required.every((key) => typeof exports[key] === "function")
    );
  }
  async function run({ wasm, operation }: Job): Promise<string> {
    const module = await WebAssembly.compile(wasm);

    // The reactor has an empty environment and no open files or directories.

    const wasi = {
      environ_get: () => 0,
      environ_sizes_get: (count: number, size: number) => {
        const view = new DataView(memory.buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      random_get: (address: number, length: number) => {
        crypto.getRandomValues(new Uint8Array(memory.buffer, address, length));
        return 0;
      },
      clock_time_get: () => 52, // WASI ENOSYS
      fd_close: badDescriptor,
      fd_fdstat_get: badDescriptor,
      fd_prestat_get: badDescriptor,
      fd_prestat_dir_name: badDescriptor,
      fd_read: badDescriptor,
      fd_seek: badDescriptor,
      fd_write: badDescriptor,
      proc_exit: () => {
        throw Error("wasm-exit");
      },
    };
    for (const request of WebAssembly.Module.imports(module))
      if (
        request.module !== "wasi_snapshot_preview1" ||
        request.kind !== "function" ||
        !Object.hasOwn(wasi, request.name)
      )
        throw Error("wasm-import");
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
    if (!isReactor(instance.exports)) throw Error("wasm-abi");
    const {
      memory,
      _initialize,
      start,
      malloc,
      free,
      stream_start,
      stream_feed,
      stream_finish,
      seal,
      check_body,
      challenge,
    } = instance.exports;
    _initialize();
    if (start() !== 1) throw Error("wasm-init");

    // malloc and each Lean call can grow memory and invalidate every prior view.
    const put = (bytes: Uint8Array): number => {
      const address: unknown = malloc(Math.max(1, bytes.length));
      if (typeof address !== "number" || address <= 0) throw Error("wasm-allocation");
      new Uint8Array(memory.buffer, address, bytes.length).set(bytes);
      return address;
    };
    const read = (answer: number): string => {
      if (typeof answer !== "number" || answer <= 0) throw Error("wasm-result");
      const bytes = new Uint8Array(memory.buffer);
      const end = bytes.indexOf(0, answer);
      if (end <= answer) throw Error("wasm-result");
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(answer, end));
    };
    const invoke = (bytes: Uint8Array, fn: (address: number, size: number) => number): number => {
      const address = put(bytes);
      try {
        return fn(address, bytes.length);
      } finally {
        new Uint8Array(memory.buffer, address, bytes.length).fill(0);
        free(address);
        bytes.fill(0);
      }
    };
    if (operation.kind !== "recount") {
      const local = { seal, "check-body": check_body, challenge };
      return read(invoke(operation.input, local[operation.kind]));
    }
    const pin = new TextEncoder().encode(operation.pin + "\0");
    const problem = invoke(pin, (address) => stream_start(address, operation.withReceipt ? 1 : 0));
    if (problem !== 0) return read(problem);
    // Ask for more only after the current chunk was consumed and released.
    for (;;) {
      const chunk = await new Promise<Uint8Array | null>((resolve) => {
        self.addEventListener(
          "message",
          (event: MessageEvent<Uint8Array | null>) => resolve(event.data),
          { once: true },
        );
        reply({ next: true });
      });
      if (chunk === null) return read(stream_finish());
      if (chunk.length > 65536) throw Error("request-limit");
      const error = invoke(chunk, stream_feed);
      if (error !== 0) return read(error);
    }
  }

  // A dedicated worker replies to its creator. There is no target origin.
  const reply: (message: Reply) => void = self.postMessage.bind(self);
  self.addEventListener(
    "message",
    (event: MessageEvent<Job>) => {
      const job = event.data;
      void run(job)
        .finally(() => {
          if (job.operation.kind !== "recount") job.operation.input.fill(0);
        })
        .then(
          (result) => reply({ result }),
          (error: unknown) =>
            reply({ error: error instanceof Error ? error.message : "wasm-failure" }),
        );
    },
    { once: true },
  );
}
