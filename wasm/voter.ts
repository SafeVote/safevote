// The experimental voter build embeds the reactor inside the integrity-checked
// recount bundle. Opening offline.html never needs a fetch or a server.
import type { BoxProtocol, CastBody, Election } from "../remote/protocol.ts";
import type { Recounter } from "../remote/recount.ts";
import { lines } from "../remote/record-lines.ts";
import { isFields, isRecount } from "../remote/results.ts";
import { recount, seal } from "./client.ts";

declare const SAFE_VOTE_WASM: string;
let binary: Uint8Array | undefined;
function core(): Uint8Array {
  return (binary ??= Uint8Array.from(atob(SAFE_VOTE_WASM), (c) => c.charCodeAt(0)));
}

function answer(text: string, pin: string): Record<string, unknown> {
  const reply: unknown = JSON.parse(text);
  if (!isFields(reply) || reply["version"] !== 1) throw Error("verifier-failure");
  if (reply["ok"] === false && typeof reply["error"] === "string") throw Error(reply["error"]);
  const result = reply["result"];
  if (reply["ok"] !== true || !isFields(result) || result["electionPin"] !== pin)
    throw Error("verifier-failure");
  return result;
}

// The caller also checks all selection and contest proofs before offering a draft.
function isBody(value: unknown, voter: string, rev: number): value is CastBody {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value[0] === voter &&
    value[1] === String(rev) &&
    Array.isArray(value[2])
  );
}
const configs = new WeakMap<Election, unknown>();
const web = SafeVoteWeb;
const platform = SafeVoteBox;
const box: BoxProtocol = {
  ...platform,
  async election(pin, cfg) {
    const e = await platform.election(pin, cfg);
    configs.set(e, cfg);
    return e;
  },
  async prepare(e, voter, revision, marks) {
    const cfg = configs.get(e);
    if (!cfg) throw Error("invalid-election");
    const draws: string[] = [];
    const openings = e.contests.map((race) => {
      const nonces = race.choices.map(() => {
        const nonce = web.coin();
        draws.push(
          web.scalar(nonce),
          web.scalar(web.coin()),
          web.scalar(web.coin()),
          web.scalar(web.coin()),
        );
        return nonce;
      });
      draws.push(web.scalar(web.coin()));
      return nonces;
    });
    const input = SafeVoteBox.json([
      "safevote-1",
      "box-seal",
      [e.pin, cfg],
      [voter, String(revision), marks.map(String), draws],
    ]);
    try {
      const result = answer(await seal(core(), input), e.pin);
      const body = result["body"];
      if (result["check"] !== "box-seal" || !isBody(body, voter, revision))
        throw Error("verifier-failure");
      return { body, openings };
    } finally {
      input.fill(0);
      draws.fill("");
    }
  },
};

const count: Pick<Recounter, "lines" | "recount"> = {
  lines,
  async recount(pin, source, ticket) {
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
    const result = answer(await recount(core(), pin, encoded(), receipt), pin);
    if (!isRecount(result)) throw Error("verifier-failure");
    return result;
  },
};

// Match the classic script contract used by the voter and local rehearsal.
globalThis.SafeVoteBox = box;
globalThis.SafeVoteCount = count;
