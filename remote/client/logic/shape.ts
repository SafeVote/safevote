/* What may occur on each screen, and whether a state keeps to it.

   The type of a state says what every screen has and what each screen alone has. It does not say
   which task a screen belongs to, which steps it can be, where a problem can be reported on it,
   which questions it asks, what leaving it can lose or which notices it shows. The table below
   says so, as data, for whoever writes a view or reads a state.

   `faults` holds a state against the table and against the rules that tie one field of a state
   to another. A state the session emits has no fault. */
import type {
  Common,
  ErrorCode,
  Intent,
  On,
  Problem,
  Progress,
  Question,
  Screen,
  State,
  Step,
  Task,
  Unsaved,
} from "./state.ts";

/** What one screen alone has. */
type Own<Name extends Screen> = Omit<On<Name>, keyof Common | "screen">;

/** The notices one screen can show. */
type NoticeOf<Name extends Screen> =
  Own<Name> extends { readonly notice: infer Code } ? NonNullable<Code> : never;

/** What may occur on one screen. */
export interface Shape {
  readonly task: Task;
  /** The steps of voting the screen can be. Null is a screen outside the five steps. */
  readonly steps: readonly (Step | null)[];
  /** Where a problem can be reported. `contest` is any contest of the ballot. */
  readonly fields: readonly Problem["field"][];
  readonly questions: readonly Question[];
  /** What leaving the screen can lose. */
  readonly unsaved: readonly Unsaved[];
  /** The notices the screen can show. */
  readonly notices: readonly string[];
  /** The fields the screen alone has. Every one is present in every state of the screen. */
  readonly own: readonly string[];
}

/** The table. A notice or a field that the type of a screen does not have does not compile. */
export type Shapes = {
  readonly [Name in Screen]: Shape & {
    readonly notices: readonly NoticeOf<Name>[];
    readonly own: readonly (keyof Own<Name>)[];
  };
};

export const shapes: Shapes = {
  home: {
    task: "vote",
    steps: [null],
    fields: ["code"],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["offline", "code", "codeOpen"],
  },
  opening: {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: [],
  },
  "open-failed": {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["reason"],
  },
  early: {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: ["still-early", "saved-ballot-deleted"],
    own: ["election", "opens", "closes", "notice"],
  },
  closed: {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: ["saved-ballot-deleted"],
    own: ["election", "closes", "notice"],
  },
  open: {
    task: "vote",
    steps: [1],
    fields: [],
    questions: [],
    unsaved: [],
    notices: ["saved-ballot-deleted"],
    own: ["election", "closes", "code", "notice"],
  },
  unlock: {
    task: "vote",
    steps: [2, null],
    fields: ["key-file", "passphrase"],
    questions: ["remove-saved-key"],
    unsaved: [],
    notices: ["saved-key-unchecked", "saved-key-removed"],
    own: ["purpose", "election", "passkey", "notice"],
  },
  passkey: {
    task: "vote",
    steps: [2, null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["election"],
  },
  mark: {
    task: "vote",
    steps: [3],
    fields: ["contest"],
    questions: ["leave-ballot"],
    unsaved: ["ballot"],
    notices: ["passkey-saved", "draft-matched"],
    own: ["election", "closes", "contests", "marks", "replaces", "notice"],
  },
  review: {
    task: "vote",
    steps: [4],
    fields: [],
    questions: ["leave-ballot"],
    unsaved: ["ballot"],
    notices: [],
    own: ["election", "contests", "marks", "replaces"],
  },
  "draft-failed": {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["election"],
  },
  sending: {
    task: "vote",
    steps: [4],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["election"],
  },
  saved: {
    task: "vote",
    steps: [4, 5],
    fields: [],
    questions: ["delete-saved-ballot"],
    unsaved: [],
    notices: [],
    own: ["election", "cause"],
  },
  pending: {
    task: "vote",
    steps: [5],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["election", "again"],
  },
  damaged: {
    task: "vote",
    steps: [null],
    fields: [],
    questions: ["delete-saved-ballot"],
    unsaved: [],
    notices: [],
    own: ["election"],
  },
  receipt: {
    task: "vote",
    steps: [5, null],
    fields: [],
    questions: ["leave-receipt"],
    unsaved: ["receipt"],
    notices: ["passkey-saved"],
    own: ["election", "origin", "received", "tracker", "savedAs", "markNew", "notice", "copyKept"],
  },
  "no-ballot": {
    task: "vote",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["election"],
  },
  check: {
    task: "verify",
    steps: [null],
    fields: ["code", "receipt-file", "record-file"],
    questions: [],
    unsaved: [],
    notices: [],
    own: ["offline", "code", "selected"],
  },
  result: {
    task: "verify",
    steps: [null],
    fields: [],
    questions: [],
    unsaved: [],
    notices: [],
    own: [
      "outcome",
      "saveReceipt",
      "savedAs",
      "election",
      "voters",
      "ballots",
      "contests",
      "closing",
      "record",
    ],
  },
  enroll: {
    task: "enroll",
    steps: [null],
    fields: ["new-passphrase", "repeat-passphrase"],
    questions: [],
    unsaved: [],
    notices: [],
    own: [],
  },
  backup: {
    task: "enroll",
    steps: [null],
    fields: [],
    questions: ["leave-files"],
    unsaved: ["files"],
    notices: [],
    own: ["publicKey", "keySavedAs", "publicKeySavedAs", "passkeyLater"],
  },
};

/** What every screen has, by name. */
const common: readonly (keyof Common)[] = [
  "visit",
  "task",
  "step",
  "busy",
  "progress",
  "problems",
  "failure",
  "question",
  "attention",
  "unsaved",
  "organizer",
];

/** What can be wrong at each place a problem is reported. */
const reasons: {
  readonly [Place in Problem["field"]]: readonly Extract<
    Problem,
    { readonly field: Place }
  >["reason"][];
} = {
  code: ["bad-code", "election-pin-mismatch"],
  "key-file": ["key-file"],
  passphrase: ["short-pass", "bad-key"],
  "receipt-file": ["receipt-file"],
  "record-file": ["record-file"],
  "new-passphrase": ["passphrase-too-short"],
  "repeat-passphrase": ["different-passphrases"],
  contest: ["missing-choice"],
};

/** Every kind of work a progress line can name. One that is missing here does not compile. */
const works: Readonly<Record<Progress["work"], true>> = {
  "reading-code": true,
  "checking-code": true,
  "checking-link": true,
  "checking-key": true,
  "waiting-passkey": true,
  "removing-saved-key": true,
  sealing: true,
  sending: true,
  "checking-draft": true,
  "fetching-receipt": true,
  "checking-record": true,
  "creating-key": true,
  "checking-ballots": true,
};

const errorCodes: Readonly<Record<ErrorCode, true>> = {
  "election-pin-mismatch": true,
  "unknown-key": true,
  "outside-window": true,
  "revision-conflict": true,
  unavailable: true,
  "passphrase-too-short": true,
  "passkey-unsupported": true,
  "passkey-cancelled": true,
  "passkey-missing": true,
  "passkey-unavailable": true,
  "passkey-mismatch": true,
  "invalid-receipt": true,
  "wrong-receipt": true,
  "bad-key": true,
  "bad-code": true,
  "invalid-draft": true,
  connection: true,
  retry: true,
  "local-storage": true,
  record: true,
  "status-expired": true,
  "invalid-randomness": true,
  "invalid-status-proof": true,
  "invalid-status": true,
  "key-file": true,
  "receipt-file": true,
  "record-file": true,
  "different-passphrases": true,
  "short-pass": true,
  "missing-choice": true,
  "corrupt-pending": true,
  busy: true,
  fallback: true,
};

/** Whether a failure of this cause has words of its own in the catalogue. */
export const isErrorCode = (code: string): code is ErrorCode => Object.hasOwn(errorCodes, code);

const intents: Readonly<Record<Intent["type"], true>> = {
  start: true,
  "history.moved": true,
  "task.choose": true,
  "question.stay": true,
  "question.proceed": true,
  "field.edit": true,
  "code.import": true,
  "election.find": true,
  "election.reload": true,
  "code.enter": true,
  "election.confirm": true,
  "election.return": true,
  "election.leave": true,
  "receipt.recover": true,
  "key.open": true,
  "passkey.use": true,
  "passkey.forget": true,
  "passkey.save": true,
  "passkey.skip": true,
  "ballot.mark": true,
  "ballot.review": true,
  "ballot.edit": true,
  "draft.check": true,
  "ballot.cast": true,
  "ballot.resend": true,
  "ballot.forget": true,
  "ballot.begin": true,
  "receipt.fetch": true,
  "receipt.save": true,
  "result.cancel": true,
  "result.check": true,
  "receipt.deselect": true,
  "result.another": true,
  "key.create": true,
  "key.save": true,
};

/** What each question about leaving is asked to protect. */
const guarded: Readonly<Partial<Record<Question, Unsaved>>> = {
  "leave-ballot": "ballot",
  "leave-receipt": "receipt",
  "leave-files": "files",
};

const count = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const within = (index: number, length: number): boolean => count(index) && index < length;
const has = (list: readonly unknown[], value: unknown): boolean => list.includes(value);
const show = (value: unknown): string => JSON.stringify(value) ?? "nothing";

/** The faults among what a screen alone has, and in how it fits what every screen has. */
function own(state: State): string[] {
  const found: string[] = [];
  const no = (ok: boolean, fault: string): void => {
    if (!ok) found.push(fault);
  };
  switch (state.screen) {
    case "home":
    case "open-failed":
    case "early":
    case "closed":
    case "open":
    case "passkey":
    case "draft-failed":
    case "pending":
    case "damaged":
    case "no-ballot":
    case "check":
    case "enroll":
      break;
    case "opening":
      no(state.busy && state.progress?.work === "checking-link", "it shows no work under way");
      break;
    case "sending":
      no(state.busy && state.progress?.work === "sending", "it shows no work under way");
      break;
    case "unlock":
      no((state.step === 2) === (state.purpose === "vote"), "its step does not fit its purpose");
      no(
        state.passkey !== "offered" || state.purpose === "vote",
        "a passkey is offered where only a receipt is fetched",
      );
      no(
        state.question !== "remove-saved-key" || state.passkey === "saved",
        "it asks to remove a saved key that is not there",
      );
      break;
    case "mark": {
      no(state.marks.length === state.contests.length, "it has not one mark for each contest");
      for (const [index, mark] of state.marks.entries())
        no(
          mark === null || within(mark, state.contests[index]?.choices.length ?? 0),
          `mark ${index} is no choice of its contest`,
        );
      no(
        (state.unsaved === "ballot") === state.marks.some((mark) => mark !== null),
        "what leaving would lose does not fit its marks",
      );
      break;
    }
    case "review":
      no(state.marks.length === state.contests.length, "it has not one mark for each contest");
      for (const [index, mark] of state.marks.entries())
        no(
          within(mark, state.contests[index]?.choices.length ?? 0),
          `mark ${index} is no choice of its contest`,
        );
      no(state.unsaved === "ballot", "leaving it would lose nothing");
      break;
    case "saved":
      no(
        (state.step === 5) === (state.cause.code === "waiting"),
        "its step does not fit its cause",
      );
      no(
        state.question === null || state.cause.code !== "waiting",
        "it asks to delete a ballot that has arrived",
      );
      break;
    case "receipt":
      no((state.step === 5) === (state.origin === "sent"), "its step does not fit its origin");
      no(!state.markNew || state.origin === "returning", "only a returning voter marks anew");
      no(!state.copyKept || state.origin === "sent", "only a ballot sent just now keeps a copy");
      no(
        state.unsaved === null || (state.savedAs === null && state.origin !== "returning"),
        "leaving would lose a receipt that is saved or that the voter may have",
      );
      break;
    case "result":
      no(
        !state.saveReceipt ||
          state.outcome === "outside-close" ||
          state.outcome === "slot-conflict",
        "it offers to save a receipt that the record does not dispute",
      );
      no(state.savedAs === null || state.saveReceipt, "it confirms saving an unavailable receipt");
      no(count(state.voters) && count(state.ballots), "it counts less than nothing");
      for (const contest of state.contests)
        no(
          contest.votes.length === contest.choices.length && contest.votes.every(count),
          `${show(contest.name)} has not one count for each choice`,
        );
      break;
    case "backup":
      no(
        (state.unsaved === "files") ===
          (state.keySavedAs === null || state.publicKeySavedAs === null),
        "what leaving would lose does not fit the files that are saved",
      );
      break;
  }
  return found;
}

/**
 * Everything that is wrong with a state, each fault as a short line. Empty for a state that is
 * well-formed. The lines are for a person who reads a failed test.
 */
export function faults(state: State): string[] {
  const shape: Shape = shapes[state.screen];
  const found: string[] = [];
  const no = (ok: boolean, fault: string): void => {
    if (!ok) found.push(fault);
  };

  // Every field is always present, and nothing else is.
  const expected = new Set<string>([...common, "screen", ...shape.own]);
  for (const name of expected) no(Object.hasOwn(state, name), `${name} is missing`);
  for (const [name, value] of Object.entries(state)) {
    no(expected.has(name), `${name} is no field of this screen`);
    no(value !== undefined, `${name} is undefined`);
  }

  no(count(state.visit), "visit is no count");
  no(count(state.attention.turn), "the turn of attention is no count");
  no(state.attention.turn >= state.visit, "attention was not called when the screen was shown");
  no(state.task === shape.task, `it belongs to ${shape.task}, not to ${state.task}`);
  no(has(shape.steps, state.step), `it is never step ${show(state.step)}`);

  const progress = state.progress;
  if (progress !== null) {
    no(state.busy, "it shows work and is not busy");
    no(Object.hasOwn(works, progress.work), `${show(progress.work)} is no kind of work`);
    if (progress.work === "checking-ballots")
      no(count(progress.checked), "it has checked less than nothing");
  }

  const places = new Set<string>();
  for (const problem of state.problems) {
    const place =
      problem.field === "contest" ? `contest ${problem.contest}` : `field ${problem.field}`;
    no(has(shape.fields, problem.field), `a problem is reported at ${place}, which it has not`);
    no(
      has(reasons[problem.field] ?? [], problem.reason),
      `${show(problem.reason)} cannot be wrong at ${place}`,
    );
    no(!places.has(place), `two problems are reported at ${place}`);
    places.add(place);
    if (problem.field === "contest")
      no(
        state.screen === "mark" && within(problem.contest, state.contests.length),
        `${place} is not on the ballot`,
      );
  }

  const failure = state.failure;
  if (failure !== null) {
    no(state.problems.length === 0, "it reports a failure and problems at once");
    no(
      failure.intent === null || Object.hasOwn(intents, failure.intent),
      `${show(failure.intent)} is no intent`,
    );
    if (failure.code === "result-before-close" || failure.code === "result-after-close")
      no(count(failure.closes), "the result has no time to wait for");
    else no(isErrorCode(failure.code), `${show(failure.code)} is no failure the catalogue names`);
  }

  const question = state.question;
  if (question !== null) {
    no(has(shape.questions, question), `it never asks ${question}`);
    const lost = guarded[question];
    no(lost === undefined || state.unsaved === lost, `it asks ${question} with nothing to lose`);
  }
  no(
    state.unsaved === null || has(shape.unsaved, state.unsaved),
    `leaving it never loses ${show(state.unsaved)}`,
  );

  const to = state.attention.to;
  if (to.part === "field")
    no(has(shape.fields, to.field), `attention is called to field ${to.field}, which it has not`);
  if (to.part === "contest")
    no(
      state.screen === "mark" && within(to.contest, state.contests.length),
      `attention is called to contest ${to.contest}, which is not on the ballot`,
    );

  if ("notice" in state)
    no(
      state.notice === null || has(shape.notices, state.notice),
      `it never shows the notice ${show(state.notice)}`,
    );

  return [...found, ...own(state)].map((fault) => `${state.screen}: ${fault}`);
}
