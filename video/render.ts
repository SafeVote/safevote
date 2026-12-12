/* Renders the film to a video file, or to still pictures.

   node video/render.ts [--score] [--shot ID] [--from S] [--to S] [--scale N] [--workers N] [--out FILE]
   node video/render.ts --stills [--at S,S,...] [--scale N]

   A headless browser opens the same page as the preview and is told which second to show,
   frame by frame. Each frame is photographed and handed to ffmpeg. Sound files under
   video/audio/ are mixed in at the times their names give them. Everything lands in
   build/video/. The browser is the one CHROMIUM names, or else an installed Chrome, Brave,
   Chromium or Edge. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { launchChromium } from "../tests/browser.ts";
import { type Clip, clips, lengthOf, place } from "./engine/schedule.ts";
import {
  audio,
  browserPath,
  check,
  lasts,
  needFfmpeg,
  out,
  serve,
  soundFiles,
  writeScript,
} from "./site.ts";
import { film } from "./storyboard.ts";

type Browser = Awaited<ReturnType<typeof launchChromium>>;
type Page = Awaited<ReturnType<Browser["newPage"]>>;

const { values: asked } = parseArgs({
  options: {
    shot: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    scale: { type: "string", default: "1" },
    workers: { type: "string" },
    out: { type: "string" },
    score: { type: "boolean", default: false },
    stills: { type: "boolean", default: false },
    at: { type: "string" },
  },
});

const total = lengthOf(film);
const score = asked.score ? join(out, "score.wav") : undefined;
const shots = place(film);
const only =
  asked.shot === undefined ? undefined : shots.find((each) => each.shot.id === asked.shot);
assert(asked.shot === undefined || only !== undefined, `No shot named ${asked.shot}`);
const from = Number(asked.from ?? only?.start ?? 0);
const to = Number(asked.to ?? only?.end ?? total);
const scale = Number(asked.scale);
assert(from >= 0 && to > from && to <= total + 1e-6, `--from and --to must lie in 0..${total}`);
assert(scale === 1 || scale === 2, "--scale is 1 for 1080p or 2 for 2160p");

/** Resolves with a child process's exit code once it has closed. */
const closed = (child: ChildProcess): Promise<number | null> =>
  new Promise((done) => {
    child.once("close", (code: number | null) => done(code));
  });

/** Runs ffmpeg and resolves when it has finished. What it printed is shown only if it fails. */
async function ffmpeg(args: readonly string[]): Promise<void> {
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let said = "";
  child.stderr.on("data", (chunk: Buffer) => (said += chunk.toString()));
  assert((await closed(child)) === 0, `ffmpeg failed:\n${said}`);
}

async function open(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: film.width, height: film.height },
    deviceScaleFactor: scale,
  });
  page.on("pageerror", (error) => {
    console.error(error);
    process.exitCode = 1;
  });
  await page.goto(url + "?capture");
  await page.waitForSelector("html[data-ready]", { state: "attached" });
  return page;
}

/**
 * Shows `second` of the film on the page and returns its picture. A still is a PNG. A frame of
 * the film is a JPEG at near-full quality, which the browser makes about five times faster.
 */
async function frame(page: Page, second: number, still: boolean): Promise<Buffer> {
  await page.evaluate(
    (time) =>
      new Promise<void>((done) => {
        document.dispatchEvent(new CustomEvent("video-seek", { detail: time }));
        requestAnimationFrame(() => done());
      }),
    second,
  );
  return page.screenshot(still ? { type: "png" } : { type: "jpeg", quality: 97 });
}

async function stills(browser: Browser, url: string): Promise<void> {
  const folder = join(out, "stills");
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const page = await open(browser, url);
  const wanted =
    asked.at === undefined
      ? shots.map(({ shot, index, end }) => ({
          name: `${String(index + 1).padStart(2, "0")}-${shot.id}`,
          second: end - 0.6,
        }))
      : asked.at.split(",").map((text) => ({
          name: `at-${Number(text).toFixed(2).padStart(6, "0")}`,
          second: Number(text),
        }));
  for (const { name, second } of wanted)
    writeFileSync(join(folder, `${name}.png`), await frame(page, second, true));
  if (asked.at === undefined) {
    const columns = 3;
    await ffmpeg([
      "-pattern_type", "glob", "-i", join(folder, "*.png"),
      "-vf", `scale=640:-1,tile=${columns}x${Math.ceil(wanted.length / columns)}:padding=8:margin=8:color=0x061f1d`,
      "-frames:v", "1", "-update", "1", join(folder, "sheet.jpg"),
    ]); // prettier-ignore
  }
  console.log(`Wrote ${wanted.length} pictures to ${folder}`);
}

/** Photographs frames `first` to `last` and encodes them as one piece of the film. */
async function piece(
  page: Page,
  first: number,
  last: number,
  file: string,
  tell: () => void,
): Promise<void> {
  const encoder: ChildProcess = spawn(
    "ffmpeg",
    [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "image2pipe", "-framerate", String(film.fps), "-c:v", "mjpeg", "-i", "-",
      "-vf", "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-c:v", "libx264", "-preset", "medium", "-crf", "15",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      file,
    ], // prettier-ignore
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const pipe = encoder.stdin;
  assert(pipe !== null);
  const finished = closed(encoder);
  for (let index = first; index < last; index++) {
    if (!pipe.write(await frame(page, from + index / film.fps, false))) await once(pipe, "drain");
    tell();
  }
  pipe.end();
  assert((await finished) === 0, "ffmpeg could not encode " + file);
}

/** The ffmpeg inputs and filter that mix every sound in the window into one stereo track. */
function mix(
  found: readonly Clip[],
  seconds: number,
): { inputs: string[]; filter: string } | undefined {
  const inputs: string[] = [];
  const voices: string[] = [];
  const beds: string[] = [];
  const steps: string[] = [];
  const shape = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
  for (const clip of found) {
    const file = resolve(audio, clip.file);
    const input = steps.length + 1; // input 0 is the picture
    const label = `a${input}`;
    if (clip.kind === "music") {
      // The music loops for as long as the film needs, and a part of the film gets its part.
      const { musicIn, musicOut } = film.mix;
      inputs.push("-stream_loop", "-1", "-i", file);
      steps.push(
        `[${input}:a]${shape},atrim=${from}:${from + seconds},asetpts=PTS-STARTPTS,` +
          `afade=t=in:st=0:d=${musicIn},afade=t=out:st=${Math.max(0, seconds - musicOut)}:d=${musicOut},` +
          `volume=${clip.gain}[${label}]`,
      );
      beds.push(label);
      continue;
    }
    // A sound that starts before the window is joined part way through, if any of it is left.
    const late = clip.start - from;
    if (late >= seconds || -late >= lasts(file)) continue;
    inputs.push("-ss", String(Math.max(0, -late)), "-i", file);
    steps.push(
      `[${input}:a]${shape},volume=${clip.gain},adelay=${Math.round(Math.max(0, late) * 1000)}:all=1[${label}]`,
    );
    (clip.kind === "voice" ? voices : beds).push(label);
  }
  if (steps.length === 0) return undefined;
  const blend = (labels: readonly string[], name: string): void => {
    steps.push(
      `${labels.map((label) => `[${label}]`).join("")}amix=inputs=${labels.length}:normalize=0:duration=longest[${name}]`,
    );
  };
  let last = "bed";
  if (beds.length > 0) blend(beds, "bed");
  if (voices.length > 0) {
    blend(voices, "said");
    if (beds.length > 0 && film.mix.duck > 1) {
      steps.push(
        `[said]asplit=2[said1][said2]`,
        `[bed][said1]sidechaincompress=threshold=0.02:ratio=${film.mix.duck}:attack=25:release=450[ducked]`,
        `[ducked][said2]amix=inputs=2:normalize=0:duration=longest[all]`,
      );
      last = "all";
    } else if (beds.length > 0) {
      steps.push(`[bed][said]amix=inputs=2:normalize=0:duration=longest[all]`);
      last = "all";
    } else last = "said";
  }
  steps.push(`[${last}]apad=whole_dur=${seconds},atrim=0:${seconds},alimiter=limit=0.97[sound]`);
  return { inputs, filter: steps.join(";") };
}

async function movie(browser: Browser, url: string): Promise<void> {
  const frames = Math.round((to - from) * film.fps);
  const workers = Math.min(
    Number(asked.workers) || Math.max(2, Math.min(6, availableParallelism() - 2)),
    Math.ceil(frames / film.fps),
  );
  const parts = join(out, asked.score ? "parts-scored" : "parts");
  rmSync(parts, { recursive: true, force: true });
  mkdirSync(parts, { recursive: true });
  let done = 0;
  let told = 0;
  const tell = (): void => {
    done++;
    const percent = Math.floor((done / frames) * 10) * 10;
    if (percent > told) console.log(`${(told = percent)}% of ${frames} frames`);
  };
  const files: string[] = [];
  const jobs: Promise<void>[] = [];
  for (let worker = 0; worker < workers; worker++) {
    const first = Math.floor((frames * worker) / workers);
    const last = Math.floor((frames * (worker + 1)) / workers);
    const file = join(parts, `${String(worker).padStart(2, "0")}.mp4`);
    files.push(file);
    jobs.push(open(browser, url).then((page) => piece(page, first, last, file, tell)));
  }
  await Promise.all(jobs);

  const list = join(parts, "list.txt");
  writeFileSync(list, files.map((file) => `file '${file}'\n`).join(""));
  const { clips: found, unknown } = clips(film, soundFiles());
  for (const file of unknown)
    console.warn(`Left out video/audio/${file}: its name matches no shot, line or cue`);
  const soundtrack: Clip[] =
    score === undefined
      ? found
      : [
          ...found.filter((clip) => clip.kind !== "music"),
          { file: score, kind: "music", start: 0, gain: film.mix.music },
        ];
  const sound = mix(soundtrack, to - from);
  const name =
    only === undefined && from === 0 && to === total
      ? "safevote"
      : `safevote-${only?.shot.id ?? `${from}-${to}`}`;
  const target = resolve(
    asked.out ??
      join(out, `${name}${asked.score ? "-scored" : ""}${scale === 2 ? "-2160p" : ""}.mp4`),
  );
  await ffmpeg([
    "-f", "concat", "-safe", "0", "-i", list,
    ...(sound === undefined ? [] : [...sound.inputs, "-filter_complex", sound.filter, "-map", "0:v", "-map", "[sound]", "-c:a", "aac", "-b:a", "192k"]),
    "-c:v", "copy", "-movflags", "+faststart", target,
  ]); // prettier-ignore
  rmSync(parts, { recursive: true, force: true });
  console.log(
    `Wrote ${target}\n${(to - from).toFixed(1)} s at ${film.width * scale} by ${film.height * scale}, ` +
      (sound === undefined
        ? "silent: no sound files in video/audio/"
        : `with ${soundtrack.length} sound files`),
  );
}

check();
needFfmpeg();
if (score !== undefined && !asked.stills) lasts(score);
const program = browserPath();
writeScript();
const served = await serve(false);
const browser = await launchChromium(program);
try {
  await (asked.stills ? stills(browser, served.url) : movie(browser, served.url));
} finally {
  await browser.close();
  await served.stop();
}
