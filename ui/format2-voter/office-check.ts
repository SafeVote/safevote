// Human input for the connected rehearsal. Each decision needs a new current
// fingerprint from the separately authenticated office/reviewer channel.
import { readNotice, readObserver } from "./observer.ts";
import type { SigningSources } from "./signing-freshness.ts";

export interface OfficeCheck {
  confirm(digest: string, approval: File, observer: File, synchronized: boolean): void;
  stop(): void;
}

function unavailable(): never {
  throw Error("signing-source-unavailable");
}

export function officeChecks(show: (check: OfficeCheck | undefined) => void): {
  start(): SigningSources;
  reset(): void;
} {
  let generation = 0;
  let pending: OfficeCheck | undefined;
  function reset() {
    generation++;
    pending?.stop();
  }
  function start(): SigningSources {
    reset();
    const epoch = generation;
    let files: { approval: File; observer: File } | undefined;
    let trusted = false;
    function current() {
      if (epoch !== generation) unavailable();
    }
    return {
      currentApproval() {
        current();
        if (pending) unavailable();
        files = undefined;
        trusted = false;
        return new Promise<string>((resolve, reject) => {
          const check: OfficeCheck = {
            confirm(digest, approval, observer, synchronized) {
              if (pending !== check) return;
              if (!synchronized || !/^[a-f0-9]{64}$/.test(digest)) {
                check.stop();
                return;
              }
              files = { approval, observer };
              trusted = true;
              pending = undefined;
              show(undefined);
              resolve(digest);
            },
            stop() {
              if (pending !== check) return;
              pending = undefined;
              show(undefined);
              reject(Error("signing-source-unavailable"));
            },
          };
          pending = check;
          show(check);
        });
      },
      async files() {
        current();
        const selected = files;
        files = undefined;
        if (!selected) return unavailable();
        const [approval, observer] = await Promise.all([
          readNotice(selected.approval),
          readObserver(selected.observer),
        ]);
        current();
        return { approval, observer };
      },
      nowSeconds() {
        current();
        if (!trusted) return unavailable();
        return Math.floor(Date.now() / 1000);
      },
    };
  }
  return { start, reset };
}
