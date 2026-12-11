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
// The film opens on a question: how do you know your vote was counted? Then it is one argument
// in three parts: the polling booth is the standard, a ballot in the mail leaves that room, and
// SafeVote makes a ballot from home checkable in five steps. What is not solved yet is in the
// repository, not in the film.
//
// Every sentence must stay true of the software as it is. docs/how-it-works.md is the source.
import type { Film } from "./engine/film.ts";

/** The SafeVote explainer. */
export const film: Film = {
  title: "SafeVote",
  width: 1920,
  height: 1080,
  fps: 30,
  pace: 3.2,
  mix: { voice: 1.3, music: 0.33, effects: 0.6, duck: 5, musicIn: 1.5, musicOut: 3 },
  brief: {
    // Jacqueline is not one of the preset voices `make video-sound` can ask for: see audio/README.md.
    voice: "Jacqueline",
    speed: 1,
    music:
      "Calm, hopeful instrumental underscore for a short explainer about civic technology. " +
      "Warm felt piano and soft sustained strings over a light, steady pulse at about 90 beats " +
      "a minute. Thoughtful at the start, a little uneasy in the first third, then opening up " +
      "and resolving warmly at the end. No vocals and no drums.",
  },
  shots: [
    {
      id: "hook",
      title: "The question",
      seconds: 6.6,
      mark: false,
      voice: [
        { at: 0.35, say: "You voted. Was your vote counted?" },
        { at: 2.95, say: "SafeVote is open-source software built to answer that." },
      ],
      words: {
        you: "You voted.",
        ask: "Was your vote *counted?*",
        name: "SafeVote",
        note: "Open-source software built to answer that.",
      },
      cues: { cast: 0.75, ask: 1.4, name: 2.95 },
    },
    {
      id: "booth",
      title: "The polling booth",
      seconds: 15.85,
      mark: false,
      voice: [
        { at: 0.35, say: "The gold standard is voting in person." },
        {
          at: 3.4,
          say: "Your name is checked. You vote alone. Your ballot goes into a box everyone can watch.",
        },
        { at: 8.75, say: "In many countries, ink on your finger says: once." },
        { at: 12.7, say: "And the count happens that night, in the open." },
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
      cues: { roll: 3.4, alone: 4.8, box: 5.95, ink: 8.75, count: 12.7, foot: 14.3 },
    },
    {
      id: "mail",
      title: "A ballot in the mail",
      seconds: 16.5,
      mark: false,
      voice: [
        { at: 0.35, say: "A ballot in the mail leaves that room." },
        {
          at: 3,
          say: "It passes through other hands. A handwriting check can reject it. The count can run for days.",
        },
        { at: 9.2, say: "Tracking says an envelope arrived, not that your vote was counted." },
        { at: 13.15, say: "What you cannot see, you have to trust." },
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
      cues: { go: 0.85, hands: 3, match: 4.9, days: 7, arrive: 9.2, counted: 11.25, foot: 13.15 },
    },
    {
      id: "title",
      title: "SafeVote",
      seconds: 5.15,
      mark: false,
      voice: [
        { at: 0.35, say: "What if a ballot from home could be checked like one from the booth?" },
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
      cues: { logo: 0.3, first: 0.95, second: 2.15, pillars: 3.2 },
    },
    {
      id: "sealed",
      title: "Sealed and signed",
      seconds: 8.7,
      mark: true,
      voice: [
        { at: 0.35, say: "Your choices are sealed on your phone and signed with your own key." },
        { at: 4.5, say: "One ballot counts per key. That is the ink on your finger." },
      ],
      words: {
        kicker: "How it works · 1 of 5",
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
      cues: { mark: 0.4, seal: 1.3, sign: 2.55, send: 3.55, locked: 5.05, one: 4.55 },
    },
    {
      id: "proof",
      title: "A proof with every ballot",
      seconds: 6.8,
      mark: true,
      voice: [
        { at: 0.35, say: "A proof travels with your ballot." },
        { at: 2.6, say: "It shows the ballot is valid, and nothing about your choice." },
      ],
      words: {
        kicker: "How it works · 2 of 5",
        heading: "Every ballot proves it is valid",
        lede: "A proof travels with your sealed ballot. Anyone can check it, and it shows nothing about your choice.",
        tag: "PROOF",
        checker: "anyone can check",
        rule: "one answer per question",
        hidden: "your choice: not shown",
        valid: "✓ valid ballot",
        nothing: "The proof shows nothing about your choice",
      },
      cues: { ballot: 0.3, proof: 0.8, check: 2.6, valid: 3.75, hidden: 4.5 },
    },
    {
      id: "sum",
      title: "Counted without being opened",
      seconds: 8,
      mark: true,
      voice: [
        { at: 0.35, say: "Ballots are added up while still sealed." },
        { at: 3.05, say: "The key holders open only the totals, and prove they did it right." },
      ],
      words: {
        kicker: "How it works · 3 of 5",
        heading: "Counted without being opened",
        lede: "The sealed ballots are added together. The key holders open only the totals.",
        total: "The totals",
        still: "still sealed",
        first: "River Chen    5,204",
        second: "Alex Taylor   4,871",
        holders: "The key holders",
        proven: "Opened with a proof anyone can check",
      },
      cues: { ballots: 0.3, add: 1.05, keys: 3.05, open: 4.15, proven: 5.6 },
    },
    {
      id: "recount",
      title: "A count anyone can recount",
      seconds: 12.75,
      mark: true,
      voice: [
        { at: 0.35, say: "The whole election is one public file, and anyone can recount it." },
        { at: 5.25, say: "Change one number, and the verifier rejects it." },
        { at: 8.4, say: "The counting rules are proven in Lean 4 and checked by machine." },
      ],
      words: {
        kicker: "How it works · 4 of 5",
        heading: "A count anyone can recount",
        lede: "The whole election is one public file. Anyone can run the verifier on their own copy.",
        file: "record.svt",
        fileNote: "the public record",
        mine: "Your copy",
        observer: "An observer’s copy",
        reading: "reading record.svt",
        first: "River Chen    5,204",
        second: "Alex Taylor   4,871",
        verified: "✓ verified recount",
        changed: "one number changed",
        rejected: "✗ rejected",
        proven: "The counting rules are proven in Lean 4",
      },
      cues: {
        file: 0.4,
        copy: 1.3,
        run: 2.25,
        verified: 3.3,
        tamper: 5.25,
        rejected: 6.75,
        proven: 8.4,
      },
    },
    {
      id: "counted",
      title: "A receipt you can check",
      seconds: 8.55,
      mark: true,
      voice: [
        { at: 0.35, say: "You get a receipt that says nothing about how you voted." },
        { at: 3.8, say: "After the close, you check it against the public record." },
        { at: 7, say: "Counted." },
      ],
      words: {
        kicker: "How it works · 5 of 5",
        heading: "A receipt you can check",
        lede: "It proves your ballot was accepted. After the close, you match it against the public record.",
        receipt: "RECEIPT",
        position: "position  0042",
        tracker: "tracker   9f3a…c21e",
        none: "No choices on it",
        record: "The final record",
        answer: "Counted",
      },
      cues: { receipt: 0.4, none: 1.75, record: 3.8, match: 4.85, line: 5.8, counted: 7 },
    },
    {
      id: "outro",
      title: "We will know",
      seconds: 10.4,
      mark: false,
      voice: [
        {
          at: 0.35,
          say: "So you know your vote was counted, who voted, and what the outcome was.",
        },
        { at: 4.75, say: "SafeVote is open-source research software. Help us build it." },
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
        site: "safevote.org",
        address: "github.com/SafeVote/safevote",
        small: "Research software for synthetic elections. Not approved for binding elections.",
      },
      cues: { lead: 0.35, know1: 0.85, know2: 2.2, know3: 2.95, card: 4.75, call: 7.2 },
    },
  ],
};
