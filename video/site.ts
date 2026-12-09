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
