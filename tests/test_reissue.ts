// The signed West key replacement follows two ballots and two definition
// changes. The expected complete packet was framed independently of Lean.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { checkReissue, proposeReissue } from "../remote/format2/recording.ts";
import { decode } from "./reference/cbor.ts";
import { readNote, treeHash } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item, parse } from "./helpers.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes, pin, election } = amendedFixture(fields);
const [position, body, credential] = item(view.replacements, 0);
const [leaf, original] = item(view.leaves, 0);
const prior = item(prefixes, 3);
const next = item(prefixes, 4);
const note = item(fields, 47);
const size = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const frame = (b: Buffer) => Buffer.concat([size(b.length), b]);
const packet = (before: Buffer, amendment: Buffer, replacement: Buffer) =>
  Buffer.concat([frame(before), frame(amendment), frame(replacement)]);
const proposal = packet(prior, body, credential);
const request = Buffer.concat([proposal, note]);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const root = (count: number) =>
  Buffer.from(treeHash(view.rules.entries.slice(0, count))).toString("hex");
const row = decode({ depth: 16, size: 1 << 20 }, leaf);
assert(row.ok && Array.isArray(row.value) && row.value[0] instanceof Uint8Array);
const common = {
  position,
  handle: Buffer.from(row.value[0]).toString("hex"),
  oldCredential: digest(original),
  newCredential: digest(credential),
  effect: "void-earlier",
};

function run(
  command: "propose-reissue" | "check-reissue",
  bytes: Buffer,
  expected: string | Record<string, unknown>,
  args = ["test", pin, election],
): void {
  const result = runPublicVerifier(".lake/build/bin/safevote", [command, ...args], bytes, 1 << 20);
  assert(!result.error && !result.stderr.length);
  assert.equal(result.status, typeof expected === "string" ? 1 : 0);
  if (typeof expected === "string") {
    assert(result.stdout.equals(Buffer.from("refuse " + expected + "\n")), "expected " + expected);
    return;
  }
  const text = result.stdout.toString();
  assert(/^[^\r\n]+\n$/.test(text));
  assert(isDeepStrictEqual(parse(text), expected), "unexpected reissue report or history bytes");
}

run("propose-reissue", proposal, {
  ...common,
  check: "reissue-candidate",
  root: root(position),
  checkpoint: Buffer.from(readNote(note).text).toString("base64"),
});
run("check-reissue", request, {
  ...common,
  check: "reissued",
  root: root(position + 1),
  windowHead: { size: position + 1, root: root(position + 1), window: null },
  history: next.toString("base64"),
});

// The adapter frames all fields in a single snapshot, including the final
// unframed note. Callers may reuse their buffers as soon as the call returns.
const pins = { definition: pin, election };
const inputs = [Buffer.from(prior), Buffer.from(body), Buffer.from(credential)] as const;
const noteCopy = Buffer.from(note);
const prepared = proposeReissue(pins, ...inputs);
const confirmed = checkReissue(pins, ...inputs, noteCopy);
for (const bytes of [...inputs, noteCopy]) bytes.fill(0);
const [candidate, recorded] = await Promise.all([prepared, confirmed]);
assert.deepEqual(candidate, {
  ...common,
  root: root(position),
  checkpoint: Buffer.from(readNote(note).text),
});
assert.deepEqual(recorded, { ...common, root: root(position + 1), history: next });

// The proposal needs both official signatures, the new credential body,
// and the old credential still active at the exact pre-append position.
const amendment = decode({ depth: 16, size: 1 << 20 }, body);
assert(amendment.ok && Array.isArray(amendment.value));
const signatures: unknown = amendment.value[5];
assert(Array.isArray(signatures) && signatures.length === 2);
for (const signature of signatures) {
  assert(signature instanceof Uint8Array && signature.length === 3405);
  const at = body.indexOf(signature);
  assert(at >= 0);
  const changed = Buffer.from(body);
  changed.writeUInt8(changed.readUInt8(at) ^ 1, at);
  run("propose-reissue", packet(prior, changed, credential), "amend.signature");
}
run("propose-reissue", packet(prior, body, original), "amend.credential");
run("propose-reissue", packet(next, body, credential), "amend.credential");
run("check-reissue", Buffer.concat([proposal, item(fields, 46)]), "log.root");
run("check-reissue", Buffer.concat([proposal, readNote(note).text]), "log.checkpoint");
run("check-reissue", request, "lock.code", ["test", pin, pin]);
run("propose-reissue", proposal, "row.body-digest", ["test", election, election]);
run("propose-reissue", proposal, "invalid-arguments", ["live", pin, election]);
run("check-reissue", request, "invalid-arguments", ["live", pin, election]);

run("propose-reissue", request, "invalid-wire");
run("check-reissue", proposal, "invalid-wire");
run("propose-reissue", proposal.subarray(0, -1), "invalid-wire");
run("propose-reissue", packet(prior, Buffer.alloc(0), credential), "invalid-wire");
run("propose-reissue", packet(prior, body, Buffer.alloc(0)), "invalid-wire");
run("propose-reissue", size((16 << 20) + 1), "limits.exceeded");
run("propose-reissue", Buffer.concat([frame(prior), size((1 << 20) + 1)]), "limits.exceeded");
run(
  "propose-reissue",
  Buffer.concat([frame(prior), frame(body), size((1 << 20) + 1)]),
  "limits.exceeded",
);
run("check-reissue", Buffer.concat([proposal, Buffer.alloc((1 << 20) + 1)]), "limits.exceeded");
console.log(
  "Checked signed credential reissue, exact retained history, authority and framing refusals.",
);
