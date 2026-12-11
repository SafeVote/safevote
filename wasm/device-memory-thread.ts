// Offline device pages only. Add byte counts to the existing reply envelope
// without changing the operation result or its transfer list.
const instantiate = WebAssembly.instantiate;
const post = globalThis.postMessage.bind(globalThis);
let memory: WebAssembly.Memory | undefined;
let initial = 0;

Object.defineProperty(WebAssembly, "instantiate", {
  value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
    const instance = await instantiate(module, imports);
    const exported = instance.exports["memory"];
    if (!(exported instanceof WebAssembly.Memory)) throw Error("missing-memory");
    memory = exported;
    initial = memory.buffer.byteLength;
    return instance;
  },
});

// Memory can grow during an operation or cleanup. Reacquire its buffer
// after the job, even when the worker has already cleared its contents.
Object.defineProperty(globalThis, "postMessage", {
  value: (reply: object | null, options?: StructuredSerializeOptions) =>
    post(reply && { ...reply, initial, linear: memory?.buffer.byteLength }, options),
});
