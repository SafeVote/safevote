// Two voters, each with two genuine signatures over the same ballot statement.
// The tracker is unchanged by signing again. The signed entry and body differ.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { frame, verifyHead, type Head, type Pins } from "../remote/format2/recording.ts";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { sha256 } from "./reference/log.ts";

export interface PendingReport extends Head {
  confirmed?: boolean;
  status: "pending" | "exact" | "occupied";
  resolution: "unresolved" | "seen" | "displaced" | "changed";
  position: number;
  revision: number;
}

export interface PendingCase {
  label: string;
  input: Buffer;
  expected: PendingReport | string;
}

export interface PendingPairReport {
  first: PendingReport;
  second: PendingReport;
  relation: "same" | "first-shorter" | "second-shorter" | "fork";
  firstDifference: number | null;
}

export interface PendingPairCase {
  label: string;
  input: Buffer;
  expected: PendingPairReport | string;
}

interface Change {
  entry: Uint8Array;
  body: Uint8Array;
  credential: Uint8Array;
}
interface Cast extends Change {
  part: Buffer;
}

// Called with the generator's live witness. Lean independently verifies
// every resulting branch with verify-admissions before the CLI comparison.
export async function buildResolutionBranches(
  opening: AdmissionsView,
  witness: (entries: Buffer[]) => Promise<Buffer>,
  rows: {
    original: Cast;
    other: Cast;
    rival: Cast;
    successor: Cast;
    change: Change;
    unrelated: Change;
    restore: Change;
  },
): Promise<Buffer[]> {
  async function history(...events: (Cast | Change)[]) {
    const entries = [...opening.rules.entries];
    const replacements: AdmissionsView["replacements"] = [];
    const ballots: AdmissionsView["ballots"] = [];
    for (const event of events) {
      const body = Buffer.from(event.body);
      const key = Buffer.from(event.credential);
      if ("part" in event) ballots.push([body, key, [event.part]]);
      else replacements.push([entries.length, body, key]);
      entries.push(Buffer.from(event.entry));
    }
    const rules = { ...opening.rules, entries, note: await witness(entries) };
    return frameAdmissions({ ...opening, rules, replacements, ballots });
  }
  const { original, other, rival, successor, change, unrelated, restore } = rows;
  return [
    await history(change),
    await history(unrelated),
    await history(change, restore),
    await history(rival),
    await history(change, successor),
    await history(original, change),
    await history(other, change),
    await history(change, restore, original),
    await history(original), // Fresh witness signatures over unchanged entries.
    await history(rival, change),
  ];
}

export function pendingInput(
  saved: Head,
  tracker: Buffer,
  ballot: Buffer,
  history: Buffer,
): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(saved.size);
  return Buffer.concat([size, Buffer.from(saved.root, "hex"), tracker, frame(ballot), history]);
}

const histories = (left: Buffer, right: Buffer) => Buffer.concat([frame(left), right]);

export function badWitness(history: Buffer): Buffer {
  const changed = Buffer.from(history);
  const begin = changed.indexOf("— witness.example/review ");
  assert(begin >= 0);
  const at = changed.indexOf(10, begin) - 12;
  assert(at > begin);
  changed.writeUInt8(changed.readUInt8(at) === 65 ? 66 : 65, at);
  return changed;
}

function badSignature(ballot: Buffer) {
  const changed = Buffer.from(ballot);
  const start = 8 + ballot.readUInt32BE(4);
  const body = start + 4;
  const end = body + ballot.readUInt32BE(start);
  const offset = ballot.indexOf(sha256(ballot.subarray(body, end)));
  assert(offset >= 8 && offset + 32 <= start);
  changed.writeUInt8(changed.readUInt8(end - 1) ^ 1, end - 1);
  // Repair only the body digest to reach actual ballot signature verification.
  changed.set(sha256(changed.subarray(body, end)), offset);
  return changed;
}

export async function pendingFixture(): Promise<{
  pins: Pins;
  cases: PendingCase[];
  pairs: PendingPairCase[];
}> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["tests/generate-views.ts", "--pending-branches"],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  const fields = parseDefinitionLines(stdout);
  assert.equal(fields.length, 24);
  const raw = (i: number) => item(fields, i);
  const pins = { definition: raw(0).toString("hex"), election: raw(1).toString("hex") };
  const first = raw(4),
    second = raw(5);
  const opening = raw(6),
    one = raw(7),
    two = raw(8);
  const renewed = raw(9),
    forkBefore = raw(10),
    forkAt = raw(11);
  const other = raw(12),
    later = raw(13);
  // Several comparisons share a byte-identical history. Witness renewal
  // gets its own replay even when the entries (and therefore root) agree.
  const verified = new Map<Buffer, Head>();
  async function checked(history: Buffer) {
    const cached = verified.get(history);
    if (cached) return cached;
    const head = await verifyHead(pins, history);
    verified.set(history, head);
    return head;
  }
  const before = await checked(opening);
  const after = await checked(one);
  assert.equal(before.size, 7);
  assert.equal(after.size, 8);
  const a = (history: Buffer) => pendingInput(before, raw(2), first, history);
  const b = (history: Buffer) => pendingInput(after, raw(3), second, history);
  const cases: PendingCase[] = [];
  const reports = new Map<Buffer, PendingReport>();
  async function signed(
    label: string,
    history: Buffer,
    status: PendingReport["status"],
    resolution: PendingReport["resolution"],
    voter: "first" | "second" = "first",
  ) {
    const position = voter === "first" ? before.size : after.size;
    const expected = { status, resolution, ...(await checked(history)), position, revision: 1 };
    cases.push({ label, input: voter === "first" ? a(history) : b(history), expected });
    if (voter === "first") reports.set(history, expected);
  }
  await signed("the saved checkpoint", opening, "pending", "unresolved");
  await signed("lost reply", one, "exact", "seen");
  await signed("later independent append", two, "exact", "seen");
  await signed("later slot before recording", one, "pending", "unresolved", "second");
  await signed("later slot after recording", two, "exact", "seen", "second");
  await signed("same tracker with a new signature", renewed, "occupied", "seen");
  await signed(
    "same tracker with a new signature in the second slot",
    forkAt,
    "occupied",
    "seen",
    "second",
  );
  await signed("another voter took the slot", other, "occupied", "unresolved");
  await signed("the exact ballot appears one slot too late", later, "occupied", "seen");
  const changed = raw(14);
  await signed("the saved credential was replaced", changed, "occupied", "changed");
  await signed("only the other voter changed keys", raw(15), "occupied", "unresolved");
  await signed("the original credential was restored", raw(16), "occupied", "unresolved");
  await signed("a rival consumed the same revision", raw(17), "occupied", "displaced");
  await signed("the new credential consumed the revision", raw(18), "occupied", "displaced");
  await signed("recorded before a voiding reissue", raw(19), "exact", "seen");
  await signed("reissue after another voter took the slot", raw(20), "occupied", "changed");
  await signed("recorded after the credential returned", raw(21), "occupied", "seen");
  cases.push({
    label: "corrupt witness on the credential change",
    input: a(badWitness(changed)),
    expected: "log.signature",
  });
  cases.push(
    {
      label: "fork before an otherwise identical append",
      input: b(forkBefore),
      expected: "log.consistency",
    },
    {
      label: "history shorter than the saved checkpoint",
      input: b(opening),
      expected: "log.consistency",
    },
    {
      label: "wrong saved root",
      input: pendingInput({ ...before, root: after.root }, raw(2), first, two),
      expected: "log.consistency",
    },
    { label: "wrong tracker", input: pendingInput(before, raw(3), first, two), expected: "row.id" },
    {
      label: "damaged witness after an exact append",
      input: a(badWitness(two)),
      expected: "log.signature",
    },
    {
      label: "invalid ballot signature",
      input: pendingInput(before, raw(2), badSignature(first), one),
      expected: "ballot.signature",
    },
  );
  // Pairs normally compare the first voter's saved packet. For the fork
  // after it, slot 7 is exact on both sides, and only slot 8 disagrees.
  const refreshed = raw(22);
  const displaced = raw(17);
  const reissued = raw(23);
  assert(!one.equals(refreshed));
  assert.deepEqual(await checked(refreshed), after);
  const exact = reports.get(one);
  const rival = reports.get(displaced);
  assert(exact && rival);
  reports.set(refreshed, exact);
  reports.set(forkAt, { ...exact, ...(await checked(forkAt)) });
  reports.set(reissued, { ...rival, ...(await checked(reissued)) });
  // Exercise the same signed packets with a caller-selected source and revision.
  // These expected outcomes are fixed independently of the verifier's report.
  const receiptCases = [
    ["lost reply", "C", 1, true],
    ["lost reply", "H", 1, true],
    ["lost reply", "C", 2, false],
    ["lost reply", "H", 256, false],
    ["later independent append", "C", 1, false],
    ["later independent append", "H", 1, true],
    ["the saved checkpoint", "H", 1, false],
    ["same tracker with a new signature", "H", 1, false],
    ["the exact ballot appears one slot too late", "H", 1, false],
    ["wrong tracker", "C", 1, "row.id"],
    ["damaged witness after an exact append", "H", 1, "log.signature"],
  ] as const;
  for (const [label, tag, revision, decision] of receiptCases) {
    const original = cases.find((c) => c.label === label);
    assert(original);
    const input = Buffer.from(original.input);
    input[0] = tag.charCodeAt(0);
    input[1] = revision - 1;
    const expected = original.expected;
    let outcome: PendingReport | string;
    if (typeof decision === "string") {
      assert.equal(expected, decision);
      outcome = decision;
    } else {
      assert(typeof expected !== "string");
      outcome = { ...expected, confirmed: decision };
    }
    cases.push({
      label: `${tag} receipt at revision ${revision}: ${label}`,
      input,
      expected: outcome,
    });
  }

  const pairs: PendingPairCase[] = [];
  function pair(
    label: string,
    left: Buffer,
    right: Buffer,
    relation: PendingPairReport["relation"],
    firstDifference: number | null = null,
  ) {
    const x = reports.get(left),
      y = reports.get(right);
    assert(x && y);
    pairs.push({
      label,
      input: a(histories(left, right)),
      expected: { first: x, second: y, relation, firstDifference },
    });
  }
  pair("same entries with renewed witnesses", one, refreshed, "same");
  pair("the second copy includes the missing ballot", opening, one, "first-shorter");
  pair("the first copy includes the missing ballot", one, opening, "second-shorter");
  pair("new ballot signature, same tracker", one, renewed, "fork", 7);
  pair("divergence after an exact shared ballot", two, forkAt, "fork", 8);
  pair("displacement survives reissue", displaced, reissued, "first-shorter");
  pair("credential restoration ends the mismatch", changed, raw(16), "first-shorter");
  pairs.push(
    {
      label: "second witness is damaged",
      input: a(histories(one, badWitness(two))),
      expected: "log.signature",
    },
    {
      label: "second history does not extend the saved root",
      input: b(histories(two, forkBefore)),
      expected: "log.consistency",
    },
  );
  return { pins, cases, pairs };
}
