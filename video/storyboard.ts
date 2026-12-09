// The storyboard: the one file to edit when the film's wording or timing changes.
//
// Each shot has
//   seconds  how long it lasts. The shots play in the order written here.
//   voice    the narration, each line with the second of the shot at which it starts.
//            `make video-script` turns these into the voice-over script and caption files.
//   words    every word on screen. `*Stars*` give a word the accent colour.
//   cues     when each beat of the drawing happens, in seconds into the shot.
//
// Moving a cue or changing `seconds` retimes the drawing in video/shots/<id>.ts. Nothing
// there holds a time of its own beyond small offsets from a cue. To fit a recorded voice,
// move the line's `at` and the cue beside it to where the words land.
//
// The film is one argument in three parts: the polling booth is the standard, a ballot in the
// mail leaves that room, and SafeVote makes a ballot from home checkable in three steps. What
// is not solved yet is in the repository, not in the film.
//
// Every sentence must stay true of the software as it is. docs/how-it-works.md is the source.
import type { Film } from "./engine/film.ts";

/** The SafeVote explainer. */
export const film: Film = {
  title: "SafeVote",
  width: 1920,
  height: 1080,
  fps: 30,
  pace: 2.6,
  mix: { voice: 1.7, music: 0.36, effects: 0.6, duck: 5, musicIn: 1.5, musicOut: 3 },
  brief: {
    voice: "Elias",
    speed: 1,
    music:
      "Calm, hopeful instrumental underscore for a short explainer about civic technology. " +
      "Warm felt piano and soft sustained strings over a light, steady pulse at about 90 beats " +
      "a minute. Thoughtful at the start, a little uneasy in the first third, then opening up " +
      "and resolving warmly at the end. No vocals and no drums.",
  },
  shots: [
    {
      id: "booth",
      title: "The polling booth",
      seconds: 21.5,
      mark: false,
      voice: [
        { at: 0.5, say: "Voting in person is still the gold standard." },
        { at: 4, say: "Your name is checked. You vote alone." },
        { at: 7.8, say: "Your ballot goes into a box everyone can watch." },
        { at: 11.9, say: "In many countries, ink on your finger says: once." },
        { at: 16.5, say: "And the count happens that night, in the open." },
      ],
      words: {
        kicker: "The gold standard",
        heading: "A ballot cast in person",
        roll: "Your name is checked",
        alone: "You vote alone",
        box: "A box everyone can watch",
        ink: "Ink on your finger: one vote each",
        count: "Counted that night, in the open",
        foot: "Everything happens where people can *see* it.",
      },
      cues: { roll: 4, alone: 5.8, box: 7.8, ink: 11.9, count: 16.5, foot: 18.9 },
    },
    {
      id: "mail",
      title: "A ballot in the mail",
      seconds: 21.5,
      mark: false,
      voice: [
        { at: 0.5, say: "A ballot in the mail leaves that room." },
        { at: 3.8, say: "It passes through other hands." },
        { at: 6.4, say: "A handwriting check can reject it." },
        { at: 9.2, say: "The count can run for days." },
        {
          at: 12,
          say: "Tracking says an envelope arrived, not that your vote was counted.",
        },
        { at: 17.2, say: "What you cannot see, you have to trust." },
      ],
      words: {
        kicker: "By mail",
        heading: "Then the ballot leaves the room",
        hands: "Passes through other hands",
        match: "A handwriting check can reject it",
        days: "The count can run for days",
        office: "Election office",
        tracking: "Tracking: envelope received",
        counted: "Counted?",
        foot: "What you cannot see, you have to *trust*.",
      },
      cues: { go: 1.2, hands: 3.8, match: 6.4, days: 9.2, arrive: 12, counted: 14.8, foot: 17.2 },
    },
    {
      id: "title",
      title: "SafeVote",
      seconds: 7.5,
      mark: false,
      voice: [
        {
          at: 0.5,
          say: "SafeVote asks: what if a ballot from home could be checked like one from the booth?",
        },
      ],
      words: {
        name: "SafeVote",
        first: "A ballot from home,",
        second: "checked like the booth.",
        one: "Secure",
        two: "Verifiable",
        three: "Mathematically proven",
        four: "Open source",
      },
      cues: { logo: 0.4, first: 1.8, second: 3.2, pillars: 4.6 },
    },
    {
      id: "sealed",
      title: "Sealed and signed",
      seconds: 12.7,
      mark: true,
      voice: [
        { at: 0.5, say: "Your choices are sealed on your phone before they leave it." },
        { at: 4.8, say: "Your own key signs them, and one ballot counts per key." },
        { at: 9.6, say: "That is the ink on your finger." },
      ],
      words: {
        kicker: "How it works · 1 of 3",
        heading: "Sealed and signed on your phone",
        lede: "Your choices are encrypted before they leave your device, and signed by a key on the locked voter list.",
        screen: "Your ballot",
        contest: "Mayor",
        first: "River Chen",
        second: "Alex Taylor",
        measure: "Measure A",
        yes: "Yes",
        no: "No",
        encrypted: "Encrypted on this phone",
        sent: "Sent, still sealed",
        signed: "Signed",
        signedNote: "with your own key",
        intake: "Intake service",
        intakeNote: "holds no key",
        one: "One ballot counts per key",
      },
      cues: { mark: 0.8, seal: 2.2, sign: 4.8, send: 6.8, locked: 8.4, one: 9.6 },
    },
    {
      id: "counted",
      title: "A receipt you can check",
      seconds: 12,
      mark: true,
      voice: [
        { at: 0.5, say: "You get a signed receipt that says nothing about how you voted." },
        { at: 5.2, say: "After the close, you check it against the public record." },
        { at: 9.3, say: "Counted." },
      ],
      words: {
        kicker: "How it works · 2 of 3",
        heading: "A receipt you can check",
        lede: "It proves your ballot was accepted. After the close, you match it against the public record.",
        receipt: "RECEIPT",
        position: "position  0042",
        tracker: "tracker   9f3a…c21e",
        none: "No choices on it",
        record: "The final record",
        answer: "Counted",
      },
      cues: { receipt: 0.8, none: 2.9, record: 5.2, match: 6.3, line: 7.7, counted: 9.3 },
    },
    {
      id: "recount",
      title: "A count anyone can recount",
      seconds: 17,
      mark: true,
      voice: [
        { at: 0.5, say: "The whole election is one public file, and anyone can recount it." },
        { at: 5.8, say: "Change one number, and both verifiers reject it." },
        {
          at: 10,
          say: "The counting rules are proven in Lean 4, and a machine re-checks every proof.",
        },
      ],
      words: {
        kicker: "How it works · 3 of 3",
        heading: "A count anyone can recount",
        lede: "The whole election is one public file. Two verifiers, written in different languages, must agree.",
        file: "record.ndjson",
        fileNote: "the public record",
        lean: "Lean 4 verifier",
        typescript: "TypeScript verifier",
        reading: "reading record.ndjson",
        first: "River Chen    5,204",
        second: "Alex Taylor   4,871",
        verified: "✓ verified recount",
        changed: "one number changed",
        rejected: "✗ rejected",
        proven: "The counting rules are proven in Lean 4",
      },
      cues: {
        file: 0.7,
        copy: 1.7,
        run: 2.9,
        verified: 4.3,
        tamper: 5.8,
        rejected: 7.5,
        proven: 10,
      },
    },
    {
      id: "outro",
      title: "We will know",
      seconds: 14.5,
      mark: false,
      voice: [
        {
          at: 0.5,
          say: "So you know your vote was counted, who voted, and what the outcome was.",
        },
        { at: 5.9, say: "SafeVote is open-source research software. Help us build it." },
      ],
      words: {
        lead: "An election you don’t have to take on trust",
        know1: "My vote was counted.",
        note1: "A signed receipt, checked against the public record.",
        know2: "Who voted.",
        note2: "Every counted ballot is signed by a key on the locked voter list.",
        know3: "What the outcome was.",
        note3: "One public file that anyone can recount.",
        name: "SafeVote",
        close: "Trust in democracy, *rebuilt on proof.*",
        call: "Help us build it",
        address: "github.com/SafeVote/safevote",
        small: "Research software for synthetic elections. Not approved for binding elections.",
      },
      cues: { lead: 0.4, know1: 1.2, know2: 2.8, know3: 3.9, card: 5.9, call: 8.4 },
    },
  ],
};
