// A clock policy changes the assessment, never the authenticity of a packet.
// Share freshly signed cases with Node and both offline browser transports.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import {
  observerRecencyLimit,
  observerRecencyPacket,
} from "../clients/typescript/observer-input.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { assessObserverHistory } from "../clients/typescript/safevote.ts";
import { frame } from "../remote/format2/recording.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import { observerRotation, signObserverStatement } from "./observer-fixture.ts";
import { badWitness } from "./pending-fixture.ts";

const executable = ".lake/build/bin/safevote";
const recent = '{"check":"recent"}';
const outside = '{"check":"outside-window"}';
const max = Number.MAX_SAFE_INTEGER;
const stamp = 1800000009;

interface RecencyCase {
  label: string;
  mode: "test" | "live";
  definition: string;
  election: string;
  input: Buffer;
  reply: string;
}

function canonical(fields: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(fields, Object.keys(fields).toSorted()) + "\n");
}

export function observerRecencyCases(
  rotation: ReturnType<typeof observerRotation> = observerRotation(),
): RecencyCase[] {
  const { definition, election, prefixes, first: f, original } = rotation;
  const history = item(prefixes, 0);
  // At size eight the intake signed at 1800000008. The one enrolled
  // witness signed one second later, exactly at the first policy's instant.
  const statement = fieldsOf(parse(f.attestation.toString()));
  delete statement["signature"];
  function signed(collectedAt: string, bytes = history) {
    const claim = { ...statement, collectedAt, sha256: hash("sha256", bytes) };
    const { code, signature } = signObserverStatement(canonical(claim));
    return Buffer.concat([
      Buffer.from(code, "hex"),
      Buffer.from("SVJ1"),
      frame(canonical({ ...claim, signature })),
      bytes,
    ]);
  }
  const before = signed("2027-01-15T08:00:08Z");
  const after = signed("2027-01-15T08:00:10Z");
  function packet(body: Buffer, now = stamp, age = 0, skew = 0) {
    const prefix = Buffer.alloc(24);
    prefix.writeBigUInt64BE(BigInt(now), 0);
    prefix.writeBigUInt64BE(BigInt(age), 8);
    prefix.writeBigUInt64BE(BigInt(skew), 16);
    const input = Buffer.concat([prefix, body]);
    assert(input.equals(observerRecencyPacket(now, age, skew, body)));
    return input;
  }

  const cases: RecencyCase[] = [];
  function check(
    label: string,
    input: Buffer,
    reply: string,
    scope: Partial<Pick<RecencyCase, "mode" | "definition" | "election">> = {},
  ) {
    const current = { mode: "test" as const, definition, election, ...scope };
    const result = runPublicVerifier(
      executable,
      ["assess-observer-history", current.mode, current.definition, current.election],
      current.mode === "live" ? Buffer.alloc(0) : input,
    );
    assert.ifError(result.error);
    assert.equal(result.stderr.length, 0, label);
    assert.equal(result.stdout.toString(), reply + "\n", label);
    assert.equal(result.status, reply.startsWith("refuse ") ? 1 : 0, label);
    cases.push({ label, ...current, input, reply });
  }

  const exact = packet(original);
  check("recent", exact, recent);
  check("recent with new approved key", packet(rotation.rotated), recent);
  check("old code with new signature", packet(rotation.oldCodeNewFile), "refuse observer.identity");
  check("new code with old signature", packet(rotation.newCodeOldFile), "refuse observer.identity");
  check("stale observer", packet(before), outside);
  check("future observer", packet(after), outside);
  check("stale witness", packet(after, stamp + 1), outside);
  check("future witness", packet(before, stamp - 1), outside);
  check("observer on lower bound", packet(before, stamp, 1), recent);
  check("observer on upper bound", packet(after, stamp, 0, 1), recent);
  check("witness on lower bound", packet(after, stamp + 1, 1), recent);
  check("witness on upper bound", packet(before, stamp - 1, 0, 1), recent);
  // The connected rehearsal permits five minutes of age and 30 seconds of skew.
  for (const [offset, verdict] of [
    [300, recent],
    [301, outside],
    [-30, recent],
    [-31, outside],
  ] as const)
    check(
      "connected rehearsal clock " + offset,
      packet(original, stamp + offset, 300, 30),
      verdict,
    );
  check("maximum policy", packet(original, max, max, max), recent);
  check("epoch", packet(signed("1970-01-01T00:00:00Z"), 0, max, stamp), recent);
  check("before epoch", packet(signed("1969-12-31T23:59:59Z"), 0, max, stamp), outside);

  // An out-of-window timestamp must never mask failed authentication.
  const wrong = packet(original, 0);
  wrong[24] = wrong.readUInt8(24) ^ 1;
  check("wrong observer", wrong, "refuse observer.identity");
  const altered = packet(original, 0);
  const at = altered.indexOf(f.collectedAt);
  assert(at >= 0);
  altered.write("2027-01-15T08:00:10Z", at);
  check("forged time", altered, "refuse observer.signature");
  check(
    "invalid witness",
    packet(signed(f.collectedAt, badWitness(history)), 0),
    "refuse log.signature",
  );
  check("wrong definition", exact, "refuse row.body-digest", { definition: election });
  check("wrong election", exact, "refuse lock.code", { election: definition });
  check("live", exact, "refuse invalid-arguments", { mode: "live" });
  for (const [i, field] of ["now", "age", "skew"].entries()) {
    const invalid = Buffer.from(exact);
    invalid.writeBigUInt64BE(BigInt(max) + 1n, i * 8);
    check("invalid " + field, invalid, "refuse invalid-arguments");
  }
  check("short policy", exact.subarray(0, 23), "refuse invalid-wire");
  check("missing envelope", exact.subarray(0, 24 + 32), "refuse invalid-wire");
  check("truncated history", exact.subarray(0, -1), "refuse invalid-wire");
  return cases;
}

if (import.meta.main) {
  const cases = observerRecencyCases();
  for (const c of cases) {
    const pin = Buffer.from(c.definition, "hex");
    const code = Buffer.from(c.election, "hex");
    const view = Buffer.concat([Buffer.of(0), c.input, Buffer.of(0)]).subarray(1, -1);
    const pending = assessObserverHistory(executable, c.mode, pin, code, view);
    pin.fill(0);
    code.fill(0);
    view.fill(0);
    assert.equal(Buffer.from(await pending).toString(), c.reply, c.label);
  }
  const raw = item(cases, 0).input.subarray(24);
  for (const invalid of [-1, 0.5, NaN, Infinity, max + 1]) {
    assert.throws(() => observerRecencyPacket(invalid, 0, 0, raw), RangeError);
    assert.throws(() => observerRecencyPacket(0, invalid, 0, raw), RangeError);
    assert.throws(() => observerRecencyPacket(0, 0, invalid, raw), RangeError);
  }
  assert.equal(observerRecencyLimit, 24 + 32 + 8 + 8192 + 16 * 1024 * 1024);
  const over = Buffer.alloc(observerRecencyLimit + 1);
  assert.throws(() => observerRecencyPacket(0, 0, 0, over.subarray(24)), RangeError);
  const pin = Buffer.alloc(32);
  await assert.rejects(assessObserverHistory(executable, "test", pin, pin, over), RangeError);
  console.log("Native and Node observer recency checks passed:", cases.length);
}
