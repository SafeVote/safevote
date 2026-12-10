// The host observes authenticated reference requests. Reading a reference
// again cannot extend the lifetime of the session that supplied it.
import { validReference } from "./succession.ts";

const lifetime = 900;
const capacity = 256;

export function recentAccounts(now: () => number): {
  observe: (reference: string, authenticatedAt: number) => void;
  recent: (reference: string) => boolean;
} {
  const sessions = new Map<string, number>();
  let latest = 0;

  function tick() {
    const time = now();
    if (!Number.isSafeInteger(time) || time < latest) {
      // Never revive a session by turning the clock back. Require another
      // authenticated observation once the clock has caught up.
      sessions.clear();
      return false;
    }
    latest = time;
    for (const [reference, signedIn] of sessions)
      if (time - signedIn > lifetime) sessions.delete(reference);
    return true;
  }

  return {
    observe(reference, authenticatedAt) {
      if (
        !tick() ||
        !validReference(reference) ||
        !Number.isSafeInteger(authenticatedAt) ||
        authenticatedAt < 0 ||
        authenticatedAt > latest ||
        latest - authenticatedAt > lifetime
      )
        return;
      const previous = sessions.get(reference);
      if (previous !== undefined && previous >= authenticatedAt) return;
      sessions.delete(reference);
      sessions.set(reference, authenticatedAt);
      if (sessions.size > capacity) {
        const oldest = sessions.keys().next();
        if (!oldest.done) sessions.delete(oldest.value);
      }
    },
    recent(reference) {
      return tick() && sessions.has(reference);
    },
  };
}
