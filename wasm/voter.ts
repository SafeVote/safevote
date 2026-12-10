// The experimental voter build embeds the reactor inside the integrity-checked
// recount bundle. Opening offline.html never needs a fetch or a server.
import type { BoxProtocol, CastBody, Election } from "../remote/protocol.ts";
import type { Recounter } from "../remote/recount.ts";
import { lines } from "../remote/record-lines.ts";
import { isFields, isRecount } from "../remote/results.ts";
import { challenge, checkBody, recount, seal } from "./client.ts";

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
const configs = new WeakMap<Election, { pin: string; cfg: unknown }>();
function context(e: Election): [string, unknown] {
  const saved = configs.get(e);
  if (!saved || saved.pin !== e.pin) throw Error("invalid-election");
  return [saved.pin, saved.cfg];
}
const verifyBody: BoxProtocol["checkBody"] = async (e, body) => {
  const input = platform.json(["safevote-1", "box-check-body", context(e), body]);
  try {
    const result = answer(await checkBody(core(), input), e.pin);
    const ciphertexts: unknown = result["ciphertexts"];
    if (
      result["check"] !== "box-check-body" ||
      !Array.isArray(ciphertexts) ||
      ciphertexts.length !== e.width
    )
      throw Error("verifier-failure");
    return ciphertexts.map(web.cipher);
  } finally {
    input.fill(0);
  }
};
const web = SafeVoteWeb;
const platform = SafeVoteBox;
const box: BoxProtocol = {
  ...platform,
  async election(pin, cfg) {
    const snapshot = structuredClone(cfg);
    const e = await platform.election(pin, snapshot);
    configs.set(e, { pin, cfg: snapshot });
    return e;
  },
  checkBody: verifyBody,
  async challengeDraft(e, draft, marks) {
    // Send the exact draft to the proof checker again. Re-encrypting freshly
    // prepared choices alone would not check the ballot the voter discarded.
    const trust = context(e);
    const input = platform.json([
      "safevote-1",
      "box-challenge",
      trust,
      [draft.body, marks.map(String), draft.openings.map((row) => row.map(web.scalar))],
    ]);
    try {
      const result = answer(await challenge(core(), input), trust[0]);
      if (e.pin !== trust[0] || result["check"] !== "box-challenge")
        throw Error("verifier-failure");
    } finally {
      input.fill(0);
    }
  },
  async prepare(e, voter, revision, marks) {
    const trust = context(e);
    const draws: string[] = [];
    const coin = web.ballotCoins();
    const openings: bigint[][] = [];
    let input: Uint8Array<ArrayBuffer> | undefined;
    try {
      for (const race of e.contests) {
        const row: bigint[] = [];
        openings.push(row);
        for (let i = 0; i < race.choices.length; i++) {
          const nonce = coin();
          row.push(nonce);
          draws.push(web.scalar(nonce), web.scalar(coin()), web.scalar(coin()), web.scalar(coin()));
        }
        draws.push(web.scalar(coin()));
      }
      input = platform.json([
        "safevote-1",
        "box-seal",
        trust,
        [voter, String(revision), marks.map(String), draws],
      ]);
      const result = answer(await seal(core(), input), e.pin);
      const body = result["body"];
      if (result["check"] !== "box-seal" || !isBody(body, voter, revision))
        throw Error("verifier-failure");
      return { body, openings };
    } catch (cause) {
      for (const row of openings) row.fill(0n);
      throw cause;
    } finally {
      input?.fill(0);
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
