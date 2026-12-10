// The experimental voter build embeds the reactor inside the integrity-checked
// recount bundle. Opening offline.html never needs a fetch or a server.
import type { Recounter } from "../remote/recount.ts";
import { lines } from "../remote/record-lines.ts";
import { isFields, isRecount } from "../remote/results.ts";
import { recount } from "./client.ts";

declare const SAFE_VOTE_WASM: string;
let binary: Uint8Array | undefined;
export function core(): Uint8Array {
  return (binary ??= Uint8Array.from(atob(SAFE_VOTE_WASM), (c) => c.charCodeAt(0)));
}

export function answer(text: string, pin: string): Record<string, unknown> {
  const reply: unknown = JSON.parse(text);
  if (!isFields(reply) || reply["version"] !== 1) throw Error("verifier-failure");
  if (reply["ok"] === false && typeof reply["error"] === "string") throw Error(reply["error"]);
  const result = reply["result"];
  if (reply["ok"] !== true || !isFields(result) || result["electionPin"] !== pin)
    throw Error("verifier-failure");
  return result;
}

export const count: Pick<Recounter, "lines" | "recount"> = {
  lines,
  async recount(pin, source, ticket, signal) {
    // Preserve the exact lines and their final LF. The host's fatal UTF-8
    // decoder and lines() reject invalid bytes and unterminated records.
    const encoder = new TextEncoder();
    async function* encoded(): AsyncGenerator<Uint8Array, void> {
      for await (const line of source) {
        if (line.length > 1048576 || line.includes("\n")) throw Error("request-limit");
        yield encoder.encode(line + "\n");
      }
    }
    const receipt = ticket === undefined ? undefined : SafeVoteBox.json(ticket);
    try {
      const result = answer(await recount(core(), pin, encoded(), receipt, signal), pin);
      if (!isRecount(result)) throw Error("verifier-failure");
      return result;
    } finally {
      receipt?.fill(0);
    }
  },
};
