import type { BoxProtocol, Draft, Election } from "../../protocol.ts";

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

// CastBody is entirely nested arrays and strings. A shallow freeze would
// leave individual selections, proofs and ciphertexts mutable during review.
function freezeBody(value: unknown): void {
  if (typeof value === "string") return;
  if (!Array.isArray(value)) throw Error("invalid-ballot-shape");
  Object.freeze(value);
  for (const child of value) freezeBody(child);
}

/** Review, challenge and authorization must use the exact body that passed
 * inspection. The opening rows remain mutable so discardDraft can clear them. */
export async function checkedDraft(
  box: Pick<BoxProtocol, "checkBody">,
  election: Election,
  voter: string,
  revision: number,
  prepared: Draft,
): Promise<Draft> {
  try {
    const body = structuredClone(prepared.body);
    if (body[0] !== voter || body[1] !== String(revision)) throw Error("invalid-ballot-shape");
    freezeBody(body);
    await box.checkBody(election, body);
    return Object.freeze({ body, openings: prepared.openings });
  } catch (cause) {
    discardDraft(prepared);
    throw cause;
  }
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
