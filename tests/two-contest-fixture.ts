// Generate a fresh ceremony without exporting any private keys. The default
// three-person roll has no votes. The handoff case adds signed requests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import type { AuthoritySigner } from "../remote/format2/authorities.ts";
import type { Guardians, Operators } from "../remote/format2/operator.ts";
import {
  frame,
  operatorBytes,
  setupReport,
  verifyHead,
  type Pins,
} from "../remote/format2/recording.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { freshCheckpoints } from "./fresh-recording.ts";
import { item } from "./helpers.ts";
import { encode } from "./reference/cbor.ts";

interface TestElection {
  votingKeyDigest: string;
  canvassKeyDigest: string;
  submissions?: {
    original: Buffer;
    amendment: Buffer;
    credential: Buffer;
    east: Buffer;
    replacement: Buffer;
  };
  pins: Pins;
  history: Buffer;
  operators: Operators;
  guardians: Guardians;
}

export function twoContestFixture(canvassKey?: AuthoritySigner): Promise<TestElection> {
  return contestFixture(undefined, canvassKey);
}

export async function contestFixture(
  count: number | "districts" | "scheduled-districts" | undefined,
  canvassKey?: AuthoritySigner,
  log: ReturnType<typeof freshCheckpoints> = freshCheckpoints(
    "log.example/lock",
    "witness.example/review",
  ),
): Promise<TestElection> {
  if (typeof count === "number")
    assert(
      Number.isInteger(count) && count >= 1 && count <= 256,
      "expected 1 through 256 contests",
    );
  const ids =
    typeof count !== "number"
      ? ["city", "library"]
      : Array.from({ length: count }, (_, i) => `measure-${i + 1}`);
  const districts = count === "districts" || count === "scheduled-districts";
  const args = districts
    ? [count === "scheduled-districts" ? "--scheduled-districts" : "--handoff-districts"]
    : count === undefined
      ? ["--two-contest"]
      : ["--many-contest", String(count)];
  const voting = createTestSigner("record");
  const canvass = canvassKey ?? createTestSigner("record");
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", ...args], {
      input: Buffer.concat([log.intakeKey, log.witnessKey, voting.publicKey, canvass.publicKey]),
      encoding: "utf8",
    }),
  );
  assert.equal(fields.length, districts ? 38 : 25);
  const get = (i: number) => item(fields, i);
  const pins = { definition: get(0).toString("hex"), election: get(1).toString("hex") };
  const history = frameAdmissions({
    rules: {
      locked: get(2),
      head: get(3),
      lock: get(4),
      note: Buffer.from(await log.witness(get(5))),
      entries: fields.slice(6, 13),
      ceremony: fields.slice(13, 19),
      prior: [],
      changes: [],
    },
    leaves: [
      [get(19), get(20)],
      [get(21), get(22)],
      [get(23), get(24)],
    ],
    ballots: [],
    replacements: [],
  });
  assert.equal((await verifyHead(pins, history)).size, 7);
  function signer(role: "voting" | "canvass" | "count") {
    const key = role === "voting" ? voting : canvass;
    return async (statement: Buffer) => {
      const input = frame(statement);
      const prepared = await setupReport(pins, "prepare-record", input);
      assert.equal(prepared["role"], role);
      const message = operatorBytes(prepared["message"], 1048576);
      const sig = await key.sign(
        role === "count" ? "count-row" : "close-row",
        message,
        pins.election,
      );
      const row = await setupReport(pins, "attach-record", Buffer.concat([input, frame(sig)]));
      return {
        entry: operatorBytes(row["entry"], 65535),
        body: operatorBytes(row["body"], 1048576),
      };
    };
  }
  function submission(start: number, credential: Buffer, parts: number) {
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(get(start)),
      frame(get(start + 1)),
      frame(credential),
      Buffer.from([0, 0, 0, parts]),
      ...Array.from({ length: parts }, (_, i) => frame(get(start + 2 + i))),
    ]);
  }
  return {
    ...(districts
      ? {
          submissions: {
            original: submission(25, get(20), 2),
            amendment: get(29),
            credential: get(30),
            east: submission(31, get(24), 1),
            replacement: submission(34, get(30), 2),
          },
        }
      : {}),
    pins,
    history,
    votingKeyDigest: hash("sha256", voting.publicKey),
    canvassKeyDigest: hash("sha256", canvass.publicKey),
    operators: {
      voting: signer("voting"),
      canvass: signer("canvass"),
      count: signer("count"),
      witness: log.witness,
    },
    guardians(request) {
      assert.equal(request.counted, 0);
      assert.deepEqual(
        request.contests,
        ids.map((id) => ({ id, groups: [] })),
      );
      const packet = encode(
        { depth: 16, size: 1 << 20 },
        ids.map((id) => [id, []]),
      );
      assert(packet.ok);
      return Buffer.from(packet.bytes);
    },
  };
}
