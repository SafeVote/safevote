import type { IncomingMessage, ServerResponse } from "node:http";
import type { Principal } from "../control/index.ts";
import { format2Routes, type Grant } from "../format2/routes.ts";

type Action = "replace" | "finish";

/** Resolve the signed-in organizer to one narrowly scoped operation. The
 * reference is the registration service's own value from /manage/reference. */
export type ManageFormat2 = (
  actor: Principal,
  action: Action,
  reference: string,
) => Promise<Extract<Grant, { role: "registrar" | "operator" }> | undefined>;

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
    await format2Routes(() => resolve(actor, action, reference))(req, res);
  } finally {
    req.url = original;
  }
}
