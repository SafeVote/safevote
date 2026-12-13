// Connected rehearsal only. The current office confirmation is a separate
// host trust input. Neither the observer bundle nor the ballot service supplies it.
import { observerRecencyPacket } from "../../clients/typescript/observer-input.ts";
import type { BallotClient, BallotInput } from "../../scripts/dev/ballot.ts";
import { readPresentation, type PresentationSigner } from "../draft/session.ts";
import { approvalLimit, observerInput } from "./observer.ts";
import {
  type ApprovalRef,
  labelDecision,
  labelPacket,
  signingApprovalPacket,
  signingDecision,
} from "../../clients/typescript/observer-continuity.ts";
import type { Head } from "./transport.ts";

export const observerMaxAge = 300;
export const observerFutureSkew = 30;

function requireFresh(ok: unknown): asserts ok {
  if (!ok) throw Error("signing-freshness");
}

export function trustedObserverClock(read: () => number): () => number {
  let high = 0;
  let suspended = false;
  return () => {
    requireFresh(!suspended);
    try {
      const now = read();
      requireFresh(Number.isSafeInteger(now) && now >= high);
      return (high = now);
    } catch {
      suspended = true;
      throw Error("signing-freshness");
    }
  };
}

export interface SigningSources {
  currentApproval(): Promise<string>;
  files(): Promise<{ approval: Uint8Array; observer: Uint8Array }>;
  nowSeconds(): number;
}
type Observed = { head: Head; history: Uint8Array };
export interface ConnectedSigning {
  check(
    input: BallotInput,
    readRecorder: () => Promise<Observed>,
    present: (input: BallotInput, next?: Uint8Array) => Promise<Uint8Array>,
    signer?: PresentationSigner,
  ): Promise<{ latest: Observed; agree: boolean; rotated: boolean; current(): void }>;
}

export function connectedSigning(
  sources: SigningSources,
  client: Pick<
    BallotClient,
    "verifyObserverApproval" | "assessObserverHistory" | "observerContinuity"
  >,
): ConnectedSigning {
  const now = trustedObserverClock(() => sources.nowSeconds());
  let last: ApprovalRef | undefined;
  return {
    async check(input, readRecorder, present, signer) {
      const previous = last;
      const fingerprint = await sources.currentApproval();
      requireFresh(typeof fingerprint === "string" && /^[0-9a-f]{64}$/.test(fingerprint));
      const files = await sources.files();
      now();
      requireFresh(
        files.approval instanceof Uint8Array &&
          files.approval.length > 0 &&
          files.approval.length <= approvalLimit,
      );
      const handout = new Uint8Array(files.approval);
      const observer = files.observer;
      const scope = () => ({ pin: new Uint8Array(input.pin), code: new Uint8Array(input.code) });
      const approval = await client.verifyObserverApproval(scope(), fingerprint, handout);
      const current = { fingerprint, approval };
      const continuity = signingDecision(
        await client.observerContinuity(scope(), signingApprovalPacket(current, previous)),
      );
      requireFresh(continuity !== "conflict");
      const rotated = continuity === "next";
      const { packet, history } = await observerInput(
        approval.expected.observerCode,
        async () => observer,
      );
      // The private draft reactor verifies both candidates against the last
      // reviewed log and the voter's credential. Between candidates compare
      // the complete raw log prefix, including equal-sized candidates.
      const read = await readRecorder();
      const recorder = { head: { ...read.head }, history: new Uint8Array(read.history) };
      const first = readPresentation(await present(input, recorder.history), undefined, signer);
      requireFresh(first.size === recorder.head.size && first.root === recorder.head.root);
      const identical =
        history.length === recorder.history.length &&
        history.every((byte, i) => byte === recorder.history[i]);
      const second = identical
        ? first
        : readPresentation(await present(input, history), undefined, signer);
      const longer =
        second.size > first.size
          ? { head: { size: second.size, root: second.root }, history }
          : recorder;
      const shorter = second.size > first.size ? recorder.history : history;
      if (!identical) await present({ ...input, evidence: shorter }, longer.history);
      const agree = first.size === second.size && first.root === second.root;
      // A slow verifier can cross a second boundary. In that case verify a
      // window contained in the policy window throughout the next operation.
      // Stop if we cannot establish currency before the checked interval ends.
      let budget = 0;
      let labelsChecked = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const at = now();
        requireFresh(budget <= observerMaxAge);
        const evidence = observerRecencyPacket(
          at,
          observerMaxAge - budget,
          observerFutureSkew,
          packet,
        );
        requireFresh((await client.assessObserverHistory(scope(), evidence)) === "recent");
        if (!labelsChecked) {
          requireFresh(
            labelDecision(
              await client.observerContinuity(scope(), labelPacket(approval.expected, packet)),
            ) === "match",
          );
          labelsChecked = true;
        }
        const end = now();
        if (end <= at + budget) {
          // A concurrent check can advance the approval during any verifier call.
          requireFresh(last === previous);
          last = current;
          return {
            latest: longer,
            agree,
            rotated,
            current() {
              requireFresh(last?.fingerprint === fingerprint && now() <= at + budget);
            },
          };
        }
        budget = 2 * (end - at);
      }
      throw Error("signing-freshness");
    },
  };
}
