// Public exchange evidence for the 21-leaf, two-guardian file-backed mix.
import assert from "node:assert/strict";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { build, consistencyFrom, inclusionFrom, tileSource, treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { fixtureKey } from "./sig/composite.ts";

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
type RecordKey = ReturnType<typeof fixtureKey>;

export function mixFileEvents(
  pin: Uint8Array,
  code: Uint8Array,
  entries: Uint8Array[],
  note: (leaves: Uint8Array[]) => Uint8Array,
  canvass: RecordKey,
  other: RecordKey,
): Uint8Array[] {
  assert.equal(entries.length, 21);
  const events = entries.map((entry, position) => {
    const decoded = decode({ depth: 16, size: 65535 }, entry);
    assert(decoded.ok && isArray(decoded.value));
    const [rowType, version, critical] = decoded.value;
    assert(typeof rowType === "string" && typeof version === "bigint");
    assert(critical === 0n || critical === 1n);
    return { critical: critical === 1n, position, rowType, version: version.toString() };
  });
  assert.deepEqual(
    events.map((e) => [e.rowType, e.version]),
    [
      ["ceremony-commit", "1"],
      ["ceremony-commit", "1"],
      ["ceremony-share", "1"],
      ["ceremony-share", "1"],
      ["ceremony-final", "1"],
      ["ceremony-final", "1"],
      ["lock", "1"],
      ["ballot-header", "1"],
      ["roll-amend", "1"],
      ["ballot-header", "1"],
      ["ballot-header", "1"],
      ["close-row", "1"],
      ["close-row", "1"],
      ["count-row", "1"],
      ["mix-row", "2"],
      ["mix-row", "2"],
      ["open-row", "1"],
      ["open-row", "1"],
      ["ballots-row", "1"],
      ["ballots-row", "1"],
      ["count-row", "1"],
    ],
  );
  const file = Buffer.from(
    JSON.stringify({
      checkpoint: { root: hex(treeHash(entries)), size: entries.length },
      definition: hex(pin),
      election: hex(code),
      events,
      profile: "safevote-events-v1",
    }) + "\n",
  );
  function sign(fileBytes: Uint8Array, signer: RecordKey) {
    const fields = ["events", sha(fileBytes)];
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([code, "export-row", 1n, fields]),
    ]);
    const context = Buffer.from("sv2/mldsa65-p384-slh192s/export-row");
    const body = cbor([...fields, [[0n, signer.sign(message, context).sig]]]);
    return { entry: cbor(["export-row", 1n, 0n, sha(message), sha(body), fields]), body };
  }
  const good = sign(file, canvass);
  function placement(prefix: Uint8Array[]) {
    const leaves = [...prefix, good.entry];
    const tree = build(leaves);
    const source = tileSource(tree.tiles);
    return cbor([
      BigInt(prefix.length),
      note(leaves),
      inclusionFrom(source, prefix.length, tree.size),
      consistencyFrom(source, prefix.length, tree.size),
    ]);
  }
  const changed = sign(file.subarray(0, -1), canvass);
  const wrongSigner = sign(file, other);
  // Keep all 21 genuine entries but reverse the first two. Inclusion in the
  // new tree still holds; its consistency proof starts at a different root.
  const swapped = [item(entries, 1), item(entries, 0), ...entries.slice(2)];
  assert.notDeepEqual(treeHash(swapped), treeHash(entries));
  return [
    file,
    good.entry,
    good.body,
    placement(entries),
    changed.entry,
    changed.body,
    placement(swapped),
    wrongSigner.entry,
    wrongSigner.body,
  ];
}
