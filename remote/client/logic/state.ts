/* What the voter site shows, and what a voter can ask of it.

   A state is everything on screen at one moment. An intent is one thing the voter asked for. The
   session turns intents into states. A view draws a state and sends intents. Both are plain data
   that survives JSON, so a state can be kept as a sample and an intent written down in a test.
   docs/interfaces.md has the rules.

   A state names things by code, and the view finds the words for a code. It holds a count, a list
   or a time in seconds since 1970, never the text they are shown as: the view writes the plural,
   the list and the date. No state holds a key, a passphrase, a saved ballot or anything of a
   sealed draft. The marks of a ballot are in the state of the two screens that show them, so a
   state of those screens must stay on the voter's device. An intent can carry a passphrase the
   voter typed, so no intent may be logged.

   A state is what every screen has, the name of the screen, and what that screen alone has. The
   three are kept apart, with one named record for each screen, so that the same state can be
   written for a view that has no unions: a record with the name of the screen and one optional
   field for each screen. */
import type { Picked } from "../../../ui/session.ts";

/** The three things a voter comes to do. Each screen belongs to one. */
export type Task = "vote" | "verify" | "enroll";

/** One of the five steps of voting: open, unlock, mark, review, receipt. */
export type Step = 1 | 2 | 3 | 4 | 5;

/**
 * One question of a ballot. The election names every choice but the last. The last one leaves the
 * contest blank. The protocol adds it and names it in English, and a view names it in the
 * reader's language.
 */
export interface Contest {
  readonly name: string;
  readonly choices: readonly string[];
}

/** One contest of a verified result: the votes for each choice, in the order of the choices. */
export interface Tally extends Contest {
  readonly votes: readonly number[];
}

/** Work that takes long enough to say what it is. */
export type Progress =
  | {
      readonly work:
        | "reading-code"
        | "checking-code"
        | "checking-link"
        | "checking-key"
        | "waiting-passkey"
        | "removing-saved-key"
        | "sealing"
        | "sending"
        | "checking-draft"
        | "fetching-receipt"
        | "checking-record"
        | "creating-key";
    }
  /** The recount has read this many ballots of the record so far. */
  | { readonly work: "checking-ballots"; readonly checked: number };

/**
 * Something the voter entered that has to change. It is shown at its field. `reason` is the
 * catalogue's error code.
 */
export type Problem =
  | { readonly field: "code"; readonly reason: "bad-code" | "election-pin-mismatch" }
  | { readonly field: "key-file"; readonly reason: "key-file" }
  | { readonly field: "passphrase"; readonly reason: "short-pass" | "bad-key" }
  | { readonly field: "receipt-file"; readonly reason: "receipt-file" }
  | { readonly field: "record-file"; readonly reason: "record-file" }
  | { readonly field: "new-passphrase"; readonly reason: "passphrase-too-short" }
  | { readonly field: "repeat-passphrase"; readonly reason: "different-passphrases" }
  /** A contest with no choice marked, by its position on the ballot. */
  | { readonly field: "contest"; readonly contest: number; readonly reason: "missing-choice" };

/** A field that holds text or a file. A contest is named by its position instead. */
export type Field = Exclude<Problem["field"], "contest">;

/**
 * Every failure the catalogue has words for, as `error.<code>`. A failure with any other cause is
 * reported under the code its intent falls back to.
 */
export type ErrorCode =
  | "election-pin-mismatch"
  | "unknown-key"
  | "outside-window"
  | "revision-conflict"
  | "unavailable"
  | "passphrase-too-short"
  | "passkey-unsupported"
  | "passkey-cancelled"
  | "passkey-missing"
  | "passkey-unavailable"
  | "passkey-mismatch"
  | "invalid-receipt"
  | "wrong-receipt"
  | "bad-key"
  | "bad-code"
  | "invalid-draft"
  | "connection"
  | "retry"
  | "local-storage"
  | "record"
  | "status-expired"
  | "invalid-randomness"
  | "invalid-status-proof"
  | "invalid-status"
  | "key-file"
  | "receipt-file"
  | "record-file"
  | "different-passphrases"
  | "short-pass"
  | "missing-choice"
  | "corrupt-pending"
  | "busy"
  | "fallback";

/**
 * An intent that could not be carried out, for a cause that belongs to no field.
 *
 * `intent` names the intent that failed while a control that sends it is still on screen. The
 * message belongs beside that control. It is null when the screen changed before the failure, and
 * the message then stands at the top.
 */
export type Failure =
  | { readonly intent: Intent["type"] | null; readonly code: ErrorCode }
  /** No result is published yet. `closes` is when voting closes or closed. */
  | {
      readonly intent: Intent["type"] | null;
      readonly code: "result-before-close" | "result-after-close";
      readonly closes: number;
    };

/**
 * A question the voter has to answer before anything else happens. The three that begin with
 * `leave` are asked where `unsaved` says what leaving would lose. `remove-saved-key` is asked
 * on the unlock screen, `delete-saved-ballot` where a saved ballot is shown.
 */
export type Question =
  | "leave-ballot"
  | "leave-receipt"
  | "leave-files"
  | "remove-saved-key"
  | "delete-saved-ballot";

/**
 * What leaving a screen, or closing the page, would lose: the marks of a ballot that is not
 * sent, a receipt that is not saved, or the files of a new key that are not both saved.
 */
export type Unsaved = "ballot" | "receipt" | "files";

/** A place on the screen that attention can be called to. */
export type Spot =
  /** The heading, the list of several problems, or the message of a failure. */
  | { readonly part: "heading" | "problems" | "failure" }
  | { readonly part: "field"; readonly field: Field }
  /** The marked choice of this contest, or its first choice when none is marked. */
  | { readonly part: "contest"; readonly contest: number };

/** Where attention should be: the keyboard focus and the place a screen reader reads from. */
export interface Attention {
  /** Rises each time attention is called somewhere, also when it is called to the same spot again. */
  readonly turn: number;
  readonly to: Spot;
}

/** The organizer's site, once this service has named one that a voter can safely be sent to. */
export interface Organizer {
  readonly site: string;
  /** Where a voter gets the account code an organizer asked for. */
  readonly registration: string;
}

/** What every screen has. */
export interface Common {
  /**
   * Counts the screens shown. A view starts a screen afresh when this changes: fields empty,
   * disclosures closed. While it stays the same, what the voter typed stays too.
   */
  readonly visit: number;
  /** The task this screen belongs to. */
  readonly task: Task;
  /** The step of voting this screen is, or null for a screen outside the five steps. */
  readonly step: Step | null;
  /**
   * True while the controls are locked: an intent is being carried out, or a question that a
   * control raised waits for its answer.
   */
  readonly busy: boolean;
  readonly progress: Progress | null;
  /** Empty on a screen without fields. */
  readonly problems: readonly Problem[];
  readonly failure: Failure | null;
  readonly question: Question | null;
  readonly attention: Attention;
  readonly unsaved: Unsaved | null;
  readonly organizer: Organizer | null;
}

/**
 * The first screen. It points to the link in the notice and takes the election code instead.
 * Problems are reported at `code`.
 */
export interface HomeScreen {
  /** True for a copy opened from disk. It checks a record and sets up a key, and cannot vote. */
  readonly offline: boolean;
  /**
   * The code in the form as far as the session knows it: what the screen starts with, what a
   * code file held and what the last intent carried. "" for none. What the voter types is the
   * view's until an intent carries it.
   */
  readonly code: string;
  /** True when the form for a code starts open. It stays shut for a voter who has a link. */
  readonly codeOpen: boolean;
}

/** The election a link names could not be opened. Trying again is offered unless the link is wrong. */
export interface OpenFailedScreen {
  readonly reason: "mismatch" | "connection" | "other";
}

/** The election is the right one and voting has not opened. */
export interface EarlyScreen {
  /** The election's title, in its organizer's words. */
  readonly election: string;
  readonly opens: number;
  readonly closes: number;
  readonly notice: "still-early" | "saved-ballot-deleted" | null;
}

/** The election is the right one and voting has closed. */
export interface ClosedScreen {
  readonly election: string;
  readonly closes: number;
  readonly notice: "saved-ballot-deleted" | null;
}

/** Step 1. Voting is open, and the voter confirms that this is the election in the notice. */
export interface OpenScreen {
  readonly election: string;
  readonly closes: number;
  /** The election code this device checked the election against. */
  readonly code: string;
  readonly notice: "saved-ballot-deleted" | null;
}

/**
 * Step 2. The voting key is asked for. After the close the same screen asks for it to fetch a
 * receipt again, outside the steps. Problems are reported at `key-file` and `passphrase`.
 */
export interface UnlockScreen {
  readonly purpose: "vote" | "receipt";
  readonly election: string;
  /**
   * `saved`: this browser holds the key behind a passkey. `offered`: it holds none and says that
   * a copy can be kept once the key file has opened. `none`: it says nothing of passkeys.
   */
  readonly passkey: "saved" | "offered" | "none";
  readonly notice: "saved-key-unchecked" | "saved-key-removed" | null;
}

/** The key is open, and this browser offers to keep a copy behind a passkey. */
export interface PasskeyScreen {
  readonly election: string;
}

/** Step 3. The ballot. A problem is reported at each contest that has no mark. */
export interface MarkScreen {
  readonly election: string;
  readonly closes: number;
  readonly contests: readonly Contest[];
  /** The choice marked in each contest, by its position among the choices. Null for none yet. */
  readonly marks: readonly (number | null)[];
  /** True when this voting key has sent a ballot before. A new ballot replaces it. */
  readonly replaces: boolean;
  readonly notice: "passkey-saved" | "draft-matched" | null;
}

/** Step 4. The choices, sealed and not yet sent. */
export interface ReviewScreen {
  readonly election: string;
  readonly contests: readonly Contest[];
  /** The choice made in each contest, by its position among the choices. */
  readonly marks: readonly number[];
  readonly replaces: boolean;
}

/** A sealed draft did not open to the voter's choices. Nothing was sent. */
export interface DraftFailedScreen {
  readonly election: string;
}

/** The ballot is saved on this device and on its way. Nothing can be pressed. */
export interface SendingScreen {
  readonly election: string;
}

/**
 * Why a ballot that is saved on this device has no receipt yet.
 *
 * `saved`: it was found at unlock, and nothing has been tried yet. `retry`: no answer arrived.
 * `closed`: the service turned it away, and voting closed at this time. `waiting`: it arrived and
 * an archive is still confirming it, and `again` says that the voter asked again and got the same
 * answer. The rest are answers that were no receipt. `revision-conflict` is final for this ballot.
 */
export type SavedCause =
  | {
      readonly code:
        | "saved"
        | "retry"
        | "invalid-receipt"
        | "wrong-receipt"
        | "outside-window"
        | "revision-conflict"
        | "busy"
        | "other";
    }
  | { readonly code: "closed"; readonly closes: number }
  | { readonly code: "waiting"; readonly again: boolean };

/**
 * A ballot that is saved on this device and has no receipt yet: why, and what can be done. It is
 * step 5 while the ballot has arrived and only the receipt is awaited, otherwise step 4.
 */
export interface SavedScreen {
  readonly election: string;
  readonly cause: SavedCause;
}

/** The service holds a ballot from this key with no receipt yet, and this device has no copy. */
export interface PendingScreen {
  readonly election: string;
  /** True once the voter has asked again and the receipt was still not ready. */
  readonly again: boolean;
}

/** The ballot saved on this device cannot be read, so it can never be sent. */
export interface DamagedScreen {
  readonly election: string;
}

/**
 * The signed receipt of a ballot the service holds. It is step 5 for a ballot sent on this visit.
 * A receipt fetched again stands outside the steps.
 */
export interface ReceiptScreen {
  readonly election: string;
  /** Sent just now, found when a used key was unlocked, or fetched after the close. */
  readonly origin: "sent" | "returning" | "recovered";
  /** When the service received the ballot. */
  readonly received: number;
  /** How the sealed ballot appears in the public record. */
  readonly tracker: string;
  /** The name the receipt file was saved under on this screen, or null while it was not saved. */
  readonly savedAs: string | null;
  /** True while a returning voter can mark a new ballot from here. */
  readonly markNew: boolean;
  readonly notice: "passkey-saved" | null;
  /** True when the copy kept for sending again could not be removed from this device. */
  readonly copyKept: boolean;
}

/** Voting has closed and the service holds no ballot from this key. */
export interface NoBallotScreen {
  readonly election: string;
}

/**
 * The form that checks a receipt, or the totals alone, against the record. Problems are reported
 * at `code`, `receipt-file` and `record-file`.
 */
export interface CheckScreen {
  /** True for a copy opened from disk. The record then has to come from a file. */
  readonly offline: boolean;
  /** The code in the form as far as the session knows it, as on the first screen. */
  readonly code: string;
  /** True while the receipt this page received or checked last is the one to check. */
  readonly selected: boolean;
}

/** A record that passed every check: what became of the receipt, and the totals. */
export interface ResultScreen {
  /** `not-requested`: no receipt was checked. The two after `superseded` are for the organizer. */
  readonly outcome: "counted" | "superseded" | "outside-close" | "slot-conflict" | "not-requested";
  /** True while a receipt that the record disputes is at hand and can be saved from here. */
  readonly saveReceipt: boolean;
  /** Name offered for the last download of this disputed receipt on this visit. */
  readonly savedAs: string | null;
  readonly election: string;
  /** Voters counted, and ballots received from them. */
  readonly voters: number;
  readonly ballots: number;
  readonly contests: readonly Tally[];
  /** The closing code of the record, to compare with an independent copy. */
  readonly closing: string;
  /** Where this website publishes the record. Null when the record came from a file. */
  readonly record: string | null;
}

/** A new key exists on this screen only, until both of its files are saved. */
export interface BackupScreen {
  /** The public half of the new key, which is safe to show and to send. */
  readonly publicKey: string;
  /** The name each of the two files was saved under, or null while it was not saved. */
  readonly keySavedAs: string | null;
  readonly publicKeySavedAs: string | null;
  /** True when this browser can later keep the key behind a passkey. */
  readonly passkeyLater: boolean;
}

/** A screen as it is shown: what every screen has, its name, and what it alone has. */
type Shown<Name extends string, Own = unknown> = Common & { readonly screen: Name } & Own;

/**
 * Everything the voter site can show.
 *
 * A view that has no unions holds the same as one record: what every screen has, the name of
 * the screen, and one optional field for each screen that has something of its own.
 */
export type State =
  | Shown<"home", HomeScreen>
  /** The election a link names is being loaded. */
  | Shown<"opening">
  | Shown<"open-failed", OpenFailedScreen>
  | Shown<"early", EarlyScreen>
  | Shown<"closed", ClosedScreen>
  | Shown<"open", OpenScreen>
  | Shown<"unlock", UnlockScreen>
  | Shown<"passkey", PasskeyScreen>
  | Shown<"mark", MarkScreen>
  | Shown<"review", ReviewScreen>
  | Shown<"draft-failed", DraftFailedScreen>
  | Shown<"sending", SendingScreen>
  | Shown<"saved", SavedScreen>
  | Shown<"pending", PendingScreen>
  | Shown<"damaged", DamagedScreen>
  | Shown<"receipt", ReceiptScreen>
  | Shown<"no-ballot", NoBallotScreen>
  | Shown<"check", CheckScreen>
  | Shown<"result", ResultScreen>
  /**
   * The form that makes a new voting key. Problems are reported at `new-passphrase` and
   * `repeat-passphrase`.
   */
  | Shown<"enroll">
  | Shown<"backup", BackupScreen>;

/** The name of a screen. */
export type Screen = State["screen"];

/** The state of one screen. */
export type On<Name extends Screen> = Extract<State, { readonly screen: Name }>;

/** Everything a voter can ask for. Each intent is its type and what it carries. */
export type Intent =
  /* Sent by the host and by no control: the page has opened, and the voter went back or forward. */
  | { readonly type: "start" }
  | { readonly type: "history.moved" }

  /* On every screen. */
  | { readonly type: "task.choose"; readonly task: Task }
  /** The two answers to a question: keep things as they are, or go ahead. */
  | { readonly type: "question.stay" }
  | { readonly type: "question.proceed" }
  /** The voter changed a field, so a problem reported at it no longer describes it. */
  | { readonly type: "field.edit"; readonly field: Field }

  /* Finding the election. */
  | { readonly type: "code.import"; readonly file: Picked }
  | { readonly type: "election.find"; readonly code: string }
  /** Ask the service again: after a link that failed, or to see whether voting has opened. */
  | { readonly type: "election.reload" }
  /** Type the code in place of a link that failed. */
  | { readonly type: "code.enter" }
  /** This is the election in my notice. Go on. */
  | { readonly type: "election.confirm" }
  /** Back to the first screen of this election. */
  | { readonly type: "election.return" }
  /** I am done here, or this is not my election. Forget it and start over. */
  | { readonly type: "election.leave" }
  /** After the close: use my key to get my receipt again. */
  | { readonly type: "receipt.recover" }

  /* The voting key. */
  | { readonly type: "key.open"; readonly file: Picked | null; readonly passphrase: string }
  | { readonly type: "passkey.use" }
  | { readonly type: "passkey.forget" }
  | { readonly type: "passkey.save" }
  | { readonly type: "passkey.skip" }

  /* The ballot. */
  | { readonly type: "ballot.mark"; readonly contest: number; readonly choice: number }
  | { readonly type: "ballot.review" }
  /** Back to marking with every mark kept. With a contest, attention goes to it. */
  | { readonly type: "ballot.edit"; readonly contest: number | null }
  /** Open the sealed draft, compare it with my choices and discard it. */
  | { readonly type: "draft.check" }
  | { readonly type: "ballot.cast" }
  /** Send the saved ballot again, exactly as it was saved. */
  | { readonly type: "ballot.resend" }
  /** Delete the saved ballot from this device. */
  | { readonly type: "ballot.forget" }
  /** Mark a new ballot with a key that has sent one. */
  | { readonly type: "ballot.begin" }

  /* The receipt. */
  /** Ask whether the receipt of a ballot that arrived is ready. */
  | { readonly type: "receipt.fetch" }
  | { readonly type: "receipt.save" }

  /* Checking the count. */
  | { readonly type: "result.cancel" }
  | {
      readonly type: "result.check";
      readonly code: string;
      readonly receipt: Picked | null;
      readonly record: Picked | null;
    }
  /** Check without the selected receipt. `code` is what the form holds, so that it is kept. */
  | { readonly type: "receipt.deselect"; readonly code: string }
  | { readonly type: "result.another" }

  /* A new key. */
  | { readonly type: "key.create"; readonly passphrase: string; readonly repeat: string }
  | { readonly type: "key.save"; readonly part: "key" | "public-key" };

/** How a view hands an intent to the session. */
export type Send = (intent: Intent) => Promise<State>;
