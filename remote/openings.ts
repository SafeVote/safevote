import type { BoxProtocol } from "./protocol.ts";

/** Recheck a discarded draft with the same verifier used at preparation,
 * then compare the ciphertexts with the privately retained openings. */
export function challengeWith(checkBody: BoxProtocol["checkBody"]): BoxProtocol["challengeDraft"] {
  return async (e, draft, marks) => {
    const { P, Q, G, pow } = SafeVoteWeb;
    const cts = await checkBody(e, draft.body);
    let k = 0;
    for (const [i, race] of e.contests.entries()) {
      for (const j of race.choices.keys()) {
        const r = draft.openings[i]?.[j],
          ct = cts[k++];
        if (!(
          r !== undefined &&
          ct &&
          r > 0n &&
          r < Q &&
          ct[0] === pow(G, r) &&
          ct[1] === (pow(e.key, r) * (marks[i] === j ? G : 1n)) % P
        ))
          throw Error("opening-mismatch");
      }
    }
  };
}
