// The signer's policy separately reads the reservation authority and close ledger.
import { createHash } from "node:crypto";
import { checkCountPrefix, type SignedRow } from "./close.ts";
import {
  copyClose,
  guardCloseCandidate,
  guardCloseSigning,
  type CloseState,
} from "./close-custody.ts";
import type { Ledger } from "./close-dispatch.ts";
import {
  unpackCountPair,
  type CountAuthorization,
  type CountObservation,
  type CountSignRequest,
  type CountSignerBinding,
} from "./count-signer.ts";
import { closeContext, prepareClosed, type VotingJournal } from "./finalize.ts";
import { checkCountKey, frame } from "./recording.ts";
import { finishSum, rehearseSum } from "./sum.ts";
import { checkWinnerHistory, guardFreeze } from "./reservation-custody.ts";
import { keyVerifier, type KeyVerifier } from "./key-verifier.ts";
import type { SQLiteCustody } from "./sqlite-custody.ts";

export type { CountSignerClient } from "./count-signer-client.ts";

function match(ok: boolean): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

const predecessors = ["freeze", "voting", "canvass", "close-witness", "guardians"] as const;

function sameApproval(a: CloseState | undefined, b: CloseState) {
  return (
    !!a?.counts &&
    !!b.counts &&
    a.counts.request.equals(b.counts.request) &&
    predecessors.every((stage) => {
      const x = a[stage],
        y = b[stage];
      return (
        !!x?.acknowledged &&
        !!x.response &&
        !!y?.acknowledged &&
        !!y.response &&
        x.request.equals(y.request) &&
        x.response.equals(y.response)
      );
    })
  );
}

function refused(): never {
  throw Error("custody-mismatch");
}

// Rebuild the exact closed SVT1 from the frozen SVA1 and the signed winners.
// The same Lean producers and validators used by the recorder replay these
// independently read rows. An absent stage must never dispatch any signer.
export async function checkAuthorityEvidence(
  binding: CountSignerBinding,
  state: CloseState,
  expectedHistory?: Buffer,
): Promise<{ closed: Buffer; statements: readonly Buffer[]; keyDigest: string }> {
  const freeze = state.freeze?.request;
  match(!!freeze);
  const mode = (["external", "rehearsal"] as const).find((candidate) => {
    const context = closeContext(binding.pins, binding.head, candidate);
    return freeze.subarray(0, context.length).equals(context);
  });
  match(!!mode);
  const context = closeContext(binding.pins, binding.head, mode);
  const offset = context.length + frame(Buffer.from("freeze")).length;
  match(offset + 4 < freeze.length && freeze.readUInt32BE(offset) === freeze.length - offset - 4);
  const history = freeze.subarray(offset + 4);
  if (expectedHistory !== undefined) match(history.equals(expectedHistory));
  match(createHash("sha256").update(history).digest("hex") === binding.historyDigest);
  const journal: VotingJournal = {
    async read(stage, request) {
      const saved = state[stage];
      match(!!saved?.acknowledged && !!saved.response && saved.request.equals(request));
      return saved.response;
    },
    save: refused,
    beforeSigning: refused,
    afterSigning: refused,
    async validated() {
      /* Read-only replay. */
    },
  };
  const closed = await prepareClosed(
    binding.pins,
    { ...binding.head, history },
    mode,
    { voting: refused, canvass: refused, witness: refused },
    journal,
  );
  // The key holder supplied this digest at provisioning. Lean authenticates
  // the count authority and its threshold in the election that actually closed.
  await checkCountKey(binding.pins, binding.keyDigest, closed);
  const guardian = state.guardians;
  match(
    !!guardian?.acknowledged &&
      !!guardian.response &&
      guardian.request.equals(
        Buffer.concat([context, frame(Buffer.from("guardians")), frame(closed)]),
      ),
  );
  const sum =
    mode === "rehearsal"
      ? await rehearseSum(binding.pins, closed)
      : await finishSum(binding.pins, closed, guardian.response);
  const statements = Buffer.concat(sum.statements.map((statement) => frame(statement)));
  if (mode === "rehearsal") match(guardian.response.equals(statements));
  match(
    !!state.counts &&
      state.counts.request.equals(
        Buffer.concat([
          closeContext(binding.pins, binding.head, mode, binding.keyDigest),
          frame(Buffer.from("counts")),
          frame(statements),
        ]),
      ),
  );
  return { closed, statements: sum.statements, keyDigest: binding.keyDigest };
}

type Authority = Pick<SQLiteCustody, "id" | "snapshot" | "closeBinding">;
type CloseLedger = Pick<Ledger, "id" | "reservationId" | "snapshot">;

interface Scope {
  ended: boolean;
  verifier?: KeyVerifier;
}

/** Provision inside the key holder, with its own handles to the two stores.
 * The signer checks the writer generation against its independent checkpoint. */
export function authorizeCount(authority: Authority, ledger: CloseLedger): CountAuthorization {
  return policy(authority, ledger);
}

/** One lazy native session for the serial signer pipe. */
export async function withCountAuthorization(
  authority: Authority,
  ledger: CloseLedger,
  work: (authorize: CountAuthorization) => Promise<void>,
): Promise<void> {
  const scope: Scope = { ended: false };
  try {
    await work(policy(authority, ledger, scope));
  } finally {
    scope.ended = true;
    await scope.verifier?.close();
  }
}

function policy(authority: Authority, ledger: CloseLedger, scope?: Scope): CountAuthorization {
  let approved:
    | (Awaited<ReturnType<typeof checkAuthorityEvidence>> & { state: CloseState })
    | undefined;
  function current(
    binding: CountSignerBinding,
    command: CountSignRequest | CountObservation,
    writer?: string,
  ) {
    const pin = authority.closeBinding();
    match(!!pin?.acknowledged);
    const bindingPin = pin.binding;
    match(
      binding.closeId === bindingPin.id &&
        binding.closeId === ledger.id &&
        binding.reservationId === bindingPin.reservationId &&
        binding.reservationId === authority.id &&
        binding.reservationId === ledger.reservationId &&
        binding.historyDigest === bindingPin.historyDigest &&
        binding.pins.definition === bindingPin.pins.definition &&
        binding.pins.election === bindingPin.pins.election &&
        binding.head.root === bindingPin.head.root &&
        binding.head.size === bindingPin.head.size,
    );
    const custody = authority.snapshot();
    guardFreeze(custody, bindingPin.pins, writer ?? custody.writer, bindingPin.head, "frozen");
    checkWinnerHistory(custody, bindingPin.historyDigest);
    const state = ledger.snapshot();
    if ("compacted" in command) {
      guardCloseCandidate(state, custody, command.request, "counts");
      if (command.compacted) {
        match(
          state.serial >= 18 &&
            state.counts?.acknowledged === true &&
            state.countPrefix.length === 0 &&
            state.counts?.response?.equals(Buffer.concat(command.pairs)) === true,
        );
        return state;
      }
    } else {
      guardCloseSigning(state, custody, command.request, "counts");
      match(state.countPrefix.length === command.index);
    }
    const expected = "pairs" in command ? command.pairs : command.prior;
    match(
      state.serial === 16 &&
        state.countPrefix.length === expected.length &&
        state.countPrefix.every((pair, i) => {
          const previous = expected[i];
          return !!previous && pair.equals(previous);
        }),
    );
    return state;
  }
  function authorize(
    binding: CountSignerBinding,
    writer: string,
    _generation: number,
    command: CountSignRequest | CountObservation,
  ) {
    scope?.verifier?.active();
    match(
      approved?.keyDigest === binding.keyDigest &&
        sameApproval(approved.state, current(binding, command, writer)),
    );
  }
  return Object.assign(authorize, {
    observe: authorize,
    async approve(command: CountSignRequest | CountObservation) {
      const state = current(command.binding, command);
      if (
        approved?.keyDigest !== command.binding.keyDigest ||
        !sameApproval(approved.state, state)
      ) {
        // Pin one detached, independently checked batch per connection.
        const evidence = copyClose({ ...state, countPrefix: [] });
        const checked = await checkAuthorityEvidence(command.binding, evidence);
        match(sameApproval(evidence, current(command.binding, command)));
        if (scope) {
          match(!scope.ended && !scope.verifier);
          scope.verifier = keyVerifier(evidence.pins, checked.closed, checked.statements);
        }
        approved = { state: evidence, ...checked };
      }
      await scope?.verifier?.prefix("prior" in command ? command.prior : command.pairs);
    },
    async verifyPair(command: CountSignRequest, row: SignedRow) {
      const saved = approved;
      match(
        !!saved?.state.counts &&
          saved.keyDigest === command.binding.keyDigest &&
          saved.state.counts.request.equals(command.request) &&
          saved.statements[command.index]?.equals(command.statement) === true &&
          command.index === command.prior.length,
      );
      if (scope?.verifier) {
        const pair = Buffer.concat([frame(row.entry), frame(row.body)]);
        return scope.verifier.candidate(command.prior, pair);
      }
      const rows = [...command.prior.map(unpackCountPair), row];
      const checked = await checkCountPrefix(saved.state.pins, saved.closed, rows);
      const expected = saved.statements.slice(0, rows.length).map((statement) => frame(statement));
      match(checked.equals(Buffer.concat(expected)));
    },
  });
}
