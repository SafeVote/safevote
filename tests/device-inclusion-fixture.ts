// Build an authenticated admission and its separate intake-signed timestamp.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";

export function deviceInclusionFixture(
  methods: string[] = ["second-device"],
  window = 60,
  fetches = 2,
  received = 15,
  fixed = false,
): {
  pins: { definition: string; election: string };
  tracker: string;
  revision: number;
  received: number;
  root: string;
  size: number;
  definition: Buffer;
  packet: Buffer;
  receivedStatement: Buffer;
  history: Buffer;
  note: Buffer;
} {
  assert(Number.isSafeInteger(received) && received >= 5);
  assert(methods.every((method) => !method.includes(",")));
  assert([window, fetches].every((n) => Number.isSafeInteger(n) && n >= 0));
  const generated = execFileSync(
    process.execPath,
    [
      "tests/generate-views.ts",
      ...(fixed ? ["--fixed-vectors"] : []),
      "--device-inclusion",
      methods.join(","),
      String(window),
      String(fetches),
      String(received),
    ],
    { maxBuffer: 4 * 1024 * 1024 },
  );
  if (fixed)
    assert.equal(
      hash("sha256", generated),
      "fdfb8483bc04808e868a106805129c1e91f2543eec79348c1137419694aa83ee",
    );
  const lines = parseDefinitionLines(generated.toString("utf8"));
  assert.equal(lines.length, 4);
  const pins = {
    definition: item(lines, 0).toString("hex"),
    election: item(lines, 1).toString("hex"),
  };
  const tracker = item(lines, 2).toString("hex");
  const packet = item(lines, 3);
  assert.equal(packet.subarray(0, 32).toString("hex"), tracker);
  const revision = packet.readUInt32BE(32);
  assert.equal(revision, 1);
  const receiptEnd = 40 + packet.readUInt32BE(36);
  const receivedStatement = packet.subarray(40, receiptEnd);
  const history = packet.subarray(receiptEnd + 4);
  assert.equal(history.length, packet.readUInt32BE(receiptEnd));
  assert.equal(history.toString("ascii", 0, 4), "SVA1");
  const rules = history.subarray(20, 20 + history.readUInt32BE(16));
  assert.equal(rules.toString("ascii", 0, 4), "SVD1");
  let pos = 20;
  for (let i = 0; i < 3; i++) pos += 4 + rules.readUInt32BE(pos); // definition, roll head, lock
  const note = rules.subarray(pos + 4, pos + 4 + rules.readUInt32BE(pos));
  const checkpoint = readCheckpoint(readNote(note).text);
  return {
    pins,
    definition: rules.subarray(24, 24 + rules.readUInt32BE(20)),
    tracker,
    revision,
    received,
    root: Buffer.from(checkpoint.root).toString("hex"),
    size: checkpoint.size,
    packet,
    receivedStatement,
    history,
    note,
  };
}
