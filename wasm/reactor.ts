// Empty WASI environment for the two isolated format 2 reactors. The caller
// checks its exact ABI before calling _initialize and start.
export async function instantiate(binary: Uint8Array<ArrayBuffer>): Promise<WebAssembly.Exports> {
  const module = await WebAssembly.compile(binary);
  const ebadf = 8;
  const badDescriptor = (): number => ebadf;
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
    clock_time_get: () => 52,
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
  for (const request of WebAssembly.Module.imports(module)) {
    if (
      request.module !== "wasi_snapshot_preview1" ||
      request.kind !== "function" ||
      !Object.hasOwn(wasi, request.name)
    )
      throw Error("wasm-import");
  }
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
  const exported = instance.exports["memory"];
  if (!(exported instanceof WebAssembly.Memory)) throw Error("wasm-abi");
  const memory = exported;
  return instance.exports;
}
