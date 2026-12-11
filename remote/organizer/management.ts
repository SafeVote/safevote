import type { AccessCheckpoint } from "./access-checkpoint.ts";
import type { PollBinding, PollDirectory } from "./approval-store.ts";
import type { ManageFormat2 } from "./format2.ts";
import {
  advanceSuccession,
  canFollow,
  sameSuccession,
  type Role,
  type Succession,
} from "./succession.ts";

// Keep the last observed assignments across directory reopenings, even when
// all grants retire. Neither a restored pair nor a fork may replace them.
export function pollAccess(
  checkpoint: AccessCheckpoint,
  floor?: Succession,
): {
  snapshot(directory: PollDirectory, poll: PollBinding): Succession;
  active(directory: PollDirectory, poll: PollBinding, role: Role): boolean;
  revoke(directory: PollDirectory, poll: PollBinding, role: Role, prior?: Succession): void;
  assign(
    directory: PollDirectory,
    poll: PollBinding,
    prior: Succession,
    role: Role,
    reference: string,
  ): void;
} {
  let observed = floor;

  function snapshot(directory: PollDirectory, poll: PollBinding): Succession {
    const current = directory.snapshot(poll);
    const held = checkpoint.snapshot(poll);
    if (!sameSuccession(current, held)) throw Error("role-rollback");
    if (observed && !canFollow(observed, current)) throw Error("role-rollback");
    observed = current;
    return current;
  }

  function active(directory: PollDirectory, poll: PollBinding, role: Role): boolean {
    if (role !== "registrar" && role !== "operator") throw Error("invalid-succession");
    return snapshot(directory, poll)[role] !== null;
  }

  function commit(
    directory: PollDirectory,
    poll: PollBinding,
    prior: Succession,
    role: Role,
    next: string | null,
  ) {
    const changed = advanceSuccession(poll, prior, role, next);
    // If the second write fails, both this supervisor and a fresh one must
    // refuse the old journal. Never repair a disagreement by retrying.
    checkpoint.change(poll, prior, role, next);
    observed = changed;
    directory.change(poll, prior, role, next);
  }

  return {
    snapshot,
    active,
    revoke(directory, poll, role, prior) {
      if (role !== "registrar" && role !== "operator") throw Error("invalid-succession");
      const current = snapshot(directory, poll);
      if (prior !== undefined && !sameSuccession(current, prior)) throw Error("stale-succession");
      if (current[role] !== null) commit(directory, poll, current, role, null);
    },
    assign(directory, poll, prior, role, reference) {
      const current = snapshot(directory, poll);
      if (!prior || !sameSuccession(current, prior)) throw Error("stale-succession");
      if (typeof reference !== "string") throw Error("invalid-succession");
      commit(directory, poll, current, role, reference);
    },
  };
}

// A request can retain a grant while its body is arriving. Retire every
// callback before releasing the store, including grants still being resolved.
export function management(
  authorize: ManageFormat2,
  active: (role: Role) => boolean,
  serial?: () => number,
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

  const grant: ManageFormat2 = async (actor, action, reference) => {
    const role = action === "replace" ? "registrar" : action === "finish" ? "operator" : undefined;
    if (!role || !allowed(role)) return undefined;
    const version = serial?.();
    if (!live) return undefined;
    const fresh = () => allowed(role) && serial?.() === version && live;
    const current = await track(() => authorize(actor, action, reference));
    if (!current || current.role !== role || !fresh()) return undefined;

    function guard<A extends unknown[], T>(call: (...args: A) => Promise<T>) {
      return async (...args: A) => {
        if (!fresh()) throw Error("stale-head");
        return track(() => call(...args));
      };
    }

    // The authorizer may reuse a frozen grant across requests or bindings.
    // Capture the original methods and expose only the requested operation.
    const pins = { ...current.pins };
    const review = current.review;
    const details = review && {
      ...review,
      head: guard(review.head.bind(review)),
    };
    const common = { pins, ...(details && { review: details }) };
    if (current.role === "registrar")
      return {
        ...common,
        role: "registrar",
        port: { replace: guard(current.port.replace.bind(current.port)) },
      };
    return {
      ...common,
      role: "operator",
      port: { finish: guard(current.port.finish.bind(current.port)) },
      ...(current.report && { report: guard(current.report.bind(current)) }),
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
