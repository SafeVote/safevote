/* What the voter session needs from the platform it runs on. The session is handed these when it
   is created and reaches nothing else: no page, no network, no storage, no clock.

   The browser host builds them from `fetch`, site storage, the history of the tab and the four
   scripts of the page. A test builds them from fakes that record every call in order. Each port
   is small, so that another platform can supply it natively. */
import type { Picked } from "../../../ui/session.ts";
import type { WebVerifier } from "../../../ui/web/verifier.ts";
import type { BoxProtocol, Credential, CredentialFile, Receipt } from "../../protocol.ts";
import type { Recounter } from "../../recount.ts";

/** One answer of the election service. */
export interface Reply {
  /** The status of the answer, as HTTP numbers them. */
  readonly status: number;
  /** The JSON the service answered with. */
  readonly value: unknown;
  /** Effective voting time in milliseconds since 1970, or null when unavailable. */
  readonly served: number | null;
}

/** The election service this page came from. */
export interface Service {
  /**
   * Asks the service and resolves with its answer, whatever the status. With a body the body is
   * sent as JSON. It rejects with `Error("connection")` when no answer arrives within a minute,
   * and with what the platform raised when the answer is not JSON.
   */
  readonly ask: (
    path: "/election" | "/directory" | "/status" | "/cast",
    body?: unknown,
    signal?: AbortSignal,
  ) => Promise<Reply>;
  /**
   * The record this service publishes, as text, piece by piece and in order. Null when the
   * service has none to give yet. It rejects with `Error("connection")` when the service cannot
   * be reached.
   */
  readonly record: (signal?: AbortSignal) => Promise<AsyncIterable<string> | null>;
}

/**
 * Where a ballot that was handed over for sending is kept until its receipt has been checked. One
 * copy for each election and voter, as text. Each call may throw where the device refuses storage.
 */
export interface SavedBallots {
  readonly read: (election: string, voter: string) => string | null;
  readonly write: (election: string, voter: string, packet: string) => void;
  readonly remove: (election: string, voter: string) => void;
}

/** The time on this device. */
export interface Clock {
  /** Milliseconds since 1970. */
  readonly now: () => number;
}

/** The protocol library: what the session uses of the `SafeVoteBox` script. */
export type Box = Pick<
  BoxProtocol,
  | "need"
  | "number"
  | "election"
  | "register"
  | "unlock"
  | "tracker"
  | "statusRequest"
  | "prepare"
  | "checkBody"
  | "challengeDraft"
  | "authorize"
  | "receipt"
>;

/** The signature check and the text form of bytes, from the `SafeVoteWeb` script. */
export type Verifier = Pick<WebVerifier, "signed" | "hex">;

/** The recount of a whole record, from the `SafeVoteCount` script. */
export type Count = Pick<Recounter, "recount" | "lines">;

/**
 * The voting key kept on this device behind a passkey, one for each election. The platform names
 * the passkey for the person, so the session passes no name.
 */
export interface Vault {
  /**
   * Whether this device and address can keep a key at all. A device that denies access to
   * credentials or to storage cannot. It does not throw.
   */
  readonly available: () => boolean;
  readonly has: (election: string) => Promise<boolean>;
  /** Makes a passkey and keeps the key file under it. */
  readonly save: (election: string, file: unknown, passphrase: string) => Promise<void>;
  readonly forget: (election: string) => Promise<void>;
  readonly unlock: (election: string) => Promise<Credential>;
}

/** A file to hand to the person for keeping. The platform names it and says what name it gave. */
export type Keepsake =
  /** A signed receipt. Its name tells the election and the day the ballot was received. */
  | {
      readonly kind: "receipt";
      readonly election: string;
      /** When the ballot was received, in seconds since 1970. */
      readonly received: number;
      readonly content: Receipt;
    }
  /** A new voting key, wrapped under its passphrase. */
  | { readonly kind: "key"; readonly content: CredentialFile }
  /** The public half of a new voting key. */
  | { readonly kind: "public-key"; readonly content: string };

/** The files a person picked, and the files handed back to them. */
export interface Files {
  /**
   * The whole text of a picked file. It rejects with `Error("unreadable-file")` when the file can
   * no longer be read.
   */
  readonly text: (file: Picked, signal?: AbortSignal) => Promise<string>;
  /** The text of a picked file piece by piece and in order, for a file too large to hold. */
  readonly pieces: (file: Picked, signal?: AbortSignal) => AsyncIterable<string>;
  /** Hands a file to the person to save and returns the name it was given. */
  readonly save: (file: Keepsake) => string;
}

/** How the session marks an entry of the history: its lap, and the position in that lap. */
export interface Mark {
  readonly lap: number;
  readonly at: number;
}

/** What the address of an entry names: an election by its code, or none. */
export interface Address {
  readonly election: string | null;
}

/**
 * Where the person has been. Each screen they can return to is an entry, so that Back, a swipe
 * or a phone's back key moves between screens.
 */
export interface History {
  /** True for a copy of the page that was opened from disk. It has no service to ask. */
  readonly offline: boolean;
  /** The election code in the address, as it is written there. Null when there is none. */
  readonly linked: () => string | null;
  /** The mark of the entry the person is on. Null for an entry this page load did not write. */
  readonly mark: () => Mark | null;
  /** Adds an entry after the current one. Without an address it keeps the current one. It throws where history is refused. */
  readonly push: (mark: Mark, address: Address | null) => void;
  /** Rewrites the current entry. It throws where history is refused. */
  readonly replace: (mark: Mark, address: Address | null) => void;
  /** Moves by this many entries, as Back and Forward do. It settles once the move has happened, or cannot. */
  readonly go: (delta: number) => Promise<void>;
}

/** Where a defect is written down for whoever maintains the page. Nothing a voter entered goes here. */
export interface Log {
  /** Something failed that should not have: a defect, or an answer nobody expected. */
  readonly defect: (cause: unknown) => void;
  /** Something the device refused. The session carried on without it. */
  readonly refusal: (cause: unknown) => void;
}

/** Everything the voter session is given. */
export interface Ports {
  readonly service: Service;
  readonly saved: SavedBallots;
  readonly clock: Clock;
  readonly box: Box;
  readonly verifier: Verifier;
  readonly count: Count;
  readonly vault: Vault;
  readonly files: Files;
  readonly history: History;
  readonly log: Log;
}
