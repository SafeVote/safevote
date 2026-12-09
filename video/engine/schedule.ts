// Everything that follows from the storyboard's numbers: when each shot starts, when each line
// of narration is spoken, which sound file plays when, and whether the timings are plausible.
// Plain arithmetic on plain data, shared by the preview, the renderer and the checks.
import type { Film, Shot } from "./film.ts";

/** A shot with its place in the film. */
export type Placed = {
  readonly shot: Shot;
  readonly index: number;
  readonly start: number;
  readonly end: number;
};

/** Every shot in order with its start and end in seconds. */
export function place(film: Film): Placed[] {
  let start = 0;
  return film.shots.map((shot, index) => {
    const placed = { shot, index, start, end: start + shot.seconds };
    start = placed.end;
    return placed;
  });
}

/** The length of the film in seconds. */
export const lengthOf = (film: Film): number =>
  film.shots.reduce((sum, shot) => sum + shot.seconds, 0);

/** The shot on screen at `time`. The last shot also owns the film's final instant. */
export function shotAt(placed: readonly Placed[], time: number): Placed {
  const found = placed.find((each) => time < each.end) ?? placed.at(-1);
  if (found === undefined) throw Error("The storyboard has no shots");
  return found;
}

const wordsIn = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** A line of narration with the span it is shown for, in seconds of the film. */
export type Caption = { readonly start: number; readonly end: number; readonly text: string };

/** One caption for each line of narration. A caption ends when its line has been spoken. */
export function captions(film: Film): Caption[] {
  const found: Caption[] = [];
  for (const { shot, start, end } of place(film))
    shot.voice.forEach((line, index) => {
      const next = shot.voice[index + 1];
      const said = wordsIn(line.say) / film.pace + 0.6;
      found.push({
        start: start + line.at,
        end: Math.min(start + line.at + said, next === undefined ? end : start + next.at),
        text: line.say,
      });
    });
  return found;
}

const two = (value: number): string => String(value).padStart(2, "0");

function stamp(seconds: number, separator: string): string {
  const ms = Math.round(seconds * 1000);
  return (
    `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:` +
    `${two(Math.floor(ms / 1000) % 60)}${separator}${String(ms % 1000).padStart(3, "0")}`
  );
}

/** The narration as a SubRip caption file. */
export const srt = (film: Film): string =>
  captions(film)
    .map(
      (caption, index) =>
        `${index + 1}\n${stamp(caption.start, ",")} --> ${stamp(caption.end, ",")}\n${caption.text}\n`,
    )
    .join("\n");

/** The narration as a WebVTT caption file. */
export const vtt = (film: Film): string =>
  "WEBVTT\n\n" +
  captions(film)
    .map(
      (caption) => `${stamp(caption.start, ".")} --> ${stamp(caption.end, ".")}\n${caption.text}\n`,
    )
    .join("\n");

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;

/** The voice-over script as Markdown: one section a shot, one line a sentence, with its time. */
export function script(film: Film): string {
  const sections = place(film).map(({ shot, index, start }) => {
    const lines = shot.voice.map((line) => `- \`${clock(start + line.at)}\` ${line.say}`);
    const head = `## ${index + 1}. ${shot.title} (\`${shot.id}\`, ${clock(start)}, ${shot.seconds} s)`;
    return [head, "", ...(lines.length > 0 ? lines : ["- No narration."])].join("\n");
  });
  const words = film.shots.reduce(
    (sum, shot) => sum + shot.voice.reduce((count, line) => count + wordsIn(line.say), 0),
    0,
  );
  return (
    `# ${film.title}: voice-over script\n\n` +
    `Generated from video/storyboard.ts. Edit the storyboard, not this file.\n` +
    `${clock(lengthOf(film))} in ${film.shots.length} shots, ${words} words.\n\n` +
    sections.join("\n\n") +
    "\n"
  );
}

/** What is wrong with the storyboard's timings. Empty when nothing is. */
export function problems(film: Film): string[] {
  const found: string[] = [];
  const ids = new Set<string>();
  for (const shot of film.shots) {
    const say = (problem: string): number => found.push(`${shot.id}: ${problem}`);
    if (!/^[a-z][a-z0-9-]*$/.test(shot.id)) say("an id is lower-case letters, digits and hyphens");
    if (ids.has(shot.id)) say("two shots share this id");
    ids.add(shot.id);
    if (!(shot.seconds > 0)) say("a shot must last longer than zero seconds");
    for (const [name, at] of Object.entries(shot.cues))
      if (at < 0 || at > shot.seconds) say(`cue ${name} at ${at} s is outside the shot`);
    shot.voice.forEach((line, index) => {
      const next = shot.voice[index + 1];
      const until = next === undefined ? shot.seconds : next.at;
      const needs = wordsIn(line.say) / film.pace;
      if (line.at < 0 || line.at >= shot.seconds) say(`line ${index + 1} starts outside the shot`);
      else if (line.at + needs > until + 0.05)
        say(
          `line ${index + 1} needs about ${needs.toFixed(1)} s at ${film.pace} words a second ` +
            `but has ${(until - line.at).toFixed(1)} s`,
        );
    });
  }
  return found;
}

/** One line of narration as a sound file of its own. */
export type Spoken = {
  /** The file's path below video/audio/ without its ending: `voice/<shot>.<n>`. */
  readonly name: string;
  readonly shot: string;
  readonly text: string;
  /** The lines spoken just before and after, for a voice that reads on from one to the next. */
  readonly before: string;
  readonly after: string;
  /** When the line starts in the film. */
  readonly start: number;
  /** The seconds it has before the next line of its shot starts, or its shot ends. */
  readonly room: number;
};

/** Every line of narration in order, as `make video-sound` generates them. */
export function spoken(film: Film): Spoken[] {
  const lines = place(film).flatMap(({ shot, start }) =>
    shot.voice.map((line, index) => ({ shot, start, line, index })),
  );
  return lines.map(({ shot, start, line, index }, order) => ({
    name: `voice/${shot.id}.${index + 1}`,
    shot: shot.id,
    text: line.say,
    before: lines[order - 1]?.line.say ?? "",
    after: lines[order + 1]?.line.say ?? "",
    start: start + line.at,
    room: (shot.voice[index + 1]?.at ?? shot.seconds) - line.at,
  }));
}

/** A sound file with the moment it starts in the film. */
export type Clip = {
  /** The path below video/audio/, with forward slashes. */
  readonly file: string;
  readonly kind: "voice" | "music" | "effect";
  readonly start: number;
  readonly gain: number;
};

const sounds = /\.(?:wav|mp3|m4a|aac|flac|ogg|opus)$/i;

/**
 * Works out when each sound file plays, from its name alone.
 *
 * - `music.*` is the music bed for the whole film.
 * - `voice/<shot>.*` is the narration of one shot and starts with that shot's first line.
 * - `voice/<shot>.<n>.*` is line `n` of that shot alone and starts when that line does.
 * - `effects/<shot>.<cue>.*` is a sound effect and starts at that cue of that shot.
 *
 * A file that names an unknown shot, line or cue is reported in `unknown` and left out.
 */
export function clips(film: Film, files: readonly string[]): { clips: Clip[]; unknown: string[] } {
  const found: Clip[] = [];
  const unknown: string[] = [];
  const shots = new Map(place(film).map((placed) => [placed.shot.id, placed]));
  for (const file of files.toSorted()) {
    if (!sounds.test(file)) continue;
    const [folder, name] = file.includes("/") ? file.split("/", 2) : ["", file];
    const [first, second] = (name ?? "").replace(sounds, "").split(".");
    const placed = shots.get(first ?? "");
    if (folder === "" && first === "music") {
      found.push({ file, kind: "music", start: 0, gain: film.mix.music });
    } else if (folder === "voice" && placed !== undefined) {
      const line = placed.shot.voice[second === undefined ? 0 : Number(second) - 1];
      if (line === undefined) unknown.push(file);
      else found.push({ file, kind: "voice", start: placed.start + line.at, gain: film.mix.voice });
    } else if (folder === "effects" && placed !== undefined && second !== undefined) {
      const at = placed.shot.cues[second];
      if (at === undefined) unknown.push(file);
      else found.push({ file, kind: "effect", start: placed.start + at, gain: film.mix.effects });
    } else unknown.push(file);
  }
  return { clips: found, unknown };
}
