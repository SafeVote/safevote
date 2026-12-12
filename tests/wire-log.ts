// The two SVD1 cuts are independently witnessed. Only the later cut includes
// the signed ballot. The SVH1 views also retain a signed divergent extension.
import { frame } from "../remote/format2/recording.ts";
import { definitionFixture, frameDefinition } from "./definition-fixture.ts";
import { viewFixture } from "./recorded-fixture.ts";
import { printNote, readNote } from "./reference/log.ts";
import type { WireCase } from "./wire-case.ts";

export function logCases(): WireCase[] {
  const { election, pin, recorded, view, raw, ballotFrame } = definitionFixture();
  const ballotArgs = ["verify-amended-ballot", "test", pin, election];
  const before = frameDefinition({ ...view, note: raw(55), entries: view.entries.slice(0, -1) });
  const checkpoint = readNote(view.note);
  const intakeOnly = printNote({ ...checkpoint, lines: checkpoint.lines.slice(0, 1) });
  const unwitnessed = frameDefinition({ ...view, note: Buffer.from(intakeOnly) });
  const v = viewFixture();
  const args = ["verify-extension", "test", v.pin, v.election];
  return [
    { id: "log-recorded-ballot", args: ballotArgs, input: recorded },
    {
      id: "log-ballot-before-inclusion",
      args: ballotArgs,
      input: ballotFrame(before, raw(38), raw(39)),
      refusal: "log.inclusion",
    },
    {
      id: "log-checkpoint-without-witness",
      args: ballotArgs,
      input: ballotFrame(unwitnessed, raw(38), raw(39)),
      refusal: "log.cosignature",
    },
    { id: "log-signed-extension", args, input: Buffer.concat([frame(v.old), v.later]) },
    {
      id: "log-divergent-extensions",
      args,
      input: Buffer.concat([frame(v.later), v.fork]),
      refusal: "log.consistency",
    },
  ];
}
