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

/** Only a manual test election with hybrid credentials supports an open tally. */
export function tallyFields(value: object): { readonly tally?: "open" } {
  if (!("tally" in value)) return {};
  if (
    !Object.hasOwn(value, "tally") ||
    value.tally !== "open" ||
    "schedule" in value ||
    "ballotProfile" in value
  )
    throw Error("invalid-wire");
  return { tally: "open" };
}
