# The SafeVote film

A motion-graphics explainer of about a minute and forty seconds. It opens on a question, how do you know your vote was counted, and then makes one argument in three parts: a ballot cast in a polling booth is the standard, a ballot in the mail leaves that room, and SafeVote makes a ballot from home checkable in five steps, the same five as [SafeVote in short](../docs/in-short.md). It ends by inviting developers to help. What is not solved yet is left to the repository. It is written for people who might join the project.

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

```sh
make video
```

This writes the finished film, with its narration and music, to `build/video/safevote.mp4`. It needs `ffmpeg` on the path and Chrome, Brave, Chromium or Edge installed. The renderer finds the browser by itself. Set `CHROMIUM` to a browser's program to choose one.

| Command | Writes to `build/video/` |
| --- | --- |
| `make video` | `safevote.mp4`, 1920 by 1080 at 30 frames a second, with any sound mixed in |
| `make video-score` | `score.wav`, the [original piano and strings score](audio/README.md#in-plain-sight) for the 99.3-second cut |
| `make video-scored` | `safevote-scored.mp4`, the complete film with the new score and the same narration |
| `make video-score-test` | Rebuilds the score and checks the narration in a temporary directory |
| `make video VIDEO="--shot sealed"` | `safevote-sealed.mp4`, one shot, for a quick look at a change |
| `make video VIDEO="--from 40 --to 55"` | That span of the film |
| `make video VIDEO="--scale 2"` | `safevote-2160p.mp4`, 3840 by 2160 |
| `make video-stills` | `stills/`, one picture near the end of each shot, and `stills/sheet.jpg` with all of them |
| `make video-stills VIDEO="--at 12,40.5"` | A picture of each of those seconds |
| `make video-script` | `voiceover.md`, `safevote.srt` and `safevote.vtt`, and a timing table in the terminal |

A full render takes a few minutes. Nothing under `build/` is kept in Git.

### Show it on GitHub

The film at the top of the repository's [README](../README.md) is an upload, not a file in Git. GitHub plays a video in a README only from its own uploads. To replace it after a change:

1. Run `make video`, then `make video-web`. The second writes `build/video/safevote-web.mp4`, a copy of about 7 MB. GitHub takes up to 10 MB on a free plan.
2. On github.com, drag that file into the text box of a new issue or of the README's editor. GitHub uploads it and writes an address that starts `https://github.com/user-attachments/assets/`. The issue need not be submitted.
3. Put that address on a line of its own in the README, in place of the old one.

### A change to the pictures alone

A redrawn picture must not move anything in time or sound. The finished film is the full render with narration and music. A silent or partial render is only a way to look at a change.

| Check | How |
| --- | --- |
| Timing, narration and music are untouched | `git diff --stat -- video/storyboard.ts video/audio` prints nothing |
| The picture looks right at the moments it changes | `make video-stills VIDEO="--at 24.8,57.5"`, with the seconds you need |
| The film is as long as before | The last line of `make video` gives the length and the number of sound files. Both match the render before the change |
| The usual checks | `make check` |

Edit only [shots/](shots/) and [art/kit.ts](art/kit.ts) for such a change. A drawing a shot moves keeps its part names, such as `finger.ink`: the shot's movements find it by them.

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
| [sound.ts](sound.ts) | Generates the narration and the music from the storyboard | Rarely |
| [player.ts](player.ts), [site.ts](site.ts), [preview.ts](preview.ts), [render.ts](render.ts) | The preview page and the renderer | Rarely |

### The storyboard

One entry a shot. A shot's `id` names its drawing in `shots/` and its sound files.

```ts
{
  id: "sealed",
  seconds: 12.5,                     // how long the shot lasts
  voice: [{ at: 0.5, say: "…" }],    // narration, and when each line starts
  words: { heading: "…" },           // every word on screen, *stars* for the accent colour
  cues: { mark: 0.8, seal: 2.2 },    // when each beat of the drawing happens
}
```

Times are seconds from the start of the shot. The shots play in the order written, so changing one `seconds` moves everything after it, and no other file holds a time of the film. To cut a shot, delete its entry. To reorder, move it.

`make video-script` and every render check the narration against the timing. A line that cannot be spoken before the next line or the end of the shot, at the `pace` set at the top of the storyboard, is reported.

**Scope of the film.** The film illustrates the intended phone experience. The current Format 2 rehearsal uses temporary signing processes on the test host. Its receipt identifies a ballot within signed evidence. It carries no signature of its own. Use the [glossary](../docs/glossary.md) when describing the running software. [How it works](../docs/how-it-works.md) is the source for each step and for the comparison with a mailed ballot. The voters, candidates, trackers and totals on screen are fictional.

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

For example `audio/voice/sealed.wav`, `audio/voice/mail.3.wav` and `audio/effects/sealed.seal.wav`.

The preview plays these in time with the picture, and `make video` mixes them into the file. Restart the preview after adding a file. The levels, the fades and how far the music drops under a voice are the `mix` numbers at the top of the storyboard. A file whose name matches no shot, line or cue is named in the render's output and left out.

**Generating the sound.** `make video-sound` asks [Runway](https://docs.dev.runwayml.com/) to read each line of narration and to compose the music, and saves them under the names above. It needs a Runway API key with credits, as `RUNWAYML_API_SECRET` in your shell or in a file named `.env` at the top of the repository, which Git ignores. The whole film costs well under a dollar.

| Command | Does |
| --- | --- |
| `make video-sound VIDEO="--dry"` | Lists what would be made, and sends nothing |
| `make video-sound VIDEO="--audition Eleanor,James,Rachel"` | Reads the film's opening in each voice into `build/video/voices/`, to choose one by ear |
| `make video-sound` | Makes the narration and the music. Only lines that changed since the last run are made again |
| `make video-sound VIDEO="--voice --force"` | A new take of every line |
| `make video-sound VIDEO="--adopt"` | Records sound files already in place as made from the storyboard as it is, ends each narration file just after its last word, and sends nothing. For sound made with Runway by another route, such as its connector |

**The narration in the repository was made another way.** It is Runway's voice Jacqueline, which `make video-sound` cannot ask for: the command requests one of Runway's ElevenLabs preset voices. [The sound's guide](audio/README.md#where-this-sound-came-from) says how the narration was recorded and how to replace a line of it. To generate with the command instead, set `brief.voice` to a preset such as Elias and run it with `--voice --force`.

The voice, its pace and the description of the music are `brief` at the top of the storyboard. After each run the script lists how long every line came out against the time the storyboard gives it. Where a line runs over, move the lines and cues after it later and lengthen the shot. A sound file you recorded yourself is never replaced: `video/audio/made.json` records which files the script made.

**Recording the voice.** Run `make video-script` and read from `build/video/voiceover.md`, which lists each line with its time. Record one file a shot. Then play the preview and, where a sentence lands early or late, move that line's `at` and the cue beside it in the storyboard, or change the shot's `seconds`. The picture follows.

**Captions.** `safevote.srt` and `safevote.vtt` are generated from the same lines, so they stay in step with the storyboard. Upload one beside the video.

**Rights.** Commit only sound you may publish under the project's license, and say where it came from in the commit. For generated sound, check the service's terms for commercial use first. The sound in the repository was generated with Runway: [its guide](audio/README.md#where-this-sound-came-from) records the terms it was made under.

## Checks

The film's TypeScript is held to the same gate as the rest of the repository: `make check`.
