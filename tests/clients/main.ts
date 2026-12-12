import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkOpenTallyResponse } from "./open-tally-response.ts";
import {
  assessObserverHistory,
  decodeLogEntry,
  checkPending,
  checkPendingPair,
  verifyObserverHistory,
  verifyAmendedCanvass,
  verifyAmendedTally,
  verifyAdmissions,
  verifyOpening,
  verifyDefinition,
  verifyAmendedBallot,
  verifyTally,
  verifyOpenTally,
  verifyDisposition,
  verifyAmendedReceipt,
  verifyReceiptLookup,
  verifyOpenReceipt,
  verifyReview,
  verifyAgreement,
  verifyAgreementReport,
  verifyAmendedAgreementReport,
  verifyAmendedAgreement,
  verifyExtension,
  verifyMyRecording,
  verifyRecorded,
} from "../../clients/typescript/safevote.ts";

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString();
const [, , executable] = process.argv;
if (executable === undefined) throw Error("Pass the SafeVote executable.");
const logEntry = process.env["SAFEVOTE_TEST_LOG_ENTRY"];
const directory = process.env["SAFEVOTE_TEST_RECORDING"];
const extension = process.env["SAFEVOTE_TEST_EXTENSION"];
const disposition = process.env["SAFEVOTE_TEST_DISPOSITION"];
const openTally = process.env["SAFEVOTE_TEST_OPEN_TALLY"];
const tally = openTally ?? disposition ?? process.env["SAFEVOTE_TEST_TALLY"];
const amendedAgreement = process.env["SAFEVOTE_TEST_AMENDED_AGREEMENT"];
const agreement = amendedAgreement ?? process.env["SAFEVOTE_TEST_AGREEMENT"];
const rules = process.env["SAFEVOTE_TEST_DEFINITION"];
const amended = process.env["SAFEVOTE_TEST_AMENDED_BALLOT"];
const pendingPair = process.env["SAFEVOTE_TEST_PENDING_PAIR"];
const observer = process.env["SAFEVOTE_TEST_OBSERVER"];
const recency = process.env["SAFEVOTE_TEST_OBSERVER_RECENCY"];
const openReceipt = process.env["SAFEVOTE_TEST_OPEN_RECEIPT"];
const receiptLookup = openReceipt ?? process.env["SAFEVOTE_TEST_RECEIPT_LOOKUP"];
const amendedReceipt = process.env["SAFEVOTE_TEST_AMENDED_RECEIPT"];
const pending =
  amendedReceipt ?? recency ?? observer ?? pendingPair ?? process.env["SAFEVOTE_TEST_PENDING"];
const admissions = process.env["SAFEVOTE_TEST_ADMISSIONS"];
const opening = process.env["SAFEVOTE_TEST_OPENING"];
const canvass = process.env["SAFEVOTE_TEST_AMENDED_CANVASS"];
const amendedTally = process.env["SAFEVOTE_TEST_AMENDED_TALLY"];
const folder = rules ?? amended ?? admissions ?? opening ?? canvass ?? amendedTally;
const review = process.env["SAFEVOTE_TEST_REVIEW"];
if (logEntry !== undefined) {
  const entry = readFileSync(logEntry);
  if (!entry.length)
    assert.throws(() => decodeLogEntry(executable, Buffer.alloc(65536)), RangeError);
  process.stdout.write(JSON.stringify(decodeLogEntry(executable, entry)));
} else if (receiptLookup !== undefined) {
  const verify = openReceipt === undefined ? verifyReceiptLookup : verifyOpenReceipt;
  const read = (name: string) => readFileSync(join(receiptLookup, name));
  const pin = read("definition.bin"),
    code = read("election.bin"),
    packet = read("evidence.bin");
  try {
    if (process.env["SAFEVOTE_TEST_RECEIPT_LIMITS"] === "1") {
      for (const invalid of [pin.subarray(1), Buffer.concat([pin, Buffer.of(0)])]) {
        await assert.rejects(verify(executable, "test", invalid, code, packet), RangeError);
        await assert.rejects(verify(executable, "test", pin, invalid, packet), RangeError);
      }
      const oversized = new Uint8Array(
        36 + (openReceipt === undefined ? 16 : 82) * 1024 * 1024 + 1,
      );
      await assert.rejects(verify(executable, "test", pin, code, oversized), RangeError);
      assert.equal(
        text(await verify(executable, "test", pin, code, oversized.subarray(1))),
        "refuse invalid-wire",
      );
      assert.equal(
        text(await verify(executable, "live", pin, code, packet)),
        "refuse invalid-arguments",
      );
    }
    process.stdout.write(await verify(executable, "test", pin, code, packet));
  } finally {
    packet.fill(0);
  }
} else if (pending !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(pending, name));
  const pin = read("definition.bin"),
    code = read("election.bin"),
    packet = read("evidence.bin");
  const reactor =
    executable === "--receipt-wasm" && amendedReceipt !== undefined
      ? await (
          await import("../../wasm/format2.ts")
        ).createFormat2(readFileSync("build/wasm/format2.wasm"))
      : undefined;
  const native =
    amendedReceipt !== undefined
      ? verifyAmendedReceipt
      : recency !== undefined
        ? assessObserverHistory
        : observer !== undefined
          ? verifyObserverHistory
          : pendingPair === undefined
            ? checkPending
            : checkPendingPair;
  const check = async (mode: "test" | "live", d: Uint8Array, e: Uint8Array, input: Uint8Array) =>
    reactor
      ? reactor.verifyAmendedReceipt(mode, d, e, input)
      : native(executable, mode, d, e, input);
  try {
    await assert.rejects(check("test", pin.subarray(1), code, packet), RangeError);
    await assert.rejects(check("test", pin, code.subarray(1), packet), RangeError);
    if (process.env["SAFEVOTE_TEST_PENDING_LIMITS"] === "1") {
      const limit =
        amendedReceipt !== undefined
          ? 36 + 16777216
          : observer !== undefined || recency !== undefined
            ? (recency === undefined ? 0 : 24) + 32 + 8 + 8192 + 16777216
            : pendingPair === undefined
              ? 72 + 2 * 16777216
              : 76 + 3 * 16777216;
      const bad = new Uint8Array(limit + 1);
      await assert.rejects(check("test", pin, code, bad), RangeError);
      assert.equal(text(await check("test", pin, code, bad.subarray(1))), "refuse invalid-wire");
      assert.equal(text(await check("live", pin, code, packet)), "refuse invalid-arguments");
    }
    process.stdout.write(await check("test", pin, code, packet));
  } finally {
    packet.fill(0);
  }
} else if (review !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(review, name));
  const pin = read("definition.bin"),
    code = read("election.bin"),
    policy = read("policy.bin");
  const left = read("left.bin"),
    right = read("right.bin");
  assert.throws(
    () => verifyReview(executable, "test", pin.subarray(1), code, policy, left, right),
    RangeError,
  );
  assert.throws(
    () => verifyReview(executable, "test", pin, code, policy.subarray(1), left, right),
    RangeError,
  );
  process.stdout.write(verifyReview(executable, "test", pin, code, policy, left, right));
} else if (folder !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(folder, name));
  const verify =
    amendedTally !== undefined
      ? verifyAmendedTally
      : canvass !== undefined
        ? verifyAmendedCanvass
        : admissions !== undefined
          ? verifyAdmissions
          : opening !== undefined
            ? verifyOpening
            : rules === undefined
              ? verifyAmendedBallot
              : verifyDefinition;
  const pin = read("definition.bin"),
    code = read("election.bin"),
    packet = read("evidence.bin");
  assert.throws(() => verify(executable, "test", pin.subarray(1), code, packet), RangeError);
  assert.throws(() => verify(executable, "test", pin, code, new Uint8Array(16777217)), RangeError);
  process.stdout.write(verify(executable, "test", pin, code, packet));
} else if (agreement !== undefined) {
  const compare = process.env["SAFEVOTE_TEST_TIMES"]
    ? amendedAgreement === undefined
      ? verifyAgreementReport
      : verifyAmendedAgreementReport
    : amendedAgreement === undefined
      ? verifyAgreement
      : verifyAmendedAgreement;
  const read = (name: string): Buffer => readFileSync(join(agreement, name));
  const pin = read("definition.bin"),
    code = read("election.bin");
  const left = read("left.bin"),
    right = read("right.bin");
  for (const bad of [Buffer.alloc(0), Buffer.alloc(16 * 1024 * 1024 + 1)]) {
    assert.throws(() => compare(executable, "test", pin, code, bad, right), RangeError);
    assert.throws(() => compare(executable, "test", pin, code, left, bad), RangeError);
  }
  process.stdout.write(compare(executable, "test", pin, code, left, right));
} else if (tally !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(tally, name));
  const pin = read("definition.bin");
  const code = read("election.bin");
  const evidence = read("evidence.bin");
  const verify =
    openTally !== undefined
      ? verifyOpenTally
      : disposition === undefined
        ? verifyTally
        : verifyDisposition;
  const result = verify(executable, "test", pin, code, evidence);
  if (openTally === undefined || process.env["SAFEVOTE_TEST_OPEN_LIMITS"] === "1") {
    assert.throws(() => verify(executable, "test", pin.subarray(1), code, evidence), RangeError);
    const maximum = (openTally === undefined ? 16 : 82) * 1024 * 1024;
    assert.throws(
      () => verify(executable, "test", pin, code, new Uint8Array(maximum + 1)),
      RangeError,
    );
    if (openTally !== undefined) {
      checkOpenTallyResponse(evidence);
      assert.equal(
        text(verify(executable, "live", pin, code, evidence)),
        "refuse invalid-arguments",
      );
      const atLimit = new Uint8Array(maximum);
      assert.equal(text(verify(executable, "test", pin, code, atLimit)), "refuse invalid-wire");
      const aboveSumLimit = atLimit.subarray(0, 16 * 1024 * 1024 + 1);
      assert.throws(() => verifyTally(executable, "test", pin, code, aboveSumLimit), RangeError);
      assert.equal(
        text(verify(executable, "test", pin, code, aboveSumLimit)),
        "refuse invalid-wire",
      );
    }
  }
  if (disposition !== undefined && result[0] === "{".charCodeAt(0))
    assert.equal(
      Buffer.from(verify(executable, "live", pin, code, evidence)).toString(),
      "refuse invalid-arguments",
    );
  process.stdout.write(result);
} else if (extension !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(extension, name));
  const pin = read("definition.bin");
  const code = read("election.bin");
  const earlier = read("earlier.bin");
  const later = read("later.bin");
  const compare = (a: Uint8Array, b: Uint8Array) =>
    verifyExtension(executable, "test", pin, code, a, b);
  const result = compare(earlier, later);
  if (Buffer.from(result).toString().startsWith("consistent ")) {
    for (const bad of [new Uint8Array(0), new Uint8Array(4 * 1024 * 1024 + 1)]) {
      assert.throws(() => compare(bad, later), RangeError);
      assert.throws(() => compare(earlier, bad), RangeError);
    }
  }
  process.stdout.write(result);
} else if (directory !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(directory, name));
  const pin = read("definition.bin");
  const code = read("election.bin");
  const evidence = read("evidence.bin");
  const result = verifyRecorded(executable, "test", pin, code, evidence);
  const match = (saved: Uint8Array): Uint8Array =>
    verifyMyRecording(executable, "test", pin, code, evidence, saved);
  const saved = read("tracker.bin");
  for (const bad of [new Uint8Array(31), new Uint8Array(33)])
    assert.throws(() => match(bad), RangeError);
  assert.deepEqual(match(saved), result);
  const wrong = Buffer.from(saved);
  wrong.writeUInt8(wrong.readUInt8(31) ^ 1, 31);
  assert.deepEqual(
    match(wrong),
    Buffer.from(result).toString().startsWith("recorded ")
      ? Buffer.from("refuse host.tracker-mismatch")
      : result,
  );
  if (Buffer.from(result).toString().startsWith("recorded ")) {
    const live = verifyRecorded(executable, "live", pin, code, evidence);
    assert.equal(Buffer.from(live).toString(), "refuse definition.invalid");
    const oversized = new Uint8Array(4 * 1024 * 1024 + 1);
    assert.throws(() => verifyRecorded(executable, "test", pin, code, oversized), RangeError);
    assert.throws(
      () => verifyRecorded(executable, "test", pin.subarray(1), code, evidence),
      RangeError,
    );
    assert.throws(
      () => verifyRecorded(executable, "test", pin, new Uint8Array(33), evidence),
      RangeError,
    );
  }
  process.stdout.write(result);
} else throw Error("Missing Format 2 test operation");
