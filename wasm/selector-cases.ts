// Reuse one native answer for each direct and worker replay. The expected
// voter outcomes come from the checked-in election and signed handouts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approvalReport } from "../clients/typescript/observer-input.ts";
import {
  labelPacket,
  prepareApprovalPacket,
  preparedApproval,
  savedApprovalPacket,
  signingApprovalPacket,
} from "../clients/typescript/observer-continuity.ts";
import { observerContinuity, verifyReceiptLookup } from "../clients/typescript/safevote.ts";
import { fieldsOf, parse, textOf, item } from "../tests/helpers.ts";

const executable = ".lake/build/bin/safevote";
interface Case {
  label: string;
  mode: "test" | "live";
  definition: string;
  election: string;
  input: Buffer;
  reply: string;
}

export async function receiptCases(): Promise<Case[]> {
  const directory = "examples/sv2/rehearsal/";
  const record = readFileSync(directory + "record.svt");
  const ticket = (i: number) =>
    fieldsOf(parse(readFileSync(directory + "receipt-" + i + ".json", "utf8")));
  const first = ticket(1);
  const definition = textOf(first["pin"]);
  const election = textOf(first["code"]);
  const original = textOf(first["tracker"]);
  const latest = textOf(ticket(2)["tracker"]);
  const cases: Case[] = [];
  for (const [tracker, revision, status] of [
    [original, 1, "excluded"],
    [latest, 2, "counted"],
    [original, 2, "mismatch"],
    ["00".repeat(32), 1, "missing"],
    [latest, 0, "refuse invalid-wire"],
  ] as const) {
    const input = Buffer.concat([Buffer.from(tracker, "hex"), Buffer.alloc(4), record]);
    input.writeUInt32BE(revision, 32);
    const reply = Buffer.from(
      await verifyReceiptLookup(
        executable,
        "test",
        Buffer.from(definition, "hex"),
        Buffer.from(election, "hex"),
        input,
      ),
    ).toString();
    if (status.startsWith("refuse ")) assert.equal(reply, status);
    else {
      assert.equal(fieldsOf(parse(reply))["status"], status);
      assert(!reply.includes(original) && !reply.includes(latest));
    }
    cases.push({
      label: "private lookup " + status,
      mode: "test",
      definition,
      election,
      input,
      reply,
    });
  }
  return cases;
}

export async function continuityCases(approvals: Case[], authenticated: Buffer): Promise<Case[]> {
  const { definition, election } = item(approvals, 0);
  const ref = (i: number) => {
    const test = item(approvals, i);
    const fingerprint = test.input.subarray(0, 32).toString("hex");
    return { fingerprint, approval: approvalReport(Buffer.from(test.reply), fingerprint) };
  };
  const first = ref(0),
    next = ref(1);
  const cases: Case[] = [];
  async function assess(label: string, packet: Uint8Array, expected: string): Promise<Uint8Array> {
    const input = Buffer.from(packet);
    const bytes = await observerContinuity(
      executable,
      "test",
      Buffer.from(definition, "hex"),
      Buffer.from(election, "hex"),
      input,
    );
    const reply = Buffer.from(bytes).toString();
    assert.equal(
      reply.startsWith("refuse ") ? reply : fieldsOf(parse(reply))["check"],
      expected,
      label,
    );
    cases.push({ label, mode: "test", definition, election, input, reply });
    return bytes;
  }
  // The history matrix authenticates this exact signed packet first.
  const labels = first.approval.expected;
  const valid = labelPacket(labels, authenticated);
  await assess("authenticated labels", valid, "match");
  await assess(
    "different observer",
    labelPacket({ ...labels, identity: "other" }, authenticated),
    "conflict",
  );
  await assess(
    "different source",
    labelPacket({ ...labels, source: "other" }, authenticated),
    "conflict",
  );
  const malformed = valid.slice();
  malformed[malformed.length - 1] = 0;
  await assess("malformed signed envelope", malformed, "refuse observer.attestation");
  const saved = preparedApproval(
    await assess("derive stored approval", prepareApprovalPacket(first), "prepared"),
  ).saved;
  await assess("same revision", savedApprovalPacket(first, saved), "same");
  await assess("successor", savedApprovalPacket(next, saved), "next");
  await assess("damaged local state", savedApprovalPacket(next, "[]"), "storage");
  await assess("sign with replacement", signingApprovalPacket(next, first), "next");
  await assess("sign with older key", signingApprovalPacket(first, next), "conflict");
  await assess(
    "trailing approval bytes",
    Buffer.concat([prepareApprovalPacket(first), Buffer.of(0)]),
    "refuse invalid-wire",
  );
  return cases;
}
