// NOT IMPLEMENTED. A typed sketch of a future public-ledger target.
//
// This file declares types only. It has no SDK import, no network code, no
// account handling and no placeholder implementation that could be mistaken
// for a working anchor. See "Public ledger target" in README.md for what a
// real adapter must decide before it exists.
import type { Digest } from "./commitment.ts";
import type { PublicationReceipt, PublicationVerifier, Publisher } from "./target.ts";

/** Where a ledger adapter stands on a transaction when it answers. */
export type LedgerFinality = "observed" | "final";

/**
 * A ledger carries exactly one value per publication: the 32-byte anchor. The
 * receipt says where to find it. Every field is public.
 */
export interface LedgerReceipt extends PublicationReceipt {
  readonly kind: "ledger";
  /** Network identity, for example a CAIP-2 chain identifier. Never a node URL. */
  readonly chainId: string;
  readonly transactionId: string;
  readonly block: {
    readonly height: number;
    readonly hash: string;
  };
  /** What the publisher saw when it wrote this receipt. An auditor re-derives it. */
  readonly finality: LedgerFinality;
}

/**
 * Rules announced before the election opens. A verifier holds its own copy and
 * does not take them from the receipt or the publisher.
 */
export interface LedgerPolicy {
  readonly chainId: string;
  /** Proof-of-work chains: blocks required on top. Finality-gadget chains: zero. */
  readonly minimumConfirmations: number;
  /**
   * The independently chosen starting point for checking the chain: a header
   * hash, a consensus checkpoint or a named set of the auditor's own nodes.
   */
  readonly trustAnchor: string;
}

/** Evidence an auditor can check offline, obtained from a source they choose. */
export interface LedgerInclusionEvidence {
  readonly chainId: string;
  readonly transactionId: string;
  /** The value read from the transaction. It must equal the expected anchor. */
  readonly anchor: Digest;
  readonly blockHash: string;
  /** Chain-specific proof bytes, hex encoded: a Merkle branch, header chain or finality proof. */
  readonly proof: string;
}

/**
 * Would submit one anchor and wait for the policy's finality rule. The posting
 * key belongs to this component alone and must have no other authority.
 */
export interface LedgerPublisher extends Publisher<LedgerReceipt> {
  readonly kind: "ledger";
  readonly policy: LedgerPolicy;
}

/**
 * Would confirm inclusion and finality against the auditor's own policy and
 * evidence source. Accepting an RPC answer directly means trusting that node.
 */
export interface LedgerVerifier extends PublicationVerifier<LedgerReceipt> {
  readonly kind: "ledger";
  readonly policy: LedgerPolicy;
  checkInclusion(evidence: LedgerInclusionEvidence, expected: Digest): Promise<boolean>;
}
