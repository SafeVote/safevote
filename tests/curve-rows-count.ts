// §10.1 represents a contest with no counted ballots by an empty group list.
import type { Context } from "./curve-row-context.ts";
import type { Value } from "./reference/cbor.ts";
import { cbor } from "./results-export-fixture.ts";

export function count(c: Context): void {
  const projection = ["city", "sum"];
  const statement: Value[] = [...projection, [], []];
  const message = Buffer.concat([
    Buffer.from("sv2/id\0"),
    cbor([c.code, "count-row", 1n, statement]),
  ]);
  const signature = c.canvassRecord.sign(
    message,
    Buffer.from("sv2/mldsa65-p384-slh192s/count-row"),
  );
  c.row("count-row", true, statement, projection, [...statement, [[0n, signature.sig]]]);
}
