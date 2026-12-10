// Only named files from the pinned reactor build can enter the web tree.
// The mirror checker uses the same names, never routes from a manifest.
export const coreNotices = [
  "SafeVote-LICENSE",
  "lean4-hash-LICENSE",
  "Lean-LICENSE",
  "Lean-LICENSES",
  "VIR-LICENSE",
  "VIR-NOTICE",
] as const;
export const haclNotices = ["HACL-LICENSE", "KaRaMeL-NOTICE"] as const;
