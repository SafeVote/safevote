import type { Draft } from "../../protocol.ts";

function identity(value: object | undefined): WeakSet<object> {
  return new WeakSet(value ? [value] : []);
}

/** History needs an identity check, not a strong reference to an unlocked
 * credential, a set of marks or a discarded draft. */
export function sameInstance(read: () => object | undefined): () => boolean {
  const previous = identity(read());
  return () => {
    const current = read();
    return current !== undefined && previous.has(current);
  };
}

/** Drop the nonce references, including those in any retained rows. This
 * cannot guarantee erasure of immutable bigint values from the JS heap. */
export function discardDraft(draft: Draft | undefined): undefined {
  if (draft) {
    for (const row of draft.openings) row.fill(0n);
    draft.openings.length = 0;
  }
  return undefined;
}
