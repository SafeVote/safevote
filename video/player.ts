// The page that shows the film. Opened plainly it is the preview: play, scrub, step by frame
// and jump between shots, with any sound files in video/audio/ playing in time. Opened with
// ?capture it shows only the frame and waits to be told which second to show, which is how
// video/render.ts photographs the film.
import "./video.css";
import type { Clip } from "./engine/schedule.ts";
import { captions, clips, shotAt } from "./engine/schedule.ts";
import { Stage } from "./engine/stage.ts";
import { draws } from "./shots/index.ts";
import { film } from "./storyboard.ts";

// Set by video/site.ts: true when the page is served by `make video-preview`.
declare const SV_LIVE: boolean;

const stage = new Stage(film, draws);
const frame = 1 / film.fps;

async function fonts(): Promise<void> {
  const faces = [
    '400 40px "Source Sans 3"',
    '700 40px "Source Sans 3"',
    '500 40px "STIX Two Text"',
  ];
  await Promise.all(faces.map((face) => document.fonts.load(face)));
  await document.fonts.ready;
}

function capture(): void {
  document.body.classList.add("capture");
  document.body.append(stage.element);
  document.addEventListener("video-seek", (event) => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : undefined;
    if (typeof detail === "number") stage.seek(detail);
  });
}

type Sound = { readonly clip: Clip; readonly audio: HTMLAudioElement };

async function sounds(): Promise<Sound[]> {
  const response = await fetch("audio.json");
  const listed: unknown = response.ok ? await response.json() : [];
  const files = Array.isArray(listed)
    ? listed.filter((file): file is string => typeof file === "string")
    : [];
  return clips(film, files).clips.map((clip) => {
    const audio = new Audio("audio/" + clip.file);
    audio.preload = "auto";
    audio.loop = clip.kind === "music";
    audio.volume = Math.min(1, clip.gain);
    return { clip, audio };
  });
}

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;

function part<Kind extends HTMLElement>(
  root: ParentNode,
  selector: string,
  kind: new () => Kind,
): Kind {
  const found = root.querySelector(selector);
  if (!(found instanceof kind)) throw Error("The preview is missing " + selector);
  return found;
}

async function preview(): Promise<void> {
  const page = document.createElement("div");
  page.className = "preview";
  page.innerHTML =
    `<div class="screen"></div><div class="desk"><div class="row">` +
    `<button type="button">Play</button><span class="clock"></span><span class="where"></span>` +
    `<span class="caption"></span>` +
    `<span class="keys">space plays · ← → one frame · shift ← → one second · ↑ ↓ shot</span></div>` +
    `<div class="strip" tabindex="0" role="slider" aria-label="Position in the film"></div></div>`;
  document.body.append(page);
  const screen = part(page, ".screen", HTMLDivElement);
  const button = part(page, "button", HTMLButtonElement);
  const time = part(page, ".clock", HTMLSpanElement);
  const where = part(page, ".where", HTMLSpanElement);
  const caption = part(page, ".caption", HTMLSpanElement);
  const strip = part(page, ".strip", HTMLDivElement);
  screen.append(stage.element);

  for (const { shot, index, start } of stage.shots) {
    const label = document.createElement("span");
    label.style.flex = `${shot.seconds} 0 0`;
    label.textContent = `${index + 1} ${shot.title}`;
    strip.append(label);
    for (const at of Object.values(shot.cues)) {
      const beat = document.createElement("i");
      beat.className = "beat";
      beat.style.left = `${((start + at) / stage.seconds) * 100}%`;
      strip.append(beat);
    }
  }
  const head = document.createElement("i");
  head.className = "head";
  strip.append(head);

  const fit = (): void => {
    const scale = Math.min(screen.clientWidth / film.width, screen.clientHeight / film.height);
    stage.element.style.transform = `scale(${scale}) translate(-50%, -50%)`;
  };
  new ResizeObserver(fit).observe(screen);
  fit();

  const lines = captions(film);
  const played = await sounds();
  let now = Math.min(
    Number(new URLSearchParams(location.hash.slice(1)).get("t")) || 0,
    stage.seconds,
  );
  let playing = false;
  let origin = 0;

  const hush = (): void => {
    for (const { audio } of played) audio.pause();
  };
  const sync = (): void => {
    for (const { clip, audio } of played) {
      const length = Number.isFinite(audio.duration) ? audio.duration : Infinity;
      const into = now - clip.start;
      const due = into >= 0 && (audio.loop || into < length);
      if (!due) {
        audio.pause();
        continue;
      }
      const wanted = audio.loop && length !== Infinity ? into % length : into;
      if (audio.paused || Math.abs(audio.currentTime - wanted) > 0.25) audio.currentTime = wanted;
      if (audio.paused) void audio.play().catch(() => undefined);
    }
  };
  const show = (): void => {
    stage.seek(now);
    const { shot, index, start } = shotAt(stage.shots, now);
    time.textContent = `${clock(now)} / ${clock(stage.seconds)}`;
    where.textContent = `${index + 1} ${shot.id} +${(now - start).toFixed(2)}`;
    caption.textContent = lines.find((line) => now >= line.start && now < line.end)?.text ?? "";
    head.style.left = `${(now / stage.seconds) * 100}%`;
    strip.setAttribute("aria-valuenow", now.toFixed(1));
    button.textContent = playing ? "Pause" : "Play";
  };
  const pause = (): void => {
    playing = false;
    hush();
    history.replaceState(null, "", `#t=${now.toFixed(2)}`);
    show();
  };
  const go = (to: number): void => {
    now = Math.min(Math.max(to, 0), stage.seconds);
    origin = performance.now() - now * 1000;
    if (playing) sync();
    else pause();
  };
  const play = (): void => {
    if (now >= stage.seconds - frame) now = 0;
    playing = true;
    origin = performance.now() - now * 1000;
    requestAnimationFrame(turn);
  };
  function turn(): void {
    if (!playing) return;
    now = (performance.now() - origin) / 1000;
    if (now >= stage.seconds) {
      now = stage.seconds;
      pause();
      return;
    }
    sync();
    show();
    requestAnimationFrame(turn);
  }
  const toggle = (): void => (playing ? pause() : play());
  const jump = (by: number): void => {
    const current = shotAt(stage.shots, now);
    const target = stage.shots[Math.min(Math.max(current.index + by, 0), stage.shots.length - 1)];
    if (by < 0 && now - current.start > 1) go(current.start);
    else if (target !== undefined) go(target.start);
  };

  button.addEventListener("click", toggle);
  const point = (event: PointerEvent): void => {
    const box = strip.getBoundingClientRect();
    go(((event.clientX - box.left) / box.width) * stage.seconds);
  };
  strip.addEventListener("pointerdown", (event) => {
    strip.setPointerCapture(event.pointerId);
    point(event);
  });
  strip.addEventListener("pointermove", (event) => {
    if (strip.hasPointerCapture(event.pointerId)) point(event);
  });
  document.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 1 : frame;
    if (event.key === " " && event.target === button) return;
    if (event.key === " ") toggle();
    else if (event.key === "ArrowLeft") go(now - step);
    else if (event.key === "ArrowRight") go(now + step);
    else if (event.key === "ArrowUp") jump(-1);
    else if (event.key === "ArrowDown") jump(1);
    else if (event.key === "Home") go(0);
    else return;
    event.preventDefault();
  });
  if (SV_LIVE) new EventSource("/esbuild").addEventListener("change", () => location.reload());
  show();
}

await fonts();
if (new URLSearchParams(location.search).has("capture")) capture();
else await preview();
document.documentElement.dataset["ready"] = "yes";
