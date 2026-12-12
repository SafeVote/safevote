// Offline replay of the published Jacqueline narration through the adoption command.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { lengthOf, spoken } from "../video/engine/schedule.ts";
import { film } from "../video/storyboard.ts";

const schedule = film.shots.map(({ id, seconds, voice }) => [
  id,
  seconds,
  voice.map(({ at, say }) => [at, say]),
]);
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
assert.equal(
  sha(JSON.stringify(schedule)),
  "6d3a0773c7128d42c7a885796954d031457d5c53ea4ff6aedd1fcac16e70f801",
  "Shot lengths, narration starts or words differ from 988f6b5c",
);
const lines = spoken(film);
assert.equal(lines.length, 25);
assert.equal(lengthOf(film), 99.3);
const filenames = lines.map((line) => line.name + ".mp3").toSorted();

const scratch = mkdtempSync(join(tmpdir(), "safevote-narration-"));
try {
  for (const file of [
    "package.json",
    "video/storyboard.ts",
    "video/site.ts",
    "video/sound.ts",
    "video/engine",
    "video/audio/voice",
  ])
    cpSync(file, join(scratch, file), { recursive: true });
  symlinkSync(resolve("node_modules"), join(scratch, "node_modules"), "junction");
  const clips = () =>
    filenames.map((name) => sha(readFileSync(join(scratch, "video/audio", name))));
  const original = clips();
  const sound = (...args: string[]) =>
    execFileSync(process.execPath, ["video/sound.ts", ...args], {
      cwd: scratch,
      encoding: "utf8",
      env: { ...process.env, RUNWAYML_API_SECRET: "" },
    });
  const adopted = sound("--adopt");
  assert.match(adopted, /Recorded 25 files/);
  assert.match(adopted, /Every line fits its slot\./);
  const manifest = join(scratch, "video/audio/made.json");
  const adoptedManifest = readFileSync(manifest, "utf8");
  const recorded: unknown = JSON.parse(adoptedManifest);
  assert(recorded !== null && typeof recorded === "object");
  assert.deepEqual(Object.keys(recorded).toSorted(), filenames);

  assert.match(sound("--voice", "--dry"), /0 files to make:/);
  const planned = sound("--voice", "--force", "--dry")
    .split("\n")
    .filter((line) => line.startsWith("Would make "));
  assert.deepEqual(
    planned,
    lines.map((line) => `Would make ${line.name}: ${line.text}`),
  );
  assert.deepEqual(readFileSync(manifest, "utf8"), adoptedManifest);
  assert.deepEqual(clips(), original);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log("Rehearsed Jacqueline narration adoption and dry runs for all 25 timed lines.");
