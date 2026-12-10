// The lifecycle is bound to specific accounts. An account may never inherit
// another holder's callbacks, even if the same role becomes active again.
import type { PollBinding, PollDirectory } from "./approval-store.ts";
import type { pollAccess } from "./management.ts";
import type { Role } from "./succession.ts";

export function bindPollAccess(
  access: ReturnType<typeof pollAccess>,
  directory: PollDirectory,
  poll: PollBinding,
): {
  readonly registrar: string;
  readonly operator: string;
  active(role: Role): boolean;
  serial(): number;
} {
  const snapshot = () => access.snapshot(directory, poll);
  const bound = snapshot();
  return Object.freeze({
    // A withdrawn role still needs a distinct placeholder in the lifecycle
    // constructor. The guard below always refuses it for this binding.
    registrar: bound.registrar ?? poll.registrar,
    operator: bound.operator ?? poll.operator,
    active(role: Role) {
      return (
        (role === "registrar" || role === "operator") &&
        bound[role] !== null &&
        snapshot()[role] === bound[role]
      );
    },
    serial: () => snapshot().serial,
  });
}
