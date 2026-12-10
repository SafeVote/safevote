// Classic box-1 ballot engine for Node and browser builds without Lean sealing.
import type { BitWire, Bytes, Ciphertext } from "../ui/web/verifier.ts";
import type { BoxProtocol, ContestBallot, Draft, Election, Need } from "./platform.ts";
import { platform } from "./platform.ts";
export type * from "./platform.ts";

globalThis.SafeVoteBox = ((): BoxProtocol => {
  const W = SafeVoteWeb;
  const { P, Q, G, cat, rsaBytes, word, arr, scalar, point, pow, pair, commit, cipher } = W;
  const { hash, number, product, challenge, response, json } = platform;
  const need: Need = platform.need;
  const scope = (e: Election, voter: unknown, revision: number, i: number) =>
    cat(e.bytes, rsaBytes(voter), word(revision), word(i));
  const select = (ctx: Bytes, j: number) => hash("selection", ctx, word(j));
  async function prepare(
    e: Election,
    voter: string,
    revision: number,
    marks: readonly number[],
  ): Promise<Draft> {
    need(Number.isInteger(revision) && revision > 0 && revision < 2 ** 32);
    arr(marks, e.contests.length);
    const coin = W.ballotCoins();
    const races: ContestBallot[] = [],
      openings: bigint[][] = [];
    for (const [i, race] of e.contests.entries()) {
      const ctx = scope(e, voter, revision, i),
        mark = marks[i],
        bits: BitWire[] = [],
        nonces: bigint[] = [];
      need(
        mark !== undefined && Number.isInteger(mark) && mark >= 0 && mark < race.choices.length,
        "missing-choice",
      );
      for (const j of race.choices.keys()) {
        const r = coin();
        nonces.push(r);
        bits.push(
          await W.prepare(e.key, await select(ctx, j), [
            mark === j ? "yes" : "no",
            scalar(r),
            scalar(coin()),
            [scalar(coin()), scalar(coin())],
          ]),
        );
      }
      const w = coin();
      const c = await challenge(
        "one",
        ctx,
        await hash("vector", json(bits)),
        point(pow(G, w)),
        point(pow(e.key, w)),
      );
      races.push([bits, response(c, w, nonces.reduce((a, b) => a + b, 0n) % Q)]);
      openings.push(nonces);
    }
    return { body: [voter, String(revision), races], openings };
  }
  async function checkBody(e: Election, body: unknown): Promise<Ciphertext[]> {
    const [voter, rev, races] = arr(body, 3),
      revision = number(rev),
      cts: Ciphertext[] = [];
    need(revision > 0);
    const ballots = arr(races, e.contests.length);
    for (const [i, contest] of e.contests.entries()) {
      const [bits, proof] = arr(ballots[i], 2),
        ctx = scope(e, voter, revision, i),
        [c, v] = pair(proof);
      need(c < Q && v < Q, "invalid-contest-proof");
      const selections = arr(bits, contest.choices.length);
      for (const [j, bit] of selections.entries())
        need(await W.bitOK(await select(ctx, j), e.key, bit), "invalid-selection-proof");
      const values = selections.map((bit) => cipher(arr(bit, 3)[0])),
        [a, b] = product(values);
      need(
        c ===
          (await challenge(
            "one",
            ctx,
            await hash("vector", json(bits)),
            commit(G, e.key, a, (b * pow(G, Q - 1n)) % P, c, v),
          )),
        "invalid-contest-proof",
      );
      cts.push(...values);
    }
    return cts;
  }
  async function challengeDraft(
    e: Election,
    draft: Draft,
    marks: readonly number[],
  ): Promise<void> {
    const cts = await checkBody(e, draft.body);
    let k = 0;
    for (const [i, race] of e.contests.entries()) {
      for (const j of race.choices.keys()) {
        const r = draft.openings[i]?.[j],
          ct = cts[k++];
        need(
          r !== undefined &&
            ct &&
            r > 0n &&
            r < Q &&
            ct[0] === pow(G, r) &&
            ct[1] === (pow(e.key, r) * (marks[i] === j ? G : 1n)) % P,
          "opening-mismatch",
        );
      }
    }
  }
  return { ...platform, prepare, checkBody, challengeDraft };
})();
