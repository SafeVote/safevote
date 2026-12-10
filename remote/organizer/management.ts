import type { AccessCheckpoint } from "./access-checkpoint.ts";
import type { PollBinding, PollDirectory } from "./approval-store.ts";
import type { ManageFormat2 } from "./format2.ts";

type Role = "registrar" | "operator";

// One supervisor remembers every withdrawal it has observed for its poll.
// Keep this object across directory reopenings, even when all grants retire.
export function pollAccess(checkpoint: AccessCheckpoint): {
  active(directory: PollDirectory, poll: PollBinding, role: Role): boolean;
  revoke(directory: PollDirectory, poll: PollBinding, role: Role): void;
} {
  const revoked = new Set<Role>();
  function active(directory: PollDirectory, poll: PollBinding, role: Role): boolean {
    const authorized = directory.active(poll, role);
    if (!authorized) revoked.add(role);
    const withdrawn = checkpoint.revoked(poll, role);
    if (withdrawn) revoked.add(role);
    if (withdrawn !== !authorized) throw Error("role-rollback");
    if (authorized && revoked.has(role)) throw Error("role-rollback");
    return authorized;
  }
  return {
    active,
    revoke(directory, poll, role) {
      if (!active(directory, poll, role)) return;
      // Commit withdrawal to the separate copy first. An interrupted pair
      // must stop access even after the supervisor loses its in-memory set.
      checkpoint.revoke(poll, role);
      revoked.add(role);
      directory.revoke(poll, role);
    },
  };
}

// A request can retain a grant while its body is arriving. Retire every
// callback before releasing the store, including grants still being resolved.
export function management(
  authorize: ManageFormat2,
  active: (role: Role) => boolean,
): { grant: ManageFormat2; drain(): Promise<void> } {
  let live = true;
  const pending = new Set<Promise<void>>();

  function allowed(role: Role) {
    if (!live) return false;
    const enabled: unknown = active(role);
    return live && enabled === true;
  }

  async function track<T>(start: () => Promise<T>): Promise<T> {
    // Register before calling external code, even if it throws synchronously
    // or starts draining this binding before returning its promise.
    const done = Promise.withResolvers<void>();
    pending.add(done.promise);
    try {
      return await start();
    } finally {
      pending.delete(done.promise);
      done.resolve();
    }
  }

  function guard<A extends unknown[], T>(role: Role, call: (...args: A) => Promise<T>) {
    return async (...args: A) => {
      if (!allowed(role)) throw Error("stale-head");
      return track(() => call(...args));
    };
  }

  const grant: ManageFormat2 = async (actor, action, reference) => {
    const role = action === "replace" ? "registrar" : action === "finish" ? "operator" : undefined;
    if (!role || !allowed(role)) return undefined;
    const current = await track(() => authorize(actor, action, reference));
    if (!current || current.role !== role || !allowed(role)) return undefined;

    // The authorizer may reuse a frozen grant across requests or bindings.
    // Capture the original methods and expose only the requested operation.
    const pins = { ...current.pins };
    const review = current.review;
    const details = review && {
      ...review,
      head: guard(role, review.head.bind(review)),
    };
    const common = { pins, ...(details && { review: details }) };
    if (current.role === "registrar")
      return {
        ...common,
        role: "registrar",
        port: { replace: guard(role, current.port.replace.bind(current.port)) },
      };
    return {
      ...common,
      role: "operator",
      port: { finish: guard(role, current.port.finish.bind(current.port)) },
      ...(current.report && { report: guard(role, current.report.bind(current)) }),
    };
  };

  return {
    grant,
    async drain() {
      live = false;
      await Promise.all(pending);
    },
  };
}
