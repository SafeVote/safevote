import type { ElectionService } from "./service.ts";

/** Bind every role to the current release until its supervisor retires it. */
export function repairPorts(
  service: ElectionService,
  live: () => boolean,
): { service: ElectionService; drain(): Promise<void> } {
  let retired = false;
  let inFlight = 0;
  const drained = Promise.withResolvers<void>();

  function guard<A extends unknown[], T>(operation: (...args: A) => Promise<T>) {
    return async (...args: A): Promise<T> => {
      if (retired) throw Error("release-suspended");
      // Reading the lease may itself retire the binding. A failed lease read
      // also leaves us without authority to dispatch.
      let current: unknown;
      try {
        current = live();
      } catch {
        throw Error("release-suspended");
      }
      if (current !== true || retired) throw Error("release-suspended");
      // Count the call before entering the service, which may synchronously
      // start draining or throw before returning its promise.
      inFlight++;
      try {
        return await operation(...args);
      } finally {
        inFlight--;
        if (retired && inFlight === 0) drained.resolve();
      }
    };
  }

  const { voter, registrar, operator, recovery } = service;
  return Object.freeze({
    service: Object.freeze({
      voter: Object.freeze({
        head: guard(voter.head.bind(voter)),
        cast: guard(voter.cast.bind(voter)),
      }),
      registrar: Object.freeze({ replace: guard(registrar.replace.bind(registrar)) }),
      operator: Object.freeze({ finish: guard(operator.finish.bind(operator)) }),
      recovery: Object.freeze({ resume: guard(recovery.resume.bind(recovery)) }),
    }),
    drain() {
      retired = true;
      if (inFlight === 0) drained.resolve();
      return drained.promise;
    },
  });
}
