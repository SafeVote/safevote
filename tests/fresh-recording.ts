// Synthetic only. No exported fixture contains a private key. These callbacks
// keep test keys in this process and sign in one prescribed context each.
import assert from "node:assert/strict";
import { readCheckpoint } from "../engine/log.ts";
import { generateTestKey, signCheckpoint, testPublicKey } from "../remote/format2/checkpoint.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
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
  tally(history: Buffer): Promise<Buffer>;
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
 * prefix first. This fixture has one fixed shape, no general SVA1 parser. */
export async function freshHistory(pins: Pins, history: Buffer): Promise<AdmissionsView> {
  assert(history.length <= 16 * 1024 * 1024);
  const saved = Buffer.from(history);
  const head = await verifyHead(pins, saved);
  assert.equal(head.size, 11);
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
  // Fixed counts: three roll leaves, one reissue, three single-part ballots.
  assert.deepEqual([word(), word(), word(), word()], [0x53564131, 3, 1, 3]);
  const length = word();
  const end = offset + length;
  assert.deepEqual([word(), word(), word(), word(), word()], [0x53564431, 0, 11, 6, 0]);
  const rules = {
    locked: frame(),
    head: frame(),
    lock: frame(),
    note: frame(),
    prior: [],
    entries: Array.from({ length: 11 }, frame),
    ceremony: Array.from({ length: 6 }, frame),
    changes: [],
  };
  assert.equal(offset, end);
  const view: AdmissionsView = {
    rules,
    leaves: Array.from({ length: 3 }, () => [frame(), frame()]),
    replacements: [[word(), frame(), frame()]],
    ballots: Array.from({ length: 3 }, () => {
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
