import type { Picked } from "./session.ts";
import { tallyLimit } from "../clients/typescript/tally-response.ts";
export function localFiles(maxBytes: number = tallyLimit): {
  pick: (file: File) => Picked;
  read: (ref: Picked, signal: AbortSignal, prefixBytes?: number) => Promise<Uint8Array>;
} {
  const files = new WeakMap<Picked, File>();
  let nextId = 0;
  function pick(file: File): Picked {
    const ref = { id: String(++nextId), name: file.name, size: file.size };
    files.set(ref, file);
    return ref;
  }

  const read = (ref: Picked, signal: AbortSignal, prefixBytes?: number): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const file = files.get(ref);
      if (!file || file.size !== ref.size || file.size > maxBytes) throw Error("invalid-file");
      if (
        prefixBytes !== undefined &&
        (!Number.isSafeInteger(prefixBytes) || prefixBytes < 0 || prefixBytes > file.size)
      )
        throw Error("invalid-file-prefix");
      const selected = prefixBytes === undefined ? file : file.slice(0, prefixBytes);
      const reader = new FileReader();
      const cancel = () => reader.abort();
      reader.onloadend = () => {
        signal.removeEventListener("abort", cancel);
        const bytes = reader.result;
        if (signal.aborted) reject(new DOMException("Cancelled", "AbortError"));
        else if (bytes instanceof ArrayBuffer && bytes.byteLength === selected.size)
          resolve(new Uint8Array(bytes));
        else reject(reader.error ?? Error("file-read"));
      };
      reader.readAsArrayBuffer(selected);
      signal.addEventListener("abort", cancel, { once: true });
    });

  return { pick, read };
}
