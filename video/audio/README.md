# Sound for the film

A file's name says when it plays. [The film's guide](../README.md#add-voice-over-music-and-effects) has the details.

| File | Plays |
| --- | --- |
| `voice/<shot>.wav` | The narration of one shot, from that shot's first line |
| `voice/<shot>.<n>.wav` | Line `n` of that shot alone |
| `music.mp3` | Under the whole film |
| `effects/<shot>.<cue>.wav` | A sound effect at that cue of that shot |

A sound file can also be an `.mp3`, as the generated ones are. `make video-sound` generates the narration and the music under these names and lists what it made in `made.json`. Shot ids, lines and cues are in [storyboard.ts](../storyboard.ts). Commit only sound you may publish under the project's license.

## Where this sound came from

The narration in `voice/` and `music.mp3` were generated with [Runway](https://runway.com) in December 2026, on a paid plan, from the lines and the music brief in the storyboard. No recording of a person was supplied, and no one's voice was cloned.

### Narration

Jacqueline reads 25 lines across 10 shots. The 99.3-second cut fixes the words, each line’s start and each shot’s duration. The 26th file in the original sound manifest is the music. The original editor recorded one take per shot using Runway’s connector on a paid plan, with the Cartesia Sonic 3.6 stock voice Jacqueline and the emotion set to excited. The edit history records the generation and how the takes were cut. [Original narration commit](https://github.com/SafeVote/safevote/commit/4fc78e1d2f701ffbbf7892c9f9bb9b8fb1c409036ac667a8b91147c6fedd3897) · [Pinned storyboard](https://github.com/SafeVote/safevote/blob/988f6b5c7b96b1d3b46a812012cdcf933bdb7342c023723d95caac2464b8413a/video/storyboard.ts)

**To record a replacement take**

1. Run `make video-script` and open `build/video/voiceover.md`. Copy the spoken lines for one complete shot, in order, with a blank line between them. Keep times and shot headings out of the text to be spoken.
2. In the Runway connector, use `generate_speech` with `model` set to `cartesia-sonic-3.6`, `voice` to `Jacqueline` and `emotion` to `excited`. Supply the shot’s words in `text`. This is the paid step. Save the returned take in a scratch directory.
3. Listen for the pauses in the new take and split it there with ffmpeg. Save the first line as `voice/<shot>.1.mp3`, the second as `voice/<shot>.2.mp3`, and so on. The playback start for each file comes from the storyboard. If the reading is too long for a slot, adjust the take and listen again.
4. Put those files into the copy of `video/audio/voice/` you are editing. From that checkout’s root, run `make video-sound VIDEO="--adopt"`. Adoption processes the sound files present, can trim trailing silence on narration, writes `made.json`, and prints start, available time and measured duration for each line. Check that every expected line appears and the report ends with “Every line fits its slot.” Listen to the shot in `make video-preview`.

**To check the route offline**

With the project’s Node dependencies, ffmpeg and ffprobe installed, run this from the repository root.

```sh
node tests/test_video_narration.ts
```

The rehearsal copies the 25 tracked clips into a temporary directory with a fresh manifest, adopts them, checks each file against its slot and compares the audio bytes before and after. It runs the same CLI as `make video-sound`. A voice-only dry run keeps all 25 clips. A forced voice-only dry run lists the 25 exact lines it would request. The test pins the spoken words and timing to the storyboard above. It exercised the committed Jacqueline recordings locally. The original recording commit supplies the evidence for connector generation. [Rehearsal source](../../tests/test_video_narration.ts)

For a read-only list in a checkout with its sound manifest, use `make video-sound VIDEO="--voice --force --dry"`. Run `--adopt` separately in the editing copy because adoption writes files even when `--dry` is present. The CLI’s speech generator uses ElevenLabs preset voices. Jacqueline takes come through the connector. Adoption records their request fingerprints for later CLI runs. The filenames place each line on the renderer’s existing schedule.

### Original release

The track was generated for an earlier, shorter cut of the film with Runway's music model, from the brief in the storyboard. For the present cut it was slowed by about six percent with `ffmpeg` (`atempo`), so that it spans the film without repeating.

Runway's [terms of use](https://runway.com/terms-of-use), as last updated on October 23, 2026, say that Runway does not claim ownership of what a user generates and does not restrict its commercial use. They also say that generated sound may not be unique and comes with no promise that it infringes no one's rights. Its [usage policy](https://runway.com/safety/usage-policy) forbids impersonating a person and using someone's voice without permission, and asks for no label on generated sound.

The files are offered under the project's [license](../../LICENSE) to the extent the project holds rights in them. If you replace a line, generate it the same way or record it yourself, and say which in the commit.

## In Plain Sight

Run `make video-scored` to hear the full 99.3-second film with the new piano and string score in `build/video/safevote-scored.mp4`. Run `make video-score` for the instrumental track alone in `build/video/score.wav`. The usual `make video` and the published film keep their existing music.

A two-beat pickup leads into 37 bars. A short piano question returns as the SafeVote mark appears. Lower strings carry the mail sequence. The five steps share a pulse, and the final chord resolves under the invitation to contribute. The [arrangement](../engine/score.ts) takes its phrase lengths directly from the storyboard. A [local synthesizer](../score.ts) renders all 404 notes as stereo PCM at 48 kHz. All instruments are generated from oscillators. The score uses no samples, external service or time stretching.

### Render check

The [renderer](../render.ts) used the same 25 voice clips, mix settings and 2,979 frames at 30 fps. Both tracks start at zero and run for 99.300 seconds. The score contains 4,766,400 stereo sample frames. Two local renders of the WAV on macOS arm64 with Node 24.24.0 produced the same SHA-256, `65e3d2594f906b72e8990d8db9738f547650ec1af152ad10f8c79c6147581996`. The mixed film measured −17.4 LUFS integrated and −1.5 dBTP.

Run these checks with the film prerequisites installed. The [timing test](../../tests/test_video.ts) also runs under `make ui-test`.

```sh
make video-score-test
make video-scored
ffprobe -v error -show_entries stream=codec_name,duration,start_time,nb_frames,sample_rate,channels -of compact build/video/safevote-scored.mp4
ffmpeg -hide_banner -nostats -i build/video/safevote-scored.mp4 -vn -af ebur128=peak=true -f null -
```
