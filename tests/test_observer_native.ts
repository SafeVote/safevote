// Verify real OpenSSH signatures on a witnessed, amended test election.
// Browser parity uses the same packets and the exact native replies.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assessObserverHistory, verifyObserverHistory } from "../clients/typescript/safevote.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { observerRotation, signObserverStatement } from "./observer-fixture.ts";
import { signatureEncodingCases } from "./signature-encoding-fixture.ts";
import { badWitness } from "./pending-fixture.ts";

interface ObserverCase {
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

export function observerCases(
  browser = false,
  rotation: ReturnType<typeof observerRotation> = observerRotation(),
): ObserverCase[] {
  const { definition, election, prefixes, first: f, original: input } = rotation;
  const history = item(prefixes, 0);
  const packet = (attestation: Buffer, evidence = history, code = f.code) =>
    Buffer.concat([Buffer.from(code, "hex"), Buffer.from("SVJ1"), frame(attestation), evidence]);
  assert(input.equals(packet(f.attestation)));
  const fields = fieldsOf(parse(f.attestation.toString()));
  const statement = { ...fields };
  delete statement["signature"];
  const signature = textOf(fields["signature"]);
  const changed = (updates: Record<string, unknown>) =>
    packet(canonical({ ...fields, ...updates }));
  const key = Buffer.from(item(f.publicKey.toString("ascii").split(" "), 1), "base64").subarray(
    -32,
  );
  const trust = (identity: string, source: string) =>
    hash(
      "sha256",
      Buffer.concat([
        Buffer.from(["safevote-observer-history-v1", identity, source, ""].join("\0")),
        key,
      ]),
    );
  assert.equal(trust(f.identity, f.source), f.code);

  const cases: ObserverCase[] = [];
  function check(
    label: string,
    bytes: Buffer,
    refusal?: string,
    scope: Partial<Pick<ObserverCase, "mode" | "definition" | "election">> = {},
  ) {
    const current = { mode: "test" as const, definition, election, ...scope };
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-observer-history", current.mode, current.definition, current.election],
      // The CLI rejects live mode before reading stdin. A pipe write can
      // race its exit. Keep the full packet below for the Wasm clients.
      current.mode === "live" ? Buffer.alloc(0) : bytes,
    );
    assert.ifError(result.error);
    assert.equal(result.stderr.length, 0, label);
    const wanted = refusal ? "refuse " + refusal : '{"check":"authenticated"}';
    assert.equal(result.stdout.toString(), wanted + "\n", label);
    assert.equal(result.status, refusal ? 1 : 0, label);
    cases.push({
      label,
      ...current,
      input: bytes,
      reply: result.stdout.subarray(0, -1).toString(),
    });
  }

  check("independent observer", input);
  check("new approved key", rotation.rotated);
  for (const c of signatureEncodingCases(rotation))
    check(c.name, c.input, c.refusal, { definition: c.definition });
  check("old code with new signature", rotation.oldCodeNewFile, "observer.identity");
  check("new code with old signature", rotation.newCodeOldFile, "observer.identity");
  check("test evidence in live mode", input, "invalid-arguments", { mode: "live" });
  check("wrong definition", input, "row.body-digest", { definition: election });
  check("wrong election", input, "lock.code", { election: definition });
  check(
    "another approved source",
    packet(f.attestation, history, trust(f.identity, "observer-east")),
    "observer.identity",
  );
  check(
    "changed collection time",
    changed({ collectedAt: "2027-01-15T08:00:10Z" }),
    "observer.signature",
  );
  check("impossible day", changed({ collectedAt: "2026-02-29T08:09:10Z" }), "observer.attestation");
  check("invalid source", changed({ source: "west/east" }), "observer.attestation");
  check("noncanonical JSON", packet(f.attestation.subarray(0, -1)), "observer.attestation");
  check(
    "different valid history",
    packet(f.attestation, item(prefixes, 1)),
    "observer.attestation",
  );

  // A correctly signed statement about a damaged checkpoint is insufficient.
  // Conversely, repairing the checkpoint leaves the attested digest wrong.
  const damaged = badWitness(history);
  const claim = { ...statement, sha256: hash("sha256", damaged) };
  const other = signObserverStatement(canonical(claim));
  const signed = canonical({ ...claim, signature: other.signature });
  check("different observer key", packet(f.attestation, history, other.code), "observer.identity");
  check("signed invalid checkpoint", packet(signed, damaged, other.code), "log.signature");
  check(
    "same head but different attested bytes",
    packet(signed, history, other.code),
    "observer.attestation",
  );

  const header = Buffer.from(input.subarray(0, 40));
  check("short header", header.subarray(0, -1), "invalid-wire");
  check("incomplete attestation", header, "invalid-wire");
  check("missing history", packet(f.attestation, Buffer.alloc(0)), "invalid-wire");
  check("trailing history byte", Buffer.concat([input, Buffer.of(0)]), "invalid-wire");
  const length = (n: number) => {
    const bytes = Buffer.from(header);
    bytes.writeUInt32BE(n, 36);
    return bytes;
  };
  check("empty attestation", Buffer.concat([length(0), history]), "invalid-wire");
  check("oversized attestation", length(8193), "limits.exceeded");
  const badMagic = Buffer.from(input);
  badMagic.write("SVJ2", 32);
  check("unknown version", badMagic, "invalid-wire");
  if (!browser) {
    check(
      "another approved identity",
      packet(f.attestation, history, trust("other@example.test", f.source)),
      "observer.identity",
    );
    check(
      "unsigned identity change",
      changed({ identity: "other@example.test" }),
      "observer.signature",
    );
    check(
      "noncanonical armor",
      changed({ signature: signature.slice(0, -1) }),
      "observer.signature",
    );
    const altered =
      signature.slice(0, -38) + (signature.at(-38) === "A" ? "B" : "A") + signature.slice(-37);
    check("altered Ed25519 signature", changed({ signature: altered }), "observer.signature");
    check(
      "duplicate field",
      packet(Buffer.from(f.attestation.toString().replace("{", '{"mode":"test",'))),
      "observer.attestation",
    );
    check(
      "oversized history",
      packet(f.attestation, Buffer.alloc(16 * 1024 * 1024 + 1)),
      "limits.exceeded",
    );
  }
  return cases;
}

// Only this reply-boundary test substitutes a child. The oracle above and
// the first binding call below both use the actual signed packet and Lean.
async function checkClient(example: ObserverCase) {
  const pin = Buffer.from(example.definition, "hex");
  const code = Buffer.from(example.election, "hex");
  const packet = Buffer.from(example.input);
  const verified = await verifyObserverHistory(
    ".lake/build/bin/safevote",
    "test",
    pin,
    code,
    packet,
  );
  assert.equal(Buffer.from(verified).toString(), example.reply);
  const live = await verifyObserverHistory(".lake/build/bin/safevote", "live", pin, code, packet);
  assert.equal(Buffer.from(live).toString(), "refuse invalid-arguments");
  assert.equal(pin.toString("hex"), example.definition);
  assert.equal(code.toString("hex"), example.election);
  assert(packet.equals(example.input));

  const dir = mkdtempSync(join(tmpdir(), "sv-observer-replies-"));
  const path = (name: string) => join(dir, name);
  const child = path("verifier");
  try {
    writeFileSync(
      child,
      [
        "#!/bin/sh",
        "set -eu",
        'cd "${0%/*}"',
        'printf "%s\\n" "$@" >args',
        "cat >input",
        "cat reply",
        "cat diagnostic >&2",
        'exit "$(cat status)"',
        "",
      ].join("\n"),
      { mode: 0o700 },
    );
    function reply(stdout: string | Buffer, status: number, stderr = "") {
      writeFileSync(path("reply"), stdout);
      writeFileSync(path("status"), String(status));
      writeFileSync(path("diagnostic"), stderr);
    }

    const success = example.reply + "\n";
    const refusal = "refuse observer.identity\n";
    reply(success, 0);
    const view = Buffer.concat([Buffer.of(1), packet, Buffer.of(2)]).subarray(1, -1);
    const pending = verifyObserverHistory(child, "test", pin, code, view);
    pin.fill(1);
    code.fill(2);
    view.fill(3);
    assert.equal(Buffer.from(await pending).toString(), example.reply);
    assert.equal(
      readFileSync(path("args"), "ascii"),
      ["verify-observer-history", "test", example.definition, example.election, ""].join("\n"),
    );
    assert(readFileSync(path("input")).equals(packet));
    assert(
      pin.equals(Buffer.alloc(32, 1)) &&
        code.equals(Buffer.alloc(32, 2)) &&
        view.equals(Buffer.alloc(packet.length, 3)),
    );

    pin.write(example.definition, "hex");
    code.write(example.election, "hex");
    const run = (bytes = packet, mode: "test" | "live" = "test") =>
      verifyObserverHistory(child, mode, pin, code, bytes);
    const failure = { message: "observer-verifier-failure" };
    await assert.rejects(run(packet, "live"), failure);
    assert.equal(readFileSync(path("input")).length, 0);
    await assert.rejects(run(packet.subarray(1)), failure);
    const wrongHistory = Buffer.from(packet);
    wrongHistory.write("SVT1", 40 + packet.readUInt32BE(36));
    await assert.rejects(run(wrongHistory), failure);

    reply("refuse invalid-arguments\n", 1);
    assert.equal(Buffer.from(await run(packet, "live")).toString(), "refuse invalid-arguments");
    for (const line of [refusal, "refuse " + "x".repeat(128) + "\n"]) {
      reply(line, 1);
      assert.equal(Buffer.from(await run()).toString(), line.slice(0, -1));
    }
    for (const [stdout, status, diagnostic] of [
      [success, 1],
      [refusal, 0],
      [refusal, 2],
      [success, 0, "unexpected diagnostic"],
      [example.reply, 0],
      [success + "\n", 0],
      [success + refusal, 0],
      ['{"check":"authenticated","other":true}\n', 0],
      ['{"check": "authenticated"}\n', 0],
      ["\uFEFF" + success, 0],
      [Buffer.of(255, 10), 0],
      ["refuse Bad Code\n", 1],
      ["refuse " + "x".repeat(129) + "\n", 1],
    ] as const) {
      reply(stdout, status, diagnostic);
      await assert.rejects(run(), failure);
    }
    // The time check has the same process boundary but a distinct packet
    // and success vocabulary. A reply for either operation cannot cross over.
    const policy = Buffer.alloc(24);
    policy.writeBigUInt64BE(1800000009n);
    policy.writeBigUInt64BE(60n, 8);
    policy.writeBigUInt64BE(5n, 16);
    const timed = Buffer.concat([policy, packet]);
    const assess = (input = timed, mode: "test" | "live" = "test") =>
      assessObserverHistory(child, mode, pin, code, input);
    const recent = '{"check":"recent"}\n';
    const outside = '{"check":"outside-window"}\n';
    reply(recent, 0);
    const copy = Buffer.from(timed);
    const assessment = assess(copy);
    copy.fill(0);
    assert.equal(Buffer.from(await assessment).toString(), recent.slice(0, -1));
    assert.equal(
      readFileSync(path("args"), "ascii"),
      ["assess-observer-history", "test", example.definition, example.election, ""].join("\n"),
    );
    assert(readFileSync(path("input")).equals(timed));
    await assert.rejects(run(), failure);
    await assert.rejects(assess(timed.subarray(24)), failure);
    await assert.rejects(assess(timed, "live"), failure);
    assert.equal(readFileSync(path("input")).length, 0);
    reply(outside, 0);
    assert.equal(Buffer.from(await assess()).toString(), outside.slice(0, -1));
    for (const [stdout, status] of [
      [success, 0],
      [recent, 1],
      [recent + outside, 0],
      [outside.slice(0, -1), 0],
      [refusal, 0],
    ] as const) {
      reply(stdout, status);
      await assert.rejects(assess(), failure);
    }
    assert(packet.equals(example.input));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const cases = observerCases();
  await checkClient(item(cases, 0));
  console.log("Native observer history checks and Node reply validation passed:", cases.length);
}
