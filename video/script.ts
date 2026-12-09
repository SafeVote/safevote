// make video-script: checks the storyboard's timings and writes the voice-over script and the
// caption files to build/video/.
import { lengthOf, place, problems } from "./engine/schedule.ts";
import { out, writeScript } from "./site.ts";
import { film } from "./storyboard.ts";

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
for (const { shot, index, start } of place(film)) {
  const words = shot.voice.reduce((sum, line) => sum + line.say.split(/\s+/).length, 0);
  console.log(
    `${String(index + 1).padStart(2)}  ${clock(start).padStart(6)}  ${shot.seconds.toFixed(1).padStart(5)} s  ` +
      `${String(words).padStart(3)} words  ${shot.id}`,
  );
}
console.log(`    ${clock(lengthOf(film)).padStart(6)}  in all`);
writeScript();
console.log(`Wrote voiceover.md, safevote.srt and safevote.vtt to ${out}`);
const found = problems(film);
if (found.length > 0) {
  console.error("The storyboard needs attention:\n  " + found.join("\n  "));
  process.exitCode = 1;
}
