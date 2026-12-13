// Rebuild the test signer with `make build/fixture-openssl`. Then regenerate with
// node tests/generate-views.ts --fixed-vectors --wire-history | gzip -n > tests/fixtures/wire-history.txt.gz
// To check the retained public fields against the fixed seed, run make seeded-vectors.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { frameAdmissions } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { opening } from "./opening-fixture.ts";
import type { WireCase } from "./wire-case.ts";

function retainedHistory(): Buffer {
  const path = new URL("./fixtures/wire-history.txt.gz", import.meta.url);
  return gunzipSync(readFileSync(path), { maxOutputLength: 4 << 20 });
}

export function historyCases(): WireCase[] {
  const fields = parseDefinitionLines(retainedHistory().toString("utf8"));
  assert.equal(fields.length, 42);
  const raw = (i: number) => item(fields, i);
  const pins = ["test", raw(0).toString("hex"), raw(1).toString("hex")];
  const locked = fields.slice(8, 15);
  const ceremony = fields.slice(15, 21);
  const control = (
    id: string,
    kind: "ready" | "zero" | "amend",
    start: number,
    refusal?: string,
  ): WireCase => {
    const hasBallot = kind !== "ready";
    const prior = hasBallot ? [...locked, raw(21)] : locked;
    const entry = raw(start),
      body = raw(start + 1),
      note = raw(start + 2);
    const admissions = frameAdmissions({
      rules: {
        locked: raw(2),
        head: raw(3),
        lock: raw(7),
        entries: [...prior, entry],
        note,
        prior: [],
        ceremony,
        changes: [],
      },
      leaves: [[raw(4), raw(5)]],
      replacements: kind === "amend" ? [[prior.length, body, raw(6)]] : [],
      ballots: hasBallot ? [[raw(22), raw(5), [raw(23)]]] : [],
    });
    return {
      id: "history-" + id,
      args: [kind === "amend" ? "verify-admissions" : "verify-opening", ...pins],
      input: kind === "amend" ? admissions : opening(admissions, [body]),
      ...(refusal && { refusal }),
    };
  };
  return [
    control("own-readiness-factor", "ready", 24),
    control("other-readiness-factor", "ready", 27, "proof.ready"),
    control("zero-before-ballot", "zero", 30),
    control("zero-covers-ballot", "zero", 33, "report.zero"),
    control("keep-earlier-under-none", "amend", 36),
    control("void-earlier-under-none", "amend", 39, "amend.effect"),
  ];
}
