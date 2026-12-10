// Compare the checked-in corpora to the native Lean oracle once per test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fieldsOf, item, itemsOf, parse, textOf } from "../tests/helpers.ts";

const lines = readFileSync("examples/sv2/encoding/vectors.txt", "utf8")
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
export const requests: string[] = lines.filter((_, index) => index % 2 === 0);
export const expected: string[] = lines.filter((_, index) => index % 2 === 1);
assert(requests.length >= 478 && expected.length === requests.length, "incomplete vector pairs");

export function compare(source: string, answers: string[]): void {
  assert.equal(answers.length, requests.length);
  for (const [i, answer] of answers.entries())
    assert.equal(answer, expected[i], `${source} vector ${i + 1}: ${requests[i]}`);
}

const native = execFileSync(".lake/build/bin/safevote-diagnostics", ["cbor", "lines"], {
  input: requests.join("\n") + "\n",
  encoding: "utf8",
});
assert(native.endsWith("\n"));
compare("native", native.slice(0, -1).split("\n"));

// Log requests include their terminating LF, just as the native line reader
// passes them to Log.Command.reply. One negative vector is deliberately an
// object instead of a command array. Do not normalize malformed requests.
const corpus = fieldsOf(parse(readFileSync("tests/log/vectors.json", "utf8")));
export const vectors: Record<string, unknown>[] = itemsOf(corpus["vectors"]).map(fieldsOf);
assert(vectors.length >= 433, "incomplete witnessed-log corpus");
export const logRequests: string[] = vectors.map((vector) => {
  assert(Object.hasOwn(vector, "request"));
  return JSON.stringify(vector["request"]) + "\n";
});
const nativeLog = execFileSync(".lake/build/bin/safevote-diagnostics", ["log"], {
  input: logRequests.join(""),
  encoding: "utf8",
});
assert(nativeLog.endsWith("\n"));
export const logExpected: string[] = nativeLog.slice(0, -1).split("\n");
assert.equal(logExpected.length, vectors.length);
for (const [i, vector] of vectors.entries()) {
  // The corpus fixes JSON values. Require the browser to match the native
  // spelling too, including every byte of each refusal.
  assert.deepEqual(parse(item(logExpected, i)), vector["reply"], textOf(vector["name"]));
}
