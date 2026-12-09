// What a storyboard is made of. video/storyboard.ts fills these in.

/** One sentence of narration, starting `at` seconds into its shot. */
export type Line = { readonly at: number; readonly say: string };

/** One scene of the film. */
export type Shot = {
  /** Names the shot's drawing in video/shots/ and its audio files in video/audio/. */
  readonly id: string;
  /** For the preview's list of shots. Never on screen. */
  readonly title: string;
  /** How long the shot lasts. */
  readonly seconds: number;
  /** Whether the small SafeVote mark sits in the corner during the shot. */
  readonly mark: boolean;
  /** The narration, in order. It becomes the voice-over script and the caption files. */
  readonly voice: readonly Line[];
  /** Every word on screen, by the name the drawing asks for. `*Stars*` mark an accent. */
  readonly words: Readonly<Record<string, string>>;
  /** When each beat of the drawing happens, in seconds into the shot. */
  readonly cues: Readonly<Record<string, number>>;
};

/** How loud each kind of sound is in the final mix. 1 leaves a recording as it is. */
export type Mix = {
  readonly voice: number;
  readonly music: number;
  readonly effects: number;
  /** How much the music drops while someone speaks: 1 is not at all, 8 is a lot. */
  readonly duck: number;
  /** Seconds of fade at the start and at the end of the music. */
  readonly musicIn: number;
  readonly musicOut: number;
};

/** What `make video-sound` asks Runway to make. */
export type Brief = {
  /** The preset voice that reads the narration. */
  readonly voice: string;
  /** How fast it reads. 1 is the voice's own pace. */
  readonly speed: number;
  /** The music, described by its mood and instruments. */
  readonly music: string;
};

/** The whole film. */
export type Film = {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** The speaking rate the timing check assumes, in words a second. */
  readonly pace: number;
  readonly mix: Mix;
  readonly brief: Brief;
  readonly shots: readonly Shot[];
};
