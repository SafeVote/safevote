// The recorder receives a client bound by the signer host to one caller.
import type { SignedRow } from "./close.ts";
import type { CountSignRequest, CountSignerBinding } from "./count-signer.ts";
import type { CloseBinding } from "./persistence.ts";

export interface CountSignerClient {
  readonly keyDigest: string;
  sign(request: CountSignRequest): Promise<SignedRow>;
}
export interface BoundCountSigner {
  sign(request: Buffer, prior: readonly Buffer[], statement: Buffer): Promise<SignedRow>;
}

// Called with the recorder's checked binding. The wire request is detached
// from the retained row buffers and the client never receives a raw key.
export function bindCountSigner(saved: CloseBinding, client: CountSignerClient): BoundCountSigner {
  const { keyDigest } = client;
  if (
    typeof keyDigest !== "string" ||
    !/^[a-f0-9]{64}$/.test(keyDigest) ||
    typeof client.sign !== "function"
  )
    throw Error("custody-mismatch");
  const sign = client.sign.bind(client);
  const binding: CountSignerBinding = Object.freeze({
    pins: Object.freeze({ ...saved.pins }),
    head: Object.freeze({ ...saved.head }),
    historyDigest: saved.historyDigest,
    reservationId: saved.reservationId,
    closeId: saved.id,
    keyDigest,
  });
  return {
    sign(request, prior, statement) {
      return sign({ binding, request, prior, index: prior.length, statement });
    },
  };
}
