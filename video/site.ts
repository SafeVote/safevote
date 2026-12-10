// Builds the page that shows the film and serves it on this computer. Used by the preview
// (video/preview.ts) and by the renderer (video/render.ts), so both show the same thing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { context } from "esbuild";
import { problems, script, srt, vtt } from "./engine/schedule.ts";
import { film } from "./storyboard.ts";

/** The video folder. */
export const here: string = import.meta.dirname;
/** Where sound files are kept. */
export const audio: string = join(here, "audio");
/** Where everything generated goes. Ignored by Git. */
export const out: string = resolve(here, "../build/video");
const site = join(out, "site");

const programs = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/brave-browser",
  "/usr/bin/microsoft-edge",
  "/snap/bin/chromium",
];

/**
 * The browser that photographs the film: the one CHROMIUM names, or else the first
 * Chromium-family browser found where they are usually installed.
 */
export function browserPath(): string {
  const named = process.env["CHROMIUM"];
  if (named !== undefined && named !== "") {
    assert(existsSync(named), `CHROMIUM names a browser that is not there: ${named}`);
    return named;
  }
  const found = programs.find((program) => existsSync(program));
  assert(
    found !== undefined,
    "The film is rendered with Chrome, Brave, Chromium or Edge, and none was found. " +
      'Install one, or name its program: CHROMIUM="/path/to/browser" make video',
  );
  return found;
}

/** Stops with a plain message if ffmpeg, which encodes the film, is not installed. */
export function needFfmpeg(): void {
  const tried = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  assert(
    tried.status === 0,
    "The film is encoded with ffmpeg, and it was not found. Install it and try again: " +
      "brew install ffmpeg on a Mac, apt install ffmpeg on Debian or Ubuntu.",
  );
}

/** The sound files under video/audio/, as paths with forward slashes. */
export function soundFiles(): string[] {
  if (!existsSync(audio)) return [];
  return readdirSync(audio, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => /\.(?:wav|mp3|m4a|aac|flac|ogg|opus)$/i.test(file))
    .toSorted();
}

/** The length of a sound file in seconds. */
export function lasts(file: string): number {
  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { encoding: "utf8" },
  );
  const seconds = Number(probe.stdout);
  assert(probe.status === 0 && seconds > 0, `ffprobe could not read ${file}`);
  return seconds;
}

/** Stops with a list of what is wrong if the storyboard's timings do not add up. */
export function check(): void {
  const found = problems(film);
  if (found.length === 0) return;
  throw Error("The storyboard needs attention:\n  " + found.join("\n  "));
}

/** Writes the voice-over script and the caption files, all generated from the storyboard. */
export function writeScript(): void {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "voiceover.md"), script(film));
  writeFileSync(join(out, "safevote.srt"), srt(film));
  writeFileSync(join(out, "safevote.vtt"), vtt(film));
}

/** A running copy of the page. */
export type Served = { readonly url: string; readonly stop: () => Promise<void> };

/**
 * Builds the page into build/video/site and serves it on the loopback address. With `live`
 * the bundle is rebuilt whenever a source file changes and the open page reloads itself.
 */
export async function serve(live: boolean, port = 0): Promise<Served> {
  rmSync(site, { recursive: true, force: true });
  mkdirSync(site, { recursive: true });
  cpSync(join(here, "index.html"), join(site, "index.html"));
  if (existsSync(audio)) cpSync(audio, join(site, "audio"), { recursive: true });
  writeFileSync(join(site, "audio.json"), JSON.stringify(soundFiles()));
  const building = await context({
    entryPoints: [join(here, "player.ts")],
    outdir: site,
    bundle: true,
    format: "esm",
    target: "es2022",
    platform: "browser",
    loader: { ".woff2": "file" },
    assetNames: "[name]",
    define: { SV_LIVE: String(live) },
    logLevel: "warning",
  });
  await building.rebuild();
  if (live) await building.watch();
  const served = await building.serve({ servedir: site, host: "127.0.0.1", port });
  return {
    url: `http://127.0.0.1:${served.port}/`,
    stop: () => building.dispose(),
  };
}
