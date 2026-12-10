/* Sample states of the voter site. Each one is a state the session can be in, written down as
   plain data: a story draws it, a test compares against it, and a native view is built from it.
   Everything here is made up. No key, voter or election behind it exists. */
import type { Contest, On, Organizer, Spot, Tally } from "./logic/state.ts";

/** A practice election. Voting opens on a Monday morning and closes on the Friday evening. */
const election = "Cedar County rehearsal";
const code = "1ee2afa266f9ed99a5ff4f204f16707e416db00aa27189cf4f32a0113fa0bf49";
const opens = 1796659200;
const closes = 1797048000;
/** When the service received the sample ballot, on the Wednesday. */
const received = 1796845327;
const tracker = "a70563c5587e2243ee18db5705f8abe48f8e9b411e62081462cee3c0c83f3495";
const closing = "362bfa9db40763fb5f3ecf9a36a39eb4b169aaa86ba65257a9b205e68e616529";
const receiptFile = "safevote-receipt-cedar-county-rehearsal-2026-12-09.json";

/** The protocol adds the last choice of each contest and names it in English. */
const representative: Contest = {
  name: "Representative",
  choices: ["River Chen", "Alex Taylor", "Morgan Reed", "Leave blank"],
};
const measure: Contest = {
  name: "Library improvement measure",
  choices: ["Yes", "No", "Leave blank"],
};
const contests: readonly Contest[] = [representative, measure];
/** Three voters. One of them sent a second ballot, which replaced the first. */
const totals: readonly Tally[] = [
  { ...representative, votes: [1, 1, 1, 0] },
  { ...measure, votes: [2, 1, 0] },
];
const organizer: Organizer = {
  site: "https://organizer.example/",
  registration: "https://organizer.example/register",
};

/** Nothing is running, nothing is wrong and nothing is asked. */
const calm = {
  busy: false,
  progress: null,
  problems: [],
  failure: null,
  question: null,
  unsaved: null,
  organizer: null,
} as const;
/** The screen was shown as the given visit, and attention went to its heading or to `to`. */
const shown = (
  visit: number,
  to: Spot = { part: "heading" },
): { visit: number; attention: { turn: number; to: Spot } } => ({
  visit,
  attention: { turn: visit, to },
});

/* Finding the election. */

export const home: On<"home"> = {
  ...calm,
  ...shown(1),
  screen: "home",
  task: "vote",
  step: null,
  offline: false,
  code: "",
  codeOpen: false,
};

/** The form for a code, holding a complete code. */
export const homeCode: On<"home"> = { ...home, ...shown(3), code, codeOpen: true };

/** The code is complete and is not the code of the election on this website. */
export const homeCodeWrong: On<"home"> = {
  ...home,
  ...shown(3, { part: "field", field: "code" }),
  code: "0".repeat(64),
  codeOpen: true,
  problems: [{ field: "code", reason: "election-pin-mismatch" }],
};

/** A copy of the page opened from disk. */
export const homeOffline: On<"home"> = { ...home, ...shown(2), offline: true };

export const opening: On<"opening"> = {
  ...calm,
  ...shown(1),
  screen: "opening",
  task: "vote",
  step: null,
  busy: true,
  progress: { work: "checking-link" },
};

/** The link names another election than the one on this website. */
export const openFailedMismatch: On<"open-failed"> = {
  ...calm,
  ...shown(2),
  screen: "open-failed",
  task: "vote",
  step: null,
  reason: "mismatch",
};

/** The election service could not be reached. */
export const openFailedConnection: On<"open-failed"> = {
  ...openFailedMismatch,
  reason: "connection",
};

export const early: On<"early"> = {
  ...calm,
  ...shown(2),
  screen: "early",
  task: "vote",
  step: null,
  election,
  opens,
  closes,
  notice: null,
};

/** The voter asked again, and voting has still not opened. */
export const earlyStill: On<"early"> = { ...early, ...shown(3), notice: "still-early" };

/** A ballot that was saved on this device has just been deleted. */
export const earlyDeleted: On<"early"> = {
  ...early,
  ...shown(9),
  notice: "saved-ballot-deleted",
};

export const closed: On<"closed"> = {
  ...calm,
  ...shown(2),
  screen: "closed",
  task: "vote",
  step: null,
  election,
  closes,
  notice: null,
};

/** A ballot that was saved on this device has just been deleted. */
export const closedDeleted: On<"closed"> = {
  ...closed,
  ...shown(9),
  notice: "saved-ballot-deleted",
};

export const open: On<"open"> = {
  ...calm,
  ...shown(2),
  screen: "open",
  task: "vote",
  step: 1,
  election,
  closes,
  code,
  notice: null,
};

/** A ballot that was saved on this device has just been deleted. */
export const openDeleted: On<"open"> = { ...open, ...shown(9), notice: "saved-ballot-deleted" };

/* The voting key. */

const unlock: On<"unlock"> = {
  ...calm,
  ...shown(3),
  screen: "unlock",
  task: "vote",
  step: 2,
  purpose: "vote",
  election,
  passkey: "none",
  notice: null,
};

/** The key file did not open with the passphrase that was typed. */
export const unlockWrongPassphrase: On<"unlock"> = {
  ...unlock,
  attention: { turn: 4, to: { part: "field", field: "passphrase" } },
  problems: [{ field: "passphrase", reason: "bad-key" }],
};

/** The button was pressed with no file chosen and no passphrase typed. */
export const unlockNothingEntered: On<"unlock"> = {
  ...unlock,
  attention: { turn: 4, to: { part: "problems" } },
  problems: [
    { field: "key-file", reason: "key-file" },
    { field: "passphrase", reason: "short-pass" },
  ],
};

/** This browser holds the voting key behind a passkey. */
export const unlockSavedKey: On<"unlock"> = { ...unlock, passkey: "saved", organizer };

/** The passkey that was used belongs to another voting key. */
export const unlockSavedKeyMismatch: On<"unlock"> = {
  ...unlockSavedKey,
  attention: { turn: 4, to: { part: "failure" } },
  failure: { intent: "passkey.use", code: "passkey-mismatch" },
};

/** The voter asked to remove the saved key and has not answered yet. */
export const unlockRemoveSavedKey: On<"unlock"> = {
  ...unlockSavedKey,
  busy: true,
  question: "remove-saved-key",
};

/** After the close the key only fetches the receipt of a ballot that was sent. */
export const unlockForReceipt: On<"unlock"> = { ...unlock, step: null, purpose: "receipt" };

/** This browser can keep the key behind a passkey and holds none yet. */
export const unlockPasskeyOffered: On<"unlock"> = { ...unlock, passkey: "offered" };

/** This browser could not say whether it holds the key, so it asks for the key file. */
export const unlockSavedKeyUnchecked: On<"unlock"> = {
  ...unlockPasskeyOffered,
  notice: "saved-key-unchecked",
};

/** The saved key has just been removed from this browser. */
export const unlockSavedKeyRemoved: On<"unlock"> = {
  ...unlockPasskeyOffered,
  ...shown(4),
  notice: "saved-key-removed",
};

export const passkey: On<"passkey"> = {
  ...calm,
  ...shown(4),
  screen: "passkey",
  task: "vote",
  step: 2,
  election,
  organizer,
};

/** This device cannot protect a key with a passkey. */
export const passkeyUnsupported: On<"passkey"> = {
  ...passkey,
  attention: { turn: 5, to: { part: "failure" } },
  failure: { intent: "passkey.save", code: "passkey-unsupported" },
};

/* The ballot. */

const mark: On<"mark"> = {
  ...calm,
  ...shown(5),
  screen: "mark",
  task: "vote",
  step: 3,
  election,
  closes,
  contests,
  marks: [null, null],
  replaces: false,
  notice: null,
};

/** A choice is marked in each contest. */
export const markMarked: On<"mark"> = { ...mark, marks: [0, 0], unsaved: "ballot" };

/** Review was asked for with both contests unmarked. */
export const markSkipped: On<"mark"> = {
  ...mark,
  attention: { turn: 6, to: { part: "problems" } },
  problems: [
    { field: "contest", contest: 0, reason: "missing-choice" },
    { field: "contest", contest: 1, reason: "missing-choice" },
  ],
};

/** This voting key has sent a ballot before, and a new one is being marked. */
export const markReplacing: On<"mark"> = { ...mark, ...shown(7), replaces: true };

/** The voter asked to leave with choices marked and has not answered yet. */
export const markLeaving: On<"mark"> = { ...markMarked, busy: true, question: "leave-ballot" };

/** The key has just been saved behind a passkey, and the ballot comes next. */
export const markPasskeySaved: On<"mark"> = { ...mark, notice: "passkey-saved" };

/** A sealed draft was opened and matched the choices, which are still marked. */
export const markDraftMatched: On<"mark"> = {
  ...markMarked,
  ...shown(8),
  notice: "draft-matched",
};

export const review: On<"review"> = {
  ...calm,
  ...shown(6),
  screen: "review",
  task: "vote",
  step: 4,
  election,
  contests,
  marks: [0, 0],
  replaces: false,
  unsaved: "ballot",
};

export const reviewReplacing: On<"review"> = {
  ...review,
  ...shown(8),
  marks: [1, 1],
  replaces: true,
};

export const draftFailed: On<"draft-failed"> = {
  ...calm,
  ...shown(7),
  screen: "draft-failed",
  task: "vote",
  step: null,
  election,
};

export const sending: On<"sending"> = {
  ...calm,
  ...shown(7),
  screen: "sending",
  task: "vote",
  step: 4,
  election,
  busy: true,
  progress: { work: "sending" },
};

/* A ballot that was saved for sending and has no receipt yet. */

/** No answer arrived from the election service. */
export const savedNoAnswer: On<"saved"> = {
  ...calm,
  ...shown(8),
  screen: "saved",
  task: "vote",
  step: 4,
  election,
  cause: { code: "retry" },
};

/** The service holds a different ballot in this one’s place, so this one can never be accepted. */
export const savedRefused: On<"saved"> = { ...savedNoAnswer, cause: { code: "revision-conflict" } };

/** The ballot arrived, and an archive is still confirming its copy. */
export const savedWaiting: On<"saved"> = {
  ...savedNoAnswer,
  step: 5,
  cause: { code: "waiting", again: false },
};

/** The voter asked to delete the saved ballot and has not answered yet. */
export const savedDeleting: On<"saved"> = {
  ...savedRefused,
  busy: true,
  question: "delete-saved-ballot",
};

/** The ballot was found on this device when the key was unlocked. Nothing has been tried yet. */
export const savedFound: On<"saved"> = { ...savedNoAnswer, ...shown(4), cause: { code: "saved" } };

/** The service answered with a receipt whose signature does not hold. */
export const savedInvalidReceipt: On<"saved"> = {
  ...savedNoAnswer,
  cause: { code: "invalid-receipt" },
};

/** The service answered with a receipt for another ballot. */
export const savedWrongReceipt: On<"saved"> = {
  ...savedNoAnswer,
  cause: { code: "wrong-receipt" },
};

/** The service turned the ballot away, and by its clock voting has not closed. */
export const savedOutsideWindow: On<"saved"> = {
  ...savedNoAnswer,
  cause: { code: "outside-window" },
};

/** The service turned the ballot away because voting has closed. */
export const savedClosed: On<"saved"> = { ...savedNoAnswer, cause: { code: "closed", closes } };

/** The service was too busy to take the ballot. */
export const savedBusy: On<"saved"> = { ...savedNoAnswer, cause: { code: "busy" } };

/** The service answered with something this page does not know. */
export const savedOther: On<"saved"> = { ...savedNoAnswer, cause: { code: "other" } };

/** The voter asked again, and the archive was still confirming its copy. */
export const savedWaitingAgain: On<"saved"> = {
  ...savedWaiting,
  ...shown(9),
  cause: { code: "waiting", again: true },
};

export const pending: On<"pending"> = {
  ...calm,
  ...shown(4),
  screen: "pending",
  task: "vote",
  step: 5,
  election,
  again: false,
};

/** The voter asked again, and the receipt was still not ready. */
export const pendingAgain: On<"pending"> = { ...pending, ...shown(5), again: true };

export const damaged: On<"damaged"> = {
  ...calm,
  ...shown(4),
  screen: "damaged",
  task: "vote",
  step: null,
  election,
};

/* The receipt. */

/** Straight after sending. The receipt is not saved yet. */
export const receipt: On<"receipt"> = {
  ...calm,
  ...shown(8),
  screen: "receipt",
  task: "vote",
  step: 5,
  election,
  origin: "sent",
  received,
  tracker,
  savedAs: null,
  markNew: false,
  notice: null,
  copyKept: false,
  unsaved: "receipt",
};

export const receiptSaved: On<"receipt"> = { ...receipt, savedAs: receiptFile, unsaved: null };

/** A key that has been used was unlocked while voting is open. */
export const receiptReturning: On<"receipt"> = {
  ...receipt,
  ...shown(4),
  step: null,
  origin: "returning",
  markNew: true,
  unsaved: null,
};

/** The receipt was fetched again after the close. */
export const receiptRecovered: On<"receipt"> = {
  ...receipt,
  ...shown(4),
  step: null,
  origin: "recovered",
};

/** The voter asked to leave before saving the receipt and has not answered yet. */
export const receiptLeaving: On<"receipt"> = { ...receipt, busy: true, question: "leave-receipt" };

/** The key was saved behind a passkey, and it has sent a ballot before. */
export const receiptPasskeySaved: On<"receipt"> = {
  ...receiptReturning,
  ...shown(5),
  notice: "passkey-saved",
};

/** The copy kept for sending again could not be removed from this device. */
export const receiptCopyKept: On<"receipt"> = { ...receipt, copyKept: true };

export const noBallot: On<"no-ballot"> = {
  ...calm,
  ...shown(4),
  screen: "no-ballot",
  task: "vote",
  step: null,
  election,
};

/* Checking the count. */

const check: On<"check"> = {
  ...calm,
  ...shown(3),
  screen: "check",
  task: "verify",
  step: null,
  offline: false,
  code,
  selected: false,
};

/** Voting has closed and this website has not published the result yet. */
export const checkNotPublished: On<"check"> = {
  ...check,
  attention: { turn: 4, to: { part: "failure" } },
  failure: { intent: "result.check", code: "result-after-close", closes },
};

/** A copy of the page opened from disk, which checks a record from a file. */
export const checkOffline: On<"check"> = { ...check, ...shown(1), offline: true, code: "" };

/** The receipt this page received last is the one to check. */
export const checkSelected: On<"check"> = { ...check, ...shown(9), selected: true };

/** The voter can stop a long check and keep the selected receipt. */
export const checkCounting: On<"check"> = {
  ...checkSelected,
  busy: true,
  progress: { work: "checking-ballots", checked: 25 },
};

/** The receipt matches a ballot in the count, which this website publishes. */
export const resultCounted: On<"result"> = {
  ...calm,
  ...shown(4),
  screen: "result",
  task: "verify",
  step: null,
  outcome: "counted",
  saveReceipt: false,
  savedAs: null,
  election,
  voters: 3,
  ballots: 4,
  contests: totals,
  closing,
  record: "/record",
};

/** A later ballot from the same key counted. The record was read from a file. */
export const resultSuperseded: On<"result"> = {
  ...resultCounted,
  outcome: "superseded",
  record: null,
};

/** The totals alone, with no receipt. */
export const resultTotals: On<"result"> = { ...resultCounted, outcome: "not-requested" };

/** The receipt is for a ballot that is missing from the record. */
export const resultOutsideClose: On<"result"> = {
  ...resultCounted,
  outcome: "outside-close",
  saveReceipt: true,
};

/** The voter downloaded the disputed receipt to keep for the organizer. */
export const resultSaved: On<"result"> = { ...resultOutsideClose, savedAs: receiptFile };

/** The record holds a different ballot in the place the receipt names. */
export const resultSlotConflict: On<"result"> = {
  ...resultCounted,
  outcome: "slot-conflict",
  saveReceipt: true,
};

/* A new key. */

export const enroll: On<"enroll"> = {
  ...calm,
  ...shown(2),
  screen: "enroll",
  task: "enroll",
  step: null,
};

/** The two passphrases that were typed differ. */
export const enrollDifferent: On<"enroll"> = {
  ...enroll,
  attention: { turn: 3, to: { part: "field", field: "repeat-passphrase" } },
  problems: [{ field: "repeat-passphrase", reason: "different-passphrases" }],
};

/** The organizer of this election asks for an account code, and the page says where to get one. */
export const enrollInvited: On<"enroll"> = { ...enroll, organizer };

/** Both files of the new key are saved. */
export const backup: On<"backup"> = {
  ...calm,
  ...shown(3),
  screen: "backup",
  task: "enroll",
  step: null,
  publicKey:
    "b49a7099cd46eb9669e28db79c551a9f3ef37f5a932da8b56b30410bb2cafc818e6ee4b8cbb2cf5a932a2e857a4185f70d93fc11f91f1abb83d916bdd3ee2af6b068457514d955307943c81f67f36b5d77c4beaa893ae694384a267862484fed4ed2d0bdfe33f34d57a63101d3fc32b61e113a6abed18f96fa5207d256a9d29e4dea79f52bcda3d7f62a967507eae25d878e4d3430e1d9974bd4448eee0d7fd0887a1ce1d4bcffce19642535eff94806f10c562fa32dab948f614529f8a81ec588d34f72fde355b365d998c1902bda55eb187bd319be19df3d6752482022c240131964e2f88fe4fa932a2e81752be3d415209cf3cae129a3475629243b3c3839",
  keySavedAs: "safevote-voting-key.json",
  publicKeySavedAs: "safevote-public-key.json",
  passkeyLater: false,
};

/** This browser can keep the key behind a passkey later, at the first unlock. */
export const backupPasskeyLater: On<"backup"> = { ...backup, passkeyLater: true };

/** The voter asked to leave before saving either file and has not answered yet. */
export const backupLeaving: On<"backup"> = {
  ...backup,
  keySavedAs: null,
  publicKeySavedAs: null,
  busy: true,
  question: "leave-files",
  unsaved: "files",
};
