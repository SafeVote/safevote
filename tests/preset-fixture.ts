// Each variant has its own complete signatures and witness checkpoint.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";

interface Fixture {
  pin: string;
  code: string;
  preset: Buffer;
  record: Buffer;
  digest: string;
  args: string[];
  ordinary: string[];
  packet: Buffer;
}

export function fixture(
  ...[profile, kind]:
    | ["definition", "good" | "fixed" | "unbound"]
    | ["tally", "good" | "fixed" | "omitted" | "misordered"]
): Fixture {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--preset-" + profile, kind], {
      encoding: "utf8",
      maxBuffer: 4 << 20,
    }),
  );
  assert.equal(fields.length, 4);
  const pin = item(fields, 0).toString("hex"),
    code = item(fields, 1).toString("hex");
  const preset = item(fields, 2),
    record = item(fields, 3);
  const digest = hash("sha256", preset);
  return {
    pin,
    code,
    preset,
    record,
    digest,
    args: ["verify-preset-" + profile, "test", pin, code, digest],
    ordinary: ["verify-" + profile, "test", pin, code],
    packet: Buffer.concat([frame(preset), record]),
  };
}

export function run(args: string[], input: Buffer, refusal?: string): Record<string, unknown> {
  const result = runPublicVerifier(".lake/build/bin/safevote", args, input, 1 << 20);
  assert.ifError(result.error);
  assert.equal(result.stderr.toString(), "");
  const text = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, text);
  if (refusal) {
    assert.equal(text, "refuse " + refusal + "\n");
    return {};
  }
  assert.match(text, /^[^\r\n]+\n$/);
  return fieldsOf(parse(text));
}
