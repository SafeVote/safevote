// A fresh observer key attests the exact SVA1 bytes. The recipient still
// requires an approved identity, source and policy, and a valid Lean replay.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPendingPair } from "../clients/typescript/safevote.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { badWitness, pendingInput } from "./pending-fixture.ts";
import { printNote, readNote } from "./reference/log.ts";

const script = join(import.meta.dirname, "..", "scripts", "observer_history.py");
const { pin: definition, election, prefixes, valid, view } = amendedFixture();
const pins = { definition, election };
const format = "safevote-observer-history-v1";
const identity = "observer@example.test";
const alias = "other@example.test";
const source = "observer-west";
const collectedAt = "2026-04-03T08:09:10Z";
const key = "private observer key";
const policy = "approved signers";
const history = "held copy.sva";
const attestation = "observer.json";
const output = "verified copy.sva";
const scope = [definition, election, identity, source, policy, history];
const sign = ["sign", ...scope, collectedAt, key, attestation];
const verify = ["verify", ...scope, attestation, output];
const bundle = ["bundle", ...scope, attestation, "observer.svj"];
const check = [
  "check-notice",
  definition,
  election,
  identity,
  source,
  key + ".pub",
  "notice.json",
  "observer.svj",
];
const checked = "Verified observer notice and signed history.\n";
const cwd = mkdtempSync(join(tmpdir(), "sv-observer-"));
const file = (name: string) => join(cwd, name);
const save = (name: string, bytes: Buffer | string) =>
  writeFileSync(file(name), bytes, { mode: 0o600, flag: "wx" });
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const canonical = (fields: Record<string, unknown>) =>
  JSON.stringify(fields, Object.keys(fields).toSorted()) + "\n";

function inventory() {
  return readdirSync(cwd, { recursive: true, encoding: "utf8" })
    .toSorted()
    .map((name) => {
      const info = lstatSync(file(name), { bigint: true });
      const hash = info.isFile() ? digest(readFileSync(file(name))) : null;
      return { name, hash, mode: info.mode, ino: info.ino, ctime: info.ctimeNs };
    });
}

function run(args: string[], success?: string) {
  const before = inventory();
  const reply = spawnSync("python3", ["-IB", script, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 1024,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, success ? 0 : 1);
  assert.equal(reply.stdout, success ?? "");
  assert.equal(reply.stderr, success ? "" : "Could not authenticate observer history.\n");
  const created =
    success && args[0] !== "code" && args[0] !== "check-notice" ? args.at(-1) : undefined;
  assert.deepEqual(
    inventory().filter((entry) => entry.name !== created),
    before,
  );
  if (created) assert.equal(lstatSync(file(created)).mode & 0o777, 0o600);
}

// Neither output form may bypass policy, statement or history checks.
function rejectBoth(args: string[]) {
  run(args);
  run(args.with(0, "bundle"));
}

function generate(name: string) {
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", name], { cwd });
  const pub = readFileSync(file(name + ".pub"), "utf8");
  return [identity, alias].map((id) => id + ' namespaces="' + format + '" ' + pub).join("");
}

function expectedCode(principal: string, label: string, bytes: Buffer) {
  // Only the raw 32-byte key enters the hash, never the SSH length words.
  return (
    createHash("sha256")
      .update(format + "\0" + principal + "\0" + label + "\0", "ascii")
      .update(bytes.subarray(-32))
      .digest("hex") + "\n"
  );
}

function checkCodes() {
  const pub = key + ".pub";
  const code = ["code", identity, source, pub];
  const keyFile = readFileSync(file(pub), "utf8");
  const blob = Buffer.from(item(keyFile.split(" "), 1), "base64");
  const other = Buffer.from(
    item(readFileSync(file("unapproved.pub"), "utf8").split(" "), 1),
    "base64",
  );
  const trusted = expectedCode(identity, source, blob);
  // Call the producer boundary directly. Expected codes come from the
  // independent SSH blob above, not from another observer-handoff result.
  const command = join(import.meta.dirname, "..", ".lake/build/bin/safevote");
  const rawKey = blob.subarray(-32);
  const labelPacket = (keyBytes: Buffer) =>
    Buffer.concat([frame(Buffer.from(identity)), frame(Buffer.from(source)), frame(keyBytes)]);
  for (const [input, expected, status] of [
    [labelPacket(rawKey), trusted.trimEnd(), 0],
    [labelPacket(rawKey.subarray(1)), "refuse invalid-wire\n", 1],
    [Buffer.concat([labelPacket(rawKey), Buffer.of(0)]), "refuse invalid-wire\n", 1],
    [labelPacket(Buffer.alloc(33)), "refuse limits.exceeded\n", 1],
  ] as const) {
    const result = spawnSync(command, ["observer-handoff", "code"], { input, encoding: "utf8" });
    assert.equal(result.status, status);
    assert.equal(result.stdout, expected);
    assert.equal(result.stderr, "");
  }
  run(code, trusted);
  const notice = ["notice", definition, election, identity, source, pub, "notice.json"];
  run(notice, "Created observer notice.\n");
  assert.equal(
    readFileSync(file("notice.json"), "utf8"),
    canonical({
      format: "safevote-observer-notice-v1",
      mode: "test",
      ...pins,
      identity,
      source,
      observerCode: trusted.trimEnd(),
    }),
  );
  run(notice);
  const invalid = notice.with(6, "invalid.json");
  run(invalid.with(1, definition + "0"));
  run(invalid.with(1, definition.toUpperCase()));
  run(invalid.with(2, election.slice(1)));
  run(invalid.with(3, "*"));
  run(invalid.with(4, source + "/"));
  run(invalid.with(5, key));
  save("comment.pub", keyFile.replace(" test\n", " another comment\n"));
  run(code.with(3, "comment.pub"), trusted);
  run(code.with(1, alias), expectedCode(alias, source, blob));
  run(code.with(2, "observer-east"), expectedCode(identity, "observer-east", blob));
  const replacement = expectedCode(identity, source, other);
  assert.notEqual(replacement, trusted);
  run(code.with(3, "unapproved.pub"), replacement);
  run(code.with(1, "*"));
  run(code.with(2, "observer\nwest"));
  run(code.with(3, key)); // A private key file must not be accepted.
  run(code.with(3, policy));
  symlinkSync(pub, file("linked.pub"));
  run(code.with(3, "linked.pub"));
  const wrongAlgorithm = Buffer.from(blob);
  wrongAlgorithm[4] = 0;
  const wrongLength = Buffer.from(blob);
  wrongLength.writeUInt32BE(31, 15);
  for (const [name, value] of Object.entries({
    multiple: keyFile + keyFile,
    type: keyFile.replace("ssh-ed25519", "ssh-rsa"),
    algorithm: "ssh-ed25519 " + wrongAlgorithm.toString("base64"),
    length: "ssh-ed25519 " + wrongLength.toString("base64"),
    truncated: "ssh-ed25519 " + blob.subarray(0, -1).toString("base64"),
    oversized: keyFile.trimEnd() + "x".repeat(8192),
  })) {
    save(name + ".pub", value);
    run(code.with(3, name + ".pub"));
  }
}

function checkDistribution() {
  run(check, checked);
  run(check.with(5, "comment.pub"), checked);
  const original = readFileSync(file("notice.json"), "utf8");
  save("extra.json", original + "\n");
  save("duplicate notice.json", '{"source":"observer-east",' + original.slice(1));
  save("large notice.json", " ".repeat(1025));
  symlinkSync("notice.json", file("linked notice"));
  for (const name of ["extra.json", "duplicate notice.json", "large notice.json", "linked notice"])
    run(check.with(6, name));
  run(check.with(7, history)); // No raw history fallback.
  run(check.with(7, attestation));

  // Even an exact canonical notice under these inputs cannot authorize the
  // original signed sample under different pins, labels or a replacement key.
  for (const [i, value] of [
    election,
    definition,
    alias,
    "observer-east",
    "unapproved.pub",
  ].entries()) {
    const changed = check.with(i + 1, value);
    run(changed);
    const other = changed.with(6, "other-" + i + ".json");
    run(other.slice(0, 7).with(0, "notice"), "Created observer notice.\n");
    run(other);
    run(check.with(6, item(other, 6)));
  }
}

function checkSignature(path: string, statement: Record<string, unknown>, signature: string) {
  save(path, signature);
  execFileSync(
    "ssh-keygen",
    ["-q", "-Y", "verify", "-I", identity, "-n", format, "-f", policy, "-s", path],
    { cwd, input: canonical(statement) },
  );
}

try {
  save(policy, generate(key));
  save("other policy", generate("unapproved"));
  checkCodes();
  const draft = draftFixture();
  const opening = item(prefixes, 0);
  save("opening.sva", opening);
  const store = await openPrefix(file("prefix.sqlite"), pins, opening);
  try {
    await store.retain(draft.evidence);
    await store.retain(valid);
  } finally {
    store.close();
  }
  const exporter = join(import.meta.dirname, "..", "scripts", "export-history.ts");
  execFileSync(
    process.execPath,
    ["--no-warnings", exporter, definition, election, "opening.sva", "prefix.sqlite", history],
    { cwd, env: {}, timeout: 60000 },
  );
  assert(readFileSync(file(history)).equals(valid));

  run(sign, "Signed observer history.\n");
  run(sign); // Never overwrite an existing attestation.
  const head = await verifyHead(pins, valid);
  const statement = {
    format,
    ...pins,
    mode: "test",
    identity,
    source,
    collectedAt,
    bytes: valid.length,
    sha256: digest(valid),
    ...head,
  };
  const encoded = readFileSync(file(attestation), "utf8");
  const signature = textOf(fieldsOf(parse(encoded))["signature"]);
  assert.equal(encoded, canonical({ ...statement, signature }));
  checkSignature("observer.sig", statement, signature);

  run(verify, "Verified observer history collected at " + collectedAt + ".\n");
  run(verify);
  run(bundle, "Bundled observer history collected at " + collectedAt + ".\n");
  run(bundle); // Also refuse replacing a prior bundle.
  checkDistribution();
  const packed = readFileSync(file("observer.svj"));
  assert(packed.subarray(0, 4).equals(Buffer.from("SVJ1")));
  const length = packed.readUInt32BE(4);
  assert.equal(length, Buffer.byteLength(encoded));
  assert(packed.subarray(8, 8 + length).equals(readFileSync(file(attestation))));
  assert(packed.subarray(8 + length).equals(valid));
  const exported = readFileSync(file(output));
  assert(exported.equals(valid));
  rmSync(file(output));
  const before = await verifyHead(pins, draft.evidence);
  const input = pendingInput(
    before,
    draft.review.subarray(4, 36),
    draft.submission,
    Buffer.concat([frame(draft.evidence), exported]),
  );
  const report = await checkPendingPair(
    ".lake/build/bin/safevote",
    "test",
    draft.pin,
    draft.code,
    input,
  );
  assert.deepEqual(parse(Buffer.from(report).toString()), {
    first: { ...before, position: 12, revision: 2, status: "pending", resolution: "unresolved" },
    second: { ...head, position: 12, revision: 2, status: "exact", resolution: "seen" },
    relation: "first-shorter",
    firstDifference: null,
  });

  // Both principals are authorized for the same actual key. Only one was named.
  rejectBoth(verify.with(3, alias));
  rejectBoth(verify.with(4, "observer-east"));
  rejectBoth(verify.with(5, "other policy"));
  // Same signed statement and identity, but a different, independently
  // authorized key. The sender cannot replace the recipient's policy.
  run(
    sign.with(5, "other policy").with(8, "unapproved").with(9, "substitute.json"),
    "Signed observer history.\n",
  );
  rejectBoth(verify.with(7, "substitute.json"));
  run(
    bundle.with(5, "other policy").with(7, "substitute.json").with(8, "replacement.svj"),
    "Bundled observer history collected at " + collectedAt + ".\n",
  );
  const replacementCopy = check.with(7, "replacement.svj");
  run(replacementCopy);
  // Replacing both distribution files still fails against the original approved key.
  run(replacementCopy.with(6, "other-4.json"));
  run(replacementCopy.with(6, "other-4.json").with(5, "unapproved.pub"), checked);
  rejectBoth(verify.with(1, election));
  rejectBoth(verify.with(2, definition));
  run(sign.with(8, "unapproved").with(9, "bad signature.json"));
  run(sign.with(7, "2026-02-30T12:00:00Z").with(9, "bad time.json"));
  save("altered.json", canonical({ ...statement, collectedAt: "2026-04-03T08:09:11Z", signature }));
  rejectBoth(verify.with(7, "altered.json"));
  // An ordinary JSON parser would keep the last value and hide the duplicate.
  save("duplicate.json", '{"source":"observer-east",' + encoded.slice(1));
  rejectBoth(verify.with(7, "duplicate.json"));

  // A second genuine note over exactly the same entries is still a different file.
  const note = readNote(view.rules.note);
  const reordered = Buffer.from(printNote({ text: note.text, lines: note.lines.toReversed() }));
  const alternate = frameAdmissions({ ...view, rules: { ...view.rules, note: reordered } });
  assert(!alternate.equals(valid));
  assert.equal(alternate.length, valid.length);
  assert.deepEqual(await verifyHead(pins, alternate), head);
  save("same tip.sva", alternate);
  rejectBoth(verify.with(6, "same tip.sva"));

  // A fully authorized observer signature cannot replace the original witness.
  const damaged = badWitness(valid);
  save("damaged.sva", damaged);
  await assert.rejects(verifyHead(pins, damaged), { message: "log.signature" });
  run(sign.with(6, "damaged.sva").with(9, "damaged.json"));
  const altered = { ...statement, sha256: digest(damaged) };
  const signed = execFileSync("ssh-keygen", ["-q", "-Y", "sign", "-f", key, "-n", format], {
    cwd,
    encoding: "utf8",
    input: canonical(altered),
  });
  checkSignature("damaged.sig", altered, signed);
  save("wrong signature.json", canonical({ ...statement, signature: signed }));
  rejectBoth(verify.with(7, "wrong signature.json"));
  save("damaged.json", canonical({ ...altered, signature: signed }));
  rejectBoth(verify.with(6, "damaged.sva").with(7, "damaged.json"));
  save(
    "damaged.svj",
    Buffer.concat([Buffer.from("SVJ1"), frame(readFileSync(file("damaged.json"))), damaged]),
  );
  run(check.with(7, "damaged.svj"));

  linkSync(file(attestation), file("second link"));
  rejectBoth(verify);
  rmSync(file("second link"));
  symlinkSync(history, file("linked history"));
  rejectBoth(verify.with(6, "linked history"));
  symlinkSync("missing", file("linked output"));
  rejectBoth(verify.with(8, "linked output"));
  mkdirSync(file("shared"));
  chmodSync(file("shared"), 0o755);
  rejectBoth(verify.with(8, "shared/copy.sva"));
  console.log(
    "Checked the observer trust code, raw history and signed bundle. Refused substituted evidence.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
