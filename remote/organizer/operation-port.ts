// Public, test-mode approval view. No account reference, raw key or signer
// operation crosses this interface.
export interface Operation {
  definition: string;
  election: string;
  action: "replace" | "finish";
  head: { size: number; root: string };
  target: string | null;
  replacement: string | null;
  effect: "void-earlier" | "keep-earlier" | null;
  title: string;
  question: string;
}
/** Strong precondition on the exact replacement the registrar reviewed. */
export function replacementMatch(
  review: Pick<Operation, "target" | "replacement" | "effect">,
): string | undefined {
  const { target, replacement, effect } = review;
  if (!target || !replacement || (effect !== "void-earlier" && effect !== "keep-earlier"))
    return undefined;
  return '"' + target + "." + replacement + "." + effect + '"';
}
export type Result =
  | { action: "replace" }
  | { action: "finish"; counted: number; totals: number[] };
