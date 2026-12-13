// Check the public open-tally records in one real, offline Lean worker per browser.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chosenEngine } from "../tests/browser.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../tests/helpers.ts";
import { openFaultCases } from "../tests/wire-open-faults.ts";
import { withPublicWorker } from "./test-public-worker.ts";

type Example = {
  name: string;
  pin: string;
  code: string;
  packet: Buffer;
  report?: unknown;
  refusal?: string;
  replyDigest?: string;
};

function readExamples(): Example[] {
  const manifest = fieldsOf(
    parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
  );
  assert.deepEqual(manifest["command"], ["verify-open-tally", "test"]);
  const examples: Example[] = [];
  for (const c of itemsOf(manifest["cases"]).map(fieldsOf)) {
    const name = textOf(c["name"]);
    const packet = readFileSync(textOf(c["packet"]));
    assert.equal(packet.length, c["bytes"], name);
    assert.equal(hash("sha256", packet), c["sha256"], name);
    assert.notEqual("refusal" in c, "report" in c, name);
    examples.push({
      name,
      pin: textOf(c["definitionPin"]),
      code: textOf(c["electionCode"]),
      packet,
      ...("refusal" in c ? { refusal: textOf(c["refusal"]) } : { report: fieldsOf(c["report"]) }),
    });
  }
  assert.equal(examples.length, 19);
  const exchange = examples.find((c) => c.name === "exchange");
  assert(exchange?.report);
  const replay = fieldsOf(parse(readFileSync("tests/fixtures/wire-replays.json", "utf8")));
  const faults = itemsOf(replay["cases"])
    .map(fieldsOf)
    .filter((c) => itemsOf(c["args"])[0] === "verify-open-tally");
  assert.equal(faults.length, 6);
  const packets = openFaultCases();
  for (const c of faults) {
    const name = textOf(c["id"]);
    const stored = packets.find((f) => f.id === name);
    assert(stored, name);
    assert.deepEqual(stored.args, c["args"], name);
    assert.equal(stored.input.length, c["bytes"], name);
    assert.equal(hash("sha256", stored.input), c["sha256"], name);
    examples.push({
      name,
      pin: item(stored.args, 2),
      code: item(stored.args, 3),
      packet: stored.input,
      replyDigest: textOf(c["replySha256"]),
      ...("refusal" in c ? { refusal: textOf(c["refusal"]) } : { report: exchange.report }),
    });
  }
  examples.push(
    {
      ...exchange,
      name: "swapped-pins",
      pin: exchange.code,
      code: exchange.pin,
      refusal: "row.body-digest",
    },
    { ...exchange, name: "wrong-definition", pin: "00".repeat(32), refusal: "row.body-digest" },
    { ...exchange, name: "wrong-election", code: "00".repeat(32), refusal: "lock.code" },
    {
      ...exchange,
      name: "truncated",
      packet: exchange.packet.subarray(0, -1),
      refusal: "invalid-wire",
    },
    {
      name: "ordinary-svt1",
      pin: readFileSync("examples/sv2/rehearsal/definition.txt", "utf8").trim(),
      code: readFileSync("examples/sv2/rehearsal/election.txt", "utf8").trim(),
      packet: readFileSync("examples/sv2/rehearsal/record.svt"),
      refusal: "invalid-wire",
    },
  );
  assert.equal(new Set(examples.map((c) => c.name)).size, examples.length);
  return examples;
}

await withPublicWorker(async (worker) => {
  for (const example of readExamples()) {
    const answer = await worker.evaluate(
      async (client, input) => {
        const decode = (key: keyof typeof input) =>
          Uint8Array.from(atob(input[key]), (c) => c.charCodeAt(0));
        const pin = decode("pin"),
          code = decode("code"),
          packet = decode("packet");
        const pending = client.verifyOpenTally("test", pin, code, packet);
        // Callers can reuse their own buffers as soon as the worker has accepted the request.
        pin.fill(0);
        code.fill(0);
        packet.fill(0);
        const reply = await pending;
        if (!(reply instanceof Uint8Array)) throw Error("expected UTF-8 reply bytes");
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(reply);
      },
      {
        pin: Buffer.from(example.pin, "hex").toString("base64"),
        code: Buffer.from(example.code, "hex").toString("base64"),
        packet: example.packet.toString("base64"),
      },
    );
    if (example.refusal) assert.equal(answer, "refuse " + example.refusal, example.name);
    else assert.deepEqual(parse(answer), example.report, example.name);
    if (example.replyDigest)
      assert.equal(hash("sha256", answer + "\n"), example.replyDigest, example.name);
    console.log(chosenEngine(), "open-tally", example.name, example.refusal ?? "accepted");
  }
});
