// Shared platform adapter. Only Lean constructs and checks box-1 ballots.
import type { BoxPlatform, BoxProtocol, CastBody, Election } from "./platform.ts";
import { answer } from "../wasm/voter-core.ts";

type Operation = (input: Uint8Array<ArrayBuffer>) => Promise<string>;
interface BallotPort {
  seal: Operation;
  checkBody: Operation;
  challenge: Operation;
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

/** Keep one snapshot per checked election. The host supplies randomness and
 * retains the opening nonces locally for a possible challenge. */
export function leanBallot(platform: BoxPlatform, port: BallotPort): BoxProtocol {
  const web = SafeVoteWeb;
  const configs = new WeakMap<Election, { pin: string; cfg: unknown }>();
  function context(e: Election): [string, unknown] {
    const saved = configs.get(e);
    if (!saved || saved.pin !== e.pin) throw Error("invalid-election");
    return [saved.pin, saved.cfg];
  }
  const verifyBody: BoxProtocol["checkBody"] = async (e, body) => {
    const input = platform.json(["safevote-1", "box-check-body", context(e), body]);
    try {
      const result = answer(await port.checkBody(input), e.pin);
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
  return {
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
        const result = answer(await port.challenge(input), trust[0]);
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
            draws.push(
              web.scalar(nonce),
              web.scalar(coin()),
              web.scalar(coin()),
              web.scalar(coin()),
            );
          }
          draws.push(web.scalar(coin()));
        }
        input = platform.json([
          "safevote-1",
          "box-seal",
          trust,
          [voter, String(revision), marks.map(String), draws],
        ]);
        const result = answer(await port.seal(input), e.pin);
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
}
