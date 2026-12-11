// Both hosts check the exact Lean verdict. A browser check owns its worker.
import { observerRecencyLimit } from "../../clients/typescript/observer-input.ts";
import { snapshot } from "../../wasm/format2-input.ts";
import type { BallotClient } from "./ballot.ts";

interface ObserverCore {
  assessObserverHistory(
    mode: "test",
    pin: Uint8Array,
    code: Uint8Array,
    packet: Uint8Array,
  ): Uint8Array | Promise<Uint8Array>;
  close?(): void;
}

export function observerCheck(
  open: () => Promise<ObserverCore>,
): BallotClient["assessObserverHistory"] {
  return async (input, packet) => {
    const pin = snapshot(input.pin, 32);
    const code = snapshot(input.code, 32);
    const bytes = snapshot(packet, observerRecencyLimit);
    const core = await open();
    try {
      const reply = await core.assessObserverHistory("test", pin, code, bytes);
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(reply);
      if (text === '{"check":"recent"}') return "recent";
      if (text === '{"check":"outside-window"}') return "outside-window";
      throw Error("observer-unavailable");
    } finally {
      core.close?.();
    }
  };
}
