# Open work

SafeVote is heading for a first **developer preview**: a release for developers to run, read and build on. It is not for production and not for binding elections. This page lists the work that remains open, so that anyone can see where the project stands and take something up.

The [master plan](../MASTER_PLAN.md) records what works today and the evidence for it. The [contributing guide](../CONTRIBUTING.md) is the standard a change must meet. Open an issue before you start a large item, so that two people do not do the same work.

Each item says what is open, what is already known and where to start. Sizes are rough: **small** is days, **medium** is weeks, **large** is a project of its own.

## What is fixed

These decide many of the questions below.

1. **Anyone can check the count.** Given the published voter list, every step from "my ballot is in the record" to the announced totals can be checked by anyone from the public record. No step rests on a restricted set of verifiers, or on a signed statement in place of a check.
2. **SafeVote sets the rules and makes them public. The election authority chooses.** Where reasonable alternatives trade one property for another, each is a registered option. The election's definition declares the one in use, the verifier refuses a record that departs from it, and the documentation states what each option rests on. Anyone can read the rules of an election, and experts can compare the options. An option that gives up the first point is not registered.
3. **The next format's cryptography is chosen against two adversaries at once.** One can break today's common sizes, such as RSA-2048 and 256-bit curves. For the other, factoring and discrete logarithms are easy at every size. Where two families of mathematics are combined, a break must need both, and no lattice scheme stands alone under a property.
4. **The voter's side stays ordinary.** A current phone and browser, one gesture, no wait a voter would notice. Passkeys and secure hardware are used as the platform provides them.
5. **Synthetic data only.** Fictional voters, choices and elections, in code, tests, issues and pictures.

## The developer preview

The preview is the state of `main` at a tagged commit, with:

- the running record format `sv-box-1`: the local rehearsal (`make dev`), offline verification (`make verify`), the hosted path and the interfaces, as the [master plan](../MASTER_PLAN.md#active-engineering-milestone) describes them;
- the [draft of the next record format](spec/README.md), which is not implemented yet;
- this list.

Before it is tagged:

- every item marked **in progress** below is either on `main` or described here as open;
- the README and the [security policy](../SECURITY.md) say what the release is and is not;
- a version, and notes on what the release contains;
- the [decisions for the maintainers](#decisions-for-the-maintainers) that a release needs.

## The next record format

The [format 2 draft](spec/README.md) is the contract for the next record format. The code still writes and reads `sv-box-1`, and format 2 does not have to read `sv-box-1` records.

- **Review the draft.** Seven clauses wait for measurements or studies, and fifteen review points are open. Both lists are in the draft: [pending clauses](spec/README.md#pending-clauses) and [open review points](spec/README.md#open-review-points). A revision that settles the signature types, the digest rule, the share transport and several review points is **in progress**. Each remaining point is small. Needs careful reading and, for some, cryptography.
- **Building blocks.** **In progress**, not on `main` yet: the deterministic CBOR codec with a proof that a value has one encoding; the Merkle log with checkpoints and cosignatures; Lean proofs that no longer assume one fixed group; Lean verifiers for the new signature algorithms; a prototype proof of shuffle.
- **The curve suite.** Decided by measurement in December 2026: one curve suite, NIST P-384 with SHA-512. P-521 is reserved and not offered, there is no 256-bit curve suite, and the integer group stays as the reference suite. On a laptop slowed to stand in for a low-end phone, sealing and self-checking a ballot of 28 contests took 2.5 to 3.9 s on P-384 and a ballot of 100 contests 10 to 15 s, against about 40 s and 160 s with today's code. A sealed ballot is about a quarter of the size. Open, each small to medium:
  - Measure on real phones. No phone was measured, and WebKit cannot be slowed down for a test.
  - Seal each contest in the background as the voter leaves it, and combine the multiplications of the device's own check, which is three quarters of the wait.
  - Constant-time arithmetic on the device. JavaScript big integers are not constant-time, today's code uses them too, and no audited WebAssembly P-384 was found.
  - The curve in Lean. In trial work outside the repository, the primality of the group orders was checked in the kernel and the addition law was proven to stay on the curve. Associativity and the number of points are not proven anywhere yet. Per option the Lean recount on P-384 costs about 1.5 times the integer group, and the Lean recount has never been run on a large record.
  - How the text of a write-in is embedded into points.
  - Bring the comparison's bench code and that trial work into the repository, so that others can repeat the measurements and build on the proofs.
- **The ballot and the record.** The format 2 ballot, its proofs, the lifecycle rows and both recounts, in Lean and in TypeScript, with the soundness theorems carried over. Starts when the building blocks are in. Large. Needs Lean and TypeScript.
- **Test vectors.** [Chapter 14](spec/14-test-vectors.md) is a plan. The vectors themselves come with the implementation. Medium.
- **Import and export.** The draft's definition takes its names from the NIST common data formats. Reading an election definition from them and writing results and cast vote records to them is open. Medium.
- **Services and clients.** Move the intake, the hosted path, the organizer site, the voter site and the five host clients to format 2. Large, and last.
- **A second verifier.** A verifier written by someone else from the specification alone is the test of the specification. Large, and best done outside the project.

## Long-term secrecy of the ballot

Today every sealed ballot is published, which is what lets anyone recount the election. The seal rests on discrete logarithms in one group. Someone who keeps a copy of the record could open the ballots after a later break of that group, and learn how each voting key voted. The count cannot be changed that way.

Closing this without giving up the first fixed point is open design work. The next format will register ballot types as options, each publicly verifiable, each stating what the secrecy of the ballot and the soundness of the count rest on. A note on the options and their open problems is **in progress**.

## Choices an election authority makes

Which rules become declared options, which alternatives are reasonable to register, how an election's rules are shown to a voter in plain words, and which bundles of choices suit which kind of authority. A study is **in progress**. The draft's [definition and policy chapter](spec/04-definition-policy.md) has the fields that exist so far.

## Interfaces

Read [how the interfaces are built](interfaces.md) first: what an interface does is kept apart from what draws it.

- **Put the voter site on its new logic.** The voter site has its states, its intents, a view for every screen and stories for all of them. The page voters open still runs the earlier client. The logic behind ports, with tests that need no browser, is **in progress**. Then the page changes host and the browser journeys shrink to what needs a browser. Medium.
- **The practice desk, the rehearsal and the organizer site** still mix logic and markup. Move them one at a time, following the voter site. Medium each.
- **A second language.** The catalogues under [ui/i18n](../ui/i18n/README.md) hold English only. Adding a language tests every string, plural and date. Medium.
- **Native views.** The Swift and Kotlin hosts are shells around the web desk. Native views on the shared logic are open, and so is a single interface toolkit for every platform. An evaluation of one such toolkit in December 2026 concluded that it is too early to move. The separation of logic from views is what a later move needs.
- **People and devices.** Assess every flow with people who use assistive technology, and on physical phones. The automated checks do not replace this.

## Verifier and proofs

The [assurance notes](assurance.md) separate what is proven, what is tested and what is assumed. Open on the proof side:

- **The random-oracle step.** The theorems show that a false proof passes only if a hash equals one forced value. That this is unlikely is the usual argument about hash functions and is not formalised.
- **Ballot secrecy, the parser and the compiler** have no theorem.
- **Refusal codes.** The two recounts agree on every record tested, and name some refusals differently. The next format fixes the codes.
- **The protocol models** are transcriptions by hand. Only the local intake and the handoff findings are replayed against the code. [Models and findings](../specs/README.md)

## Intake and services

- **Two findings of the protocol models are open:** a clock that steps back reopens admission until the freeze, and the two intakes refuse the same request with different codes. [Findings 3 and 4](../specs/README.md#findings). A fix is **in progress**.
- **Known defects** in the organizer service and in sign-up are being verified and fixed, **in progress**. What is not fixed will be listed here.

## Builds and releases

- **Reproducible builds.** Measured on one machine in December 2026: the web bundles and the Lean verifier come out byte for byte identical across build directories, time zones, locales and two Node versions. The native library and the desk application carry build paths, and the container image and CI are not pinned. A first stage is **in progress**: a check that builds twice and compares, a manifest of hashes per release, pinned tools, and integrity attributes on the pages. After that: rebuilding and comparing in CI with signed provenance, a reproducible signed image, and a command that checks a deployment against a release. Not yet tried: a second machine, Linux, the container image, the Android application.

## Readiness for a real election

The preview is for developers. What a real election would need is listed elsewhere and is not repeated here: the [production readiness table](../MASTER_PLAN.md#production-readiness) for engineering, and the [readiness review](technical-readiness.md) for the exercises to run with election administrators, operators, accessibility specialists and security reviewers. [What this design does not solve](how-it-works.md#what-this-design-does-not-solve) lists the limits a voter should know.

## Decisions for the maintainers

- **When the repository becomes public.** Private vulnerability reporting, which the [security policy](../SECURITY.md) names, needs a public repository.
- **An outside examination** of the protocol and the code.
- **Which language comes second.**
- **A pilot partner**, and when format 2 is declared stable. The [readiness review](technical-readiness.md#decisions-to-request-from-a-pilot-partner) lists what to ask a partner.
