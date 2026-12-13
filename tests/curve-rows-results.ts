// Signed row-reader vectors. The close binds the empty log prefix; the export binds its exact LF.
import type { Context } from "./curve-row-context.ts";
import type { Value } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function results(c: Context): void {
  function signed(kind: string, critical: boolean, fields: Value[], projection: Value[]): void {
    const msg = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.code, kind, 1n, fields])]);
    const context = Buffer.from("sv2/mldsa65-p384-slh192s/" + kind);
    const members: Value = [[0n, c.canvassRecord.sign(msg, context).sig]];
    c.row(kind, critical, fields, projection, [...fields, members]);
  }
  const projection: Value[] = ["canvass", 0n, treeHash([])];
  signed("close-row", true, [...projection, []], projection);
  const file = Buffer.from('{"events":[]}\n');
  const exported: Value[] = ["events", sha(file)];
  signed("export-row", false, exported, exported);
  c.add("export-file", file);
}
