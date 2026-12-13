// Replay the historical public files, then verify signed exports from a
// fresh election or from the dedicated --fixed-vectors election.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import {
  ambiguousOpenTally,
  openExportFixture,
  substitutedOpenTally,
} from "./open-export-fixture.ts";
import { generated, sha } from "./results-export-fixture.ts";

type Kind = "cvr" | "print";
type Mode = "render" | "detached" | "witnessed";
const kinds: Kind[] = ["cvr", "print"];
const flags = process.argv.slice(2);
if (flags.length) assert.deepEqual(flags, ["--fixed-vectors"]);
const fixed = flags.length === 1;
const signedInputs = {
  cvr: [
    "f22fcf61e61d59302e672d7235bd9b8a78aec521a9d5cb58a25eacee2c8999a1",
    "035be58c88696421047b91885a8e472405094b07de6f7c8fc5d3d962824cdbe2",
  ],
  print: [
    "d4fb31fd386e535c82f1b429828615c194fb5abacbfd2ad966a01f5ae18c3b4e",
    "1b44826caf134542e3a5e4b9f37f37a59d03a8b248c766f7d29e0b573a3063e9",
  ],
};
function run(
  kind: Kind,
  pins: Pins,
  packet: Buffer,
  mode: Mode = "render",
  reason?: string,
  stamp = generated,
) {
  const command =
    mode === "render"
      ? "export-" + kind
      : (mode === "detached" ? "verify-" : "verify-witnessed-") + kind + "-export";
  const args = [command, "test", pins.definition, pins.election];
  if (kind === "cvr") args.push(stamp);
  const r = runPublicVerifier(".lake/build/bin/safevote", args, packet, 1 << 20);
  if (r.error) throw r.error;
  assert.equal(
    r.status,
    reason ? 1 : 0,
    command + " " + r.stdout.toString().slice(0, 120) + r.stderr.toString(),
  );
  if (reason) assert.deepEqual(r.stdout, Buffer.from("refuse " + reason + "\n"));
  return r.stdout;
}

const dir = "examples/sv2/exchange/";
const names = readFileSync(dir + "open-pins.txt", "utf8")
  .trim()
  .split("\n");
const pins = { definition: item(names, 0), election: item(names, 1) };
const record = readFileSync(dir + "open.svu");
assert.equal(
  sha(record).toString("hex"),
  "7e248d1af2a991e748285dc078f36cd6905ad967c44d96b1f6f194ba4504c16b",
);
const cvr = run("cvr", pins, record),
  paper = run("print", pins, record);
assert.deepEqual(cvr, readFileSync(dir + "cvr.json"));
assert.deepEqual(paper, readFileSync(dir + "print.html"));
assert.equal(
  sha(cvr).toString("hex"),
  "c820114d8d6f0541dda76d3a2b899f5dde3462fa718f09438ddea76af5b6d990",
);
assert.equal(
  sha(paper).toString("hex"),
  "4f10f965e3259d41f7dfbba6839cea1531f5bfdfe0552a4cb43c087cc90807b3",
);
// These two audit IDs come from the signed, opened ballots. The west style
// reverses the definition order. Each option must keep its own mark.
const ids = [
  "c804924d139553035d0a0f289ab3e0a0c15ecd0b2e92d3fdd09fa4eeb37e4bcb",
  "99b6040d902209fcfb957cc9a9340d735b06f6c54a6632ef4c2f4f8bb18c7c89",
];
const json = cvr.toString();
assert.deepEqual(
  Array.from(json.matchAll(/"BallotAuditId":"([0-9a-f]+)"/g), (m) => m[1]),
  ids,
);
assert.deepEqual(
  Array.from(json.matchAll(/"NumberVotes":(\d+)/g), (m) => m[1]),
  ["1", "0", "0", "1"],
);
const sheets = paper.toString().split("<article>").slice(1);
assert.equal(sheets.length, 2);
for (const [index, sheet] of sheets.entries()) {
  assert(
    sheet.includes("</section>\n<footer>Ballot audit ID <code>" + item(ids, index) + "</code>"),
  );
  assert.deepEqual(
    Array.from(sheet.matchAll(/>(Unselected|Selected)<\/\w+><bdi>(\w+)</g), (m) => m.slice(1)),
    index === 0
      ? [
          ["Unselected", "no"],
          ["Selected", "yes"],
        ]
      : [
          ["Selected", "no"],
          ["Unselected", "yes"],
        ],
  );
}
run("cvr", pins, record, "render", "invalid-arguments", "2026-02-30T12:00:00Z");
run("print", pins, Buffer.concat([record, Buffer.of(0)]), "render", "invalid-wire");
console.log("Reproduced both files with the two signed audit IDs and reversed display order.");

const election = await openExportFixture(
  (kind, idsForElection, tally) => run(kind, idsForElection, tally),
  fixed,
);
for (const kind of kinds) {
  const f = election[kind];
  if (fixed)
    assert.deepEqual(
      [f.detached, f.witnessed].map((packet) => sha(packet).toString("hex")),
      signedInputs[kind],
    );
  const check = (payload: Buffer, mode: Mode, reason?: string) => {
    const file = run(kind, election.pins, payload, mode, reason);
    if (!reason) assert.deepEqual(file, f.file);
  };
  check(f.detached, "detached");
  check(f.witnessed, "witnessed");
  check(f.later, "witnessed");
  check(f.wrongKey, "detached", "export.signature");
  check(f.empty, "detached", "encoding.shape");
  check(f.changed, "detached", "export.mismatch");
  check(f.wrongPosition, "witnessed", "log.inclusion");
  check(f.wrongPrefix, "witnessed", "log.consistency");
  check(election[kind === "cvr" ? "print" : "cvr"].detached, "detached", "encoding.shape");
  console.log(
    kind + " signed file, witnessed placement, changed bytes, signer, kind and prefix checked.",
  );
}
if (fixed) process.exit(0);
const ambiguous = await ambiguousOpenTally();
run("cvr", ambiguous.pins, ambiguous.tally);
run("print", ambiguous.pins, ambiguous.tally, "render", "class.unsupported");
const substituted = await substitutedOpenTally();
for (const kind of kinds) run(kind, substituted.pins, substituted.tally, "render", "proof.shuffle");
console.log("Refused to guess the style or export a re-signed shuffle of a superseded ballot.");
