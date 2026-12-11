// Replay the public example in native Lean. The two receipts say which
// trackers to look for. Only the verified disposition says which counted.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { digest, object } from "../clients/typescript/admission-response.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { verifyDisposition } from "../clients/typescript/safevote.ts";

const example = new URL("../examples/sv2/rehearsal/", import.meta.url);
function checkExample() {
  const pin = readFileSync(new URL("definition.txt", example), "utf8").trim();
  const code = readFileSync(new URL("election.txt", example), "utf8").trim();
  assert(digest(pin) && digest(code), "Invalid election pins");
  const record = readFileSync(new URL("record.svt", example));
  const cli = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
  const reply = verifyDisposition(
    cli,
    "test",
    Buffer.from(pin, "hex"),
    Buffer.from(code, "hex"),
    record,
  );
  const text = new TextDecoder().decode(reply);
  if (text.startsWith("refuse ")) throw Error(text);
  const report: unknown = JSON.parse(text);
  assert(object(report));
  const receipts = [1, 2].map((revision) => {
    const name = "receipt-" + revision + ".json";
    const receipt: unknown = JSON.parse(readFileSync(new URL(name, example), "utf8"));
    assert(
      object(receipt) &&
        receipt["pin"] === pin &&
        receipt["code"] === code &&
        receipt["revision"] === revision &&
        digest(receipt["tracker"]),
      "Mismatch in " + name,
    );
    return {
      tracker: receipt["tracker"],
      revision,
      position: revision === 1 ? 7 : 9,
      counted: revision === 2,
    };
  });
  assert.deepEqual(
    report["ballots"],
    receipts,
    "The saved receipts did not match the verified record",
  );
  assert.equal(report["counted"], 1);
  assert.deepEqual(
    report["contests"],
    [
      {
        id: "city",
        unknown: [],
        groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [0, 1] }],
      },
    ],
    "Unexpected result for the library measure",
  );
  // Repeat the developer preview's wrong-code check on the same signed bytes.
  const wrong = runPublicVerifier(cli, ["verify-disposition", "test", pin, pin], record);
  if (wrong.error) throw wrong.error;
  assert.equal(wrong.status, 1);
  assert.deepEqual(wrong.stdout, Buffer.from("refuse lock.code\n"));
  assert.equal(wrong.stderr.length, 0);

  console.log("Verified the Format 2 test election in Lean.");
  console.log("Receipt 1 matched. The original ballot did not count.");
  console.log("Receipt 2 matched. The replacement ballot counted.");
  console.log("The library measure received 0 Yes votes and 1 No vote.");
}

try {
  checkExample();
} catch (error) {
  console.error(
    "Example verification failed.",
    error instanceof Error ? error.message : "Unknown error",
  );
  process.exitCode = 1;
}
