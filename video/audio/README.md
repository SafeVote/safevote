# Sound for the film

A file's name says when it plays. [The film's guide](../README.md#add-voice-over-music-and-effects) has the details.

| File | Plays |
| --- | --- |
| `voice/<shot>.wav` | The narration of one shot, from that shot's first line |
| `voice/<shot>.<n>.wav` | Line `n` of that shot alone |
| `music.mp3` | Under the whole film |
| `effects/<shot>.<cue>.wav` | A sound effect at that cue of that shot |

`make video-sound` generates the narration and the music under these names and lists what it made in `made.json`. Shot ids, lines and cues are in [storyboard.ts](../storyboard.ts). Commit only sound you may publish under the project's license.
