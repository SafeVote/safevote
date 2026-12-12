// The film's timing rules: how a value moves over time, when each shot and caption falls, and
// which sound file plays when. Runs under Node with no build and no browser.
import assert from "node:assert/strict";
import { linear } from "../video/engine/ease.ts";
import type { Film } from "../video/engine/film.ts";
import {
  captions,
  clips,
  lengthOf,
  place,
  problems,
  shotAt,
  spoken,
  srt,
} from "../video/engine/schedule.ts";
import { arrange } from "../video/engine/score.ts";
import { Track } from "../video/engine/track.ts";
import { film } from "../video/storyboard.ts";

// A track holds its resting value, moves, and stays where a move left it.
const track = new Track(0);
track.move(2, 2, 10, linear);
assert.deepEqual(
  [0, 2, 3, 4, 9].map((time) => track.at(time)),
  [0, 0, 5, 10, 10],
);

// Moves may be declared in any order. Each starts from wherever the value is at its start.
track.move(0, 1, 4, linear);
assert.deepEqual(
  [0.5, 1.5, 3].map((time) => track.at(time)),
  [2, 4, 7],
);

// A move that starts while another is under way takes over from its value at that moment.
const overlap = new Track(0);
overlap.move(0, 4, 8, linear);
overlap.move(2, 1, 0, linear);
assert.deepEqual(
  [1, 2, 2.5, 3, 10].map((time) => overlap.at(time)),
  [2, 4, 2, 0, 0],
);

// The same question always has the same answer, whatever was asked before.
assert.equal(track.at(3), track.at(3));

const mix = { voice: 1, music: 0.25, effects: 0.5, duck: 4, musicIn: 1, musicOut: 2 };
const sample: Film = {
  title: "Sample",
  width: 1920,
  height: 1080,
  fps: 30,
  pace: 2,
  mix,
  brief: { voice: "Sample", speed: 1, music: "Quiet." },
  shots: [
    { id: "one", title: "One", seconds: 4, mark: false, voice: [], words: {}, cues: { beat: 1.5 } },
    {
      id: "two",
      title: "Two",
      seconds: 6,
      mark: true,
      voice: [
        { at: 1, say: "Four words are spoken." },
        { at: 4, say: "Two more." },
      ],
      words: {},
      cues: { land: 2 },
    },
  ],
};

// Shots follow one another, and the last one owns the final instant.
assert.equal(lengthOf(sample), 10);
const placed = place(sample);
assert.deepEqual(placed.map(({ start, end }) => [start, end]), [[0, 4], [4, 10]]); // prettier-ignore
assert.equal(shotAt(placed, 3.99).shot.id, "one");
assert.equal(shotAt(placed, 4).shot.id, "two");
assert.equal(shotAt(placed, 10).shot.id, "two");

// A caption starts with its line and never runs into the next line or the next shot.
assert.deepEqual(captions(sample), [
  { start: 5, end: 7.6, text: "Four words are spoken." },
  { start: 8, end: 9.6, text: "Two more." },
]);
assert.match(srt(sample), /^1\n00:00:05,000 --> 00:00:07,600\nFour words are spoken\.\n/);

// Each line of narration is one sound file, named so that it plays when its line starts.
assert.deepEqual(spoken(sample), [
  {
    name: "voice/two.1",
    shot: "two",
    text: "Four words are spoken.",
    before: "",
    after: "Two more.",
    start: 5,
    room: 3,
  },
  {
    name: "voice/two.2",
    shot: "two",
    text: "Two more.",
    before: "Four words are spoken.",
    after: "",
    start: 8,
    room: 2,
  },
]);
assert.deepEqual(
  clips(
    sample,
    spoken(sample).map((line) => line.name + ".mp3"),
  ).clips.map((clip) => clip.start),
  spoken(sample).map((line) => line.start),
);

// A sound file's name says when it plays.
const found = clips(sample, [
  "music.mp3",
  "voice/two.wav",
  "voice/two.2.wav",
  "effects/one.beat.wav",
  "effects/two.land.ogg",
  "voice/three.wav",
  "voice/two.9.wav",
  "effects/one.missing.wav",
  "notes.txt",
]);
assert.deepEqual(
  found.clips.map(({ file, kind, start }) => [file, kind, start]),
  [
    ["effects/one.beat.wav", "effect", 1.5],
    ["effects/two.land.ogg", "effect", 6],
    ["music.mp3", "music", 0],
    ["voice/two.2.wav", "voice", 8],
    ["voice/two.wav", "voice", 5],
  ],
);
assert.deepEqual(found.unknown, ["effects/one.missing.wav", "voice/three.wav", "voice/two.9.wav"]);

// Timings that cannot work are reported: a line too long for its slot and a cue past the end.
assert.deepEqual(problems(sample), []);
const crowded: Film = {
  ...sample,
  shots: [
    {
      id: "one",
      title: "One",
      seconds: 2,
      mark: false,
      voice: [{ at: 0.5, say: "This line has far too many words for two seconds." }],
      words: {},
      cues: { late: 3 },
    },
  ],
};
assert.equal(problems(crowded).length, 2);

// The storyboard itself is sound, and every shot has narration to record.
assert.deepEqual(problems(film), []);
const score = arrange(film);
assert.deepEqual(arrange(film), score);
for (const note of score) {
  assert(note.start >= 0 && note.length > 0 && note.start + note.length <= lengthOf(film) + 1e-6);
  assert(Number.isInteger(note.pitch) && note.pitch >= 0 && note.pitch <= 127);
  assert(note.gain > 0 && note.gain <= 1);
}
for (const { start, end } of place(film))
  assert(score.some((note) => note.start >= start && note.start < end));
assert(score.some((note) => note.instrument === "strings"));
assert(score.some((note) => note.instrument === "piano"));
assert.equal(Math.max(...score.map((n) => n.start + n.length)), lengthOf(film));
assert(film.shots.every((shot) => shot.voice.length > 0));
console.log(
  `The film's timing rules hold: ${film.shots.length} shots, ${lengthOf(film).toFixed(1)} seconds.`,
);
