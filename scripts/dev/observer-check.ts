// Both hosts check the exact Lean verdict. A browser check owns its worker.
import { observerLimit } from "../../ui/format2-voter/observer.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import type { BallotClient } from "./ballot.ts";

interface ObserverCore {
  verifyObserverHistory(
    mode: "test",
    pin: Uint8Array,
    code: Uint8Array,
    packet: Uint8Array,
  ): Uint8Array | Promise<Uint8Array>;
  close?(): void;
}

export function observerCheck(
  open: () => Promise<ObserverCore>,
): BallotClient["verifyObserverHistory"] {
  return async (input, packet) => {
    const pin = snapshot(input.pin, 32);
    const code = snapshot(input.code, 32);
    const bytes = snapshot(packet, 32 + observerLimit);
    const core = await open();
    try {
      const reply = await core.verifyObserverHistory("test", pin, code, bytes);
      if (
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(reply) !==
        '{"check":"authenticated"}'
      )
        throw Error("observer-unavailable");
    } finally {
      core.close?.();
    }
  };
}
