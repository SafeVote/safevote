export type TestBallotProfile = "mixed-test";

export const mixedTestRp = "vote.example.test";

/** Omission selects the ordinary rehearsal. An explicit value must name the
 * registered mixed test profile; the proposal cannot supply an RP or policy. */
export function ballotProfileFields(value: object): { readonly ballotProfile?: TestBallotProfile } {
  if (!("ballotProfile" in value)) return {};
  if (!Object.hasOwn(value, "ballotProfile") || value.ballotProfile !== "mixed-test")
    throw Error("invalid-wire");
  return { ballotProfile: "mixed-test" };
}
