# How the interfaces are built

SafeVote has four interfaces: the voter site, the organizer site, the practice desk and the developer rehearsal. Each one is made of three parts with a hard line between them. The line lets the same logic sit behind more than one interface: the SolidJS pages today, and later an [Exact](https://github.com/expo/exact) app, SwiftUI and Jetpack Compose. It also lets every screen be drawn, checked and photographed without a server, a key or a browser journey.

| Part | What it is | What it never does |
| --- | --- | --- |
| Logic | Everything the interface does: what the person may do next, what is sent, saved and checked, and what went wrong. Plain TypeScript. | Draw anything or hold a word a person reads. Touch the page, the network, storage, the clock or randomness except through a port. |
| View | What is on screen for one state. It sends an intent when the person acts. | Read or write anything but the state it is given. No network, storage, keys or files. |
| Host | The thin shell for one platform. It supplies the ports, starts the logic and mounts the view. | Decide anything. |

## The seam

[ui/session.ts](../ui/session.ts) defines the seam between logic and view. The logic of an interface is a session with three functions.

- `state()` returns the state now.
- `send(intent)` takes what the person asked for. Its promise resolves with the state once everything the intent set off has finished. It never rejects, because a failure is a state the person has to be shown.
- `subscribe(listener)` reports every later state, including the ones in between such as "sending".

**State** is what the person can see.

1. It is plain data that survives JSON unchanged. No functions, class instances, dates, byte arrays or `undefined`. A time is a number of seconds. Bytes are text.
2. It holds codes, not words. The state says `cause: "outside-window"` and the view turns that into a sentence from the [catalogue](../ui/i18n/README.md).
3. It holds only what is on screen. Keys, passphrases and the randomness of a ballot stay inside the session and never appear in a state. A state can therefore be logged, kept as a sample or photographed.
4. A question put to the person, progress, a problem at a field, where attention should go and whether leaving would lose something are all state. Every interface has to be able to show them, so none of them may live in one interface's code.
5. It is one closed union tagged by screen. A view that forgets a screen does not compile.

**An intent** is what the person asked for.

1. It is plain data, named for what the person wants, such as `ballot.cast`, and not for the control that was pressed.
2. It carries what the person typed. A file the person picked travels as a `Picked` reference. The host keeps the file and the logic reads it through a port.

## Ports

Whatever the logic needs from the platform is passed in when the session is created: the network, storage, the clock, randomness, the cryptographic library, the passkey vault, picked files, saving a file and the history of where the person has been. Each port is a small typed interface. The browser host implements the ports with `fetch`, site storage and the rest. A test implements them with fakes that record every call in order. Another platform implements them natively.

## Views

A view takes the state and `send`. Text that is still being typed, an open disclosure and hover belong to the view. Anything that decides what happens next, or that must survive leaving the screen, belongs to the state.

Every control a test presses carries a `data-testid` named after the intent it sends. Tests find controls by that name or by role, never by wording.

## Sample states and stories

Each interface keeps named sample states in a `fixtures.ts`: plain data, synthetic, one for every screen and for every condition of a screen worth looking at. A story draws one sample state. Other interfaces draw the same samples in their own previews, which is how two interfaces are compared.

The stories live in [ui/storybook](../ui/storybook/), a [Storybook](https://storybook.js.org) with its own locked packages that the shipped pages do not use. Stories whose title starts with `Components/` show one shared component. Every other story shows a whole screen.

## Where things live

An interface that follows this structure looks like the voter site will:

| Path | Holds |
| --- | --- |
| `remote/client/logic/` | The state, the intents, the ports and the session. `.ts` files only. |
| `remote/client/view/` | One view per screen. |
| `remote/client/fixtures.ts` | The sample states. |
| `remote/client.tsx` | The browser host. |
| `ui/storybook/stories/` | One story per shared component and per sample state. |

The linter holds the line, so `make check` fails when it is crossed.

- A file under a `logic/` folder may not import SolidJS, a `.tsx` file, a component, the catalogue or a view. It may not name `document`, `window`, `fetch`, site storage, `crypto`, `Date` or a timer.
- A file under a `view/` folder may import types from `logic/` and nothing else from it. It may not name `fetch`, site storage, `crypto`, `location`, `history` or `navigator`.

## Tests

| What is tested | Where | How |
| --- | --- | --- |
| Behaviour and security: what is saved before it is sent, what is checked before it is shown, what each failure leads to | Node tests of the logic with fake ports | Send intents, then compare the states and the recorded calls. No browser. |
| Every screen: it draws, passes the accessibility rules and fits a 320 px window | `make screens-test` | Each story is opened in a browser. |
| The parts joined to real services | One or two browser journeys for each interface | The journey a person takes, start to finish. |

A test of an interface asserts behaviour, security or accessibility. It does not assert wording, layout or colour, so the design can keep changing without tests being rewritten. Wording is reviewed in the catalogue and in the pictures.

## Pictures

- `make screens` serves every story at `http://127.0.0.1:6006` and redraws as you edit.
- `make screens-test` builds the stories, checks each one and writes a phone and a desktop picture of it. Open `build/screens/index.html` to see them all.
- `make screens-test AGAINST=<folder of an earlier run>` also writes `build/screens/changes.html`, which shows each picture that changed beside the one it replaced. Copy `build/screens` aside before a change to have something to compare with.
- CI keeps the pictures of every run as the `screens` artifact.

The pictures are for people to look at. Nothing compares a picture with an expected one.

## Which interfaces follow this

The shared components have stories. The four interfaces move to this structure one at a time, the voter site first. The [master plan](../MASTER_PLAN.md) records where each one stands.
