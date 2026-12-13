// Extract only the guardian proofs from each archived sum row. Lean independently
// selects the ballots and derives the group products and totals from those proofs.
import assert from "node:assert/strict";
import type { SignedRow } from "../remote/format2/close.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";

const limits = { depth: 16, size: 16 * 1024 * 1024 };
const isList = (value: Value): value is readonly Value[] => Array.isArray(value);

export function openSumResponse(sums: readonly Pick<SignedRow, "body">[]): Buffer {
  const contests = sums.map(({ body }) => {
    const decoded = decode(limits, body);
    assert(decoded.ok && isList(decoded.value));
    const [contest, kind, groups] = decoded.value;
    assert(typeof contest === "string" && kind === "sum" && groups && isList(groups));
    const shares = groups.map((group) => {
      assert(isList(group));
      return item(group, 3);
    });
    return [contest, shares];
  });
  const response = encode(limits, contests);
  assert(response.ok);
  return Buffer.from(response.bytes);
}
