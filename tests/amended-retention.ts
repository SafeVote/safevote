// Run after the supervised recorder has closed all its handles. The host
// and archive keep independent files. Only test subprocesses substitute time.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retentionReport, type Head, type Pins } from "../remote/format2/recording.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";
import { itemsOf, parse } from "./helpers.ts";

export async function checkAmendedRetention(
  folder: string,
  pins: Pins,
  head: Head,
  tally: Buffer,
): Promise<void> {
  const custodian = mkdtempSync(join(tmpdir(), "sv-amended-archive-"));
  try {
    const officeFile = join(folder, "official.svx");
    const archiveFile = join(custodian, "kept.svx");
    const approvalFile = join(custodian, "summary.txt");
    writeFileSync(officeFile, tally, { flag: "wx" });
    const command = (
      action: string,
      evidence: string,
      packet: string,
      second: number,
      ok = true,
    ) => {
      // An isolated test preload controls Date.now only in this process. The
      // installed command has no option for choosing an observation time.
      const clock = "data:text/javascript,Date.now=()=>" + second * 1000;
      const run = spawnSync(
        process.execPath,
        [
          "--import",
          clock,
          join(import.meta.dirname, "../scripts/poll-archive.ts"),
          action,
          pins.definition,
          pins.election,
          evidence,
          packet,
        ],
        { cwd: custodian, maxBuffer: 17 << 20, timeout: 120000 },
      );
      assert.ifError(run.error);
      assert.equal(run.status, ok ? 0 : 1, run.stderr.toString());
      if (!ok) assert.equal(run.stdout.length, 0);
      return run.stdout;
    };
    const approval = command("summarize", join(folder, "prefix.sqlite"), officeFile, 250);
    assert.deepEqual(parse(approval.toString()), [
      "safevote-poll-1",
      pins.definition,
      pins.election,
      head.size,
      head.root,
      hash("sha256", tally),
    ]);
    writeFileSync(approvalFile, approval, { flag: "wx" });
    // Retain the verified bytes separately before checking public delivery.
    writeFileSync(archiveFile, command("recover", approvalFile, officeFile, 250), { flag: "wx" });
    for (const second of [200, 249]) {
      await assert.rejects(retentionReport(pins, head, tally, second), { message: "still-open" });
      command("serve", approvalFile, officeFile, second, false);
    }
    for (const [second, phase] of [
      [250, "public"],
      [300, "public"],
      [301, "archive"],
      [400, "archive"],
      [401, "review"],
    ] as const) {
      const status = command("retention", approvalFile, officeFile, second);
      assert.deepEqual(parse(status.toString()), {
        observed: second,
        phase,
        publicUntil: 300,
        archiveUntil: 400,
      });
      const copy = command("serve", approvalFile, officeFile, second, phase === "public");
      if (phase === "public") assert.deepEqual(copy, tally);
      else assert.deepEqual(command("recover", approvalFile, archiveFile, second), tally);
    }
    // Keep the scope and head of the genuine summary, substituting only
    // the approved digest. Neither command may release the archive.
    const wrongApproval = join(custodian, "other-summary.txt");
    const fields = itemsOf(parse(approval.toString()));
    writeFileSync(wrongApproval, JSON.stringify(fields.with(5, "00".repeat(32))) + "\n", {
      flag: "wx",
    });
    command("serve", wrongApproval, archiveFile, 300, false);
    command("recover", wrongApproval, archiveFile, 401, false);
    assert.deepEqual(command("serve", approvalFile, archiveFile, 300), tally);
    rmSync(officeFile);
    assert.deepEqual(command("recover", approvalFile, archiveFile, 401), tally);
    assert.deepEqual(readFileSync(approvalFile), approval);
    // A matching local digest cannot replace authentication of the count rows.
    const damaged = Buffer.from(tally);
    damaged[damaged.length - 1] = damaged.readUInt8(damaged.length - 1) ^ 1;
    await assert.rejects(retentionReport(pins, head, damaged, 300), { message: "row.body-digest" });
    await assert.rejects(retentionReport(pins, { ...head, size: head.size + 1 }, tally, 300), {
      message: "stale-head",
    });
    const other = mixedAmendedFixture();
    await assert.rejects(
      retentionReport({ definition: other.pin, election: other.election }, head, other.valid, 300),
      { message: "class.unsupported" },
    );
  } finally {
    rmSync(custodian, { recursive: true, force: true });
  }
}
