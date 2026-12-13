// Generate the full report suite with fresh or public seeded keys, or reproduce the six retained fields.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";

const args = process.argv.slice(2);
const retained = args.length === 1 && args[0] === "--fixed-vectors";
const full = args.length === 1 && args[0] === "--fixed-all";
assert(
  retained || full || args.length === 0,
  "expected --fixed-vectors, --fixed-all or no arguments",
);
const seeded = retained || full;
const makeKey = seeded ? fixedVectors(["--check-report"]).key : fixtureKey;
const roles = Array.from({ length: 4 }, () => makeKey());
const opening = parseDefinitionLines(
  execFileSync(
    process.execPath,
    ["tests/generate-views.ts", ...(seeded ? ["--fixed-vectors"] : []), "--opening-quorum"],
    {
      input: Buffer.concat(roles.map((key) => key.pk)),
      encoding: "utf8",
    },
  ),
);
assert.equal(opening.length, 21);
const [pin, code, definition] = [item(opening, 0), item(opening, 1), item(opening, 2)];
const checkpointText = item(opening, 5);
const subject = Buffer.alloc(32, 4);
const time = 1800000010n;
const kind = "check-report";
const context = Buffer.from("sv2/mldsa65-p384/" + kind);
function bytes(fields: Value[]) {
  const encoded = encode({ depth: 16, size: 1 << 20 }, fields);
  assert(encoded.ok);
  return encoded.bytes;
}
function report(
  outcome: string,
  checkpoint: Value[],
  variant: "valid" | "damaged" | "wrong-key" | "wrong-context" = "valid",
) {
  const statement = [subject, checkpoint, outcome, time];
  const input = Buffer.concat([Buffer.from("sv2/id\0"), bytes([code, kind, 1n, statement])]);
  const signer = item(roles, variant === "wrong-key" ? 1 : 0);
  const signature = Buffer.from(
    signer.sign(
      input,
      variant === "wrong-context" ? Buffer.from("sv2/mldsa65-p384/refusal") : context,
    ).sig,
  );
  if (variant === "damaged") signature[0] = signature.readUInt8(0) ^ 1;
  const body = bytes([...statement, signature]);
  return [bytes([kind, 1n, 0n, sha256(input), sha256(body), [subject, outcome]]), body];
}
const checkpointDigest = sha256(checkpointText);
const checkpoint = [checkpointDigest];
const draft = report("draft-mismatch", []);
const fields = retained
  ? [definition, pin, code, Buffer.alloc(4), ...draft]
  : [
      definition,
      pin,
      code,
      subject,
      checkpointDigest,
      ...draft,
      ...report("not-included", checkpoint),
      ...report("not-mine", checkpoint),
      ...report("not-mine", checkpoint, "damaged"),
      ...report("not-mine", checkpoint, "wrong-key"),
      ...report("not-mine", checkpoint, "wrong-context"),
      ...report("unknown", checkpoint),
      ...report("draft-mismatch", checkpoint),
      ...report("not-mine", [Buffer.alloc(31, 2)]),
    ];
for (const field of fields) console.log(Buffer.from(field).toString("base64"));
