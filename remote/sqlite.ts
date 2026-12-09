import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";

/** A prepared statement whose result rows have the shape declared next to its SQL. */
export type Statement<Row> = Omit<StatementSync, "get" | "all"> & {
  get(...params: SQLInputValue[]): Row | undefined;
  all(...params: SQLInputValue[]): Row[];
};

// Node's sqlite API does not infer the projection of a SELECT. Keep its
// parameter and update types, and declare each result shape next to the SQL.
export function statement<Row>(db: DatabaseSync, text: string): Statement<Row> {
  // The one place a declared row shape is trusted to match its SQL. TypeScript cannot
  // relate the two, so the assertion has to pass through unknown.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
  return db.prepare(text) as unknown as Statement<Row>;
}
