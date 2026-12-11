// After make poll-cli: node tests/measure-reissue.ts BEFORE AFTER
// Use only witnessed, adjacent SVA1 packets from the checked-in fixtures.
import assert from "node:assert/strict";
import {
  frame,
  proposeReissue,
  verifiedWindowHead,
  type Pins,
} from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { reissuePractice } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { measureAppend, type AppendCase } from "./measure-append.ts";
import { readNote } from "./reference/log.ts";

// Each successor contains exactly one replacement. Extract its signed
// amendment, credential and checkpoint without constructing a new record.
async function signedCase(pins: Pins, prior: Buffer, next: Buffer) {
  const previous = await verifiedWindowHead(pins, prior);
  const windowHead = await verifiedWindowHead(pins, next);
  const leaves = next.readUInt32BE(4);
  assert.equal(next.readUInt32BE(8), 1);
  const ballots = next.readUInt32BE(12);
  const amendments = next.readUInt32BE(36); // SVD1 within the first SVA1 frame.
  let at = 40; // After the SVD1 marker and its four counts.
  function field() {
    const n = next.readUInt32BE(at);
    at += 4 + n;
    assert(at <= next.length);
    return next.subarray(at - n, at);
  }
  // Locked definition, roll head, lock body, witnessed note.
  for (let i = 0; i < 3; i++) field();
  const note = field();
  at = 20 + next.readUInt32BE(16);
  for (let i = 0; i < 2 * leaves; i++) field();
  const index = next.readUInt32BE(at);
  at += 4;
  const body = field(),
    credential = field();
  const { checkpoint, ...candidate } = await proposeReissue(pins, prior, body, credential);
  assert(previous.size === index && previous.root === candidate.root);
  assert(index === candidate.position && windowHead.size === index + 1);
  assert.equal(candidate.effect, "void-earlier");
  assert(checkpoint.equals(readNote(note).text));
  const proposal = {
    input: Buffer.concat([frame(prior), frame(body), frame(credential)]),
    expected: {
      check: "reissue-candidate",
      ...candidate,
      checkpoint: checkpoint.toString("base64"),
    },
  };
  const expected = {
    check: "reissued",
    ...candidate,
    root: windowHead.root,
    windowHead,
    history: next.toString("base64"),
  };
  return {
    pins,
    ballots,
    amendments,
    expected,
    proposal,
    input: Buffer.concat([proposal.input, note]),
  };
}

export async function reissueRequests(): Promise<AppendCase[]> {
  const short = reissuePractice();
  const longer = amendedFixture();
  return [
    await signedCase(
      { definition: short.pin.toString("hex"), election: short.code.toString("hex") },
      short.evidence,
      short.nextEvidence,
    ),
    await signedCase(
      { definition: longer.pin, election: longer.election },
      item(longer.prefixes, 3),
      item(longer.prefixes, 4),
    ),
  ];
}

if (import.meta.main) await measureAppend("reissue", reissueRequests);
