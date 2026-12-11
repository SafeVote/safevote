// One volatile fingerprint per host module, shared across review workers.
// Assign in draw order so overlapping preparations compare adjacent draws
// even if WebCrypto finishes their hashes in a different order.
import { onBackground } from "../../wasm/draft-lifecycle.ts";

let previous: Promise<ArrayBuffer | undefined> = Promise.resolve(undefined);

/** The bridge must snapshot the seed synchronously when posting a draft. */
export async function withDraftSeed<T>(
  signal: AbortSignal | undefined,
  post: (seed: Uint8Array) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  if (typeof document !== "undefined" && document.hidden)
    throw new DOMException("Cancelled", "AbortError");
  const seed = new Uint8Array(32);
  let cancelled = false;
  function cancel() {
    cancelled = true;
    seed.fill(0);
  }
  // Protect the interval before the worker installs its own listeners.
  const off = typeof document === "undefined" ? undefined : onBackground(cancel);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (crypto.getRandomValues(seed) !== seed) throw Error("draft-entropy");
    const prior = previous;
    const current = crypto.subtle.digest("SHA-256", seed);
    // A failed hash cannot authorize a draft or erase the last comparison.
    previous = current.catch(() => prior);
    const [digest, last] = await Promise.all([current, prior]);
    if (cancelled) throw new DOMException("Cancelled", "AbortError");
    if (last) {
      const a = new Uint8Array(digest);
      const b = new Uint8Array(last);
      let difference = 0;
      for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
      if (difference === 0) throw Error("draft-entropy");
    }
    return post(seed);
  } finally {
    seed.fill(0);
    off?.();
    signal?.removeEventListener("abort", cancel);
  }
}
