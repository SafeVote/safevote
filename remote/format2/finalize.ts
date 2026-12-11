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
import type { BoundCountSigner } from "./count-signer-client.ts";
import { withCountStream } from "./count-stream.ts";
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
  beforeSigning(request: Buffer, stage: SigningStage, prior?: readonly Buffer[]): Promise<void>;
  afterSigning(request: Buffer, stage: SigningStage, prior?: readonly Buffer[]): Promise<void>;
  /** Required only for tallying. Each item is one framed entry and body.
   * Append must commit against the entire exact prior before it resolves. */
  countProgress?(request: Buffer): Promise<Buffer[]>;
  appendCount?(request: Buffer, prior: readonly Buffer[], pair: Buffer): Promise<void>;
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
type TallyOperators = Omit<Operators, "count"> & { count: Operators["count"] | BoundCountSigner };

type Dispatch = (
  call: () => Promise<Uint8Array> | Uint8Array,
  prior?: readonly Buffer[],
) => Promise<Buffer>;

function copyPairs(pairs: readonly Buffer[]) {
  return pairs.map((pair) => Buffer.from(pair));
}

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
    issue: (dispatch: Dispatch, key: () => Buffer) => Promise<Uint8Array> | Uint8Array,
    validate: (bytes: Buffer) => Promise<T> | T,
    afterValidation?: (request: Buffer, checked: T) => Promise<void>,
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
      const dispatch: Dispatch = async (call, prior) => {
        if (stage === "freeze") throw Error("custody-unsupported");
        if (hooks) await hooks.beforeSigning(key(), stage, prior && copyPairs(prior));
        const reply = copy(await call());
        if (hooks) await hooks.afterSigning(key(), stage, prior && copyPairs(prior));
        return reply;
      };
      const candidate = copy(await issue(dispatch, key));
      // No candidate may be chosen before validation. A concurrent winner
      // determines the next statement, even when our own reply was valid.
      checked = await validate(candidate);
      winner = copy(await journal.save(stage, key(), copy(candidate)));
      if (!winner.equals(candidate)) {
        // Guarded counts compact only the exact independently retained pairs.
        if (hooks && stage === "counts") throw Error("custody-mismatch");
        checked = await validate(winner);
      }
    }
    if (hooks) await hooks.validated(stage, key(), copy(winner));
    if (afterValidation) await afterValidation(key(), checked);
    return checked;
  };
}

function statements(sum: SumResult): Buffer {
  const fields = sum.statements.map((s) => frame(s));
  if (fields.reduce((n, f) => n + f.length, 0) > packet) throw Error("limits.exceeded");
  return Buffer.concat(fields);
}

async function signPair(
  sign: Operators["count"],
  message: Buffer,
  max: number,
  remaining: number,
): Promise<Buffer> {
  const row = await sign(copy(message));
  const entry = frame(row.entry, Math.min(65535, remaining - 8));
  const body = frame(row.body, Math.min(max, remaining - entry.length - 4));
  return Buffer.concat([entry, body]);
}

// Ordinary counts still retain one complete verified batch.
async function signRows(
  dispatch: Dispatch,
  sign: Operators["count"],
  messages: readonly Buffer[],
  max: number,
): Promise<Buffer> {
  let remaining = packet;
  const fields: Buffer[] = [];
  for (const message of messages) {
    const pair = await dispatch(() => signPair(sign, message, max, remaining));
    fields.push(pair);
    remaining -= pair.length;
  }
  return Buffer.concat(fields);
}

export function pairAt(
  bytes: Buffer,
  offset: number,
  max: number,
): { entry: Buffer; body: Buffer; next: number } {
  function field(limit: number) {
    if (offset + 4 > bytes.length) throw Error("journal-corrupt");
    const n = bytes.readUInt32BE(offset);
    offset += 4;
    if (!n || n > limit || offset + n > bytes.length) throw Error("journal-corrupt");
    const start = offset;
    offset += n;
    return bytes.subarray(start, offset);
  }
  const entry = field(65535);
  const body = field(max);
  return { entry, body, next: offset };
}

async function rows(
  pins: Pins,
  bytes: Buffer,
  messages: readonly Buffer[],
  max: number,
): Promise<SignedRow[]> {
  let offset = 0;
  const result: SignedRow[] = [];
  for (const message of messages) {
    const { entry, body, next } = pairAt(bytes, offset, max);
    offset = next;
    await matchSignedRow(pins, message, entry, body);
    result.push({ entry, body });
  }
  if (offset !== bytes.length) throw Error("journal-corrupt");
  return result;
}

async function observeCounts(
  signer: BoundCountSigner,
  request: Buffer,
  pairs: readonly Buffer[],
  compacted: boolean,
): Promise<void> {
  if ((await signer.observe(request, pairs, compacted)) !== undefined)
    throw Error("custody-mismatch");
}

// Replay the retained rows into one verifier before asking for any new
// signature. It checks each fingerprint against the preceding signed rows.
async function guardedCounts(
  pins: Pins,
  closed: Buffer,
  sum: SumResult,
  count: TallyOperators["count"],
  hooks: Required<VotingJournal>,
  dispatch: Dispatch,
  key: () => Buffer,
): Promise<Buffer> {
  const saved = await hooks.countProgress(key());
  if (!Array.isArray(saved) || saved.length > sum.statements.length)
    throw Error("custody-mismatch");
  const pairs: Buffer[] = [];
  let remaining = packet;
  for (const bytes of saved) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw Error("journal-corrupt");
    pairs.push(copy(bytes, remaining));
    remaining -= bytes.length;
  }

  // A saved prefix may reflect a committed append whose observation was lost,
  // or a restoration behind the key holder. Resolve this before any new grant.
  if (typeof count !== "function") await observeCounts(count, key(), copyPairs(pairs), false);
  return withCountStream(pins, closed, async (accept, assertActive) => {
    for (const [index, message] of sum.statements.entries()) {
      const retained = pairs[index];
      const pair =
        retained ??
        (await dispatch(() => {
          assertActive();
          const sign =
            typeof count === "function"
              ? count
              : (statement: Buffer) => count.sign(key(), copyPairs(pairs), statement);
          return signPair(sign, message, packet, remaining);
        }, pairs));
      const { entry, body, next } = pairAt(pair, 0, packet);
      if (next !== pair.length) throw Error("journal-corrupt");
      const statement = await accept({ entry, body });
      if (!statement.equals(message)) throw Error("custody-mismatch");
      if (retained) continue;
      assertActive();
      await hooks.appendCount(key(), copyPairs(pairs), Buffer.from(pair));
      pairs.push(pair);
      remaining -= pair.length;
      if (typeof count !== "function") await observeCounts(count, key(), copyPairs(pairs), false);
    }
    return Buffer.concat(pairs);
  });
}

/** The first frame of every stage request. */
export function closeContext(pins: Pins, head: Head, mode: Mode, countKeyDigest?: string): Buffer {
  if (mode !== "rehearsal" && mode !== "external") throw Error("invalid-guardians");
  const context = ["finalize-1", pins.definition, pins.election, head.size, head.root, mode];
  // Only independently signed counts carry this discriminator. An exact
  // journal retry cannot replace that policy with a plain callback.
  if (countKeyDigest !== undefined) {
    if (typeof countKeyDigest !== "string" || !/^[a-f0-9]{64}$/.test(countKeyDigest))
      throw Error("custody-mismatch");
    context.push("count-signer-1", countKeyDigest);
  }
  return frame(Buffer.from(JSON.stringify(context)));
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
  return { trusted, history, context, head, vote, second };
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
  const { trusted, history, context, head, vote, second } = await votingStages(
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
  return { trusted, context, head, closed };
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
  if (
    "beforeSigning" in journal ||
    "afterSigning" in journal ||
    "validated" in journal ||
    "countProgress" in journal ||
    "appendCount" in journal
  )
    throw Error("custody-unsupported");
  return tallyStages(pins, frozen, ops, journal, guardians);
}

/** Retain every verified count pair before requesting the next signature.
 * Only the complete, checked and acknowledged batch reaches the witness. */
export async function prepareGuardedTally(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ops: TallyOperators,
  journal: VotingJournal,
  guardians: Guardians | "rehearsal",
): Promise<Outcome> {
  requireGuards(journal);
  requireProgress(journal);
  return tallyStages(pins, frozen, ops, journal, guardians, journal);
}

function requireProgress(journal: VotingJournal): asserts journal is Required<VotingJournal> {
  if (typeof journal.countProgress !== "function" || typeof journal.appendCount !== "function")
    throw Error("custody-unsupported");
}

async function tallyStages(
  pins: Pins,
  frozen: Head & { history: Uint8Array },
  ops: TallyOperators,
  journal: Journal<VotingStage>,
  guardians: Guardians | "rehearsal",
  hooks?: Required<VotingJournal>,
): Promise<Outcome> {
  const { voting, canvass, count, witness } = ops;
  if (guardians !== "rehearsal" && typeof guardians !== "function")
    throw Error("invalid-guardians");
  const mode = guardians === "rehearsal" ? "rehearsal" : "external";
  const { trusted, context, head, closed } = await closeStages(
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
  const endpoint = hooks && typeof count !== "function" ? count : undefined;
  if (endpoint && typeof endpoint.keyDigest !== "string") throw Error("custody-mismatch");
  const countStep = endpoint
    ? steps(journal, closeContext(trusted, head, mode, endpoint.keyDigest), hooks)
    : step;
  const { counts, countText } = await countStep(
    "counts",
    statements(sum),
    (dispatch, key) => {
      if (hooks) return guardedCounts(trusted, closed, sum, count, hooks, dispatch, key);
      if (typeof count !== "function") throw Error("custody-unsupported");
      return signRows(dispatch, count, sum.statements, packet);
    },
    async (bytes) => {
      const batch = await rows(trusted, bytes, sum.statements, packet);
      return { counts: batch, countText: await proposeCount(trusted, closed, batch) };
    },
    // Also runs on a cached batch, after the primary and ledger agree on the
    // committed counts. A failed observation stops the final witness and release.
    endpoint &&
      ((request, checked) =>
        observeCounts(
          endpoint,
          request,
          checked.counts.map(({ entry, body }) => Buffer.concat([frame(entry), frame(body)])),
          true,
        )),
  );
  const tally = await step(
    "count-witness",
    countText,
    (dispatch) => dispatch(() => witness(copy(countText))),
    (note) => checkCount(trusted, closed, note, counts),
  );
  return { closed, tally };
}
