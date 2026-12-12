// Each supplied SVA1 is signed through its last (skippable) affidavit entry.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { hash } from "node:crypto";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { ruleCombinations } from "./registry-combinations.ts";

function framed(fields: Buffer[]) {
  return Buffer.concat(
    fields.flatMap((value) => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(value.length);
      return [size, value];
    }),
  );
}
function checkAffidavit(
  pins: string[],
  fields: Buffer[],
  expected: string | { tracker: string; commitment: string; time: string },
): void {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-affidavit", "test", ...pins],
    framed(fields),
  );
  if (r.error) throw r.error;
  const answer = r.stdout.toString().trimEnd();
  assert.equal(r.status, typeof expected === "string" ? 1 : 0, answer + " " + r.stderr.toString());
  if (typeof expected === "string") assert.equal(answer, "refuse " + expected);
  else assert.deepEqual(JSON.parse(answer) as unknown, expected);
}

function canonical(value: Value): Buffer {
  const encoded = encode({ depth: 16, size: 1 << 20 }, value);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}

// CODEC-03, profile 0 at 325c3f45. The five base64 lines retain only the
// public definition pin, election code, witnessed SVA1, signed body and credential.
function retainedAffidavit(): void {
  const fields = definitionLines("tests/fixtures/affidavit-commit.txt");
  assert.equal(fields.length, 5);
  const [pin, code, history, body, credential] = fields;
  assert(pin && code && history && body && credential);
  const handle = Buffer.from(
    "00000000000000000000000000000000000000000000000000000000000004d3",
    "hex",
  );
  const tracker = "961421b9d621fcb2648b081d9cfd976bcfca7a14270174c8ac697d1da7e028b3";
  const commitment = "85ede5e01e0ab730e83a0ab775ee4332bb0d5d3160796e611942d33807a1b938";
  const projection = [handle, Buffer.from(tracker, "hex")];
  const statement = [...projection, Buffer.from(commitment, "hex"), 15n];
  const type = "affidavit-commit";
  const preimage = Buffer.concat([Buffer.from("sv2/id\0"), canonical([code, type, 1n, statement])]);
  const id = hash("sha256", preimage, "buffer");
  assert.equal(
    id.toString("hex"),
    "dea2aae00fd3b4b97d15b73730882bdd7ec8e1d9f60680c21395caa76df65535",
  );
  const bodyDigest = hash("sha256", body, "buffer");
  assert.equal(
    bodyDigest.toString("hex"),
    "2fb64e8d57595f598b2cf21d712ccd475d7d7b009f0947c09010514cd8f4cd41",
  );
  assert.equal(body.length, 3512);
  assert.deepEqual(body, canonical([...statement, body.subarray(-3405)]));

  // Inside SVA1, the nested SVD1 has ten entries. Index 9 is the final
  // witnessed entry. Its four-byte length is immediately before the bytes.
  assert.equal(history.readUInt32BE(28), 10);
  assert.equal(history.readUInt32BE(77297), 157);
  const entry = history.subarray(77301, 77301 + 157);
  assert.equal(
    hash("sha256", entry),
    "2bfb8a991e0eef7c89f37c62adb1fd705a8a5676aa5cac894f9e3b322e6daa98",
  );
  assert.deepEqual(entry, canonical([type, 1n, 0n, id, bodyDigest, projection]));
  checkAffidavit([pin.toString("hex"), code.toString("hex")], [history, body, credential], {
    tracker,
    commitment,
    time: "15",
  });
}

function exercise(type: string, replacement: string) {
  const index = ruleCombinations.findIndex(
    (p) =>
      p.kind === "measure" &&
      p.variation === "plurality" &&
      p.acceptance === "auto" &&
      p.replacement === replacement &&
      p.credentials.length === 1 &&
      p.credentials[0] === type,
  );
  assert(index >= 0);
  const bytes = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--rule-combination", String(index), "--affidavit"],
      { encoding: "utf8", maxBuffer: 16 << 20 },
    ),
  );
  assert.equal(bytes.length, 28);
  const [pin, code, tracker, commitment] = bytes.slice(0, 4).map((b) => b.toString("hex"));
  assert(pin && code && tracker && commitment);
  const pins = [pin, code];
  const accepted = { tracker, commitment, time: "15" };
  const cases = Array.from({ length: 8 }, (_, i) => bytes.slice(4 + 3 * i, 7 + 3 * i));
  function check(fields: Buffer[], refusal?: string) {
    checkAffidavit(pins, fields, refusal ?? accepted);
  }
  const authentic = item(cases, 0);
  if (replacement === "reissue") {
    // The row was signed by the ballot's old key. Its owner now has a different credential.
    check(authentic, "class.unsupported");
    return;
  }
  check(authentic);
  for (const [i, refusal] of [
    "row.signature",
    "row.signature",
    "row.signature",
    "row.public",
    "ballot.handle",
    "log.inclusion",
    "row.signature",
  ].entries()) {
    check(item(cases, i + 1), refusal);
  }
  check(authentic.with(1, item(item(cases, 1), 1)), "row.body-digest");
  check(authentic.with(2, Buffer.alloc(16)), "row.body-digest");
}
retainedAffidavit();
for (const type of ["voter-hybrid", "voter-hybrid-prf"]) exercise(type, "none");
exercise("voter-hybrid", "reissue");
console.log(
  "Verified witnessed affidavit commitments for both hybrid credentials and refused altered, foreign and ambiguous attachments.",
);
