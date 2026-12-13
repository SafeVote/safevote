// One synthetic election proposal for one preassigned organizer. The portal
// can submit public labels and styles. Only the backend can retrieve a roll
// for separate review, approval and eventual enrollment.
import { randomBytes } from "node:crypto";
import {
  permitsOpenTally,
  proposalInput,
  sameSchedule,
  type ProposalInput,
  type ProposalPort,
  type ResolveProposal,
} from "../organizer/review-port.ts";
import type { TestAuthorities } from "./authorities.ts";
import {
  freshTestProposal,
  prepareTestRoll,
  type ExternalEnrollment,
  type PendingRoll,
} from "./enrollment.ts";
import { rosterRows, type ApprovedRoster } from "./roster.ts";

export interface ProposalSlot {
  readonly resolve: ResolveProposal;
  pending(): PendingRoll | undefined;
  close(): Promise<void>;
}

function same(a: ProposalInput, b: ProposalInput) {
  return (
    a.title === b.title &&
    a.question === b.question &&
    sameSchedule(a.schedule, b.schedule) &&
    a.ballotProfile === b.ballotProfile &&
    a.tally === b.tally &&
    a.styles.every((style, i) => style === b.styles[i])
  );
}

function generatedRoster(input: ProposalInput) {
  const fresh = freshTestProposal();
  const registrations = fresh.registrations.map(({ handle }, i) => {
    const style = input.styles[i];
    if (!style) throw Error("invalid-wire");
    return { handle, style };
  });
  return { salt: fresh.salt, registrations };
}

function prepare(
  input: ProposalInput,
  authorities: TestAuthorities,
  externalSecond?: ExternalEnrollment,
  rows?: ApprovedRoster["registrations"],
) {
  const roster = rows
    ? {
        salt: randomBytes(32),
        registrations: rows.map(({ handle, style }) => ({
          handle: Buffer.from(handle, "hex"),
          style,
        })),
      }
    : generatedRoster(input);
  return prepareTestRoll(
    {
      title: input.title,
      question: input.question,
      ...(input.schedule && { schedule: input.schedule }),
      ...(input.ballotProfile && { ballotProfile: input.ballotProfile }),
      ...(input.tally && { tally: input.tally }),
      ...roster,
    },
    authorities,
    externalSecond,
  );
}

export function createProposalSlot(
  issuer: string,
  reference: string,
  authorities: TestAuthorities,
  externalSecond?: ExternalEnrollment,
  roster?: ApprovedRoster,
  options?: Pick<ProposalPort, "allowMixedTest" | "allowOpenTally">,
): ProposalSlot {
  const source = URL.parse(issuer);
  if (
    !source ||
    source.origin !== issuer ||
    (source.protocol !== "https:" &&
      !(source.protocol === "http:" && source.hostname === "localhost"))
  )
    throw Error("invalid-issuer");
  if (
    typeof reference !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(reference) ||
    Buffer.from(reference, "base64url").toString("base64url") !== reference
  )
    throw Error("invalid-assignment");

  const allowMixedTest =
    !!options && Object.hasOwn(options, "allowMixedTest") && options.allowMixedTest === true;
  const allowOpenTally = permitsOpenTally(options);
  const rows = roster === undefined ? undefined : rosterRows(roster);
  let attempt: { input: ProposalInput; ready: Promise<PendingRoll> } | undefined;
  let pending: PendingRoll | undefined;
  let closing: Promise<void> | undefined;
  const port: ProposalPort = Object.freeze({
    ...(allowMixedTest && { allowMixedTest: true as const }),
    ...(allowOpenTally && { allowOpenTally: true as const }),
    async propose(value: ProposalInput) {
      if (closing) return false;
      const input = proposalInput(value);
      if (
        !input ||
        (input.ballotProfile && !allowMixedTest) ||
        (input.tally && !allowOpenTally) ||
        rows?.some(({ style }, i) => style !== input.styles[i])
      )
        return false;
      // Reserve the one attempt before yielding. Concurrent requests wait
      // for the same device startup, never a second draw of handles or keys.
      const current = (attempt ??= {
        input,
        ready: prepare(input, authorities, externalSecond, rows),
      });
      try {
        const roll = await current.ready;
        if (closing) return false;
        pending = roll;
        return same(input, current.input);
      } catch (error) {
        if (attempt === current) attempt = undefined;
        throw error;
      }
    },
  });
  async function retire() {
    const current = attempt;
    pending = undefined;
    if (!current) return;
    // A failed prepareTestRoll retires its own devices and reports the error
    // to the submitting caller. Closing a prepared roll must still be awaited.
    const roll = await current.ready.catch(() => undefined);
    await roll?.close();
  }
  return Object.freeze({
    resolve(sourceIssuer: string, account: string) {
      return !closing && sourceIssuer === issuer && account === reference ? port : undefined;
    },
    pending: () => pending,
    close: () => (closing ??= retire()),
  });
}
