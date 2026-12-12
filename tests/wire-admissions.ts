// Complete SVA1s assembled from the signed amended-audit and platform fixtures.
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import { witnessedPlatformFixture } from "./test_witnessed_platform.ts";
import type { WireCase } from "./wire-case.ts";

function admission(
  name: string,
  pin: string,
  code: string,
  input: Buffer,
  refusal?: string,
): WireCase {
  const test: WireCase = {
    id: "admission-" + name,
    args: ["verify-admissions", "test", pin, code],
    input,
  };
  if (refusal !== undefined) test.refusal = refusal;
  return test;
}

export function admissionsCases(): WireCase[] {
  const a = amendedFixture();
  const platform = witnessedPlatformFixture();
  const { view } = a;
  const [header, key] = item(view.ballots, 0);
  const oversizedCount = Buffer.from(a.valid);
  oversizedCount.writeUInt32BE(65, 4);
  const amended: [string, Buffer, string?][] = [
    ["amended", a.valid],
    ["stale-state", a.stale, "ballot.state"],
    ["retired-key", a.retired, "ballot.credential"],
    ["skipped-revision", a.skipped, "ballot.revision"],
    ["wrong-roll", a.wrongRoll, "amend.credential"],
    ["missing-replacement", frameAdmissions({ ...view, replacements: [] }), "row.missing"],
    [
      "duplicate-replacement",
      frameAdmissions({
        ...view,
        replacements: [...view.replacements, ...view.replacements],
      }),
      "encoding.shape",
    ],
    [
      "reversed-amendment-bodies",
      frameAdmissions({
        ...view,
        rules: { ...view.rules, changes: view.rules.changes.toReversed() },
      }),
      "row.body-digest",
    ],
    [
      "substituted-part",
      frameAdmissions({
        ...view,
        ballots: view.ballots.with(0, [header, key, item(view.ballots, 1)[2]]),
      }),
      "ballot.part",
    ],
    ["registration-limit", oversizedCount, "limits.exceeded"],
  ];
  const pin = platform.pin.toString("hex");
  const code = platform.code.toString("hex");
  return [
    ...amended.map(([name, input, refusal]) => admission(name, a.pin, a.election, input, refusal)),
    admission("wrong-election", a.pin, a.pin, a.valid, "lock.code"),
    admission("platform", pin, code, platform.good),
    admission("platform-wrong-tracker", pin, code, platform.bad, "credential.webauthn"),
  ];
}
