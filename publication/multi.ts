// Publish in several independent places by default. One target failing never
// hides the others' receipts, and never changes an election result.
import type { Commitment, Digest } from "./commitment.ts";
import { anchorOf, fail, parseCommitment } from "./commitment.ts";
import type { PublicationReceipt, Publisher } from "./target.ts";
import { reasonOf } from "./target.ts";

export type TargetResult =
  | {
      readonly target: string;
      readonly kind: string;
      readonly ok: true;
      readonly receipt: PublicationReceipt;
    }
  | {
      readonly target: string;
      readonly kind: string;
      readonly ok: false;
      readonly reason: string;
    };

export interface FanOutReport {
  readonly commitment: Commitment;
  readonly anchor: Digest;
  /** One result per target, in the order the targets were given. */
  readonly results: readonly TargetResult[];
  readonly published: number;
  readonly failed: number;
}

export class MultiPublisher {
  readonly #targets: readonly Publisher[];

  constructor(targets: readonly Publisher[]) {
    if (targets.length === 0) fail("no-publication-target");
    if (new Set(targets.map((t) => t.name)).size !== targets.length) fail("duplicate-target-name");
    this.#targets = [...targets];
  }

  /**
   * Offer the commitment to every target at once and wait for all of them.
   * Rejects only when the commitment itself is not the fixed public shape. The
   * caller decides how many receipts are enough.
   */
  async publish(commitment: Commitment): Promise<FanOutReport> {
    const checked = parseCommitment(commitment);
    const anchor = anchorOf(checked);
    const results = await Promise.all(
      this.#targets.map(async (t): Promise<TargetResult> => {
        try {
          const receipt = await t.publish(checked);
          // A target that answers for a different value has not published this one.
          if (receipt.anchor !== anchor) fail("target-returned-another-anchor");
          return { target: t.name, kind: t.kind, ok: true, receipt };
        } catch (err) {
          return {
            target: t.name,
            kind: t.kind,
            ok: false,
            reason: reasonOf(err, "target-failed"),
          };
        }
      }),
    );
    const published = results.filter((r) => r.ok).length;
    return { commitment: checked, anchor, results, published, failed: results.length - published };
  }
}
