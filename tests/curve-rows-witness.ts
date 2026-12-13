import assert from "node:assert/strict";
import { makeComposite } from "./log/checkpoint.ts";
import { printCheckpoint, printNote, treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { fixtureKey } from "./sig/composite.ts";

export function oneVoter(
  handle: Buffer,
  credential: Buffer,
): { head: Buffer; leaf: Buffer; body: Buffer } {
  assert.equal(handle.length, 32, "expected a 32-byte voter handle");
  const salt = sha(Buffer.from("one-voter fixture registration salt"));
  const commitment = sha(
    Buffer.concat([Buffer.from("sv2/reg-commit\0"), cbor([salt, "test-voter"])]),
  );
  const leaf = cbor([handle, sha(credential), "west", "ward", "voter", commitment]);
  const keySalt = sha(Buffer.from("one-voter fixture enrollment key salt"));
  const body = cbor([1n, treeHash([leaf]), [["ward", 0n, 1n]], keySalt]);
  return { head: sha(body), leaf, body };
}

export function checkpoint(
  entries: Buffer[],
  intake: ReturnType<typeof fixtureKey>,
  witness: ReturnType<typeof fixtureKey>,
): Buffer {
  const origin = "log.example/lock";
  const text = printCheckpoint({
    origin,
    size: entries.length,
    root: treeHash(entries),
    extensions: [],
  });
  const time = 1_800_000_000 + entries.length;
  return Buffer.from(
    printNote({
      text,
      lines: [
        makeComposite(text, time, origin, intake.sign).line,
        makeComposite(text, time + 1, "witness.example/review", witness.sign).line,
      ],
    }),
  );
}
