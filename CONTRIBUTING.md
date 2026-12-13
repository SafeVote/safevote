# Contributing to SafeVote

SafeVote is research software for verifiable remote voting. A change is ready for review when it meets every point below. Read [SafeVote in short](docs/in-short.md) and [How it works](docs/how-it-works.md) first and use the [glossary](docs/glossary.md) for terms.

## Before you start

- Install the prerequisites in the [developer guide](docs/development.md) and run `make doctor`.
- Run `make dev` once to see the voter journey you are changing.
- Read the [master plan](MASTER_PLAN.md) for the current milestone and priorities, and pick an ID from [open work](docs/open-work.md). Read its **Finish when** column before coding. When that check passes, keep the condition, mark the item **Done** and append `**Evidence.**` with a link to the result in place of any `**Progress.**` note. Put any follow-up under its own ID. See [how to close an item](docs/open-work.md#how-to-close-an-item). Open an issue before starting a large change.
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
- Implement voting rules once in Lean. Keep TypeScript focused on host integration. Run `make wasm-test` for the [browser core](wasm/README.md). For arithmetic changes, also run `make wasm-hacl` to compare the installed HACL* modules with portable Lean. Use `make format2-recording-test` to check fresh Format 2 ballots and totals in native Lean and browser Wasm. Run `make fuzz` to compare edited Format 2 tallies across native Lean and Wasm and check receipt outcomes. For changes to ballot selection or counting, run the [fresh elections](tests/fuzz/README.md#fresh-elections) too. Retain independent known answers.
- The [protocol models](specs/README.md) transcribe the checks of intake, retention, witnessing and writer handoff. Change the model in the same commit as the check and run `make spec`. For a change to recording, run `make spec-test` on SQLite and `make hosted-format2-test` on disposable PostgreSQL. Both exercise the [race between two valid submissions for the same revision](specs/mbt/revision-rival-runner.ts).
- Keep the [signed counterexample](tests/generate-views.ts) in which the guardians correctly decrypt the wrong set of ballots. They use East’s voided contest part in place of West’s surviving part. The [native](tests/test_amended_tally.ts) and [Wasm](wasm/test-admissions.ts) tally tests must both reject `substituted` with `proof.share`.

## Lean

- No `sorry`, no new `axiom` and no `native_decide`.
- `make proofs` must replay the library in a fresh kernel and pass the [axiom check](scripts/check-axioms.lean): no `axiom`, `sorry` or `native_decide`. Keep new modules reachable from [SafeVote.lean](SafeVote.lean).
- Keep the core pure: no network, clock, database or ledger dependency.

## Data and secrets

- Use synthetic voters, choices and elections only.
- Never commit private keys, passphrases, session links, voter data, voter-to-key mappings or real receipts. Keep them out of issues, logs and screenshots too.
- Generated election directories and build output stay out of Git.

## User-visible text

- Use the [catalogue for each interface](ui/i18n/README.md). The hosted voter uses [typed messages](ui/i18n/voter.ts) with English and Spanish catalogues. The organizer action panel defines its catalogue in the view. Use message keys in the markup.
- Write plain, short sentences. Use the public terms in the [glossary](docs/glossary.md), such as "election code".
- Never tell a voter more than the evidence supports. Accepted, pending, counted and superseded are different states.

## Interfaces

- Keep what an interface does apart from what draws it. Follow the existing `logic/` and `view/` folders or the standalone `session.ts` and `view.tsx` layout. The linter checks imports and access to browser APIs. Read [how the interfaces are built](docs/interfaces.md) before changing one.
- Give every component, every screen and every condition of a screen worth looking at a story under [ui/storybook](ui/storybook/). `make screens-test` checks each story and writes its pictures to `build/screens/`.
- A test of an interface asserts behaviour, security or accessibility. Do not assert wording, layout or colour, and do not find a control by its wording. Test behaviour on the logic, without a browser, wherever that is possible.
- Show an interface change with pictures from before and after. `make screens-test AGAINST=<folder of an earlier run>` writes them side by side.

## Browsers

- Browser code must run on Chrome 111 and Safari 16.4. A voter may hold an older phone, so prefer the plainer API.
- `make web` checks bundles against the [list of unsupported library functions](scripts/browser-support.ts). Extend it when you learn of another.
- Treat site storage, passkeys and each host bridge as possibly absent, and say so to the voter in words they can act on.
- `make engines-test` runs voter retry storage and the developer rehearsal in WebKit. Run `make wasm-practice-test` for the [offline practice ballot](ui/README.md) in Chromium and WebKit.

## Accessibility

- Every flow must work with a keyboard and a screen reader on one phone-sized screen.
- Use native controls, visible focus, text for every state and announcements for asynchronous progress. Follow the rules in the [interface guide](ui/README.md).
- `make accessibility-test` and `make screens-test` must pass for interface changes. Automated checks do not replace testing with assistive technology, so describe what you tested by hand.

## Wire formats

- Use the [Format 2 specification](docs/spec/README.md) for the current integer profile. Existing Format 2 records, receipts and examples must keep verifying.
- A change to bytes, hash inputs or the meaning of a status needs a new version identifier, new examples and updates to the shared Lean verifier, independent test vectors and every affected [host client](docs/clients.md).

## Claims and documentation

Give readers a complete picture of the process before discussing its limits. For example, follow a sealed ballot from submission to a saved tracker, then show how the voter finds that tracker in the final count. Once readers know what each check does, explain which assumptions it depends on. Group related caveats where readers can act on them. Put any warning needed to use a tool safely before its first instruction.

- Record any change to what is proved, tested or assumed in the [assurance notes](docs/assurance.md): the implementation path, proof names, tests and remaining trust assumptions.
- Update the milestone table in the [master plan](MASTER_PLAN.md) when a capability or boundary changes.
- Do not overstate. Say what the evidence shows and what it relies on.

## Security issues

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).
