// The publication boundary. A target is any place outside the election's own
// systems that can show a commitment later: a file log, a static mirror, a
// transparency log or a public ledger. Targets never see ballots, rolls,
// receipts or keys. The verifier core never imports a target.
import type { Commitment, Digest } from "./commitment.ts";
import { count, digest, exactRecord, fail } from "./commitment.ts";

export const receiptFormat = "safevote-publication-receipt-1";

/**
 * What every target returns. A receipt is public and holds no secret. Each
 * target extends it with the reference an auditor needs to find the entry.
 */
export interface PublicationReceipt {
  readonly format: typeof receiptFormat;
  /** Target implementation, for example "file-log". */
  readonly kind: string;
  /** Where the target lives: a path, a base URL or a chain identifier. */
  readonly location: string;
  /** SHA-256 of the canonical commitment encoding. */
  readonly anchor: Digest;
  /**
   * Seconds since the Unix epoch, as claimed by this target. A local target
   * reports the publisher's clock. Only an independent target makes the time
   * meaningful to a third party.
   */
  readonly publishedAt: number;
}

/** Puts one commitment in one place. Publishing the same commitment again returns the same entry. */
export interface Publisher<R extends PublicationReceipt = PublicationReceipt> {
  /** Operator-chosen label, unique within a fan-out. */
  readonly name: string;
  readonly kind: string;
  publish(commitment: Commitment): Promise<R>;
}

export type Verification =
  | { readonly ok: true; readonly anchor: Digest; readonly publishedAt: number }
  | { readonly ok: false; readonly reason: string };

/**
 * Re-checks a target without trusting the publisher. A successful result means
 * the target still shows exactly this commitment under this receipt. Evidence
 * problems are reported as a reason, never thrown.
 */
export interface PublicationVerifier<R extends PublicationReceipt = PublicationReceipt> {
  readonly kind: string;
  verify(commitment: Commitment, receipt: R): Promise<Verification>;
}

/** One verified entry, as shown by `list`. */
export interface PublishedEntry {
  readonly commitment: Commitment;
  readonly anchor: Digest;
  readonly publishedAt: number;
}

/** A target that can also be re-read in full. Both built-in targets are of this kind. */
export interface Target<R extends PublicationReceipt = PublicationReceipt>
  extends Publisher<R>, PublicationVerifier<R> {
  /** Every entry, after checking the target's own integrity rules. Throws a reason code. */
  list(): Promise<readonly PublishedEntry[]>;
}

/** Latest plausible timestamp: 4294967295 seconds, matching the wire profile's bound. */
export const maximumSecond = 0xffffffff;

/** A short printable locator. No control characters, so it is safe to log. */
export function locator(value: unknown, code: string): string {
  return typeof value === "string" && /^[\x20-\x7e]{1,1024}$/.test(value) ? value : fail(code);
}

/** Check the shared receipt fields and return the target-specific remainder. */
export function receiptFields<K extends string>(
  value: unknown,
  kind: K,
  extra: readonly string[],
): {
  base: PublicationReceipt & { readonly kind: K };
  rest: Record<string, unknown>;
} {
  const code = "invalid-receipt";
  const r = exactRecord(
    value,
    ["format", "kind", "location", "anchor", "publishedAt", ...extra],
    code,
  );
  if (r["format"] !== receiptFormat || r["kind"] !== kind) fail(code);
  return {
    base: {
      format: receiptFormat,
      kind,
      location: locator(r["location"], code),
      anchor: digest(r["anchor"], code),
      publishedAt: count(r["publishedAt"], code, maximumSecond),
    },
    rest: r,
  };
}

/** Pass a known reason code through. Hide anything else, such as a path in a system error. */
export function reasonOf(err: unknown, fallback: string): string {
  return err instanceof Error && /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(err.message)
    ? err.message
    : fallback;
}

export function errorCode(err: unknown): string | undefined {
  return err instanceof Error && "code" in err && typeof err.code === "string"
    ? err.code
    : undefined;
}

export const now = (): number => Math.floor(Date.now() / 1000);
