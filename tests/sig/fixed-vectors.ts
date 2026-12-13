// Public, repeatable test inputs for the frozen Format 2 examples. No part of
// a production signer, worker or service imports this generator.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { representative, rowAlgorithm } from "../reference/composite.ts";
import type { fixtureKey } from "./composite.ts";
import { curves } from "./ecdsa.ts";
import { fromBigEndian } from "./harness.ts";

// Keep the mode explicit and bounded. In particular it cannot be inherited
// through the environment by a demo, enrollment or a load rehearsal.
// The same list drives both the exact argument check and the byte comparisons.
export const signedViews: readonly (readonly [string, ...string[]])[] = [
  ["chapter-four-amendments.txt.gz", "--definition-amend", "--chapter-four-refusals"],
  ["amended-drop-option.txt.gz", "--amended-drop-option"],
  ["chapter-four-preset.txt.gz", "--preset-definition", "good"],
  ["wire-preset-fixed.txt", "--preset-definition", "fixed"],
  ["wire-proofs.bin", "--wire-history", "--vote-for-one"],
  ["wire-unknown-handle.txt.gz", "--wire-history", "--unknown-handle"],
  ["vote-for-two.txt.gz", "--rule-combination", "4", "--vote-for-two"],
  ["definition-amend.txt", "--definition-amend"],
  ["wire-history.txt.gz", "--wire-history"],
  ["closed.txt", "--closed"],
  ["intake-replies.txt", "--intake-replies"],
];
const cases = [
  ...signedViews.map(([, ...args]) => args),
  // Separate generators, externally supplied keys and file outputs.
  ["--chapter-two"],
  ["--results-export"],
  ["--record-export-outsider"],
  ["--witnessed-export-outsider"],
  ["--open-export"],
  ["--county-files", "65"],
  ["--county-files", "48898"],
  ["--open-unit-report-faults"],
  ["--open-unit-repeat-mixer"],
  ["--many-contest", "1"],
  ["--opening-quorum"],
  ["--check-report"],
  ["--amended-audit"],
  ["--credential-registry"],
  ["--platform-ballot"],
  ["--tally"],
  ["--rule-combination", "84", "--registered"],
  ["--rule-combination", "0", "--chapter-eight"],
  ["--rule-combination", "24", "--chapter-eight"],
  ["--open-unit-write-in", "good"],
  ["--mixed-units"],
  ["--districts"],
  ["--handoff-districts", "--other-style"],
  ["--witness-quorums"],
  ["--timed-intake"],
  ["--device-inclusion", "second-device", "60", "2", "15"],
  ["--ceremony-five"],
  ["--rule-combination", "8", "--approval-proof-pair"],
  ["--scale-v3", "2"],
];
const seed = Buffer.from("SafeVote/WIRE-04/public-test-seed/v1", "ascii");

interface FixedVectors {
  key: typeof fixtureKey;
  bytes: (length: number) => Buffer;
}

export function fixedVectors(options: readonly string[]): FixedVectors {
  // A scale fixture writes its files into a fresh directory. Its location
  // must not affect the signed bytes.
  const scale = options[0] === "--scale-v3" || options[0] === "--county-files";
  if (scale) assert(options.length === 3 && options[2], "expected scale output directory");
  const name = JSON.stringify(scale ? options.slice(0, 2) : options);
  assert(
    cases.some((args) => JSON.stringify(args) === name),
    "unsupported fixed vector",
  );
  let serial = 0;
  function bytes(length: number): Buffer {
    return createHash("shake256", { outputLength: length })
      .update(seed)
      .update(JSON.stringify([name, serial++, length]))
      .digest();
  }
  function key(record = false): ReturnType<typeof fixtureKey> {
    const ml = bytes(32);
    const p384 = curves.find((c) => c.name === "p384");
    assert(p384);
    let scalar = bytes(48);
    while (fromBigEndian(scalar) === 0n || fromBigEndian(scalar) >= p384.n) scalar = bytes(48);
    const material = Buffer.concat([ml, scalar, record ? bytes(72) : Buffer.alloc(0)]);
    function run(operation: "public" | "sign", input: Uint8Array) {
      return execFileSync("build/fixture-openssl", [record ? "record" : "row", operation], {
        input: Buffer.concat([material, input]),
      });
    }
    const pk = run("public", Buffer.alloc(0));
    assert.equal(pk.length, record ? 2097 : 2049);
    const type = "mldsa65-ecdsa-p384-sha512";
    return {
      pk,
      sign(M, ctx) {
        const sig = run("sign", representative(rowAlgorithm, M, ctx));
        assert.equal(sig.length, record ? 19629 : 3405);
        const result = { pk, M, ctx, sig };
        return record
          ? {
              ...result,
              type: "composite-slh:" + type + ":slh-dsa-sha2-192s",
              second: Buffer.from("mldsa65-p384-slh192s"),
            }
          : { ...result, type: "composite:" + type };
      },
    };
  }
  return { key, bytes };
}
