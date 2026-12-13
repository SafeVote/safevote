// Signed voting and canvass boundaries for the one-voter, automatic-acceptance fixture.
import assert from "node:assert/strict";
import type { Context } from "./curve-row-context.ts";
import { treeHash } from "./reference/log.ts";
import { cbor } from "./results-export-fixture.ts";

export function closes(c: Context, entries: Buffer[]): Buffer {
  assert.equal(entries.length, 9, "expected the ceremony, lock, ballot and affidavit");
  function append(kind: "voting" | "canvass"): Buffer {
    const size = entries.length;
    const root = Buffer.from(treeHash(entries));
    const projection = [kind, BigInt(size), root];
    const statement = [...projection, []];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([c.code, "close-row", 1n, statement]),
    ]);
    const signer = kind === "voting" ? c.witnessRecord : c.canvassRecord;
    const signature = signer.sign(message, Buffer.from("sv2/mldsa65-p384-slh192s/close-row")).sig;
    c.row(
      "close-row",
      true,
      statement,
      projection,
      [...statement, [[0n, signature]]],
      "connected-" + kind + "-close",
    );
    assert.equal(entries.length, size + 1, "close must be appended to the signed log prefix");
    return root;
  }
  append("voting");
  return append("canvass");
}
