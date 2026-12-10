import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "../control/index.ts";
import type { Operation } from "./operation-port.ts";
import { format2Routes, RequestError, type Grant } from "../format2/routes.ts";

type Action = "replace" | "finish";

/** Resolve the signed-in organizer to one narrowly scoped operation. The
 * reference is the registration service's own value from /manage/reference. */
type Managed = Extract<Grant, { role: "registrar" | "operator" }> & {
  review?: Pick<Operation, "title" | "question" | "target" | "replacement"> & {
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
  const { title, question, target, replacement } = grant.review;
  const { size, root } = await grant.review.head();
  const { definition, election } = grant.pins;
  return {
    action: registrar ? "replace" : "finish",
    title,
    question,
    target,
    replacement,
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
      if (grant?.review && grant.role === "registrar") {
        const { target, replacement } = grant.review;
        if (
          !target ||
          !replacement ||
          req.headers["if-match"] !== '"' + target + "." + replacement + '"'
        )
          throw new RequestError(409, "stale-review");
      }
      return grant;
    })(req, res);
  } finally {
    req.url = original;
  }
}
