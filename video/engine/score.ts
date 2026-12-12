// "In Plain Sight" — a two-beat pickup and 37 bars for the five-step cut.
// Pitches are MIDI numbers. A bar gives the left hand, the three inner voices,
// and an answer played above them. Durations follow the storyboard cuts.
import type { Film } from "./film.ts";
import { lengthOf, place } from "./schedule.ts";

export type Note = {
  readonly start: number;
  readonly length: number;
  readonly pitch: number;
  readonly gain: number;
  readonly instrument: "piano" | "strings";
};

type Bar = readonly [number, number, number, number, ...[number, number][]];
type Phrase = {
  start: string;
  level: number;
  strings: number;
  bars: Bar[];
};

const phrases: Phrase[] = [
  // A question in D. Hold the ninth over the cut to the booth.
  {
    start: "hook",
    level: 0.74,
    strings: 0,
    bars: [
      [38, 57, 62, 66, [1, 69], [2.5, 76], [3, 74]],
      [35, 54, 61, 62, [1.5, 69], [2.5, 64]],
    ],
  },
  {
    start: "booth",
    level: 0.81,
    strings: 0.63,
    bars: [
      [43, 55, 59, 66, [1.5, 69], [2, 71]],
      [42, 57, 62, 66, [1, 69], [3, 66]],
      [40, 55, 59, 62, [0.5, 67], [2, 71], [3.5, 69]],
      [33, 52, 57, 62, [2, 64]],
      [38, 54, 57, 64, [1, 69], [2.5, 76], [3, 74]],
      [37, 52, 57, 61, [0.5, 73], [2, 69]],
    ],
  },
  // Bass descends under a held A. The borrowed minor fourth settles to D.
  {
    start: "mail",
    level: 0.7,
    strings: 0.87,
    bars: [
      [35, 54, 57, 62, [1, 66], [3, 61]],
      [33, 54, 57, 62, [2, 64], [3.5, 62]],
      [31, 55, 59, 62, [1.5, 69], [2, 67]],
      [30, 54, 57, 61, [2.5, 64]],
      [28, 52, 55, 62, [0.5, 66], [2.5, 67]],
      [31, 50, 55, 58, [1, 69], [2, 67]],
    ],
  },
  {
    start: "title",
    level: 1,
    strings: 1,
    bars: [
      [38, 54, 57, 64, [0.5, 69], [1.5, 76], [2, 74], [3.5, 69]],
      [43, 55, 59, 66, [1, 71], [2.5, 69]],
    ],
  },
  // Nine bars across sealing, proof and addition. Keep the pulse through the cuts.
  {
    start: "sealed",
    level: 0.85,
    strings: 0.75,
    bars: [
      [42, 57, 62, 66, [1, 69], [2.5, 74]],
      [40, 55, 59, 62, [0.5, 71], [2, 69]],
      [33, 52, 57, 61, [1.5, 64], [3, 69]],
      [35, 54, 57, 62, [1, 66], [2.5, 73], [3, 71]],
      [43, 55, 59, 62, [1, 69], [2.5, 67]],
      [38, 54, 57, 64, [1.5, 66], [3.5, 69]],
      [40, 55, 59, 62, [1, 71], [2, 74]],
      [33, 52, 57, 62, [1, 76], [2, 73], [3.5, 69]],
      [38, 54, 57, 62, [1.5, 66], [3, 64]],
    ],
  },
  {
    start: "recount",
    level: 0.8,
    strings: 0.75,
    bars: [
      [35, 54, 57, 62, [1, 69], [2, 71]],
      [42, 54, 57, 61, [1.5, 64], [2.5, 66]],
      [43, 55, 59, 62, [1, 71], [2.5, 67]],
      [40, 55, 59, 62, [2, 66]],
      [33, 52, 57, 61, [1, 64], [2.5, 69]],
      [38, 54, 57, 64, [0.5, 69], [1.5, 76], [2, 74]],
      [43, 55, 59, 66, [1, 71], [2.5, 69], [3.5, 67]],
      [33, 52, 57, 62, [1, 64], [2, 73]],
    ],
  },
  {
    start: "outro",
    level: 0.96,
    strings: 0.98,
    bars: [
      [35, 54, 57, 62, [1, 69], [2.5, 76], [3, 74]],
      [43, 55, 59, 66, [0.5, 71], [2, 69]],
      [33, 52, 57, 61, [1, 64], [2, 69], [3, 73]],
      [38, 54, 57, 64, [0, 74]],
    ],
  },
];

export function arrange(film: Film): Note[] {
  const starts = new Map(place(film).map(({ shot, start }) => [shot.id, start]));
  const notes: Note[] = [];
  const duration = lengthOf(film);
  function add(
    start: number,
    length: number,
    pitch: number,
    gain: number,
    instrument: Note["instrument"] = "piano",
  ) {
    if (gain > 0)
      notes.push({ start, length: Math.min(length, duration - start), pitch, gain, instrument });
  }
  for (const [index, phrase] of phrases.entries()) {
    const start = starts.get(phrase.start);
    const next = phrases[index + 1];
    const end = next ? starts.get(next.start) : duration;
    if (start === undefined || end === undefined || end <= start)
      throw Error("Review the score against the cut");
    const pickup = index === 0 ? 2 : 0;
    const beat = (end - start) / (4 * phrase.bars.length + pickup);
    if (pickup) {
      add(0.16, 2, 57, 0.44);
      add(beat, 2, 64, 0.58);
    }
    for (const [bar, [bass, low, mid, high, ...answer]] of phrase.bars.entries()) {
      const time = start + (pickup + bar * 4) * beat;
      const final = !next && bar === phrase.bars.length - 1;
      const gain = phrase.level;
      add(time, beat * 4.4, bass, gain * 0.78);
      add(time + 0.02, beat * 3.7, low, gain * 0.48);
      add(time + (final ? 0.042 : beat * 0.5), beat * 3.3, mid, gain * 0.48);
      add(time + (final ? 0.06 : beat * 1.5), beat * 2.8, high, gain * 0.44);
      if (!final && phrase.start !== "hook") {
        add(time + 2 * beat + 0.009, beat * 2.2, low, gain * 0.37);
        add(time + 3 * beat - 0.01, beat * 1.8, mid, gain * 0.28);
      }
      for (const [offset, pitch] of answer)
        add(time + offset * beat + 0.024, 2.7 * beat, pitch, gain * 0.63);
      for (const pitch of [low, mid, high])
        add(time, 4.75 * beat, pitch, phrase.strings * 0.23, "strings");
    }
  }
  return notes;
}
