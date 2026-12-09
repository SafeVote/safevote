# The SafeVote film

A motion-graphics explainer of about three and a half minutes. It shows what happens to a ballot in the mail, follows a SafeVote ballot through seven steps, compares the two, names what is not solved yet and invites developers to help. It is written for people who might join the project.

The film is code. Every frame is a web page drawn at an exact second, so a change to a word, a time or a drawing is a text edit, and the same sources always give the same picture. No video editor or extra package is needed: the preview and the renderer use the esbuild, browser and ffmpeg the rest of the repository already uses.

## Watch it and change it

```sh
make video-preview
```

Open `http://127.0.0.1:4173/`. The page plays the film and redraws when a file under `video/` is saved. It keeps its place across a reload, so you can stay on the frame you are working on.

| Key | Does |
| --- | --- |
| Space | Play or pause |
| ← → | One frame back or forward. With Shift, one second |
| ↑ ↓ | Previous or next shot |
| Click or drag the strip | Jump to that moment. The small marks are the cues |

The line under the picture shows the time, the shot and the seconds into it, and the narration spoken at that moment.

## Render it

Set `CHROMIUM` to a Chromium-family browser, as for the browser tests, and have `ffmpeg` on the path.

| Command | Writes to `build/video/` |
| --- | --- |
| `make video` | `safevote.mp4`, 1920 by 1080 at 30 frames a second, with any sound mixed in |
| `make video VIDEO="--shot sealed"` | `safevote-sealed.mp4`, one shot, for a quick look at a change |
| `make video VIDEO="--from 40 --to 55"` | That span of the film |
| `make video VIDEO="--scale 2"` | `safevote-2160p.mp4`, 3840 by 2160 |
| `make video-stills` | `stills/`, one picture near the end of each shot, and `stills/sheet.jpg` with all of them |
| `make video-stills VIDEO="--at 12,40.5"` | A picture of each of those seconds |
| `make video-script` | `voiceover.md`, `safevote.srt` and `safevote.vtt`, and a timing table in the terminal |

A full render takes a few minutes. Nothing under `build/` is kept in Git.

## Where things are

| Path | Holds | Edit it to |
| --- | --- | --- |
| [storyboard.ts](storyboard.ts) | Every shot in order: its length, narration, on-screen words and cue times | Change wording, timing, order or length |
| [shots/](shots/) | One file a shot: what is drawn and how it moves, timed by the storyboard's cues | Change a picture or a movement |
| [art/kit.ts](art/kit.ts) | The reusable drawings: ballot, envelope, phone, key, receipt, machines, people | Change how a thing looks everywhere |
| [art/palette.ts](art/palette.ts) | Every colour, taken from the SafeVote banner | Recolour the film |
| [video.css](video.css) | Type styles and the layout of each shot's words | Change type or layout |
| [audio/](audio/) | Voice-over, music and sound effects | Add sound. See below |
| [engine/](engine/) | The timeline, the stage and the schedule. No film content | Rarely |
| [player.ts](player.ts), [site.ts](site.ts), [preview.ts](preview.ts), [render.ts](render.ts) | The preview page and the renderer | Rarely |

### The storyboard

One entry a shot. A shot's `id` names its drawing in `shots/` and its sound files.

```ts
{
  id: "sealed",
  seconds: 16,                       // how long the shot lasts
  voice: [{ at: 0.5, say: "…" }],    // narration, and when each line starts
  words: { heading: "…" },           // every word on screen, *stars* for the accent colour
  cues: { mark: 0.9, seal: 3.0 },    // when each beat of the drawing happens
}
```

Times are seconds from the start of the shot. The shots play in the order written, so changing one `seconds` moves everything after it, and no other file holds a time of the film. To cut a shot, delete its entry. To reorder, move it.

`make video-script` and every render check the narration against the timing. A line that cannot be spoken before the next line or the end of the shot, at the `pace` set at the top of the storyboard, is reported.

**Wording must stay true.** The film says what the software does today, in the terms of the [glossary](../docs/glossary.md). [How it works](../docs/how-it-works.md) is the source for each step and for the comparison with a mailed ballot. The voters, candidates, trackers and totals on screen are fictional.

### A shot

A shot's file fills a layer with markup, then declares its movements against the cues.

```ts
export const sealed: Draw = (take) => {
  const { m, layer, art, plain, cue } = take;
  layer(column(take, 1) + art(put("phone", 1110, 540, phone("sealed-screen", screen), 1.12)));
  m.appear("phone", 0.2);                                // fade in and rise
  m.pop("env.seal", cue("seal") + 0.95);                 // stamp in
  m.to("parcel", { x: 520, y: -160 }, cue("send"), 1.4); // move, from wherever it is
};
```

- The frame is 1920 by 1080 and coordinates are its pixels.
- `put(name, x, y, drawing, scale)` places a drawing and names it. `m` moves named parts: `appear`, `vanish`, `pop`, `stroke` to draw a line, `type` and `count` for text, and `to` for anything else.
- Movements may be declared in any order. Each starts from wherever the part is at that moment.
- A frame depends only on its time. Nothing may read a clock or a random number, or the preview and the render would disagree.

To add a shot, add its entry to the storyboard, write `shots/<id>.ts` and list it in [shots/index.ts](shots/index.ts).

## Add voice-over, music and effects

Put sound files under [audio/](audio/). A file's name says when it plays, so nothing else has to be edited. `wav`, `mp3`, `m4a`, `aac`, `flac`, `ogg` and `opus` work.

| File | Plays |
| --- | --- |
| `audio/voice/<shot>.wav` | The narration of one shot, from that shot's first line |
| `audio/voice/<shot>.<n>.wav` | Line `n` of that shot alone, from that line's `at` |
| `audio/music.mp3` | Under the whole film. Looped if short, faded in and out, lowered while a voice speaks |
| `audio/effects/<shot>.<cue>.wav` | A sound effect at that cue of that shot |

For example `audio/voice/sealed.wav`, `audio/voice/compare.3.wav` and `audio/effects/sealed.seal.wav`.

The preview plays these in time with the picture, and `make video` mixes them into the file. Restart the preview after adding a file. The levels, the fades and how far the music drops under a voice are the `mix` numbers at the top of the storyboard. A file whose name matches no shot, line or cue is named in the render's output and left out.

**Recording the voice.** Run `make video-script` and read from `build/video/voiceover.md`, which lists each line with its time. Record one file a shot. Then play the preview and, where a sentence lands early or late, move that line's `at` and the cue beside it in the storyboard, or change the shot's `seconds`. The picture follows.

**Captions.** `safevote.srt` and `safevote.vtt` are generated from the same lines, so they stay in step with the storyboard. Upload one beside the video.

**Rights.** Commit only sound you may publish under the project's license, and say where it came from in the commit.

## Checks

The film's TypeScript is held to the same gate as the rest of the repository: `make check`.
