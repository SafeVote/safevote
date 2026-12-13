// Replay ordinary admission, from the enrolled credential through the witnessed
// amendment and a sealed ballot. The negative ballot has its own valid checkpoint
// and genuine ES256 signature from the same authenticator over a different tracker.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createPublicKey, hash, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame, verifyHead, verifyAdmissionPrefix } from "../remote/format2/recording.ts";
import { verifyAdmissionReceipt } from "../clients/typescript/safevote.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { printNote, readNote, readCheckpoint, treeHash } from "./reference/log.ts";
import { expectedPlatformGrant } from "./test_platform_grant.ts";

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
function array(raw: Buffer) {
  const result = decode({ size: 1 << 20, depth: 16 }, raw);
  assert(result.ok && isArray(result.value));
  return result.value;
}
function bytes(v: Value | undefined) {
  assert(v instanceof Uint8Array);
  return Buffer.from(v);
}
function wire(v: Value) {
  const result = encode({ size: 1 << 20, depth: 16 }, v);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const sha = (raw: Buffer) => hash("sha256", raw, "buffer");

// Read the actual amendment, public credential, header and encrypted part
// out of each SVA1. These fixtures carry one roll member and one replacement.
function castMaterials(sva: Buffer) {
  assert.equal(sva.toString("ascii", 0, 4), "SVA1");
  assert.deepEqual(
    [4, 8, 12].map((i) => sva.readUInt32BE(i)),
    [1, 1, 1],
  );
  let offset = 16;
  function word() {
    const n = sva.readUInt32BE(offset);
    offset += 4;
    return n;
  }
  function read() {
    const size = word();
    const start = offset;
    offset += size;
    assert(offset <= sva.length);
    return sva.subarray(start, offset);
  }
  const rules = read();
  read();
  read();
  const index = word(),
    amend = read(),
    enrolled = read(),
    header = read(),
    credential = read();
  assert.equal(word(), 1);
  const part = read();
  assert.equal(offset, sva.length);
  return { rules, index, amend, enrolled, header, credential, part };
}
function checkAssertion(credential: Buffer, raw: Buffer, challenge: Buffer) {
  const [kind, key] = array(credential);
  assert.equal(kind, "webauthn-es256");
  const pk = bytes(key);
  assert.equal(pk.length, 65);
  assert.equal(pk.readUInt8(0), 4);
  const publicKey = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: pk.subarray(1, 33).toString("base64url"),
      y: pk.subarray(33).toString("base64url"),
    },
  });
  const [a, c, s] = array(raw);
  const auth = bytes(a),
    client = bytes(c);
  const json = fieldsOf(parse(client.toString()));
  assert.equal(json["type"], "webauthn.get");
  assert.equal(json["origin"], "https://vote.example.test");
  assert.equal(json["challenge"], challenge.toString("base64url"));
  assert.deepEqual(auth.subarray(0, 32), sha(Buffer.from("vote.example.test")));
  assert.equal(auth.readUInt8(32) & 5, 5);
  assert(verify("sha256", Buffer.concat([auth, sha(client)]), publicKey, bytes(s)));
}

export interface WitnessedPlatformFixture {
  pin: Buffer;
  code: Buffer;
  history: Buffer;
  policy: Buffer;
  approved: Buffer;
  handle: Buffer;
  nonce: Buffer;
  credential: Buffer;
  assertion: Buffer;
  amend: Buffer;
  updated: Buffer;
  tracker: Buffer;
  good: Buffer;
  bad: Buffer;
}
function readFixture(fields: Buffer[]): WitnessedPlatformFixture {
  assert.equal(fields.length, 14);
  return {
    pin: item(fields, 0),
    code: item(fields, 1),
    history: item(fields, 2),
    policy: item(fields, 3),
    approved: item(fields, 4),
    handle: item(fields, 5),
    nonce: item(fields, 6),
    credential: item(fields, 7),
    assertion: item(fields, 8),
    amend: item(fields, 9),
    updated: item(fields, 10),
    tracker: item(fields, 11),
    good: item(fields, 12),
    bad: item(fields, 13),
  };
}
export function witnessedPlatformFixture(): WitnessedPlatformFixture {
  return readFixture(
    parseDefinitionLines(
      readFileSync(new URL("./fixtures/webauthn-witnessed.txt", import.meta.url), "utf8"),
    ),
  );
}

function signedHead(rules: Buffer) {
  assert.equal(rules.toString("ascii", 0, 4), "SVD1");
  const parents = rules.readUInt32BE(4),
    size = rules.readUInt32BE(8);
  let offset = 20;
  function read() {
    const len = rules.readUInt32BE(offset);
    offset += 4;
    const start = offset;
    offset += len;
    assert(offset <= rules.length);
    return rules.subarray(start, offset);
  }
  read();
  read();
  read();
  const raw = read(),
    note = readNote(raw),
    head = readCheckpoint(note.text);
  for (let i = 0; i < parents; i++) read();
  assert.equal(head.size, size);
  assert.deepEqual(
    Buffer.from(head.root),
    Buffer.from(treeHash(Array.from({ length: size }, read))),
  );
  return { raw, note, head };
}
async function test(fixture: WitnessedPlatformFixture) {
  const {
    pin,
    code,
    history,
    policy,
    approved,
    handle,
    nonce,
    credential,
    assertion,
    amend,
    updated,
    tracker,
    good,
    bad,
  } = fixture;
  function run(command: string, input: Buffer, refusal?: string, mode: "test" | "live" = "test") {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, mode, pin.toString("hex"), code.toString("hex")],
      input,
      1024 * 1024,
    );
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.stderr.length, 0, result.stderr.toString());
    assert.equal(result.status, refusal ? 1 : 0, result.stdout.toString());
    if (refusal) {
      assert.equal(result.stdout.toString(), "refuse " + refusal + "\n");
      return {};
    }
    return fieldsOf(parse(result.stdout.toString()));
  }
  const grant = expectedPlatformGrant({
    pin,
    code,
    history,
    policy,
    approved,
    handle,
    nonce,
    credential,
    assertion,
  });
  const grantInput = Buffer.concat(
    [history, policy, approved, handle, nonce, credential, assertion].map((v) => frame(v)),
  );
  assert.deepEqual(run("prepare-platform-replacement", grantInput), grant);
  const amending = array(amend);
  assert.equal(amending.length, 6);
  const statement = Buffer.concat([
    Buffer.from("sv2/id\0"),
    wire([code, "roll-amend", 1n, amending.slice(0, 5)]),
  ]);
  assert.equal(statement.toString("hex"), grant.statement);
  // The registrar releases this same frozen body and credential only after
  // Lean verifies both signatures and matches their full signing input.
  const reserved = (reservation: Buffer, prior: Buffer, body: Buffer) =>
    Buffer.concat([reservation, prior, body, credential].map((v) => frame(v)));
  const exact = reserved(statement, history, amend);
  assert.deepEqual(run("check-reserved-reissue", exact), { check: "matched" });
  const changedReservation = Buffer.from(statement);
  changedReservation[0] = changedReservation.readUInt8(0) ^ 1;
  run("check-reserved-reissue", reserved(changedReservation, history, amend), "row.mismatch");
  const changedSignature = Buffer.from(amend);
  changedSignature[amend.length - 1] = amend.readUInt8(amend.length - 1) ^ 1;
  run("check-reserved-reissue", reserved(statement, history, changedSignature), "amend.signature");
  run("check-reserved-reissue", reserved(statement, updated, amend), "amend.credential");
  run("check-reserved-reissue", Buffer.concat([exact, Buffer.alloc(1)]), "invalid-wire");
  run("check-reserved-reissue", exact, "invalid-arguments", "live");
  const enrollmentChallenge = sha(
    Buffer.concat([
      Buffer.from("sv2/webauthn-enrollment\0"),
      wire([
        1n,
        pin,
        code,
        approved,
        BigInt(grant.size),
        Buffer.from(grant.root, "hex"),
        handle,
        bytes(amending[1]),
        sha(credential),
        nonce,
      ]),
    ]),
  );
  checkAssertion(credential, assertion, enrollmentChallenge);
  const before = run("verify-admissions", history);
  assert.equal(before["root"], grant.root);
  assert.equal(before["replacements"], 0);
  const after = run("verify-admissions", updated);
  assert.equal(after["replacements"], 1);
  assert.equal(after["size"], grant.size + 1);
  assert.deepEqual(after["ballots"], []);
  run("verify-admission-prefix", Buffer.concat([frame(history), updated]));
  run("verify-admission-prefix", Buffer.concat([frame(updated), good]));

  const valid = castMaterials(good),
    invalid = castMaterials(bad);
  assert.deepEqual(valid.part, invalid.part);
  assert.equal(valid.index, grant.size);
  assert.equal(invalid.index, grant.size);
  for (const [cast, challenge] of [
    [valid, tracker],
    [invalid, Buffer.alloc(32)],
  ] as const) {
    assert.deepEqual(cast.amend, amend);
    assert.deepEqual(cast.enrolled, credential);
    assert.deepEqual(cast.credential, credential);
    const header = array(cast.header);
    assert.equal(header.length, 7);
    assert.deepEqual(bytes(header[1]), sha(credential));
    assert.deepEqual(
      sha(
        Buffer.concat([
          Buffer.from("sv2/id\0"),
          wire([code, "ballot-header", 1n, header.slice(0, 6)]),
        ]),
      ),
      tracker,
    );
    checkAssertion(credential, bytes(header[6]), challenge);
  }
  assert.notDeepEqual(tracker, Buffer.alloc(32));
  const accepted = run("verify-admissions", good);
  assert.equal(accepted["size"], grant.size + 2);
  const ballots = itemsOf(accepted["ballots"]);
  assert.equal(ballots.length, 1);
  const ballot = fieldsOf(item(ballots, 0));
  assert.equal(ballot["position"], grant.size + 1);
  assert.equal(ballot["tracker"], tracker.toString("hex"));
  assert.equal(ballot["revision"], 1);
  const goodHead = signedHead(valid.rules);
  const wrong = signedHead(invalid.rules);
  assert.equal(accepted["root"], Buffer.from(goodHead.head.root).toString("hex"));
  assert.equal(wrong.head.size, goodHead.head.size);
  assert.notDeepEqual(wrong.head.root, goodHead.head.root);
  run("verify-admissions", bad, "credential.webauthn");
  // Compare actual service and receipt adapters with the independently checked
  // public head. Both must surface a failed replay before reporting inclusion.
  const pins = { definition: pin.toString("hex"), election: code.toString("hex") };
  const head = { size: goodHead.head.size, root: Buffer.from(goodHead.head.root).toString("hex") };
  assert.deepEqual(await verifyHead(pins, good), head);
  assert.deepEqual(await verifyAdmissionPrefix(pins, updated, good), {
    ...head,
    prior: { size: after["size"], root: after["root"] },
    replacements: 1,
    priorReplacements: 1,
  });
  const refusal = { message: "credential.webauthn" };
  await assert.rejects(verifyHead(pins, bad), refusal);
  await assert.rejects(verifyAdmissionPrefix(pins, updated, bad), refusal);
  const receipt = async (record: Buffer) => {
    const selector = { tracker: tracker.toString("hex"), revision: 1 };
    const result = await verifyAdmissionReceipt(
      ".lake/build/bin/safevote",
      "test",
      pin,
      code,
      receiptEvidence(record, selector),
    );
    return Buffer.from(result).toString("utf8");
  };
  assert.deepEqual(parse(await receipt(good)), { ...head, status: "present" });
  assert.equal(await receipt(bad), "refuse credential.webauthn");

  // The wrong-tracker ballot reached its signature check only after Lean had
  // authenticated the witnesses and the alternate Merkle root.
  const line = item(wrong.note.lines, 0);
  const signature = Buffer.from(line.signature);
  signature[0] = signature.readUInt8(0) ^ 1;
  const changed = printNote({
    ...wrong.note,
    lines: wrong.note.lines.with(0, { ...line, signature }),
  });
  assert.equal(changed.length, wrong.raw.length);
  const broken = Buffer.from(bad);
  broken.set(changed, wrong.raw.byteOffset - bad.byteOffset);
  run("verify-admissions", broken, "log.signature");
  console.log(
    "Verified the signed credential replacement and witnessed ES256 ballot; refused the same key’s genuine assertion for another tracker.",
  );
  return head;
}
// Sample: node tests/test_witnessed_platform.ts --fresh --save-final FILE
// Replay: node tests/test_witnessed_platform.ts --final
// A sample uses fresh synthetic Chromium and election keys. Review both pins
// and signed roots before updating the retained public evidence and its checks.
const finalFixture = new URL("./fixtures/webauthn-final.txt.gz", import.meta.url);
function readFinal(publicFields: string) {
  const fields = parseDefinitionLines(publicFields);
  assert.equal(fields.length, 15);
  return { ...readFixture(fields.slice(0, 14)), record: item(fields, 14) };
}
export function witnessedPlatformFinal(): WitnessedPlatformFixture & { record: Buffer } {
  const raw = gunzipSync(readFileSync(finalFixture), { maxOutputLength: 8 << 20 });
  return readFinal(raw.toString("ascii"));
}

async function testFinal(fixture: ReturnType<typeof readFinal>) {
  const admission = await test(fixture);
  const { pin, code, tracker } = fixture;
  const { checkPlatformTally } = await import("./platform-tally.ts");
  const final = await checkPlatformTally(pin, code, tracker, fixture.record, admission);
  return { pin: pin.toString("hex"), code: code.toString("hex"), admission: admission.root, final };
}
export async function verifyGeneratedPlatformElection(fields: string): Promise<void> {
  await testFinal(readFinal(fields));
}
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    await test(witnessedPlatformFixture());
  } else if (args.length === 1 && args[0] === "--final") {
    const checked = await testFinal(witnessedPlatformFinal());
    assert.deepEqual(checked, {
      pin: "95a6dafd2357ff4e19f7096fd83d7249d108f847054b0efbb958768cbe254446",
      code: "aeea49882971016aa0c40ff349b8f2411a722c1d328dfb5f784d98973b4d5ebd",
      admission: "6a7ba2f29a598c3162b11c9ab8a459a5ec3d5c7eed5ae9f88ed1719be986a54e",
      final: "5fbe0dfe96cd6960785645160081053d16f57ce0958a857deaaad292213680b8",
    });
    console.log(
      "Replayed the retained Chromium ballot from its witnessed admission through the signed final count.",
      checked,
    );
  } else {
    assert(
      args[0] === "--fresh" &&
        (args.length === 1 || (args.length === 3 && args[1] === "--save-final")),
    );
    const publicFields = execFileSync(
      process.execPath,
      ["tests/generate-webauthn-ballot.ts", "--witnessed"],
      {
        encoding: "utf8",
        maxBuffer: 8 << 20,
      },
    );
    const checked = await testFinal(readFinal(publicFields));
    if (args.length === 3)
      writeFileSync(item(args, 2), gzipSync(publicFields, { level: 9 }), { flag: "wx" });
    console.log(
      "The signed final count extends the admitted history and counts the same WebAuthn ballot once. City totals are 1 Yes and 0 No.",
      checked,
    );
  }
}
