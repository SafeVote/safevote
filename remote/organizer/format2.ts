import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "./identity.ts";
import { replacementMatch, type Operation } from "./operation-port.ts";
import { format2Routes, RequestError, type Grant } from "../format2/routes.ts";

type Action = "replace" | "finish";

/** Resolve the signed-in organizer to one narrowly scoped operation. The
 * reference is the registration service's own value from /manage/reference. */
type Managed = Extract<Grant, { role: "registrar" | "operator" }> & {
  review?: Pick<Operation, "title" | "question" | "target" | "replacement" | "effect"> & {
    head(): Promise<Operation["head"]>;
  };
};
export type ManageFormat2 = (
  actor: Principal,
  action: Action,
  reference: string,
) => Promise<Managed | undefined>;

/** A read can return one public snapshot, never a signer or a choice of roles. */
export async function readOperation(
  resolve: ManageFormat2,
  actor: Principal,
  reference: string,
): Promise<Operation | null> {
  const registrar = await resolve(actor, "replace", reference);
  const operator = await resolve(actor, "finish", reference);
  if (!!registrar === !!operator) return null;
  const grant = registrar ?? operator;
  if (!grant?.review || grant.role !== (registrar ? "registrar" : "operator")) return null;
  const { title, question, target, replacement, effect } = grant.review;
  const { size, root } = await grant.review.head();
  const { definition, election } = grant.pins;
  return {
    action: registrar ? "replace" : "finish",
    title,
    question,
    target,
    replacement,
    effect,
    definition,
    election,
    head: { size, root },
  };
}

/** Mount only the two authorized operations. The shared transport checks the
 * grant's role and pins and reads the original request stream exactly once. */
export async function manageFormat2(
  req: IncomingMessage,
  res: ServerResponse,
  resolve: ManageFormat2,
  actor: Principal,
  action: Action,
  reference: string,
): Promise<void> {
  const original = req.url;
  req.url = "/api/" + action;
  try {
    await format2Routes(async () => {
      const grant = await resolve(actor, action, reference);
      if (action === "replace" && grant?.role === "registrar") {
        const match = grant.review && replacementMatch(grant.review);
        if (!match || req.headers["if-match"] !== match)
          throw new RequestError(409, "stale-review");
      }
      return grant;
    })(req, res);
  } finally {
    req.url = original;
  }
}
