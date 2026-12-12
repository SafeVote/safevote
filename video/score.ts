// Render the original score from notes. All sound is synthesized here.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { lengthOf } from "./engine/schedule.ts";
import { arrange, type Note } from "./engine/score.ts";
import { film } from "./storyboard.ts";

const rate = 48000;
const frames = Math.round(rate * lengthOf(film));
const left = new Float32Array(frames);
const right = new Float32Array(frames);
const cycle = Math.PI * 2;

// Sine table for the detuned string courses and the piano's stretched partials.
const wave = Float32Array.from({ length: 65536 }, (_, i) => Math.sin((cycle * i) / 65536));
const sine = (turns: number) => wave[(turns * 65536) & 65535] ?? 0;

function play({ pitch, start, length, gain, instrument }: Note) {
  const offset = Math.round(start * rate);
  const samples = Math.min(Math.round(rate * length), frames - offset);
  assert(samples > 0);
  const hz = 440 * 2 ** ((pitch - 69) / 12);
  const pan = Math.min(0.77, Math.max(0.23, 0.5 + (pitch - 56) / 86));
  const phase = (start * 11.3 + pitch * 0.71) % 1;
  const decay = Math.exp(-(1.25 + hz / 700) / rate);
  const damp = Math.exp(-4 / rate);
  let body = 1,
    attack = 1;
  for (let i = 0; i < samples; i++) {
    const t = i / rate;
    const end = (samples - i - 1) / rate;
    const p = t * hz;
    let a: number, b: number;
    if (instrument === "piano") {
      // Felt hammer. Upper partials die away first, leaving two nearly unison wires.
      const envelope = gain * body * Math.min(1, t / 0.008) * Math.min(1, end / 0.27);
      const bell =
        (0.36 + 0.22 * attack) * sine(p * 2.0005) +
        0.22 * sine(p * 3.0018) +
        attack * (0.15 * sine(p * 4.005) + 0.09 * sine(p * 5.011) + 0.046 * sine(p * 7.031));
      const centre = 0.69 * sine(p) + bell;
      a = envelope * (centre + 0.31 * sine(p * 1.0013)) * (1 - pan);
      b = envelope * (centre + 0.31 * sine(p * 0.9988)) * pan;
      body *= decay;
      attack *= damp;
    } else {
      const bow = gain * Math.min(1, t / 0.54, end / 0.88) * (0.89 + 0.11 * sine(t * 0.68 + phase));
      const x = p * 1.003 + phase + 0.018 * sine(t * 4.7 + phase);
      const y = p * 0.997 - phase + 0.02 * sine(t * 5.3);
      const section = 0.4 * sine(p) + 0.16 * sine(2 * p + phase) + 0.08 * sine(4.002 * p);
      a = bow * (section + 0.58 * sine(x) + 0.23 * sine(2 * x) + 0.12 * sine(3 * y));
      b = bow * (section + 0.58 * sine(y) + 0.23 * sine(2 * y) + 0.12 * sine(3 * x));
    }
    const at = offset + i;
    left[at] = (left[at] ?? 0) + a;
    right[at] = (right[at] ?? 0) + b;
  }
}

// A short stereo room with four different reflection times and damped feedback.
function room(channel: Float32Array, delays: number[]) {
  const memory = new Float32Array(frames);
  for (const delay of delays) {
    let reflection = 0;
    for (let i = delay; i < frames; i++) {
      reflection +=
        0.38 * ((channel[i - delay] ?? 0) + 0.63 * (memory[i - delay] ?? 0) - reflection);
      memory[i] = reflection;
    }
    for (let i = delay; i < frames; i++) channel[i] = (channel[i] ?? 0) + 0.094 * (memory[i] ?? 0);
    memory.fill(0);
  }
}

const notes = arrange(film);
for (const note of notes) play(note);
room(left, [1489, 1777, 2203, 2591]);
room(right, [1559, 1889, 2137, 2521]);
let energy = 0;
for (let i = 0; i < frames; i++) energy += (left[i] ?? 0) ** 2 + (right[i] ?? 0) ** 2;
const gain = 0.21 / Math.sqrt(energy / (2 * frames));
assert(Number.isFinite(gain));

const pcm = Buffer.alloc(frames * 4);
for (let i = 0; i < frames; i++) {
  const fade = Math.min(1, (frames - i - 1) / (rate * 0.85));
  const sample = (value: number) => Math.round(29204 * Math.tanh(value * gain) * fade);
  pcm.writeInt16LE(sample(left[i] ?? 0), 4 * i);
  pcm.writeInt16LE(sample(right[i] ?? 0), 4 * i + 2);
}
const header = Buffer.alloc(44);
header.write("RIFF");
header.writeUInt32LE(pcm.length + 36, 4);
header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22);
header.writeUInt32LE(rate, 24);
header.writeUInt32LE(rate * 4, 28);
header.writeUInt16LE(4, 32);
header.writeUInt16LE(16, 34);
header.write("data", 36);
header.writeUInt32LE(pcm.length, 40);
mkdirSync("build/video", { recursive: true });
writeFileSync("build/video/score.wav", Buffer.concat([header, pcm]));
console.log(`Scored ${frames / rate} seconds with ${notes.length} notes at ${rate} Hz.`);
