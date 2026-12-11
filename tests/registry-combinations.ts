// Finite identifier choices in the integer sum profile at 1530983e.
// Integers such as threshold and selection limit are fixture parameters.
const hybrid = "voter-hybrid";
const prf = "voter-hybrid-prf";
const choices = ["none", "last-counts", "reissue"].flatMap((replacement) =>
  ["auto", "reviewed"].flatMap((acceptance) =>
    ["plurality", "n-of-m", "approval"].flatMap((variation) =>
      [[hybrid], [prf], [hybrid, prf], [prf, hybrid]].map((credentials) => ({
        replacement,
        acceptance,
        variation,
        credentials,
      })),
    ),
  ),
);

interface RuleCombination {
  kind: string;
  replacement: string;
  acceptance: string;
  variation: string;
  credentials: string[];
}
export const ruleCombinations: readonly RuleCombination[] = ["measure", "candidate"].flatMap(
  (kind) =>
    choices.map(({ replacement, acceptance, variation, credentials }) => ({
      kind,
      replacement,
      acceptance,
      variation,
      credentials,
    })),
);
