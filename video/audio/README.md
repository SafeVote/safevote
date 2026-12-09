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

The narration in `voice/` and `music.mp3` were generated with [Runway](https://runway.com) in December 2026, on a paid plan, from the lines and the music brief in the storyboard. The narrator is Runway's preset voice Elias. No recording of a person was supplied, and no one's voice was cloned.

Runway's [terms of use](https://runway.com/terms-of-use), as last updated on October 23, 2026, say that Runway does not claim ownership of what a user generates and does not restrict its commercial use. They also say that generated sound may not be unique and comes with no promise that it infringes no one's rights. Its [usage policy](https://runway.com/safety/usage-policy) forbids impersonating a person and using someone's voice without permission, and asks for no label on generated sound.

The files are offered under the project's [license](../../LICENSE) to the extent the project holds rights in them. If you replace a line, generate it the same way or record it yourself, and say which in the commit.
