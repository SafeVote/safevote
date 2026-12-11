// Local Node holder only. The host supplies the trusted public Wasm module.
// Keep a fresh reactor per private check and no live service or signer port.
import {
  pendingEvidence,
  type Pending,
  type PendingReport,
  type ReceiptQuery,
  type PendingPairReport,
} from "../../ui/format2-voter/pending.ts";
import { createFormat2 } from "../../wasm/format2.ts";
import { approvalCheck, continuityCheck, observerCheck } from "./observer-check.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import type { BallotClient, Evidence } from "./ballot.ts";

interface Reports {
  checkPending: PendingReport;
  checkPendingPair: PendingPairReport;
}

export function holderVerify(
  binary: Uint8Array,
  // Optional load-test observation. Never expose a packet, report or reactor.
  measured?: (setupMs: number, verifyMs: number) => void,
): Pick<
  BallotClient,
  keyof Reports | "assessObserverHistory" | "verifyObserverApproval" | "observerContinuity"
> {
  const wasm = snapshot(binary, 16 * 1024 * 1024);
  async function replay<K extends keyof Reports>(
    kind: K,
    input: Evidence,
    saved: Pending,
    second?: Uint8Array,
    query?: ReceiptQuery,
  ): Promise<Reports[K]> {
    const pin = snapshot(input.pin, 32);
    const code = snapshot(input.code, 32);
    const packet = pendingEvidence(saved, input.evidence, second, query);
    try {
      const start = measured ? performance.now() : 0;
      const core = await createFormat2(wasm);
      const ready = measured ? performance.now() : 0;
      const reply = core[kind]("test", pin, code, packet);
      measured?.(ready - start, performance.now() - ready);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(reply);
      if (text.startsWith("refuse ")) throw Error(text.slice(7));
      const checked: unknown = JSON.parse(text);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the reactor validated these bytes against the matching pending response guard and request shape
      return checked as Reports[K];
    } finally {
      packet.fill(0);
    }
  }
  return {
    observerContinuity: continuityCheck(() => createFormat2(wasm)),
    verifyObserverApproval: approvalCheck(() => createFormat2(wasm)),
    assessObserverHistory: observerCheck(() => createFormat2(wasm)),
    checkPending(input, saved, query) {
      return replay("checkPending", input, saved, undefined, query);
    },
    checkPendingPair(input, saved, second) {
      return replay("checkPendingPair", input, saved, second);
    },
  };
}
