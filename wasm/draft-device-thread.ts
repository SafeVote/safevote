// Only the single-build phone benchmark bundles this entry point. Keep the
// draft worker's existing job handling, cleanup and transfer of its reply.
export { disposeDraft, runDraftJob } from "./draft-thread.ts";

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
