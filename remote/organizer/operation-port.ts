// Public, test-mode approval view. No account reference, raw key or signer
// operation crosses this interface.
export interface Operation {
  definition: string;
  election: string;
  action: "replace" | "finish";
  head: { size: number; root: string };
  target: string | null;
  replacement: string | null;
  title: string;
  question: string;
}
export type Result =
  | { action: "replace" }
  | { action: "finish"; counted: number; totals: number[] };
