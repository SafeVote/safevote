# Contributing to SafeVote

SafeVote is research software for verifiable remote voting. A change is ready for review when it meets every point below. Read [How it works](docs/how-it-works.md) first and use the [glossary](docs/glossary.md) for terms.

## Before you start

- Install the prerequisites in the [developer guide](docs/development.md) and run `make doctor`.
- Run `make dev` once to see the voter journey you are changing.
- Read the [master plan](MASTER_PLAN.md) for the current milestone and priorities, and [open work](docs/open-work.md) for what is waiting to be done. Open an issue before starting a large change.
- SafeVote is licensed under [MIT](LICENSE) and contributions are accepted under MIT. The archived Helios source and the vendored components keep their own licenses. See the [third-party notices](third_party/README.md). Do not copy code from the archived Helios tree, Belenios or any other source whose terms you have not checked. See the [reuse decisions](docs/protocol-review.md).

Implement protocol decisions, ballot construction and verification in [the shared Lean core](docs/shared-core.md). Bind the native or Wasm build from the host. Keep TypeScript for platform code, orchestration, views and independent tests. Document a measured blocker and retirement condition before introducing another implementation.

## The gate: `make check`

`make check` must pass. CI runs it on every pull request.

- **Strict TypeScript.** The compiler runs with `strict`, `isolatedDeclarations`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Give every exported value an explicit type. Use erasable syntax only and include the `.ts` suffix on imports.
- **Type-aware oxlint, warnings denied.** No `any`, no non-null assertions (`!`), no floating promises and no unsafe use of untyped values.
- **No unexplained suppressions.** Avoid `@ts-expect-error`, `oxlint-disable` and type assertions. If one is unavoidable, keep it to a single line and say why in a comment beside it.
- **oxfmt formatting.** Run `make format` before committing. Do not hand-format.

## Tests

Run the checks for the kind of change you made. The table in the [developer guide](docs/development.md#edit-and-test) lists them by area. At a minimum run `make test` for core, wire or Lean changes and `make ui-test` for TypeScript that touches verification.

- Add a test with every behavior change. For a verification rule, add a negative case that must be rejected.
- For the running format, keep Lean and the transitional TypeScript reference in agreement. Run `make wasm-test wasm-recount-test` for both modes of the [browser core](wasm/README.md). Implement new format rules in Lean only. `make test` gives both recounts the same edited records and fails if one accepts what the other refuses. Run `make fuzz` after changing either.
- The [protocol models](specs/README.md) transcribe the checks of intake, retention, witnessing and writer handoff. Change the model in the same commit as the check. `make spec` must pass, and `make spec-test` after a change to the local intake.
- Keep the counterexample in [tests/test_box.ts](tests/test_box.ts) in which both verifiers reject a valid decryption of the wrong set of ballots.

## Lean

- No `sorry`, no new `axiom` and no `native_decide`.
- `make proofs` must replay the library in a fresh kernel and pass the [axiom check](scripts/check-axioms.lean): no `axiom`, `sorry` or `native_decide`. Keep new modules reachable from [SafeVote.lean](SafeVote.lean).
- Keep the core pure: no network, clock, database or ledger dependency.

## Data and secrets

- Use synthetic voters, choices and elections only.
- Never commit private keys, passphrases, session links, voter data, voter-to-key mappings or real receipts. Keep them out of issues, logs and screenshots too.
- Generated election directories and build output stay out of Git.

## User-visible text

- Put every string a voter or organizer can read in the translation catalogue under [ui/i18n](ui/i18n/). Do not hard-code text in components.
- Write plain, short sentences. Use the public terms in the [glossary](docs/glossary.md), such as "election code".
- Never tell a voter more than the evidence supports. Accepted, pending, counted and superseded are different states.

## Interfaces

- Keep what an interface does apart from what draws it. Logic goes under a `logic/` folder and views under a `view/` folder, and the linter refuses a file that crosses the line. Read [how the interfaces are built](docs/interfaces.md) before changing one.
- Give every component, every screen and every condition of a screen worth looking at a story under [ui/storybook](ui/storybook/). `make screens-test` checks each story and writes its pictures to `build/screens/`.
- A test of an interface asserts behaviour, security or accessibility. Do not assert wording, layout or colour, and do not find a control by its wording. Test behaviour on the logic, without a browser, wherever that is possible.
- Show an interface change with pictures from before and after. `make screens-test AGAINST=<folder of an earlier run>` writes them side by side.

## Browsers

- Browser code must run on Chrome 111 and Safari 16.4. A voter may hold an older phone, so prefer the plainer API.
- `make web` rejects a bundle that names a library function those browsers lack. Extend the list in [scripts/build-web.ts](scripts/build-web.ts) when you learn of another.
- Treat site storage, passkeys and each host bridge as possibly absent, and say so to the voter in words they can act on.
- `make engines-test` runs the voter, practice desk and rehearsal journeys in WebKit, the engine of every browser on an iPhone. Run it after changing client code.

## Accessibility

- Every flow must work with a keyboard and a screen reader on one phone-sized screen.
- Use native controls, visible focus, text for every state and announcements for asynchronous progress. Follow the rules in the [interface guide](ui/README.md).
- `make accessibility-test` and `make screens-test` must pass for interface changes. Automated checks do not replace testing with assistive technology, so describe what you tested by hand.

## Wire formats

- The [public record format](docs/box-wire.md) and the [request contract](docs/wire.md) are stable. Existing records, receipts and examples must keep verifying.
- A change to bytes, hash inputs or the meaning of a status needs a new version identifier, new examples and updates to both verifiers and every [host client](docs/clients.md).

## Claims and documentation

- Record any change to what is proved, tested or assumed in the [assurance notes](docs/assurance.md): the implementation path, proof names, tests and remaining trust assumptions.
- Update the milestone table in the [master plan](MASTER_PLAN.md) when a capability or boundary changes.
- Do not overstate. Say what the evidence shows and what it relies on.

## Security issues

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).
