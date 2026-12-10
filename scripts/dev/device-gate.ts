import type { PollState } from "../../remote/format2/coordinator.ts";
import type { Reissued } from "../../remote/format2/recording.ts";

interface DeviceGate {
  closed(): boolean;
  replacement(): Buffer | undefined;
  allowed(name: "primary" | "second" | "replacement"): boolean;
  uncertain(): boolean;
  replace(apply: () => Promise<Reissued>): Promise<Reissued>;
  freeze(apply: () => Promise<unknown>): Promise<void>;
}

// Each supervised restart creates a new gate from verified storage. A lost
// reply may hide a commit, so a later successful call cannot clear uncertainty.
export function deviceGate(recovered?: PollState): DeviceGate {
  let closed = recovered?.frozen ?? false;
  let changed = recovered?.replacement && Buffer.from(recovered.replacement.result.history);
  let changing = 0;
  let uncertain = false;

  async function transition<T>(apply: () => Promise<T>): Promise<T> {
    changing++;
    try {
      return await apply();
    } catch (error) {
      if (!(
        error instanceof Error &&
        ["stale-head", "recording-pending", "outside-window", "still-open"].includes(error.message)
      ))
        uncertain = true;
      throw error;
    } finally {
      changing--;
    }
  }

  return Object.freeze<DeviceGate>({
    closed: () => closed,
    replacement: () => changed && Buffer.from(changed),
    uncertain: () => uncertain,
    allowed(name) {
      if (closed || changing || uncertain) return false;
      return name === "second" || name === (changed ? "replacement" : "primary");
    },
    replace(apply) {
      return transition(async () => {
        const result = await apply();
        changed = Buffer.from(result.history);
        return result;
      });
    },
    freeze(apply) {
      return transition(async () => {
        await apply();
        closed = true;
      });
    },
  });
}
