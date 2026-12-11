// Synthetic elections only. Every call starts from the caller's exact frozen
// SVA1, reconstructs each request in Lean and rechecks even committed replies.
import {
  checkClose,
  checkCount,
  prepareVotingClose,
  prepareCanvassClose,
  proposeClose,
  proposeCount,
  type SignedRow,
} from "./close.ts";
import type { Guardians, Operators, Outcome } from "./operator.ts";
import { frame, matchSignedRow, verifyHead, type Head, type Pins } from "./recording.ts";
import { finishSum, prepareSum, rehearseSum, type SumResult } from "./sum.ts";

/** One journal per frozen election. Both operations reject a different
 * request at the same stage. save atomically inserts if absent and returns
 * the durable winner, which may differ from this caller's randomized reply.
 * Never hold a database transaction across a signer or verifier call. */
export interface Journal<S extends string = string> {
  readonly read: (stage: S, request: Buffer) => Promise<Uint8Array | undefined>;
  readonly save: (stage: S, request: Buffer, response: Buffer) => Promise<Uint8Array>;
}

export type SigningStage =
  | "voting"
  | "canvass"
  | "close-witness"
  | "guardians"
  | "counts"
  | "count-witness";
export type VotingStage = "freeze" | SigningStage;
export type Mode = "rehearsal" | "external";

/** read must reserve an absent request before returning undefined. The
 * signing guards receive the same framed request and stage. validated sees
 * only a checked winner, including one returned by read, and must confirm
 * both durable copies before the next stage or return to the caller. */
export interface VotingJournal extends Journal<VotingStage> {
  beforeSigning(request: Buffer, stage: SigningStage): Promise<void>;
  afterSigning(request: Buffer, stage: SigningStage): Promise<void>;
  validated(stage: VotingStage, request: Buffer, response: Buffer): Promise<void>;
}

// Reject a plain journal at the guarded boundary before read can reserve
// anything or save a freeze sentinel.
function requireGuards(journal: VotingJournal) {
  if (
    !journal ||
    typeof journal.beforeSigning !== "function" ||
    typeof journal.afterSigning !== "function" ||
    typeof journal.validated !== "function"
  )
    throw Error("custody-unsupported");
}

const packet = 16 * 1024 * 1024;
const header = 1024 * 1024;
type Dispatch = (call: () => Promise<Uint8Array> | Uint8Array) => Promise<Buffer>;

function copy(data: Uint8Array, max = packet): Buffer {
  if (!(data instanceof Uint8Array) || !data.length || data.length > max)
    throw Error("limits.exceeded");
  const result = Buffer.alloc(data.length);
  result.set(data);
  return result;
}

function steps(journal: Journal<VotingStage>, context: Buffer, hooks?: VotingJournal) {
  return async function step<T>(
    stage: VotingStage,
    raw: Buffer,
    issue: (dispatch: Dispatch) => Promise<Uint8Array> | Uint8Array,
    validate: (bytes: Buffer) => Promise<T> | T,
  ): Promise<T> {
    const request = Buffer.concat([context, frame(Buffer.from(stage)), frame(raw)]);
    const key = () => copy(request, packet + 1024);
    const stored = await journal.read(stage, key());
    let winner: Buffer;
    let checked: T;
    if (stored !== undefined) {
      winner = copy(stored);
      checked = await validate(winner);
    } else {
      // One counts request can require multiple callbacks. Check the same
      // durable intent around each dispatch, including between contests.
      const dispatch: Dispatch = async (call) => {
        if (stage === "freeze") throw Error("custody-unsupported");
        if (hooks) await hooks.beforeSigning(key(), stage);
        const reply = copy(await call());
        if (hooks) await hooks.afterSigning(key(), stage);
        return reply;
      };
      const candidate = copy(await issue(dispatch));
      // No candidate may be chosen before validation. A concurrent winner
      // determines the next statement, even when our own reply was valid.
      checked = await validate(candidate);
      winner = copy(await journal.save(stage, key(), copy(candidate)));
      if (!winner.equals(candidate)) checked = await validate(winner);
    }
    if (hooks) await hooks.validated(stage, key(), copy(winner));
    return checked;
  };
}

function statements(sum: SumResult): Buffer {
  const fields = sum.statements.map((s) => frame(s));
  if (fields.reduce((n, f) => n + f.length, 0) > packet) throw Error("limits.exceeded");
  return Buffer.concat(fields);
}

// Count authorization is checked by Lean for the entire batch. If interrupted
// before that batch commits, its signers can be called again. No witness is
// requested until the complete validated batch has committed.
async function signRows(
  dispatch: Dispatch,
  sign: Operators["count"],
  messages: readonly Buffer[],
  max: number,
): Promise<Buffer> {
  let remaining = packet;
  const fields: Buffer[] = [];
  for (const message of messages) {
    const pair = await dispatch(async () => {
      const row = await sign(copy(message));
      const entry = frame(row.entry, Math.min(65535, remaining - 8));
      const body = frame(row.body, Math.min(max, remaining - entry.length - 4));
      return Buffer.concat([entry, body]);
    });
    fields.push(pair);
    remaining -= pair.length;
  }
  return Buffer.concat(fields);
}

async function rows(
  pins: Pins,
  bytes: Buffer,
  messages: readonly Buffer[],
  max: number,
): Promise<SignedRow[]> {
  let offset = 0;
  function field(limit: number) {
    if (offset + 4 > bytes.length) throw Error("journal-corrupt");
    const n = bytes.readUInt32BE(offset);
    offset += 4;
    if (!n || n > limit || offset + n > bytes.length) throw Error("journal-corrupt");
    const start = offset;
    offset += n;
    return bytes.subarray(start, offset);
  }
  const result: SignedRow[] = [];
  for (const message of messages) {
    const entry = field(65535);
    const body = field(max);
    await matchSignedRow(pins, message, entry, body);
    result.push({ entry, body });
  }
  if (offset !== bytes.length) throw Error("journal-corrupt");
  return result;
}

/** The first frame of every stage request. */
export function closeContext(pins: Pins, head: Head, mode: Mode): Buffer {
  if (mode !== "rehearsal" && mode !== "external") throw Error("invalid-guardians");
  return frame(
    Buffer.from(
      JSON.stringify(["finalize-1", pins.definition, pins.election, head.size, head.root, mode]),
    ),
  );
}

async function votingStages(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  mode: Mode,
  voting: Operators["voting"],
  journal: Journal<VotingStage>,
  hooks?: VotingJournal,
) {
  const trusted = { definition: pins.definition, election: pins.election };
  const { size, root } = frozen;
  const history = copy(frozen.history);
  const context = closeContext(trusted, { size, root }, mode);
  const head = await verifyHead(trusted, history);
  if (head.size !== size || head.root !== root) throw Error("stale-head");
  const step = steps(journal, context, hooks);
  await step(
    "freeze",
    history,
    () => Buffer.of(1),
    (bytes) => {
      if (!bytes.equals(Buffer.of(1))) throw Error("journal-corrupt");
    },
  );

  const first = await prepareVotingClose(trusted, history);
  const { vote, second } = await step(
    "voting",
    first,
    (dispatch) => signRows(dispatch, voting, [first], header),
    async (bytes) => {
      const [row] = await rows(trusted, bytes, [first], header);
      if (!row) throw Error("journal-corrupt");
      return { vote: row, second: await prepareCanvassClose(trusted, history, row) };
    },
  );
  return { trusted, history, context, vote, second };
}

/** Stop after checking the winning voting close. No canvass signature
 * is requested. The caller supplies the independent custody journal. */
export async function prepareCanvass(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  mode: Mode,
  voting: Operators["voting"],
  journal: VotingJournal,
): Promise<Buffer> {
  requireGuards(journal);
  return (await votingStages(pins, frozen, mode, voting, journal, journal)).second;
}

async function closeStages(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  mode: Mode,
  ops: Pick<Operators, "voting" | "canvass" | "witness">,
  journal: Journal<VotingStage>,
  hooks?: VotingJournal,
) {
  const { voting, canvass, witness } = ops;
  const { trusted, history, context, vote, second } = await votingStages(
    pins,
    frozen,
    mode,
    voting,
    journal,
    hooks,
  );
  const step = steps(journal, context, hooks);
  const { end, closeText } = await step(
    "canvass",
    second,
    (dispatch) => signRows(dispatch, canvass, [second], header),
    async (bytes) => {
      const [row] = await rows(trusted, bytes, [second], header);
      if (!row) throw Error("journal-corrupt");
      return { end: row, closeText: await proposeClose(trusted, history, vote, row) };
    },
  );
  const closed = await step(
    "close-witness",
    closeText,
    (dispatch) => dispatch(() => witness(copy(closeText))),
    (note) => checkClose(trusted, history, vote, end, note),
  );
  return { trusted, context, closed };
}

/** Stop at the Lean-checked SVT1 after acknowledging the winning close
 * checkpoint. No guardian or count operation is available through this port. */
export async function prepareClosed(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  mode: Mode,
  ops: Pick<Operators, "voting" | "canvass" | "witness">,
  journal: VotingJournal,
): Promise<Buffer> {
  requireGuards(journal);
  return (await closeStages(pins, frozen, mode, ops, journal, journal)).closed;
}

/** Resume from the first missing response. The literal rehearsal option
 * uses only the public test exponents, never as fallback for an external
 * guardian failure. An already complete journal requires no signing keys. */
export async function finalize(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ops: Operators,
  journal: Journal,
  guardians: Guardians | "rehearsal",
): Promise<Outcome> {
  // A guarded journal requires its signing and acknowledgement hooks.
  // Refuse untyped callers before the first read can reserve a request.
  if ("beforeSigning" in journal || "afterSigning" in journal || "validated" in journal)
    throw Error("custody-unsupported");
  return tallyStages(pins, frozen, ops, journal, guardians);
}

/** Guard every external signer and the complete guardian response. A failed
 * counts batch may repeat individual signatures until a verified batch wins. */
export async function prepareGuardedTally(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ops: Operators,
  journal: VotingJournal,
  guardians: Guardians | "rehearsal",
): Promise<Outcome> {
  requireGuards(journal);
  return tallyStages(pins, frozen, ops, journal, guardians, journal);
}

async function tallyStages(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ops: Operators,
  journal: Journal<VotingStage>,
  guardians: Guardians | "rehearsal",
  hooks?: VotingJournal,
): Promise<Outcome> {
  const { voting, canvass, count, witness } = ops;
  if (guardians !== "rehearsal" && typeof guardians !== "function")
    throw Error("invalid-guardians");
  const mode = guardians === "rehearsal" ? "rehearsal" : "external";
  const { trusted, context, closed } = await closeStages(
    pins,
    frozen,
    mode,
    { voting, canvass, witness },
    journal,
    hooks,
  );
  const step = steps(journal, context, hooks);

  // The guardian request is derived from exactly this verified SVT1, including
  // the chosen checkpoint note. The rehearsal has deterministic public proofs.
  let sum: SumResult;
  if (guardians === "rehearsal") {
    const generated = await rehearseSum(trusted, closed);
    const expected = statements(generated);
    sum = await step(
      "guardians",
      closed,
      () => expected,
      (stored) => {
        if (!stored.equals(expected)) throw Error("journal-corrupt");
        return generated;
      },
    );
  } else {
    const request = await prepareSum(trusted, closed);
    const { canvassRoot, counted } = request;
    const contests = request.contests.length;
    sum = await step(
      "guardians",
      closed,
      (dispatch) => dispatch(() => guardians(request)),
      async (stored) => {
        const result = await finishSum(trusted, closed, stored);
        if (
          result.canvassRoot !== canvassRoot ||
          result.counted !== counted ||
          result.statements.length !== contests
        )
          throw Error("verifier-failure");
        return result;
      },
    );
  }
  const { counts, countText } = await step(
    "counts",
    statements(sum),
    (dispatch) => signRows(dispatch, count, sum.statements, packet),
    async (bytes) => {
      const batch = await rows(trusted, bytes, sum.statements, packet);
      return { counts: batch, countText: await proposeCount(trusted, closed, batch) };
    },
  );
  const tally = await step(
    "count-witness",
    countText,
    (dispatch) => dispatch(() => witness(copy(countText))),
    (note) => checkCount(trusted, closed, note, counts),
  );
  return { closed, tally };
}
