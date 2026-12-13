// Both signed preset packets regenerate with make seeded-vectors. The accepted
// packet is also the retained Chapter 4 preset with its exact rule-list check.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { frame } from "../remote/format2/recording.ts";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { WireCase } from "./wire-case.ts";

function array(value: Value): readonly Value[] {
  assert(typeof value === "object" && !(value instanceof Uint8Array));
  return value;
}
function fields(bytes: Buffer) {
  const decoded = decode({ depth: 16, size: 1 << 20 }, bytes);
  assert(decoded.ok);
  return array(decoded.value);
}

export function parameterCases(): WireCase[] {
  const cases: WireCase[] = [];
  const adopted = gunzipSync(readFileSync("tests/fixtures/chapter-four-preset.txt.gz"), {
    maxOutputLength: 1 << 20,
  });
  for (const [variant, lines] of [
    ["good", parseDefinitionLines(adopted.toString("utf8"))],
    ["fixed", definitionLines("tests/fixtures/wire-preset-fixed.txt")],
  ] as const) {
    assert.equal(lines.length, 4);
    const preset = item(lines, 2);
    cases.push({
      id: "parameters-signed-preset-" + variant,
      args: [
        "verify-preset-definition",
        "test",
        item(lines, 0).toString("hex"),
        item(lines, 1).toString("hex"),
        sha(preset).toString("hex"),
      ],
      input: Buffer.concat([frame(preset), item(lines, 3)]),
      ...(variant === "fixed" && { refusal: "definition.preset" }),
    });
  }

  const fixture = definitionLines("tests/fixtures/ceremony-four.txt");
  const raw = item(fixture, 0),
    pin = item(fixture, 1);
  const n = 20; // Four commitments, twelve deliveries and four final rows.
  const rows = Array.from({ length: n }, (_, i) => [
    item(fixture, 4 + i),
    item(fixture, 4 + n + i),
  ]);
  const args = ["verify-ceremony-stream", "test", pin.toString("hex")];
  function stream(pairs: Buffer[][]): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(pairs.length);
    return Buffer.concat([
      Buffer.from("SVCS"),
      count,
      frame(raw),
      ...pairs.flatMap((pair) => pair.map((b) => frame(b))),
    ]);
  }
  cases.push({ id: "parameters-ceremony", args, input: stream(rows) });
  // Recompute the row identifier and body digest. The stream checks the
  // announced joint group element before it considers the final signature.
  const position = n - 1;
  const final = item(rows, position),
    original = fields(item(final, 0)),
    body = fields(item(final, 1));
  const suite = Buffer.from(
    "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
    "hex",
  );
  const hd = sha(Buffer.concat([Buffer.from("sv2/definition\0"), cbor([suite, pin])]));
  function id(values: readonly Value[]) {
    return sha(
      Buffer.concat([
        Buffer.from("sv2/id\0"),
        cbor([hd, "ceremony-final", 1n, values.slice(0, 4)]),
      ]),
    );
  }
  assert.equal(original[0], "ceremony-final");
  assert.deepEqual(original[3], new Uint8Array(id(body)));
  const altered = body.with(3, Buffer.alloc(512));
  const bytes = cbor(altered);
  const entry = cbor(original.with(3, id(altered)).with(4, sha(bytes)));
  cases.push({
    id: "parameters-invalid-joint-key",
    args,
    input: stream(rows.with(position, [entry, bytes])),
    refusal: "suite.element",
  });

  // The four-slot prepare-enrollment command checks key separation before it
  // issues signing transcripts. Reuse four real public row keys as test keys.
  const authorities = array(item(fields(raw), 10));
  const roster = array(item(array(item(authorities, 5)), 1));
  const keys = roster.map((row) => {
    const key = item(array(item(array(row), 1)), 1);
    assert(key instanceof Uint8Array && key.byteLength === 2049);
    return Buffer.from(key);
  });
  const scopes = [
    pin,
    sha(Buffer.from("wire test roll")),
    sha(Buffer.from("wire test election")),
    sha(Buffer.from("wire test challenge")),
  ];
  function enrollment(rosterKeys: Buffer[]) {
    return Buffer.concat([...scopes, ...rosterKeys].map((b) => frame(b)));
  }
  const prepare = ["prepare-enrollment", "test"];
  cases.push({ id: "parameters-enrollment", args: prepare, input: enrollment(keys) });
  const duplicate = Buffer.from(item(keys, 3));
  item(keys, 0).copy(duplicate, 0, 0, 1952);
  cases.push({
    id: "parameters-repeated-key-component",
    args: prepare,
    input: enrollment(keys.with(3, duplicate)),
    refusal: "credential.type",
  });
  return cases;
}
