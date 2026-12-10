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
- **Building blocks.** **In progress**, not on `main` yet: the deterministic CBOR codec with a proof that a value has one encoding; Lean proofs that no longer assume one fixed group; Lean verifiers for the new signature algorithms.
- **The curve suite.** Decided by measurement in December 2026: one curve suite, NIST P-384 with SHA-512. P-521 is reserved and not offered, there is no 256-bit curve suite, and the integer group stays as the reference suite. On a laptop slowed to stand in for a low-end phone, sealing and self-checking a ballot of 28 contests took 2.5 to 3.9 s on P-384 and a ballot of 100 contests 10 to 15 s, against about 40 s and 160 s with today's code. A sealed ballot is about a quarter of the size. Open, each small to medium:
  - Measure on real phones. No phone was measured, and WebKit cannot be slowed down for a test.
  - Seal each contest in the background as the voter leaves it, and combine the multiplications of the device's own check, which is three quarters of the wait.
  - Constant-time arithmetic on the device. JavaScript big integers are not constant-time, today's code uses them too, and no audited WebAssembly P-384 was found.
  - The curve in Lean. In trial work outside the repository, the primality of the group orders was checked in the kernel and the addition law was proven to stay on the curve. Associativity and the number of points are not proven anywhere yet. Per option the Lean recount on P-384 costs about 1.5 times the integer group, and the Lean recount has never been run on a large record.
  - How the text of a write-in is embedded into points.
  - Bring the comparison's bench code and that trial work into the repository, so that others can repeat the measurements and build on the proofs.
- **The proof of shuffle.** The draft's open path opens every ballot after mixers have shuffled them, and each mixer proves its shuffle. A prover and a verifier for the proof of Terelius and Wikström are in `engine/shuffle.ts`: rows of ciphertexts under one permutation, any group behind an interface, the integer group first. Nothing uses it yet. [What its tests establish](assurance.md#verifiable-shuffle). Open:
  - **A proof that rests on the hash function alone.** An accepted proof of this kind shows a correct shuffle only while discrete logarithms are hard in the group at the time of mixing. A mixer who can take them can regroup marks into other ballots and keep every total, and comparing with the totals counted by addition does not show it. Two candidates are costed on paper. Opened copies of the shuffle have the same shape as the proofs the Lean theorems cover and assume nothing about the group. For one contest of 50,000 ballots they cost many hours per mixer on one thread and gigabytes of proof. Combining each row into one ciphertext first brings that to a few hours and a few hundred megabytes, and brings assumptions about the group back. A first draft exists outside the repository. A proof of Neff's kind costs close to the present one and needs an exact text, an analysis and a large Lean development first. The next format is to register shuffle proofs as options that state what each rests on. Small for a first proof by copies, large for the rest.
  - **Put it into the record.** The framing of the mixed rows, hash inputs in CBOR, a decoder for the proof, lists in chunks, the context a mix is bound to, test vectors. Medium.
  - **Lean.** A verifier, and the theorem that the opened ballots are the counted ballots when every shuffle is correct: medium. The extractor behind the proof's soundness needs matrices over the field of exponents: large.
  - **Speed.** One mixer on one thread, 50,000 ballots of one ciphertext, on the integer group: about 3 minutes to mix and prove and 6.5 to verify, and 47 minutes for each party to derive the generators. Open: work across cores and in streams, a cheaper check of the generators, and the curve suite as a second group. Medium.
  - **Independent test data.** The verifier's equations reproduce two proofs made by Verificatum. The comparison is run by hand and its data is not in the repository; bringing it in needs a look at its license. Known-answer vectors need a seeded test hook. Small.
  - **Review.** Three arguments have been tested and checked by their author alone: the membership test of a whole list, the analysis of what a forger can do, and the soundness estimate. Small, needs cryptography. The mixer is not constant-time.
- **The witnessed log.** The draft keeps its record in a Merkle log whose checkpoints witnesses cosign. Its verification is in Lean with theorems (`SafeVote/Log`) and a second time in TypeScript with what a log writer needs (`engine/log.ts`): the tree of RFC 6962, the notes, checkpoints, cosignatures and tiles of the C2SP documents, and a rule of k witnesses out of n. Vectors and a differential campaign hold the two together. Nothing uses it yet. [What is proven and what is only tested](assurance.md#witnessed-log-of-the-format-2-draft). Start with `SafeVote/Log.lean`, `engine/log.ts` and `tests/test_log.ts`. Open:
  - **Signature verifiers.** The log checks RSASSA-PSS alone. Ed25519 and ML-DSA-44 are named with their sizes and refused, so a checkpoint signed with the C2SP types is not accepted yet. The hybrid the draft asks for is not there. A scheme plugs in as one `Scheme` in Lean and one `SignatureScheme` in TypeScript. Small once the verifiers exist.
  - **The witness protocol.** The checks a witness makes are there. The request and the reply of `add-checkpoint` in c2sp.org/tlog-witness, the policy file of tlog-policy and the proof format of tlog-proof are not read or written. Small each.
  - **Appending.** `build` makes every tile and entry bundle from the whole list of entries. A log writer has to extend the partial tiles as entries arrive. Small.
  - **Times.** The library reads no clock and returns the time each cosignature carries. Which times a verifier refuses is not decided: a time in the future, or a time of zero, which under `subtree/v1` gives the bytes of a statement about no time at all. Small.
  - **A browser.** The TypeScript library names nothing a browser at the floor lacks, and it has only been run in Node. Small.
  - **Theorems about tiles and formats.** No theorem says that a root or a proof recomputed from tiles is the one of the tree, that a note or a checkpoint a reader accepts has one spelling, or that this tree hash is the one the binary research profile computes. A wrong tile can make a proof fail and cannot make a false one pass, because the verifiers are the proven part. Medium. Needs Lean.
  - **The intake and the witnesses.** The intake would write entries, tiles and signed checkpoints. A witness would keep the last checkpoint it cosigned and check a consistency proof where it now hashes the record again. The cursor and the prefix rule of the [witness model](../specs/witness.qnt) map onto checkpoints. Its one terminal close has no counterpart in the C2SP documents and needs a rule of its own. Part of the services item below.
- **The ballot and the record.** The format 2 ballot, its proofs, the lifecycle rows and both recounts, in Lean and in TypeScript, with the soundness theorems carried over. Starts when the building blocks are in. Large. Needs Lean and TypeScript.
- **Test vectors.** [Chapter 14](spec/14-test-vectors.md) is a plan. The vectors themselves come with the implementation. Medium.
- **Import and export.** The draft's definition takes its names from the NIST common data formats. Reading an election definition from them and writing results and cast vote records to them is open. Medium.
- **Services and clients.** Move the intake, the hosted path, the organizer site, the voter site and the five host clients to format 2. Large, and last.
- **A second verifier.** A verifier written by someone else from the specification alone is the test of the specification. Large, and best done outside the project.

## Long-term secrecy of the ballot

Today every sealed ballot is published, which is what lets anyone recount the election. The seal rests on discrete logarithms in one group. Someone who keeps a copy of the record could open the ballots after a later break of that group and learn how each voting key voted. The count cannot be changed that way, because it rests on the hash function alone.

The next format registers ballot types as options. Each is publicly verifiable, and each states what the secrecy of a ballot and the soundness of the count rest on. A design note of December 2026 compared five. It was a short pass over the literature: nothing is prototyped, and its own arguments have not been reviewed.

One trade holds for all of them. A public value that hides a vote whatever is broken later cannot also fix that vote by the hash function alone. With such values on the record, the count rests on discrete logarithms staying hard while the election runs, or on honest key holders. A ballot type has to declare that.

- **Sealed ballots, as today.** This stays the default, and it is the only type so far for contests where ballots are opened one by one. Open: the declared rules of the type say the limit above in plain words. Small.
- **The vote shared among the key holders.** The record holds a commitment that tells nothing about the vote under any later break. The voter's device splits the opening into one piece for each key holder and sends each piece in an envelope closed with two independent locks, one classical and one post-quantum. Each key holder publishes only the sum of its pieces, and anyone checks the sums against the commitments. It is the scheme of Cramer, Franklin, Schoenmakers and Yung of 1996 with a modern envelope. The note's preliminary view is to build this type first, for contests counted by totals. Open before it can be registered:
  - **Settling a wrong piece in public.** A proposed rule gives each key holder one envelope key for every voter, so that a complaint becomes a recomputation anyone can do. It needs a written proof, and it costs a large list of keys. Medium. Needs cryptography.
  - **One counted set for each contest,** fixed before any sum is published, so that key holders cannot single out one ballot. Small.
  - **A count that survives a break during the election.** As the scheme stands, a voter who can take discrete logarithms could move the totals. A check among the key holders is sketched and not reviewed. Large. Research.
  - **The rest:** where envelopes are stored and when keys and pieces are destroyed, what the Lean verifier can state for this type, and measurements on phones. Medium each.
- **Commitments on the record, openings in a private store of the key holders.** This works for ballots opened one by one. One copy of the store and a later break open every ballot, so secrecy from insiders rests on guarding and destroying the store. Open: read the construction in its primary text and fit it to the groups the format has. Medium to start.
- **Sealed ballots with a second, post-quantum half.** Both locks must fall before a mark can be read. It needs a proof across both families that a phone can make, and a checkable way for the key holders to open the post-quantum total. Neither exists yet. Research.
- **No link between ballot and person.** The voter proves the right to vote without saying who they are. Secrecy then depends on nobody connecting the voter's network connection with the ballot, which cryptography cannot ensure, and the type conflicts with publishing who voted and with voiding one voter's ballot. Research, and not an answer by itself.

## Choices an election authority makes

The [master plan](../MASTER_PLAN.md#product-priorities) has the rule: SafeVote fixes how each rule works and makes the rules of every election public, and the election authority chooses among registered options. A study in December 2026 read the laws and practice of several kinds of authority and worked the rule out. Turning it into specification and code is open. The draft's [definition and policy chapter](spec/04-definition-policy.md) has the fields that exist so far.

- **The rules of an election, derived from its definition.** Every choice is a value in the definition, so it is under the election code that every ballot carries, and a verifier refuses a value it does not know. From the definition alone, one fixed function gives the list of choices and a plain statement for voters: in this election you can, and you cannot. Each promise carries one of three labels: anyone can check it from the record, named officials signed that they did it, or it is promised only. Open: the policy fields, the function in Lean and TypeScript, the fixed sentences with their translations, and the screens that show them before the ballot. Medium. No cryptography.
- **Changes after the definition is published.** A candidate withdraws, a court moves the close, a voter was given the wrong ballot. Open: amendments as signed rows in the log, each of a registered kind, with the ballots naming the amendment they were cast under and each amendment declaring what happens to ballots already cast. The study lists what may change at which stage, and what may never change once voters hold the election code. Medium. No cryptography.
- **The choices themselves.** About fifteen. Among them: what a voter can show others about their vote, replacing a ballot and which ballot takes precedence, what the public record holds and how long secrecy lasts, who can see that a person voted and when, how small a group of results may be published, the tally path and what is opened, how a voter checks the sealed ballot, the key holders, and how long records are kept. For each the study proposes the values to register, the values to reserve and what stays fixed for everyone. Open for each: the registry entry with what it rests on, its sentence, test vectors and refusal codes. Small to medium each.
- **Options that need cryptography not built yet.** A replacement that the public record does not show, a check on a second device that leaves the voter nothing to show to others, codes sent by mail, delegation and weighted votes, results without opening ballots. Each is to be assessed against the first fixed point before anything is built. Large each.
- **Every registered combination is tested.** A small election is run under each valid combination of choices before a live election may use it. The study estimates about twenty thousand combinations for the choices the verifier acts on. Medium.
- **Presets.** A preset is a bundle of choices for one kind of authority: a US state for military and overseas voters, a municipality, a party primary, a union or association, a shareholder vote, a European public election. Each needs the law of its jurisdiction read. A table of the rules of every US state is the first step. Large, and it needs election law more than code.

## Interfaces

Read [how the interfaces are built](interfaces.md) first: what an interface does is kept apart from what draws it.

- **Put the voter site on its new logic.** The voter site has its states, its intents, a view for every screen, stories for all of them and its logic as a session behind ports, with tests that need no browser (`tests/voter`). The page voters open still runs the earlier client, `remote/client.tsx`. Open: make that file the host of the session, compare the new page with the earlier one state by state, then shrink the browser journey to what needs a browser. Each port has a comment that says what the host must do, and `tests/voter/real.ts` has a service port over `fetch` to start from. Known traps: the browser gives no signal when a move in its history cannot happen, the page forbids inline styles where the story viewer does not, and a view must not wait on `send` for the answer to a question. Small.
- **Three faults of the earlier voter client** go away with that change and are open until then: a result can offer the wrong receipt to save, Back can lead into a ballot that is gone, and a result can keep a ballot that was left for it. The first was confirmed in a browser. Start in `checkResult` and `showResult` of `remote/client.tsx` and in `remote/client/trail.ts`.
- **Smaller items in the voter site,** in the earlier client and the new logic alike: a typed address that the voter declined stays in the address bar, so a reload opens it; a status request refused for its time is shown as a key that could not be opened; saving a disputed receipt from the result gives no confirmation; and the fakes behind the tests are held to the real library on the main journey only. Small each. The first needs a decision and the second needs words.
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

- **The two intakes refuse the same request with different codes.** The local intake checks the roll before the voter's signature and the revision before the verifier. The hosted intake checks the signature first and the revision last, and runs the verifier before it looks for a stored return, so a retry costs a verification. Known: the requests that differ and the order to give both. [Finding 4](../specs/README.md#findings). The order: size and format, the voter's signature, the roll, the stored return at this revision, the window with its latch, the clock and the size of the box, the next revision, then the verifier, and the state checks once more under the lock. Write first one table of requests that is run against both intakes and compared. Start in `accept` of `remote/intake.ts`, `submit` of `deploy/postgres/intake.ts` and `sv_box.reserve`. Small. Needs TypeScript, SQL and Quint.
- **The deadline's latch does not cross a handoff.** A ballot database admits nothing once it has read its clock at the deadline. A replacement built by a handoff starts without that latch and goes by its own clock. Start in `halt` and `stagePromotion` of `deploy/postgres/recovery.ts` and in `specs/handoff.qnt`. Small to medium.
- **The intake's clock.** No reply states the intake's time, so the voter page reads the `Date` header of a reply to show how long voting stays open. A time field in the election's reply would be exact. Small.
- **The organizer site and its service.** Small items: the page checks for a blank choice by exact match where the service compares what a choice spells; a failed Google sign-in ends on a page the service does not have; five codes of the page have no sentence; one code serves both a refused enrollment and a damaged stored roll.
- **The rehearsal server** answers every failure of its own with one code and logs nothing, so the page cannot tell a failed check from a fault in the server. Small.
- **The Android host** was not compiled after its last change, for lack of an Android toolchain on the machine. On Android 15 and later its light masthead needs the light appearance of the status bar.
- **A record of arrivals for auditors.** The intake cannot read a ballot, so it can keep how each one arrived, such as the network address, the time and the device, without learning a vote. Auditors could then find many ballots that arrived the same way and name them exactly by their keys. [What it is for](mail-in.md#the-count-is-hard-to-check). Open: what is recorded, who may read it and for how long, how it is kept apart from the public record, and how a disputed group of ballots is handled. Medium.

## Builds and releases

- **Reproducible builds.** Measured on one machine in December 2026: the web bundles and the Lean verifier come out byte for byte identical across build directories, time zones, locales and two Node versions. The native library and the desk application carry build paths, and the container image and CI are not pinned. A first stage is **in progress**: a check that builds twice and compares, a manifest of hashes per release, pinned tools, and integrity attributes on the pages. After that: rebuilding and comparing in CI with signed provenance, a reproducible signed image, and a command that checks a deployment against a release. Not yet tried: a second machine, Linux, the container image, the Android application.

## Readiness for a real election

The preview is for developers. What a real election would need is listed elsewhere and is not repeated here: the [production readiness table](../MASTER_PLAN.md#production-readiness) for engineering, and the [readiness review](technical-readiness.md) for the exercises to run with election administrators, operators, accessibility specialists and security reviewers. [What this design does not solve](how-it-works.md#what-this-design-does-not-solve) lists the limits a voter should know.

## Decisions for the maintainers

- **When the repository becomes public.** Private vulnerability reporting, which the [security policy](../SECURITY.md) names, needs a public repository.
- **An outside examination** of the protocol and the code.
- **Which language comes second.**
- **Which votes SafeVote serves.** Whether an election may let voters prove how they voted, and whether SafeVote also serves votes that are recorded by name. Which presets the project itself stands behind, and the wording of the sentences voters read.
- **What to pay for:** legal review for each jurisdiction, outside review of the options that need new cryptography, and tests of whether voters understand the sentences.
- **Whether the studies behind this list are published** in the repository. They are the evidence for several items above.
- **A pilot partner**, and when format 2 is declared stable. The [readiness review](technical-readiness.md#decisions-to-request-from-a-pilot-partner) lists what to ask a partner.
