# Assurance and election scope

New to SafeVote? Read [SafeVote in short](in-short.md) first. It gives the idea in five steps and says what each property rests on.

The [default executable](../Main.lean), voter and organizer use the [Format 2 integer profile](spec/README.md) for synthetic elections. Run `make verify` to replay the [signed example](../examples/sv2/rehearsal/) and check its two receipts. The [counted set](#authenticated-counted-set), [ballot dispositions and record comparison](#agreement-between-completed-records) and [hosted service tests](#what-the-hosted-service-tests-establish) describe different parts of that journey.

The proof library also includes historical protocols and separate research models. The [import check](../scripts/check-format2-imports.lean) guards the Format 2 entry points against the legacy record reader. [Command tests](../tests/test_reference_cli.py) check the separation between the default executable, diagnostics and the Format 1 checker. `make reference-cli` builds the Format 1 checker separately.

## Format 2 test enrollment

The [proposal form tests](../tests/test_proposal_form.ts) check UTF-8 limits, ordered field errors and isolation from later edits. [Setup session tests](../tests/test_setup_session.ts) change accounts around reads and writes, delay replies across reload or suspension, and check that only the displayed review can be approved. Confirmation must preserve the wording, ordered handles, styles and all three digests. [HTTP tests](../tests/test_organizer.ts) check that an authenticated `GET /manage/account-code` sends the account reference and sign-in time to the host’s succession check. Dashboard reads of `/manage/reference` leave that check untouched.

The [browser and terminal rehearsal](../tests/test_organizer_review.ts) checks focus on invalid fields, then drops the reply after the server accepts approval. The dashboard shows an unconfirmed result until an explicit reload retrieves the same three digests. The test observes one proposal and one approval request and rechecks the witnessed opening with native Lean. These tests of the [review screen](hosting.md#review-before-enrollment) and [approval journal](../remote/organizer/approval-store.ts) are outside the Lean proofs. They cannot establish that the operator selected the intended account or independently checked the displayed codes.

[Proposal tests](../tests/test_proposal.ts) cover exact retry, conflicting edits and cancellation during enrollment preparation. [Pending roll tests](../tests/test_pending_roll.ts) check snapshot isolation, cancellation, one handoff and refusal of changed digests. The [two-site test](../tests/format2-origins.ts) exercises account isolation, replayed approval and recovery before enrollment.

[Journal tests](../tests/test_approval_store.ts) cover concurrent staging, restart and changed assignments. [Checkpoint tests](../tests/test_access_checkpoint.ts) cover interrupted withdrawal and disagreement between two local stores. The [poll test](../tests/test_poll.ts) pairs a pre-withdrawal backup with the current checkpoint after shutdown and requires rejection for both roles. The [succession model](../specs/README.md#proposed-assignment-recovery) assumes an independent authority. The local rehearsal cannot provide that guarantee.

For the [local poll](organizer.md#hand-over-a-withdrawn-role), the original approval and election bytes stay fixed. The [role policy](../remote/organizer/succession.ts) allows a successor only after withdrawal. A final withdrawal leaves the role vacant. [Session tests](../tests/test_handover.ts) check an expired sign-in during confirmation and a change while an older prompt is open. [Grant tests](../tests/test_succession.ts) cover outstanding lookups and callbacks across changes. The [browser poll](../tests/test_poll.ts) checks three passkey accounts and the same tally after succession. A recently authenticated request for a code cannot establish that the account belongs to the intended person. [Model replay](../specs/mbt/assignment-recovery.ts) checks four scenarios against the two local stores. The stores cannot establish freshness after joint rollback and loss of the supervisor.

[Lean enrollment](../SafeVote/Format2/TestEnrollment.lean) includes the definition pin, roll head digest and election code in every signed challenge, together with the slot and complete ordered public key list. `message_injective` proves that equal bounded encodings have identical inputs. Every success of `verify` carries `Verified`, which includes the roster checks and all four composite verifier successes on the corresponding messages. The proof assumes the behavior of the signature verifier. It does not prove signature unforgeability, key ownership by a particular person, eligibility or correct key storage.

The [supervised organizer](../scripts/dev/organizer-review.ts) records the 32-byte challenge in the private approval journal before sending any device a signing request. [Concurrency tests](../tests/test_enrollment_claim.ts) cover overlapping claims for one approval, duplicate election codes and the same challenge across elections. A second attempt is refused after reopening. This assumes the original journal survives without rollback. Losing the device processes still prevents completing an interrupted enrollment.

The [host](../remote/format2/enrollment-proof.ts) snapshots the scope and keys, chooses a fresh challenge and consumes each attempt on its first completion call. A successful receipt can be used once in the same process. A scope mismatch retires it. The [test](../tests/test_enrollment.ts) compares every transcript to an independent encoder and changes each of the three digests separately at device checking, signature verification and receipt use. The [setup command](../SafeVote/Format2/SetupCommand.lean) recomputes all three digests and checks the four signatures again before emitting any signing requests. [Integration tests](../tests/test_authority_setup.ts) change the title, question, handle, style, salt and intake key separately and check that no authority callback runs. The caller still has to authenticate the expected election and roll independently. See [the local contract](spec/submission-wire.md#enroll-test-public-keys).

The [test roll](../remote/format2/enrollment.ts) takes each voting handle from the approved proposal snapshot. At activation the [device process](../remote/format2/device-child.ts) accepts a single binding to that handle and the election code from its checked enrollment. The primary and replacement devices share a handle but each supplies its own public key. The [device tests](../tests/test_format2_device.ts) exercise enrollment, binding, signing and shutdown. The host still supplies the handle and asks for signatures. The rehearsal provides no independent device provisioning or protection against a compromised host.

## Format 2 signing inputs

[SigningRow.valid_scoped](../SafeVote/Format2/SigningRow.lean) proves that an accepted row has exactly the canonical envelope with the requested role, version one and the expected 32-byte scope. [SigningInput.row_checked](../SafeVote/Format2/SigningInput.lean) connects that envelope to the caller’s pin and the exact composite representative and component contexts returned for a row or record. For every call to `SigningInput.check`, `SigningInput.checked` requires the selected validator to accept the bounded message before returning component inputs. The [independent oracle](../tests/reference/composite.ts) computes expected component inputs with Node. [Authority tests](../tests/test_authorities.ts) check the key assignments against archived statements and [signer tests](../tests/test_signing.ts) verify fresh signatures and reject changed inputs.

For the [test device command](spec/submission-wire.md#prepare-a-test-device-ballot-signature), [SigningInput.device_checked](../SafeVote/Format2/SigningInput.lean) relates a successful result to a canonical election code and an exact split of the input into a 32-byte handle, a 2,049-byte public key and a statement of 1 to 1,048,576 bytes. Only that statement enters the composite representative under the ballot context. [SigningRow.validDevice_bound](../SafeVote/Format2/SigningRow.lean) ties it to the exact version-one ballot header signing input for that election and handle. The credential ID is SHA-256 of the canonical `voter-hybrid` credential built from the supplied public key.

The [device command tests](../tests/test_device_signing_input.ts) compare a valid reply with the ordinary ballot signing inputs, then change the election, handle, key and encoding separately. The check alone establishes neither key validity nor current authorization on the roll. It cannot show that the signed statement represents the answer displayed to the voter or that the voter approved it.

These checks cover message construction. Eligibility, permission to sign, freshness of the history and custody of private keys require separate controls. The test keys remain ephemeral. The Lean proofs do not cover Node's cryptographic implementation or the process boundary.

## Format 2 candidate validation

The [candidate reader](../SafeVote/Format2/SubmissionWire.lean) carries a proof that the log entry has its canonical bytes. Given a checked test-election history, [Candidate.transition](../SafeVote/Format2/Submission.lean) links the proposed change to the next revision, active credential and registered style, and preserves every other account. It reuses the account update checked by the public replay. The [session test](../tests/AuthenticatedDraft.lean) feeds completed ballot bytes into this check. [CLI tests](../tests/test_submission.ts) cover tampering and replay. These statements do not prove a row was durably appended or witnessed. See the [wire contract](spec/submission-wire.md).

## Format 2 recording across a restart

[Recorded.prefix](../SafeVote/Format2/Recording.lean) identifies the old root and exact appended entry in the returned history. `Recorded.appended` proves the new size and root. Both statements rely on accepted input and replay. They do not prove SQLite durability. The [Quint model](../specs/README.md#format-2-recording) explores worker interleavings under a durable transaction assumption. [SQLite tests](../tests/test_recording_store.ts) interrupt the process before and after commit, abort a transaction between writes and race two valid signatures. The [signing test](../tests/test_checkpoint_signing.ts) uses fresh ephemeral keys and checks their signatures in Lean. The restart tests use pre-signed histories.

The [browser rehearsal](../tests/record-fresh.ts) starts each engine with a freshly signed three-person test roll. Lean in Wasm prepares ballots with browser entropy. A synthetic signer in the test process signs each reviewed input. Native Lean checks the appends. The second writer must wait for the first reservation and refresh its stale view. The test interrupts a signed credential reissue and resumes it on the other connection. The browser checks continuity from the saved pre-vote view, refuses the retired credential and submits revision two. An exact retry returns the first receipt even after replacement.

All three saved trackers match positions 7, 8 and 10. The change at position 9 voids the first ballot. The [test generator](../tests/fresh-recording.ts) checks and repackages those exact bytes for the signed closes and tally. Native Lean and Wasm agree on both 14-entry results. Chromium records two no votes after replacement. WebKit records one yes and one abstention. Both reject a newly signed incorrect total and a substituted history. The witness runs in the same test process.

The [Lean producer](../SafeVote/Format2/SumProducer.lean) derives occupied cells and products from the verified close. [SumShares.Recovered.accepted](../SafeVote/Format2/SumShares.lean) certifies that the ordinary verifier accepts the recovered totals for those same inputs. The [opening check](../SafeVote/Format2/SumProducer.lean) also ties the unsigned groups to that partition. Recovery is bounded. Success does not prove the search will succeed for every election, the guardian secrets are protected or a witness will respond. The [synthetic guardians](../SafeVote/Format2/TestGuardian.lean) use public test secrets. The rehearsal sends their responses back through the separate operator command and compares the unsigned statements byte for byte.

### How Quint and Lean work together

Lean proves properties of functions used by the verifier. Quint explores possible orders of service operations, including failure and retry. The [recording trace](../specs/mbt/recording.ts) runs one model scenario against real SQLite connections and native Lean. This helps detect differences between the model and implementation. It does not establish that every execution follows the model.

For the [witness model](../specs/witness.qnt), Veil also turns Quint obligations into [Lean proofs](../specs/proofs/witness.lean). Assuming honest witnesses retain their history and any two certifying quorums share an honest witness, certified prefixes are ordered, a certified close extends them, and two distinct closes cannot both be certified. These results apply to the model across arbitrary run lengths. The separate recording state count is bounded.

### Time of admission

The [voting window](../specs/README.md#format-2-voting-window) counts a new reservation as on time when it wins the position at or after opening and strictly before closing. An earlier reservation can finish later. The [Lean decision](../SafeVote/Format2/AdmissionWindow.lean) takes the previous highest observed time and the current clock reading. `reserve_iff` and `freeze_iff` characterize both decisions. `high_monotone` and `cutoff_durable` show that the returned maximum never decreases and retains an observed deadline, including on refusal. With that maximum carried forward, `cutoff_irreversible` rules out every later reservation even if the clock goes back.

[Reading a verified schedule](../SafeVote/Format2/VerifiedWindow.lean) takes an authenticated pre-close history and reads the opening and closing seconds from its locked definition. The `unamended` theorem requires the list of post-lock definition changes to be empty on success. A [signed fixture test](../tests/AuthenticatedDraft.lean) checks that replacing a credential leaves the window intact and that a history with a definition amendment is refused. Deciding when an amended schedule takes effect remains open.

Organizers can approve opening, closing and two retention deadlines in the [signed definition](spec/04-definition-policy.md). Manual rehearsals keep the synthetic interval and allow the organizer to close at will. The [native command](../SafeVote/Format2/ClockCommand.lean) recognizes manual timing only when every authenticated epoch uses the rehearsal interval.

[SQLite](../remote/format2/store.ts) and [PostgreSQL](../deploy/postgres/format2.ts) sample time under lock before validation and again at reservation. PostgreSQL checks its database decision against Lean before committing. An observed cutoff survives a committed refusal, restart and transfer to a new writer on the same primary. A request rejected before reaching the locked check supplies no observation. The first scheduled freeze requires the closing time to have arrived and the pending slot to be empty. An exact retry can still recover a committed receipt.

For a pair of durable readings, `commit_agrees` shows that a completed update leaves both copies at the maximum. `crash_stops_iff` characterizes the gap between writes. When the new reading raised the maximum, interruption leaves unequal copies and `mismatch_stops` rejects the next operation. Once the separate journal has reached closing, `retained_cutoff` shows that any restored primary either fails the comparison or refuses a fresh reservation. These results assume serialized access, agreement at the start and survival of the separate journal.

The proofs cover the pure functions. [Trace replay](../specs/mbt/admission-window.ts) compares them with Quint and [store tests](../tests/recording-window.ts) exercise the transactions. [Supervised polls](../remote/format2/retained-store.ts) compare the maximum with a separate journal under the primary lock, including on recovery and exact retries. They persist a higher reading in that journal first. If the primary write fails afterward, a mismatch blocks further work even at an identical log position. The tests cover [interrupted commits](../tests/test_clock_interruption.ts) and restoration of an earlier [SQLite](../tests/retained-window.ts) or [PostgreSQL](../deploy/postgres/test-retained-window.ts) database.

An inaccurate clock can still misdate a reservation. Restoring both copies together can erase a refusal without changing the witnessed log. Equal clock readings cannot rule out loss of a pending request. A witness signature alone cannot establish when the slot was reserved. The retention dates are signed policy fields and require separate operational enforcement.

## What Lean checks

### Earlier tally and interoperability models

Run `make research-test` to exercise the [plaintext tally](../tests/TallyModel.lean) and [three related models](../tests/ResearchModels.lean) directly in Lean. These tests are separate from the public Format 2 executable.

The original plaintext tally starts with an externally supplied manifest and a bounded batch of records. It validates a single ballot style containing one or more approval contests. Each record represents a final assessment by the host. A challenge is a terminal disposition in this input model. The code neither runs a voter challenge ceremony nor assigns that disposition itself.

| Property | Checked declaration |
| --- | --- |
| Every bounded batch satisfying the stated manifest, ID and ballot predicates is accepted with its original records. | `checkBatch_accepts` |
| An accepted answer identifies a declared contest, includes only distinct declared options and respects its selection cap. The entire answer sequence covers every contest exactly once in manifest order. | `accepted_answer`, `answersFit_contests`, `Manifest.Valid` |
| Every declared option has an output entry. A cast record adds exactly one to each selected option and zero to the others. A challenged record contributes zero. | `reported_count`, `cast_adds_selection`, `challenged_excluded` |
| Reordering records preserves each option count. Counts on concatenated lists equal the sum of their counts. Each option count is bounded by cast turnout. | `votes_permutation`, `votes_append`, `votes_le_cast` |
| Reported challenged turnout equals the number of records with that disposition. Cast plus challenged equals the input length. | `reported_challenged`, `accounted_records` |
| Accepting an encrypted product implies that both claimed components equal the modular products of the input components. Acceptance also enforces the numerical subgroup and size checks. | `Helios.checked_product_exact`, `Helios.checkProduct_iff` |
| Multiplying two modular encodings with the same base represents the sum of their exponents. | `Helios.encoded_sum` |
| ElectionGuard context acceptance is equivalent to matching the supported version and group, valid guardian and resource bounds, and both recomputed digests over the supplied bytes. | `ElectionGuard.checkContext_iff` |
| The public-keyed ElectionGuard hash computes the inner and outer RFC 2104 hashes with the bit-level SHA-256 specification for every 32-byte key and input. | `ElectionGuard.electionHash_spec`, `Hash.Sha256.sha256_spec` |
| For an accepted remote model input, checkHistory preserves the supplied sequence. Exactly the last submission per represented credential survives, in its original relative order. | `Remote.checked_submissions`, `Remote.mem_effective_iff`, `Remote.effective_sublist`, `Remote.credentials_unique`, `Remote.credentials_preserved` |

`make build` builds the verifier, diagnostics and signature driver. `make proofs` builds the full library and replays it and its imports using Lean's kernel. The default `lake build` checks the dependencies of the Format 2 executable. The compiler, runtime, parser, byte encoding, C bridge and platform toolchains remain in the implementation trust base. The fixed Helios group parameters are inherited from the pinned implementation. The arithmetic lemmas establish no computational secrecy or proof-system soundness result. Native conformance tests exercise the Format 2 byte and platform boundaries. [Tally proofs](../SafeVote/Proofs.lean) · [Encrypted arithmetic](../SafeVote/Helios.lean) · [Integration tests](../tests/test_core.py)

The proof target runs `lake env leanchecker --fresh SafeVote` and then the [axiom check](../scripts/check-axioms.lean). That check walks everything each SafeVote declaration depends on and fails unless it rests only on `propext`, `Classical.choice` and `Quot.sound`, the three axioms of Lean's own library. A new `axiom`, a `sorry` or a `native_decide` anywhere beneath a SafeVote declaration stops the build. The [library entry point](../SafeVote.lean) imports the ballot box, private reconciliation, earlier profiles and the SHA-256 library. Fresh mode replays this dependency graph in an empty kernel environment. Keep new proof modules reachable from that entry point. The pinned Lean 4.36.0 checker's per-module mode intermittently exited with signal 11 during import on macOS arm64. Fresh replay succeeded for both `SafeVote.Reconcile` and the complete library. The cause of the import crash remains undetermined.

The hash proof ends at a human transcription of FIPS 180-4. `make proofs` replays the nine vendored SHA-256 modules under the project toolchain. The ElectionGuard tests check the [five-guardian parameter hash](protocol-review.md#electionguard--what-the-verifier-can-establish) and compare both context hashes with [independent Python HMAC calculations](../tests/research_vectors.py) for manifests up to 65,536 bytes. Context success identifies consistent data even if the entire input was fabricated. The remote model treats credentials as opaque test handles and assumes authorization, a complete log and its order. An issuer creating extra credentials or a host hiding a final submission lies outside its guarantee. [SHA-256 provenance](../third_party/README.md#sha-256-used-by-the-executable) · [Context and trust boundaries](wire.md#electionguard-210-context)

## Ballot preparation

### Format 2 voter

The [Format 2 assignment reader](../ui/format2-voter/assignment.ts) compares the SHA-256 of the complete file with a code supplied separately by the [test host](../scripts/dev/poll.ts). It decodes the same bytes only after a match. [Reader tests](../tests/test_assignment_code.ts) check that a changed retry key, previous credential or history is rejected before parsing, key import or storage access. The [browser journey](../tests/format2-browser-voter.ts) checks that a mismatch sends no request to the voting service.

This check relies on the browser and the source of the expected code. The local terminal and file share one host. An attacker who controls both can replace the file and its code together. The comparison establishes neither an authenticated delivery channel nor the voter’s identity or eligibility.

The [Format 2 voter](../ui/format2-voter/session.ts) passes each selection to the [shared ballot client](../scripts/dev/ballot.ts). Its private worker receives a fresh 32-byte seed and the client clears the seed buffer after preparation. The public worker independently checks recording against the tracker. A recording receipt alone does not establish inclusion in the final count. The [offline checker](../ui/receipt/README.md) needs the signed final record and the trusted election identifiers.

See [offline integer ballots](#offline-integer-ballot) and the [review session](#one-shot-review-session) for the Format 2 proofs.

### Shared arithmetic and historical Format 1 sealing

The arithmetic lemmas below concern specific implementations. The `Box.Seal` theorems and JSON challenge tests describe the historical Format 1 protocol. The Format 1 voter page and Wasm reader have been retired. The Lean definitions and proofs remain available for review.

The portable verification algorithm [evaluates two public powers together](../SafeVote/Box/Joint.lean). `PublicProof.product_eq_joint` proves the joint calculation equals the product of separate modular powers. [`product_eq_selected`](../SafeVote/Box/PublicProof.lean) lets Lean compile the selected implementation while proofs continue to use the original equation. The table indices depend on public proof responses. The sealer uses this path only when checking public election coefficients. Neither generation of responses nor re-encryption with opening nonces uses that table. These equalities give no constant-time guarantee.

The [public product reducer](../SafeVote/Box/Joint.lean) checks a reciprocal estimate before subtracting. Its equality theorem covers every estimate, including fallback to the ordinary remainder. `PublicProof.subgroupPower_eq` proves the fixed chain computes the q-th power, and `chainMember_eq` preserves the range and subgroup checks. The portable verifier selects it for public values. Generic secret exponentiation is unchanged.

[`PublicProof.splitPower_eq`](../SafeVote/Box/Joint.lean) proves that one subgroup computation can return both the original result and the three shifted powers for a four-way comb. [`Comb.evaluate_eq`](../SafeVote/Box/Comb.lean) proves that looking up a subset of powers from each of two public tables in each of 64 rounds returns the original power product. It falls back for larger exponents. `Comb.check_eq` covers the entire selection decision, including invalid ciphertexts, by reusing the original challenge and response checks. All table indices here are public. [`verifier_eq_selected`](../SafeVote/Box/Verifier.lean) proves that selecting the portable implementation preserves the entire verifier for each election key. The table is indexed by that key in its Lean type. Compilers and runtimes remain outside these proofs.

[FixedWords.power_eq](../SafeVote/Profile/FixedWords.lean) shows that an implementation satisfying the 4096-bit exponentiation contract returns exactly the words of Lean's group power. The model checks the conversion for reduced bases and exponents below 2²⁵⁶. `context_guards` proves that the fixed modulus has bit length 4096 and low bit one. `power_guards` covers exponents from zero through `q`, including the subgroup check. `assemble_power` proves exact reconstruction of the natural number result under that contract. The native 64-bit model `Wide.bridge` proves the same conversion as twice as many 32-bit words, with exact reconstruction under the corresponding numerical contract in `Wide.assemble_power`. `make wasm-hacl` checks the [compiled HACL* adapter](shared-core.md#fixed-width-powers) separately on Format 2 drafts and public records. Its memory handling, compilation and timing are outside the theorem.

The [fixed-base experiment](../SafeVote/Box/FixedBase.lean) proves both power functions equal the ordinary powers for every natural exponent, using the original calculation above 256 bits. [`simulated_commitments`](../SafeVote/Box/Simulated.lean) uses the key's subgroup equation and the ciphertext opening. Other keys use the original implementation. [`Seal.requestUsing_eq`](../SafeVote/Box/Seal.lean) covers every input, including refusals, for any implementation supplying all three equalities. The [reference test](../tests/FixedBase.lean) instantiates that equality for the fixed-base implementation. The proofs concern Lean values. Compiler correctness, runtime arithmetic and resistance to timing leakage remain separate obligations.

[Seal.contest_accepted](../SafeVote/Box/SealProofs.lean) assumes a group-member election key and successful preparation by [Seal.contest](../SafeVote/Box/Seal.lean). It connects the returned JSON value to a vector of the required width. Each ciphertext encrypts the indicator of the requested index under its supplied nonce. Each scoped bit proof verifies, the product encrypts one, and the contest proof binds that product to the encoded vector. It reuses `prepare_accepted`. The draft's limit proof belongs to a different protocol.

The Format 1 reference verifier runs the [same contest loop](../SafeVote/Box/Protocol.lean) for an unsigned draft as the verifier does for a signed envelope. [`Box.checkContests_checked`](../SafeVote/Box/Transcripts.lean) gives a partition of its output ciphertexts into checked contests whose widths match the election. The draft check revalidates the election under the pin and checks the proofs against the voter and revision. It grants no authorization and does not check that the voter intended these selections.

For a discarded draft, [`Seal.challenge_ok`](../SafeVote/Box/SealProofs.lean) proves that successful opening requires exactly the declared dimensions, in-range marks and nonzero nonces below the group order. The checked ciphertexts equal the encryptions of those marks under those nonces, including the blank position. The theorem relates the inputs supplied to Lean. It cannot establish what a voter saw, that the device supplied honest inputs or that the draft was discarded.

The reference tests use the [platform sampler](../tests/reference/box/primitives.ts) for `sv-box-1`. It refuses a WebCrypto error, eight consecutive out-of-range draws for one scalar, or any repeated scalar within one preparation. The temporary byte buffer is cleared even on error. These checks detect some broken sources. They cannot establish entropy, detect reuse across separate drafts or erase all copies of JavaScript strings and integers.

[Deterministic tests](../tests/test_seal.ts) compare the Node adapter’s two contest bodies byte for byte with a [Lean reference fixture](../tests/Seal.lean), open the draft and reject a different choice or changed revision. The legacy [`private-box` CLI](box-wire.md#interfaces-and-claims) remains available for these checks. The [native draft bindings](clients.md#private-session-bindings) exercise a separate Format 2 protocol. The theorem covers one successfully generated contest. Parsing, serialization round trips, the user's intent, signing, randomness, constant-time behavior, memory erasure and compilation remain outside it. [Shared-core rollout](shared-core.md)

## Public remote ballot box

**Historical Format 1 protocol.** This section covers `sv-box-1` and its [wire contract](box-wire.md). For the current poll, see [Format 2 recording](#signed-lock-and-recording) and [integer tallies](#signed-integer-tallies).

The [reference checker](remote-box.md) authenticates a supplied fingerprint, validates an ordered public roll and verifies each signed encrypted one-of-N ballot. It derives the final set, verifies the witness signatures and checks two partial decryption proofs per column against the product it computed. [Protocol](../SafeVote/Box/Protocol.lean) · [Recount](../SafeVote/Box/Recount.lean) · [Streaming reader](../SafeVote/Box/Stream.lean) · [Wire format](box-wire.md)

The first three rows below are about single steps. The rows from `Box.election_ok` to `Box.conflicting_closes` cover the whole accepted record. The rows from `Profile.Lucas.prime` to `Box.prepare_accepted` are about the fixed numbers p, q and g, the arithmetic of the tally and one proof check at a time. Among them the rows from `Profile.Suite` to `Profile.int4096_laws` state that algebra once for every suite, and the `Box` rows after them are its use for the fixed group. The last rows, from `Box.coefficient_ok` on, connect an accepted record to the statements of those proofs and end with `Box.recount_sound` and `Box.recount_forced`. `Reached pin wanted header rows board keys casts` says that `beginBoard` accepted the header under the pin, that `Board.register` or `Board.admit` then accepted every row in `rows`, and that `board` is the result. `keys` are the registered keys and `casts` the admitted receipts with their envelopes, both in record order. `replay` is `beginBoard` followed by `step` on every row. [Record](../SafeVote/Box/Record.lean) · [Aggregate](../SafeVote/Box/Aggregate.lean) · [Receipt](../SafeVote/Box/Receipt.lean) · [Acceptance](../SafeVote/Box/Accept.lean) · [Quorum](../SafeVote/Profile/Quorum.lean) · [Reader](../SafeVote/Box/Reader.lean) · [Framing](../SafeVote/Box/Framing.lean) · [Arithmetic](../SafeVote/Box/Arithmetic.lean) · [Primality](../SafeVote/Profile/Prime.lean) · [Group parameters](../SafeVote/Profile/Parameters.lean) · [Bytes](../SafeVote/Profile/Bytes.lean) · [Group](../SafeVote/Profile/Group.lean) · [Suite](../SafeVote/Profile/Suite.lean) · [Suite encryption](../SafeVote/Profile/Suite/Encryption.lean) · [Suite proofs](../SafeVote/Profile/Suite/Proofs.lean) · [Interpolation](../SafeVote/Profile/Interpolation.lean) · [Suite quorum](../SafeVote/Profile/Suite/Threshold.lean) · [Suite limit proofs](../SafeVote/Profile/Suite/Limit.lean) · [Suite contest](../SafeVote/Profile/Suite/Contest.lean) · [Integer suite](../SafeVote/Profile/Int4096.lean) · [Soundness](../SafeVote/Box/Soundness.lean) · [Completeness](../SafeVote/Box/Completeness.lean) · [Transcripts](../SafeVote/Box/Transcripts.lean) · [Totals](../SafeVote/Box/SoundTotals.lean)

| Lean declaration | Scope |
| --- | --- |
| `Box.replaced` | A successful update requires the immediate next revision, replaces the entry for this voter and preserves every other key's entry. |
| `Box.total_accounting` | If the contest sums check passes, the sum across all columns is the number of contests times effective turnout. Each blank has its own column. |
| `Box.checked_recount` | Successful pair verification implies distinct guardian indices, both share checks on this board's computed aggregate, all checked column equations, all contest sums and total accounting. |
| `Box.election_ok` | An accepted configuration hashes to the supplied pin. It names four witness keys that differ from each other and from the intake key, a roll size from 1 to 2^32 − 1, a nonempty voting window that ends below 2^32, a 32-byte roll commitment and at least one contest. |
| `Box.ticket_ok` | An accepted receipt names this election's pin, lies inside the voting window and carries a valid intake signature over the digest of the pin and its own position, time and tracker. |
| `Box.envelope_ok` | An accepted envelope is a signed body of voter key, revision and contests. The revision is positive, the voter key signed the tracker, the tracker is the hash of the pin and the body, and there is one ciphertext per tally column. The selection and contest proofs are checked by the code and are not restated. |
| `Box.beginBoard_ok`, `Box.register_ok`, `Box.admit_ok` | Each successful step is spelled out with the exact board it returns. A new key is well formed, larger than every earlier key, no authority key and within the declared roll size. An admitted cast has a complete roll, the next position, a time no earlier than the last, a registered voter, the receipt's tracker and that voter's next revision. |
| `Box.step_ok` | `step` accepts a row in exactly four cases: a key that `Board.register` accepts, a cast that `Board.admit` accepts, a close with a valid witness quorum on a complete roll, and a tally whose totals verify after the close. |
| `Box.reached_iff_replay` | A board is `Reached` by some keys and casts exactly when `replay` of those rows succeeds and no close has been read. |
| `Box.roll_increasing`, `Box.roll_distinct` | Registered keys strictly increase in registration order. No key is registered twice. |
| `Box.roll_members`, `Box.roll_size`, `Box.roll_keys` | The roll holds exactly the registered keys and never more than the declared number. Each is a well-formed RSA key and none is an intake, witness or transport key. |
| `Box.roll_hash`, `Box.roll_complete` | The roll hash chains every registered key in order. A complete roll has exactly the declared number of keys, and its chained hash is the roll commitment in the configuration. |
| `Box.admit_needs_roll`, `Box.register_needs_room`, `Box.roll_sealed`, `Box.no_key_after_cast`, `Box.keys_then_casts` | No cast is admitted before the roll is complete and no key is registered once it is. Every key row therefore precedes every cast row. |
| `Box.admissions_counted`, `Box.admission_positions`, `Box.admission_times` | The count is the number of admitted casts and fits the four-byte field of the close. The i-th admitted receipt carries position i. Receipt times never decrease. |
| `Box.chain_head` | The chain head is the hash chain over every admitted receipt message in order, starting from a value that names the pin. |
| `Box.admission_checked`, `Box.effective_registered`, `Box.turnout_bound` | Every admitted cast passed `ticket` and `envelope` for this election, pairs the receipt with the envelope's own tracker and comes from a key on the roll. Turnout is at most the roll size. |
| `Box.revisions_consecutive`, `Box.revisions_increasing` | One voter's admitted revisions are exactly 1, 2, …, m in admission order. |
| `Box.effective_is_last`, `Box.effective_absent`, `Box.effective_revision` | A voter's effective ballot is the last envelope admitted for that voter and carries the highest revision. A voter with no admitted envelope has no effective ballot. This lifts `Box.replaced` from one step to the whole record. |
| `Box.effective_perm`, `Box.turnout_eq` | The effective ballots are the last admitted envelope of each registered voter who cast, with none missing and none repeated. Turnout is their number. |
| `Box.aggregate_eq`, `Box.aggregate_length`, `Box.aggregate_column` | The aggregate has one ciphertext per tally column. Column j is the component-wise product modulo p of column j of exactly those last envelopes. Earlier revisions contribute nothing. |
| `Profile.Cipher.times_comm`, `Profile.Cipher.times_assoc`, [`Profile.Columns.combine_perm`](../SafeVote/Profile/Columns.lean) | `Cipher.times` is commutative and associative, so the product of a list of vote vectors does not depend on their order. |
| `Box.aggregate_order_independent` | Two accepted records with the same number of tally columns in which every voter's last admitted envelope is the same have the same aggregate, whatever the order of admission. |
| `Box.status_iff` | The receipt answer is characterised against the admitted rows. `not-requested` means no receipt was supplied. `outside-close` means the receipt's position is not below the count. `slot-conflict` means the row at that position carries a different receipt. `counted` means the row carries this receipt and its voter's last admitted envelope has this tracker. `superseded` means the row carries this receipt and that last envelope has another tracker. |
| `Box.status_exhaustive`, `Box.verdicts_exclusive`, `Box.Verdict.code_injective` | For every accepted record exactly one of the five conditions holds, and the five answers are different strings. |
| `Box.counted_of_last`, `Box.later_of_superseded` | A receipt whose row is the last one admitted for its voter is reported as counted. A receipt reported as superseded matches its row, and a later row from the same voter was admitted with a higher revision. |
| `Box.counted_iff_last`, `Box.superseded_iff_later` | If one voter's admitted revisions carry different trackers, counted means exactly that the receipt's row is the last one admitted for its voter, and superseded means exactly that a later one exists. The hypothesis is explicit in both statements. |
| `Box.replay_iff` | `replay` accepts exactly three shapes of record: keys then casts, those followed by one close with a valid quorum on a complete roll, and those followed by one tally whose totals verify. Nothing can follow the tally. |
| `Box.verified_recount` | What the answer `verified-recount` rests on. The record is a header, keys, casts, one close and one tally with two shares. The configuration hashes to the pin. The roll is complete. A witness quorum signed the close, which hashes the pin, the number of admitted casts and the receipt chain. Two different guardians' shares were checked against this board's aggregate. The totals pass the column and contest-sum checks with turnout equal to the number of voters who cast. The report repeats those values and the receipt answer. |
| `Box.summary_recount_ok`, `Box.verifyTotals_ok` | A recount report exists only for a record that ended in a checked tally on a complete roll. An accepted tally row carries exactly two shares. |
| `Box.batch_eq`, `Box.batch_ok` | The bounded adapter runs `replay` on the rows after the header followed by `summary`, errors included. It remains in Lean for the proofs. The reference CLI accepts only streaming recounts. |
| `Profile.quorum_ok` | An accepted quorum holds at least three signatures from different positions in the key list. Each is valid over the message for the key at its position. |
| `Profile.shared_indices`, `Profile.quorum_overlap` | Two sets of at least three distinct positions out of four share at least two positions. |
| `Profile.quorum_intersect` | Two accepted quorums over the same four keys contain two different positions whose keys signed both messages. |
| `Box.feed_append`, `Box.feed_chunks`, `Box.run_chunks` | Feeding the reader two chunks in turn is feeding their concatenation. The answer depends on the bytes of the input and not on where they were cut into chunks. |
| `Box.feed_line`, `Box.feed_frame`, `Box.feed_lines`, `Box.consume_replay` | Complete lines are handled one at a time. After the receipt line, feeding them is folding `consume` over them. Lines that parse to a header and rows go through `consume` exactly as the rows go through `replay`. |
| `Box.split_lines`, `Box.feed_clean` | Every byte string is complete lines followed by a rest without a newline. Bytes without a newline only extend the line in progress, up to the size limit. |
| `Box.run_record`, `Box.run_record_receipt` | For a record of complete canonical lines the reader's answer is `summary` of `replay` on the parsed rows, with or without a receipt line first. The bounded adapter computes the same two functions. |
| `Box.run_ok` | Every input the reader accepts is complete lines and nothing else: the receipt line when the mode asks for one, then lines that parse to a header and the rows `replay` accepted. The answer is `summary` of the state `replay` ended in. |
| `Box.parse_ok`, `Box.parse_unique` | An accepted line is within the size limit and is exactly the compact encoding of its value. Two accepted lines that hold the same value are the same bytes. |
| `Profile.append_inj`, `Box.word_injective`, `Box.hash_injective` | Concatenations cut at the same place agree part by part. The four-byte encoding of a number below 2^32 determines the number. Equal digests under one label have equal payloads, or the two inputs given to SHA-256 differ and have the same digest. `Collide x y` is that statement about two named inputs. |
| `Box.message_injective`, `Box.link_injective`, `Box.close_injective`, `Box.tracker_injective` | The receipt message, a chain link, the close and the tracker each determine the fields they hash. Equal digests with different fields make the two hashed inputs collide, and each theorem names both inputs. For the tracker the last field is the compact encoding of the signed body. |
| `Box.tracker_revision` | Two accepted envelopes with the same tracker carry the same revision, or their signed bodies differ and share a compact encoding, or their two tracker inputs collide. |
| `Box.chain_injective`, `Box.close_commits` | Two reachable boards with the same close have the same pin and admitted receipts with the same positions, times and trackers in the same order, or an input hashed for one close collides with an input hashed for the other. `closeInputs` lists every input hashed when a close is recomputed from the admitted receipts. |
| `Box.closes_share_witnesses`, `Box.conflicting_closes` | Two boards reached under one pin and header check against the same election. If a quorum signed the close of each, two different witness positions hold keys with a valid signature on both closes. If the admitted receipts differ, the two closes differ, or an input hashed for one collides with an input hashed for the other. |
| `Profile.Lucas.prime`, `Profile.Lucas.generates`, `Profile.Lucas.fermat`, `Profile.Lucas.inverse` | Lucas's theorem, for any numbers n and a. `Lucas n a` says that the (n − 1)-th power of a is one modulo n and that its ((n − 1)/r)-th power is not one for every prime r dividing n − 1. Then n is prime, every nonzero residue of n is a power of a, the (n − 1)-th power of every nonzero residue is one, and its (n − 2)-th power is its inverse. `Prime n` says that n is at least two and divisible only by one and itself. |
| `Profile.Pratt.check_sound`, `Profile.Pratt.check_prime` | `Pratt.check` checks a Pratt certificate and Lean's kernel can run it. A line names a number, a witness and the prime factors of the number minus one with their exponents. Each factor other than two needs a line of its own further down. Every number in an accepted certificate has a witness that passes Lucas's test, so it is prime. |
| `Profile.qCertificate_ok`, `Profile.q_value`, `Profile.q_prime` | q is 2^256 − 189 and it is prime. The kernel runs `Pratt.check` on a certificate of 43 lines, one for each odd prime the proof uses. The certificate was found by factoring outside Lean, and the [certificate script](../scripts/pratt-certificate.py) finds it again with the Python standard library. It is data that the kernel checks, so neither the script nor any other search is trusted. |
| `Profile.q_inverse`, `Profile.q_inverse_of_mod_ne_zero`, `Profile.q_dvd_mul` | `Nat.powMod x (q - 2) q` inverts every nonzero residue x of q, and every x that q does not divide. If q divides a product it divides one of the factors. |
| `Profile.num_limbBytes` | The number `num` reads from the bytes of 32-bit limbs is the value of the limbs. The kernel computes with p and g in that form, in one pass over the limbs. |
| `Profile.one_lt_p`, `Profile.p_fits`, `Profile.q_large`, `Profile.q_fits`, `Profile.g_lt_p`, `Profile.g_ne_one`, `Profile.g_order`, `Profile.g_member` | p exceeds 1 and is below 256^512. q lies strictly between 2^32 and 2^256. g lies strictly between 1 and p, its q-th power is one modulo p, and it passes `member`. The kernel computes the facts about p and g in one evaluation on the 4096-bit numbers. p is not proven prime. |
| `Profile.power_eq_one_iff`, `Profile.power_eq_power_iff`, `Profile.power_injective`, `Profile.member_power_eq_power_iff` | An element whose q-th power is one modulo p, and which is not one modulo p, has order exactly q. Two of its powers are equal exactly when the exponents agree modulo q, so exponents below q are determined by the power. This covers every number other than one that passes `member`. p is not assumed prime. |
| `Profile.g_log`, `Profile.g_power_eq_iff` | Exponents of g below q are determined by the power. Two powers of g are equal exactly when the exponents agree modulo q. |
| `Profile.power_add`, `Profile.power_power`, `Profile.power_order` | Powers modulo p add and multiply their exponents. An element whose q-th power is one only sees exponents modulo q. |
| `Box.encryption_lifted`, `Box.lifted_times` | The product law. `Cipher.times` on two lifted ElGamal encryptions under one key that passes `member` adds the nonces and adds the encrypted numbers. The executable `encryption` is the lifted encryption of one or of zero. |
| `Box.product_lifted`, `Box.aggregate_lifted` | If column j of every voter's last admitted envelope is a lifted encryption under one key that passes `member`, column j of the aggregate is the lifted encryption of the sum. |
| `Box.weight_recombines`, `Box.shares_recombine` | The Lagrange identity for `weight`. Two values of a line at different points below q, multiplied by the two weights, sum to its value at zero modulo q. In the exponent of an element whose q-th power is one, the two shares recombine to the power of that value. `weight` divides with `Nat.powMod x (q - 2) q`, which inverts x modulo q by `Profile.q_inverse`. `weight_recombines` is `Profile.lagrange_interpolation` for a quorum of two. |
| `Box.column_value`, `Box.column_check_iff` | With honest shares of the key, the column equation of `columnsOK` holds for a claimed total exactly when it is the encrypted number, both below q. The proof takes the order of g from `Profile.g_order` and reads the number off the power of g with `Profile.g_log`. |
| `Box.weights_pair`, `Box.recombine_pair`, `Box.columnsOK_eq` | The box is the case of two guardians. `weight i j` and `weight j i` are the Lagrange weights of the quorum of i and j, and `columnsOK` returns what `Suite.columnsOK` returns for the suite `int4096` and two share sets, on every input. |
| `Box.columnsOK_column`, `Box.honest_total` | An accepted `columnsOK` check gives each column's equation and a total no larger than the turnout. If column k of every voter's last admitted envelope is a lifted encryption under `g ^ s`, both shares for that column are honest and turnout is below q, the reported total of column k is the sum of the encrypted votes. |
| `Profile.fixed_injective`, `Profile.point_injective`, `Profile.point_pair_injective` | The fixed-width encoding determines a number that fits the width. `point` therefore determines a residue modulo p, and two concatenated points determine both residues. |
| `Profile.join_size`, `Profile.join_injective` | Fields of one width, joined, take that width times their number. Two lists of equally many fields of one width that join to the same bytes are the same list. |
| `Profile.Suite`, `Profile.Suite.Laws` | A suite is what the proofs use of a group of prime order. `Suite` holds the operations: the order q, the elements one, g and the inverse of g, `mul`, `power`, the test `member`, an encoding of elements in `eltBytes` bytes, the width `scalarBytes` of an encoded exponent, and `challenge`, which takes the bytes a proof hashes to a number. `Laws` is the list of facts the theorems use. q exceeds 1, fits `scalarBytes` bytes, and `Nat.powMod x (q - 2) q` inverts every nonzero x below q. Members are closed under `mul` and `power`. On members `mul` is associative and commutative with unit one, `power` counts multiplications and the q-th power is one. g is a member other than one and its inverse is a member. The encoding has its width and determines a member. A challenge is below q. No law speaks of an element that fails `member`, and no law fixes the size of q or a width. |
| `Profile.Suite.Laws.power_add`, `Profile.Suite.Laws.power_power`, `Profile.Suite.Laws.power_order`, `Profile.Suite.Laws.power_injective`, `Profile.Suite.Laws.power_eq_power_iff`, `Profile.Suite.Laws.g_log` | The exponent laws in any suite with these laws. Powers of a member add and multiply their exponents and see them only modulo q. A member other than one has order exactly q, so two of its powers are equal exactly when the exponents agree modulo q. Exponents of g below q are determined by the power. |
| `Profile.Suite.Laws.lifted_times`, `Profile.Suite.Laws.product_lifted`, `Profile.Suite.Laws.lifted_number`, `Profile.Suite.Laws.encrypts_unique`, `Profile.Suite.Laws.not_both`, `Profile.Suite.Laws.ones_parts` | Lifted ElGamal in any suite, for a key that is a member. Encryptions under one key multiply to the encryption of the sum. A ciphertext encrypts at most one number below q. For encryptions of numbers that are at most one, the sum of the numbers is the number of ciphertexts that encrypt one. |
| `Profile.Suite.Laws.chaum_pedersen_extract`, `Profile.Suite.Laws.chaum_pedersen_sound`, `Profile.Suite.Laws.chaum_pedersen_unique`, `Profile.Suite.Laws.chaum_pedersen_forced`, `Profile.Suite.Laws.schnorr_extract`, `Profile.Suite.Laws.schnorr_sound`, `Profile.Suite.Laws.schnorr_unique` | Special soundness and the unique-challenge form of the Chaum-Pedersen and Schnorr checks in any suite. The four elements of the statement are members and both answers are below q. `forcedChallenge` is defined from the statement and the commitment bytes without any hash. |
| `Profile.Suite.Laws.honest_commitments`, `Profile.Suite.Laws.encrypts_zero_iff`, `Profile.Suite.Laws.encrypts_succ_iff`, `Profile.Suite.Laws.encrypts_one_iff` | The answer an honest prover computes recomputes to the commitments it made. A ciphertext encrypts zero exactly when one exponent takes g to its first component and the key to its second. Dividing the second component by g lowers the encrypted number by one. |
| `Profile.Suite.Laws.encode_pair_injective`, `Profile.Suite.Laws.cipherBytes_injective`, `Profile.Suite.Laws.commitments_size` | Two encoded members in a row determine both members, the bytes of a ciphertext in the group determine it, and commitment bytes have twice the width of an element. |
| `Profile.Interpolation.moments`, `Profile.Interpolation.interpolation` | Interpolation at zero in any commutative ring, proven once. Take different points and, for every two of them, an inverse of their difference. The weight of a point is the product over the other points of that point times the inverse of the difference. The weights sum to one, weighted by a power of the points that is positive and below their number they sum to zero, and the weighted values of a polynomial with at most as many coefficients as there are points sum to its constant coefficient. The proof is an induction on the number of points and uses no division and no determinant. |
| `Profile.lagrange`, `Profile.lagrange_sums`, `Profile.lagrange_interpolation`, `Profile.lagrange_pair`, `Profile.ratio_line` | The same for natural numbers modulo q, as a verifier computes it. `lagrange q quorum i` is the Lagrange coefficient at zero of the index i among the indices of the quorum, with every division done by `Nat.powMod x (q - 2) q`. If that inverts every nonzero x below q, the identities hold modulo q for any list of different indices below q. The proof reads the numbers in `Fin q`. For two indices the weights are the two factors that `Box.weight` computes. |
| `Profile.Suite.shareKey`, `Profile.Suite.columnOK`, `Profile.Suite.columnsOK`, `Profile.Suite.columnOK_iff`, `Profile.Suite.columnsOK_column`, `Profile.Suite.columnsOK_length` | The executable column check for any number of share sets. `shareKey` is the public share key of guardian i, the product of the commitments to the sharing polynomial each raised to a power of i. `columnOK` accepts a total within the turnout, one factor for every weight, and the equation that the factors raised to the weights times g to the total are the second component of the ciphertext. `columnsOK` runs it on every column and rejects lists that do not end together. An accepted check gives `columnOK` for each column on the entries of the share sets at that column, a total for every ciphertext and a factor in every share set for every ciphertext. |
| `Profile.Suite.Laws.weight_sums`, `Profile.Suite.Laws.shareKeys_recombine`, `Profile.Suite.Laws.honest_column`, `Profile.Suite.Laws.sound_total`, `Profile.Suite.Laws.columns_sound` | Any k of n guardians, in any suite. Take commitments to a sharing polynomial that are members and a quorum of different indices below q with at least as many guardians as the polynomial has coefficients. The public share keys of the quorum, raised to an exponent r and to the weights of the quorum, multiply to the election key raised to r. The column equation for a lifted encryption and honest factors holds only for the encrypted number. If every counted ciphertext encrypts zero or one, every factor is honest and the turnout is below q, a total that `columnOK` accepts is the number of counted ciphertexts that encrypt one. No commitment has to be a power of g, and the bounds are stated against the order of the suite. |
| `Profile.Suite.limitOK`, `Profile.Suite.answersOK`, `Profile.Suite.limitOK_iff`, `Profile.Suite.answersOK_iff` | The limit proof in any suite. It shows that a ciphertext encrypts one of the numbers from zero to a limit L without showing which, and has one Chaum-Pedersen branch for every number. `limitOK` is the executable check. It accepts exactly when L is below q, there is one answer for every number from zero to L, every challenge and answer is below q, and the challenges sum modulo q to the challenge of the suite for the hash input. The hash input is a context, the key, the ciphertext, the recomputed commitments of every branch and L. The context is an opaque byte string that a record format fills. `answersOK` is the same check with the challenge given as a number, for a format that hashes other bytes. Neither tests the ciphertext. The theorems ask that both of its components are members. |
| `Profile.Suite.Laws.limit_openings`, `Profile.Suite.Laws.limitOK_sound`, `Profile.Suite.Laws.answers_sound` | Special soundness of the limit proof, for a key and a ciphertext that are members. Two lists of valid answers that recompute to the same commitments carry the same challenge in every branch, or the ciphertext encrypts the number of a branch. Two accepted proofs for one ciphertext with the same commitments that split the challenge differently therefore show that it encrypts a number from zero to L. |
| `Profile.Suite.forcedLimit`, `Profile.Suite.Laws.forced_sum`, `Profile.Suite.Laws.limitOK_forced`, `Profile.Suite.Laws.answers_forced` | The unique-challenge form. If the ciphertext of an accepted limit proof encrypts no number from zero to L, the hash `limitOK` computed equals `forcedLimit`, a value defined from the key, the ciphertext and the commitments without any hash. |
| `Profile.Suite.Laws.limit_input_fixes` | Two limit proofs whose hash inputs are the same bytes have the same context, key, ciphertext, limit and commitments. The contexts may have any length. The limit is the last field and has a fixed width, and it determines the width of every field between the context and itself. The keys are members, the ciphertexts are in the group, the limits are below q and each proof has one answer for every number up to its limit. `forcedLimit` is therefore a function of the hash input. |
| `Profile.Suite.limitProve`, `Profile.Suite.Laws.limitProve_accepted` | Completeness of the limit proof. `limitProve` is an executable prover for the lifted encryption of a number up to L. It takes the nonce, a witness and a simulated answer for every other branch from the host. `limitOK` accepts every proof it returns for that encryption with the same context, key and limit, for a key that is a member. The prover is for research and tests and offers no constant-time execution guarantee. |
| `Profile.Suite.Laws.selections_count`, `Profile.Suite.Laws.limit_selections` | The contest rule in any suite. Take fewer than q ciphertexts that each encrypt zero or one under a key that is a member. If their product encrypts m below q, exactly m of them encrypt one. If their product encrypts a number from zero to L, at most L of them encrypt one. |
| `Profile.Suite.contestOK`, `Profile.Suite.contestOK_iff`, `Profile.Suite.Laws.contest_limit`, `Profile.Suite.Laws.contest_forced`, `Profile.Suite.Laws.limitProve_product` | The executable check of one contest with a limit. Every option carries a valid ciphertext and an accepted limit proof with limit one for it, and the product of the options' ciphertexts carries an accepted limit proof with limit L. Take a contest that passed with fewer than q options. If the statements of those proofs hold, at most L options encrypt one. `contest_forced` names the failure cases. At most L options encrypt one, or an option's proof was accepted although its ciphertext encrypts neither zero nor one, or the limit proof was accepted although the product encrypts no number up to L. In each of those cases the hash the proof was compared with equals its forced value. The theorem does not say that those cases are unlikely. `limitProve_product` is completeness for the product: `limitOK` accepts what the prover returns for the sums of the nonces and of the encrypted numbers. |
| `Profile.Suite.ones_columns`, `Profile.Suite.columns_bound`, `Profile.Suite.totals_bound` | The totals bound. Counting the ciphertexts that encrypt one option by option gives the same number as counting them ballot by ballot. If every counted ballot has at most L options of a contest that encrypt one, the numbers for the contest's options sum to at most L times the number of ballots. Reported totals that equal those numbers sum to at most that, and `columns_sound` concludes that equality for each column of an accepted tally. No law of the suite is used. |
| `Profile.int4096`, `Profile.int4096_laws`, `Profile.member_one`, `Profile.member_mul`, `Profile.member_power` | The fixed group is a suite. Its elements are natural numbers, `member`, `mul`, `power` and `point` are the executable functions, an element takes 512 bytes and an exponent 32, and a challenge is the SHA-256 digest read as a number and reduced modulo q. Every law is proven from `Profile/Parameters.lean` and `Profile/Group.lean` with no assumption, and p is still not proven prime. The bounds `q_fits`, `q_large` and `p_fits` belong to this suite and appear in no law. |
| `Profile.member_iff`, `Box.response_valid`, `Box.valid_inGroup`, `Box.product_inGroup` | `member` accepts exactly the nonzero residues modulo p whose q-th power is one. `Response.valid` accepts exactly a challenge and an answer below q. Both components of a ciphertext that passes `Cipher.valid`, and of any product of such ciphertexts, pass `member`. `InGroup` says that of a ciphertext. |
| `Box.chaum_pedersen_extract`, `Box.chaum_pedersen_sound` | Special soundness of `commitments`. Two valid answers with different challenges that recompute to the same commitment bytes give one exponent that takes `left` to `publicLeft` and `right` to `publicRight`. The theorem needs that all four elements pass `member`. The first form takes an inverse of the challenge difference modulo q and names the exponent. The second takes that inverse from `Profile.q_inverse`. |
| `Box.chaum_pedersen_unique`, `Box.chaum_pedersen_forced` | The unique-challenge form. If no such exponent exists, two valid answers with the same commitment bytes carry the same challenge. The challenge of any valid answer is then `forcedChallenge`, a value defined from the four elements and the commitment bytes without any hash. |
| `Box.schnorr_extract`, `Box.knowledge_sound`, `Box.knowledge_unique` | The same for the check in `coefficient`. Two accepted knowledge proofs for one coefficient with the same commitment and different challenges show that the coefficient is a power of g. If it is not, at most one challenge can be answered for a given commitment. |
| `Box.encrypts_zero_iff`, `Box.encrypts_one_iff` | Under a key that passes `member`, a ciphertext is a lifted encryption of zero exactly when one exponent takes g to its first component and the key to its second. It is a lifted encryption of one exactly when that holds after the second component is divided by g. These are the two branches of the selection proof. |
| `Box.bitOK_iff`, `Box.bitOK_limit`, `Box.bit_commits`, `Box.bit_openings`, `Box.bitOK_sound` | `bitOK` accepts exactly when the ciphertext and both answers are valid and the two challenges sum to the hash modulo q. That is the limit check of the suite with limit one. `bitOK` accepts exactly when the ciphertext is valid and `Suite.answersOK` accepts the two answers for the limit one and the hash of this format, and its two commitments are the branch commitments of the suite. Two accepted ballots with the same ciphertext and the same recomputed commitments that split the challenge differently show that the ciphertext encrypts zero or one under the key. The key must pass `member`. `bit_openings` is `Suite.Laws.limit_openings` for two branches. |
| `Box.bitOK_forced`, `Box.forcedBit_eq` | If the ciphertext of an accepted ballot encrypts neither zero nor one, the hash `bitOK` computed equals `forcedBit`, a value defined from the key, the ciphertext and the two commitments without any hash. `forcedBit` is `Suite.forcedLimit` for two branches, and the theorem is `Suite.Laws.answers_forced` for the limit one. |
| `Box.contest_sound`, `Box.contest_forced` | The same two statements for the contest proof in `checkContest`. Its statement is that the product of the selections encrypts one. |
| `Box.share_sound`, `Box.share_forced` | The same two statements for the share proof in `partialProof`. Its statement, `HonestShare`, is that one exponent takes g to the guardian's public share key `Election.shareKey` and the ciphertext's first component to the factor. |
| `Box.bit_input_fixes`, `Box.share_input_fixes` | Two selection proofs with keys below p and valid ciphertexts whose hash inputs are the same bytes have the same pin, key, ciphertext and commitments. Two share proofs with ciphertexts in the group and factors below p whose hash inputs are the same bytes have the same share key, ciphertext, factor and commitments. The forced value of each is therefore a function of its hash input. No such statement is proven for the contest proof. |
| `Box.encryption_valid`, `Box.prepare_accepted` | Completeness of the selection proof. Every ballot that `prepare` returns carries the `encryption` of the choice, and `bitOK` accepts it under the same pin and key, for a key that passes `member`. `Profile.g_log` shows that g raised to a nonce between zero and q is not one. |
| `Box.coefficient_ok`, `Box.election_keys`, `Box.election_members`, `Box.election_widths` | The election key and the slope of an accepted configuration are products of guardian coefficients. Each coefficient is a member other than one and carries an accepted knowledge proof. The key and the slope are therefore members. An accepted configuration declares at most 128 tally columns. |
| `Box.checkContest_ok`, `Box.envelope_checked`, `Box.envelope_selected` | The ciphertexts of an accepted envelope are the selections of its contests, one group per declared contest and in that order. Every selection carries a selection proof that `bitOK` accepted under the election key, and every contest carries an accepted contest proof for its selections. This restates what `envelope_ok` leaves to the code. |
| `Box.partialProof_ok`, `Box.decryption_ok` | An accepted share set names a guardian from 1 to 3. Each factor is a member and carries an accepted share proof for the ciphertext in its own column, the close of this board and that guardian. |
| `Box.lifted_number`, `Box.not_both`, `Box.bits_parts`, `Box.ones_parts` | A lifted encryption under a key that passes `member` determines its number below q, so no ciphertext encrypts both zero and one. For ciphertexts that each encrypt zero or one, the sum of the encrypted numbers is `ones`, the number of ciphertexts that encrypt one. |
| `Box.shareKey_eq`, `Box.honestShare_eq`, `Box.weight_sums`, `Box.shareKeys_recombine`, `Box.honest_column` | `Election.shareKey` is the share key of the suite for the two commitments `key` and `slope`, and the statement of the share proof is the statement of the suite. The two weights sum to one modulo q and, weighted by the guardian indices, to zero. Two guardians' public share keys, raised to an exponent r and to the two weights, multiply to the election key raised to r. The key and the slope must pass `member`. The column equation of `columnsOK` for a lifted encryption and two honest shares therefore holds only for the encrypted number. The last two are `Suite.Laws.shareKeys_recombine` and `Suite.Laws.honest_column` for a quorum of two. |
| `Box.sound_total` | The total from the statements of the proofs. Take a reached board and totals that pass `columnsOK` for two different guardian indices below q. If every counted ciphertext of column k encrypts zero or one under the election key and both factors for column k are honest, the reported total of column k is the number of counted ciphertexts in that column that encrypt one. Unlike `honest_total` this does not assume that the key is a power of g, that the shares lie on a line or that turnout is below q. It is `Suite.Laws.sound_total` for a quorum of two. |
| `Box.one_selection`, `Box.contest_one` | If every selection of a contest encrypts zero or one and their product encrypts one, exactly one selection encrypts one. Every contest of an accepted envelope carries the proofs whose statements are these two conditions. `one_selection` is `Suite.Laws.selections_count` for the number one. |
| `Box.counted_selected`, `Box.aggregate_counted`, `Box.columnsOK_length`, `Box.recount_sound` | The chain from the conclusions of `verified_recount`. For every tally column the two factors and the total exist. Every counted ciphertext of the column carries a selection proof that `bitOK` accepted under the election key. Each factor carries an accepted share proof for the product of the counted ciphertexts, the close of this board and its guardian. If the statements of those proofs hold, the total is the number of counted ciphertexts in the column that encrypt one. |
| `Box.recount_forced` | The same chain with the failure cases named. For every tally column the total is that number, or a counted ciphertext has an accepted selection proof although it encrypts neither zero nor one, or one of the two factors has an accepted share proof although it is not honest. In each of those cases the hash the proof was compared with equals its forced value. The theorem does not say that those cases are unlikely. |

These are statements about the executable definitions. Supporting lemmas in the same files are not listed. The header goes through `beginBoard` and every later row through `step`. `batch_eq` covers their use by the bounded adapter. `run_record` and `run_ok` cover their use by the streaming reader. The reader theorems are about `Reader`, the pure state machine that assembles lines, takes the receipt line, enforces the size limit and checks the canonical encoding. `stream` is a loop that reads chunks from the operating system and passes each one to `Reader.feed`. That loop is not modelled.

For the selection, contest and share proofs the algebraic part of soundness is proven and the probabilistic part is not. The algebraic part is special soundness and the unique-challenge form of each check. Every membership and range fact those theorems need comes from a check in the executable code. `election_members` takes the membership of the election key and the slope from `member` in `coefficient`. `Cipher.valid` in `bitOK` covers every ciphertext, `member` in `partialProof` every factor and `Response.valid` every challenge and answer. `point_injective` shows that the commitment encoding is injective on residues. No needed check was found missing. `recount_sound` joins the pieces for an accepted record: `verified_recount`, then the statements of the selection and share proofs, then the total of each column as the number of counted ciphertexts that encrypt one. `verified_recount` alone shows only that the totals satisfy the checked equations for this aggregate.

What is not proven is that a false statement is unlikely to pass. The `_forced` theorems reduce that to one event per proof: a hash equals a value that is defined without the hash. `recount_forced` names those events for a wrong total. That a hash function produces such a value with probability about 1/q per attempt is the random-oracle argument. It is not formalised, and none of these theorems is a statement about SHA-256. The theorems about an accepted record say that an accepted proof exists for each counted ciphertext and each factor. They do not identify it as the proof in the record. For the selection and share proofs the forced value is a function of the hash input, by `bit_input_fixes` and `share_input_fixes`. For the contest proof this is not proven. Its hash input holds the scope, a digest of the encoded selections and the commitment. The key enters only through the pin at the start of the scope and the product of the selections only through that digest. Binding them takes collision resistance and an injective JSON printer, and neither is proven. The tally chain does not use the contest proof or the knowledge proofs of the guardian coefficients. It needs the key and the slope to be members and nothing about who knows their exponents. `contest_one` uses the contest proof.

The algebra of these proofs is stated once, for any suite that satisfies `Suite.Laws`, and no theorem about a suite takes anything else about the group. The `Box` theorems are that algebra for the suite `int4096`, written with the executable definitions. A second group needs its own `Suite` and its own proof of `Laws`. The arithmetic of the tally is proven for a quorum of any k different guardians and a sharing polynomial with at most k coefficients. The box uses it with two guardians and a line, and its record format is unchanged. The limit proof is defined for any suite, and its theorems, the contest rule and the totals bound are proven for any suite. The hash input of a limit proof holds the whole statement after a context that a record format fills, and `limit_input_fixes` holds for it. The record of the box carries no limit proof. Its selection proof is the same check for the limit one with the hash input of this format, which has no field for the limit. The theorems about the selection, contest and share proofs of this record, with `bit_input_fixes` and `share_input_fixes`, are stated for the byte layout of this format and for `int4096` only.

No theorem listed here carries an assumption about the fixed parameters `p`, `q` and `g`. `int4096_laws` proves every law of the suite, and `Profile/Parameters.lean` proves the facts that are used: `Nat.powMod x (q - 2) q` inverts every nonzero `x` below `q` modulo `q`, the `q`-th power of `g` is one, exponents of `g` below `q` are determined by the power, `p` exceeds 1 and fits 512 bytes, and `q` lies between 2^32 and 2^256. `q` is proven prime from a Pratt certificate. The certificate was found by factoring outside Lean. Lean's kernel runs `Pratt.check` on every line of it, and `Pratt.check_sound` proves that every number in an accepted certificate is prime, so nothing about the search is trusted. The facts about `p` and `g` are computed by the kernel on the 4096-bit numbers. Each computation is a `decide +kernel`. The kernel evaluates it with its built-in arithmetic on large numbers. It is not `native_decide` and adds no axiom. `p` is not proven prime and no theorem needs it. The reasoning is about the powers of a single element whose `q`-th power is one, and it holds for any modulus. It is not proven that every number that passes `member` is a power of `g`. The usual argument for that uses that `p` is prime. The hypotheses that remain in the arithmetic theorems are about the record. `aggregate_lifted`, `column_check_iff` and `honest_total` assume that every counted ciphertext is a lifted encryption and that both shares are honest. `sound_total` replaces those two assumptions by the statements of the proofs.

There is no proof of ballot secrecy, the JSON parser and printer, the compiler and runtime, the IO wrapper, endpoint integrity, registration completeness or recovery. The framing theorems reduce equal digests to a collision between two named inputs. Collision resistance is neither proven nor assumed. `counted_iff_last` and `superseded_iff_later` assume that one voter's revisions carry different trackers. `tracker_revision` reduces that to a collision or to two different signed bodies with the same compact encoding. Lean's JSON printer is opaque to the kernel, so the second case is not excluded. `counted_of_last` and `later_of_superseded` hold without the assumption. `quorum_intersect` and `closes_share_witnesses` count valid signatures. They say nothing about forgery or about whether a witness is honest.

A signer quorum can endorse an incomplete board. Check each saved receipt independently. In particular, a verified count with a slot conflict is a disputed receipt. The active voter map and its revision links are public. A registrar can link its own mapping to the public log. Two compromised guardians could decrypt individual ballots. One honest witness shared between any two signing quorums prevents conflicting closes only if it preserves its one-close state. `quorum_overlap` gives two shared witnesses among four, so one of them is honest when at most one witness is dishonest.

[Format 1 tests](../tests/test_box.ts) exercise SQLite intake directly and check concurrent returns, restart, deadline, empty turnout, valid and invalid thresholds, conflicting and missing receipts, and a valid decryption of the wrong final set. The [operator regression](../tests/test_ceremony.ts) calls the role functions directly with separate files, encrypted evaluations and a 2,048-key abstaining roll. It checks offline replay and refusal to open a missing database. These calls do not establish process isolation or independent custody. A security evaluation and election-scale measurements remain outstanding.

[checkedCounts_sound](../SafeVote/Box/Tabulate.lean) proves that candidate counts returned by the final operator check satisfy the recount column equations and sum to turnout times the number of contests. This theorem does not prove the search always succeeds or authenticate a proposed aggregate. Replaying the signed record derives the aggregate from the effective ballots and checks the proposed tally against it.

The [streamed-roll test](../tests/test_reference_limits.ts) checks the historical reader with 2,048 registrations and three admissions, including a replacement. It checks the totals and eight boundary refusals.

The [historical evidence tests](../tests/test_evidence.ts) use Lean’s `recount-with-receipt` to distinguish a forged claimant ticket from a forged intake signature inside the record. They also check that different guardian pairs can produce distinct files for the same verified close. The [signed-ticket cases](../tests/test_box.ts) cover omissions and conflicting slots. For current Format 2 files, the [offline dispute guide](disputes.md) describes how to check independently witnessed admissions against signed final records.

For Format 2, `make wasm-test` runs 300 [signed tally cases](../tests/fuzz_format2.ts) in Node. Native Lean and Wasm must return byte-identical ballot reports or refusal codes. The [corpus](../tests/fuzz-format2/corpus.ts) supplies signed controls. The test checks each accepted report against expected ballot dispositions, contest totals, group membership and roots computed from the original entries. [Receipt tests](../tests/format2-receipt-cases.ts) derive trackers separately from signed headers and exercise the offline session with native Lean. [Fresh elections](../tests/fuzz/README.md#fresh-elections) compare the count with known plaintext choices. These independent expectations matter because both builds share the protocol logic.

## Format 2 election context

[ElectionContext](../SafeVote/Format2/ElectionContext.lean) computes the
integer suite, definition, roll, election code and amendment hashes. The
key reader checks widths, group membership, a nonidentity joint key and the
expected number of guardian keys. The caller must still establish the key
order, verify the ceremony, authenticate the original digests and replay
the authorized amendments in log order.

Use [BallotContext.Request.snapshot](../SafeVote/Format2/BallotContext.lean)
to derive the group key and the public-tag ballot binding together.
`proof_input_fixes_key` relates two such requests at the same amendment
index. Under the element and CBOR size bounds, equal selection or limit
preimages imply the same joint key or identify two different inputs with
equal SHA-256 digests in the ballot, amendment or election code computations.
It does not assert that collisions are impossible. The theorem applies to
snapshots derived this way. Supplying arbitrary digests and keys directly
to the lower-level functions does not establish that relationship.

[Tests](../tests/ElectionContext.lean) pin each intermediate digest and
refuse a prepared ballot after changing the definition, key, share order
or amendment order.

### Guardian coefficient proofs

[GuardianProof](../SafeVote/Format2/GuardianProof.lean) checks the integer
[§9.2 transcript](spec/09-guardians.md#92-the-ceremony-record). It takes the definition
context, guardian count, threshold and index as inputs. All k responses share
one challenge. Lean proves that equality of the bounded hash inputs fixes
the public fields and that two accepted replies with distinct challenges
and identical reconstructed commitments exhibit a discrete logarithm for
each coefficient. This two-transcript result alone gives no extraction
guarantee from one recorded proof.

The [independent vector](../tests/GuardianProof.lean) includes an identity
coefficient and a two-byte CBOR index. It tests substitutions of the
context, commitments, transport bytes and responses. The transport key
is opaque here.

[CeremonyCommit](../SafeVote/Format2/CeremonyCommit.lean) checks one
commitment row against the expected guardian in a validated roster. The
[test](../tests/CeremonyCommit.lean) includes an independently signed false
proof. [CeremonyKeys](../SafeVote/Format2/CeremonyKeys.lean) checks dimensions
and group membership within a caller budget. It multiplies coefficients
column by column and uses Horner evaluation in the exponent for each
guardian. Lean proves that the resulting encodings equal the product of
the constant commitments and the ordered products of each guardian’s
polynomial evaluations. [Tests](../tests/CeremonyKeys.lean) cover two
matrix sizes, invalid elements and the identity joint key. The algebra
alone cannot establish who supplied each row or in what order.

## Format 2 ballot context

[BallotHeader.Binding.input_injective](../SafeVote/Format2/BallotHeader.lean)
proves that equal preimages fix the supplied amendment digest, public handle,
credential ID, revision and style under the CBOR size bound. [A fixed example](../tests/Parts.lean)
checks the bytes and SHA-256 digest independently. The verifier must still
authenticate the amendment digest at the header's state and check the
voter's eligibility. Part digests and signatures become available only
after sealing and cannot enter this preimage.

## Format 2 nonce derivation

[Nonce.input_injective](../SafeVote/Format2/Nonce.lean) proves that equal
pre-hash bytes fix the seed, ballot digest, contest, purpose and indices
under the CBOR size bound. The suite is an external parameter. The proof
does not establish hash collision resistance or uniqueness after reduction.
`Nonce.prepare_iff` characterizes exactly which derived scalars the local
preparer accepts. [Vectors](../tests/Format2Nonce.lean) test both suites.
Seed generation, authentication of the context and side channels remain
outside these results. This draft code has no voter-facing entry point.

[ContestRandomness.prepare](../SafeVote/Format2/ContestRandomness.lean)
checks the number of columns and scalar derivations against caller budgets.
Each column costs `2 + 2B` derivations. A required limit proof adds `1 + 2L`.
It rejects text ciphertexts pending a slot map and refuses a zero sum of
column nonces even when no limit proof is requested. The payload floor
can rule out impossible sizes but cannot certify the final encoded length.

`Draw.prover_ready` establishes the range prover's input conditions for a
group of the same order. `Draw.prover_accepted` additionally assumes the
group laws and a member key. It uses the algebraic prover's existing
challenge. The [integer proof layer](#integer-contest-proofs) supplies the draft transcript.
Authentication of the style and a proof about the complete serialized ballot
remain separate obligations.
[Tests](../tests/ContestRandomness.lean) exercise both suites' draws,
aggregate cancellation and the integer prover.

## Format 2 encoding

The [Format 2 draft](spec/README.md) runs in the developer rehearsal and two-origin test election. The older `sv-box-1` storage adapters remain only for regression tests. The [Format 2 encoding](spec/02-encoding.md) is deterministic CBOR in four major types: unsigned integers, byte strings, text strings and arrays. [The codec](../SafeVote/Cbor.lean) is an encoder and a decoder over bytes, and the decoder takes its limits on nesting depth and size as arguments. [Typed codecs](../SafeVote/Cbor/Codec.lean) read the decoded data against a schema. The [theorems](../SafeVote/Cbor/Theorems.lean) are these.

| Lean declaration | Scope |
| --- | --- |
| `Cbor.decode_ok`, `Cbor.decode_iff` | Accepted bytes are the encoding of the value returned. The value nests no deeper than the depth limit and the bytes are no longer than the size limit. For a size limit below 2^64 the converse holds, so `decode` accepts exactly the encodings of the values within the limits. |
| `Cbor.decode_encode`, `Cbor.encode_of_decode` | Round trip and uniqueness. Decoding the encoding of a value within the limits returns that value. Bytes that decode to a value are the encoding of that value, so no other bytes decode to it. |
| `Cbor.encode_injective`, `Cbor.decode_agree` | Two values with one encoding, shorter than 2^64 bytes, are the same value. Two decoders that accept the same bytes, each under limits of its own, read the same value. A digest of accepted bytes therefore names one value. |
| `Cbor.decodeFrom_ok`, `Cbor.decodeFrom_iff`, `Cbor.decodePrefix_ok`, `Cbor.decodePrefix_iff` | Reading one item at a position, or from the front of a longer input, consumes exactly the encoding of the value returned. What `decodePrefix` returns as the rest is what follows that encoding. It accepts exactly an encoding within the limits followed by anything. |
| `Cbor.encode_append_inj`, `Cbor.encodeAll_injective` | No encoding is the start of another. Rows written one after another can be cut apart in one way only. |
| `Cbor.Refusal.code_injective` | The sixteen refusals have sixteen different names. |
| `Cbor.Codec.decode_encode`, `Cbor.Codec.encode_of_decode`, `Cbor.Codec.encode_injective`, `Cbor.Codec.decode_agree`, `Cbor.Codec.decodePrefix_ok`, `Cbor.Codec.decodePrefix_encode` | The same statements for every typed codec. A `Codec` is a writer and a reader with the proofs that each undoes the other. Every combinator builds the proofs of the whole from those of its parts: integers in a range, booleans, byte strings of a fixed or bounded length, text, tokens, enumerations, lists, optional values, records, tagged field choices and rows. |
| `Cbor.Example.Definition.codec`, `Cbor.Example.BallotHeader.codec`, `Cbor.Example.Credential.codec`, `Cbor.Example.Row.codec` | [Three structures](../SafeVote/Cbor/Examples.lean) in the shape of the [draft schema](spec/schema.cddl) and a row that is one of them, written with the combinators alone. Their laws come with their definitions. |

These are statements about the definitions the executable runs. A text string is a Lean `String`, which by its type is the UTF-8 encoding of a list of Unicode scalar values, so the theorems say which bytes are accepted as text. The hypothesis that a size is below 2^64 stands wherever it is used. A head cannot carry a longer length. There is no theorem about the notation that `safevote-diagnostics cbor` prints. The theorems say which bytes are refused and not under which code. The order in which a reader decides is written [beside the vectors](../examples/sv2/encoding/README.md#the-refusals), and only the vectors, the test and the fuzzer hold either codec to it.

[`Fields.choice`](../SafeVote/Cbor/Codec.lean) reads a token followed by the fields of the selected case in the same array. Joining alternatives requires a proof that their tag sets are disjoint. A malformed payload cannot fall through to a different case. The [examples](../tests/CborRows.lean) exercise this construction without assigning protocol meaning to the tags.

[Consecutive rows](../SafeVote/Cbor/Rows.lean) use `decodeRows`. The remaining input strictly shrinks at each step. `decodeRows_ok` says a success consumes exactly the encodings of all returned rows and every row meets both limits. `decodeRows_iff` gives the converse for size limits below 2⁶⁴. `decodeRows_agree` gives the same array for two successful readers with different budgets when the input is shorter than 2⁶⁴ bytes. The [tests](../tests/CborRows.lean) check failures after a valid prefix. The caller bounds the entire buffer and decides which schemas are allowed.

A [temporary Wasm module](../wasm/BrowserCbor.lean) runs the native Lean line reader in both offline browsers. [The test](../wasm/test-cbor.ts) checks every response against the recorded vectors. This test adapter is separate from the voter build.

[The test-only TypeScript codec](../tests/reference/cbor.ts) has the same data model, limits and refusal codes and no proof. [The test](../tests/test_cbor.ts) puts the same bytes under the same limits to it and to the Lean executable and requires one answer from both: the same value in the same notation, or the same refusal code. It does so for the 478 [vectors](../examples/sv2/encoding/README.md), which include every example of RFC 8949 Appendix A and Appendix F.1, and for every first byte before a choice of bytes that follow, every boundary of an argument in every form, every Unicode scalar value and 704,387 byte sequences as text. On those the host's strict UTF-8 decoder gives a third opinion. Whatever is accepted must also be what the encoder writes for the value read. [The fuzzer](../tests/fuzz_cbor.ts) does the same for seeded values, rows and edited encodings under limits drawn around the point where refusal begins. `make test` runs 20,000 of them and `make fuzz` runs 500,000. Agreement on these inputs is evidence about the TypeScript codec and no proof of it.

The general typed codec library is in Lean. The test writes 82 rows in the shape of the example structures with the TypeScript encoder and requires the Lean codec to read each back as it was written, and 20 rows that break one rule each to be refused under that rule's code.

[SuiteSpec.read_iff](../SafeVote/Format2/Suite.lean) characterizes successful decoding of the draft’s eight-field suite descriptor. For a size budget below 2⁶⁴ bytes the input must equal the canonical bytes of the registered suite selected by the external identifier and fit both reader limits. The integer and curve encodings are disjoint. [Known answers and mutations](../tests/Format2Suite.lean) cover both registered suites, including altered parameters and a reserved identifier. The caller must authenticate the identifier. Recognizing P-384 parameters supplies no curve arithmetic or hash-to-group implementation.

The [log-entry codec](../SafeVote/Format2/LogEntry.lean) checks the six fields from [§2.4](spec/02-encoding.md#24-rows). Its `decode_encode` theorem covers entries within both limits when the reader’s size limit is below 2^64. `decode_ok` recovers the exact accepted bytes. `leaf_of_decode` and `leaf_fixes_entry` relate those bytes to the leaf hash. Given a log of the claimed size and root, `inclusion` places the canonical entry at the verified index or identifies a collision among the inputs to the tree and proof. This statement assumes neither an authenticated root nor a valid row body. Establishing both remains part of record verification.

[The entry tests](../tests/test_entry.ts) compare the Lean result with Node’s SHA-256. They cover the two-byte bundle length boundary, the full unsigned version range at its endpoints, and a changed public field under an existing proof. Schema diagnostics are internal to the codecs. The log-entry reader reports `encoding.shape` for a wrong field type, length or range.

No reader checks that text is normalised, which the draft leaves to the producer. U+007F passes the rule against control characters as the draft words it.

### Binding a public-tag ballot header

Given a supported version and a 32-byte election code, [the Lean reader](../SafeVote/Format2/BallotHeader.lean) checks a critical ballot-header entry and the supplied body. `BallotHeader.bind_ok` gives the type, version and critical flag, the size bound, exact encoded body, its SHA-256 digest, the tracker computed from the six signed fields and the projection of handle, credential id, state and revision. `bind_unique` says two headers accepted for the same entry and context agree or give a SHA-256 collision on the two bodies.

The [cross-check](../tests/test_header.ts) uses a hand-encoded signing input, Node’s SHA-256 and the Lean executable. Changing the signature alone preserves the tracker. The original entry then fails the body digest check, and an entry with the new digest fails the original inclusion proof. Signature bytes are opaque here. Credential validation, authentication of the election code, admissibility, contest order and proof checks are separate steps.

For test vectors, `safevote-diagnostics ballot-header` reads one request per line. Write the expected version in decimal, then the election code, entry and body in lowercase hex, separated by spaces. A dash denotes empty bytes. The reply is `accept <tracker>`, `refuse <code>` or `fault invalid-line`. An acceptance describes the binding alone.

### Binding the contest parts

Given an independently checked effective style with unique contest identifiers, [BallotPart.checkStyle_ok](../SafeVote/Format2/BallotPart.lean) proves the header names exactly that style and those contests in order, with no duplicates. For each part, `bind_ok` proves the size bound, matching SHA-256, exact canonical encoding and success of the structural check. `inspect_ok` ties the decoded contest name and both column and proof counts to the supplied shape. [Synthetic tests](../tests/Parts.lean) also exercise selection and limit branch counts, ranked contests, write-in slots, substituted bodies and missing parts. After the size and digest checks, a preflight counts pending CBOR items before allocating the value tree. It allows the shape's node count plus 32 for malformed examples. The ordinary decoder still checks canonical encoding and structure. A dense array can therefore exhaust this local budget below the byte cap. This structural layer leaves the byte strings opaque.

### Integer contest proofs

[ContestProof.verifyPortable_eq](../SafeVote/Format2/ContestProof.lean)
proves that the Wasm public verifier returns exactly the original result
for every shape, budget, ballot digest, key, part digest and byte string.
This includes malformed inputs and the order of refusal checks.
[CombLimit.check_eq](../SafeVote/Format2/CombLimit.lean) preserves the
challenge and every branch commitment. [The independent vectors](../tests/ContestProof.lean)
run through both compiled paths. The lookup indices are public. These
theorems make no claim about timing or private scalar operations.

[ContestProof](../SafeVote/Format2/ContestProof.lean) checks every integer
group element and its width, refuses identity first components and enforces
scalar widths and ranges. It recomputes each selection proof and any required
limit proof over the product of the columns. It refuses text-bearing parts.
The caller supplies the verified group key, ballot context and contest shape.

- `Scope.input_fixes` shows that equal preimages fix the proof purpose,
  column if present, ballot digest, contest, bound, ciphertext and all branch
  commitments for in-range points under the CBOR size bound.
- `Scope.forced` fixes the challenge for a false statement that passes under
  the same authenticated key. It does not bound the probability of forgery.
  The key enters through the context chain.
- `prove_accepted` specializes the generic range prover to the draft's actual
  challenge. `ContestRandomness.prepare_fields` preserves the supplied mark
  order. `prepare_product` connects the summed randomness to the product of
  the ciphertexts. `limit_accepted` proves acceptance against that product.
- `sealPart_proofs` identifies the response arrays in the exact encoded
  output of a successful seal. There is one array per column in order.
  Each satisfies the public check for its own ciphertext, ballot digest,
  contest, index and bound. Where required, the single aggregate response
  satisfies the public check against the product of those ciphertexts.
  This statement concerns the values supplied to the encoder.
- [`num_fixed`](../SafeVote/Profile/FixedDecode.lean) proves that decoding
  recovers every integer that fits its field. `read_lifted` and
  `read_checked` apply this to the ciphertext pairs and response arrays.
  `verify_sealed` shows that after successful sealing with the same shape,
  budget, ballot digest and key, the public verifier has exactly the
  outcome of [structural binding](../SafeVote/Format2/BallotPart.lean).
  If binding succeeds, all group and proof checks succeed. If it fails,
  verification returns the same refusal. The proof uses injectivity of
  canonical CBOR on bounded values, without assuming injectivity of SHA-256.
- [`withinNodes_encode`](../SafeVote/Cbor/NodeBounds.lean) proves the
  allocation guard has enough fuel for every canonical value smaller than
  2⁶⁴ bytes when given at least one node per array and leaf. Passing that
  guard alone says nothing about validity. The decoder still runs.
- [`inspect_bounds` and `bind_encode`](../SafeVote/Format2/BallotPart.lean)
  connect the ballot shape to both the decoder depth and the allocation
  budget. A structurally valid part that fits the byte limit binds exactly
  at its own digest. This structural result includes text slots.
- [`sealPart_accepted`](../SafeVote/Format2/SealComplete.lean) starts at a
  successful integer seal, before any self-check. Its emitted arrays satisfy
  inspection, including the exact number of branches and the presence or
  absence of a limit proof. The native and portable verifier definitions
  accept those bytes with their own digest under the same shape, budget,
  ballot digest and key. `verify_sealed_digest` also proves the precise
  `ballot.part` refusal for a different digest. The integer sealer rejects
  text slots.
- [`sealPart_exists`](../SafeVote/Format2/ContestProof.lean) proves the
  construction step. Given a supported integer shape within the budget
  of 16,384 derivations, a nonidentity member key, valid marks and
  [`SafeDraws`](../SafeVote/Format2/ContestRandomness.lean), the prover
  produces an encoded part within 16 MiB. The proof bounds the actual
  ciphertext and response arrays, including their CBOR framing. It does
  not assume a successful call to the prover or the size check.
- `verify_bound` connects a successful part verification to canonical bytes,
  the committed digest, shape checks and the proof checker.

[Independent vectors](../tests/ContestProof.lean) pin all 4,004 bytes of a
three-column part, the four challenge inputs by size and digest, each reduced
challenge and each response. Mutation tests change the trusted context,
key, ordering, branch bytes and encodings. These results cover the integer
suite. The vector also passes the allocation guard at exactly 58 nodes
and fails with one fewer. Secrecy and host security remain open.

### Offline integer ballot

[DraftBallot.prepare](../SafeVote/Format2/DraftBallot.lean) accepts one
seed and a list of marks for each contest in the trusted style. Its caller
sets total column and derivation budgets across the style. The returned
`Reviewed` value carries evidence that the public part checker accepted
those bytes against the same snapshot. `withSignature_ok` proves that
attaching a nonempty signature within the encoded header cap preserves the
signing input. The [two-contest test](../tests/DraftBallot.lean) checks the
exact signing bytes and tracker and rejects changed, missing or extra parts.

[`prepare_from_seals`](../SafeVote/Format2/PrepareComplete.lean) starts
before self-check. Given a successful snapshot preflight, one row per
contest and successful seals, the draft is returned with those parts in
order. [`encoded_size_le`](../SafeVote/Format2/HeaderSize.lean) bounds the
header by 224 bytes plus 123 per reference and the signature length.
Each sealed contest has at least one column, so the 2,048-column budget
also bounds the reference count. Even 65,536 signature bytes fit within
the 1 MiB header cap. Signature policy is checked separately.

`prepare_result` equates the actual result projected to its parts with
the preflight, length check and sealing loop. The equality includes every
refusal code under that workload cap. The executable still runs the
self-check. `prepared_attachment` shows that attaching 3,405 bytes to a
prepared draft preserves the exact signing input and passes the contest
checks. Only signature verification can authenticate those bytes.

[ChoiceComplete](../SafeVote/Format2/ChoiceComplete.lean) joins these
results for resolved names in an authorized test election.

- `Mapped.prepare_iff` gives the exact remaining conditions for a reviewed
  ballot. The snapshot must pass `DraftBallot.allowed`, including its
  style-wide resource caps, and each contest must satisfy `SafeDraws`.
  The checked definition supplies the shape and the verified ceremony
  supplies the key. No successful contest seal is assumed.
- The nonzero checks cover every encryption nonce and proof witness, the
  sum of the encryption nonces modulo the group order even without a
  limit proof, and the limit witness when a limit proof is needed.
  `prepare_safe` proves these checks are necessary.
- `Mapped.same_availability` proves two valid selections for the same
  account and seed either both prepare or both fail. This comparison
  says nothing about timing, error details or resistance to side channels.
  Always draw a fresh seed for a new review.
- `Mapped.review_exists` fixes a single draft before the signature is
  supplied. It connects session allocation to that draft and uses
  `replay_iff` when the runtime returns it on the same verified report.
  No theorem here guarantees that a platform displayed the right names,
  generated a private seed, or returned the latest history.

The attachment test uses a dummy signature. The separate signed-ballot test
below uses a real signature over synthetic data. The private
preparer remains variable-time and is absent from the voter application.

### Preparing against a witnessed prefix

The test-only Lean path starts with a successful pre-close
`AdmissionReport.verify` under independently supplied pins. It works on
the bounded integer profile and public voter handles.

1. [AuthenticatedDraft.authorize](../SafeVote/Format2/AuthenticatedDraft.lean)
   resolves the handle in the replayed accounts. The registration must
   still belong to the witnessed roll. The active definition assigns its
   style and unit. The credential body must match the current credential
   after replacements and satisfy the active signing policy. Admission
   must permit the next revision, including earlier voided ballots in the
   revision number. No marks or random seed are needed for this step.
2. `AuthenticatedDraft.prepare` uses that authorization, a fresh seed and
   ordered marks. The proofs `registered`, `authority`, `bound` and
   `positions` connect the registration, ceremony key, election code,
   ordered amendments, credential and permitted revision to the draft.
   The platform authorizes the full signing input after review.
3. [CompleteDraft.finish](../SafeVote/Format2/CompleteDraft.lean) takes the
   authorization, its reviewed draft and a signature. It rebuilds the
   canonical header and proposed log entry and checks the same ballot
   transition used in public replay. The temporary table is discarded.
   `Candidate.bound` preserves the parts, credential bytes, tracker and
   signing input. `Candidate.admissible` establishes the next revision,
   credential and style against that table. `signed` ties the executable
   hybrid signature check to the authorized key and exact reviewed bytes.

[`CompleteDraft.finish_iff`](../SafeVote/Format2/FinishComplete.lean) proves
both directions for the executable test path. Assume authorization and
preparation succeeded on the same checked history. Then there exists a
successful completion exactly when the composite verifier accepts the
signature on the reviewed input under the authorized key. The reverse
direction uses the signature width guaranteed by that verifier, reconstructs
the header and tracker, and checks the actual account transition at the
original revision. This is conditional on the signature verifier’s answer.
It does not establish the cryptographic soundness of that verifier or
model the session token, device, clock or changes to the log.

[DraftSession](../SafeVote/Format2/DraftSession.lean) models the next
step at the boundary with the runtime. `store_take` identifies the cell
initialization and swap with an empty value. `begin_stores` ties that allocation
to the actual successful preparation. Its initial value contains the checkpoint
identity, public credential, checked unsigned ballot and signing input.
The returned tracker is the digest of that same input. `begin_refused`
preserves the error and the input world, without allocating a review.
The three operation proofs
track the returned state of that swap. Given an empty result, cancellation,
direct completion and completion from bytes all return `session.consumed`.
Given a pending review, cancellation succeeds. Neither completion path
writes the draft back, even on a parse error or a refused signature.

`replay_changed` covers the actual `finishFrom` call given a take of the
reviewed draft, decoded pins and successfully checked evidence. A different
definition pin, election code, log origin, size or root yields
`session.changed` for every signature. New signatures on an unchanged
checkpoint need not change those fields. Equality of the commitments
does not establish freshness or rule out hash collisions.

`replay_iff` follows the byte-oriented call all the way through
reauthorization, reconstruction of the reviewed draft and the account
transition. Assume the pins and evidence decode and verify to the same
report used for authorization and preparation, both succeeded, and the
runtime returned exactly that review. Then `finishFrom` returns a local
candidate if and only if the composite signature verifier accepts the
original signing input under the authorized key. Equal roots alone are
insufficient for this statement. It assumes the same checked report.

[ReviewRenewal](../SafeVote/Format2/ReviewRenewal.lean) removes the
identical-report assumption for a replacement witness note. In
`DraftSession.replay_renewed_iff`, both reports verify in test mode under
the same definition and election pins. Only the note may differ. Replaying
the unchanged rows preserves the ceremony, checkpoint origin, size and
root, and the account at each lookup. Thus the original credential is
still authorized and yields the same ballot snapshot. Given the original
successful preparation and the runtime returning exactly that review,
completion again succeeds exactly when the original signature check
accepts. The signatures on the note may appear in a different order or
come from a different accepted quorum. This proves neither freshness nor
witness independence. For more general changes, `replay_reauthorized_iff`
requires separate evidence of reauthorization and snapshot equality,
and completion also requires the same checkpoint identity.

[PrivateDraft](../SafeVote/Format2/PrivateDraft.lean) extends the proof to
the Lean entry point used by the native and Wasm adapters. For a request
within the size limit and a 32-byte seed, `select_malformed` preserves the
parser error, returns no token and leaves the world unchanged. After
authorization and packet construction, `select_review_refused` establishes
the same behavior for refusals from the named review. `beginReview_iff`
characterizes that review’s success in terms of name resolution, snapshot
preflight and nonzero draws. With those conditions met, `select_stores`
identifies the exact `SVP1` prefix, tracker, signing bytes and token in the
result. `finish_response` maps the completion result to submission bytes
or the corresponding refusal. These results end at Lean’s return value.
They do not verify C pointer handling, worker transport or screen output.

`select_order` covers every input to the interactive Lean entry point.
The first failing stage decides the refusal. Lean checks choice size,
seed length and envelope syntax before the definition pin, election code,
voter handle, credential size, evidence decoding, report verification and
authorization. It then renders the current ballot and checks its digest
before encoding rows, resolving options and preparing the ballot.
Rejection returns the reason, no token and the original runtime world.
The result describes observable behavior, without a timing guarantee.

Transport errors can occur before Lean runs. For example, combine an
oversized selection with a malformed seed. Lean prioritizes the selection
limit, the native ABI returns an argument error, and the Wasm reactor
returns a null pointer and zero length. [Lean](../tests/AuthenticatedDraft.lean),
[native](../tests/test_native_draft.py) and [Wasm](../wasm/test-draft.ts)
tests exercise these boundaries and competing errors.

The proof does not model the heap. Lean exposes allocation and swap as
opaque runtime primitives. Atomicity, the value seen by the next caller
and the behavior of concurrent aliases still depend on that implementation.
The native concurrency tests exercise this boundary.

Run `make signed-ballot-test drivers=AuthenticatedDraft`. The
[reissue test](../tests/AuthenticatedDraft.lean) uses three witnessed
prefixes. An occupied slot refuses preparation. A signed reissue permits
revision two with the new key. The resulting header, entry and encrypted
part match the signed fixture byte for byte. After recording that ballot,
the slot is occupied again. Altered signatures, marks and resealing with
another seed cannot reuse the original signature.

The prefix can become outdated. Successful completion neither reserves
a slot nor demonstrates publication, inclusion or counting. These
functions are available through a separate [private test API](clients.md#private-format-2-test-sessions). The public verifier takes no secret inputs.
A private client still needs a secure signer, fresh entropy, draft
retirement, memory handling and audited secret arithmetic.

### Named choices and encryption order

The [private choice contract](spec/private-choices.md) binds the style
and amendment digest before sealing. `ChoiceWire.read_ok` proves
canonical encoding and the aggregate bound on accepted packets.
`read_encode` proves round trips within that bound. The
[alignment proof](../SafeVote/Format2/DraftChoices.lean) requires an
exact contest sequence and distinct, known selected names within each
limit. `Aligned.atContest` identifies the corresponding input and output
row at any authorized contest index. `column_at` gives one exactly when
the corresponding canonical option was selected. [ChoiceBounds](../SafeVote/Format2/ChoiceBounds.lean) proves the definition
parser enforces distinct canonical option names and a per-column bound
of one. For each mapped row, `Mapped.row` proves the number of ones
equals the number of selected names and meets the vote limit.
`Mapped.guards` establishes the row count, each width and mark bound,
and the aggregate guard before any nonce is drawn. The signed fixture
checks the resulting ciphertext and proof bytes. These checks cannot
establish the correctness of a client's displayed labels.

The [presentation](../SafeVote/Format2/DraftPresentation.lean) uses the
same authorization as preparation. The definition reader retains the
English labels and both kinds of ordering. For each option the renderer
checks a lookup at its canonical index and equality of the option ID.
`Position.mark` proves that at this index the corresponding binary mark
is one exactly when the displayed ID was selected. The theorem assumes
that lookup and ID equality. It does not cover JSON serialization,
the entire layout, label accuracy or what appears on a device.
[Compiled tests](../tests/AuthenticatedDraft.lean) exercise a reversed
two-contest style, a second district with one contest, and the changed
title and columns across signed amendments.

[DraftRefresh.compare](../SafeVote/Format2/DraftRefresh.lean) returns
a dependent pair. Success carries proofs of identical locks and checkpoint
origins, exact log prefix equality and rendering from the second authorized
account. Ordinary refresh shares the pins, handle and credential.
`replacementView` checks the same pins and handle, then requires a
strict extension and different authenticated credential IDs. Its success
carries proofs of both conditions. Neither operation issues credentials. The
compiled test accepts equal and amended histories, rejects reversal and
refuses old selections after amendment. The separate `checkReissue` case
in [AuthenticatedDraft](../tests/AuthenticatedDraft.lean) checks signed
histories of seven and eight entries. It rejects swapped credentials,
rollback and unchanged credentials, checks the new presentation byte for
byte and refuses an old answer with `ballot.state`.
No theorem guarantees freshness
of an external source or that the host requested a refresh.

[PresentedMarks](../SafeVote/Format2/PresentedMarks.lean) connects the
position check to a complete resolved packet. Assume a contest at an
authorized index and the corresponding lookup in the active election.
For an option checked against that contest, `Position.packet` ties the
canonical packet bytes, amendment digest and style to the selection
list and its mark. `Position.distinguishes` proves that including the
option in one resolved selection and omitting it from another for the
same authorization gives different matrices. `Position.atPreparation`
shows that review passes this matrix to the authorized preparer and
pairs the bit's row with the same contest in the sealing loop.

[DraftSelection](../SafeVote/Format2/DraftSelection.lean) re-renders the
ballot under a newly checked authorization. It checks the hash of the
presentation and the exact sequence of contest IDs before reordering.
`reorder_at` proves that each resulting row is the original row found
by contest ID, including all its selected names. In
[PresentedMarks](../SafeVote/Format2/PresentedMarks.lean), `packet_checked`
shows that a successful interactive conversion checked the presentation
digest and display order and produced a packet that decodes to the
reordered rows, authorized style and amendment digest.
`Position.interactive` follows an option from this display-order request
through successful resolution to its bit in the preparation loop.
It assumes the checked option position and authorized contest lookup.
The proofs begin with the parsed request. They do not cover parsing,
the browser event, the display, or the host's collection of choices.
The identity of the two presentations relies on SHA-256 collision resistance and an honest
host hashing the bytes it displayed. The digest identifies a view, not
a voter. The caller must keep the same pins, account and credential.

[PreparedStatement](../SafeVote/Format2/PreparedStatement.lean) connects
the same call to the sealer with the signing request. For any successful
preparation, `prepared_at` locates the exact output of `sealPart` at its
contest index and its SHA-256 digest at that index in the header.
`signing_bytes` expands the bytes offered to the signer, including this
array of contest IDs and digests. `Position.committed` combines these
facts about the parts with the selected bit in the original parsed
request, assuming successful conversion, resolution and preparation
under one authorization. The construction uses the same list index for the
selected contest, the sealer call, the retained part and its header reference.

For a successful interactive preparation, `Position.encrypted` locates
the option in the canonical CBOR part whose digest appears in that
reference. [`prepare_column`](../SafeVote/Format2/ContestRandomness.lean)
shows that the mark is preserved and the column index fits in 64 bits.
The nonzero exponent `r` is the exact `enc` draw for the supplied seed,
ballot binding, contest and index. [`sealPart_fields`](../SafeVote/Format2/ContestProof.lean)
identifies the ordered ciphertexts in the encoded output. At the checked
column the two serialized elements are the [lifted encryption](../SafeVote/Profile/Suite/Encryption.lean)
`(g^r, key^r · g^m)` where `m` is one if the parsed request selected
the displayed ID and zero otherwise. This identifies the bytes emitted
by the implementation. It does not establish secrecy, good entropy,
constant-time operation, hash collision resistance, faithful user input
or platform signing. It does not assert that all inputs are accepted.

### One-shot review session

[DraftSession](../SafeVote/Format2/DraftSession.lean) retains the unsigned
public draft, credential body, signing bytes and prefix identity. Neither
the marks nor the seed is stored in the token. This is a lifetime rule,
not a guarantee of erasure. The caller supplies a fresh seed per draft.

A cancellation or completion atomically takes the pending value before
any signature check. Other aliases get `session.consumed`, even after an
invalid signature. A different definition pin, election code, origin,
size or root yields `session.changed`. Reordering valid signatures on the
same tree preserves the identity. Equality of commitments assumes hash
collision resistance. The host must obtain an up-to-date verified prefix
and cancel on a failed refresh. No network check happens inside Lean.

The [compiled test](../tests/AuthenticatedDraft.lean) starts two native
threads together and checks that only one returns a candidate. This
depends on the native runtime's atomic reference swap. The [private browser adapter](../wasm/README.md#private-format-2-review)
confines each token to one worker on the single-threaded runtime shim. The session does not coordinate multiple processes, restored
snapshots or new sessions. A delivery retry must reuse the saved signed
submission, never a consumed token.

The [browser lifecycle guard](../wasm/draft-lifecycle.ts) closes workers on
a hidden document, page exit or freeze. The [tests](../wasm/test-draft.ts)
dispatch those events and interrupt real worker operations. A separate
worker simulates a silent exit while finishing. Its deadline expires
and subsequent attempts fail. These are browser integration tests.
They establish no secure erasure, hardware signing or guarantee that a
particular operating system delivers an event before killing the process.

### Signed hybrid ballots

[Credential.read](../SafeVote/Format2/Credential.lean) pins the canonical
credential body to its expected digest, requires a listed hybrid type and
checks the P-384 point. It compares both component keys with the supplied
row and record authority keys. `read_unique` gives equality or an explicit
digest collision for two credentials accepted under one id.

[SignedBallot.verify](../SafeVote/Format2/SignedBallot.lean) binds the entry,
header, credential and ordered encrypted parts. `Checked.pinned` ties the
authorized key to the header. `Checked.tracker` ties the tracker to the full
signing input and fixes the signature size. `Checked.both` requires ML-DSA-65
and P-384 verification over the same message representative in the ballot
context. These are composition theorems. They assume the primitive checks
implemented in [the signature library](../SafeVote/Sig.lean).

[Public test vectors](../tests/SignedBallot.lean) exercise a two-contest
ballot with a signature generated independently of Lean. They corrupt each
half, substitute a valid checkpoint-context signature, change the signed
revision and reorder the parts. [Credential tests](../tests/Credential.lean)
cover both hybrid types and component reuse. The caller must supply the
authenticated current credential id, policy, complete authority list and
revision at this log position. This code does not check roll membership,
passkey derivation, WebAuthn assertions or inclusion in a trusted log.

### Locked roll and credential succession

[Roll.readHead](../SafeVote/Format2/Roll.lean) checks the supplied head digest
and canonical bytes. Its layout proof fixes the order of reporting units,
including empty ones. Counts add up to the nonzero size without wrapping.
The readers bound CBOR expansion before building arrays.

[Roll.audit and Roll.checkPath](../SafeVote/Format2/RollEvidence.lean) answer
different questions. The full scan checks each leaf’s unit, strictly increasing
handles within a unit, uniqueness across the roll, count and tree root. The
personal check proves inclusion at one index in the declared unit range.
For the same head bytes, `Member.at_index` says a successful personal check
and a successful scan agree on the exact bytes there, or exhibit a SHA-256
collision. The scan uses memory proportional to the roll. Ordering and global
uniqueness are executable checks. The theorem uses the count and root.

[Roll.verify](../SafeVote/Format2/RollHistory.lean) takes an independently
authenticated election context, effective style, revision, ballot position
and complete list of authorized changes for the handle. It checks positions
strictly increase before the ballot, each old id matches, each new credential
passes policy, and a void is permitted. It preserves the latest void cutoff.
`Checked.succession` connects that chain to the credential in the signed header.
`Checked.identity` connects the signed handle and style to the included leaf,
the ordered contests to the supplied style, and the revision and definition
state to the request. Roll changes do not increment the definition state.

[Independent fixtures](../tests/RollEvidence.lean) cover two three-voter
trees, a skipped empty unit, a real hybrid signature on synthetic data and
a change that restores the same key under a different roll. The old signed
ballot fails under the changed election code. [Reader tests](../tests/Roll.lean)
include overflow, duplicate units and excessive allocation attempts.

A personal proof cannot establish that later changes were disclosed. The
lower-level verifier needs the lock and the complete, authorized change
history from its caller. The witnessed path below checks the latter for
one checkpoint. A full election audit must also check every credential,
eligibility, revision history and counted-set decisions. The fixture uses
opaque credential digests for the two voters outside the signed example.

### Revision and replacement

[Admission.sequence](../SafeVote/Format2/Admission.lean) proves that every
accepted trace for one handle has the exact consecutive sequence of ballot
revisions starting after the initial count. The final count includes every
ballot, even if a later replacement voids it. Arithmetic uses natural numbers
until comparison with a wire revision, so exhaustion cannot wrap to zero.
`reissue_requires_void` proves that changing a key with `keep-earlier` leaves
the slot occupied, while `void-earlier` frees it. Decisions about whether a
ballot counts are separate from whether the intake could admit it.

### Witnessed credential replacements

[RollAmendment.verify](../SafeVote/Format2/RollAmendment.lean) checks the
canonical body, public fields, id and digest of a critical replacement row.
It checks issuer and reviewer signatures in that order with the `roll-amend`
context and pins the replacement credential bytes. `Checked.distinct` excludes
reuse of either key component between the two roles. `Checked.signatures`
connects both checks to the same statement. `Authenticated.positions` proves
that batch verification preserves the sequence of positions.

[RollPrefix.authenticate](../SafeVote/Format2/RollPrefix.lean) takes trusted
row keys, checkpoint policy and the expected position. It verifies a signed
checkpoint, requires all entry bytes up to that exact size and checks the
Merkle root. The scan rejects duplicate row ids and takes positions from the
list. It selects every `roll-amend` by row type before inspecting the handle.
Omitting a replacement body or its credential fails. The issuer, reviewer,
intake and witness keys must be excluded from voter credentials.
`Prefix.verify` uses the included leaf to choose a handle and applies the
checked changes before verifying the proposed ballot.

`Prefix.same_entries` proves that two successful scans for the same signed
note and policy have identical entry bytes or exhibit a hash collision.
It makes no claim about two different notes. `project_ok` proves that the scan consumes the entire prefix,
extracts the decoded entry and both attachments for every amendment
and accepts no attachments on unrelated rows. `Prefix.positions`
proves that the authenticated changes have exactly the zero-based positions
of all roll amendments in the original bytes, in order. This theorem
concerns roll amendments before filtering by handle. The scan is
in-memory and requires a checkpoint exactly before the proposed ballot.
It does not prove that the ballot was later logged, authenticate the lock
or validate the other rows. An election verifier must still derive policy,
revision, definition state and authority keys from authenticated evidence,
validate all handles and check for inconsistent views across witnesses.

The [one-row fixture](../tests/RollAmendment.lean) isolates a replacement
in a synthetic log. Its checkpoint has one witness. It exercises independent
signature generation, bad role assignments, wrong signature context, missing
bodies, wrong credential bytes, a different root and the wrong prefix length.
The personal proof names the original credential. Lean then uses the
witnessed change to verify a one-contest ballot signed by the new key.
The signing bytes, part and header digests and tracker match an independent
calculation. A header referring to the old credential is rejected even
after recomputing its outer id and digest. This fixture is deliberately
incomplete as an election history.

### Signed lock and recording

[ElectionLock.verify](../SafeVote/Format2/ElectionLock.lean) checks the
canonical lock and public fields. Its signing input uses the definition
context H_D. The signed statement contains the definition digest, roll head
digest and election code H_K. The latter must agree with both the recomputed
code and an independently supplied pin. `Checked.signatures` binds the row
id and requires all three checks for each record key, including SLH-DSA.
`Checked.distinct` excludes sharing any component across the two record
keys. As elsewhere, the underlying signature primitives are tested.

[LockedLog.authenticate](../SafeVote/Format2/LockedLog.lean) compares the
supplied ceremony entries byte for byte, requires exactly one lock immediately
after them and verifies the checkpoint and replacement rows. It checks record
key separation against the supplied authority list. This reader supports the
public-tag class before voting closes and refuses definition changes.

For one handle, `Checked.verify` binds all preceding ballot headers to
their log entries. Before an earlier ballot of the selected handle can
consume a revision or a replacement slot, Lean checks its credential,
signature and encrypted contest proofs under the key current at that point.
It considers only credential changes before the requested position.
`events_ok` supplies a trace through every earlier row. `Trace.headers` proves
that the header body digests match **all** preceding ballot entries in
order, even for other handles. `Trace.revisions` relates the selected
history to the public fields in those bytes. `Verified.revision_from_log`
proves that the handle’s earlier revisions are exactly 1 through n and
the signed ballot has revision n + 1. A proposed ballot can be checked at
the end of the view. A recorded ballot must also
match the exact log entry at the claimed index. `Checked.confirm` compares
two complete views. `Confirmation.preserves` proves that the earlier entry
bytes remain an exact prefix and the requested entry is present in the
later view. No claim of inclusion follows from a proposal alone.

The [test](../tests/RollAmendment.lean) uses [public synthetic
vectors](../tests/fixtures/lock.txt). A two-entry checkpoint covers the lock
and a credential change. A three-entry checkpoint adds the ballot signed
with the new credential. The test rejects changes to each signature family,
key reuse, wrong positions, rollback, a mismatched pin and a second ballot
without the required reissue. The fixture starts at lock and supplies the
ceremony result externally.

The lower-level locked log API takes an externally authenticated definition, authority roster, policy,
style and guardian evidence. The reader verifies the selected ballot and
earlier ballots of that handle. It does not verify every other handle’s
signatures and proofs, establish eligibility, rule out a separate fork, validate
decisions or prove that a recorded ballot counted. Whole-log verification
needs to process these events once for all handles.

### Whole-roll admission audit

[Audit.verify](../SafeVote/Format2/Audit.lean) replays one signed guardian ceremony, election lock and witnessed pre-close log against a pinned definition and election code. It checks the entire roll, including initial credentials for people who have no ballot. Each leaf supplies its authorized style and unit. Every earlier signature and contest proof is checked under the credential in force at that position. Replacement chains must be valid even if nobody uses a replacement credential.

`Checked.pins` binds the supplied definition, roll head and election code to the lock. `Complete.coverage` accounts for every handle referenced by a header or signed credential change. `Complete.ballot_checked` supplies a signed ballot check for each committed header. `Complete.change_checked` places each replacement in a replayed chain.

Run `make signed-ballot-test`. The [test](../tests/Audit.lean) uses the ten-entry signed reissue fixture. Separate admission-stage tests cover unknown handles, a replacement with no later ballot and invalid credentials for nonvoters. Those isolated cases do not claim fresh signatures on the modified histories.

The [multi-voter test](../tests/MultiAudit.lean) exercises the full checker
on an eleven-entry signed snapshot. Three independently credentialed
registrations use two styles with different option order. A West voter casts,
receives a replacement credential and casts again after an East voter. A third
registration never votes. The test compares all three resulting accounts
against the reference and checks their styles, revisions, keys and void cutoffs.
It rejects an omitted nonvoter, swapped credentials and misordered evidence.
Run `node tests/generate-views.ts --multi > build/multi.txt` after `make build`
to generate fresh synthetic evidence. The test uses public guardian coefficients
and placeholder transport data. It exercises public verification only.

The [account index](../SafeVote/Format2/AccountIndex.lean) checks every leaf, credential, style and unit before routing evidence. Its keys are the full 32-byte handles. `AccountIndex.lookup` proves that a lookup succeeds exactly for the corresponding registration in the ordered roll. `Checked.index_root` ties that order to the authenticated roll root. `Updated.registration_eq` preserves the original registration at every handle. A valid ballot or replacement step changes only its own account. Tests include two handles differing only in the last byte and assigned different styles.

After authentication, the [indexed scan](../SafeVote/Format2/AccountScan.lean)
visits each log row once for admission. It binds each header to the next
body, then checks the active account. [`SignedBallot.verifyBound_eq_verify`](../SafeVote/Format2/SignedBallot.lean)
proves that reusing this binding gives the same ballot result and refusal
code. For amendments the scan consumes the next authenticated change at
its exact position. `Steps.consumed` proves that the ballot body digests and
amendment positions match the ordered log projections. `Steps.account`
reconstructs each registered handle’s history. `Scanned.complete` gives the
same success contract as the [reference replay](../SafeVote/Format2/AuditReference.lean).
These proofs are erased during compilation.

This is a success guarantee. With multiple faults the first refusal can
differ. The scan checks all initial registrations, then processes rows in
order and finally checks for unused evidence. A wrong first body therefore
takes precedence over a missing second body. [Interleaving tests](../tests/AccountScan.lean)
exercise two accounts at the admission stage with synthetic changes.

The audit still holds the signed snapshot in memory. It caps the roll at 64 leaves, the log and ceremony at 256 entries each, encrypted parts at 4,096 and evidence beyond the separately bounded definition at 4 MiB. It cannot establish registration eligibility, freshness, decisions, closing or counting. Streaming the authenticated log remains open.

### Guardian readiness

Each guardian can demonstrate that it still holds its share before voting begins. The [integer base](../SafeVote/Format2/ReadyBase.lean) comes from the election code. Lean hashes seventeen blocks for each counter, raises the expanded integer to the group cofactor and checks membership. It tries counters 0 through 15, advancing only for the identity. A zero result is outside the group and fails. The verifier refuses if it exhausts the counter budget.

The [equation checker](../SafeVote/Format2/Readiness.lean) reconstructs both commitments and recomputes the challenge from the election code, index, share key, base, factor and commitments. The [signed row](../SafeVote/Format2/ReadinessRow.lean) binds the proof to the roster member at that same index. A zero share has an identity key and factor. The base must still be nonidentity.

The [quorum checker](../SafeVote/Format2/ReadinessQuorum.lean) replays the signed ceremony against a pinned definition and checks the election code using the supplied roll head. It verifies every supplied statement, including those after the threshold, and rejects repeated guardians. The quorum theorem counts distinct members of the declared roster. A valid set below threshold returns a negative quorum decision. A successful check says nothing about who will still be available when voting closes.

[Lean proves](../SafeVote/Format2/ReadinessSound.lean) that honest responses pass the equation check for a valid base and matching share key. Given a second canonical response with a different challenge and the same reconstructed commitments, the extraction theorem gives a common exponent. It cannot extract a share from a single published statement. These results assume the group laws and do not establish the hardness of computing discrete logarithms or the security of Fiat–Shamir.

### Opening evidence in log order

The [opening evidence scan](../SafeVote/Format2/OpeningEvidence.lean) reads the entire supplied entry list. It locates each supported readiness statement and zero report, consumes the corresponding body in order, and rejects missing, extra and reordered bodies. It checks duplicate IDs across the full list. The [coverage proofs](../SafeVote/Format2/OpeningEvidenceSound.lean) show that each supported entry has a checked body in the same position in the projection. A readiness quorum never ends the scan early.

This implementation accepts up to 4,096 entries and 128 evidence bodies with a separate 16 MiB limit on each list. Each zero report incurs the cost of traversing the log through its position. The total is bounded at 16,384 entries and 64 MiB across reports. The [mixed test](../tests/OpeningEvidence.lean) checks these limits and interleaves both kinds of signed evidence. Its inputs use a separate test canvass. The caller still authenticates the log, roster and keys together.

The [witnessed check](../SafeVote/Format2/WitnessedOpening.lean) accepts a completed admission audit and the ordered bodies. Lean takes the log, roster, election code and ceremony keys from that audit. `Checked.witnessed` binds the report bodies to the signed checkpoint. `Checked.quorums` counts distinct guardians and distinct witnesses under the same definition. The [signed replay](../tests/WitnessedOpening.lean) follows a log from seven entries without evidence through a single guardian to two guardians and a zero report at ten entries. These statements establish what the audited checkpoint contains. Their timing and permission to start voting require a separate policy.

### Signed zero reports

Before voting opens, the canvass team can sign a statement that the log held no ballots through a given size. The [Lean checker](../SafeVote/Format2/ZeroReport.lean) checks the canvass threshold, ordered distinct row-key signatures, signed size and Merkle root. It reads every covered entry and rejects a ballot header even if its version or critical flag changes. The [log reader](../SafeVote/Format2/ZeroReportLog.lean) takes the report entry from its actual position. A report can cover an earlier prefix. Later ballots can appear before or after the report itself.

The [proofs](../SafeVote/Format2/ZeroReportSound.lean) bind the signed bytes to the prefix, show that every covered position decodes to a non-ballot entry and show that appending rows preserves this property of the prefix. A separate history with the same root and size has the same covered bytes or exhibits a SHA-256 collision. The [signed tests](../tests/ZeroReport.lean) use fresh canvass keys with existing log entries. The caller supplies an authenticated log, election code and roster. The rehearsal does not yet issue or require these reports.

### Signed decisions and closes

The [decision reader](../SafeVote/Format2/Decision.lean) checks the signed
statement, entry digest and public projection. The signer must be the indexed
canvass member using its row key. The status must fit a handle or ballot
target and the reason must be registered. Both automatic and reviewed acceptance
are read from the pinned definition and preserved in its rule summary.
[Decision tests](../tests/Decision.lean) exercise signer, projection, reason,
target class and policy changes. Ownership of a tracker requires the log.

The [close reader](../SafeVote/Format2/Close.lean) checks the size and Merkle
root of the supplied prefix, sorted unique fingerprint names and strictly
increasing signer indices. The witness quorum closes voting. The canvass
quorum closes the decisions. Each submitted signature must pass all three
record-key checks, even after reaching the threshold. `Checked.allParts`
exposes those checks for every signed member. The [compiled tests](../tests/Close.lean)
include a two-member quorum, duplicate indices, wrong roles and an invalid
extra signature. Full lifecycle verification must supply the exact log prefix
and recompute fingerprint values over the corresponding named bodies.

### Authenticated counted set

[Lifecycle.verify](../SafeVote/Format2/Lifecycle.lean) takes a pinned
definition, the expected election code, the complete witnessed snapshot and
the decision and close bodies in log order. The existing admission audit
checks every registration and ballot, including those later set aside.
Its 4 MiB evidence budget includes the new bodies. The 64-registration
and 256-entry limits still apply. A ballot decision must refer to a tracker
already recorded for that same handle. A handle decision must name a
registration on the locked roll.

The first close must be for voting, the second for canvass and the latter
must end this snapshot. A ballot after voting closes fails. Decisions and
roll replacements can continue until canvass closes. Each close binds the
exact prefix before its own position. For `shake256-48`, the reader hashes
the [§8.1 stream](spec/08-lifecycle.md#81-the-two-closes), including original
credentials, replacement credentials, contest parts and the first close
in the second fingerprint. The result lists unrecognized fingerprint
names separately for each close. An empty fingerprint list is permitted.

`Checked.closed_prefixes` relates signed sizes and roots to the two prefixes.
`Checked.no_duplicates` proves there is no repeated handle among selected
ballots. [The cutoff proof](../SafeVote/Format2/Cutoff.lean) connects the
final account table to all witnessed credential changes.
`Checked.survives_voids` proves that no selected ballot precedes a voiding
replacement for its handle. `Checked.counted_iff_last` applies the
[selection theorem](#last-eligible-ballot) to the schedule returned by the
reader. These results do not prove every parsing and scheduling rule or
the cryptographic primitives.

Run `make verify-canvass` for the [closed election](../tests/Lifecycle.lean).
Regenerate with `node tests/generate-views.ts --closed > build/closed.txt`
after `make build`. The three-registration fixture exercises reissue,
rejection, cure and withdrawal. Nine separately witnessed variants isolate
ordering, ownership, signature, root and quorum failures. A tenth carries
a signed but wrong fingerprint.

This Lean API covers a bounded version-one public-tag integer election.
It refuses unsupported extensions, definition amendments and post-canvass
rows. It does not establish the truth of eligibility decisions, checkpoint
freshness, absence of competing closes, decryption or reported totals.

### Last eligible ballot

[Canvass.effective_iff](../SafeVote/Format2/Canvass.lean) characterizes the
last decision for a specific handle and optional tracker. A handle decision
and a ballot decision have different targets. The final void cutoff removes
older ballots even if a subsequent credential change keeps earlier ballots.
Under automatic acceptance, silence permits a ballot. Under reviewed
acceptance, only acceptance or cure permits it. A handle exclusion overrides
both until lifted.

`counted_iff_last` characterizes the result in forward log order. A selected
ballot belongs to a listed handle and no later eligible ballot of that handle
exists. `counted_selected` establishes membership and eligibility. `unique`
rules out two different winners for the same handle. `ordered` gives a
subsequence of roll handles. The [tests](../tests/Canvass.lean) include
rejection fallback and its interaction with voiding. These are statements
about selection on supplied inputs, independent of their authentication.

### Encrypted group products

[SumInput.verify](../SafeVote/Format2/SumInput.lean) takes the closed audit,
a declared contest identifier and proposed cells and sizes. It derives
the selected parts from the authenticated ballots and the effective roll
styles. A ballot whose style omits that contest contributes nothing. The
cell is the roll leaf’s unit and category. Display order has no effect on
encrypted column order.

[SumGroups](../SafeVote/Format2/SumGroups.lean) checks unit and category
ordering, exact coverage without overlap, individual group sizes and the
definition’s minimum except for a sole group. A contest with no participating
ballots has no groups. `Checked.occurrences` fixes the multiplicity of each
cell in the partition. `Checked.total` proves that group counts sum to the
number of participating inputs.

The [reference aggregation](../SafeVote/Format2/SumAggregate.lean) runs
the full admission column reader. `aggregate_ok` proves that each output column is the product
of one ciphertext per input. `aggregate_lifted` proves that if these are
encryptions under the same valid key, the product encrypts the sum with the
summed nonce. No openings are requested. `SumInput.Products.atGroup` ties
the result at each group index to the derived parts, size and column count.

The running tally uses [aggregateAdmitted](../SafeVote/Format2/AdmittedPart.lean).
[Collection](../SafeVote/Format2/Contribution.lean) and the [signed source
proof](../SafeVote/Format2/SignedSource.lean) establish that every selected
part already passed contest verification. `SumInput.admitted_parts` supplies
that proof before multiplication. It concerns each original byte string.
A matching digest alone is insufficient. There is no caller-provided
validation flag or persistent cache.

`read_of_verified` proves the full column reader succeeds for the admitted
shape. `reread_eq` and `aggregateAdmitted_eq` preserve the reference result
or refusal for **any** requested shape. The second pass still enforces
the byte, node, encoding, shape and coordinate length checks. It omits
only the already proved subgroup checks. This avoids 256 repeated subgroup
powers for the 64-ballot, two-column sample. The [regression cases](../tests/ContestProof.lean)
compare every column and the product of repeated parts, then change the
column count and text requirement and check the exact errors.

The [signed test](../tests/Lifecycle.lean) compares two endings of the same
admission history. With withdrawal, only the revised West ballot contributes.
With no decisions, the revised West ballot and original East ballot count.
Their styles reverse the display order. All four ciphertext components match
an [independent calculation](../tests/generate-views.ts). The [group](../tests/SumGroups.lean)
and [product](../tests/SumAggregate.lean) tests also exercise malformed inputs.

The grouping alone is a proposal. The [integer recount](#signed-integer-tallies)
takes that proposal from a signed row and verifies the published result.

### Checking an interrupted submission

The [Lean comparison](../SafeVote/Format2/Pending.lean) authenticates a witnessed admission history, recomputes its root through the saved ballot position and checks the candidate under the credential and election rules at that point. [Input and report](spec/submission-wire.md#check-an-interrupted-submission)

`Pending.check_ok` connects a successful command to the parsed inputs and the report. `Checked.witnessed` establishes the signed history, both pins and the prefix root. `Checked.tracked` binds the tracker to the candidate header. `Checked.eligible` covers the account update under the rules at the saved boundary. `Checked.classification` ties `exact` to equality of both the entry and ballot body. A second signature can preserve the tracker while changing the entry. The [signed cases](../tests/test_pending.ts) include this distinction and a ballot that appears later in a different position.

For an accepted input, `Checked.pending_iff` equates the pending result with the signed checkpoint matching the saved size and root. For an exact result, `Checked.exact_prefix` identifies the signed entry and body at the end of the reconstructed prefix. `Checked.cast_root` proves the immediate append hashes to the signed root. `Checked.exact_receipt` identifies the same position, tracker and signed header in the full admission audit, including when further entries follow.

The [browser cases](../wasm/test-pending.ts) run the signed inputs through the direct and worker APIs in Chromium and WebKit. The [hosted journey](../tests/format2-browser-voter.ts) drops a reply after commit and checks that the recovery request carries only the two public election identifiers. The browser compares the saved submission locally. A later append can change the signed head, so the voter keeps the position alongside the downloaded evidence.

The saved root commits to earlier entries under the hash assumption. A history ending at that root leaves the request pending. Another entry at the expected position establishes only what occupies that position in this copy. Freshness and inclusion in the final count require further evidence.

### Comparing an admission with the final voting history

The [offline checker](spec/tally-wire.md#compare-a-witnessed-admission-with-a-final-count) authenticates a pre-close admission and an ordinary final tally under independently supplied pins. It compares their original log entries through the size in the signed voting-close body. In [Dispute.lean](../SafeVote/Format2/Dispute.lean), `compareHistory_classified` proves the reported index is the earliest unequal entry in the overlap or the first position beyond close. A matching admission prefix has no differing index. `slotConflict_iff` ties the selected slot check to byte inequality, and `slot_before_divergence` shows a later fork leaves a matching earlier slot intact. The final record supplies the counted or excluded disposition at a matching slot. These theorems concern authenticated input to the comparison. Freshness, voter intent and who caused a divergence require separate evidence.

### Count-key eligibility and receipt of signed rows

The single-signature producer uses the first canvass record key. [CountKey.lean](../SafeVote/Format2/CountKey.lean) reads the roster from the authenticated closed record. `enrolled_iff` ties acceptance to a one-signature quorum and the digest of the key at that index. `checked_signature` connects this key selection to the signature checked by the count quorum. The [enrollment tests](../tests/test_count_key_enrollment.ts) include two different thresholds on signed records. The [failure cases](../tests/test_count_signer_crash.ts) cover signing devices that return corrupt bytes or use a different key.

The [prefix acknowledgment model](../specs/README.md#acknowledging-a-count-prefix) distinguishes two durable signatures from observation of those rows in the recorder’s ledger. Its bounded instance explores appending a row, observing the ordered prefix, compacting the batch, sending the acknowledgment and recovering an interrupted attempt. The [recorder tests](../tests/count-signer-ack.ts) interrupt delivery on SQLite and PostgreSQL. After a lost acknowledgment the key holder checks the exact saved rows again. It refuses an earlier phase even when every signature matches. The recorder reads back the primary database. The key holder reads the authority and ledger and commits its own checkpoint. [Implementation and trust assumptions](spec/count-signer-fencing.md#which-recorder-changes-does-the-signer-remember)

The [signer process](../remote/format2/test-count-key-host.ts) checks successive rows in one native Lean session. Its [session test](../tests/test_key_verifier.ts) checks exact replay after a lost response, restart from a retained prefix, refusal of a changed predecessor or statement, and process cleanup after partial work and verifier loss. The in-process test adapter also exercises the one-shot Lean prefix checker.

The [frozen handoff model](../specs/README.md#handoff-during-a-frozen-count) checks five invariants across 259 states for one writer change after two confirmed contest rows out of three. The [evidence test](../tests/test_frozen_evidence.ts) checks one approval digest across all eight writer and fence states. It rejects a second signer instance with the same key, a stale checkpoint, a different first signature with the same last row, a missing guardian stage and inconsistent clock or reservation evidence.

The [PostgreSQL test](../deploy/postgres/test-frozen-handoff.ts) stops before the third signing grant and loses a reply after each of eight durable changes. On the same primary, the successor retains the first two rows byte for byte and requests only the third. The old writer’s request fails. Repeating the completed count returns the same tally without another signing request. The public verifier checks all three contests in this zero-ballot fixture.

The [supervisor](spec/frozen-count-handoff.md) must authenticate both writers and the original stores, stop competing work and exclude other writable copies. The transfer decision and latest signer checkpoint must survive independently. One operating-system account controls the local test stores. A coordinated rollback can hide earlier progress. The rehearsal requires a reachable primary and leaves unresolved grants blocked.

### Witnessed tally suffix

[TallyLog.anchor](../SafeVote/Format2/TallyLog.lean) takes an authenticated
canvass and reconstructs the final tree from the exact original entries and the
new suffix. It verifies the new signed checkpoint with the definition’s keys,
checks the size and root, and rejects duplicate entry identifiers across the
boundary. `Anchored.extends_canvass` proves that the earlier signed checkpoint
is the root at its original size and the canvass entry remains at its index.
Guardian proofs use the root **inside** the canvass row, which excludes that
row. The earlier checkpoint includes it. The final checkpoint also includes
the tally.

The [coverage rule](../tests/TallyLog.lean) accepts arbitrary contest order
and requires a permutation without duplicates. `Coverage.once` proves that
every declared identifier occurs once and every other identifier zero times.
The workload limit is 256 added rows and 64 MiB of added entries and bodies,
plus the bounded signed note. [Incremental SHAKE256](../tests/ShakeInput.lean)
keeps one partial block and the sponge state. Finishing a prefix leaves it
available for the next update. This is tested code, with no SHAKE correctness
theorem.

### Signed integer tallies

[CountSession.State](../SafeVote/Format2/CountSession.lean) carries a proof that the accepted rows are authenticated in order. Its fingerprint state is the result of advancing from the witnessed close over those exact entries and bodies. The log ID index is the result of scanning the original entries followed by the accepted rows. `State.projected` proves that replaying the original log followed by any accepted count prefix yields exactly the amendment evidence from the witnessed close. `State.coverage` proves complete contest coverage when the session reports completion. The [interactive tests](../tests/test_count_stream.ts) check framing, flushes, premature EOF and agreement with the one-shot checker on signed examples. The proofs cover the Lean state transitions. They leave process I/O and durable storage to separate tests.

[OrderedPrefix.take](../SafeVote/Format2/Tally.lean) proves that any nonempty initial segment of an authenticated count prefix has exactly the corresponding initial results. `Rows.append` joins two verified segments when the second starts from the fingerprint state obtained by processing every row of the first. These statements concern authenticated rows. A storage adapter still has to preserve the signed bytes.

[OrderedPrefix.coverage](../SafeVote/Format2/Tally.lean) proves that an authenticated prefix reaching the declared contest count covers every declared contest exactly once. The checker verifies rows from the initial fingerprint state in declaration order. The [two-contest test](../tests/test_count_prefix.ts) accepts the first row on its own and requires both for a checkpoint. It also rejects a correctly attached row with an invalid signature. A witnessed result still requires the final note.

[Tally.verify](../SafeVote/Format2/Tally.lean) requires a checked canvass.
It authenticates the final checkpoint, then verifies the [count quorum](../SafeVote/Format2/CountRow.lean)
and prior-log fingerprints for each row. `Rows.authenticated` ties every
result to an authenticated row. `Checked.once` requires one per declared
contest, even when no ballot contributes. The verifier reconstructs the
group columns from the selected ballot parts in canonical option order.

[SumShares](../SafeVote/Format2/SumShares.lean) checks exactly the threshold
number of distinct, increasing guardian indices. Each proof binds the
election, inner canvass root, contest, group, column, guardian, key and
ciphertext. `Checked.column` gives the interpolation equation for the
actual factors. `Checked.honest_total` identifies the total assuming a
valid aggregate opening below the group order and honest factors for
the sharing polynomial. `Scope.forced` constrains a false proof's challenge.
It gives no bound on the probability of such a proof succeeding.

[Checked.atGroup](../SafeVote/Format2/TallySound.lean) links a reported
group by position to the signed row at that offset in the witnessed suffix.
`GroupEvidence.authenticated` identifies the collector output for that
contest. `column` and `guardian` connect the reported number to the product
of those ciphertexts and each guardian's proof. `honest_total` proves the
number equals the sum of their plaintexts, with one opening per reported
ballot, given valid openings under the ceremony key, no wraparound and
honest factors from a common sharing polynomial of degree below threshold.

The [collector proof](../SafeVote/Format2/SumCollect.lean) starts from a
checked lifecycle. `Checked.ordered` identifies the exact ordered subsequence
of selected ballots whose registered styles include the contest.
[`participates_iff`](../SafeVote/Format2/Contribution.lean) ties that style to the original roster even after a
credential change. `Checked.ballot_iff` identifies the last eligible ballot
per participating handle. `Checked.no_duplicates` excludes duplicate
handles while allowing identical encrypted bytes from different voters.
`Checked.source` identifies the paired evidence at the same ballot index,
registered cell and unique contest slot.

[Schedule alignment](../SafeVote/Format2/ScheduleSource.lean) establishes
the entry position and the number of preceding ballot headers by induction
over the schedule reader. Decisions and amendments advance the log position
without consuming ballot evidence. Scheduled ballot positions are strictly
increasing and precede the voting close. `Checked.counted_iff_greatest`
characterizes the selected ballot by its greatest eligible log position
for that voter. The selected list across voters still follows roster order.
[Admission at that position](../SafeVote/Format2/AdmissionSource.lean)
recovers the credential and signature checks under the account at that step.
The [part proof](../SafeVote/Format2/PartSource.lean) follows the three lists
of contest shapes, signed references and encrypted parts through the actual
verification loop. At a given slot they have the same contest identifier,
the bytes hash to the referenced digest and the contest proof check succeeds.

[GroupEvidence.signed_input](../SafeVote/Format2/CountedSource.lean)
joins these results by position. Each contribution in a returned group
comes from a selected ballot at the same position in the final witnessed
log. [Group partition](../SafeVote/Format2/GroupPartition.lean) proves the
groups collectively permute the collected contributions without duplicate
handles. Identical encrypted parts keep their original multiplicity.

[Matrix correspondence](../SafeVote/Format2/MatrixSource.lean) carries the
same indices into the matrix used for the encrypted product. `row_iff` and
`input_row` work in both directions, including repeated ciphertexts.
`signed_ciphertext` locates each decoded ciphertext at its column in the
original signed part of a selected ballot for the returned contest.

`Tally.Checked.turnout` connects that subsequence to the final public result.
Adding the group sizes of any returned contest gives exactly its number
of participating selected ballots, including zero. This theorem needs no
assumptions about plaintext openings or honest guardian factors.

[Compiled tests](../tests/Tally.lean) replay a synthetic signed election
and an empty contest. Validly witnessed variants include a false total,
a copied proof, a wrong root, missing or reversed guardians, an unauthorized
signer, a wrong fingerprint, a duplicate row and totals outside the bounds.
The [district fixture](../tests/districts-fixture.ts) adds two units.
Only one style includes the library contest. Both voters participate
in the city contest, in different groups. Either contest may be published
first if all fingerprints and signatures match that order. The two
versions share one canvass and have different final log roots. They are
alternative histories. The verifier rejects a copied group proof, reversed
group order, a stale second fingerprint and a duplicate city count in
place of the library result. These single-voter groups are synthetic
tests of the grouping rule and would disclose individual selections.
The [generator](../tests/generate-views.ts) uses public test secrets.
This bounded, unamended integer profile establishes neither freshness nor
private eligibility. A complete proof from bytes to results remains open.

### Agreement between completed records

[Disposition](../SafeVote/Format2/Disposition.lean) projects one row per
admitted ballot in log order (`coverage`). The `source` theorem ties its
tracker, position and signed revision to that ballot and its status to
canvass selection. For each checked contest result, `contributes` proves
that the ballot enters the encrypted sum exactly when selected and
participating in that contest. The [test command](spec/tally-wire.md#check-which-ballots-counted)
replays the full tally. These proofs concern Lean values and exclude the
JSON rendering, host display, signer custody and freshness of the record.

[Agreement.verify](../SafeVote/Format2/Agreement.lean) compares two checked
tallies indexed by the same mode, definition digest and election code.
[The reader](../SafeVote/Format2/TallyReport.lean) replays each complete
[SVT1 packet](spec/tally-wire.md#compare-two-completed-records) before comparison.
`agrees_iff` proves acceptance exactly when all six equalities hold.
Agreement is reflexive, symmetric and transitive. For two verified inputs,
`verify_error_iff` characterizes the first conflicting stage and
`verify_error_symm` preserves that reason when exchanging the records.
A parsing or replay failure on one side can precede comparison.

`Matches.closes` proves equality of both decoded signed closes.
`Matches.checkpoints` proves equal tree sizes and roots at the witnessed
canvass and final checkpoints. These conclusions follow from equality
of the original bytes and deterministic computation. They need no hash
collision assumption. They make no claim about freshness, source
independence or private eligibility.

The [tests](../tests/test_tally.ts) distinguish a different signed voting
close with equal totals, different canvass decisions, and the same
contests published in opposite orders. They accept a fresh valid witness
signature over unchanged history and refuse a damaged signature.

### Canvass across rule changes

[AmendedCanvass](../SafeVote/Format2/AmendedCanvass.lean) reuses the indexed
audit and [lifecycle checker](../SafeVote/Format2/Lifecycle.lean). It
requires the admission receipts and scheduled ballot positions, handles
and trackers to agree exactly. Both quorums and their fingerprints are
checked against the actual ordered bytes, including the successor bodies.
The [signed regression](../tests/AmendedSchedule.lean) also checks the
fingerprint stream independently. `Checked.selected_iff` ties selection
to the last eligible ballot, `no_duplicates` rules out two selections for
one handle and `original` preserves the admitted receipt and surviving
parts. A selected ballot can have zero surviving parts. See the
[SVC1 packet](spec/amended-canvass-wire.md) for examples and limits.

### Recount across rule changes

[AmendedTally](../SafeVote/Format2/AmendedTally.lean) checks a witnessed
extension through all count rows. `Checked.extends_prefix` preserves the
earlier root and exact canvass entry. `Checked.once` gives the multiplicity
of each final contest. [The timeline](../SafeVote/Format2/DefinitionTimeline.lean)
binds the original election code to the authenticated lock.

[SignedPart](../SafeVote/Format2/AmendedCanvassSource.lean) identifies
the original signed slot and registration cell. In
[AmendedSum](../SafeVote/Format2/AmendedSum.lean), `Collected.ordered`
preserves precisely the selected ballots retaining that contest, in order.
`Checked.turnout` equates the sum of group sizes to their number. The
recount reuses the integer product and guardian checks. The [signed
alternatives](../tests/test_amended_tally.ts) exercise a wrong total,
a voided part substituted at equal turnout, stale shares and a missing
fingerprint input. These checks assume independently supplied pins and
the cryptographic assumptions of the [sum path](#signed-integer-tallies).

[AmendedTallySound](../SafeVote/Format2/AmendedTallySound.lean) connects
a reported group and column to the signed count row, guardian challenges
and product equation. `GroupEvidence.ciphertext` traces each factor to its
original occurrence, slot, signed part and witnessed entry. `unique` rules
out a duplicated handle within the group. `honest_total` derives the
plaintext total assuming matching ciphertext openings, a sum below the
group order and honest factors from a degree-bounded sharing polynomial
with group-member commitments. The [two-contest test](../tests/test_mixed_amended_tally.ts)
keeps both library votes when a change voids one city vote. Removing and
restoring the original city contest also preserves the void.

[AmendedAgreement](../SafeVote/Format2/AmendedAgreement.lean) compares
two successful replays. `agrees_iff` characterizes a match and
`verify_error_symm` preserves the first conflicting boundary on swapping
valid records. The signed close bodies and both checkpoint sizes and
roots agree on success. The [test](../tests/test_amended_agreement.ts)
distinguishes a conflicting canvass decision from a different count order.

### Signed times on matching records

[CheckpointTrust.times](../SafeVote/Log/Times.lean) takes a proof that
the exact note passed verification under the pinned trust. Its result
carries the ordered cosigner indices and a proof for each signer linking
the reported timestamp to its line, key ID and verified composite
signature over that checkpoint. This uses the executable signature
verifier and does not prove that a signer's clock was accurate.
[CheckpointTimes](../tests/CheckpointTimes.lean) tests an unrelated line
using a known name with another key ID. It cannot supply the time.

[AgreementReport](../SafeVote/Format2/AgreementReport.lean) renders the
two views only after the same comparison as the short reply. The
[report contract](spec/checkpoint-times.md) distinguishes signing times,
source information and freshness.

[Recency](../SafeVote/Log/Recency.lean) proves the three time classes
partition the verified witness indices without duplicates and that a
quorum is reached exactly when enough distinct verified indices fall in
the inclusive interval. [Source.Delivery](../SafeVote/Format2/Source.lean)
carries proofs tying the extracted packet and bounded issue time to the
signature check. Separate predicates check request and official key
components. The [review operation](spec/review-policy.md) selects the
final notes, combines the decisions and renders JSON. Those integration
steps are tested. The proofs assume the executable checks and establish
neither clock accuracy, cross-session challenge uniqueness nor source
independence.

### Admission across rule changes

[AdmissionReport.verify](../SafeVote/Format2/AdmissionReport.lean) binds
the complete roll to the lock and checks every credential amendment under
the original issuer and reviewer keys. The [timeline](../SafeVote/Format2/DefinitionTimeline.lean)
retains each validated successor. `verifyRows_ok` ties them to the supplied
definition bytes in order and identifies the exact projected roll evidence.

[AmendedScan](../SafeVote/Format2/AmendedScan.lean) updates a single indexed
account at each ballot or credential replacement. `Trace.consumed` proves
the report preserves the exact tracker sequence, consumes the header
digests and replacement positions in order, and uses precisely the
definition amendment IDs in the log. `Trace.registration_eq` preserves
each registration. [AmendedAccount](../SafeVote/Format2/AmendedAccount.lean)
checks current policy, unit, style, credential and revision. `Verified.part`
links each encrypted part to its signed digest and the active proof context.
The [source proof](../SafeVote/Format2/AmendedSource.lean) locates each
receipt at its exact canonical entry, with the amendment prefix before
that position. `Trace.accountAt` derives the credential from earlier
changes to the same handle and its revision from that handle’s earlier
admissions. The [six-checkpoint regression](../tests/test_amended.ts) verifies earlier
parts even when a later amendment voids them. [SVA1](spec/admission-wire.md)
reports only the effects of definition changes on parts. It does not certify
which ballots will count.

[AdmissionPrefix.report_prefix](../SafeVote/Format2/AdmissionPrefix.lean)
proves that, for two checked histories under the same mode and pins, an
accepted report preserves the entire earlier sequence of raw entries as
the start of the later sequence. The [CLI tests](../tests/test_admission_prefix.ts)
include two separately valid histories that diverge. Both signatures can
verify while the comparison refuses the pair. Freshness still needs a
trusted checkpoint. The proof covers entry continuity. Storage transactions,
signer custody and the restart procedure are tested separately.

### Pinned definition and rules

[Definition.read](../SafeVote/Format2/Definition.lean) takes the expected
mode, digest and resource limits independently of the bytes. It checks
canonical encoding, the registered integer suite and the definition
version link. Version 1 must have no predecessor. Every later version
must name its predecessor by a 32-byte digest. Lean proves that two successful reads of the same bytes under
the same settings agree on the entire election, including the ordered
[rule list](spec/04-definition-policy.md#413-the-rules-of-an-election).

[DefinitionHistory.verify](../SafeVote/Format2/DefinitionHistory.lean)
accepts an optional list of predecessor bodies, newest first. Each link
checks the digest and a one-step descent without unsigned wraparound.
The earlier drafts must decode and have a well-formed version field.
Their election rules need not have been valid. Lean proves the version
at each supplied index, the oldest reached and that an empty history is
always permitted. This chain is independent of the row schema version.

[DefinitionEffects](../SafeVote/Format2/DefinitionEffects.lean) compares
the locked fields of two validated definitions and consumes one effect
for each changed or removed contest, in the previous contest order.
`Covers.count` proves that retaining earlier parts requires the contest
to survive with equal tally shape bytes. The [test](../tests/DefinitionEffects.lean)
distinguishes a title edit from reversing options, changing a limit or
dropping the contest. The [draft option identity](spec/04-definition-policy.md#49-amendments-after-the-lock)
includes kind and candidate and endorsement references, so reassigning
a column to another candidate requires voiding earlier parts. This assumes
stable candidate identifiers. Comparison alone does not authenticate an amendment.

The [SVD1 reader](spec/definition-wire.md) authenticates each amendment
with both locked record keys. It checks the roll cap at every step, even
if a later amendment restores it. [LogRow](../SafeVote/Format2/LogRow.lean)
rejects body-only types in the timeline and shared roll prefix while
preserving unknown noncritical extensions. In [DefinitionTimeline](../SafeVote/Format2/DefinitionTimeline.lean),
`scan_trace` relates a successful scan to the original entries. `scan_ok`
proves the exact ordered amendment IDs, version increment, report length
and preservation of the fixed fields. `Trace.atChange` ties each report
to its position, version and state digest. [DefinitionDiff](../SafeVote/Format2/DefinitionDiff.lean)
proves that reversing the comparison preserves its paths and that the
list is empty exactly for equal values.

[DefinitionBallot](../SafeVote/Format2/DefinitionBallot.lean) binds the
authenticated leaf to the current style, amendment state, revision and
ordered parts. The [signed test](../tests/test_definition.ts) exercises a
title correction, a reorder that voids earlier parts and a first recording
at state two. It rejects stale state even in a separately witnessed log.
This does not prove the signature algorithms, check all earlier ballots
or apply the effects to a completed tally.

[DefinitionSelection](../SafeVote/Format2/DefinitionSelection.lean)
takes a ballot already verified at its own state and selected by the final
admission policy. It keeps only signed parts present in the final contest
list and roll style with no subsequent void. `select_ok` proves exact
membership and order. `mandatory_excluded` connects required voids in a
successful timeline scan to exclusion. `no_resurrection` proves no later
change can restore such a part. [Examples](../tests/DefinitionSelection.lean)
include removal and reintroduction under the same identifier. The
[signed test](../tests/DefinitionBallot.lean) checks an earlier and a later
encrypted ballot against their own rules and retains only the later part
after an option reorder. Connecting this filter to the closed audit and
guardian products remains open.

[Authorities](../SafeVote/Format2/Authorities.lean) checks signing classes,
widths, P-384 points, thresholds, guardian indices and affiliation limits.
The distinctness proof covers names and each component of each key. It
does not establish who owns a key. [DefinitionRules](../SafeVote/Format2/DefinitionRules.lean)
checks references, option permutations, voting limits, retention and
credential choices. The canonical order for encryption comes from the
contest list and option lists. The style can rotate display order.

The reader supports English, flat units, unaffiliated candidates and
measures with ordinary marks, sum tally, plurality counting, draft checks,
automatic or reviewed acceptance and hybrid credentials. It refuses unsupported
profiles, including presets, other languages, parties, ranked
contests and write-ins. In addition to the 16 MiB bound, this profile
allows 262,144 CBOR nodes, 1,024 contests, 65,536 style–contest pairs and a
maximum of 99 witnesses and 64 guardians. It refuses impossible
minimum part sizes and sums derivation costs across the entire style. It checks maxColumns across a style.

`Checked.verify` selects the style by the roll leaf, checks its unit and
roll size, derives the official keys and policy and calls the locked log
verifier. `Verified.locked` ties the canonical bytes to the signed digest
and recomputed code to the independent election pin. The ceremony results
and entries still come from outside this wrapper. [Tests](../tests/Authorities.lean)
exercise the reader, rule order, key separation, rotated options and
early refusals. The earlier signed lock fixture uses a synthetic digest
and does not exercise this wrapper end to end.

### Signed ceremony replay

[Public ceremony replay](../SafeVote/Format2/Ceremony.lean) takes
the pinned definition, public entries and ceremony bodies in order. It
bounds the number of rows and commitment cells before cryptographic work.
For n guardians it checks n commitments, n(n−1) directed
[share statements](../SafeVote/Format2/CeremonyShare.lean) in sender and
recipient order and n [final statements](../SafeVote/Format2/CeremonyFinal.lean)
in guardian order. Each entry must bind the exact canonical body and
public fields. Commitments and shares use row keys. Finals require all three
record-signature components and must match the derived keys and guardian
record. Both ordered digests use statement IDs as specified in
[§3.6](spec/03-context-hashing.md#36-derived-identifiers-and-commitments).

The [directed schedule](../SafeVote/Format2/CeremonyPairs.lean) contains each ordered pair of different guardian indices exactly once. It has n(n−1) entries. The [order proof](../SafeVote/Format2/CeremonyPairOrder.lean) establishes increasing sender and then increasing recipient. For n below 2⁶⁴ the two encoded indices determine a unique position. The [position test](../tests/CeremonyPairs.lean) independently computes the expected pair at all 87,360 positions across roster sizes 0 through 64. The definition parser allows up to 64 guardians. Public replay’s 256-row budget accommodates up to 15 guardians, or 210 directed shares.

Public replay passes the share rows to `Ceremony.scanShares`. For every successful scan, `scanShares_ok` relates the ordered pairs to the exact raw entries, bodies and identifiers used for the guardian record. Each step decodes a row without a replacement attachment and checks its signed body for the expected sender and recipient. The trace consumes every supplied row and produces one identifier per pair. This theorem concerns the share scan within replay.

`Ceremony.verify` uses the same raw prefix for replay and the checkpoint.
It obtains the roll-head digest from the personal path and passes the
derived keys and ceremony digest to the signed lock check. `Verified.pins`
ties the exact definition and roll-head bytes to the lock and the resulting
election code to the external expectation. The host must independently
authenticate its expected mode, definition digest and election code.

The [compiled test](../tests/Ceremony.lean) reads a [public synthetic
election](../tests/fixtures/ceremony.txt). Python computed independent
CBOR, hashes, integer proofs and log roots. Node/OpenSSL signed with
ephemeral keys. Each line is one base64 value. The first ten are definition,
definition digest, election code, guardian record, ceremony digest, roll
head, leaf, credential, part and witnessed note. Eight entries and their
eight bodies follow in matching order. With a two-of-two roster the
recorded ballot is at index seven. Tests reorder each stage, omit or add
evidence, substitute a body, exceed resource budgets and change the
expected election code.

The [two-of-three test](../tests/CeremonyThree.lean) checks a separate [signed transcript](../tests/fixtures/ceremony-three.txt) with three commitments, all six directions and three final statements. It checks both transcript digests and the derived joint and individual keys. A second signed statement by guardian three carries guardian two’s share key. The signature verifies and replay rejects the statement. The test also checks reordered, missing, duplicated and altered rows.

To generate another public example, run the [generator](../tests/generate-ceremony.ts) with the pinned Node version. It creates fresh signing keys in memory. The resulting bytes vary across runs. From the repository root, use `node tests/generate-ceremony.ts > tests/fixtures/ceremony-three.txt` to replace the fixture and `make signed-ballot-test drivers=CeremonyThree` to check it.

Public replay checks the transcript. The examples use synthetic transport keys and signed digests of mock envelopes. The signatures attest to private
processing. They cannot show whether each guardian actually received,
decrypted or erased a share. Private HPKE transport, eligibility, closing and counting remain separate work.

### Checking a share at the recipient

During setup, each guardian sends every other guardian a share. The recipient can check that the number it received matches the sender’s public commitments. [OpenedShare](../SafeVote/Format2/OpenedShare.lean) performs this check for the integer profile. It takes two verified commitment rows and a signed delivery for the same election, roster and direction.

Lean checks the length and signed digest of the delivery before asking an opener for the share. The request carries the recipient’s transport key, the wrapped bytes, the [specified context](spec/09-guardians.md) and empty associated data. `info_fixes` shows that equal context bytes fix the definition context and both guardian indices. `Checked.authenticated` ties the delivery digest and direction to the signature check. `Checked.evaluation` shows that the opener supplied a 32-byte integer below the group order and that its public group element agrees with the sender’s polynomial commitments at the recipient’s index.

The [compiled test](../tests/OpenedShare.lean) uses [signed synthetic rows](../tests/fixtures/opened-share.txt) and an opener that supplies a known scalar. The check assumes the opener’s result. It cannot establish that the scalar came from decryption. The running rehearsal still uses public test secrets. Real exchange needs validated transport keys, authenticated setup, a checked HPKE implementation and arithmetic suitable for private inputs.

### Approving a guardian’s final statement

The [five-guardian test](../tests/CeremonyFive.lean) supplies four mock deliveries to each guardian and compares each prepared message byte for byte with the input to its recorded signature. The [tally test](../tests/GuardianSubsets.lean) uses the same public polynomials to recover totals of 2 and 1 with each of the ten possible groups of three. The supplied opener exercises the recipient checks without implementing HPKE.

The [recipient batch check](../SafeVote/Format2/RecipientShares.lean) requires a signed commitment and delivery from every other guardian in index order. Its coverage theorem fixes the exact sender set and excludes duplicates. The result retains public statement IDs. An opener failure on the last share rejects the entire batch.

The [final check](../SafeVote/Format2/RecipientFinal.lean) runs the same commitment and delivery checks as public replay. It compares the guardian record digest with the one supplied for review, checks the recipient’s own commitment ID and matches the incoming delivery and commitment IDs to the checked batch. A candidate combined scalar must produce the public share key. The check returns the unsigned statement. `Ready.deliveries_bound` ties its authenticated exchange to the exact IDs from the private batch.

The [four-guardian test](../tests/RecipientShares.lean) includes two valid signed deliveries from guardian 1 to guardian 2. Both yield the same scalar under the test opener. Mixing one batch with the other transcript fails. The matching batch produces exactly the bytes covered by the original final signature. The [quorum tests](../tests/GuardianSubsets.lean) recover the same totals with each of four possible subsets of three guardians. [Quint and Lean](../specs/README.md#guardian-exchange) compare readiness across six setup scenarios.

This evidence covers the test-only decision before a signature. The caller supplies the reviewed digest and candidate scalar. The rehearsal still prepares signing requests together. It needs a separate guardian process with durable abandonment and fresh-attempt rules before private checks can govern actual signatures.

### Recorded ballot history

The [local evidence reader](../SafeVote/Format2/HistoryWire.lean) accepts
a bounded extension after the selected ballot’s parts. It supplies a body
and replacement credential for each roll amendment, and every earlier
ballot header in order. Only earlier ballots with the selected handle carry
credentials and parts. A foreign header is bound to its entry, without a
claim about that voter’s signature or proofs.

[Attachments.attach_ok](../SafeVote/Format2/Attachments.lean) proves
that a successful merge preserves the exact raw entry list and recovers
the indexed payloads in order. The [tests](../tests/Attachments.lean)
exercise duplicate, out-of-order and out-of-range positions and 32,768-row
sparse and dense lists. The reader still checks each attachment against
the signed log. The merge theorem alone says nothing about signatures.

The [ten-entry test election](../tests/fixtures/revision.txt) uses the
reissue policy. An initial ballot at position 7 is followed by a signed
credential change at 8 that voids the first ballot and a second ballot
at 9 under the replacement key. Independent Python framing, integer proofs
and hashes and Node/OpenSSL signatures give two trackers and a shared
checkpoint root. The [CLI tests](../tests/test_recorded.ts) verify either
position against that checkpoint and reject skipped history, swapped
credentials, wrong positions and substituted parts. The first ballot
remains recorded even though the signed amendment voided it. Verifying
a position does not establish which ballot is counted at close.

### Comparing recorded views

[Recorded.checkViews](../SafeVote/Format2/Recorded.lean) verifies both packets
under the same external mode, definition digest and election code. It requires
identical lock bytes and compares the entire earlier sequence of committed
entry bytes against the beginning of the later one. `Views.preserves` proves
that the earlier selected entry remains at its original index, even if the
later packet selects another ballot. Equal histories pass.

The [compiled test](../tests/RecordedViews.lean) and [CLI](clients.md#comparing-two-signed-views)
accept two different signed ten-entry extensions of the same eight-entry
history. Comparing the extensions to each other exposes the fork. Reversing
an extension exposes rollback. The [generator](../tests/generate-views.ts)
uses fresh synthetic authorities and public test draws. Run `make build` then
`node tests/generate-views.ts > build/views.txt` for another election.

This checks two supplied views. Neither reveals the existence of a withheld
third view. Verifiers still need a trusted earlier view and independent evidence
of freshness, availability, final selection and counting.

## Witnessed log of the format 2 draft

The [format 2 draft](spec/07-log.md) keeps a record in a Merkle log whose checkpoints witnesses cosign. `SafeVote/Log` holds the verification of such a log: the tree of RFC 6962, the signed notes, checkpoints, cosignatures and tiles of the C2SP documents, and a quorum rule. The [Format 2 recording check](../SafeVote/Format2/Recording.lean) uses this log to verify each witnessed append. `Collide x y` says that x and y are different inputs to SHA-256 with the same digest. `CollideIn xs ys` says that such a pair exists with x in the first list and y in the second. `mthInputs`, `inclusionInputs` and `consistencyInputs` list every input hashed for a tree and when a proof is checked. A policy names a log, its witnesses and a threshold. A signer has one name and any number of keys, and has signed only if every one of its keys has. [Tree](../SafeVote/Log/Merkle.lean) · [Proofs](../SafeVote/Log/Sound.lean) · [Signature types](../SafeVote/Log/Signature.lean) · [Policy](../SafeVote/Log/Policy.lean) · [Accepted checkpoints](../SafeVote/Log/Quorum.lean) · [Tiles](../SafeVote/Log/Tiles.lean)

| Lean declaration | Scope |
| --- | --- |
| `Log.inclusion_complete`, `Log.consistency_complete` | The generated inclusion proof for an entry verifies against the tree hash of the entries. The generated consistency proof verifies between the tree hash of the first m entries and the tree hash of all of them, for every m up to their number. |
| `Log.mth_injective` | Two lists of entries of the same length with the same tree hash are the same list, or an input hashed for one tree collides with an input hashed for the other. |
| `Log.inclusion_sound`, `Log.inclusion_entry` | If an inclusion proof verifies for an index against a root and a size, the entry at that index of every list of that many entries with that tree hash has the leaf hash, and is the entry itself when the leaf hash was computed from an entry. Otherwise an input hashed for that tree collides with an input hashed when the proof was checked. |
| `Log.consistency_sound`, `Log.consistency_le`, `Log.consistent_prefix` | If a consistency proof verifies from m entries with one root to n entries with another, m is at most n and the first m entries of every list of n entries with the second root have the first root as their tree hash. Every list of m entries with the first root is then the start of every such list. Each alternative is a collision between two named lists of inputs. |
| `Log.inclusion_persists` | An entry with a verified inclusion proof under one tree stands at the same index in every list of entries behind a later tree that a verified consistency proof links to it, or a collision is exhibited. |
| `Log.partsOK_all`, `Log.lineOK_parts`, `Log.single_verified`, `Log.checkpoint_verified`, `Log.verify_of_trust` | A key and a signature are accepted for a signature type only if the type has a scheme, both have exactly the sizes its schemes fix, and every scheme verifies its own slice of the key and of the signature over the one message. A format 2 success requires a valid trust configuration and ordinary checkpoint acceptance under its fixed policy. A successful check of its signature type implies `Sig.verify` accepted the ML-DSA-65 and ECDSA P-384 composite under the checkpoint context. |
| `Log.verifyCheckpoint_ok`, `Log.log_signed`, `Log.cosigner_signed`, `Log.quorum_met` | An accepted checkpoint is the checkpoint of the note and carries the policy's origin. For every key of the log the note has a line with the log's name and that key's ID whose signature verifies, and the same holds for every key of every counted witness. The counted witnesses are at least `threshold` different positions among the policy's witnesses. |
| `Log.quorum_intersect`, `Log.quorum_three_of_four` | Two checkpoints accepted under one policy of n witnesses and threshold k have at least 2k − n witnesses in common that cosigned both with every one of their keys. With three of four that is two witnesses. The counting uses [`Profile.shared_indices`](../SafeVote/Profile/SharedIndices.lean). |
| `Log.verifyAppend_ok`, `Log.checkpoints_agree` | An accepted append is between two checkpoints of one origin whose consistency proof verifies. Two accepted checkpoints that such a proof links carry the same origin, and every list of entries behind the first is the start of every list behind the second, or a collision is exhibited. |
| `Log.conflicting_checkpoints` | If two accepted checkpoints of one size stand for different lists of entries, their roots differ and at least 2k − n witnesses cosigned both, or an input hashed for one tree collides with an input hashed for the other. |
| `Log.receipt_sound` | An accepted receipt carries an entry of at most 65,535 bytes and an accepted checkpoint. In every list of entries with that checkpoint's size and tree hash the entry stands at the receipt's index, or a collision is exhibited between that tree and the check of the receipt. |

These are statements about the functions the `log` mode of the executable calls. They assume nothing about SHA-256: where two digests are equal the theorem names the two lists the colliding inputs come from, and it does not say that such inputs are hard to find. The signature theorems count verified signatures. They say nothing about forgery or about whether a witness is honest. The intersection bound is empty unless twice the threshold exceeds the number of witnesses, and the policy check does not require that. Generic log diagnostics check Ed25519, ML-DSA-44 and the original RSA test types. The standalone TypeScript library still has the earlier scheme coverage. No theorem covers the reading and printing of notes, checkpoints, verifier keys and entry bundles, or the tile functions `rootFromTiles`, `inclusionFromTiles` and `consistencyFromTiles`.

Use the Lean `log` commands `["checkpoint-sv2", trust, note]` and `["receipt-sv2", trust, entry, index, proof, note]` for the draft. Here `trust` is `[origin, intakeKey, [[witnessName, witnessKey], …], threshold]`. Bytes are hex, numbers are decimal strings and the proof is a list of hashes. Authenticate trust independently. These commands fix the algorithm, reject duplicate names and reused component keys among these signers, and require one through all declared witnesses. The signed [test cases](../tests/test_log.ts) change each signature component, context, signer, time and inclusion proof. Lines of assigned types cannot replace the required composite. A bad declared signature or duplicate line gives `log.signature`. Missing quorum gives `log.cosignature`.

The CLI accepts up to 256 witnesses. The parser limits a note to 1 MiB and 100 signature lines, including the intake, and times and sizes to 2⁵³ − 1. No freshness rule is enforced. Inclusion alone establishes neither the entry’s meaning nor voter eligibility. The generic `checkpoint-verify` and `receipt-verify` commands accept configurable policies and retain their diagnostic refusal codes.

[The test-only TypeScript reference](../tests/reference/log.ts) is a second implementation with the producing side a log writer needs. It has no theorems: it is held to the Lean by tests. The [vectors](../tests/log/vectors.json) are 433 requests with the reply both must give: 196 inclusion and consistency checks converted from the test data of transparency-dev/merkle, the examples of the C2SP documents, and cases written for this format. The [disposable Wasm test](../wasm/test-cbor.ts) checks the recorded JSON replies against native Lean, then requires both offline browsers to match the native bytes for every request, including all 135 refusals. [The log test](../tests/test_log.ts) gives every vector to both, compares both with a plain reading of RFC 9162 on every tree up to 33 entries, and serves a log of 70,000 entries as tiles. The [differential campaign](../tests/fuzz_log.ts) builds trees, proofs, tiles, notes, keys, policies and signed checkpoints from a seed, edits them, and fails if the two replies to a request differ. `make test` runs 300 cases and `make fuzz` longer campaigns. A campaign of 9,000 cases over three seeds sent 66,983 requests and found no disagreement. To see what the tests notice, 84 faults of one line each were put into the TypeScript library one at a time. The log test or its 300 cases failed for 81 of them. The other three change nothing a caller can see: each removes a second check behind a first. A campaign samples. It does not show that no disagreement exists.

<a id="signature-verification-for-the-next-record-format"></a>

## Format 2 signature verification

[`SafeVote/Sig`](../SafeVote/Sig.lean) verifies signatures under the algorithms in the [Format 2 draft](spec/README.md), including ML-DSA (FIPS 204), ECDSA over P-256, P-384 and P-521 (FIPS 186-5), SLH-DSA with SHA-2 and small signatures (FIPS 205), Ed25519 (RFC 8032), the composite of ML-DSA with ECDSA (RFC 10073), and that composite followed by an SLH-DSA part. It also holds SHA-3, SHAKE, SHA-384 and SHA-512. The witnessed log calls these checks.

The structural proofs cover the encoding boundary and the composition of checks. Evidence for the cryptographic algorithms comes from testing. No statement in this section says that a forged signature is refused or that a genuine one is accepted. The evidence is what [`make sig-test`](../tests/test_sig.ts) finds when it puts three questions to the compiled code: whether it gives the published answer to every published case, whether it gives the known answer to the cases that matter for a type made of parts, and whether it agrees with Node on signatures that Node makes and a seeded fuzzer then edits.

| Verifier | Published cases | Edited cases on which Lean and Node agree |
| --- | --- | --- |
| SHA-3, SHAKE128 and SHAKE256, SHA-384, SHA-512 | 1,674: NIST example values and CAVP short, long, variable-output and Monte Carlo tests | 100,000 messages for each of the eight functions, SHAKE output also squeezed in pieces |
| ML-DSA-44, ML-DSA-65, ML-DSA-87 | 727: 90 from ACVP, 631 from Wycheproof, 6 from RFC 10073 | 100,000 for each parameter set |
| ECDSA over P-256, P-384, P-521 | 4,608 from Wycheproof, in both encodings | 100,000 for each curve |
| Ed25519 | 222: 210 from Wycheproof, 12 from ed25519-speccheck | 100,000 |
| SLH-DSA-SHA2-128s, 192s, 256s | 84 from ACVP | 100,000 for 192s, 600 for each of the other two |
| Composite ML-DSA with ECDSA, five pairs | 10 from RFC 10073, which publishes accepted signatures only | 100,000 for ML-DSA-65 with P-384, 600 for each of the other four |
| That composite followed by SLH-DSA-SHA2-192s | none exist | 100,000 |

Lean gives the published answer to every published case. Wycheproof leaves 29 of its Ed25519 cases to the verifier and ed25519-speccheck publishes no verdict for its 12. For those the expected answer is the rule stated below, and Node 26 gives the same. The last column is from runs of 9 December 2026 with Node 26.12.1 and OpenSSL 3.5.9, and no case differed. `make sig-test SIG='--cases 100000'` runs that many for every type. `make test` runs the published cases, the known cases and 200 edited cases for every type.

The default campaign also passed on 10 December 2026 with Node 24.24.0,
OpenSSL 3.5.10 and seed 1. All families ran the 200-case comparisons.
The longer runs in the table remain specific to Node 26. The harness
accounts for the key encoding differences described below.

The edits are bit flips in each part of a signature, a key, a message and a context, truncation and extension, values out of range, encodings that are not the canonical one, parts of a composite swapped or taken from another message, another key or a standalone signature, and contexts from empty to 256 bytes. Node has no composite, so the test assembles one from Node's ML-DSA, ECDSA and SLH-DSA as RFC 10073 says, and the vectors of the RFC run through that assembly as well as through Lean. The [vector files](../tests/sig/vectors/manifest.json) name their sources, versions and digests. A Node without one of the algorithms still runs the published cases and names in its last lines each comparison it left out.

For every fixed-width type with a registered scheme, `Sig.size_of_verify` and `Sig.verify_eq_false_of_wrong_size` prove that the public verifier requires exactly the declared key and signature sizes. This includes all parameter sets of ML-DSA, SLH-DSA, Ed25519, ECDSA and both fixed-width composite families. The two DER variants have variable-length signatures. `Sig.size_of_ecdsaDer` and `Sig.size_of_compositeDer` require the exact public-key length and successful DER decoding, plus a complete ML-DSA prefix in the composite case.

Lean also proves how the verifiers are put together. A type made of parts accepts only a key and a signature of exactly the summed lengths, and only if every part accepts its slice: `size_of_all`, `part_of_all`. Both forms of the composite accept only if ML-DSA accepts the message representative with the label as its context and ECDSA accepts the same representative: `Composite.mldsa_of_Verify`, `Composite.ecdsa_of_Verify` and their `VerifyFixed` counterparts. The three-part type accepts only if all three parts accept that representative: `parts_of_compositeSlhDsa`. A context longer than 255 bytes is refused: `Composite.context_of_Verify`.

Three choices are in the code where the standards leave room. Each type reads one encoding of an ECDSA signature: `ecdsa` and `composite` the fixed-width `r ‖ s` that a record carries, `ecdsaDer` and `compositeDer` the DER of RFC 10073, and neither reads the other. An ECDSA public key is always validated and is read in the uncompressed form only. Ed25519 reads a key and an `R` only in the one encoding of their point, wants `S` below `L`, checks the equation without the cofactor, and refuses a key or an `R` of small order. That last refusal is not in RFC 8032. The Web Cryptography API demands it and Node 26 enforces it, so it is the one rule that Lean, Node and a browser can share, and every signature accepted here is one the RFC accepts.

Three properties follow from the constructions, and known cases pin them. For every ECDSA signature `(r, s)` the pair `(r, n − s)` verifies too, alone and inside a composite, so nothing may identify a row by the bytes of its signature. Each part of a composite, taken alone, verifies as a standalone signature of the message representative, so a component key must never sign on its own, as RFC 10073 demands. The first two parts of a three-part signature verify under the two-part type with the same two keys, so a record has to fix the type with the key and never accept whichever type verifies.

## Private decisions across voting channels

The [Format 2 canvass](#last-eligible-ballot) operates on voting handles within one signed record. The following private experiments model decisions across multiple channels. Their results do not enter that canvass.

In the [Lean reconciliation model](../SafeVote/Reconcile.lean), `one_per_person` and `represented_people` together establish exactly one effective return for each person with an admissible contender. `effective_authorized` relates a winner to its grant, election, district and style. `approved_provisional` characterizes the two affirmative reviews required for provisional returns. `rank_strict` and `superseded_cannot_win` constrain the winner. `arrival_invariant` preserves membership under reordering of the same inventory with fixed policy and reviews. `disposition_correct` relates the effective status to membership for each input row.

The [private selection experiment](../SafeVote/Reconcile/Selection.lean) takes an independently trusted snapshot. `check_inputs` ties the checked batch to its inputs. `Verified.exact` and `Verified.contributes` tie the ordered selected submissions to the effective returns and their dispositions. `Verified.authorized`, `Verified.unique` and `Verified.represented` transfer the rules above. `Verified.ids`, `Verified.length` and `Verified.column` bind the private claim to the exact winning identifiers, width and product in each column. The experiment assumes independently validated encrypted inputs under the same key and style.

The [private checker](reconciliation.md) and [tests](../tests/test_reconcile.py) assume authenticated plans, complete inventories and valid review inputs. These proofs cannot detect two identifiers assigned to the same person. They establish neither secrecy nor a connection to the encrypted public tally. The [next protocol design](private-replacement.md) describes the missing evidence.

## What the hosted service tests establish

The following checks run outside Lean. They add no formal claim about WebAuthn, identity proofing, cryptographic secrecy, database durability or managed infrastructure.

### Format 2 rehearsal

- [Virtual authenticator tests](../tests/test_organizer_account.ts) exercise passkey registration, separate accounts, sign-out and sign-in on the Format 2 dashboard. [Enrollment](organizer.md#voter-lists-and-invitations) uses synthetic assignments. The browser origin and platform remain trusted. [Federation tests](../tests/test_federation.ts) use synthetic sandbox tokens. No provider identity establishes an elector’s eligibility.
- [Retained history tests](../tests/test_retained_store.ts) cover a committed change followed by a failed retention write, older retries after further changes, primary rollback, and a lost copy before signing. [Lean checks the prefix](../SafeVote/Format2/AdmissionPrefix.lean). The database writes, process lifecycle and [device availability decisions](../scripts/dev/device-gate.ts) are tested host code. The local freeze marker detects loss of the primary freeze even when every signed byte survives. The [storage codec](../remote/format2/prefix-delta.ts) and marker are tested host code. Joint rollback remains undetectable and the marker is not a signed close.
- The [Format 2 writer handoff test](../deploy/postgres/test-transfer.ts) pauses a witness while a ballot is pending. After the transfer, the former login cannot complete the write. The new writer resumes the pending slot and exact retries return the original signed histories. A second election moves after closing. The test compares all seven journal stages byte for byte and replays the same result with signing disabled.
- The [handoff refusal tests](../deploy/postgres/test-transfer-refusals.ts) compare all five election tables and the retained copy before and after a rejected transfer. They cover a missing source election, an older signed history, an occupied destination and attempts to reactivate the retired writer. The [handoff](hosting.md#format-2-writer-handoff) assumes a trusted owner and a single available database. It gives no cross-cluster failover guarantee.
- [Prefix storage tests](../tests/test_prefix.ts) reopen full and compressed histories, compare exact signed bytes and race an append against a freeze. They reject a lost marker while the freeze flag remains. A live reader also detects removal of both. A fresh reader cannot distinguish that rollback from an earlier open copy.
- [Archive tests](../tests/test_poll_archive.ts) and the [standalone command test](../tests/test_archive_command.ts) check recovery of a single-question poll from an independently retained summary and a signed record. Recovery rechecks the exact bytes and approved pre-close head. The summary alone cannot restore the record.

### Historical Format 1 regressions

- [Legacy administration tests](../tests/test_control.ts) exercise issuer and subject isolation, one-use enrollment, key possession, withdrawal and a verified ceremony handoff. The [legacy domain](../tests/reference/control/README.md#signed-roster-and-independent-approval) pins registrar and reviewer keys and requires a second signature over the exact package. It rejects duplicate identifiers and stale approval. Real identity, complete rolls and the private account-to-key mapping still depend on the registrar. [HTTP tests](../tests/test_organizer.ts) check origin, cookie and HTTPS restrictions and reject direct Google ID-token sign-in. The optional Google flow starts with a server redirect.
- [Format 1 admission tests](../deploy/test-ingress.ts) race two PostgreSQL clients to consume the same status nonce. Exactly one succeeds. This tests replay protection at the storage boundary. It provides no evidence of voter authentication. [Database tests](../deploy/postgres/test.ts) exercise privilege separation, deadline lock waits, conflicting revisions, interrupted retention, a missing row, recovery without database access and digest comparison. The storage adapter releases a signed receipt only after archive readback. Independent custody, actual IAM and retention settings, operational time and performance at peak load remain unverified.
- [Format 1 live recovery tests](../deploy/postgres/test-recovery.ts) use a separate PostgreSQL authority and retained object versions. A controlled [writer handoff](recovery.md) fences the old writer and refuses a frozen source. Each witness checks that its final history extends its signed prefix under the same signer lock. Three of four must agree. Loss of the authority, rollback of all protected state or a primary that cannot be fenced still require incident handling.
- The [AWS contract tests](../deploy/test-aws.ts) use doubles. The [publication command](../publication/cli.ts) checks both pins and the retained poll summary through the same Lean-backed [archive recovery](../remote/format2/poll-archive.ts) before releasing an anchor. The [commitment encoding](../publication/commitment.ts) is host code outside the Lean proof boundary.
- [Publication tests](../publication/test.ts) check tamper detection on a local hash-chained log and a static directory. They add no claim about any external target.

## What the protocol models establish

The Lean theorems above are about what a verifier computes from a finished record. The [protocol models](../specs/README.md) are about how a record is made while requests arrive twice or at once, replies are lost, processes stop, the clock passes the deadline, a second writer appears or a witness loses its files. Each is a Quint module that transcribes the checks the code makes, in the code's order, for the local intake, hosted retention, witnessing and the writer handoff.

| Result | What it covers |
| --- | --- |
| Proved for every size | Two different closes are never both certified. Certified prefixes are ordered by extension. A certified close contains every certified prefix. [Lean's kernel checks the proof](../specs/proofs/witness.lean) on its standard axioms, for any set of witnesses whose quorums pairwise share an honest witness. |
| Every state at a bound | The [Format 2 retention model](../specs/retention.qnt) checks six invariants in 5,750 states with a monotonic retained copy. The [writer transfer model](../specs/writer-transfer.qnt) checks six invariants in 515 states. The [guarded freeze model](../specs/guarded-freeze.qnt) checks eight invariants in 1,731 states. The [ledger binding](../specs/close-binding.qnt) checks six in 174 states. The [first close signature](../specs/guarded-close.qnt) checks seven in 372 states and the [canvass and witness model](../specs/guarded-canvass.qnt) checks six in 829 states. The [guarded count](../specs/guarded-tally.qnt) checks seven in 425 states. Other small instances cover 13 intake, 17 hosted, 10 witness and 16 handoff invariants. The three-of-four witness instance also checks its quorum structure. The largest has about ten million states. |
| Simulated | The same invariants on larger instances, by random runs from a fixed seed. |
| Expected violations | Each assumption the documents state is removed in turn, and the check fails unless the model checker reaches the damage: a restored database, a lost archive object, two faulty witnesses, a witness that loses its files and each [recovery assumption](recovery.md#stop-conditions-and-remaining-work). |

The [Format 2 writer transfer model](../specs/writer-transfer.qnt) explores one handoff between two logins, including a witness reply that arrives after the transfer. It checks that only the current writer can complete the pending slot, earlier receipts stay fixed and retries return the stored response. The model assumes an atomic database transfer and abstracts authentication and Lean verification. It excludes freeze, the close journal, database rollback and eventual completion.

The [Format 2 recording test](../specs/mbt/revision-rival-runner.ts) holds a witness reply while two valid ballots compete for the same revision. It checks which trackers the witnessed history contains before and after commit, the rival's refusals, and the exact reply on retry after restart. SQLite and PostgreSQL run the same sequence. Final counted and excluded statuses have [separate signed tally cases](../tests/format2-receipt-cases.ts).

The retired Format 1 SQLite replay compared 300 seeded walks against the local intake and detected ten deliberate model changes. That evidence applies to the historical intake and the interleavings it exercised. The [Format 1 handoff replay](../specs/mbt/handoff.ts) still exercises a lost stop instruction on PostgreSQL. The hosted and witness models also have implementation tests for specific cases. The exhaustive results describe safety in the models and depend on Quint's translation and the model checker. See the [findings](../specs/README.md#findings) for the historical clock bugs and their regression tests.

## Verifiable shuffle

The [shuffle](../engine/shuffle.ts) is not part of any record yet, and nothing in Lean covers it. A mixer re-encrypts and reorders rows of ciphertexts and proves that it did, by the proof of Terelius and Wikström. [Its tests](../tests/test_shuffle.ts) shuffle rows honestly in groups of three different widths, refuse each deviation by the check that should refuse it, and decrypt small cases to find the input's ballots in the output, each whole. The verifier's equations also reproduce the commitments of two proofs made by Verificatum. That comparison was run by hand and its data is not in the repository.

Unlike the selection, contest and share proofs, this proof is an argument. An accepted proof shows a correct shuffle only while the mixer cannot find a discrete logarithm among the key elements, which every verifier hashes into the group itself. Two tests forge accepted proofs where those logarithms are known. One changes the totals. The other keeps every total and regroups the marks into different ballots, which a comparison with the totals counted by addition would not show. A long list is tested for membership as a whole, and a list with an element outside the group passes with probability at most 2^-128 over a hash of the list. The mixer's code does not branch on its secrets and is not constant time.

## Threat model and evidence

| Host action or threat | Consequence and outstanding obligation |
| --- | --- |
| Host changes a manifest or reuses an election ID | The plaintext tally model checks the supplied election ID. A deployment needs authenticated immutable election parameters and cryptographic binding of records to that exact manifest. |
| Host omits, adds, replays or relabels records | The proof counts the given input. Record-ID uniqueness is batch-local. Eligibility, one effective vote per voter, inclusion, and cast-versus-challenged evidence need an authenticated intake protocol. |
| Host splits an election into precinct batches | Additivity is a mathematical property of counts. A canvass also needs common contest definitions, disjoint and complete batches, and validated roll-up evidence. The tally model provides no certified batch merge. |
| A voting device observes or alters plaintext | The reference tally sees individual choices. Cast-as-intended verification, secrecy against corrupt devices or trustees, coercion resistance, logging controls and accessibility require explicit design and evaluation. |
| A submitted ciphertext has a valid group element but encodes an invalid choice | The Helios model checks public arithmetic for one selection. A complete verifier must check the election/key context, ballot inclusion, per-selection and contest-limit proofs, trustee proofs and the resulting plaintext tally. |
| A trustee loses a key, or multiple trustees collude | Select a threshold and corruption model, prove the protocol properties under it, and test recovery ceremonies and availability. The IACR documented a key-loss incident in an actual Helios election. [IACR account](../references/helios/election-update-2025.html) |
| Election authorities need evidence independent of software | A local recomputation cannot establish voter intent or chain of custody. An independently checkable election record or a voter-verifiable paper record with an appropriate audit must be designed into the overall system. |

A separate verifier should be able to check the full election transcript against a written cryptographic specification and shared test vectors. The existing public-product check is one arithmetic step in that work. The new remote profile exercises digital return in a separate service. The following public-election references are background. Active software tasks are maintained in the master plan. [Remote channel scope and first acceptance example](../MASTER_PLAN.md#remote-internet-casting)

## Public-election rules

Count totals have a narrower meaning than a legal result. V1 permits abstention and rejects malformed input batches. It expects previously adjudicated records. Raw overvotes, write-ins, provisional and cured ballots, voter-specific district styles, revoting and tie resolution require explicit rules. Ranked-choice transfers, proportional seat allocation and multi-round outcomes need different counting specifications. Selecting a rule, setting its jurisdictional parameters and proving its accounting properties are independent of the client language.

For a US target, establish the state's authority for electronic return by the intended voters and document the boundary of the system submitted for evaluation. VVSG 2.0 §14.2-E requires isolation from external networks. The EAC's cryptographic E2E process evaluates voter intent, recording, publicly verifiable tabulation and receipt disputes. The [public ballot box](remote-box.md) makes replacements linkable. [Private replacement](private-replacement.md) remains an open design problem. Federal use also requires a permanent paper record with manual audit capacity. The West Virginia study traces the separate question of how a county could count and recount a remotely returned ballot. [VVSG 2.0, §14.2-E](https://www.eac.gov/sites/default/files/TestingCertification/Voluntary_Voting_System_Guidelines_Version_2_0.pdf#page=241) · [EAC protocol evaluation](https://www.eac.gov/voting-equipment/end-end-e2e-protocol-evaluation-process) · [HAVA §301](https://uscode.house.gov/us/usc/t52/s21081/) · [Federal deployment case](us-federal-election.md)

For an EU target, identify the Member State, level of election, permitted voting channel, electoral law and evaluation authority. The European Commission services' compendium surveys practices. The Council of Europe's CM/Rec(2017)5 provides standards for e-voting, including independent evaluation. They are separate institutional sources. No jurisdiction-specific conformity or certification assessment has been performed for SafeVote. [Commission compendium](../references/standards/ec-compendium.pdf) · [Council of Europe recommendation](https://search.coe.int/cm?i=0900001680726f6f)
