// Both hosts check the exact Lean verdict. A browser check owns its worker.
import {
  approvalFileLimit,
  approvalReport,
  observerRecencyLimit,
} from "../../clients/typescript/observer-input.ts";
import { continuityInputLimit } from "../../clients/typescript/observer-continuity.ts";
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

export function approvalCheck(
  open: () => Promise<{
    verifyObserverApproval(
      mode: "test",
      pin: Uint8Array,
      code: Uint8Array,
      packet: Uint8Array,
    ): Uint8Array | Promise<Uint8Array>;
    close?(): void;
  }>,
): BallotClient["verifyObserverApproval"] {
  return async (input, fingerprint, file) => {
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw Error("observer-unavailable");
    const pin = snapshot(input.pin, 32);
    const code = snapshot(input.code, 32);
    const bytes = snapshot(file, approvalFileLimit);
    const packet = new Uint8Array(32 + bytes.length);
    for (let i = 0; i < 32; i++)
      packet[i] = Number.parseInt(fingerprint.slice(2 * i, 2 * i + 2), 16);
    packet.set(bytes, 32);
    const core = await open();
    try {
      const reply = await core.verifyObserverApproval("test", pin, code, packet);
      return approvalReport(reply, fingerprint);
    } finally {
      core.close?.();
    }
  };
}

export function continuityCheck(
  open: () => Promise<{
    observerContinuity(
      mode: "test",
      pin: Uint8Array,
      code: Uint8Array,
      packet: Uint8Array,
    ): Uint8Array | Promise<Uint8Array>;
    close?(): void;
  }>,
): BallotClient["observerContinuity"] {
  return async (input, packet) => {
    const pin = snapshot(input.pin, 32);
    const code = snapshot(input.code, 32);
    const bytes = snapshot(packet, continuityInputLimit);
    const core = await open();
    try {
      return await core.observerContinuity("test", pin, code, bytes);
    } finally {
      core.close?.();
    }
  };
}
