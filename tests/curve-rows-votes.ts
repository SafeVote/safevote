// Both v1 statements use the locked election code and a declared canvass row key.
import type { Context } from "./curve-row-context.ts";
import type { Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";

export function votes(c: Context): void {
  function signature(name: string, statement: Value[]): Uint8Array {
    const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([c.code, name, 1n, statement])]);
    return c.canvass.sign(message, Buffer.from("sv2/mldsa65-p384/" + name)).sig;
  }

  const handle = sha(Buffer.from("canvass fixture handle"));
  const tracker = sha(Buffer.from("canvass fixture tracker"));
  const projected = [handle, [tracker], "accepted"];
  const decision = [...projected, "reason.eligible"];
  c.row("decision", true, decision, projected, [
    ...decision,
    [0n, signature("decision", decision)],
  ]);

  const zero = [0n, sha(Buffer.alloc(0))];
  c.row("zero-report", false, zero, [0n], [...zero, [[0n, signature("zero-report", zero)]]]);
}
