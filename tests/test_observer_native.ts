// Verify real OpenSSH signatures on a witnessed, amended test election.
// Browser parity uses the same packets and the exact native replies.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { observerFixture, signObserverStatement } from "./observer-fixture.ts";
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

export function observerCases(browser = false): ObserverCase[] {
  const { pin: definition, election, prefixes } = amendedFixture();
  const history = item(prefixes, 0);
  const f = observerFixture({ definition, election }, history);
  const packet = (attestation: Buffer, evidence = history, code = f.code) =>
    Buffer.concat([Buffer.from(code, "hex"), Buffer.from("SVJ1"), frame(attestation), evidence]);
  const input = Buffer.concat([Buffer.from(f.code, "hex"), f.bundle]);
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
      bytes,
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
    changed({ collectedAt: "2026-04-03T08:09:11Z" }),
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

if (import.meta.main) {
  console.log("Native observer history checks passed:", observerCases().length);
}
