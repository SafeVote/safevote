// Shared JSON object guard. No ballot format or protocol dependencies.
export type Fields = Record<string, unknown>;
export const isFields = (x: unknown): x is Fields =>
  typeof x === "object" && x !== null && !Array.isArray(x);
