// Use the registrar's ASCII format and Node's Ed25519 directly. No command
// output or application serializer contributes bytes to a signature.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, sign } from "node:crypto";

const prepare = "prepare-roster-approval";
const verify = "verify-roster-approval";
function check(command: string, input: Buffer, expected: string, args = ["test"]) {
  const result = spawnSync(".lake/build/bin/safevote", [command, ...args], { input });
  assert.ifError(result.error);
  assert.equal(result.stderr.length, 0, command);
  assert.equal(result.stdout.toString(), expected + "\n", command);
  assert.equal(result.status, expected.startsWith("refuse ") ? 1 : 0, command);
}

function key() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const { x } = publicKey.export({ format: "jwk" });
  assert(x);
  const raw = Buffer.from(x, "base64url");
  assert.equal(raw.length, 32);
  return { raw, privateKey };
}
function u64(n: bigint) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(n);
  return bytes;
}
const registrar = key();
const other = key();
const digest = (label: string) => hash("sha256", label, "buffer");
const reference = digest("election reference");
const roster = digest("reviewed roster");
const definition = digest("definition");
const roll = digest("registered roll");
const election = digest("election code");

function approval(revision: bigint, issued: bigint) {
  const expires = issued + 900n;
  const request = Buffer.concat([
    registrar.raw,
    reference,
    roster,
    definition,
    roll,
    election,
    u64(revision),
    u64(issued),
  ]);
  const statement = Buffer.from(
    `safevote-test-roster-approval-v1
issuer ${registrar.raw.toString("hex")}
reference ${reference.toString("hex")}
revision ${revision}
roster ${roster.toString("hex")}
definition ${definition.toString("hex")}
roll ${roll.toString("hex")}
election ${election.toString("hex")}
issued ${issued}
expires ${expires}
`,
    "ascii",
  );
  const signature = sign(null, statement, registrar.privateKey);
  const packet = (now: bigint, sig = signature) => Buffer.concat([request, u64(now), sig]);
  const expected = JSON.stringify({
    expires: Number(expires),
    statement: statement.toString("base64"),
  });
  return { request, statement, signature, packet, expected };
}

const issued = 1_800_000_007n;
const revision = 0x0102030405n;
const { request, statement, signature, packet } = approval(revision, issued);
const maximum = BigInt(Number.MAX_SAFE_INTEGER);
assert.equal(request.length, 208);
assert.equal(packet(issued).length, 280);

for (const [rev, time] of [
  [revision, issued],
  [1n, 0n],
  [maximum, maximum - 900n],
] as const) {
  const sample = approval(rev, time);
  check(prepare, sample.request, sample.expected);
  check(verify, sample.packet(time), sample.expected);
  check(verify, sample.packet(time + 899n), sample.expected);
  check(verify, sample.packet(time + 900n), "refuse roster.time");
}
check(verify, packet(issued - 1n), "refuse roster.time");
check(verify, packet(2n ** 64n - 1n), "refuse roster.time");

for (const [rev, time] of [
  [0n, issued],
  [maximum + 1n, issued],
  [1n, maximum - 899n],
] as const) {
  const sample = approval(rev, time);
  check(prepare, sample.request, "refuse invalid-wire");
  check(verify, sample.packet(time), "refuse invalid-wire");
}

// Change the pinned key, each digest, revision, issue time and signature in
// isolation. The observation stays inside both the old and new intervals.
const now = issued + 100n;
for (const [offset, replacement] of [
  [0, other.raw],
  [32, digest("another reference")],
  [64, digest("another roster")],
  [96, digest("another definition")],
  [128, digest("another roll")],
  [160, digest("another election")],
  [192, u64(revision + 1n)],
  [200, u64(issued + 1n)],
  [279, Buffer.of(signature.readUInt8(63) ^ 1)],
] as const) {
  const changed = packet(now);
  replacement.copy(changed, offset);
  check(verify, changed, "refuse roster.signature");
}
check(verify, packet(now, sign(null, statement, other.privateKey)), "refuse roster.signature");
for (const alternate of [
  statement.subarray(0, -1),
  Buffer.from(statement.toString().replaceAll("\n", "\r\n")),
  Buffer.from(statement.toString().replace("revision ", "revision 0")),
  Buffer.from(statement.toString().replace(`expires ${issued + 900n}`, `expires ${issued + 901n}`)),
]) {
  check(
    verify,
    packet(now, sign(null, alternate, registrar.privateKey)),
    "refuse roster.signature",
  );
}

for (const [command, bytes] of [
  [prepare, request],
  [verify, packet(now)],
] as const) {
  for (const input of [
    Buffer.alloc(0),
    bytes.subarray(0, -1),
    Buffer.concat([bytes, Buffer.of(0)]),
  ]) {
    check(command, input, "refuse invalid-wire");
  }
  // The CLI rejects the arguments before reading stdin.
  for (const args of [[], ["live"], ["test", "extra"]]) {
    check(command, Buffer.alloc(0), "refuse invalid-arguments", args);
  }
}
