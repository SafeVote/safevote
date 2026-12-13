// Independent events.json projection and signed export placement for synthetic mix elections.
import assert from "node:assert/strict";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { build, consistencyFrom, inclusionFrom, tileSource, treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { fixtureKey } from "./sig/composite.ts";

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
type RecordKey = ReturnType<typeof fixtureKey>;

type Note = (entries: Uint8Array[]) => Uint8Array;

function project(entries: Uint8Array[]) {
  return entries.map((entry, position) => {
    const decoded = decode({ depth: 16, size: 65535 }, entry);
    assert(decoded.ok && isArray(decoded.value));
    const [rowType, version, critical] = decoded.value;
    assert(typeof rowType === "string" && typeof version === "bigint");
    assert(critical === 0n || critical === 1n);
    return { critical: critical === 1n, position, rowType, version: version.toString() };
  });
}

function eventsFile(
  pin: Uint8Array,
  code: Uint8Array,
  entries: Uint8Array[],
  events: ReturnType<typeof project>,
) {
  return Buffer.from(
    JSON.stringify({
      checkpoint: { root: hex(treeHash(entries)), size: entries.length },
      definition: hex(pin),
      election: hex(code),
      events,
      profile: "safevote-events-v1",
    }) + "\n",
  );
}

function sign(code: Uint8Array, fileBytes: Uint8Array, signer: RecordKey) {
  const fields = ["events", sha(fileBytes)];
  const message = Buffer.concat([Buffer.from("sv2/id\0"), cbor([code, "export-row", 1n, fields])]);
  const context = Buffer.from("sv2/mldsa65-p384-slh192s/export-row");
  const body = cbor([...fields, [[0n, signer.sign(message, context).sig]]]);
  return { entry: cbor(["export-row", 1n, 0n, sha(message), sha(body), fields]), body };
}
function placement(prefix: Uint8Array[], entry: Uint8Array, note: Note) {
  const leaves = [...prefix, entry];
  const tree = build(leaves);
  const source = tileSource(tree.tiles);
  return cbor([
    BigInt(prefix.length),
    note(leaves),
    inclusionFrom(source, prefix.length, tree.size),
    consistencyFrom(source, prefix.length, tree.size),
  ]);
}

export function witnessedEvents(
  pin: Uint8Array,
  code: Uint8Array,
  entries: Uint8Array[],
  note: Note,
  canvass: RecordKey,
): [Buffer, Uint8Array, Uint8Array, Uint8Array] {
  const file = eventsFile(pin, code, entries, project(entries));
  const good = sign(code, file, canvass);
  return [file, good.entry, good.body, placement(entries, good.entry, note)];
}

export function mixFileEvents(
  pin: Uint8Array,
  code: Uint8Array,
  entries: Uint8Array[],
  note: (leaves: Uint8Array[]) => Uint8Array,
  canvass: RecordKey,
  other: RecordKey,
): Uint8Array[] {
  const events = project(entries);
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
  const good = witnessedEvents(pin, code, entries, note, canvass);
  const [file] = good;
  const changed = sign(code, file.subarray(0, -1), canvass);
  const wrongSigner = sign(code, file, other);
  // Keep all 21 genuine entries but reverse the first two. Inclusion in the
  // new tree still holds; its consistency proof starts at a different root.
  const swapped = [item(entries, 1), item(entries, 0), ...entries.slice(2)];
  assert.notDeepEqual(treeHash(swapped), treeHash(entries));
  return [
    ...good,
    changed.entry,
    changed.body,
    placement(swapped, good[1], note),
    wrongSigner.entry,
    wrongSigner.body,
  ];
}
