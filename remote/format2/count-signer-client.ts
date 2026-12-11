// The recorder receives a client bound by the signer host to one caller.
import type { SignedRow } from "./close.ts";
import type { CountObservation, CountSignRequest, CountSignerBinding } from "./count-signer.ts";
import type { CloseBinding } from "./persistence.ts";

export interface CountSignerClient {
  readonly keyDigest: string;
  sign(request: CountSignRequest): Promise<SignedRow>;
  observe(observation: CountObservation): Promise<void>;
}
export interface BoundCountSigner {
  readonly keyDigest: string;
  sign(request: Buffer, prior: readonly Buffer[], statement: Buffer): Promise<SignedRow>;
  observe(request: Buffer, pairs: readonly Buffer[], compacted: boolean): Promise<void>;
}

// Called with the recorder's checked binding. The wire request is detached
// from the retained row buffers and the client never receives a raw key.
export function bindCountSigner(saved: CloseBinding, client: CountSignerClient): BoundCountSigner {
  const { keyDigest } = client;
  if (
    typeof keyDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(keyDigest) ||
    typeof client.sign !== "function" ||
    typeof client.observe !== "function"
  )
    throw Error("custody-mismatch");
  const sign = client.sign.bind(client);
  const observe = client.observe.bind(client);
  const binding: CountSignerBinding = Object.freeze({
    pins: Object.freeze({ ...saved.pins }),
    head: Object.freeze({ ...saved.head }),
    historyDigest: saved.historyDigest,
    reservationId: saved.reservationId,
    closeId: saved.id,
    keyDigest,
  });
  return {
    keyDigest,
    sign(request, prior, statement) {
      return sign({ binding, request, prior, index: prior.length, statement });
    },
    observe(request, pairs, compacted) {
      return observe({ binding, request, pairs, compacted });
    },
  };
}
