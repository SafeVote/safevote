// Check style coverage and per-contest totals in complete signed integer elections.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { operate } from "../remote/format2/operator.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { districtContestTotals, districtsFixture } from "./districts-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { readCheckpoint, readNote } from "./reference/log.ts";
import { contestFixture } from "./two-contest-fixture.ts";

const cases = [
  "overlap",
  "overlap-reordered",
  "overlap-duplicate",
  "overlap-group-order",
  "disjoint",
  "two-empty",
  "identical-populated",
  "contest-cap",
] as const;
type Case = (typeof cases)[number];

function contestIds(id: Case) {
  if (id !== "contest-cap" && id !== "identical-populated") return ["city", "library"];
  return Array.from({ length: id === "contest-cap" ? 256 : 8 }, (_, i) => `measure-${i + 1}`);
}

function readDefinition(packet: Buffer, pins: Pins) {
  assert.equal(packet.toString("ascii", 0, 4), "SVT1");
  // After seven u32 counts, the first frame holds the exact locked definition.
  const raw = packet.subarray(36, 36 + packet.readUInt32BE(32));
  assert.equal(createHash("sha256").update(raw).digest("hex"), pins.definition);
  const parsed = decode({ depth: 16, size: 16 << 20 }, raw);
  assert(parsed.ok);
  return itemsOf(parsed.value);
}

function checkLayout(id: Case, definition: unknown[]) {
  const many = id === "contest-cap" || id === "identical-populated";
  const ids = contestIds(id);
  const declared = itemsOf(definition[8]).map((row) => {
    const contest = itemsOf(row);
    return [contest[0], itemsOf(contest[9]).map((option) => itemsOf(option)[0])];
  });
  assert.deepEqual(
    declared,
    ids.map((contest) => [contest, ["yes", "no"]]),
  );
  const layouts = itemsOf(definition[9]).map((row) => {
    const style = itemsOf(row);
    return [style[0], style[1], style[4]];
  });
  const city = ["city", ["no", "yes"]];
  const library = ["library", ["yes", "no"]];
  const numberedLayout = ids.map((contest) => [contest, ["yes", "no"]]);
  const expectedWest = many ? numberedLayout : id === "disjoint" ? [library] : [library, city];
  const expectedEast = many ? expectedWest : [["city", ["yes", "no"]]];
  assert.deepEqual(layouts, [
    ["west", ["ward"], expectedWest],
    ["east", [many ? "ward" : "annex"], expectedEast],
  ]);
  const limits = itemsOf(itemsOf(definition[11])[11]);
  const columns = 2 * ids.length;
  assert.deepEqual(limits, [BigInt(ids.length), 2n, BigInt(columns), 3n, 0n]);
}

async function record(id: Case) {
  if (id.startsWith("overlap")) {
    const fixture = districtsFixture();
    const pins = { definition: fixture.pin, election: fixture.election };
    if (id === "overlap") return { pins, packet: fixture.valid };
    if (id === "overlap-reordered") return { pins, packet: fixture.reordered };
    const label = id === "overlap-duplicate" ? "duplicate city omits library" : "reversed groups";
    const refusal = fixture.refusals.find(([name]) => name === label);
    assert(refusal);
    return { pins, packet: refusal[1] };
  }
  if (id === "two-empty" || id === "contest-cap") {
    const fixture = await contestFixture(id === "contest-cap" ? 256 : undefined);
    const { tally } = await operate(
      fixture.pins,
      fixture.history,
      fixture.operators,
      fixture.guardians,
    );
    return { pins: fixture.pins, packet: tally };
  }
  const args = id === "disjoint" ? ["--rule-disjoint"] : ["--populated-count", "8", "--witnessed"];
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", ...args], {
      encoding: "utf8",
      maxBuffer: 8 << 20,
    }),
  );
  assert.equal(fields.length, 3);
  return {
    pins: {
      definition: item(fields, 0).toString("hex"),
      election: item(fields, 1).toString("hex"),
    },
    packet: item(fields, 2),
  };
}

function group(unit: string, totals: readonly number[]) {
  return { cells: [{ unit, category: "voter" }], ballots: 1, totals };
}

function expectedContests(id: Case) {
  if (id === "overlap" || id === "overlap-reordered")
    return districtContestTotals(id === "overlap" ? "city-first" : "library-first");
  if (id === "disjoint")
    return [
      { id: "city", unknown: [], groups: [group("annex", [1, 0])] },
      { id: "library", unknown: [], groups: [group("ward", [0, 1])] },
    ];
  return contestIds(id).map((contest, i) => ({
    id: contest,
    unknown: [],
    groups: id === "identical-populated" ? [group("ward", i % 2 === 0 ? [1, 0] : [0, 1])] : [],
  }));
}

function expectedBallots(id: Case) {
  return id.startsWith("overlap")
    ? [
        [7, 1, false],
        [9, 1, true],
        [10, 2, true],
      ]
    : id === "disjoint"
      ? [
          [7, 1, true],
          [8, 1, true],
        ]
      : id === "identical-populated"
        ? [[7, 1, true]]
        : [];
}

function expectedRefusal(id: Case) {
  return id === "overlap-duplicate"
    ? "tally.rows"
    : id === "overlap-group-order"
      ? "tally.group"
      : undefined;
}

function digest(value: unknown): string {
  const hex = textOf(value);
  assert.equal(hex.length, 64);
  assert.match(hex, /^[0-9a-f]{64}$/);
  return hex;
}

// Validate emitted and retained summaries against the same case expectations.
// Fresh elections have new pins and roots. Their signature checks occur in check().
function checkSummary(id: Case, value: unknown) {
  const summary = fieldsOf(value);
  const declared = fieldsOf(summary["pins"]);
  const pins = {
    definition: digest(declared["definition"]),
    election: digest(declared["election"]),
  };
  if (id.startsWith("overlap")) {
    const fields = definitionLines("tests/fixtures/districts.txt");
    assert.equal(pins.definition, item(fields, 1).toString("hex"));
    assert.equal(pins.election, item(fields, 2).toString("hex"));
    if (id === "overlap" || id === "overlap-reordered") {
      const note = item(fields, id === "overlap" ? 58 : 59);
      assert.equal(
        summary["root"],
        Buffer.from(readCheckpoint(readNote(note).text).root).toString("hex"),
      );
    }
  }
  const refusal = expectedRefusal(id);
  if (refusal) {
    assert.deepEqual(summary, { id, pins, refusal });
    return;
  }
  const ballots = expectedBallots(id);
  assert.deepEqual(summary, {
    id,
    pins,
    root: digest(summary["root"]),
    counted: ballots.filter((row) => row[2] === true).length,
    ballots,
    contests: expectedContests(id),
  });
}

function reconcile(path: string) {
  const seen = new Set<Case>();
  for (const line of readFileSync(path, "utf8").trimEnd().split(/\r?\n/)) {
    const summary = fieldsOf(parse(line));
    const id = cases.find((name) => name === summary["id"]);
    assert(id, "Unexpected style case: " + String(summary["id"]));
    assert(!seen.has(id), "Duplicate style case: " + id);
    checkSummary(id, summary);
    seen.add(id);
  }
  assert.deepEqual(
    cases.filter((id) => !seen.has(id)),
    [],
    "Missing style cases",
  );
  console.log(`Reconciled all ${seen.size} signed style case summaries.`);
}

async function check(id: Case) {
  const { pins, packet } = await record(id);
  checkLayout(id, readDefinition(packet, pins));
  const checked = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", pins.definition, pins.election],
    packet,
    4 << 20,
  );
  if (checked.error) throw checked.error;
  const output = checked.stdout.toString().trim();
  const refusal = expectedRefusal(id);
  assert.equal(checked.status, refusal ? 1 : 0, output + checked.stderr.toString());
  if (refusal) {
    assert.equal(output, "refuse " + refusal);
    return { id, pins, refusal };
  }
  const report = fieldsOf(parse(output));
  const ballots = itemsOf(report["ballots"]).map((entry) => {
    const ballot = fieldsOf(entry);
    return [ballot["position"], ballot["revision"], ballot["counted"]];
  });
  return {
    id,
    pins,
    root: report["root"],
    counted: report["counted"],
    ballots,
    contests: report["contests"],
  };
}

const args = process.argv.slice(2);
if (args.length === 2 && args[0] === "--reconcile") {
  reconcile(item(args, 1));
} else if (args.length === 1 && args[0] === "--list") {
  for (const id of cases) console.log(id);
} else {
  assert(
    args.every((id) => cases.some((known) => known === id)) && new Set(args).size === args.length,
    "Pass --list, --reconcile FILE, case IDs, or no arguments for the full suite.",
  );
  for (const id of cases)
    if (args.length === 0 || args.includes(id)) {
      const summary = await check(id);
      checkSummary(id, summary);
      console.log(JSON.stringify(summary));
    }
}
