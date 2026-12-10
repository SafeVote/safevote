// One synthetic election. Review the very same replacement bytes that the
// registrar can release. No browser input selects a voter or a key.
import {
  operationReport,
  proposeReissue,
  type Head,
  type Pins,
  type Reissued,
} from "../format2/recording.ts";
import type { ElectionService } from "../format2/service.ts";
import type { Outcome } from "../format2/operator.ts";
import { assignedManagement } from "./assignments.ts";
import type { ManageFormat2 } from "./format2.ts";
import { proposalLabel } from "./review-port.ts";

interface Config {
  issuer: string;
  pins: Pins;
  title: string;
  question: string;
  head: ElectionService["voter"]["head"];
  registrar: {
    reference: string;
    body: Uint8Array;
    credential: Uint8Array;
    replace: ElectionService["registrar"]["replace"];
    completed?: { before: Head & { history: Buffer }; result: Reissued };
  };
  operator: { reference: string; finish: (head: Head) => Promise<Outcome> };
}

export async function bindLifecycle(config: Config): Promise<ManageFormat2> {
  const { issuer, title, question, head, registrar, operator } = config;
  if (proposalLabel(title) !== title || proposalLabel(question) !== question)
    throw Error("invalid-label");
  const pins = Object.freeze({ ...config.pins });
  const body = Buffer.from(registrar.body),
    credential = Buffer.from(registrar.credential);
  const replace = registrar.replace,
    finish = operator.finish;
  let completed: Head | undefined;
  const resolve = assignedManagement({
    issuer,
    pins,
    registrar: {
      reference: registrar.reference,
      port: {
        async replace(expected) {
          // The underlying store can replay a packet even after later
          // appends. An organizer retry must also match its reviewed head.
          const approved = completed ?? (await current());
          if (approved.size !== expected.size || approved.root !== expected.root)
            throw Error("stale-head");
          const result = await replace(expected, Buffer.from(body), Buffer.from(credential));
          if (!matches(result, expected.size)) throw Error("stale-head");
          completed = Object.freeze({ size: expected.size, root: expected.root });
          return result;
        },
      },
    },
    operator: { reference: operator.reference, port: { finish } },
  });
  // The store has already verified the witnessed extension. Reconstruct the
  // reviewed proposal at its original head, even after later ballots arrived.
  const recovered = registrar.completed;
  const { size, root, history } = recovered?.before ?? (await head());
  const change = await proposeReissue(pins, history, body, credential);
  function matches(result: Reissued, position: number): boolean {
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
  if (recovered) completed = Object.freeze({ size, root });
  const scope = { title, question };
  async function current() {
    const latest = await head();
    return { size: latest.size, root: latest.root };
  }
  return async (actor, action, reference) => {
    const grant = await resolve(actor, action, reference);
    if (!grant) return undefined;
    if (grant.role === "registrar")
      return {
        ...grant,
        review: {
          ...scope,
          target: change.handle,
          replacement: change.newCredential,
          head: async () => completed ?? current(),
        },
      };
    return {
      ...grant,
      review: { ...scope, target: null, replacement: null, head: current },
      report: async (expected, tally) => operationReport(pins, expected, tally),
    };
  };
}
