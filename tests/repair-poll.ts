// A scheduled, two-district poll for exercising release repair against real signed admissions.
import assert from "node:assert/strict";
import { join } from "node:path";
import { verifyReceiptLookup, verifyTally } from "../clients/typescript/safevote.ts";
import { createCheckpointSigner, signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { propose, verifiedWindow, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { electionService, type ElectionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { fieldsOf, parse } from "./helpers.ts";
import type { RepairRoleBinding } from "./repair-roles.ts";
import { contestFixture } from "./two-contest-fixture.ts";

export interface RepairPoll {
  readonly pins: Pins;
  readonly roles: RepairRoleBinding;
  readonly opening: Buffer;
  readonly first: Buffer;
  readonly second: Buffer;
  readonly primaryPath: string;
  readonly retainedPath: string;
  now(): number;
  advance(seconds: number): void;
  open(): Promise<ElectionService>;
  stop(): Promise<void>;
  signed(): number;
  finish(service: ElectionService): Promise<void>;
}

export async function repairPoll(folder: string): Promise<RepairPoll> {
  const intake = createCheckpointSigner();
  const witness = createCheckpointSigner();
  let seconds = 99;
  let issued = 0;
  const { pins, history, submissions, operators, rollPin } = await contestFixture(
    "scheduled-districts",
    undefined,
    {
      intakeKey: intake.publicKey,
      witnessKey: witness.publicKey,
      async witness(text) {
        const note = await signWithCheckpointPorts({
          mode: "test",
          origin: "log.example/lock",
          text,
          intake: { signer: intake, signedAt: seconds },
          witnesses: [{ name: "witness.example/review", signer: witness, signedAt: seconds }],
        });
        issued++;
        return note;
      },
    },
  );
  assert(submissions);
  assert.deepEqual(await verifiedWindow(pins, history), { opens: 100, closes: 200 });
  const first = submissions.original;
  const second = submissions.east;
  const primaryPath = join(folder, "primary.sqlite");
  const retainedPath = join(folder, "retained.sqlite");
  const now = () => seconds;
  const initialNotes = issued;
  let initial: Buffer | undefined = history;
  let close: (() => void) | undefined;
  return {
    pins,
    roles: { roll: rollPin, body: submissions.amendment, credential: submissions.credential },
    opening: Buffer.from(history),
    first,
    second,
    primaryPath,
    retainedPath,
    now,
    signed: () => issued - initialNotes,
    advance(next) {
      assert(Number.isSafeInteger(next) && next >= seconds);
      seconds = next;
    },
    async open() {
      assert(!close, "stop the active repair poll before reopening it");
      const prefix = await openPrefix(retainedPath, pins, initial);
      try {
        const store = withRetention(
          await openRecordingStore(primaryPath, pins, initial, now),
          pins,
          prefix,
        );
        initial = undefined;
        close = () => {
          try {
            store.close();
          } finally {
            prefix.close();
          }
        };
        return electionService(store, async (checkpoint) => operators.witness(checkpoint));
      } catch (error) {
        prefix.close();
        throw error;
      }
    },
    stop() {
      close?.();
      close = undefined;
      return Promise.resolve();
    },
    async finish(service) {
      const { tally } = await service.operator.finish(
        await service.voter.head(),
        operators,
        "rehearsal",
      );
      const args = [
        ".lake/build/bin/safevote",
        "test",
        Buffer.from(pins.definition, "hex"),
        Buffer.from(pins.election, "hex"),
      ] as const;
      const report = fieldsOf(parse(Buffer.from(verifyTally(...args, tally)).toString("utf8")));
      assert.equal(report["counted"], 2);
      for (const submission of [first, second]) {
        const { tracker, revision } = await propose(pins, history, submission);
        const bytes = await verifyReceiptLookup(
          ...args,
          receiptEvidence(tally, { tracker, revision }),
        );
        assert.deepEqual(fieldsOf(parse(Buffer.from(bytes).toString("utf8"))), {
          status: "counted",
          size: report["size"],
          root: report["root"],
          unchecked: [],
        });
      }
    },
  };
}
