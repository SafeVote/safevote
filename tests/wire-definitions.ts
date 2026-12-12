// Reassemble the witnessed alternatives in tests/fixtures/definition-amend.txt.
import { definitionFixture, frameDefinition } from "./definition-fixture.ts";
import type { WireCase } from "./wire-case.ts";

export function definitionCases(): WireCase[] {
  const { pin, election, raw, view, valid, stale } = definitionFixture();
  const args = ["verify-definition", "test", pin, election];
  const cases: WireCase[] = [{ id: "definition-amended", args, input: valid }];
  const prefix = view.entries.slice(0, 7);
  for (const [id, entry, note, definition, refusal] of [
    ["definition-amend-signature", 9, 47, 3, "amend.signature"],
    ["definition-amend-chain", 13, 49, 3, "amend.chain"],
    ["definition-amend-field", 17, 51, 19, "amend.field"],
  ] as const) {
    const input = frameDefinition({
      ...view,
      note: raw(note),
      entries: [...prefix, raw(entry)],
      changes: [[raw(entry + 1), raw(definition)]],
    });
    cases.push({ id, args, input, refusal });
  }
  cases.push(
    {
      id: "definition-amend-contests",
      args,
      input: frameDefinition({
        ...view,
        note: raw(52),
        entries: [...prefix, raw(5), raw(20)],
        changes: [
          [raw(6), raw(3)],
          [raw(21), raw(4)],
        ],
      }),
      refusal: "amend.contests",
    },
    { id: "definition-stale-ballot", args, input: stale, refusal: "ballot.state" },
    {
      id: "definition-checkpoint-root",
      args,
      input: frameDefinition({ ...view, note: raw(55) }),
      refusal: "log.root",
    },
    {
      id: "definition-missing-amendment",
      args,
      input: frameDefinition({ ...view, changes: view.changes.slice(0, 1) }),
      refusal: "row.missing",
    },
    {
      id: "definition-substituted-pin",
      args: ["verify-definition", "test", election, election],
      input: valid,
      refusal: "row.body-digest",
    },
    {
      id: "definition-substituted-election",
      args: ["verify-definition", "test", pin, pin],
      input: valid,
      refusal: "lock.code",
    },
  );
  return cases;
}
