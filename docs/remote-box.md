# Remote ballot box · version 1

**Technical target.** A voter can return an encrypted ballot from home, survive an interrupted response, replace a vote, and use an independently obtained record to verify the result. The first exercise uses several vote-for-one contests on a common ballot. Each contest has an explicit encrypted blank. The server has no tally secret. A clean machine with the election fingerprint and the exported public file must be able to repeat the count.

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

This page documents the Format 1 reference API and command-line tools. The browser rehearsal now uses [Format 2](organizer.md#run-a-complete-format-2-test-election). For the reference checks, use the pinned Lean toolchain and Node with built-in SQLite and Web Crypto. Work from the repository root and keep generated election directories outside version control.

**Check an existing count immediately.** The [public sample](../examples/box-1/) contains only synthetic evidence. No server or secret material is needed.

```sh
make build
PIN=$(cat examples/box-1/fingerprint.txt)
cat examples/box-1/superseded.json examples/box-1/record.ndjson | \
  .lake/build/bin/safevote-reference recount-with-receipt "$PIN"
node remote/cli.ts verify "$PIN" examples/box-1/record.ndjson examples/box-1/counted.json
```

The sample contains three admissions, two participating credentials and one replacement. The first receipt is superseded and the second command reports a counted receipt. Totals are `[0,1,1,0]` for the representative contest and `[1,0,1]` for the measure. Each last position is a blank. Obtain the fingerprint separately from the archive for an independent check.

**Start the reference API.** The following commands create a synthetic election with a 600-second window and start a loopback listener. It serves only the four API routes listed below.

```sh
make build
node remote/cli.ts init rehearsal 600
node remote/cli.ts serve rehearsal/intake 8080
```

For a custom rehearsal, use `init DIRECTORY SECONDS MANIFEST_JSON ROLL_JSON`. The manifest contains a `title` and `contests` such as `[["Representative",["River Chen","Alex Taylor"]]]`. Supply a JSON array of fresh public moduli in the roll file.

### Separate operators

The following file exchange avoids handing all secrets to a coordinator. The [operator test](../tests/test_ceremony.ts) runs the CLI in separate processes. Distribute only the named public artifacts. Use authenticated channels and verify the role roster, manifest, roll and times independently. Pinning a malicious starting roster would preserve the wrong election.

| Step | Command after `node remote/cli.ts` | Output and check |
| --- | --- | --- |
| Establish election | `epoch` | A fresh 32-byte hex epoch. Put it in the manifest with integer `start` and `stop` Unix seconds. |
| Create each role locally | `operator DIR EPOCH ROLE INDEX` | Choose guardian 1–3, witness 1–4 or intake 1. Each role keeps its own fresh directory. Exchange only `public.json`. |
| Freeze configuration | `configure PUBLIC SPEC_JSON ROLL_JSON ANNOUNCEMENT...` | Supply exactly eight announcements. Participants compare the printed pin, public configuration, sorted roll and announced keys. Reject disagreement before any evaluations are sent. |
| Deliver evaluations | `deliver DIR PIN PUBLIC` | Each guardian produces `delivery.json` containing three encrypted evaluations. Exchange all three files. The operator binds its polynomial to this one pin before release. |
| Confirm shares | `activate DIR PIN PUBLIC DELIVERY1 DELIVERY2 DELIVERY3` | Each guardian checks all three encrypted contributions and its final share, then keeps `guardian.json` private. Stop on any failure. |
| Confirm other roles | `activate DIR PIN PUBLIC` | Witness operators keep `witness.json` private. Intake starts with a separate `service/` directory. Confirm every operator succeeded before opening. |
| Serve and stop | `serve SERVICE PORT [TLS_JSON]`, then `freeze SERVICE BOARD` | Freeze after the deadline. Export again to a fresh filename after a failed export. A missing database fails startup. |
| Witness | `witness WITNESS_JSON BOARD SIGNATURE_OUT` | Compare independent copies and any received disputes before signing. Each honest operator preserves the one-close lock beside its signing key. |
| Seal | `seal PIN BOARD SEALED SIGNATURE...` | Three or four distinct witnesses must sign the same close. |
| Decrypt | `share GUARDIAN_JSON SEALED SHARE_OUT` | Each guardian independently runs the Lean aggregate check and locks to that close before releasing its vector. |
| Combine | `tally PIN SEALED FINAL SHARE_A SHARE_B` | Any two distinct valid shares suffice. Verify additional shares in separate pairs. Check the complete record before distributing it. |
| Return evidence | `publish SERVICE FINAL`, then `verify PIN FINAL [RECEIPT]` | Intake only serves a record matching its frozen digest. Run the verifier independently on another copy. |

The default listener binds to 127.0.0.1. For a controlled multi-device test, the TLS JSON supplies `bind`, `origin` including the public HTTPS port, and paths `cert` and `key` for a certificate chain and private key trusted by those clients. The host and origin must match. The API accepts these requests. Use compact JSON for request bodies.

| Route | What to expect |
| --- | --- |
| `GET /election` | Election configuration and fingerprint. The `SafeVote-Intake-Time` response header carries the effective voting clock in whole Unix seconds. Check the configuration against a separately trusted election code. |
| `POST /status` | A [fresh signed request](box-wire.md#private-status-request) from the voting key returns null, a pending state or the latest signed envelope and ticket. A bare public modulus is rejected. A status reply can be stale. Compare the receipt with the final close. |
| `POST /cast` | Send a signed envelope. A hosted reservation awaiting archive confirmation returns HTTP 202 and `{"state":"pending"}`. Keep the exact packet and retry. Only HTTP 200 with a valid signed receipt confirms acceptance. |
| `GET /record` | The verified final record once released. A voter can also check a separately saved record offline. |

The voting window follows the local intake clock or the PostgreSQL primary’s clock. Once a reservation or freeze has latched the deadline, the displayed time is at least the cutoff, even after a clock rollback. Fetching the election is read-only. It neither sets the latch nor grants permission to vote. Older servers without the dedicated header use HTTP Date as a display estimate. The header is outside the pinned election bytes.

Intake validates a submitted signature, then runs Lean out of process. One SQLite immediate transaction rechecks the revision, frozen state and clock, assigns the next slot and stores the packet and signed ticket before replying. The acceptance time is the transaction's admission check after verification. The window includes the start and excludes the stop. A packet still being verified at cutoff can miss that window. The cutoff is a latch: the first transaction that reads the clock at the stop stores it, and the intake then admits nothing more, whatever the clock reads later and after a restart. Exact retries return their original receipt. A new packet at an occupied revision receives HTTP 409. Separate workers use the same database constraints. Local WAL and synchronous commits protect a restart on intact storage. They provide no independent replica, rollback detection or off-site disaster recovery.

## Reproduce the engineering checks

- `make remote-test` runs the service, public recount, attacks on evidence, guardian-loss cases, separate CLI roles, TLS loopback and a record over 1 MiB. That large record has 2,048 synthetic shape-only keys and no casts. It exercises the input framing. The [current benchmark](benchmark.md) covers only Format 2 recounting. Production capacity remains unmeasured.
- `make test` adds kernel replay, native builds, earlier profiles and archive integrity. `make clients` sends the public record and a changed tally through each host binding.
- [Format 2 browser checks](development.md#edit-and-test) cover the current voter site and offline receipt checker. Physical mobile devices still need testing.

## Engineering boundaries

This implementation supports a single shared style of 1–16 vote-for-one contests, 2–31 named options per contest and at most 128 encrypted columns including blanks. Labels are printable ASCII. It has no free-text write-ins, ballot-style assignment, adjudication, mixed paper/digital return reconciliation or tie resolution. The [private reconciliation model](reconciliation.md) can resolve competing returns in a separate exercise. Connecting that decision to this tally requires [new evidence](private-replacement.md). Use the [wire specification](box-wire.md) to evaluate a second implementation.

The credential roll is supplied externally. An ineligible addition, a duplicated person with two keys or an omitted eligible voter needs independent registration evidence. The board exposes the roll, participation, submission times, trackers and revision links. Short or unanimous results can disclose choices. The receipt itself contains neither selections nor openings. A person controlling the device can retain openings or alter the UI. This is not a receipt-freeness, coercion-resistance or compromised-device guarantee.

Before any binding use, replace secret-dependent BigInt arithmetic and file custody with reviewed implementations, evaluate the protocol independently, prove the missing privacy and composition properties, and test signer rollback, network failure, data retention, accessible clients and election-scale capacity. No ledger is required by the verifier. An independent archive or ledger may witness the agreed digest. Neither can reconstruct a censored return, identify a fraudulent registration or supply missing ciphertexts.
