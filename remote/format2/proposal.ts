// One synthetic election proposal for one preassigned organizer. The portal
// can submit public labels and styles. Only the backend can retrieve a roll
// for separate review, approval and eventual enrollment.
import {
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
    a.styles.every((style, i) => style === b.styles[i])
  );
}

function prepare(
  input: ProposalInput,
  authorities: TestAuthorities,
  externalSecond?: ExternalEnrollment,
) {
  const fresh = freshTestProposal();
  const registrations = fresh.registrations.map(({ handle }, i) => {
    const style = input.styles[i];
    if (!style) throw Error("invalid-wire");
    return { handle, style };
  });
  return prepareTestRoll(
    {
      title: input.title,
      question: input.question,
      ...(input.schedule && { schedule: input.schedule }),
      salt: fresh.salt,
      registrations,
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

  let attempt: { input: ProposalInput; ready: Promise<PendingRoll> } | undefined;
  let pending: PendingRoll | undefined;
  let closing: Promise<void> | undefined;
  const port: ProposalPort = Object.freeze({
    async propose(value: ProposalInput) {
      if (closing) return false;
      const input = proposalInput(value);
      if (!input) return false;
      // Reserve the one attempt before yielding. Concurrent requests wait
      // for the same device startup, never a second draw of handles or keys.
      const current = (attempt ??= { input, ready: prepare(input, authorities, externalSecond) });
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
