// Follow the same pre-vote signed lock through the public CLI and the voter's Wasm presentation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { describeRules } from "../ui/i18n/rules.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { printNote, readNote } from "./reference/log.ts";

const fields = parseDefinitionLines(
  execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--practice-reissue", "--cure-deadline"],
    { encoding: "utf8", maxBuffer: 4 << 20 },
  ),
);
assert.equal(fields.length, 7);
const pin = item(fields, 0),
  code = item(fields, 1);
const pins = { definition: pin.toString("hex"), election: code.toString("hex") };
const evidence = item(fields, 5);
assert.equal(evidence.toString("ascii", 0, 4), "SVA1");
assert.equal(evidence.readUInt32BE(12), 0, "deadline must be visible before anyone votes");
const rules = evidence.subarray(20, 20 + evidence.readUInt32BE(16));
assert.equal(rules.toString("ascii", 0, 4), "SVD1");
const command = ["verify-definition", "test", pins.definition, pins.election];
function verify(bytes: Buffer) {
  const result = runPublicVerifier(".lake/build/bin/safevote", command, bytes);
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}
const accepted = verify(rules);
assert.equal(accepted.status, 0, accepted.stdout);
const report = fieldsOf(parse(accepted.stdout));
const rows = itemsOf(report["rules"]).map(itemsOf);
assert.deepEqual(
  rows.filter((r) => r[0] === "cure-deadline"),
  [["cure-deadline", ["30"]]],
);

const holder = holderDraft(readFileSync("build/wasm/draft.wasm"));
function present(packet: Buffer) {
  return holder.present({
    pin,
    code,
    handle: item(fields, 2),
    credential: item(fields, 3),
    evidence: packet,
  });
}
const shown = readPresentation(await present(evidence), pins);
assert.equal(shown.root, report["root"]);
assert.equal(shown.size, report["size"]);
const ruleIndex = shown.ballot.rules.lines.findIndex((r) => r.key === "cure-deadline-at");
assert(ruleIndex >= 0);
assert.deepEqual(item(shown.ballot.rules.lines, ruleIndex).args, ["30"]);
for (const [locale, explanation] of [
  ["en", /deadline.*ballot/i],
  ["es", /fecha límite.*papeleta/i],
] as const) {
  const line = item(describeRules(shown.ballot.rules, locale).lines, ruleIndex);
  assert.match(line, explanation);
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    timeZoneName: "short",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  assert(line.includes(date.format(30_000)), line);
}

// Keep every byte outside one SVD1 field unchanged, including all witnesses.
// Both substitutions have the original encoded length, so the frames stay valid.
function replaceRuleFrame(index: number, substitute: (bytes: Buffer) => Uint8Array): Buffer {
  const copy = Buffer.from(evidence);
  let pos = 40; // SVA1 rules frame starts at 20; SVD1 fields follow its 20-byte header
  for (let i = 0; i < index; i++) pos += 4 + copy.readUInt32BE(pos);
  const length = copy.readUInt32BE(pos);
  const edited = substitute(copy.subarray(pos + 4, pos + 4 + length));
  assert.equal(edited.length, length);
  copy.set(edited, pos + 4);
  return copy;
}
const list = (v: Value): v is readonly Value[] => Array.isArray(v);
const differentDeadline = replaceRuleFrame(0, (raw) => {
  const limits = { depth: 16, size: 16 << 20 };
  const value = decode(limits, raw);
  assert(value.ok && list(value.value));
  const settings = item(value.value, 11);
  assert(list(settings));
  assert.deepEqual(settings[3], [30n]);
  const result = encode(limits, value.value.with(11, settings.with(3, [31n])));
  assert(result.ok);
  return result.bytes;
});
const invalidWitness = replaceRuleFrame(3, (raw) => {
  const note = readNote(raw);
  assert.equal(note.lines.length, 2);
  const witness = item(note.lines, 1);
  const sig = Buffer.from(witness.signature);
  sig[sig.length - 1] = sig.readUInt8(sig.length - 1) ^ 1;
  return printNote({ ...note, lines: note.lines.with(1, { ...witness, signature: sig }) });
});
for (const [packet, reason] of [
  [differentDeadline, "row.body-digest"],
  [invalidWitness, "log.signature"],
] as const) {
  assert.deepEqual(verify(packet.subarray(20, 20 + rules.length)), {
    status: 1,
    stdout: "refuse " + reason + "\n",
    stderr: "",
  });
  await assert.rejects(present(packet), { message: reason });
}
console.log(
  "Native and Wasm verified the signed cure deadline; both languages displayed its UTC time.",
);
