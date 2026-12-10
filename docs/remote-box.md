# Remote ballot box · version 1

**Reference protocol.** The Format 1 browser, HTTP listener and Node command-line tool have been retired. The Lean reference executable still checks signed tickets, ballot replacements and the final count.

Format 1 uses several vote-for-one contests on a common ballot. Each contest has an explicit encrypted blank. Intake has no tally secret. A clean machine with the election fingerprint and the exported public file must be able to repeat the count.

This experimental protocol makes replacement **publicly checkable and linkable** within an election. A fresh pseudonymous signing key authenticates each voter’s submissions. Someone with the enrollment mapping or network logs could identify participation and replacements. Keep that mapping off the board. A coercer who saw an earlier tracker could detect a replacement. Private replacement remains a research requirement. Do not use real identities or real votes in this exercise.

## Responsibility and trust

1. **Enrollment** accepts one fresh voter-generated public key for each eligible person, using a separate authenticated registration process. Freeze the sorted public roll, ballot text, election window, independent witnesses, intake key and guardian commitments in a fingerprint. Distribute that fingerprint independently. The proof starts at this roll. No mathematical check establishes who was allowed to enroll.
2. **Voter** marks and reviews the complete ballot locally. Each selection uses randomized exponential ElGamal and a binary disjunction proof. The product of each contest must encrypt exactly one, including its blank. The voter signs the encrypted vector and its next revision. Never send a selection, opening, or signing secret to intake.
3. **Intake** checks the authenticated envelope, roll, deadline and revision. SQLite commits evidence and a signed receipt together. Hosted intake reserves a position, then confirms the receipt only after independent retention. Retrying an identical envelope must return the original receipt even after restart or close. Reuse of a revision with different content fails. The signed position and timestamp let an observer distinguish a conflicting receipt from a missing one.
4. **Witnesses** replay the whole record and commit to one terminal digest after the deadline. Three of four must agree. Honest witnesses need durable state and independent views of the record. A receipt is the voter's evidence against omission. An internally consistent truncated record alone cannot prove absence of censorship.
5. **Guardians** each contribute an independent degree-one polynomial, exchange encrypted evaluations and verify them against public commitments. Two of three can release checkable partial decryptions for the recomputed final aggregate after witnessing. Any two colluding share owners can also decrypt individual ciphertexts. Never run the rehearsal's co-located key setup as a real distributed ceremony.
6. **Independent observers** check the supplied fingerprint, every registered public key, voter signature, selection proof, revision, receipt, close signature and decryption proof. They compute the effective encrypted vector themselves. Replacing it with an older vote must fail even if two guardians provide valid proofs for that alternate result.

The design draws on [Belenios public credentials](https://www.belenios.org/howitworks.html) and [ElectionGuard's guardian and encrypted selection design](https://electionguard.vote/spec/). The encodings, challenge domains, replacement rule and decryption statements are specific to SafeVote. No upstream application code is required.

## Acceptance tests

Use synthetic credentials and a fresh election. Cast two different ballots, replace one and leave a third voter absent. Retry across a restart and a frozen deadline. Race conflicting replacements. Verify a saved receipt against the complete record. Reject changed context, off-roll submissions, proof or signature mutations, skipped revisions, reordered or missing records, a conflicting close, insufficient witnesses, duplicate or invalid shares, changed totals, and a valid decryption of the wrong effective set. Repeat with different guardian pairs and empty turnout. Keep the pure checker independent of sockets, clocks, databases and ledger choices.

## Run a complete rehearsal

Run `make run-election` from the repository root and follow the [Format 2 walkthrough](organizer.md#run-a-complete-format-2-test-election) to create, vote in and close a synthetic poll.

### Recount the Format 1 sample

The [public sample](../examples/box-1/) contains only synthetic evidence. Build the Lean reference executable, then supply each signed ticket followed by the same public record on standard input. No server or secret material is needed.

```sh
make reference-cli
PIN=$(cat examples/box-1/fingerprint.txt)
cat examples/box-1/superseded.json examples/box-1/record.ndjson | \
  .lake/build/bin/safevote-reference recount-with-receipt "$PIN"
cat examples/box-1/counted.json examples/box-1/record.ndjson | \
  .lake/build/bin/safevote-reference recount-with-receipt "$PIN"
```

The sample contains three admissions, two participating credentials and one replacement. The first receipt is superseded and the second is counted. Totals are `[0,1,1,0]` for the representative contest and `[1,0,1]` for the measure. Each last position is a blank. Obtain the fingerprint separately from the archive for an independent check.

### Separate operators

The [reference storage test](../tests/test_ceremony.ts) calls the Format 1 libraries directly. It keeps each role’s files in a separate directory on one machine. This exercises file checks and the order of operations without establishing independent custody.

1. The [ceremony library](../remote/ceremony.ts) creates three guardians, four witnesses and one intake operator. `configure` binds their public announcements to the election and roll. The guardians exchange encrypted evaluations through `deliver` and check their shares during `activate`.
2. After the deadline, `freeze` exports the [intake](../remote/intake.ts) board. The test uses a roll of 2,048 synthetic keys and no votes.
3. The [closing operations](../remote/operations.ts) use `witness` to sign the same terminal digest with three witness keys. `seal` appends the close. Two guardians call `decrypt` to supply checkable shares, and `tally` combines them. `publish` checks the final record against the frozen board before saving a local copy.

### Reference intake

The [SQLite intake](../remote/intake.ts) authenticates an envelope and checks for an exact retry before calling Lean. After verification, an immediate transaction checks the revision, frozen state and clock again, assigns the next slot and stores the packet and signed ticket together. An exact retry returns the original ticket. A different packet at an occupied revision fails with `revision-conflict`.

The window includes the start and excludes the stop. A packet still being verified at cutoff can miss the window. Once an admission check records that the deadline has passed, a clock rollback or restart cannot reopen voting. Local WAL and synchronous commits protect a restart on intact storage. They provide no independent replica, rollback detection or off-site disaster recovery.

## Reproduce the engineering checks

- `make remote-test` checks the reference intake, public recount, attacks on evidence, guardian-loss cases, separate role directories and a record over 1 MiB. That large record has 2,048 synthetic shape-only keys and no casts. It exercises the input framing. The [current benchmark](benchmark.md) covers only Format 2 recounting. Production capacity remains unmeasured.
- `make test` adds kernel replay, native builds, earlier profiles and archive integrity.
- [Format 2 browser checks](development.md#edit-and-test) cover the current voter site and offline receipt checker. Physical mobile devices still need testing.

## Engineering boundaries

This implementation supports a single shared style of 1–16 vote-for-one contests, 2–31 named options per contest and at most 128 encrypted columns including blanks. Labels are printable ASCII. It has no free-text write-ins, ballot-style assignment, adjudication, mixed paper/digital return reconciliation or tie resolution. The [private reconciliation model](reconciliation.md) can resolve competing returns in a separate exercise. Connecting that decision to this tally requires [new evidence](private-replacement.md). Use the [wire specification](box-wire.md) to evaluate a second implementation.

The credential roll is supplied externally. An ineligible addition, a duplicated person with two keys or an omitted eligible voter needs independent registration evidence. The board exposes the roll, participation, submission times, trackers and revision links. Short or unanimous results can disclose choices. The receipt itself contains neither selections nor openings. A person controlling the device can retain openings or alter the UI. This is not a receipt-freeness, coercion-resistance or compromised-device guarantee.

Before any binding use, replace secret-dependent BigInt arithmetic and file custody with reviewed implementations, evaluate the protocol independently, prove the missing privacy and composition properties, and test signer rollback, network failure, data retention, accessible clients and election-scale capacity. No ledger is required by the verifier. An independent archive or ledger may witness the agreed digest. Neither can reconstruct a censored return, identify a fraudulent registration or supply missing ciphertexts.
