import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, verifyRecorded } from "../../clients/typescript/safevote.ts";

const [, , executable] = process.argv;
if (executable === undefined)
  throw Error("Pass the SafeVote executable. The request is read from stdin.");
const directory = process.env["SAFEVOTE_TEST_RECORDING"];
if (directory !== undefined) {
  const read = (name: string): Buffer => readFileSync(join(directory, name));
  const pin = read("definition.bin");
  const code = read("election.bin");
  const evidence = read("evidence.bin");
  const result = verifyRecorded(executable, "test", pin, code, evidence);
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
} else process.stdout.write(evaluate(executable, readFileSync(0)));
