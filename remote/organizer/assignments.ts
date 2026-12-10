// A deployment supplies assignments from a trusted directory. The organizer
// receives only two already-scoped operations, never any raw signing callback.
import type { Pins } from "../format2/recording.ts";
import type { Grant } from "../format2/routes.ts";
import type { ManageFormat2 } from "./format2.ts";

type Assignment<R extends "operator" | "registrar"> = {
  readonly reference: string;
  readonly port: Extract<Grant, { role: R }>["port"];
};
export interface Assignments {
  readonly issuer: string;
  readonly pins: Pins;
  readonly registrar: Assignment<"registrar">;
  readonly operator: Assignment<"operator">;
}
function valid(reference: string): boolean {
  return (
    /^[A-Za-z0-9_-]{43}$/.test(reference) &&
    Buffer.from(reference, "base64url").toString("base64url") === reference
  );
}
/** One pinned election per binding. Issuer and both private account
 * references are configured out of band, never claimed by a request. */
export function assignedManagement(config: Assignments): ManageFormat2 {
  const { issuer, registrar, operator } = config;
  const { definition, election } = config.pins;
  const source = URL.parse(issuer);
  if (
    !source ||
    source.origin !== issuer ||
    (source.protocol !== "https:" &&
      !(source.protocol === "http:" && source.hostname === "localhost"))
  )
    throw Error("invalid-issuer");
  if (!/^[0-9a-f]{64}$/.test(definition) || !/^[0-9a-f]{64}$/.test(election))
    throw Error("invalid-pin");
  const first = registrar.reference,
    second = operator.reference;
  if (!valid(first) || !valid(second) || first === second) throw Error("invalid-assignment");
  const pins = Object.freeze({ definition, election });
  const replace = Object.freeze({ replace: registrar.port.replace });
  const finish = Object.freeze({ finish: operator.port.finish });
  return async (actor, action, reference) => {
    if (actor.issuer !== issuer) return undefined;
    if (action === "replace" && reference === first)
      return { role: "registrar", pins, port: replace };
    if (action === "finish" && reference === second)
      return { role: "operator", pins, port: finish };
    return undefined;
  };
}
