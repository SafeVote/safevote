// Complete public inputs from the signed ceremony, witnessed opening, roll and close fixtures.
import assert from "node:assert/strict";
import { frame } from "../remote/format2/recording.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { definitionFixture, definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { openingFixture } from "./opening-fixture.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { frameTally } from "./tally-fixture.ts";
import type { WireCase } from "./wire-case.ts";

type Case = [id: string, input: Buffer, refusal?: string];

function group(args: string[], rows: Case[]): WireCase[] {
  return rows.map(([id, input, refusal]) => ({ id, args, input, ...(refusal && { refusal }) }));
}

// Row locations and independently signed alternates follow test_ceremony_stream.ts.
function ceremony(name: string, guardians: number, changes: [string, number, number, string][]) {
  const fields = definitionLines("tests/fixtures/ceremony-" + name + ".txt");
  const rows = guardians * (guardians + 1);
  const pairs = Array.from({ length: rows }, (_, i) => [
    item(fields, 4 + i),
    item(fields, 4 + rows + i),
  ]);
  function packet(contents: Buffer[][]) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(contents.length);
    return Buffer.concat([
      Buffer.from("SVCS"),
      count,
      frame(item(fields, 0)),
      ...contents.flatMap((pair) => pair.map((bytes) => frame(bytes))),
    ]);
  }
  const cases: Case[] = [["ceremony-" + name, packet(pairs)]];
  for (const [id, index, alternative, reason] of changes) {
    const start = 4 + 2 * (rows + alternative);
    cases.push([
      "ceremony-" + id,
      packet(pairs.with(index, [item(fields, start), item(fields, start + 1)])),
      reason,
    ]);
  }
  return group(["verify-ceremony-stream", "test", item(fields, 1).toString("hex")], cases);
}

// tests/Lifecycle.lean uses each branch's own witnessed note and signed canvass close.
function closes(): WireCase[] {
  const fields = definitionLines("tests/fixtures/closed.txt");
  const raw = (i: number) => item(fields, i);
  const args = ["verify-amended-canvass", "test", raw(1).toString("hex"), raw(2).toString("hex")];
  function packet(note: number, entries: number[], bodies: number[]) {
    return frameAmendedCanvass(
      {
        rules: {
          locked: raw(0),
          head: raw(3),
          lock: raw(7),
          note: raw(note),
          prior: [],
          entries: fields.slice(9, 20).concat(entries.map(raw)),
          ceremony: fields.slice(20, 26),
          changes: [],
        },
        leaves: [
          [raw(4), raw(29)],
          [raw(31), raw(32)],
          [raw(33), raw(34)],
        ],
        replacements: [[8, raw(27), raw(5)]],
        ballots: [
          [raw(28), raw(29), [raw(30)]],
          [raw(35), raw(34), [raw(36)]],
          [raw(8), raw(5), [raw(26)]],
        ],
      },
      bodies.map(raw),
    );
  }
  return group(args, [
    ["ceremony-both-closes", packet(95, [38, 96], [43, 97])],
    ["ceremony-voting-close-root", packet(75, [56, 91], [57, 92]), "close.root"],
    ["ceremony-voting-close-quorum", packet(76, [58, 93], [59, 94]), "close.quorum"],
    ["ceremony-decision-signer", packet(74, [38, 60, 89], [43, 61, 90]), "decision.signature"],
  ]);
}

export function ceremonyCases(): WireCase[] {
  const f = definitionFixture();
  const o = openingFixture();
  const pins = ["test", o.pin.toString("hex"), o.code.toString("hex")];
  return [
    ...ceremony("four", 4, [
      ["wrong-final-key", 19, 0, "ceremony.incomplete"],
      ["wrong-commitment-threshold", 0, 1, "proof.guardian"],
    ]),
    ...ceremony("five", 5, [["wrong-commitment-signer", 0, 1, "ceremony.signature"]]),
    ...group(
      ["verify-amended-ballot", "test", f.pin, f.election],
      [
        ["ceremony-amended-ballot", f.recorded],
        ["ceremony-roll-range", f.ballotFrame(f.valid, f.raw(38), f.raw(39), 1), "roll.range"],
        [
          "ceremony-roll-root",
          f.ballotFrame(f.valid, f.raw(38), f.raw(39), 0, [f.raw(1)]),
          "roll.root",
        ],
      ],
    ),
    ...group(
      ["verify-opening", ...pins],
      [
        ["ceremony-opening-empty", o.empty],
        ["ceremony-opening-one-ready", o.partial],
        ["ceremony-opening-ready-and-zero", o.full],
      ],
    ),
    ...lockCases(definitionLines("tests/fixtures/witness-quorums.txt")),
    ...rollOrder(),
    ...closes(),
  ];
}

function array(bytes: Buffer): readonly Value[] {
  const decoded = decode({ size: 1 << 20, depth: 16 }, bytes);
  assert(decoded.ok && typeof decoded.value === "object" && !(decoded.value instanceof Uint8Array));
  return decoded.value;
}

// Complete SVT1 packets for the lock-order and sole-issuer controls in WireVectors/Log.lean.
export function lockCases(fields: Buffer[]): WireCase[] {
  const raw = (i: number) => item(fields, i);
  const entries = fields.slice(5, 15);
  function packet(rows: Buffer[], lock: Buffer) {
    return frameTally({
      definition: raw(2),
      lock,
      head: raw(4),
      canvass: raw(29),
      checkpoint: raw(30),
      entries: rows,
      ceremony: fields.slice(15, 21),
      roll: [[raw(21), raw(22)]],
      changes: [],
      ballots: [[raw(23), raw(22), [raw(24)]]],
      bodies: [raw(25), raw(26)],
      counts: [[raw(27), raw(28)]],
    });
  }
  const body = array(raw(3));
  const sigs = item(body, -1);
  assert(typeof sigs === "object" && !(sigs instanceof Uint8Array));
  const soleIssuer = cbor(body.with(body.length - 1, [item(sigs, 0), Buffer.alloc(0)]));
  const entry = cbor(array(item(entries, 6)).with(4, sha(soleIssuer)));
  const reordered = entries.with(6, item(entries, 7)).with(7, item(entries, 6));
  return group(
    ["verify-tally", "test", raw(0).toString("hex"), raw(1).toString("hex")],
    [
      ["ceremony-locked-tally", packet(entries, raw(3))],
      ["ceremony-vote-before-lock", packet(reordered, raw(3)), "lock.order"],
      ["ceremony-issuer-alone", packet(entries.with(6, entry), soleIssuer), "lock.signature"],
    ],
  );
}

function rollOrder(): WireCase[] {
  const a = amendedFixture();
  const rows = a.view.leaves;
  const descending = rows.with(0, item(rows, 1)).with(1, item(rows, 0));
  return group(
    ["verify-admissions", "test", a.pin, a.election],
    [
      ["ceremony-ordered-roll", a.valid],
      [
        "ceremony-descending-handles",
        frameAdmissions({ ...a.view, leaves: descending }),
        "roll.order",
      ],
    ],
  );
}
