// One synthetic election. All operation inputs come from the registrar or
// operator. The organizer confirms the displayed proposal and witnessed head.
import {
  matchReservedReissue,
  operationReport,
  proposeReissue,
  verifyAdmissionPrefix,
  type Head,
  type Pins,
  type Reissued,
} from "../format2/recording.ts";
import type { ElectionService } from "../format2/service.ts";
import type { Outcome } from "../format2/operator.ts";
import { assignedManagement } from "./assignments.ts";
import type { ManageFormat2 } from "./format2.ts";
import type { openPlatformClaims } from "./platform-claim.ts";
import {
  platformPermitCurrent,
  reservePlatformReplacement,
  verifyReservedPlatformReplacement,
  type PlatformEvidence,
  type PlatformPermit,
} from "./platform-replacement.ts";
import { proposalLabel } from "./review-port.ts";

interface PlatformConfig {
  issuer: string;
  pins: Pins;
  title: string;
  question: string;
  head: ElectionService["voter"]["head"];
  registrar: { reference: string; replace: ElectionService["registrar"]["replace"] };
  operator: { reference: string; finish: (head: Head) => Promise<Outcome> };
}

interface Config extends PlatformConfig {
  registrar: PlatformConfig["registrar"] & {
    body: Uint8Array;
    credential: Uint8Array;
    completed?: { before: Head & { history: Buffer }; result: Reissued };
  };
}

interface PlatformApproval {
  claims: ReturnType<typeof openPlatformClaims>;
  permit: PlatformPermit;
  evidence: PlatformEvidence;
  statement: Uint8Array;
  /** A retry of a released authorization must return the original signed body. */
  sign: (statement: Buffer) => Promise<Buffer>;
}

interface RecoveredPlatform {
  before: Head & { history: Buffer };
  body: Buffer;
  result: Reissued;
}

function same(a: Head, b: Head): boolean {
  return a.size === b.size && a.root === b.root;
}

function manage(
  config: PlatformConfig,
  pins: Pins,
  review: {
    target: string;
    replacement: string;
    effect: Reissued["effect"];
    head(): Promise<Head>;
  },
  replace: (expected: Head) => Promise<Reissued>,
): ManageFormat2 {
  const { issuer, title, question, head, registrar, operator } = config;
  if (proposalLabel(title) !== title || proposalLabel(question) !== question)
    throw Error("invalid-label");
  const resolve = assignedManagement({
    issuer,
    pins,
    registrar: { reference: registrar.reference, port: { replace } },
    operator: { reference: operator.reference, port: { finish: operator.finish } },
  });
  return async (actor, action, reference) => {
    const grant = await resolve(actor, action, reference);
    if (!grant) return undefined;
    if (grant.role === "registrar") return { ...grant, review: { title, question, ...review } };
    return {
      ...grant,
      review: {
        title,
        question,
        target: null,
        replacement: null,
        effect: null,
        async head() {
          const { size, root } = await head();
          return { size, root };
        },
      },
      report: async (expected, tally) => operationReport(pins, expected, tally),
    };
  };
}

export async function bindLifecycle(config: Config): Promise<ManageFormat2> {
  const pins = Object.freeze({ ...config.pins });
  const { registrar, head } = config;
  const body = Buffer.from(registrar.body),
    credential = Buffer.from(registrar.credential);
  const { replace, completed: recovered } = registrar;
  const { size, root, history } = recovered?.before ?? (await head());
  const change = await proposeReissue(pins, history, body, credential);
  function matches(result: Reissued, position: number) {
    return (
      result.position === position &&
      result.handle === change.handle &&
      result.oldCredential === change.oldCredential &&
      result.newCredential === change.newCredential &&
      result.effect === change.effect
    );
  }
  if (
    change.effect !== "void-earlier" ||
    change.root !== root ||
    change.position !== size ||
    (recovered && !matches(recovered.result, size))
  )
    throw Error("invalid-replacement");
  let completed = recovered ? { size, root } : undefined;
  async function reviewHead() {
    if (completed) return { ...completed };
    const latest = await head();
    return { size: latest.size, root: latest.root };
  }
  return manage(
    config,
    pins,
    {
      target: change.handle,
      replacement: change.newCredential,
      effect: change.effect,
      head: reviewHead,
    },
    async (expected) => {
      if (!same(await reviewHead(), expected)) throw Error("stale-head");
      const result = await replace(expected, Buffer.from(body), Buffer.from(credential));
      if (!matches(result, expected.size)) throw Error("stale-head");
      completed = { size: expected.size, root: expected.root };
      return result;
    },
  );
}

/** The private claim is reserved at confirmation. Only then may the authority
 * sign. Lean checks the returned signatures and their exact statement before
 * the recorder sees either the amendment or the replacement credential. */
export async function bindPlatformLifecycle(
  config: PlatformConfig,
  approval: PlatformApproval,
  recovered?: RecoveredPlatform,
): Promise<ManageFormat2> {
  const pins = Object.freeze({ ...config.pins });
  const { head } = config;
  const { replace } = config.registrar;
  const { claims, sign } = approval;
  const permit = { ...approval.permit, head: { ...approval.permit.head } };
  const reviewed = Buffer.from(approval.statement);
  const evidence = {
    history: Buffer.from(approval.evidence.history),
    policy: Buffer.from(approval.evidence.policy),
    credential: Buffer.from(approval.evidence.credential),
    assertion: Buffer.from(approval.evidence.assertion),
  };
  if (permit.definition !== pins.definition || permit.election !== pins.election)
    throw Error("invalid-replacement");
  const before = recovered && {
    ...recovered.before,
    history: Buffer.from(recovered.before.history),
  };
  const saved = recovered && {
    body: Buffer.from(recovered.body),
    result: { ...recovered.result, history: Buffer.from(recovered.result.history) },
  };
  const original = before ?? (await head());
  const stale = !same(original, permit.head);
  if ((before && stale) || (!stale && !evidence.history.equals(original.history)))
    throw Error("stale-head");
  async function checkPrefix(first: Buffer, later: Head & { history: Buffer }): Promise<Head> {
    const checked = await verifyAdmissionPrefix(pins, first, later.history);
    if (!same(later, checked)) throw Error("stale-head");
    return checked.prior;
  }
  if (stale && !same(await checkPrefix(evidence.history, original), permit.head))
    throw Error("stale-head");
  function authorized(statement: Uint8Array) {
    return reviewed.equals(statement);
  }
  function matches(result: Reissued) {
    return (
      result.position === permit.head.size &&
      result.handle === permit.handle &&
      result.oldCredential === permit.oldId &&
      result.newCredential === permit.newId &&
      result.effect === "keep-earlier"
    );
  }
  async function checkRecorded(result: Reissued) {
    const exact = await checkPrefix(result.history, await head());
    if (exact.size !== result.position + 1 || exact.root !== result.root)
      throw Error("invalid-replacement");
    return exact;
  }
  if (saved) {
    if (!matches(saved.result)) throw Error("invalid-replacement");
    await verifyReservedPlatformReplacement(claims, permit, evidence, reviewed);
    await matchReservedReissue(pins, evidence.history, saved.body, evidence.credential, reviewed);
    const proposal = await proposeReissue(pins, evidence.history, saved.body, evidence.credential);
    const exact = await checkRecorded(saved.result);
    // Lean produced this extension checkpoint from the exact signed body.
    // Its final two lines must describe the independently replayed checkpoint.
    const suffix = `\n${exact.size}\n${Buffer.from(exact.root, "hex").toString("base64")}\n`;
    if (!proposal.checkpoint.subarray(-suffix.length).equals(Buffer.from(suffix)))
      throw Error("invalid-replacement");
  }
  let signed: Promise<Buffer> | undefined;
  async function checkedBody(reserved: Uint8Array) {
    const body = Buffer.from(await sign(Buffer.from(reserved)));
    await matchReservedReissue(pins, evidence.history, body, evidence.credential, reserved);
    return body;
  }
  async function reviewHead() {
    if (saved) {
      if (!platformPermitCurrent(permit)) throw Error("platform-replacement.unavailable");
      await checkRecorded(saved.result);
    } else if (stale || (!signed && !same(await head(), permit.head))) throw Error("stale-head");
    return { ...permit.head };
  }
  const resolve = manage(
    config,
    pins,
    {
      target: permit.handle,
      replacement: permit.newId,
      effect: "keep-earlier",
      head: reviewHead,
    },
    async (expected) => {
      if (!same(expected, await reviewHead())) throw Error("stale-head");
      if (saved) {
        await verifyReservedPlatformReplacement(claims, permit, evidence, reviewed);
        if (!platformPermitCurrent(permit)) throw Error("platform-replacement.unavailable");
        return { ...saved.result, history: Buffer.from(saved.result.history) };
      }
      const reserved = await reservePlatformReplacement(claims, permit, evidence, authorized);
      signed ??= checkedBody(reserved).catch((error: unknown) => {
        signed = undefined;
        throw error;
      });
      const body = await signed;
      const result = await replace(
        { ...permit.head },
        Buffer.from(body),
        Buffer.from(evidence.credential),
      );
      if (!matches(result)) throw Error("invalid-replacement");
      return result;
    },
  );
  return (actor, action, reference) =>
    action === "replace" && (stale || (saved && !platformPermitCurrent(permit)))
      ? Promise.resolve(undefined)
      : resolve(actor, action, reference);
}
