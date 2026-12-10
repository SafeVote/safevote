// Synthetic only. No exported fixture contains a private key. These callbacks
// keep test keys in this process and sign in one prescribed context each.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { readCheckpoint } from "./reference/log.ts";
import { generateTestKey, signCheckpoint, testPublicKey } from "../remote/format2/checkpoint.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import type { fixtureKey } from "./sig/composite.ts";

export interface FreshVoter {
  handle: Buffer;
  credential: Buffer;
  sign(signingInput: Uint8Array): Buffer;
}

export interface FreshRecording {
  pin: Buffer;
  code: Buffer;
  evidence: Buffer;
  primary: FreshVoter;
  second: FreshVoter;
  /** Issuer and reviewer signed a void-earlier change. Lean still needs to admit it. */
  reissue: Buffer;
  replacement: FreshVoter;
  tally(history: Buffer): Promise<{
    closed: Buffer;
    packet: Buffer;
    wrongTotal: Buffer;
    substituted: Buffer;
    substitutedClosed: Buffer;
    withCounts: Buffer;
    changedNote: Buffer;
    counted: number;
    canvassRoot: string;
  }>;
  witness(checkpoint: Buffer): Promise<Uint8Array>;
}

export function freshVoter(
  handle: Uint8Array,
  credential: Uint8Array,
  owner: ReturnType<typeof fixtureKey>,
): FreshVoter {
  return {
    handle: Buffer.from(handle),
    credential: Buffer.from(credential),
    sign: (input) =>
      Buffer.from(owner.sign(input, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig),
  };
}

export function freshCheckpoints(
  origin: string,
  name: string,
): {
  intakeKey: Uint8Array;
  witnessKey: Uint8Array;
  witness: FreshRecording["witness"];
} {
  const intake = generateTestKey();
  const witness = generateTestKey();
  return {
    intakeKey: testPublicKey(intake),
    witnessKey: testPublicKey(witness),
    witness(text) {
      // Same synthetic clock as the independent view generator.
      const time = 1800000000 + readCheckpoint(text).size;
      return signCheckpoint({
        mode: "test",
        origin,
        text,
        intake: { key: intake, signedAt: time },
        witnesses: [{ name, key: witness, signedAt: time + 1 }],
      });
    },
  };
}

/** Repackage this rehearsal's exact saved bytes. Lean checks the signed
 * prefix first. Only the empty and three-ballot rehearsal shapes are supported. */
export async function freshHistory(pins: Pins, history: Buffer): Promise<AdmissionsView> {
  assert(history.length <= 16 * 1024 * 1024);
  const saved = Buffer.from(history);
  const head = await verifyHead(pins, saved);
  const empty = head.size === 7;
  assert(empty || head.size === 11);
  let offset = 0;
  function word() {
    const value = saved.readUInt32BE(offset);
    offset += 4;
    return value;
  }
  function frame() {
    const length = word();
    const start = offset;
    offset += length;
    assert(offset <= saved.length);
    return saved.subarray(start, offset);
  }
  // Three roll leaves, optionally one reissue and three single-part ballots.
  assert.deepEqual([word(), word(), word(), word()], [0x53564131, 3, empty ? 0 : 1, empty ? 0 : 3]);
  const length = word();
  const end = offset + length;
  assert.deepEqual([word(), word(), word(), word(), word()], [0x53564431, 0, head.size, 6, 0]);
  const rules = {
    locked: frame(),
    head: frame(),
    lock: frame(),
    note: frame(),
    prior: [],
    entries: Array.from({ length: head.size }, frame),
    ceremony: Array.from({ length: 6 }, frame),
    changes: [],
  };
  assert.equal(offset, end);
  const view: AdmissionsView = {
    rules,
    leaves: Array.from({ length: 3 }, () => [frame(), frame()]),
    replacements: empty ? [] : [[word(), frame(), frame()]],
    ballots: Array.from({ length: empty ? 0 : 3 }, () => {
      const header = frame(),
        key = frame();
      assert.equal(word(), 1);
      return [header, key, [frame()]];
    }),
  };
  assert.equal(offset, saved.length);
  assert(frameAdmissions(view).equals(saved));
  return view;
}

function sumCommand(command: string, pins: Pins, input: Buffer) {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    [command, "test", pins.definition, pins.election],
    input,
    2 * 1024 * 1024,
  );
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stdout.toString());
  return fieldsOf(parse(child.stdout.toString()));
}

/** This test election has one contest. Only Lean chooses the contributions,
 * derives the tally and creates the unsigned count statement. */
export function prepareCount(
  pins: Pins,
  closed: Buffer,
): {
  statement: Buffer;
  counted: number;
  canvassRoot: string;
  checkShares: (shares: Uint8Array) => void;
} {
  const result = sumCommand("rehearse-sum", pins, closed);
  const { statements, counted, canvassRoot } = result;
  assert(typeof counted === "number" && Number.isSafeInteger(counted) && counted >= 0);
  assert(typeof canvassRoot === "string" && /^[0-9a-f]{64}$/.test(canvassRoot));
  const list = itemsOf(statements);
  assert.equal(list.length, 1);
  const encoded = textOf(item(list, 0));
  const statement = Buffer.from(encoded, "base64");
  assert(statement.length > 0 && statement.toString("base64") === encoded);

  // The public two-step path must commit to the very same closed history.
  const prepared = sumCommand("prepare-sum", pins, closed);
  assert.equal(prepared["counted"], counted);
  assert.equal(prepared["canvassRoot"], canvassRoot);
  const contests = itemsOf(prepared["contests"]);
  assert.equal(contests.length, 1);
  const contest = fieldsOf(item(contests, 0));
  assert.equal(contest["id"], "city");
  const groups = itemsOf(contest["groups"]);
  assert.equal(groups.length, counted === 0 ? 0 : 1);
  for (const raw of groups) {
    const group = fieldsOf(raw);
    assert.equal(group["ballots"], counted);
    const columns = itemsOf(group["columns"]);
    assert.equal(columns.length, 2);
    for (const pair of columns) {
      const points = itemsOf(pair);
      assert.equal(points.length, 2);
      for (const point of points) assert.match(textOf(point), /^[a-f0-9]{1024}$/);
    }
  }
  return {
    statement,
    counted,
    canvassRoot,
    checkShares(shares) {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(closed.length);
      assert.deepEqual(
        sumCommand("finish-sum", pins, Buffer.concat([length, closed, shares])),
        result,
      );
    },
  };
}

export function checkEmptyTally(pins: Pins, packet: Buffer): void {
  const report = sumCommand("verify-tally", pins, packet);
  assert.equal(report["size"], 10);
  assert.equal(report["counted"], 0);
  assert.deepEqual(report["contests"], [{ id: "city", unknown: [], groups: [] }]);
}
