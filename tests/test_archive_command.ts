// Recover from the signed public record and a separately retained summary.
// No poll database, prefix store, signers or connection settings are present.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tallyFixture } from "./tally-fixture.ts";

const { pin, election, valid, empty } = tallyFixture();
// Known answer for tally.txt. The independent tree hash of entries 9..19
// and the SVT1 digest are derived in test_poll_archive.ts.
const approved =
  '["safevote-poll-1","01f4b6ca07c76ce93f074aa15e42d68927f486e846af4ed5aa9c3322c8a4b7a4","0fb4e7abf8721d27a34d301dcc5c31c038eebb72164adb4deb774ee68c93b29b",11,"7b1f315f6e0ab1ae0e0568fa9059613ba9939eebb9bf60e13c66e24911f64fe7","10c047b7b47a85436fb3af9dceec35a815172cb0618f4bdab8b0acee8cc492c5"]\n';
const command = join(import.meta.dirname, "..", "scripts", "poll-archive.ts");
const cwd = mkdtempSync(join(tmpdir(), "sv-archive-"));
const summary = "approved summary.txt";
const record = "signed record.svt";

function recover(...args: string[]) {
  const reply = spawnSync(process.execPath, [command, "recover", ...args], {
    cwd,
    env: {},
    timeout: 30000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.ifError(reply.error);
  return reply;
}
function refuse(...args: string[]) {
  const result = recover(...args);
  assert.equal(result.status, 1, args.join(" "));
  assert.equal(result.stdout.length, 0, args.join(" "));
}

try {
  writeFileSync(join(cwd, summary), approved);
  writeFileSync(join(cwd, record), valid);
  const result = recover(pin, election, summary, record);
  assert.equal(result.status, 0, result.stderr.toString());
  assert(result.stdout.equals(valid));
  assert.deepEqual(readdirSync(cwd).toSorted(), [summary, record]);

  refuse(pin, election, summary);
  refuse(pin, election, summary, record, "extra");
  refuse(election, election, summary, record);
  refuse(pin, pin, summary, record);
  for (const [name, limit] of [
    [summary, 512],
    [record, 16 * 1024 * 1024],
  ] as const) {
    const invalid = (path: string) =>
      name === summary ? refuse(pin, election, path, record) : refuse(pin, election, summary, path);
    invalid("missing");
    invalid(".");
    symlinkSync(name, join(cwd, name + ".link"));
    invalid(name + ".link");
    const large = name + ".large";
    writeFileSync(join(cwd, large), "");
    truncateSync(join(cwd, large), limit + 1);
    invalid(large);
  }

  // The digest still matches the file, but the voting boundary is wrong.
  for (const bad of ["{", approved.trimEnd(), approved.replace(",11,", ",10,")]) {
    writeFileSync(join(cwd, summary), bad);
    refuse(pin, election, summary, record);
  }
  writeFileSync(join(cwd, summary), approved);
  writeFileSync(join(cwd, record), empty);
  refuse(pin, election, summary, record);
  console.log(
    "Standalone archive recovery returned only the exact approved tally without a database.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
