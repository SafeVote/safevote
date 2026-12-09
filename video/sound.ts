/* Generates the film's narration and music with Runway's API, from the storyboard.

   node video/sound.ts [--voice] [--music] [--force] [--dry] [--adopt] [--audition NAME,...]

   Each line of narration becomes video/audio/voice/<shot>.<n>.mp3 and the music becomes
   video/audio/music.mp3, the names the preview and the renderer already play. Only what
   changed in the storyboard since the last run is made again. A line or a piece of music
   you recorded yourself is left alone. With neither --voice nor --music, both are made.

   --dry       says what would be made and what it is, and sends nothing.
   --force     makes everything again, for a new take of the same words.
   --audition  reads the film's first two lines in each named voice into build/video/voices/.
   --adopt     records the sound files already in place as made from the storyboard as it is
               now, and sends nothing. For sound that came from Runway by another route, such
               as its connector: later runs then replace a file only when its line changes.

   A generated line ends with a pause, and sometimes with a stray sound after it. Every
   narration file this script makes or adopts is ended a tenth of a second after its last
   word, so that a file is as long as what is said in it.

   The API key is RUNWAYML_API_SECRET, from the environment or from .env at the top of the
   repository. The narration and the music brief are all that is sent. RUNWAYML_BASE_URL
   points the script at another server, which is how it is tried out without spending. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { lengthOf, type Spoken, spoken } from "./engine/schedule.ts";
import { audio, here, lasts, out, soundFiles } from "./site.ts";
import { film } from "./storyboard.ts";

const { values: asked } = parseArgs({
  options: {
    voice: { type: "boolean", default: false },
    music: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    dry: { type: "boolean", default: false },
    adopt: { type: "boolean", default: false },
    audition: { type: "string" },
  },
});

const api = process.env["RUNWAYML_BASE_URL"] ?? "https://api.dev.runwayml.com";
const version = "2024-11-06";
const made = join(audio, "made.json");

/** The fields of a JSON object, or none if the value is not one. */
const fields = (value: unknown): Map<string, unknown> =>
  new Map<string, unknown>(
    typeof value === "object" && value !== null ? Object.entries(value) : [],
  );

let secret: string | undefined;
function key(): string {
  if (secret !== undefined) return secret;
  const env = resolve(here, "../.env");
  if (process.env["RUNWAYML_API_SECRET"] === undefined && existsSync(env)) process.loadEnvFile(env);
  const found = process.env["RUNWAYML_API_SECRET"];
  assert(
    found !== undefined && found !== "",
    "Set RUNWAYML_API_SECRET to a Runway API key, in the environment or in .env",
  );
  return (secret = found);
}

/** Asks Runway's API and returns its JSON answer. A body makes the request a POST. */
async function ask(path: string, body?: unknown): Promise<Map<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    const headers = { Authorization: `Bearer ${key()}`, "X-Runway-Version": version };
    const response =
      body === undefined
        ? await fetch(api + path, { headers })
        : await fetch(api + path, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
    const text = await response.text();
    if (response.status === 429 && attempt < 5) {
      await sleep(10_000);
      continue;
    }
    assert(response.ok, `Runway answered ${response.status} to ${path}: ${text.slice(0, 400)}`);
    const parsed: unknown = JSON.parse(text);
    return fields(parsed);
  }
}

let spent = 0;

/** Starts a generation, waits for it and returns the sound with the ending its file needs. */
async function generate(path: string, body: unknown): Promise<{ bytes: Buffer; ending: string }> {
  const id = (await ask(path, body)).get("id");
  assert(typeof id === "string", `Runway started no task for ${path}`);
  for (const started = Date.now(); ;) {
    await sleep(5000);
    const task = await ask(`/v1/tasks/${id}`);
    const status = task.get("status");
    if (status === "SUCCEEDED") {
      const credits = fields(task.get("cost")).get("credits");
      if (typeof credits === "number") spent += credits;
      const output = task.get("output");
      const url: unknown = Array.isArray(output) ? output[0] : undefined;
      assert(typeof url === "string", `Runway task ${id} succeeded with no output`);
      const response = await fetch(url);
      assert(response.ok, `Could not download the output of Runway task ${id}`);
      const type = response.headers.get("content-type") ?? "";
      const named = extname(new URL(url).pathname).toLowerCase();
      const ending = /wav/.test(type)
        ? ".wav"
        : /ogg|opus/.test(type)
          ? ".ogg"
          : /flac/.test(type)
            ? ".flac"
            : /mpeg|mp3/.test(type) || named === ""
              ? ".mp3"
              : named;
      return { bytes: Buffer.from(await response.arrayBuffer()), ending };
    }
    const failure = task.get("failure");
    assert(
      status !== "FAILED" && status !== "CANCELLED",
      `Runway task ${id} did not finish: ${typeof failure === "string" ? failure : "no reason given"}`,
    );
    assert(Date.now() - started < 10 * 60_000, `Runway task ${id} did not finish in ten minutes`);
  }
}

const speech = (text: string, voice: string, before: string, after: string): unknown => ({
  model: "eleven_v4",
  promptText: text,
  voice: { type: "runway-preset", presetId: voice },
  languageCode: "en",
  ...(before === "" ? {} : { previousText: before }),
  ...(after === "" ? {} : { nextText: after }),
  ...(film.brief.speed === 1 ? {} : { speed: film.brief.speed }),
});

/** Music a little longer than the film, in steps of ten seconds so a small retime keeps it. */
const score = (): unknown => ({
  model: "eleven_music_v2_5",
  promptText: film.brief.music,
  duration: Math.ceil(lengthOf(film) / 10) * 10,
  instrumental: true,
});

const print = (body: unknown): string =>
  createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16);

/** The files this script made on earlier runs, each with the print of what it was made from. */
function record(): Map<string, string> {
  const found = new Map<string, string>();
  if (!existsSync(made)) return found;
  const parsed: unknown = JSON.parse(readFileSync(made, "utf8"));
  for (const [file, value] of fields(parsed))
    if (typeof value === "string" && existsSync(join(audio, file))) found.set(file, value);
  return found;
}

/* Ends a narration file a tenth of a second after its last word. That drops the pause the
   voice leaves there, so a file's length is the length of what is said, and with it the stray
   sound that sometimes follows the pause. A file that already ends so is left as it is, so
   tidying twice changes nothing. Says whether it cut. */
function tidy(file: string): boolean {
  const heard = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", file, "-af", "silencedetect=noise=-38dB:d=0.18"].concat([
      "-f",
      "null",
      "-",
    ]),
    { encoding: "utf8" },
  );
  assert(heard.status === 0, `ffmpeg could not read ${file}`);
  const starts = [...heard.stderr.matchAll(/silence_start: ([\d.]+)/g)];
  const ends = [...heard.stderr.matchAll(/silence_end: ([\d.]+)/g)];
  const start = Number(starts.at(-1)?.[1]);
  // A pause still open at the end of the file has no end reported.
  const stop = ends.length < starts.length ? Infinity : Number(ends.at(-1)?.[1]);
  if (Number.isNaN(start) || lasts(file) - stop > 0.15) return false;
  const end = start + 0.1;
  const cut = `${file}.cut${extname(file)}`;
  const trimmed = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-t", String(end)].concat([
      "-af",
      `afade=t=out:st=${end - 0.05}:d=0.05`,
      "-q:a",
      "2",
      cut,
    ]),
    { encoding: "utf8" },
  );
  assert(trimmed.status === 0, `ffmpeg could not trim ${file}: ${trimmed.stderr}`);
  renameSync(cut, file);
  console.log(`Trimmed the end of ${file}`);
  return true;
}

function save(files: ReadonlyMap<string, string>): void {
  const sorted = [...files].toSorted(([a], [b]) => a.localeCompare(b));
  writeFileSync(made, JSON.stringify(Object.fromEntries(sorted), null, 2) + "\n");
}

type Job = {
  /** The file's path below video/audio/, without its ending. */
  readonly name: string;
  readonly what: string;
  readonly path: string;
  readonly body: unknown;
};

/** Runs `work` on every item, a few at a time. */
async function each<Item>(
  items: readonly Item[],
  work: (item: Item) => Promise<void>,
): Promise<void> {
  const waiting = [...items];
  const worker = async (): Promise<void> => {
    for (let item = waiting.shift(); item !== undefined; item = waiting.shift()) await work(item);
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

const stem = (file: string): string => file.slice(0, file.length - extname(file).length);

/** Reads the film's opening in each voice, to choose one by ear. */
async function audition(names: readonly string[]): Promise<void> {
  const folder = join(out, "voices");
  mkdirSync(folder, { recursive: true });
  const [first, second] = spoken(film);
  assert(first !== undefined, "The storyboard has no narration");
  const text = [first.text, second?.text ?? ""].join(" ").trim();
  await each(names, async (name) => {
    const { bytes, ending } = await generate("/v1/text_to_speech", speech(text, name, "", ""));
    writeFileSync(join(folder, name + ending), bytes);
    console.log(`Wrote ${join(folder, name + ending)}`);
  });
}

/** Says whether each line of narration that has a file fits the time the storyboard gives it. */
function fit(lines: readonly Spoken[]): void {
  const files = new Map(soundFiles().map((file) => [stem(file), file]));
  const over: string[] = [];
  console.log("\n  starts   room   clip  line");
  for (const line of lines) {
    const file = files.get(line.name);
    if (file === undefined) continue;
    const seconds = lasts(join(audio, file));
    const late = seconds - line.room;
    console.log(
      `${line.start.toFixed(1).padStart(8)} ${line.room.toFixed(1).padStart(6)} ${seconds.toFixed(1).padStart(6)}  ` +
        `${line.name.slice(6)}${late > 0 ? `  runs ${late.toFixed(1)} s over` : ""}`,
    );
    if (late > 0) over.push(`${line.name.slice(6)} by ${late.toFixed(1)} s`);
  }
  console.log(
    over.length === 0
      ? "\nEvery line fits its slot."
      : `\nThese lines run into the next one: ${over.join(", ")}.\n` +
          "In video/storyboard.ts, move the lines and cues after each one later and lengthen its shot.",
  );
}

async function main(): Promise<void> {
  if (asked.audition !== undefined) {
    await audition(asked.audition.split(",").map((name) => name.trim()));
    console.log(`Spent ${spent} credits.`);
    return;
  }
  const both = !asked.voice && !asked.music;
  const before = record();
  const now = new Map(before);
  const existing = soundFiles();
  const mine = (file: string): boolean => before.has(file);
  const jobs: Job[] = [];
  const kept: string[] = [];
  const skipped: string[] = [];
  const lines = spoken(film);

  if (both || asked.voice) {
    for (const line of lines) {
      // A recording of your own, of the line or of its whole shot, stands in for a generated one.
      const own = existing.find(
        (file) => !mine(file) && (stem(file) === line.name || stem(file) === `voice/${line.shot}`),
      );
      if (own !== undefined) {
        skipped.push(`${line.name.slice(6)} (${own} is yours)`);
        continue;
      }
      const body = speech(line.text, film.brief.voice, line.before, line.after);
      const have = [...before.keys()].find((file) => stem(file) === line.name);
      if (!asked.force && have !== undefined && before.get(have) === print(body)) kept.push(have);
      else jobs.push({ name: line.name, what: line.text, path: "/v1/text_to_speech", body });
    }
    // A line that left the storyboard takes its generated file with it.
    for (const file of before.keys())
      if (file.startsWith("voice/") && !lines.some((line) => line.name === stem(file))) {
        if (!asked.dry) rmSync(join(audio, file));
        now.delete(file);
        console.log(`${asked.dry ? "Would remove" : "Removed"} ${file}: its line is gone`);
      }
  }
  if (both || asked.music) {
    const own = existing.find((file) => !mine(file) && stem(file) === "music");
    const have = [...before.keys()].find((file) => stem(file) === "music");
    const body = score();
    if (own !== undefined) skipped.push(`music (${own} is yours)`);
    else if (!asked.force && have !== undefined && before.get(have) === print(body))
      kept.push(have);
    else jobs.push({ name: "music", what: film.brief.music, path: "/v1/text_to_music", body });
  }

  if (asked.adopt) {
    const bodies = new Map<string, unknown>([["music", score()]]);
    for (const line of lines)
      bodies.set(line.name, speech(line.text, film.brief.voice, line.before, line.after));
    for (const [name, body] of bodies) {
      const file = existing.find((sound) => stem(sound) === name);
      if (file === undefined) continue;
      if (name !== "music") tidy(join(audio, file));
      now.set(file, print(body));
    }
    save(now);
    console.log(`Recorded ${now.size} files in ${made}`);
    fit(lines);
    return;
  }
  if (kept.length > 0) console.log(`Unchanged, kept: ${kept.length} files`);
  for (const note of skipped) console.log(`Left alone: ${note}`);
  if (asked.dry) {
    for (const job of jobs) console.log(`Would make ${job.name}: ${job.what}`);
    const letters = jobs.reduce(
      (sum, job) => sum + (job.path === "/v1/text_to_speech" ? job.what.length : 0),
      0,
    );
    console.log(
      `${jobs.length} files to make: ${letters} characters of speech in the voice ${film.brief.voice}` +
        (jobs.some((job) => job.name === "music") ? ", and the music" : ""),
    );
    return;
  }

  key();
  await each(jobs, async (job) => {
    const { bytes, ending } = await generate(job.path, job.body);
    for (const old of [...now.keys()].filter((name) => stem(name) === job.name)) {
      rmSync(join(audio, old), { force: true });
      now.delete(old);
    }
    const file = job.name + ending;
    mkdirSync(dirname(join(audio, file)), { recursive: true });
    writeFileSync(join(audio, file), bytes);
    if (job.path === "/v1/text_to_speech") tidy(join(audio, file));
    now.set(file, print(job.body));
    // Saved after every file, so a run that stops part way keeps what it paid for.
    save(now);
    console.log(`Made ${file}`);
  });
  console.log(`${jobs.length} made, ${spent} credits spent.`);
  fit(lines);
}

await main();
