import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";

// Node's sqlite API does not infer the projection of a SELECT. Keep its
// parameter and update types, and declare each result shape next to the SQL.
export function statement<Row>(db: DatabaseSync, text: string) {
  return db.prepare(text) as unknown as Omit<StatementSync, "get" | "all"> & {
    get(...params: SQLInputValue[]): Row | undefined;
    all(...params: SQLInputValue[]): Row[];
  };
}
