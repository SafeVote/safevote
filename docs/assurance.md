# Assurance and election scope

New to SafeVote? Read [SafeVote in short](in-short.md) first. It gives the idea in five steps and says what each property rests on.

The [default executable](../Main.lean), voter and organizer use the [Format 2 integer profile](spec/README.md) for synthetic elections. Run `make verify` to replay the [signed example](../examples/sv2/rehearsal/) and check its two receipts. The [counted set](#authenticated-counted-set), [ballot dispositions and record comparison](#agreement-between-completed-records) and [hosted service tests](#what-the-hosted-service-tests-establish) describe different parts of that journey.

The [import check](../scripts/check-format2-imports.lean) follows the dependencies of the verifier, native bindings and diagnostic tools. The full proof library also includes [separate research models](#earlier-tally-and-interoperability-models).

## Format 2 test enrollment

An organizer can [supply three registrations](organizer.md#use-an-approved-voter-list) and confirm the file’s SHA-256 through a separate channel. The [reader](../remote/format2/roster.ts) checks the exact bytes before parsing. The [proposal slot](../remote/format2/proposal.ts) checks every style against the form before allocating devices. Lean checks handle order and uniqueness. [`TestSetup.prepare_issued`](../SafeVote/Format2/TestSetup.lean) proves that successful preparation places the input handles and styles in the three roll leaves in order, assigns the corresponding keys and gives the first handle the replacement key.

In the [signed roster rehearsal](organizer.md#sign-the-voter-list-and-election-together), [`RosterApproval.verify_ok`](../SafeVote/Format2/RosterApproval.lean) proves that acceptance requires a positive bounded revision, a check time from issue up to but excluding expiry, and a successful Ed25519 check on the exact statement. The [CLI tests](../tests/test_roster_approval_cli.ts) exercise that statement with an independent signer. The [journal tests](../tests/test_roster_grant.ts) check that expiry is enforced after acquiring the write lock and that two workers cannot consume one revision twice. The [checkpoint importer](../remote/organizer/roster-authority.ts) also invokes that verifier on each saved signature, comparing the reconstructed statement to the archived bytes. It uses the custodian’s recorded claim time. The theorem takes the supplied key and time as inputs. Registrar authorization and journal freshness depend on the caller. The Ed25519 verifier has a separate [byte-level proof](#format-2-signature-verification).

The [browser test](../tests/test_organizer_review.ts) checks all three leaves in the signed opening after a lost approval response. The [external enrollment test](../tests/test_external_enrollment.ts) checks that changing one style invalidates the earlier approval. The theorem starts with the Lean input. File provenance, the connection to an eligible person and approval of the latest roster revision depend on the source of that input.

The [proposal form tests](../tests/test_proposal_form.ts) check UTF-8 limits, ordered field errors and isolation from later edits. [Setup session tests](../tests/test_setup_session.ts) change accounts around reads and writes, delay replies across reload or suspension, and check that only the displayed review can be approved. Confirmation must preserve the wording, ordered handles, styles and all three digests. [HTTP tests](../tests/test_organizer.ts) check that an authenticated `GET /manage/account-code` sends the account reference and sign-in time to the host’s succession check. Dashboard reads of `/manage/reference` leave that check untouched.

The [browser and terminal rehearsal](../tests/test_organizer_review.ts) checks focus on invalid fields, then drops the reply after the server accepts approval. The dashboard shows an unconfirmed result until an explicit reload retrieves the same three digests. The test observes one proposal and one approval request and rechecks the witnessed opening with native Lean. These tests of the [review screen](hosting.md#review-before-enrollment) and [approval journal](../remote/organizer/approval-store.ts) are outside the Lean proofs. They cannot establish that the operator selected the intended account or independently checked the displayed codes.

[Proposal tests](../tests/test_proposal.ts) cover exact retry, conflicting edits and cancellation during enrollment preparation. [Pending roll tests](../tests/test_pending_roll.ts) check snapshot isolation, cancellation, one handoff and refusal of changed digests. The [two-site test](../tests/format2-origins.ts) exercises account isolation, replayed approval and recovery before enrollment.

[Journal tests](../tests/test_approval_store.ts) cover concurrent staging, restart and changed assignments. [Checkpoint tests](../tests/test_access_checkpoint.ts) cover interrupted withdrawal and disagreement between two local stores. The [poll test](../tests/test_poll.ts) pairs a pre-withdrawal backup with the current checkpoint after shutdown and requires rejection for both roles. The [succession model](../specs/README.md#proposed-assignment-recovery) assumes an independent authority. The local rehearsal cannot provide that guarantee.

For the [local poll](organizer.md#hand-over-a-withdrawn-role), the original approval and election bytes stay fixed. The [role policy](../remote/organizer/succession.ts) allows a successor only after withdrawal. A final withdrawal leaves the role vacant. [Session tests](../tests/test_handover.ts) check an expired sign-in during confirmation and a change while an older prompt is open. [Grant tests](../tests/test_succession.ts) cover outstanding lookups and callbacks across changes. The [browser poll](../tests/test_poll.ts) checks three passkey accounts and the same tally after succession. A recently authenticated request for a code cannot establish that the account belongs to the intended person. [Model replay](../specs/mbt/assignment-recovery.ts) checks ten assignment scenarios across 86 states, including repeated restarts after permanent loss of a pending signer journal. A journal with different assignments fails even when the serial matches. A missing journal stops the process until the complete current copy is restored, with the withdrawn operator still blocked. The restart trace removes each of the role checkpoint and the pending signer journal in turn. Restoring the originals permits the new grant to recover the exact signed result. The drained callback remains unusable. The stores cannot establish freshness after joint rollback and loss of the supervisor.

[Lean enrollment](../SafeVote/Format2/TestEnrollment.lean) includes the definition pin, roll head digest and election code in every signed challenge, together with the slot and complete ordered public key list. `message_injective` proves that equal bounded encodings have identical inputs. Every success of `verify` carries `Verified`, which includes the roster checks and all four composite verifier successes on the corresponding messages. The [composite verdict](#format-2-signature-verification) specifies each signature check. Enrollment relies on signature unforgeability, correct eligibility and key assignments, and secure key storage.

The [supervised organizer](../scripts/dev/organizer-review.ts) records the 32-byte challenge in the private approval journal before sending any device a signing request. [Concurrency tests](../tests/test_enrollment_claim.ts) cover overlapping claims for one approval, duplicate election codes and the same challenge across elections. A second attempt is refused after reopening. This assumes the original journal survives without rollback. Losing the device processes still prevents completing an interrupted enrollment.

The [host](../remote/format2/enrollment-proof.ts) snapshots the scope and keys, chooses a fresh challenge and consumes each attempt on its first completion call. A successful receipt can be used once in the same process. A scope mismatch retires it. The [test](../tests/test_enrollment.ts) compares every transcript to an independent encoder and changes each of the three digests separately at device checking, signature verification and receipt use. The [setup command](../SafeVote/Format2/SetupCommand.lean) recomputes all three digests and checks the four signatures again before emitting any signing requests. [Integration tests](../tests/test_authority_setup.ts) change the title, question, handle, style, salt and intake key separately and check that no authority callback runs. The caller still has to authenticate the expected election and roll independently. See [the local contract](spec/submission-wire.md#enroll-test-public-keys).

The [test roll](../remote/format2/enrollment.ts) takes each voting handle from the approved proposal snapshot. At activation the [device process](../remote/format2/device-child.ts) accepts a single binding to that handle and the election code from its checked enrollment. The primary and replacement devices share a handle but each supplies its own public key. The [device tests](../tests/test_format2_device.ts) exercise enrollment, binding, signing and shutdown. The host still supplies the handle and asks for signatures. The rehearsal provides no independent device provisioning or protection against a compromised host.

## Format 2 signing inputs

[SigningRow.valid_scoped](../SafeVote/Format2/SigningRow.lean) proves that an accepted row has exactly the canonical envelope with the requested role, version one and the expected 32-byte scope. [SigningInput.row_checked](../SafeVote/Format2/SigningInput.lean) connects that envelope to the caller’s pin and the exact composite representative and component contexts returned for a row or record. For every call to `SigningInput.check`, `SigningInput.checked` requires the selected validator to accept the bounded message before returning component inputs. The [independent oracle](../tests/reference/composite.ts) computes expected component inputs with Node. [Authority tests](../tests/test_authorities.ts) check the key assignments against archived statements and [signer tests](../tests/test_signing.ts) verify fresh signatures and reject changed inputs.

For the [test device command](spec/submission-wire.md#prepare-a-test-device-ballot-signature), [SigningInput.device_checked](../SafeVote/Format2/SigningInput.lean) relates a successful result to a canonical election code and an exact split of the input into a 32-byte handle, a 2,049-byte public key and a statement of 1 to 1,048,576 bytes. Only that statement enters the composite representative under the ballot context. [SigningRow.validDevice_bound](../SafeVote/Format2/SigningRow.lean) ties it to the exact version-one ballot header signing input for that election and handle. The credential ID is SHA-256 of the canonical `voter-hybrid` credential built from the supplied public key.

The [device command tests](../tests/test_device_signing_input.ts) compare a valid reply with the ordinary ballot signing inputs, then change the election, handle, key and encoding separately. The check alone establishes neither key validity nor current authorization on the roll. It cannot show that the signed statement represents the answer displayed to the voter or that the voter approved it.

These checks cover message construction. Eligibility, permission to sign, freshness of the history and custody of private keys require separate controls. The poll’s built-in signing devices keep keys in memory. A separate voter terminal can retain an encrypted key. The Lean proofs do not cover Node's cryptographic implementation or the process boundary.

The [original assignment check](spec/submission-wire.md#check-an-original-device-assignment) runs in native Lean before the terminal offers the one-time binding. [DeviceAssignment.check_ok](../SafeVote/Format2/DeviceAssignment.lean) proves that an accepted credential matches both the original registration for this handle and the supplied device key, with no change to that handle in the verified history. In the [two-voter test](../tests/test_poll.ts), the organizer supplies the other voter’s valid assignment and correct file digest. The terminal refuses it and the voter can still bind the same key to the correct assignment. The check establishes which key the signed roll names. Establishing who owns that key requires an independent enrollment process.

The [voter terminal](organizer.md#let-the-second-voter-hold-the-signing-key) uses Lean in WebAssembly to authenticate the displayed ballot against the assignment and witnessed history. [Both hosts](../scripts/dev/ballot.ts) pass the exact presentation bytes to the named-choice check. The [terminal session](../ui/format2-voter/session.ts) rereads the record before invoking the key and requires the same bytes and head. [Changing the credential during approval](../tests/test_holder_refresh.ts) stops the key call. A valid question change clears the answer and requires another review. These tests assume a faithful terminal and a trusted local build. The service could replay a stale record, or the record could advance between the last read and intake.

[Recovery tests](../tests/test_holder_recovery.ts) interrupt delivery after the recorder commits, then check the saved ballot and retry it without the key. The terminal writes the verified receipt before removing the matching encrypted packet. Quitting during a delayed history check or interrupting the temporary receipt write leaves the saved packet available. The [enrollment tests](../tests/test_enrollment_files.ts) also cancel before the key call and discard a late reply once the call has started. It requires the original private assignment to reopen the database. Loss or rollback of both local files remains outside this check.

The [terminal fork test](../tests/test_holder_fork.ts) supplies two separately witnessed branches. In one run a different ballot uses the saved revision. In the other, a different voter takes that position. The terminal reports the first difference and preserves each exact service history in a separate owner-only file. Both runs leave the encrypted retry database byte-for-byte unchanged. The [shared voter session](../ui/format2-voter/session.ts) accepts a corrected file after a failed comparison. A successful comparison ends the session without issuing a receipt or submitting a ballot.

### Restart before signing

The voter can opt into [resuming a terminal](organizer.md#resume-before-signing) after binding the assigned key. Only the [retained device process](../remote/format2/device-retained-child.ts) opens both stores. The poll package excludes this process and its storage modules. The voter still needs the original assignment and its independently confirmed code. The [host](../scripts/dev/holder-key.ts) reopens the matching retry database and runs Lean’s assignment check against the recovered public key. The voter reviews the ballot again.

The [key envelope](../remote/format2/device-envelope.ts) encrypts the ML-DSA-65 and P-384 keys, enrolled public key, election scope and handle together. AES-256-GCM authenticates the version, domain and exact assignment digest. A separate [unlock file](../remote/format2/device-unlock.ts) holds 32 random bytes. The [envelope tests](../tests/test_device_envelope.ts) cover key reconstruction and authentication failures. The [file tests](../tests/test_device_unlock.ts) check private permissions, direct paths and separate directories.

After Lean validates a signing request, the [retained signer](../remote/format2/device-vault.ts) first marks a matching SHA-256 digest of the encrypted envelope as spent in the unlock folder. It then spends the encrypted envelope in the voter folder. Each compare-and-update commits separately with SQLite synchronous mode set to FULL. Both commits must succeed before the signer invokes either signing primitive. The signer refuses old single-file vaults. The new application identifier also prevents an older signer from accepting the new vault.

With [`--checkpoint`](organizer.md#resume-before-signing), the signer also binds a random 32-byte identifier to the encrypted envelope as authenticated data. The checkpoint file stores that identifier until the signer consumes it in a third FULL commit. It holds neither a key nor a ballot. Leaving the checkpoint out or substituting a newly issued one prevents reopening. In the [concurrent test](../tests/test_device_resume.ts), processes with matching local backups compete for the same checkpoint. Only one signs. The [crash test](../tests/test_device_vault.ts) interrupts the last grant on either side of commit. Once committed, it remains spent even if the signature never reaches the voter.

With [`--guarded`](organizer.md#one-approved-restart), a separate reviewer signs the ASCII domain `safevote/holder-restart/v1`, a zero byte and the random 32-byte checkpoint ID using Ed25519. The [envelope](../tests/test_guarded_envelope.ts) binds the reviewer’s public key, assignment digest and checkpoint ID. The retained signer authenticates both the approval and the envelope before spending the matching row in `restart-grant.sqlite`. This commit precedes release of the reopened key handle. A crash after commit can use up the restart without a signature. The signing checkpoint is spent separately at signing.

The [restart tests](../tests/test_restart_grant.ts) give one winner in a race. The [terminal rehearsal](../tests/test_guarded_journey.ts) restores both local folders before the first cast and again after a lost reply and a witnessed fork. Reusing the approval and omitting the reviewer both fail. The [Quint model](../specs/README.md#one-authorized-restart) covers 116 states with a fixed reviewer and checkpoint. It assumes signature verification and durable independent storage. Restoring or replacing that storage lies outside this result. The [independent custody exercise](open-work.md#key-02) remains open.

The [two-grant model](../specs/README.md#two-commits-before-the-key-call) checks six invariants across 246 states. If one fixed folder survives throughout, the model permits at most one key call. A crash between commits leaves the first record spent and no signature. Restoring that record in this gap can enable a first call. After both records have been spent, the weakened model permits another call only after both folders roll back. Separate restores can have the same effect as one combined restore. With an [independent checkpoint](../specs/README.md#an-independent-signing-checkpoint), exhaustive checking covers 1,304 states and eight invariants, including one key call across repeated local restores. The 3,840-state control permits a checkpoint restore and reaches two calls. The model assumes correctly bound grants, atomic commits and an honest signer process.

[Two reopened devices](../tests/test_device_resume.ts) can review different ballots. Only one can spend the matching grant. [Vault tests](../tests/test_device_vault.ts) interrupt spending before and after the unlock commit and start a second claim while the first writer holds an exclusive lock. The second process must see the spent marker when the writer commits within the five-second wait. The [account startup test](../tests/test_identity_startup.ts) checks the same wait before switching the account database to WAL mode. The [terminal test](../tests/test_voter_resume.ts) closes the original process, reopens it, casts once and checks the receipt.

A second run drops the connection after the witness records the ballot. The test compares the saved submission, tracker and prior head with the original request, moves the unlock folder out of reach and starts a fresh terminal with `--recover`. Checking the history retrieves the receipt in one read. The voter makes no second submission. The test checks that the pending packet is gone and the spent key stays unavailable.

Two [recovery terminals](../tests/test_holder_recovery.ts) can load the same pending ballot. One may verify it in the history and clear the slot while the other still holds a copy. In the test the second terminal resends those exact bytes, verifies the same entry and finds the slot empty. Both finish with the original receipt and one witness call. The [session tests](../tests/test_hosted_voter_session.ts) also check two simultaneous readers, a different pending ballot and an unavailable store.

The [two-terminal recovery test](../tests/test_custodian_terminal.ts) uses a separately paired custodian and a trusted observer code. The voter asks the voting service for its head once. Its only application request on the custodian channel is a fixed version marker. Mutual TLS reveals the client certificate to that custodian. The custodian supplies the complete signed history without receiving a ballot, handle or tracker. The test detects a fork at position 7, compares both persisted originals byte for byte, checks the encrypted database and decrypted saved packet, and fails if the voter starts a child process or worker. The [storage test](../tests/test_holder_fork.ts) interrupts the directory rename. A hard stop before the rename can leave a private staging directory. The terminal announces the pair only after the parent directory syncs. Both roles run on one host. Real provisioning and independent custody remain external.

The [restart model](../specs/README.md#restarting-a-voters-terminal) checks eight invariants across 78 states for two openers and one assignment. [Nine traces](../specs/mbt/voter-signing.ts) compare 77 states with the real SQLite claim and encrypted retry operations. The model represents a composite ballot signature as a single operation. Verification and delivery are symbolic in the replay.

A crash after spending the grant and before the signed packet reaches the retry database can strand the voter. The [terminal](../scripts/dev/voter-device.ts) distinguishes a successful empty read from an unavailable or corrupt retry store. An empty slot can also mean that the voter stopped before approval or already saved a receipt. In all three cases the test checks that recovery leaves storage unchanged and makes no request to the voting site. After a successful save, keyless recovery can check or resend the exact packet. These guarantees assume intact local storage and a trusted host. Restoring both local folders to matching unspent copies can restore signing ability unless the optional checkpoint survives independently. Restoring all three defeats this rehearsal. Directory checks cannot establish independent physical custody. Clearing temporary buffers gives no guarantee of erasure from managed memory, storage media or backups.

## Format 2 candidate validation

The [packet reader lemmas](../SafeVote/Format2/PacketExtension.lean) show that a successful read of a field consumes the same prefix and budgets when extra bytes follow. [SubmissionWire.read_append](../SafeVote/Format2/SubmissionExact.lean) uses this fact to prove the exact refusal for every nonempty suffix of an accepted SVB1 ballot. The reader returns `invalid-wire` if the enlarged packet fits the limit and `limits.exceeded` otherwise. Updating the outer length to include those bytes still cannot yield a successful recording.

The [SVD1](../SafeVote/Format2/DefinitionWireExact.lean) and [SVA1](../SafeVote/Format2/AdmissionExact.lean) proofs start from successful reads of the original rules and admission packets. For a previously successful check under the same mode and pins, every nonempty suffix forces the same size-dependent refusal all the way to the [binary reply](../SafeVote/Format2/DefinitionReply.lean). The [SVC1 amended canvass](../SafeVote/Format2/AmendedCanvassExact.lean) and [SVT1 and SVX1 tallies](../SafeVote/Format2/TallyExact.lean) have the same guarantee. For [SVO1](../SafeVote/Format2/OpeningExact.lean) this also covers opening evidence below quorum. A [native test](../tests/test_report_suffix.ts) retains each signed prefix and appends one byte, pads to exactly 16 MiB, then crosses the cap by one byte. At exactly 16 MiB it also changes a declared SVT1 field length to exercise the separate 4 MiB budget. These theorems concern extra input after a complete packet. They leave truncated fields and arbitrary modifications inside the packet to separate checks.

The [candidate reader](../SafeVote/Format2/SubmissionWire.lean) carries a proof that the log entry has its canonical bytes. Given a checked test-election history, [Candidate.transition](../SafeVote/Format2/Submission.lean) links the proposed change to the next revision, active credential and registered style, and preserves every other account. It reuses the account update checked by the public replay. The [session test](../tests/AuthenticatedDraft.lean) feeds completed ballot bytes into this check. [CLI tests](../tests/test_submission.ts) cover tampering and replay. These statements do not prove a row was durably appended or witnessed. See the [wire contract](spec/submission-wire.md).

The recorder also has proofs in the other direction. [`Recording.read_encodeRules`](../SafeVote/Format2/DefinitionReadback.lean) recovers every SVD1 field when the byte and count limits hold. [The converse](../SafeVote/Format2/DefinitionCanonical.lean) proves that any successful read establishes those limits and that the encoder reproduces the exact input. `DefinitionReport.check_canonical` connects the bytes to the verified timeline and pins. [`Recording.read_encode`](../SafeVote/Format2/AdmissionReadback.lean) recovers the whole SVA1 input under its limits when the raw rows match the embedded log entries. [`Recording.encode_read`](../SafeVote/Format2/AdmissionCanonical.lean) proves those limits, row alignment and exact re-encoding for every successful SVA1 read. `AdmissionReport.check_canonical` ties a successful report to verification of that exact history under the supplied mode and pins. [`Attachments.attach_extract`](../SafeVote/Format2/Attachments.lean) reconstructs each row from its bytes and the indexed replacements. A shared [packet proof](../SafeVote/Format2/PacketReadback.lean) covers framing and counted ballots for both submission and history. [Successful confirmation](../SafeVote/Format2/AdmissionBounds.lean) for a ballot or credential reissue establishes the exact encoded bytes, all size and count limits and row alignment. Before confirmation, `read_ballot_append` and `read_reissue_append` derive readback from the checked prior history, the incoming evidence and the remaining limits. A ballot consumes part capacity across all contests. A reissue adds a replacement pair without consuming part capacity. Signature verification is a separate check.

## Format 2 recording across a restart

[RecordingSession.prepare_eq and finish_eq](../SafeVote/Format2/RecordingSession.lean) show that keeping the checked history within one recording attempt preserves the proposal and confirmation results. The second equation assumes preparation succeeded and covers every signed-note input. The [stream tests](../tests/test_recording_stream.ts) check the separate process and framing rules, including the requirement to close input after one note.

[`ProposalSession.finish_eq`](../SafeVote/Format2/ProposalSession.lean) covers the independent signer's two-step proposal. For all nonempty history and ballot fields within their size limits, the result is identical to the ordinary proposal command, including refusal order when both fields are malformed. [The host](spec/submission-wire.md#independent-proposal-preparation) still has to bind each attempt to the exact pinned history, enforce framing and termination, and authorize dispatch after reservation. The theorem makes no timing or process-isolation claim.

[Recording.record_eq_full](../SafeVote/Format2/Recording.lean) proves equality of the entire recording result, including refusals, given a successful check of the original history. [The timeline proof](../SafeVote/Format2/TimelineAppend.lean) recovers the same election rules, roll evidence and ceremony from the authenticated extension. [DefinitionTimeline.ceremony_append and verifyAppend_eq](../SafeVote/Format2/DefinitionTimeline.lean) show why one ceremony check suffices. The original prefix already contains all guardian rows. The extension also preserves the exact roll head, lock body and old log entries. With the same pins, locked definition and ceremony bodies, appending the same row to both representations preserves the verified lock signatures. With the same amendment bodies, `DefinitionTimeline.scan_append` proves that the prior scan consumed every body and the next row starts at the exact next position. Continuing with just that row returns the same view or refusal as scanning the extended list from the start. Each earlier definition amendment has the same computed transition in both histories. The [credential proof](../SafeVote/Format2/AmendedScan.lean) shows that moving the cutoff forward preserves every earlier replacement and its account update. [The size proof](../SafeVote/Format2/AdmissionReplay.lean) keeps that cutoff within the 64-bit range. [AdmissionAppend.reuse](../SafeVote/Format2/AdmissionAppend.lean) uses that agreement and the validated ballot to construct the result of the full account scan. This reuse lasts one call. The new signed timeline and the exact returned bytes are checked each time.

For a [credential change](../SafeVote/Format2/Reissue.lean), `validate_scan_append` proves that the updated account table and all earlier receipts are exactly what the scan of the extended history returns. [RollAmendment.verifyAll_append](../SafeVote/Format2/RollAmendment.lean) connects the separate verification of the new signatures to authentication of the entire list. `Reissue.confirm_eq_full` includes the rejection cases as well as the returned history. This applies to a single witnessed change. No later command trusts a cached table.

[Recorded.prefix](../SafeVote/Format2/Recording.lean) identifies the old root and exact appended entry in the returned history. `Recorded.appended` proves the new size and root. Both statements rely on accepted input and replay. They do not prove SQLite durability. The [Quint model](../specs/README.md#format-2-recording) explores worker interleavings under a durable transaction assumption. [SQLite tests](../tests/test_recording_store.ts) interrupt the process before and after commit, abort a transaction between writes and race two valid signatures. The [signing test](../tests/test_checkpoint_signing.ts) uses fresh ephemeral keys and checks their signatures in Lean. The restart tests use pre-signed histories.

The [browser rehearsal](../tests/record-fresh.ts) starts each engine with a freshly signed three-person test roll. Lean in Wasm prepares ballots with browser entropy. A synthetic signer in the test process signs each reviewed input. Native Lean checks the appends. The second writer must wait for the first reservation and refresh its stale view. The test interrupts a signed credential reissue and resumes it on the other connection. The browser checks continuity from the saved pre-vote view, refuses the retired credential and submits revision two. An exact retry returns the first receipt even after replacement.

All three saved trackers match positions 7, 8 and 10. The change at position 9 voids the first ballot. The [test generator](../tests/fresh-recording.ts) checks and repackages those exact bytes for the signed closes and tally. Native Lean and Wasm agree on both 14-entry results. Chromium records two no votes after replacement. WebKit records one yes and one abstention. Both reject a newly signed incorrect total and a substituted history. The witness runs in the same test process.

The [Lean producer](../SafeVote/Format2/SumProducer.lean) derives occupied cells and products from the verified close. [SumShares.Recovered.accepted](../SafeVote/Format2/SumShares.lean) certifies that the ordinary verifier accepts the recovered totals for those same inputs. The [opening check](../SafeVote/Format2/SumProducer.lean) also ties the unsigned groups to that partition. Recovery is bounded. Success does not prove the search will succeed for every election, the guardian secrets are protected or a witness will respond. The [synthetic guardians](../SafeVote/Format2/TestGuardian.lean) use public test secrets. The rehearsal sends their responses back through the separate operator command and compares the unsigned statements byte for byte.

### Interrupted admission signing

The [poll supervisor](../scripts/dev/poll-recording.ts) checks the enrolled intake and witness keys against the signed opening. For each pending request the [admission signer](../remote/format2/admission-signer.ts) asks Lean to reconstruct the checkpoint from the exact retained history, payload and replacement credential, if present. It checks the open history and writer again before each key call.

The two keys share a [signing procedure](../remote/format2/witness-signer.ts) with the close and count witnesses. The signer stores one timestamp and commits each grant before dispatch. The [reservation journal](../remote/format2/sqlite-custody.ts) holds the identity, revision and digest of the active signer file. A retry verifies saved signatures and requests only the remaining ones. The signer stops if a grant has no saved reply or if the two stores disagree. After acknowledgment the journal retires the signer checkpoint, preserving the exact winning note through freeze or until the next reservation.

The [SQLite replay](../specs/mbt/admission-signer.ts) compares 91 states across eight Quint traces. It checks that a competing signer cannot take over at the same reservation serial and that acknowledgment requires a committed entry. The [real-key test](../tests/test_admission_signer.ts) interrupts each of the two calls, resumes a saved intake signature with its original timestamp and runs two successive credential changes. The [restart test](../tests/test_admission_restart.ts) advances the clock on a second connection during each key call. The signer rechecks the same open history before saving each reply. The test then forces a database rollback after both signatures and the complete note were saved, and recovers with the signer clock and keys disabled. The [crash test](../tests/test_custody_crash.ts) uses simulated signer checkpoints and kills the writer before and after each of 13 SQLite commits. The [packaged recovery test](../tests/test_acknowledge_recording.ts) uses a genuine signed ballot and simulated signer checkpoints to check retirement after a lost acknowledgment on both databases.

These checks rely on the original current stores. [Independent custody](open-work.md#intake-and-services) and a procedure for resolving uncertain key calls remain open. The opening checkpoint and callers supplying their own witness callback have separate signing policies.

### Interrupted recording acknowledgment

While a ballot or credential change is pending, the [guarded recorder](../remote/format2/custody-dispatch.ts) saves the first verified witness note in [reservation custody](../remote/format2/reservation-custody.ts) before the primary commits. The journal binds the note to the exact request, next head and SHA-256 digests of both signed histories. Saving the note leaves the reservation serial unchanged. Comparing the entire state keeps a delayed reply from replacing it. The journal keeps the note through acknowledgment and freeze. The next reservation clears it.

[Rollback tests](../tests/custody-winner.ts) interrupt the primary write on both databases. After reopening the same stores, the coordinator checks the saved note with Lean, commits one extension and returns the original reply. The [model](../specs/README.md#saving-the-first-verified-witness-reply) allows concurrent calls before the first save. Starting a new call after that save violates its dispatch rule.

A [stopped-poll recovery](recovery.md#acknowledge-one-committed-recording) can finish one outstanding acknowledgment. The [shared check](../remote/format2/recover-ack.ts) matches the original writer and journal identity, the reserved position, payload and credential, and the retained note and history digests against the primary. Lean reconstructs the signed extension and the host compares the complete result with the committed bytes. The operator retains the extension if needed. The final journal update requires the original pending state and the exact adjacent records in the independent copy.

The [SQLite](../tests/test_recover_ack.ts) and [PostgreSQL](../deploy/postgres/test-recover-ack.ts) tests interrupt recovery and check clock agreement. The [command test](../tests/test_acknowledge_recording.ts) runs the packaged scripts on each backend. It checks the primary stays unchanged and that a later receipt retry needs no new signature. The [model replay](../specs/mbt/append-ack.ts) compares 20 states with SQLite and follows five more states up to a refused acknowledgment by a fenced writer.

Explicit acknowledgment requires current original stores and a stopped service. The tests reject a different valid signature even if the primary slot and its history both change and the log root stays the same. A caller supplying its own callback must account for key calls made before a complete note was saved. The supervised poll also checks the [individual key grants](#interrupted-admission-signing). A coordinated rollback of all stores can erase the evidence needed to detect an earlier call.

### How Quint and Lean work together

Lean proves properties of functions used by the verifier. Quint explores possible orders of service operations, including failure and retry. The [recording trace](../specs/mbt/recording.ts) runs one model scenario against real SQLite connections and native Lean. This helps detect differences between the model and implementation. It does not establish that every execution follows the model.

For the [witness model](../specs/witness.qnt), Veil also turns Quint obligations into [Lean proofs](../specs/proofs/witness.lean). Assuming honest witnesses retain their history and any two certifying quorums share an honest witness, certified prefixes are ordered, a certified close extends them, and two distinct closes cannot both be certified. These results apply to the model across arbitrary run lengths. The separate recording state count is bounded.

### Time of admission

The [voting window](../specs/README.md#format-2-voting-window) counts a new reservation as on time when it wins the position at or after opening and strictly before closing. An earlier reservation can finish later. The [Lean decision](../SafeVote/Format2/AdmissionWindow.lean) takes the previous highest observed time and the current clock reading. `reserve_iff` and `freeze_iff` characterize both decisions. `high_monotone` and `cutoff_durable` show that the returned maximum never decreases and retains an observed deadline, including on refusal. With that maximum carried forward, `cutoff_irreversible` rules out every later reservation even if the clock goes back.

[Reading a verified schedule](../SafeVote/Format2/VerifiedWindow.lean) takes an authenticated pre-close history and reads the opening and closing seconds from its locked definition. The `unamended` theorem requires the list of post-lock definition changes to be empty on success. A [signed fixture test](../tests/AuthenticatedDraft.lean) checks that replacing a credential leaves the window intact and that a history with a definition amendment is refused. Deciding when an amended schedule takes effect remains open.

Organizers can approve opening, closing and two retention deadlines in the [signed definition](spec/04-definition-policy.md). Manual rehearsals keep the synthetic interval and allow the organizer to close at will. The [native command](../SafeVote/Format2/ClockCommand.lean) recognizes manual timing only when every authenticated epoch uses the rehearsal interval.

[SQLite](../remote/format2/store.ts) and [PostgreSQL](../deploy/postgres/format2.ts) sample time under lock before validation and again at reservation. PostgreSQL checks its database decision against Lean before committing. An observed cutoff survives a committed refusal, restart and transfer to a new writer on the same primary. A request rejected before reaching the locked check supplies no observation. The first scheduled freeze requires the closing time to have arrived and the pending slot to be empty. An exact retry can still recover a committed receipt.

For a pair of durable readings, `commit_agrees` shows that a completed update leaves both copies at the maximum. `crash_stops_iff` characterizes the gap between writes. When the new reading raised the maximum, interruption leaves unequal copies and `mismatch_stops` rejects the next operation. Once the separate journal has reached closing, `retained_cutoff` shows that any restored primary either fails the comparison or refuses a fresh reservation. These results assume serialized access, agreement at the start and survival of the separate journal.

The [repair proof](../SafeVote/Format2/ClockRepair.lean) covers a sequence of repairs, interruptions, retries and primary restores. A repair needs the exact reviewed gap and a locked clock reading at least as high as the separate journal. A retry after agreement leaves both readings unchanged. Once the separate journal reaches closing, `ClockHistory.no_fresh_slot` rules out a fresh reservation at every later agreed reading. `no_fresh_after_repair` includes the case where the repair itself first reaches closing and the primary write fails. The model assumes a fixed verified schedule, serialized writes and a surviving separate journal. Checking the files, signatures and writer in the host and sourcing trustworthy time remain separate obligations.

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

`make build` builds the verifier, diagnostics and signature driver. `make proofs` builds the full library and replays it and its imports using Lean's kernel. The default `lake build` checks the dependencies of the Format 2 executable. The compiler, runtime, parser, byte encoding, C bridge and platform toolchains remain in the implementation trust base. The fixed Helios group parameters are inherited from the pinned implementation. The model’s arithmetic lemmas establish no computational secrecy or proof-system soundness result. Native conformance tests exercise the Format 2 byte and platform boundaries. [Tally proofs](../SafeVote/Proofs.lean) · [Encrypted arithmetic](../SafeVote/Helios.lean) · [Integration tests](../tests/test_core.py)

The proof target runs `lake env leanchecker --fresh SafeVote` and then the [axiom check](../scripts/check-axioms.lean). That check walks everything each SafeVote declaration depends on and fails unless it rests only on `propext`, `Classical.choice` and `Quot.sound`, the three axioms of Lean's own library. A new `axiom`, a `sorry` or a `native_decide` anywhere beneath a SafeVote declaration stops the build. The [library entry point](../SafeVote.lean) imports the Format 2 checks, private reconciliation, research models and SHA-256 library. Fresh mode replays this dependency graph in an empty kernel environment. Keep new proof modules reachable from that entry point. The pinned Lean 4.36.0 checker's per-module mode intermittently exited with signal 11 during import on macOS arm64. Fresh replay succeeded for both `SafeVote.Reconcile` and the complete library. The cause of the import crash remains undetermined.

In the [integer opening-row check](../SafeVote/Format2/OpenRow.lean), `select_at` binds each selected guardian’s signed row and exact factor vector to its input position. The [compiled examples](../tests/OpenRow.lean) recover text across two chunks, accept nonconsecutive guardians in either order and refuse a changed chunk, wrong stage or invalid share proof. The check receives its final-stage identity, unit, layout and mixed ciphertexts as inputs. Authenticating them against the counted ballots requires the shuffle proof.

A voter can check a receipt against a signed open count with
`safevote verify-open-receipt test PIN CODE`. Supply the tracker, revision
and SVU1 record on standard input. Three results connect the input bytes
to the ballot’s status.

* [Receipt.requestBounded_iff](../SafeVote/Format2/ReceiptExact.lean) shows
  exactly which requests parse. The two pins pass through unchanged. The
  selector occupies 32 tracker bytes and four big-endian revision bytes.
  The revision lies in 1–256. Every remaining byte belongs to the nonempty
  record, within its profile limit.
* [OpenReceipt.check_ok](../SafeVote/Format2/OpenReceipt.lean) shows that
  success requires test mode and a complete verified SVU1 under those pins.
  The report uses the final checkpoint covering the open count.
* [Receipt.signed_outcome](../SafeVote/Format2/Receipt.lean) relates a
  unique tracker and matching revision to a signed admission. Its counted
  status follows membership in the counted set at close. The report omits
  ballot choices and row identifiers. Privacy of the shuffle requires
  separate analysis.

The [intake phase theorems](../SafeVote/Format2/IntakePhase.lean) give exact conditions for a missing lock, a signed voting close, a malformed order and a pass. [`beforeLock_ok`](../SafeVote/Format2/IntakeEvidence.lean) relates the earlier note to the authenticated lock position and both roots. [`gate_ok`](../SafeVote/Format2/IntakeDecision.lean) requires the lock, an open voting phase and a second inside the half-open interval. The [signed rehearsal](spec/14-test-vectors.md#intake-observations) uses a synthetic clock and a known later lock.

The [independent replay](independent-kernel.md) checks all public SafeVote theorem roots and their dependencies with the Rust kernel nanoda. The [exporter](../scripts/export-proofs.lean) also requires named roots, including the HMAC refinement, generator equation, conditional tally results, streaming log roots, the memoized challenge bound and the minimum size of a tally group. The gate tests rejection of an invalid proof and an additional axiom, and detects a truncated export by counting declarations. Separate lemmas for four-byte conversion and the [SHA-256 round](../third_party/lean4-hash/Hash/Sha256/Fast.lean#L230) keep both proofs within the checker’s normal stack limit.

The hash proof ends at a human transcription of FIPS 180-4. `make proofs` replays the nine vendored SHA-256 modules under the project toolchain. The ElectionGuard tests check the [five-guardian parameter hash](protocol-review.md#electionguard--what-the-verifier-can-establish) and compare both context hashes with [independent Python HMAC calculations](../tests/research_vectors.py) for manifests up to 65,536 bytes. Context success identifies consistent data even if the entire input was fabricated. The remote model treats credentials as opaque test handles and assumes authorization, a complete log and its order. An issuer creating extra credentials or a host hiding a final submission lies outside its guarantee. [SHA-256 provenance](../third_party/README.md#sha-256-used-by-the-executable) · [Research models](development.md#research-models)

## Ballot preparation

### Format 2 voter

The [Format 2 assignment reader](../ui/format2-voter/assignment.ts) compares the SHA-256 of the complete file with a code supplied separately by the [test host](../scripts/dev/poll.ts). It decodes the same bytes only after a match. [Reader tests](../tests/test_assignment_code.ts) check that a changed retry key, previous credential or history is rejected before parsing, key import or storage access. The [browser journey](../tests/format2-browser-voter.ts) checks that a mismatch sends no request to the voting service.

This check relies on the browser and the source of the expected code. The local terminal and file share one host. An attacker who controls both can replace the file and its code together. The comparison establishes neither an authenticated delivery channel nor the voter’s identity or eligibility.

The [Format 2 voter](../ui/format2-voter/session.ts) passes each selection to the [shared ballot client](../scripts/dev/ballot.ts). Its private worker receives a fresh 32-byte seed. The browser keeps a temporary copy for the [draft check](#checking-a-sealed-draft). The public worker independently checks recording against the tracker. A recording receipt alone does not establish inclusion in the final count. The [offline checker](../ui/receipt/README.md) needs the signed final record and the trusted election identifiers.

See [offline integer ballots](#offline-integer-ballot) and the [review session](#one-shot-review-session) for the Format 2 proofs.

### Checking a sealed draft

The [challenge comparison](../SafeVote/Format2/DraftCommitment.lean) runs inside the private Wasm worker. It checks the original signing bytes and tracker against a fresh Lean computation. [DraftChallenge.displayed_option](../SafeVote/Format2/DraftChallenge.lean) assumes an authorized presentation, successful resolution of the selected IDs and successful preparation. For an option at a checked position, a match binds the original statement to a part encrypting the corresponding bit with the seed-derived nonce. For a separately supplied part bound to that reference, `fetched_column` derives the encryption or exhibits two different part encodings with the same SHA-256 digest.

The [Quint model](../specs/draft-check.qnt) explores two distinct seed identities, late replies, cancellation and both challenge outcomes. All eight invariants hold in the 613 reachable states. The model records a disclosure as soon as the callback receives the packet. Even an interrupted disclosure requires confirmed retirement of the original review and excludes any signature request for that draft. The [worker tests](../tests/test_draft_challenge.ts) change the statement and tracker separately and verify that the signing path needs a fresh ballot after a check. The [browser test](../tests/format2-browser-voter.ts) takes the voter offline during the challenge and compares the subsequent tracker with the signing request and receipt.

The default browser check runs both workers on the same device. A faulty display or a shared implementation error can affect both runs. The argument concerns the draft the voter checked. The later ballot uses a different seed. [Worker cleanup](../wasm/README.md#private-draft-cleanup) describes the limits of memory clearing.

The [independent checker](spec/independent-challenge.md) uses a second process and its own trusted Wasm copy. The [host test](../tests/test_draft_challenge.ts) verifies that both local reviews ended before the callback ran and that failed retirement suppressed the disclosure. A separate checker can verify a commitment. It relies on the voter retaining the original tracker and on the originating host actually retiring the draft. A recipient can keep the disclosed answer and seed even if delivery reports an error.

### Checking witnessed inclusion on another device

[DeviceInclusion.check_authenticated](../SafeVote/Format2/DeviceInclusion.lean) ties a successful report to a verified admission history under both pins, a matching tracker and revision, an authenticated intake acknowledgement and the locked check limits. The reported checkpoint identifies the witnessed history. Later ballots may change which revision counts.

[FetchBudget.served_iff](../SafeVote/Format2/FetchBudget.lean) characterizes a permitted download. The observed clock must reach the saved high point, remain below the exclusive deadline and leave an unused attempt. The other five required results cover the high point, the exact change in usage, monotonic usage, the limit and continued refusal after expiry or exhaustion. The proof assumes each decision receives the previous state. The [process race and restart tests](../tests/test_device_store.ts) exercise that assumption against SQLite. Clock accuracy, storage continuity and the independent delivery of the pins remain operator responsibilities.

### Shared arithmetic

The [joint power calculation](../SafeVote/Profile/Joint.lean) evaluates two public powers together. `PublicProof.product_eq_joint` proves that it equals the product of separate modular powers. The reducer checks a reciprocal estimate and falls back to the ordinary remainder when necessary. `subgroupPower_eq` proves that the fixed chain computes the q-th power. In [PublicProof.lean](../SafeVote/Profile/PublicProof.lean), `product_eq_selected` and `publicMember_eq_selected` justify the portable comparison build’s substitutions for public proof responses and membership checks. These equalities give no constant-time guarantee.

The [public browser build](shared-core.md#public-response-products-in-the-browser) selects a four-argument function at the link boundary. `publicProduct_eq_joint` relates its Lean definition to the joint calculation. For bases below the group prime and exponents below 2²⁵⁶, [JointWords](../SafeVote/Profile/JointWords.lean) proves the digit extraction, table index, zero skip and 128-window scan give the same result. In the same module, `GenericField32.table_slot` covers the 15 initialized Montgomery table entries and `GenericField32.public_product` covers the 128 descending windows and final conversion to 128 output words. These results assume the numerical contracts for conversion into the field, one, squaring, multiplication and conversion out of the field. Applying the results to the binary still requires checking the C buffer accesses, allocation failures, context lifetime and compiler. The [edge tests](../wasm/test-hacl.c) compare the compiled result to ordinary Lean and check which route executed.

[`PublicProof.splitPower_eq`](../SafeVote/Profile/Joint.lean) relates the subgroup computation to the three shifted powers used in a four-way comb. [`Comb.evaluate_eq`](../SafeVote/Profile/Comb.lean) proves that two prepared tables and 64 rounds give the original power product, with a fallback for larger exponents. [`CombLimit.check_eq`](../SafeVote/Format2/CombLimit.lean) preserves the result of the public limit check, including its response guards, challenge and commitment order. [Arithmetic tests](../tests/PublicProof.lean) exercise the compiled calculations.

[FixedWords](../SafeVote/Profile/FixedWords.lean) models how the adapter converts integers to and from little-endian words. `context_guards` proves the fixed modulus is odd and has 4096 bits. The 32-bit adapter has two exponent buffers, each with its own numerical contract.

- **Scalar powers.** For any reduced base and exponent below 2²⁵⁶, `power_eq` and `assemble_power` prove that the eight-word exponent path returns the exact words and value of Lean’s group power under `PowerContract`. `power_guards` covers zero through `q`, including the subgroup check.
- **Readiness base.** [ReadyBase.candidate](../SafeVote/Format2/ReadyBase.lean) raises a reduced public hash to `(p − 1) / q`. This is the only exponent the adapter accepts on its wider path. `cofactor_wide` and `cofactor_fits` prove that it reaches the wide branch and fits 128 words. Under `WideExponentContract`, `cofactor_power_eq` and `assemble_cofactor_power` prove the exact words and value for every reduced base.

The private draft can supply the exponent as 32 big-endian bytes.
[`ScalarWords.word_at`](../SafeVote/Profile/ScalarWords.lean) proves that
bytes `4i` through `4i + 3` form word `7 − i` for each of the eight words.
`words_eq` proves that the entire buffer equals the conversion of the
scalar’s numerical value. Under the same `PowerContract`, `assemble_power`
recovers Lean’s group power for every reduced base and canonical scalar.

The draft uses a product of two powers for the second ciphertext
component and for each of the two group elements in every proof branch.
[`ScalarProduct.product_fits`](../SafeVote/Profile/ScalarProduct.lean)
proves that the full product of two residues below `p` fits in 256
32-bit words. For reduced bases and canonical scalars, including zero,
`product_eq` proves the exact 128 output words and `assemble_product`
proves their value is `(a^x × b^y) mod p`. These results assume
`PowerContract`, `MulContract` and `ReduceContract` for the three
arithmetic operations in the [browser adapter](shared-core.md#private-draft-powers).

The separate native 64-bit model `Wide.bridge` proves the same conversion as twice as many 32-bit words. `Wide.assemble_power` proves scalar reconstruction under its own numerical contract.

The installed browser modules use the [32-bit HACL* adapter](shared-core.md#fixed-width-powers). `make wasm-test` exercises those modules. `make wasm-hacl` compares them with portable Lean on signed drafts and public records. The proofs assume the arithmetic contracts and leave the compiled adapter, memory handling and timing outside their scope.

The [fixed-base experiment](../SafeVote/Profile/FixedBase.lean) proves `powers_correct` for every natural exponent. The [test](../tests/FixedBase.lean) compares the results with ordinary powers. Timing, compiler behavior and platform arithmetic remain separate obligations.

## Group and suite proofs

The [suite](../SafeVote/Profile/Suite.lean) specifies the group operations, encodings and laws used by the proof checks. The [4096-bit instance](../SafeVote/Profile/Int4096.lean) proves these laws for the group used in Format 2. The table lists the mathematical guarantees that the [ballot proofs](#integer-contest-proofs) and [tally proofs](#signed-integer-tallies) build on.

| Lean declaration | Scope |
| --- | --- |
| `Profile.Lucas.prime`, `Profile.Lucas.generates`, `Profile.Lucas.fermat`, `Profile.Lucas.inverse` | Lucas's theorem, for any numbers n and a. `Lucas n a` says that the (n − 1)-th power of a is one modulo n and that its ((n − 1)/r)-th power is not one for every prime r dividing n − 1. Then n is prime, every nonzero residue of n is a power of a, the (n − 1)-th power of every nonzero residue is one, and its (n − 2)-th power is its inverse. `Prime n` says that n is at least two and divisible only by one and itself. |
| `Profile.Pratt.check_sound`, `Profile.Pratt.check_prime` | `Pratt.check` checks a Pratt certificate and Lean's kernel can run it. A line names a number, a witness and the prime factors of the number minus one with their exponents. Each factor other than two needs a line of its own further down. Every number in an accepted certificate has a witness that passes Lucas's test, so it is prime. |
| `Profile.qCertificate_ok`, `Profile.q_value`, `Profile.q_prime` | q is 2^256 − 189 and it is prime. The kernel runs `Pratt.check` on a certificate of 43 lines, one for each odd prime the proof uses. The certificate was found by factoring outside Lean, and the [certificate script](../scripts/pratt-certificate.py) finds it again with the Python standard library. It is data that the kernel checks, so neither the script nor any other search is trusted. |
| `Profile.q_inverse`, `Profile.q_inverse_of_mod_ne_zero`, `Profile.q_dvd_mul` | `Nat.powMod x (q - 2) q` inverts every nonzero residue x of q, and every x that q does not divide. If q divides a product it divides one of the factors. |
| `Profile.num_limbBytes` | The number `num` reads from the bytes of 32-bit limbs is the value of the limbs. The kernel computes with p and g in that form, in one pass over the limbs. |
| `Profile.one_lt_p`, `Profile.p_fits`, `Profile.q_large`, `Profile.q_fits`, `Profile.g_lt_p`, `Profile.g_ne_one`, `Profile.g_order`, `Profile.g_member` | p exceeds 1 and is below 256^512. q lies strictly between 2^32 and 2^256. g lies strictly between 1 and p, its q-th power is one modulo p, and it passes `member`. The kernel computes the facts about p and g in one evaluation on the 4096-bit numbers. p is not proven prime. |
| `Profile.power_eq_one_iff`, `Profile.power_eq_power_iff`, `Profile.power_injective`, `Profile.member_power_eq_power_iff` | An element whose q-th power is one modulo p, and which is not one modulo p, has order exactly q. Two of its powers are equal exactly when the exponents agree modulo q, so exponents below q are determined by the power. This covers every number other than one that passes `member`. p is not assumed prime. |
| `Profile.g_log`, `Profile.g_power_eq_iff` | Exponents of g below q are determined by the power. Two powers of g are equal exactly when the exponents agree modulo q. |
| `Profile.power_add`, `Profile.power_power`, `Profile.power_order` | Powers modulo p add and multiply their exponents. An element whose q-th power is one only sees exponents modulo q. |
| `Profile.fixed_injective`, `Profile.point_injective`, `Profile.point_pair_injective` | The fixed-width encoding determines a number that fits the width. `point` therefore determines a residue modulo p, and two concatenated points determine both residues. |
| `Profile.join_size`, `Profile.join_injective` | Fields of one width, joined, take that width times their number. Two lists of equally many fields of one width that join to the same bytes are the same list. |
| `Profile.Suite`, `Profile.Suite.Laws` | A suite is what the proofs use of a group of prime order. `Suite` holds the operations: the order q, the elements one, g and the inverse of g, `mul`, `power`, the test `member`, an encoding of elements in `eltBytes` bytes, the width `scalarBytes` of an encoded exponent, and `challenge`, which takes the bytes a proof hashes to a number. `Laws` is the list of facts the theorems use. q exceeds 1, fits `scalarBytes` bytes, and `Nat.powMod x (q - 2) q` inverts every nonzero x below q. Members are closed under `mul` and `power`. On members `mul` is associative and commutative with unit one, `power` counts multiplications and the q-th power is one. g is a member other than one and its inverse is a member. The encoding has its width and determines a member. A challenge is below q. No law speaks of an element that fails `member`, and no law fixes the size of q or a width. |
| `Profile.Suite.Laws.power_add`, `Profile.Suite.Laws.power_power`, `Profile.Suite.Laws.power_order`, `Profile.Suite.Laws.power_injective`, `Profile.Suite.Laws.power_eq_power_iff`, `Profile.Suite.Laws.g_log` | The exponent laws in any suite with these laws. Powers of a member add and multiply their exponents and see them only modulo q. A member other than one has order exactly q, so two of its powers are equal exactly when the exponents agree modulo q. Exponents of g below q are determined by the power. |
| `Profile.Suite.Laws.lifted_times`, `Profile.Suite.Laws.product_lifted`, `Profile.Suite.Laws.lifted_number`, `Profile.Suite.Laws.encrypts_unique`, `Profile.Suite.Laws.not_both`, `Profile.Suite.Laws.ones_parts` | Lifted ElGamal in any suite, for a key that is a member. Encryptions under one key multiply to the encryption of the sum. A ciphertext encrypts at most one number below q. For encryptions of numbers that are at most one, the sum of the numbers is the number of ciphertexts that encrypt one. |
| `Profile.Suite.Laws.chaum_pedersen_extract`, `Profile.Suite.Laws.chaum_pedersen_sound`, `Profile.Suite.Laws.chaum_pedersen_unique`, `Profile.Suite.Laws.chaum_pedersen_forced`, `Profile.Suite.Laws.schnorr_extract`, `Profile.Suite.Laws.schnorr_sound`, `Profile.Suite.Laws.schnorr_unique` | Special soundness and the unique-challenge form of the Chaum-Pedersen and Schnorr checks in any suite. The four elements of the statement are members and both answers are below q. `forcedChallenge` is defined from the statement and the commitment bytes without any hash. |
| `Profile.Suite.Laws.honest_commitments`, `Profile.Suite.Laws.encrypts_zero_iff`, `Profile.Suite.Laws.encrypts_succ_iff`, `Profile.Suite.Laws.encrypts_one_iff` | The answer an honest prover computes recomputes to the commitments it made. A ciphertext encrypts zero exactly when one exponent takes g to its first component and the key to its second. Dividing the second component by g lowers the encrypted number by one. |
| `Profile.Suite.Laws.encode_pair_injective`, `Profile.Suite.Laws.cipherBytes_injective`, `Profile.Suite.Laws.commitments_size` | Two encoded members in a row determine both members, the bytes of a ciphertext in the group determine it, and commitment bytes have twice the width of an element. |
| `Profile.Interpolation.moments`, `Profile.Interpolation.interpolation` | Interpolation at zero in any commutative ring, proven once. Take different points and, for every two of them, an inverse of their difference. The weight of a point is the product over the other points of that point times the inverse of the difference. The weights sum to one, weighted by a power of the points that is positive and below their number they sum to zero, and the weighted values of a polynomial with at most as many coefficients as there are points sum to its constant coefficient. The proof is an induction on the number of points and uses no division and no determinant. |
| `Profile.lagrange`, `Profile.lagrange_sums`, `Profile.lagrange_interpolation`, `Profile.lagrange_pair`, `Profile.ratio_line` | The same for natural numbers modulo q, as a verifier computes it. `lagrange q quorum i` is the Lagrange coefficient at zero of the index i among the indices of the quorum, with every division done by `Nat.powMod x (q - 2) q`. If that inverts every nonzero x below q, the identities hold modulo q for any list of different indices below q. The proof reads the numbers in `Fin q`. For two indices, [`ratio_line`](../SafeVote/Profile/Interpolation.lean) recovers the value at zero from the two weighted evaluations of a line. |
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
| `Profile.Cipher.times_comm`, `Profile.Cipher.times_assoc`, [`Profile.Columns.combine_perm`](../SafeVote/Profile/Columns.lean) | `Cipher.times` is commutative and associative, so the product of a list of vote vectors does not depend on their order. |
| [`Profile.member_iff`](../SafeVote/Profile/Parameters.lean) | Membership requires a residue strictly between zero and p whose q-th power is one. |

The kernel checks a Pratt certificate for the primality of q. The search for that certificate runs outside Lean. [The parameter proofs](../SafeVote/Profile/Parameters.lean) establish the bounds on p, q and g and the order of g using kernel computation. They leave the primality of p and the claim that every accepted member is a power of g unproved.

Special soundness extracts a witness from suitable pairs of transcripts. A forced-challenge theorem identifies a particular hash outcome needed for a false statement to pass. Neither establishes the probability of that outcome for a real hash function. Cryptographic secrecy, endpoint integrity and the completeness of the submitted election record also require separate evidence.

### Checking signed records across implementations

`make wasm-test` runs 300 [signed tally cases](../tests/fuzz_format2.ts) in Node. Native Lean and Wasm must return byte-identical ballot reports or refusal codes. The [corpus](../tests/fuzz-format2/corpus.ts) supplies signed controls. The test checks each accepted report against expected ballot dispositions, contest totals, group membership and roots computed from the original entries. [Receipt tests](../tests/format2-receipt-cases.ts) derive trackers separately from signed headers and exercise the offline session with native Lean. [Fresh elections](../tests/fuzz/README.md#fresh-elections) compare the count with known plaintext choices. These independent expectations matter because both builds share the protocol logic.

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

### Fixed-width integer scalars

The integer draft stores encryption nonces, proof blinders, candidate
pairs and transcript challenges as [`Scalar256`](../SafeVote/Profile/Scalar256.lean)
values. Each scalar’s only data field holds 32 big-endian bytes. Lean proves the width and the bound below `q`. The
function `val` decodes the bytes when a caller needs a natural number.
`ofNat_val` proves the round trip for inputs below `q`. The zero test ORs
all 32 bytes together. `isZero_iff` proves it detects exactly zero, and
`select_val` proves that a one-bit mask selects the first scalar for one
and the second for zero.

[`selectEq_eq`](../SafeVote/Profile/ScalarSelect.lean) proves that comparing
two 64-bit indices and masking all 32 bytes gives exactly the first scalar
when the indices match and the second otherwise. [Tests](../tests/ScalarSelect.lean)
compare the complete encodings at every differing bit position, unsigned
boundaries and seeded inputs.

Since `q = 2²⁵⁶ − 189`, adding 189 to a 32-byte SHA-256 digest carries out
of the top byte exactly when the digest is at least `q`. A mask selects
the adjusted or original bytes. [`Reduce256.reduce_correct` and
`reduce_size`](../SafeVote/Profile/Reduce256.lean) prove the remainder and
width. Other input widths give an empty result. `Scalar256.fromDigest`
requires the correct width and keeps the reduced bytes. [Reduction tests](../tests/Reduce256.lean)
cover all 189 overflow values and every carry length.

For any two such scalars, the following theorems give the numerical value
of the resulting 32 bytes. Here `x` and `y` denote the two input values.

| Operation | Implementation | Proven value |
| --- | --- | --- |
| [`add_val`](../SafeVote/Profile/ScalarAdd.lean) | Add the inputs byte by byte, then add 189 to the low 32 bytes. A carry from either pass selects the corrected bytes. | `(x + y) % q` |
| [`sub_val`](../SafeVote/Profile/ScalarSub.lean) | Subtract byte by byte. In a second pass, subtract 189 if the first pass borrowed and zero otherwise. | `(x + q − y) % q` |
| [`mul_val`](../SafeVote/Profile/ScalarMul.lean) | Scan all 256 bits of `y`, including leading zeroes. Each round doubles the accumulator and adds a masked choice of `x` or zero. | `(x × y) % q` |

[`mul_schedule` and `mul_prefix`](../SafeVote/Profile/ScalarSchedule.lean)
unfold the same multiplier used in the proof response. It processes 256
bits from most to least significant. Each step doubles the accumulator,
selects the multiplicand or zero with a mask and adds the selection.
After any prefix the accumulator is the multiplicand times the integer
represented by that prefix, reduced modulo `q`. Processing the remaining
bits gives exactly the original multiplier’s result.

[Scalar tests](../tests/Scalar256.lean) compare the complete encodings,
values and zero tests with natural-number calculations across carry and
borrow boundaries, seeded pairs and selected products. The theorems establish
arithmetic correctness. Fixed loop counts alone do not establish constant-time
execution or erasure of intermediate values.

### Derivation and aggregation

`Nonce.derive_eq_reference` proves that the value of each draw is the full
big-endian hash modulo the suite order. P-384 still uses SHA-512 and
natural-number reduction. `Nonce.prepare_eq_reference` covers the refusal
of zero encryption randomness and zero honest proof blinders. Simulated
responses may be zero. `Nonce.prepare_iff` characterizes every successful
draw. [Vectors](../tests/Format2Nonce.lean) test both suites.

[ContestRandomness.prepare](../SafeVote/Format2/ContestRandomness.lean)
checks the number of columns and scalar derivations against caller budgets.
Both suites derive a challenge and response for every public branch,
including the honest position. For a column bounded by `B`, the encryption
nonce, blinder and `B + 1` pairs cost `4 + 2B` derivations. A required limit
proof reuses the aggregate nonce and adds `3 + 2L` derivations for limit `L`.
It rejects text ciphertexts pending a slot map. The payload floor can rule
out impossible sizes but cannot certify the final encoded length.

For both suites, `prepare_labels` identifies the derived blinder and
the ordered candidate pairs from each successful preparation. The
[response proofs](../SafeVote/Format2/ResponseBinding.lean) follow those
labels into the integer prover. Each simulated branch keeps its own
challenge and response at its original index. At the selected index,
the prover replaces the candidate with its computed challenge and the
blinder minus the product of challenge and nonce, modulo `q`. Changing
just that discarded candidate leaves the result unchanged. The
`selection_responses` and `limit_responses` theorems also identify the
accumulator after every prefix of the 256 nonce bits. For a successful integer seal,
[`sealPart_response_wire`](../SafeVote/Format2/ResponseWire.lean) follows
the responses into the encoded ballot part. The public reader recovers the
same ordered responses and optional limit proof from those bytes and their
digest. This round trip requires no assumption that hashes are injective.

[`finish_part_bindings` and `Position.submitted_response`](../SafeVote/Format2/SubmittedResponse.lean)
extend the result to the signed candidate. Given a successful preparation,
consumption of that review and successful completion, the signed header
references each returned part by contest and digest in order. For an option
in the authenticated presentation, its column encrypts the requested bit
and decodes to the corresponding labeled responses. The verifier accepts
that part.

[`Position.witnessed_response`](../SafeVote/Format2/WitnessedResponse.lean)
follows the same bit and proof responses through a successful recording.
Given the completed entry and body as typed submission inputs, a fresh
replay of the returned history under both pins recovers the signed header,
tracker and ballot body. The receipt position counts every log entry,
including amendments. The body index counts earlier ballots only. The
original root remains the root of the prefix.

The [submission reader](../SafeVote/Format2/SubmissionReadback.lean)
recovers that entry and body from the private worker’s successful SVB1
reply. Given the routed reply alone, `SubmissionWire.routed_readback`
recovers the canonical entry, exact body and supplied signature bound to
the refreshed election code. [`DraftSession.finish_rechecked`](../SafeVote/Format2/DraftSession.lean)
recovers the checked refresh, authorization and consumed review. These
facts concern the worker output. Display and delivery require separate checks.

[`Position.recorded_response`](../SafeVote/Format2/RecordedResponse.lean)
takes the exact reply as the submission inside a successful test-mode
recording command. It identifies the JSON tracker, position, root, revision,
window report and encoded history. Replaying those history bytes recovers
the option’s encrypted bit, proof responses and receipt.

[Review continuity](../SafeVote/Format2/ReviewContinuity.lean) adds the
link back to the log the voter reviewed. For immediate submission the
recorder must use the same history as the worker’s final refresh. For a
retry the checked saved position and root must match the review and the
pending check must classify the ballot as exact. The latter case allows
later entries. In each case the result gives the original sequence of log
entries followed by this ballot, or exhibits a SHA-256 collision in the
two Merkle computations. This says nothing about equality of earlier
attachments. The proofs assume delivery of the stated bytes. Durability,
eventual selection for counting, randomness and compiled timing need
separate evidence.

The integer suite adds the column nonces with `Scalar256.add`, starting
from zero and keeping every partial sum in 32 bytes. Intermediate sums
may be zero. The final sum must be nonzero even without a limit proof.
`aggregate_eq_reference` proves agreement with summing the natural numbers,
reducing once and refusing zero in either suite. `aggregate_ok` gives the
value and positivity of each accepted sum. These proofs leave seed
generation, context authentication and side channels outside their scope.

`Draw.prover_ready` establishes the range prover's input conditions for a
group of the same order. `Draw.prover_accepted` additionally assumes the
group laws and a member key. It uses the algebraic prover's existing
challenge. The [integer proof layer](#integer-contest-proofs) supplies the draft transcript.
Authentication of the style and a proof about the complete serialized ballot
remain separate obligations.
[Tests](../tests/ContestRandomness.lean) exercise both suites' draws,
aggregate cancellation and the integer prover.

## Format 2 encoding

The [Format 2 encoding](spec/02-encoding.md) is deterministic CBOR in four major types: unsigned integers, byte strings, text strings and arrays. [The codec](../SafeVote/Cbor.lean) is an encoder and a decoder over bytes, and the decoder takes its limits on nesting depth and size as arguments. [Typed codecs](../SafeVote/Cbor/Codec.lean) read the decoded data against a schema. The [theorems](../SafeVote/Cbor/Theorems.lean) are these.

| Lean declaration | Scope |
| --- | --- |
| `Cbor.decode_ok`, `Cbor.decode_iff` | Accepted bytes are the encoding of the value returned. The value nests no deeper than the depth limit and the bytes are no longer than the size limit. For a size limit below 2^64 the converse holds, so `decode` accepts exactly the encodings of the values within the limits. |
| `Cbor.decode_encode`, `Cbor.encode_of_decode` | Round trip and uniqueness. Decoding the encoding of a value within the limits returns that value. Bytes that decode to a value are the encoding of that value, so no other bytes decode to it. |
| `Cbor.encode_injective`, `Cbor.decode_agree` | Two values with one encoding, shorter than 2^64 bytes, are the same value. Two decoders that accept the same bytes, each under limits of its own, read the same value. A digest of accepted bytes therefore names one value. |
| `Cbor.decodeFrom_ok`, `Cbor.decodeFrom_iff`, `Cbor.decodePrefix_ok`, `Cbor.decodePrefix_iff` | Reading one item at a position, or from the front of a longer input, consumes exactly the encoding of the value returned. What `decodePrefix` returns as the rest is what follows that encoding. It accepts exactly an encoding within the limits followed by anything. |
| `Cbor.encode_append_inj`, `Cbor.encodeAll_injective` | No encoding is the start of another. Rows written one after another can be cut apart in one way only. |
| `Cbor.Refusal.code_injective` | The sixteen refusals have sixteen different names. |
| [`Cbor.decode_size_iff`](../SafeVote/Cbor/Refusal.lean) | For any input and limits, the whole-item decoder reports `encoding.size` exactly when the bytes exceed the budget. This includes malformed items and nested arrays. |
| [`Cbor.decode_uint_refusal_iff`](../SafeVote/Cbor/Refusal.lean) | For empty input or an unsigned integer leading byte, characterizes the exact refusal of the whole-item decoder under arbitrary limits and suffixes. The input size limit takes precedence. For an extended integer, truncation precedes the shortest-form check, which precedes trailing data. |
| `Cbor.Codec.decode_encode`, `Cbor.Codec.encode_of_decode`, `Cbor.Codec.encode_injective`, `Cbor.Codec.decode_agree`, `Cbor.Codec.decodePrefix_ok`, `Cbor.Codec.decodePrefix_encode` | The same statements for every typed codec. A `Codec` is a writer and a reader with the proofs that each undoes the other. Every combinator builds the proofs of the whole from those of its parts: integers in a range, booleans, byte strings of a fixed or bounded length, text, tokens, enumerations, lists, optional values, records, tagged field choices and rows. |
| `Cbor.Example.Definition.codec`, `Cbor.Example.BallotHeader.codec`, `Cbor.Example.Credential.codec`, `Cbor.Example.Row.codec` | [Three structures](../SafeVote/Cbor/Examples.lean) in the shape of the [draft schema](spec/schema.cddl) and a row that is one of them, written with the combinators alone. Their laws come with their definitions. |

These are statements about the definitions the executable runs. A text string is a Lean `String`, which by its type is the UTF-8 encoding of a list of Unicode scalar values, so the theorems say which bytes are accepted as text. The hypothesis that a size is below 2^64 stands wherever it is used. A head cannot carry a longer length. There is no theorem about the notation that `safevote-diagnostics cbor` prints. For other major types, nested items and prefix decoding, the [refusal order](../examples/sv2/encoding/README.md#the-refusals) is covered by vectors, tests and fuzzing. Exact refusal proofs for these cases are open.

[`Fields.choice`](../SafeVote/Cbor/Codec.lean) reads a token followed by the fields of the selected case in the same array. Joining alternatives requires a proof that their tag sets are disjoint. A malformed payload cannot fall through to a different case. The [examples](../tests/CborRows.lean) exercise this construction without assigning protocol meaning to the tags.

[Consecutive rows](../SafeVote/Cbor/Rows.lean) use `decodeRows`. The remaining input strictly shrinks at each step. `decodeRows_ok` says a success consumes exactly the encodings of all returned rows and every row meets both limits. `decodeRows_iff` gives the converse for size limits below 2⁶⁴. `decodeRows_agree` gives the same array for two successful readers with different budgets when the input is shorter than 2⁶⁴ bytes. The [tests](../tests/CborRows.lean) check failures after a valid prefix. The caller bounds the entire buffer and decides which schemas are allowed.

A [temporary Wasm module](../wasm/BrowserCbor.lean) runs the native Lean line reader in both offline browsers. [The test](../wasm/test-cbor.ts) checks every response against the recorded vectors. This test adapter is separate from the voter build.

[The test-only TypeScript codec](../tests/reference/cbor.ts) has the same data model, limits and refusal codes and no proof. [The test](../tests/test_cbor.ts) puts the same bytes under the same limits to it and to the Lean executable and requires one answer from both: the same value in the same notation, or the same refusal code. It does so for the 478 [vectors](../examples/sv2/encoding/README.md), which include every example of RFC 8949 Appendix A and Appendix F.1, and for every first byte before a choice of bytes that follow, every boundary of an argument in every form, every Unicode scalar value and 704,387 byte sequences as text. On those the host's strict UTF-8 decoder gives a third opinion. Whatever is accepted must also be what the encoder writes for the value read. [The fuzzer](../tests/fuzz_cbor.ts) does the same for seeded values, rows and edited encodings under limits drawn around the point where refusal begins. `make test` runs 20,000 of them and `make fuzz` runs 500,000. Agreement on these inputs is evidence about the TypeScript codec and no proof of it.

The general typed codec library is in Lean. The test writes 82 rows in the shape of the example structures with the TypeScript encoder and requires the Lean codec to read each back as it was written, and 20 rows that break one rule each to be refused under that rule's code.

[SuiteSpec.read_iff](../SafeVote/Format2/Suite.lean) characterizes successful decoding of the draft’s eight-field suite descriptor. For a size budget below 2⁶⁴ bytes the input must equal the canonical bytes of the registered suite selected by the external identifier and fit both reader limits. The integer and curve encodings are disjoint. [Known answers and mutations](../tests/Format2Suite.lean) cover both registered suites, including altered parameters and a reserved identifier. The caller must authenticate the identifier. The [P-384 ballot verifier](#p-384-contest-proofs) uses a separate point decoder. Hash-to-group still needs a domain tag.

The [log-entry codec](../SafeVote/Format2/LogEntry.lean) checks the six fields from [§2.4](spec/02-encoding.md#24-rows). Its `decode_encode` theorem covers entries within both limits when the reader’s size limit is below 2^64. `decode_ok` recovers the exact accepted bytes. `leaf_of_decode` and `leaf_fixes_entry` relate those bytes to the leaf hash. Given a log of the claimed size and root, `inclusion` places the canonical entry at the verified index or identifies a collision among the inputs to the tree and proof. This statement assumes neither an authenticated root nor a valid row body. Establishing both remains part of record verification.

[The entry tests](../tests/test_entry.ts) compare the Lean result with Node’s SHA-256. They cover the two-byte bundle length boundary, the full unsigned version range at its endpoints, and a changed public field under an existing proof. Schema diagnostics are internal to the codecs. The log-entry reader reports `encoding.shape` for a wrong field type, length or range.

No reader checks that text is normalised, which the draft leaves to the producer. U+007F passes the rule against control characters as the draft words it.

### Binding a public-tag ballot header

Given a supported version and a 32-byte election code, [the Lean reader](../SafeVote/Format2/BallotHeader.lean) checks a critical ballot-header entry and the supplied body. `BallotHeader.bind_ok` gives the type, version and critical flag, the size bound, exact encoded body, its SHA-256 digest, the tracker computed from the six signed fields and the projection of handle, credential id, state and revision. `bind_unique` says two headers accepted for the same entry and context agree or give a SHA-256 collision on the two bodies.

The [cross-check](../tests/test_header.ts) uses a hand-encoded signing input, Node’s SHA-256 and the Lean executable. Changing the signature alone preserves the tracker. The original entry then fails the body digest check, and an entry with the new digest fails the original inclusion proof. Signature bytes are opaque here. Credential validation, authentication of the election code, admissibility, contest order and proof checks are separate steps.

For test vectors, `safevote-diagnostics ballot-header` reads one request per line. Write the expected version in decimal, then the election code, entry and body in lowercase hex, separated by spaces. A dash denotes empty bytes. The reply is `accept <tracker>`, `refuse <code>` or `fault invalid-line`. An acceptance describes the binding alone.

### Binding the contest parts

Given an independently checked effective style with unique contest identifiers, [BallotPart.checkStyle_ok](../SafeVote/Format2/BallotPart.lean) proves the header names exactly that style and those contests in order, with no duplicates. For each part, `bind_ok` proves the size bound, matching SHA-256, exact canonical encoding and success of the structural check. `inspect_ok` ties the decoded contest name and both column and proof counts to the supplied shape. [Synthetic tests](../tests/Parts.lean) also exercise selection and limit branch counts, ranked contests, write-in slots, substituted bodies and missing parts. After the size and digest checks, a preflight counts pending CBOR items before allocating the value tree. It allows the shape's node count plus 32 for malformed examples. The ordinary decoder still checks canonical encoding and structure. A dense array can therefore exhaust this local budget below the byte cap. This structural layer leaves the byte strings opaque.

### P-384 group laws

[CurveProof.P384.laws](../proofs/p384/CurveProof.lean) establishes
`SafeVote.Profile.P384.suite.Laws` for the verifier's own operations.
The [proof package](../proofs/p384/README.md) imports SafeVote and Mathlib.
It checks primality of the field modulus and subgroup order, identifies
canonical points with Mathlib's affine points, verifies the projective
addition and scalar loop, and proves injectivity of compressed encodings
on members. `member_from` identifies the accepted points by order
multiplication. No assumption about the whole curve's cardinality is needed.

The theorem covers `Curve.combination 0 n P` used by the suite. The
two-scalar signature verification procedure and optimized joint proof
arithmetic require their own arguments.

### P-384 public ceremony

[CurveCeremony.replay_ok](../SafeVote/Format2/CurveCeremony.lean) ties a successful
draft replay to the bounded prefix of the supplied log, the exact body count,
the ordered commitment, share and final checks, and both transcript hashes.
[CurveKeys.Derived.canonical_matrix and share_at](../SafeVote/Format2/CurveKeys.lean)
show that the decoded coefficients re-encode to the signed bytes and that
share slot `j` uses guardian index `j + 1`. These statements concern the
implemented point operations. The [group proof](#p-384-group-laws) connects those operations to Mathlib. The [two signed histories](spec/signed-row-coverage.md#two-witnessed-histories)
exercise the resulting keys through the final sum.

### P-384 sum checks

For one unamended contest and one reporting group, [CurveSum.Checked.ballots](../SafeVote/Format2/CurveSum.lean)
proves the signed turnout equals the number of selected ballots supplied.
The verifier checks each part against its header and aggregates the
columns in definition order. [CurveShares.Checked.column](../SafeVote/Format2/CurveShares.lean)
binds each total to its aggregate ciphertext and the factors in that
column of the signed guardian rows. `CurveShares.input_int` shows that
the generic share transcript specializes to the integer verifier's bytes.

The [connected test](spec/draft-choice-evidence.md#paired-sum-counts)
supplies the selection from the authenticated voter roll and signed
closes. It checks the witnessed log, roster and quorum, then runs the
threshold equations on both suites. The theorems above assume those
caller inputs. They do not establish the full election protocol.

### P-384 contest proofs

[P384.decode_ok](../SafeVote/Profile/P384.lean) establishes that each accepted point passes the membership check and encodes back to the exact 49 input bytes. The suite uses affine points with a single representation for infinity. Finite points must satisfy the curve equation and the order check.

[CurveParts.verify_bound](../SafeVote/Format2/CurveParts.lean) ties success to the supplied digest, canonical bytes, contest shape, nonidentity public key and successful proof checks. The caller authenticates the shape, ballot digest, part digest and joint key. Both suite verifiers call `BallotPart.bind` before the shared `checkBoundPart` traversal. The traversal relies on that step for the contest identifier, list lengths and presence of the aggregate proof.

The [six shape tests](spec/ballot-proof-coverage.md) exercise the selection and aggregate equations with 48-byte scalars and SHA-512. [CURVE-04](open-work.md#curve-04) supplies the group laws in a separate proof build. [RULE-02](open-work.md#rule-02) covers admission and a complete signed election.

The [P-384 rehearsal](../tests/CurveReview.lean) prepares binary contests with [CurveSeal](../SafeVote/Format2/CurveSeal.lean). `proof_exists` establishes that a prepared draw has a proof. `CurveProof.P384.laws` supplies the group-law argument of `proof_accepted` and `limit_accepted`. `sealPart_prepared` binds each successful preparation to a bounded encoding. After baseline public verification, `checkSelections_of_seal` proves that reviewing this output with its original inputs succeeds. In the other direction, `checkSelections_columns` ties successful review to the exact ordered ciphertexts regenerated for the requested marks. These last two properties are independent of the group-law proof.

[CurveJoint](../SafeVote/Format2/CurveJoint.lean) combines two public scalar multiplications in each commitment. `check_eq_of_coordinates` proves the same challenge verdict as the baseline given equality of each reconstructed point. General point equality remains a proof obligation. [Known-answer and refusal tests](../tests/CurveSeal.lean) compare both paths and check binary sealing against OpenSSL. The variable-time preparation is for research with synthetic inputs. [CURVE-03](open-work.md#curve-03) tracks the separate secret-arithmetic review.

### Integer contest proofs

[ContestProof.verifyPortable_eq](../SafeVote/Format2/ContestProof.lean)
proves that the portable comparison verifier returns exactly the original result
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
- [`Scalar256.ofMark_val`](../SafeVote/Profile/ScalarMark.lean) proves that
  encoding a mark below 2⁶⁴ as 24 zero bytes followed by two big-endian
  32-bit words preserves its value. Each prepared draw proves that the
  mark fits this encoding.
  [`Scalar256.powerProduct_eq`](../SafeVote/Profile/ScalarPower.lean)
  expands the Lean definition of the second component into its two powers
  and modular product. `liftedDraw_eq` proves equality with the suite’s
  lifted encryption of the same mark with the same nonce.
- [`SimulationScan.simulated_eq`](../SafeVote/Format2/SimulationScan.lean)
  proves that removing the candidate at the mark leaves exactly the
  reference prover’s simulation labels in order. This removal is for
  comparison only. The draft scans the full list twice. `scan_eq` proves
  that masking each pair replaces exactly the marked position.
- [`proveFixed`](../SafeVote/Format2/ProofAssembly.lean) first substitutes
  `(0, witness)`. This gives the honest commitment and contributes zero
  to the challenge sum. `Scope.fixedChallenge_val` proves that reducing
  the SHA-256 digest directly into a scalar gives the existing transcript
  challenge. Subtracting the sum modulo `q` gives `c`. The second scan
  substitutes `(c, (witness − c × nonce) mod q)` into the original list.
  Only then are the completed pairs decoded into `Profile.Response` values.
- `proveFixed_eq_reference` establishes the ordered result for matching
  challenges and a lifted ciphertext. `prove_eq_reference` applies it to
  every prepared integer draw and the draft challenge, giving exactly
  the response list returned by `int4096.limitProveWith`. [Tests](../tests/ContestProof.lean)
  compare every honest position in sample selection and aggregate proofs,
  including challenge sums that exercise carry and modular borrow.
- `prove_accepted` uses that equality and the member-key hypothesis to
  prove acceptance under the draft challenge. `ContestRandomness.prepare_fields`
  preserves the supplied mark order. `prepare_product` connects the summed
  randomness to the product of the ciphertexts. `limit_accepted` proves
  acceptance against that product.
- `sealPart_proofs` identifies the response arrays in the exact encoded
  output of a successful seal. The preparer computes each column ciphertext
  once and uses it for both the proof transcript and the encoded ballot.
  There is one response array per column in order.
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
  of 16,640 derivations, a nonidentity member key, valid marks and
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
self-check. For a prepared draft under that cap, `prepared_attachment_bounded`
proves that attaching 1 to 65,536 bytes preserves the exact signing input and
the accepted contest parts. The fixed-width `prepared_attachment` corollary
covers 3,405-byte hybrid signatures. The credential verifier authenticates
the attached bytes at completion. [Attachment proofs](../SafeVote/Format2/PrepareComplete.lean)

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

The attachment test uses a dummy signature. The signed-ballot tests below
use real signatures over synthetic data. The voter rehearsal runs the private
preparer in a Wasm worker. Its timing evidence is recorded under
[shared arithmetic](#shared-arithmetic).

### Preparing against a witnessed prefix

The test-only Lean path starts with a successful pre-close
`AdmissionReport.verify` under independently supplied pins. It works on
the bounded integer profile and public voter handles.

1. [AuthenticatedDraft.authorize](../SafeVote/Format2/AuthenticatedDraft.lean)
   resolves the handle in the replayed accounts. The registration must
   still belong to the witnessed roll. The active definition assigns its
   style and unit. The credential body must match the current credential
   after replacements and satisfy the active signing policy. A platform key
   requires a replacement, the allowed ES256 type and the signed test RP
   commitment. Admission
   must permit the next revision, including earlier voided ballots in the
   revision number. No marks or random seed are needed for this step.
2. `AuthenticatedDraft.prepare` uses that authorization, a fresh seed and
   ordered marks. The proofs `registered`, `authority`, `bound` and
   `positions` connect the registration, ceremony key, election code,
   ordered amendments, credential and permitted revision to the draft.
   Review yields the full signing input and its 32-byte tracker.
3. [CompleteDraft.finish](../SafeVote/Format2/CompleteDraft.lean) takes the
   authorization, its reviewed draft and a signature. It rebuilds the
   canonical header and proposed log entry and checks the same ballot
   transition used in public replay. The temporary table is discarded.
   `Candidate.bound` preserves the parts, credential bytes, tracker and
   signing input. `Candidate.admissible` establishes the next revision,
   credential and style against that table. `signed` proves the verifier for
   the authorized credential accepted the supplied signature.

Once authorization and preparation succeed on the same checked history,
`CompleteDraft.finish_iff` proves that completion succeeds exactly when
the current credential authenticates the review. A hybrid key verifies
the composite signature on the reviewed signing input. A platform key
verifies an ES256 assertion for the pinned test RP, with the SHA-256 tracker
of that input as its challenge. The reverse direction reconstructs the
signed header and checks the account transition at the authorized revision.
The result concerns the verifier and the supplied history. Device behavior,
custody and freshness require separate evidence.
[Completion proof](../SafeVote/Format2/FinishComplete.lean) · [Credential-specific checks](../SafeVote/Format2/AuthenticatedDraft.lean)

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
candidate if and only if the authorized credential’s check accepts the
original review, with the same signing input and tracker.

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
[DraftMemory](../SafeVote/Format2/DraftMemory.lean) models the next
steps at the [Wasm boundary](../wasm/draft.c). Under the reactor’s 4,096-page
limit, `valid_iff` proves the 32-bit subtraction check accepts exactly
a nonzero address inside memory whose field ends at or before the limit.
Given stable bytes and space for at least one byte even for an empty
field, `copy_exact` proves the end address cannot wrap and the slice
contains exactly that field.

For a successful preparation and its stored review, `review_exact`
proves that the [worker’s](../wasm/draft-worker.ts) modeled size and
magic checks accept the Lean reply. Its two slices recover the tracker
and signing input of that same draft. The size bound follows from ballot
preparation.

For an active worker that receives the complete Lean reply, `finish_success`
proves the modeled parser returns the original `SVB1` submission exactly
when it fits the worker’s limits. The parser consumes the three nonempty
header frames, the declared 1–256 nonempty parts and every byte through
the end. The whole packet must fit in 16 MiB. `finish_refused` shows that
a Lean refusal yields its original ASCII reason if the code meets the
worker’s grammar and 128-byte limit. Other replies in these two cases
produce a transport error. Allocation, the compiled copy, transport,
erasure and screen output still depend on the host.

For the current binary named ballot, [`finish_fits`](../SafeVote/Format2/DraftFits.lean)
establishes a **3,814,556-byte upper bound** on one signed submission. The proof
starts with mapped choices, successful preparation and a token that returns
that review. After Lean completes the ballot successfully, [`finish_candidate`](../SafeVote/Format2/DraftSession.lean)
connects the signed result to the same unsigned parts, even if the witness
envelope was renewed. The bound follows from the encoding and profile limits.

| Component | Upper bound in bytes |
| --- | ---: |
| [Sealed parts](../SafeVote/Format2/DraftPartBounds.lean) across at most 256 contests and 2,048 columns | 2,762,496 |
| [Signed header](../SafeVote/Format2/DraftHeaderBounds.lean) | 1,048,576 |
| Log entry | 291 |
| [Current credential](../SafeVote/Format2/DraftHeaderBounds.lean) | 2,149 for hybrid, 256 for platform |
| Magic, length words and part count | 1,044 |

Each [binary contest](../SafeVote/Format2/ContestProof.lean) contributes
at most 127 bytes plus 1,333 per column. The proof also establishes each
field’s individual limits. As a result, `finish_exact` proves the worker
model returns the signed bytes unchanged, without assuming they fit.
This upper bound covers one reply. [Admission](spec/submission-wire.md)
checks the capacity of the whole election history separately.

[`review_finish_exact`](../SafeVote/Format2/DraftFits.lean) joins the two
worker replies. Suppose preparation succeeds, Lean stores the review and
the token returns that same draft at completion. If completion succeeds,
the signed header reconstructs exactly the bytes offered for signing,
and the submission has the tracker shown at review. The encrypted parts
and credential are unchanged. [`finish_bound`](../SafeVote/Format2/DraftSession.lean)
also establishes that the original credential’s check accepts the supplied
signature for those review fields. A refreshed witness envelope may differ.

[`select_finish_exact`](../SafeVote/Format2/DraftSelectionBinding.lean)
starts with the bytes supplied to an interactive selection. When Lean
returns a review and a token, the proof recovers the checked election,
authorization, presentation digest match, named choices, canonical marks
and prepared draft from that call. If taking the token yields that draft
and completion succeeds, the same binding holds through the worker reply.
`finish_submitted` recovers the successful completion and exact submission
from a successful modeled finish route. The digest check cannot establish
what appeared on the voter’s screen.

[`StoredReview.swap_exact`](../SafeVote/Format2/DraftConsumption.lean)
identifies the cell allocated for this review. Taking the review means
that swapping in an empty value returned the original draft. Both finish
and cancel leave the state produced by that swap, even if completion
fails. If the next swap sees an empty cell, either operation on the same
token returns `refuse session.consumed`.

The runtime must implement the atomic swap and serialize aliases. The
host must deliver the complete bytes. The [browser test](../wasm/test-draft.ts)
opens two different choices at once, transfers the first review’s buffers
and submits the same signature to both workers. With the witness signatures
reordered, the first returns the expected signed ballot byte for byte.
The other refuses the signature. Both refuse a second finish or cancellation,
including while the first call is still pending. Recording and inclusion
require separate checks.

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

### Private draft cleanup

A worker keeps one live review until the voter signs or cancels. The [release tests](../tests/test_draft_memory.ts) inspect linear memory after normal and interrupted calls. The [host tests](../tests/test_draft_host.ts) check that an invalid or late response cannot revive a discarded draft. The [native test](../tests/test_native_clear.c) inspects the bridge’s owned buffers immediately before release and checks that borrowed or shared storage stays intact. These are tests of specific allocations. [Browser](../wasm/README.md#private-draft-cleanup) and [native](clients.md#what-gets-cleared) callers can retain additional copies, and forced termination may interrupt cleanup.

### Named choices and encryption order

The [private choice contract](spec/private-choices.md) binds the style
and amendment digest before sealing. `ChoiceWire.read_ok` proves
canonical encoding and the aggregate bound on accepted packets.
`read_encode` proves round trips within that bound. The
[alignment proof](../SafeVote/Format2/DraftChoices.lean) requires an
exact contest sequence and distinct, known selected names within each
limit. `Aligned.atContest` identifies the corresponding input and output
row at any authorized contest index. `column_at` gives one exactly when
the corresponding canonical option was selected. [ChoiceDefinition](../SafeVote/Format2/ChoiceDefinition.lean) proves the definition
parser enforces distinct canonical option names and the width bound.
[ChoiceBounds](../SafeVote/Format2/ChoiceBounds.lean) connects those
properties to individual marks. For each mapped row, `Mapped.row` proves the number of ones
equals the number of selected names and meets the vote limit.
`Mapped.guards` establishes the row count, each width and mark bound,
and the aggregate guard before any nonce is drawn. The signed fixture
checks the resulting ciphertext and proof bytes. These checks cannot
establish the correctness of a client's displayed labels.

[ChoiceName.equal_prepare](../SafeVote/Format2/ChoiceName.lean) proves that
comparing two padded 65-byte keys gives the same answer as comparing their
original identifiers. `DraftChoices.columns_eq` proves that the resulting
marks agree with membership. Each selected name can contribute at most
one mark because the definition has distinct options. `columns_complete`
proves that the sum equals the number of selections exactly when all
selections are known and distinct. One scan supplies both checks.

[Mapped.rowWork and Mapped.totalWork](../SafeVote/Format2/ChoiceWork.lean)
bound the product of options and selections on accepted input. The caps
are 1,048,576 name pairs per contest and 2,097,152 across the ballot, or
68,157,440 and 136,314,880 byte pairs respectively. The [compiled
tests](../tests/AuthenticatedDraft.lean) compare 781 selection lists across
five canonical layouts with direct membership and validity checks
(3,905 cases). [Key tests](../tests/ChoiceName.lean)
cover 39,601 pairs. The [inspected Wasm](measurements/named-choices.md)
reads all 65 positions even when the first byte differs. Lean proves
`tokenByte_eq_class` for every byte, so compiled validation can combine
all alphabet checks. Both Wasm forms of the byte predicate run without
a branch in this build. Selection count,
key preparation, decoding and refusal paths can still affect timing.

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
header, credential and ordered encrypted parts. For a successful hybrid credential read, `Checked.pinned` ties the
authorized key to the header. `Checked.tracker` ties the tracker to the full
signing input and fixes the signature size. `Checked.both` requires ML-DSA-65
and P-384 verification over the same message representative in the ballot
context. The [composite verdict](../proofs/p384/CurveProof/Composite.lean)
connects both component checks to their verification procedures.

[Public test vectors](../tests/SignedBallot.lean) exercise a two-contest
ballot with a signature generated independently of Lean. They corrupt each
half, substitute a valid checkpoint-context signature, change the signed
revision and reorder the parts. [Credential tests](../tests/Credential.lean)
cover both hybrid types and component reuse. The caller must supply the
authenticated current credential id, policy, complete authority list and
revision at this log position. This code does not check roll membership,
passkey derivation or inclusion in a trusted log.

### Signed platform ballots

[SignedBallot.Checked](../SafeVote/Format2/SignedBallot.lean) carries separate evidence for each credential family. `pinnedDigest` and `trackerDigest` bind the credential bytes and the signing input in both cases. `initial_hybrid` requires hybrid signature evidence when the origin check succeeds on the original credential ID. The [roll replay](../SafeVote/Format2/RollHistory.lean) checks the new credential when applying the signed device change. The [amended tally proof](../SafeVote/Format2/AmendedTallySound.lean) retains the actual signature family, credential, policy and tracker of the contributing ballot.

[WebAuthnPreview.readKey_canonical](../SafeVote/Format2/WebAuthnPreview.lean) connects the accepted credential to its canonical bytes and decoded public point. `verify_ok` exposes the relying party hash, presence and verification flags, client data check for the expected challenge, and ES256 verification on the exact authenticator bytes and client data hash. `WebAuthnPreview.verify_size` proves that every accepted encoded assertion is nonempty and at most 4,213 bytes, so it fits the proven draft attachment bound. These theorems describe the checks Lean ran. The [witnessed test](spec/webauthn-ballot-preview.md#witnessed-admission) exercises a real browser API with a virtual authenticator. Device custody, attestation and the registrar’s identity checks require separate evidence.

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
keys. The [election lock verdict](../proofs/p384/CurveProof/Composite.lean)
covers all three component checks on the signed lock statement.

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

For the integer open-tally test profile, `verify-open-admissions` checks an unamended pre-close SVA1 with at least one declared open contest. `Checked.pins_and_roster` binds the ordered roll leaves and credentials to the checked setup. `Checked.head` and `report_head` show that the returned size and Merkle root cover every supplied entry in order under the pinned definition’s witness policy. These guarantees apply to the supplied checkpoint. [Open admission proofs](../SafeVote/Format2/OpenAdmission.lean)

For a successful `check-open-recording`, [`check_recorded` and `Recorded.witnessed_append`](../SafeVote/Format2/OpenRecordingSound.lean) connect the parsed inputs to an extended SVA1 that passes replay with the same pins. Its prefix has the earlier root, its next leaf is the submitted entry and its size increases by one. For matching inputs, `Recorded.signed_append` and `Recorded.proposal_reply` identify the proposed checkpoint text with the text authenticated by the accepted witness note. Persistence and recovery after a restart remain separate service checks.

The fresh setup rehearsal uses manual timing, hybrid voter credentials and one two-option measure. `TestSetup.finishOpen_verified` proves that the exact packet returned by setup parses and passes the open admission check under the plan’s definition pin and election code. The fresh setup test follows those pins from a seven-entry checkpoint through a zero-turnout final tally. A separate three-submission test verifies both signed closes and rejects a damaged ballot signature even after the test witnesses sign the changed log. [Setup proof](../SafeVote/Format2/TestSetup.lean) · [Fresh setup test](../tests/test_open_setup.ts) · [Populated close test](../tests/test_open_close.ts)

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

### Voter commitments and check reports

The [affidavit checker](../SafeVote/Format2/Affidavit.lean) replays a witnessed admission history ending at the commitment. Its `verify_ok` theorem relates the accepted signature to an admitted tracker, its voter handle and the credential current at that point. The [signed examples](../tests/test_affidavit_commit.ts) include both hybrid credentials. If a key changed between the ballot and the commitment, the checker returns `class.unsupported`.

The [report reader](../SafeVote/Format2/CheckReport.lean) authenticates the intake signature on a checker’s report at a supplied log position. The caller supplies the checked definition, election code and log and is responsible for checking the witnessed checkpoint. An intake signature records receipt of an allegation. Establishing what happened to the ballot requires separate evidence. [Report controls](../tests/CheckReport.lean)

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
reader. Parsing and scheduling have separate proof obligations. The
[signature verdicts](#format-2-signature-verification) cover the checks on signed rows.

Run `make verify-canvass` for the [closed election](../tests/Lifecycle.lean).
After `make build build/fixture-openssl`, regenerate the signed record with
`node tests/generate-views.ts --fixed-vectors --closed > build/closed.txt`. The three-registration fixture exercises reissue,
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

`Pending.authorized_of_match` extracts the credential and ballot transition at the saved position from the verified full history. It requires the exact signed entry and body at that position and the same sequence of definition amendments as at the end. Its proof splits the account trace, keeping only credential changes before the saved slot. The verifier can then skip a second cryptographic replay. If a definition changed later, a ballot moved or its bytes differ, the original prefix check still runs.

For an accepted input, `Checked.pending_iff` equates the pending result with the signed checkpoint matching the saved size and root. For an exact result, `Checked.exact_prefix` identifies the signed entry and body at the end of the reconstructed prefix. `Checked.cast_root` proves the immediate append hashes to the signed root. `Checked.exact_receipt` identifies the same position, tracker and signed header in the full admission audit, including when further entries follow.

`Checked.seen_iff` describes tracker presence anywhere in the authenticated history. `Checked.exact_seen` proves that every exact match has that tracker. `Checked.absent` excludes the saved entry throughout a history with no matching tracker. `Checked.displaced_iff` identifies a different ballot using the same voter handle and revision when that tracker is absent. Because a revision can be used only once per handle, `Checked.displaced_excludes` rules out the saved entry in every verified continuation of these exact log entries.

`Checked.changed_iff` identifies a different current credential when neither earlier match exists. `Checked.changed_after` locates a signed transition away from the saved credential at or after the saved position. `Checked.changed_ineligible` rules out admission of the saved ballot at this checkpoint. A later reissue may restore that credential. The [24 shared cases](../tests/pending-fixture.ts) include that sequence, an unrelated voter’s credential change and competing ballots under both original and replacement keys.

The [browser cases](../wasm/test-pending.ts) run the signed inputs through the direct and worker APIs in Chromium and WebKit. The [hosted journey](../tests/format2-browser-voter.ts) drops a reply after commit and checks that the recovery request carries only the two public election identifiers. The browser compares the saved submission locally. A later append can change the signed head, so the voter keeps the position alongside the downloaded evidence.

The saved root commits to earlier entries under the hash assumption. A history ending at that root leaves the request pending. The [concurrent browser cases](../tests/test_concurrent_cast.ts) check that another voter taking the slot leaves the signed packet available for retry. A competing ballot that consumes the same revision instead leads to review and preserves the encrypted packet across reload. These findings depend on the supplied history. Freshness, authorization to start over and inclusion in the final count require further evidence.

### Comparing two histories after an interruption

[The paired command](spec/submission-wire.md#compare-two-histories-after-an-interrupted-submission) reads one saved packet and two histories. In [Pending.lean](../SafeVote/Format2/Pending.lean), `checkPair_ok` binds both successful checks to the same pins, saved head, candidate and ballot header. `relation_classified` proves equality of all original entries, a strict prefix in the reported direction, or the first position at which the entries differ. Two witnesses can sign the same entries independently. Signing a ballot again can change the log entry while preserving its tracker.

`compatible_displacement` proves that when the histories agree or one extends the other, a displaced result in either excludes the saved entry from both. A fork gives no such guarantee. The [nine paired cases](../tests/pending-fixture.ts) include a fork after an exact match, a changed ballot signature at the saved position, a restored credential and a damaged second witness. The comparison establishes what those copies contain. Determining who supplied them, whether a newer copy exists and whether the voter can start again requires separate evidence.

[PendingRecovery](../SafeVote/Format2/PendingRecovery.lean) interprets the evidence behind both successful test-mode commands. `check_sound` requires the expected head and revision and the exact saved ballot before confirmation. Confirmation yields the corresponding audited receipt. `checkPair_sound` gives a comparison only review, exclusion or fork outcomes. For compatible lists, `compatible_displacement_excludes` extends exclusion to every checked open or closed replay extending the longer list. For a fork, `fork_no_common_extension` rules out a single entry list extending both. These proofs assume the actual entries and the caller’s expected head. They leave source authentication, storage behavior and [authority to start over](spec/interrupted-recovery.md) to the host and election procedure.

The [voter session](../ui/format2-voter/session.ts) keeps the first verified history fixed during comparison. [Session tests](../tests/test_hosted_voter_session.ts) check that a late reply cannot restore a cleared screen and a failed import leaves the prior finding visible. Only a verified fork permits a disputed-history download. The file contains the service’s original witnessed bytes. The comparison never clears the saved ballot or issues a receipt.

### Authenticating an observer’s copy

The [observer code](spec/observer-history.md) identifies a signing key, observer and collection point. A voter needs a trusted channel for that code. The [handoff tool](hosting.md#authenticate-an-observers-copy) checks a local list of allowed signers when it packages the record. The voter’s verifier uses the independently supplied code.

[`ObserverHistory.check_ok`](../SafeVote/Format2/ObserverHistory.lean) connects success to the test profile, a verified admission history under the supplied election pins, the canonical envelope and a matching observer code. The statement covers the byte length and digest of that history as well as its checkpoint. [`ObserverSignature.verify_ok`](../SafeVote/Format2/ObserverSignature.lean) relates the exact OpenSSH encoding to the Ed25519 verifier’s result on the signed statement. These proofs rely on the hash and signature implementations. A signer can report an incorrect collection time or sign an old history.

[`ObserverHistory.assess_ok`](../SafeVote/Format2/ObserverHistory.lean) proves that both time verdicts imply successful authentication of the same bytes. A copy is recent exactly when its signed collection time and a quorum of authenticated checkpoint witness times fall within the caller’s inclusive window. The [time tests](../tests/ObserverTime.lean) cover Gregorian dates and the Unix epoch. [Signed examples](../tests/test_observer_recency.ts) vary the two time conditions independently. This check relies on the caller’s clock and cannot rule out a newer record.

[Native tests](../tests/test_observer_native.ts) include a genuine signature over an invalid witness and a different file with the same signed tip. [Browser tests](../wasm/test-observer.ts) compare the direct and worker results with the native verifier.

### Comparing an admission with the final voting history

The [offline checker](spec/tally-wire.md#compare-a-witnessed-admission-with-a-final-count) authenticates a pre-close admission and an ordinary final tally under independently supplied pins. It compares their original log entries through the size in the signed voting-close body. In [Dispute.lean](../SafeVote/Format2/Dispute.lean), `compareHistory_classified` proves the reported index is the earliest unequal entry in the overlap or the first position beyond close. A matching admission prefix has no differing index. `slotConflict_iff` ties the selected slot check to byte inequality, and `slot_before_divergence` shows a later fork leaves a matching earlier slot intact. The final record supplies the counted or excluded disposition at a matching slot. These theorems concern authenticated input to the comparison. Freshness, voter intent and who caused a divergence require separate evidence.

For an ordinary test-suite tally, [`DraftPresentation.Position.final_response`](../SafeVote/Format2/FinalResponse.lean) follows one named choice from the prepared review through the signed submission and the final comparison. It requires the exact saved ballot at the reviewed head and a consistent result from the dispute checker. The proof identifies the final ballot by position, tracker, revision and registration handle. It establishes that the reviewed prefix and ordered attachments survived or exhibits a concrete SHA-256 collision in the log or attachments.

An eligible ballot counts exactly when no later eligible ballot uses that registration. If an eligible ballot was excluded, the proof identifies a later counted successor. For each reported contest the ballot appears among the inputs exactly when it counts and participates in that contest. A counted ballot can include an abstention. The [reviewed total proof](../SafeVote/Format2/ReviewedTotal.lean) goes one step further for a counted ballot. The theorem `reviewed_total_pinned` traces the contest through the authenticated registration and checks the key against the pinned election code. It identifies the signed part, reported group, row and option column or exhibits a SHA-256 collision between distinct attachments or distinct election-code inputs. It locates the row by ballot position, so identical ciphertexts in other rows retain their own places.

The private preparation supplies the selected bit and its nonce. The basic total theorem takes openings for the other rows and honest guardian factors as premises. It adds the preceding rows, the reviewed bit and the following rows. The stronger result below uses the other rows’ signed proofs. Voters keep their bits and nonces private during a public recount.

The [two `bit_total` theorems](../SafeVote/Format2/ReviewedBits.lean) explain why this addition cannot wrap around. Each row adds at most one. The checked column has exactly as many rows as the signed group’s ballot count, which fits in 64 bits and is strictly smaller than the group order. Both the ordinary result and the surviving amended column therefore give the ordinary integer sum without a separate bound from the caller.

[Ceremony replay](../SafeVote/Format2/ReviewedGuardians.lean) supplies the commitments behind the guardian keys. The first commitment is the election’s joint key. Their number equals the threshold. Evaluating them at each guardian’s one-based index gives the public share key used to verify that guardian’s factor.

The [challenge result](../SafeVote/Format2/ReviewedChallenge.lean) gives a precise alternative to assuming honest factors. Either every compatible set of bit openings yields the reported sum, or one recorded guardian factor has a false equal-log statement whose transcript hash matched the unique challenge forced by its commitments. The theorem preserves the share slot, key and column even if two factors have the same value. It establishes an implication. It neither estimates the chance of such a match nor supplies an algorithm for identifying a dishonest party. If no compatible openings exist, the first alternative alone says nothing about an actual plaintext tally.

The [signed selection proof](../SafeVote/Format2/ReviewedSelection.lean) addresses that last gap. For the reviewed binary column, `reviewed_binary` establishes one of three conclusions.

1. Ordered bit openings exist for all the other rows. Their sum plus the reviewed bit equals the reported count, within signed turnout.
2. A false decryption statement by a particular guardian met its forced challenge.
3. A different row’s false selection statement met its forced challenge. The proof locates the ciphertext and response array in the signed ballot part, under the definition in force when it was cast.

The [composition checks](../tests/ReviewedChallenge.lean) cover both ordinary and surviving amended columns. They retain the evidence and collision alternatives above. The theorem proves existence of openings. It provides no method for extracting another voter’s choice.

The [digest count](../SafeVote/Format2/ChallengeCount.lean) uses the integer profile’s `q = 2^256 − 189`. Exactly two 32-byte strings reduce to each challenge from 0 through 188. Exactly one reduces to each remaining valid challenge. This counts digest outputs for a specified target. It says nothing about how many inputs hash to a particular output.

For a fixed list of input and target pairs covering an event, `uniform_bound` bounds the event’s frequency in a nonempty finite experiment. If each listed input takes each possible 32-byte output equally often, the bound is `(number of pairs + number of targets below 189) / 2^256`. Pairs can share an input. The [examples](../tests/ChallengeCount.lean) cover the boundary and two dependent queries.

For independent uniform 256-bit answers, `fresh_probability` gives the exact one-draw probability for a fixed target. The target of each later query can depend on all prior answers. Under that rule, `adaptive_probability` bounds the probability of any hit in `n` fresh draws by `2n / 2^256`. The [strict examples](../tests/ChallengeCount.lean) include a target that changes with the first answer. `adaptive_of_recorded_hit` relates a recorded hit to this experiment when the input and its target were fixed before the answer. The [receipt reduction](../SafeVote/Format2/ReceiptExperiment.lean) identifies the signed challenge inputs and both inputs to each possible collision for ordinary and amended reviews. The [ideal experiment](../SafeVote/Format2/OracleExperiment.lean) gives the combined target-hit and collision bound. Transfer to a concrete checked receipt requires agreement with the table on the inputs used in that review. [Scope and assumptions](spec/12-verification.md#repeated-challenges-in-the-finite-digest-experiment)

The [amended final-response proof](../SafeVote/Format2/AmendedFinalResponse.lean) follows the reviewed ballot through a signed recording and an exact retry into the amended comparison. It identifies the final receipt, which signed parts remain and when a later eligible ballot supersedes it. A prefix or attachment disagreement yields an explicit collision alternative. The statement assumes checked evidence and leaves numerical decryption and eventual recording outside its scope.

When rules change, a selected ballot can lose a contest. The [amended total proof](../SafeVote/Format2/AmendedReviewedTotal.lean) starts with a completed review, an exact saved submission and a consistent, selected admission comparison. For a returned contest with the original ID, `reviewed_amended_total` proves that the ballot has a row exactly when the final style includes that contest and no intervening change voided it. Restoration leaves the earlier vote void. For a surviving part the original option column includes the reviewed bit under the same numerical premises. The theorem retains explicit collision alternatives for the history, attachments and election key. The result covers the test profile.

The [option identity proof](../SafeVote/Format2/AmendedOption.lean) follows the original option through each intervening definition. For a surviving part, `reported_option` identifies the same canonical option ID in the group that supplied the numeric result. Labels and display order can change. The proof uses the ordered identifiers and references encoded in the contest, so it does not assume that two labels with the same wording denote the same option.

The [combined theorem](../SafeVote/Format2/AmendedEpoch.lean) `reviewed_amended_option` derives the definition at the signed ballot’s state. It traces the original lock and amendment digests through the shared history. If distinct definition bytes yield the same digest, the theorem exposes those inputs as a collision. The caller supplies neither a matching definition from the final timeline nor a group or a survival decision. The checked inputs still include a returned result for that contest, an exact saved submission and the consistent, selected comparison. The signed selection result above then applies to the surviving option column.

### Count-key eligibility and receipt of signed rows

The [checkpoint roster](../SafeVote/Format2/CloseCommand.lean) comes from a signed admission history checked against the election pins. `CloseCommand.witnessRoster_ok` proves that success requires one witness with threshold one and returns the exact ordered names and keys. [`TestCheckpoint.prepare_ok`](../SafeVote/Format2/TestCheckpoint.lean) establishes the roster and canonical checkpoint text used to prepare the messages. `checkPart_ok` ties a verified component to the indexed participant’s key, name and time and the signed tree from zero through the stated size and root. A complete note still needs verification under the election’s trust policy. The [compiled cases](../tests/CheckpointPart.lean) and [roster tests](../tests/test_checkpoint_roster.ts) exercise the wire checks. These results assume the underlying signature verifier. Clock accuracy and independent key custody remain operational requirements.

The [close producers](../SafeVote/Format2/CloseCommand.lean) and [count-key check](../SafeVote/Format2/CountKey.lean) share [the enrollment rule](../SafeVote/Format2/RecordCommand.lean). `CloseCommand.enrolledClose_ok` proves that success for a checked admission history gives the ordinary statement for that stage, a threshold of one and a record key at the producer’s index with the supplied digest. The canvass statement also depends on the signed voting row. The supervisor supplies the digests. Each signer rechecks its signed row through Lean before retaining it. The theorem does not establish who controls the key or the checkpoint store.

The single-signature producer uses the first canvass record key. [CountKey.lean](../SafeVote/Format2/CountKey.lean) reads the roster from the authenticated closed record. `enrolled_iff` ties acceptance to a one-signature quorum and the digest of the key at that index. `checked_signature` connects this key selection to the signature checked by the count quorum. The [enrollment tests](../tests/test_count_key_enrollment.ts) include two different thresholds on signed records. The [failure cases](../tests/test_count_signer_crash.ts) cover signing devices that return corrupt bytes or use a different key.

The [prefix acknowledgment model](../specs/README.md#acknowledging-a-count-prefix) distinguishes two durable signatures from observation of those rows in the recorder’s ledger. Its bounded instance explores appending a row, observing the ordered prefix, compacting the batch, sending the acknowledgment and recovering an interrupted attempt. The [recorder tests](../tests/count-signer-ack.ts) interrupt delivery on SQLite and PostgreSQL. After a lost acknowledgment the key holder checks the exact saved rows again. It refuses an earlier phase even when every signature matches. The recorder reads back the primary database. The key holder reads the authority and ledger and commits its own checkpoint. [Implementation and trust assumptions](spec/count-signer-fencing.md#which-recorder-changes-does-the-signer-remember)

The [signer process](../remote/format2/test-count-key-host.ts) checks successive rows in one native Lean session. Its [session test](../tests/test_key_verifier.ts) checks exact replay after a lost response, restart from a retained prefix, refusal of a changed predecessor or statement, and process cleanup after partial work and verifier loss. The in-process test adapter also exercises the one-shot Lean prefix checker.

The [frozen handoff model](../specs/README.md#handoff-during-a-frozen-count) checks six invariants across 1,908 states for one writer change. It considers all 14 starting positions for one through four contests. Six are partial counts. Empty and complete lists must stay blocked. The [evidence test](../tests/test_frozen_evidence.ts) exercises all six signed prefixes and checks that the approval digest stays fixed across all eight writer and fence states. It rejects a second signer instance with the same key, stale progress, a changed first or middle signature despite a matching last row, a missing guardian stage and inconsistent clock or reservation evidence. The [custody test](../tests/test_frozen_count_custody.ts) exercises the storage limit with 255 of 256 synthetic rows.

The [PostgreSQL test](../deploy/postgres/test-frozen-handoff.ts) stops before the third signing grant and loses a reply after each of eight durable changes. On the same primary, the successor retains the first two rows byte for byte and requests only the third. The old writer’s request fails. Repeating the completed count returns the same tally without another signing request. The public verifier checks all three contests in this zero-ballot fixture.

A second run starts with two contests, three submitted ballots and a credential reissue. The transfer loses the database commit reply after the first contest has been signed. The successor recovers the original row and signs only the library contest. Lean confirms that the replacement supersedes the first ballot, two ballots count and the contest totals are `[1, 1]` and `[1, 0]`.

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
available for the next update. The [stream proof](spec/signature-proof-coverage.md#shake) covers
reading output in chunks. Tests cover splitting the input across updates.

For the unamended integer SVU1 preview, Lean prepares one open count at a time
for the canvass signers. At `65eaefd6`, `OpenCountDraft.next_statement` proves
that a successful request uses the next contest in definition order. Its bytes
encode the totals and write-ins recomputed from the verified ballot reports.
Each numeric column agrees with the corresponding signed homomorphic sum.
The SHAKE256 fingerprint covers the exact preceding stream, including the
mix and opening chunks and all earlier signed counts. [Signing-request proofs](../SafeVote/Format2/OpenCountDraftSound.lean) · [SVU1 tally profile](spec/10-tally.md#combined-integer-preview)

`OpenCountDraft.next_checkpoint` proves that a successful checkpoint request
covers every declared open contest exactly once. Its text names the election’s
pinned log origin and gives the size and Merkle root of the closed history
plus the signed suffix. The final verifier authenticates the resulting signed
checkpoint. The CLI regression compares both request types byte for byte with
retained signed records. Interpreting the opened ballots still depends on the
shuffle and guardian assumptions. [Checkpoint verification](../SafeVote/Format2/TallyLog.lean) · [CLI regression](../tests/test_open_count_draft.ts) · [Shuffle and opening assumptions](#verifiable-shuffle)

The open recorder checks the original ballot submission and any new signature at the original predecessor before returning a receipt. If other ballots followed, it checks the link to the current history. [`OpenStore.prefix_ok`](../SafeVote/Format2/OpenStoreSound.lean) ties a successful command to two authenticated records under the same pins. The earlier entries equal the initial entries of the later log byte for byte, and their Merkle root reproduces the earlier signed root. This proves continuity between the supplied histories. The [restart tests](spec/wire-service-matrix.md#restart-the-open-election-recorder) cover persistence and recovery with the same witness.

The integer rehearsal produces one unit of one to three ballots for a manually timed, automatically accepted yes/no measure with hybrid voter credentials. Both guardians sign their shuffle stages and openings. Each `TestShuffle.Stage.checked` carries verifier acceptance for the actual input rows, output rows and proof. `TestOpenFactors.openings_verified` establishes that the signed opening tables pass verification for the final stage. The canvass member signs the ballot report after Lean derives both marks. `TestOpenUnitWire.append_ok` ties the exact unit bytes, original closed history and signed sums to a successful open-count signing request. [Unit producer](../SafeVote/Format2/TestOpenUnit.lean) · [Shuffle proof producer](../SafeVote/Format2/TestShuffle.lean) · [Opening proof producer](../SafeVote/Format2/TestOpenFactors.lean) · [Packet theorem](../SafeVote/Format2/TestOpenUnitWire.lean)

In the fresh one-vote test, the final recount reports `[1, 0]` and the saved receipt verifies as counted under the same 17-entry checkpoint. A signature from the wrong mixer stops the signing sequence, and a changed ciphertext chunk is refused before the final count or checkpoint signer is called. The rehearsal uses public guardian decryption exponents. Independent guardian custody and ballot anonymity require separate evidence. [Signed count and receipt test](../tests/open-cast-count.ts) · [Test guardian parameters](../SafeVote/Format2/TestGuardian.lean)

### Signed integer tallies

[Ordinary and amended recount soundness](../SafeVote/Format2/RecountSound.lean) starts with a successful executable check of the packet bytes. Each reported column has a unique signed count body and a distinct threshold quorum. Either its total counts the ones in the admitted encryptions, or a checked selection or guardian proof hits its forced challenge. The [contest-cap proof](../SafeVote/Format2/RecountCap.lean) covers marks across columns, including amended rows. The results identify the challenge alternatives without estimating their probability.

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

The [held-close check](spec/tally-wire.md#check-a-separately-held-close) compares one selected phase. After independent replay under the same mode and pins, [`heldClose_ok_iff` and `heldClose_error_iff`](../SafeVote/Format2/TallyReport.lean) characterize both outcomes on the checked views. Success requires equal definition bytes and equal signing inputs for that phase. A definition disagreement takes priority. A close conflict requires equal definition bytes and different signing inputs. The proofs concern these Lean values. The [packet checks](../tests/test_held_close.ts) exercise the CLI and framing.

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

[`AmendedTally.Checked.saved_part`](../SafeVote/Format2/AmendedSavedPart.lean)
starts with an exact saved ballot, the same original log entry and a
selected receipt at that position. For a returned contest referenced by
the signed header, a contribution exists exactly when the final style
still contains that contest and no intervening change voided it. Every
such contribution uses the saved signed part. The alternative is a
concrete hash collision between different attachments. This explains
why restoring a contest cannot bring an earlier voided vote back into
the total. The theorem takes the matching log entry and selection as
premises.

The [amended comparison](../SafeVote/Format2/AmendedDispute.lean) checks
one witnessed admission against one final amended tally. It compares
the original log entries before the signed voting close, the locked
definition and the signed amendment pairs through their shared prefix.
Later amendments can still change the outcome.

For a consistent, selected finding,
[`consistent_selected`](../SafeVote/Format2/AmendedDisputeProof.lean)
derives the matching log entry and selected receipt. `selected_part`
then applies the saved-part result to an exact saved ballot and a returned
contest referenced by its signed header. Selection applies to the whole
ballot. A change can still void every one of its contest parts.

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

[`Recording.check_prefix`](../SafeVote/Format2/RecordingPrefix.lean)
links two actual verifier calls. When the test recording command accepts,
the prefix command must also accept the same initial bytes and the exact
history returned in that reply under the same pins. It recovers both
authenticated heads and the size rises by one. A replacement packet with
the same log root still requires independent verification.

### Pinned definition and rules

The [signed rule inventory](measurements/rule-combinations-1530983e/coverage.md) covers the integer sum registry at `1530983e`. All 144 profiles ran in three layouts. The retained results also cover refusals and selected numerical boundaries. [QuorumBoundary](../SafeVote/Format2/QuorumBoundary.lean) characterizes close and count signature checks on fixed messages and ordered keys. [SelectionBoundary](../SafeVote/Format2/SelectionBoundary.lean) proves exact equality of verification results on fixed ordinary binary parts when both limits cover the full width. The new results use the same three kernel axioms. Each changed signed definition requires new cryptographic evidence.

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
The fixture covers admission at the amended state. Earlier ballots and
the completed tally require their own checks.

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
automatic or reviewed acceptance and hybrid credentials. The [preset
commands](spec/04-definition-policy.md#check-a-signed-election-against-a-preset)
use a separately pinned body. [Definition.Checked.preset_field](../SafeVote/Format2/ChoiceDefinition.lean)
locates the policy in the original definition bytes and proves the exact
preset reference and canonical equality for each fixed field. The [signed
tally tests](../tests/test_preset_tally.ts) exercise the attachment order at
close. The ordinary reader refuses preset references, other languages,
parties, ranked contests and write-in text. In addition to the 16 MiB bound, the generic reader
allows 262,144 CBOR nodes, 1,024 contests, 65,536 style–contest pairs and a
maximum of 99 witnesses and 64 guardians. It refuses impossible
minimum part sizes and checks both column and derivation totals across the entire style.

The shared recorder and verifier allow 256 contests per definition and
2,048 binary columns per style. [`binary_style_cost`](../SafeVote/Format2/ContestRandomness.lean)
bounds the work by eight derivations per column plus one per contest.
A contest with `C` columns costs `6C` for its columns and at most `2C + 1`
for its limit. This gives a ceiling of 16,640 derivations. The
[definition test](../tests/Authorities.lean) reaches it with 256 contests
of eight options and a limit of seven, then checks refusal one draw below it.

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

The [streaming reader](spec/09-guardians.md#stream-the-signed-ceremony) checks the same signed statements in order while keeping one entry and its body at a time. Lean proves that folding the commitment columns returns the exact keys or refusal of whole-matrix derivation, and that authenticated rows can reuse the membership evidence from their guardian proofs. A [differential test](../tests/test_ceremony_stream.ts) compares both digests, every key and the first refusal with full ceremony replay.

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

The [tile reconstruction proof](../SafeVote/Log/TileReconstruction.lean) relates the executable tile reads to the RFC tree for all admitted historical sizes. It includes empty trees and partial tiles. A successful sparse fetch from genuine tiles gives the same root and proof paths as a complete fetch. The [encoding proof](../SafeVote/Log/Canonical.lean) shows that an accepted signed note reprints byte for byte, and its checkpoint reprints to the exact signed text. A checkpoint’s fields include its ordered extension lines. A note’s fields include its ordered signatures. Different authorized quorums can sign the same checkpoint.

The [unit roll proof](../SafeVote/Format2/RollRange.lean) checks the range named by a pinned head and consumes exactly its leaves and border hashes. Comparing the accepted result with a full audited roll gives the same canonical leaf at each included position or an explicit SHA-256 collision.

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

These statements concern the functions called by [`safevote-diagnostics log`](../DiagnosticsMain.lean). They assume nothing about SHA-256: where two digests are equal the theorem names the two lists the colliding inputs come from, and it does not say that such inputs are hard to find. The signature theorems count verified signatures. They say nothing about forgery or about whether a witness is honest. The intersection bound is empty unless twice the threshold exceeds the number of witnesses, and the policy check does not require that. Generic log diagnostics check Ed25519, ML-DSA-44 and the original RSA test types. The standalone TypeScript library still has the earlier scheme coverage. No theorem covers the reading and printing of notes, checkpoints, verifier keys and entry bundles, or the tile functions `rootFromTiles`, `inclusionFromTiles` and `consistencyFromTiles`.

Use the `safevote-diagnostics log` commands `["checkpoint-sv2", trust, note]` and `["receipt-sv2", trust, entry, index, proof, note]` for the draft. Here `trust` is `[origin, intakeKey, [[witnessName, witnessKey], …], threshold]`. Bytes are hex, numbers are decimal strings and the proof is a list of hashes. Authenticate trust independently. These commands fix the algorithm, reject duplicate names and reused component keys among these signers, and require one through all declared witnesses. The signed [test cases](../tests/test_log.ts) change each signature component, context, signer, time and inclusion proof. Lines of assigned types cannot replace the required composite. A bad declared signature or duplicate line gives `log.signature`. Missing quorum gives `log.cosignature`.

The CLI accepts up to 256 witnesses. The parser limits a note to 1 MiB and 100 signature lines, including the intake, and times and sizes to 2⁵³ − 1. No freshness rule is enforced. Inclusion alone establishes neither the entry’s meaning nor voter eligibility. The generic `checkpoint-verify` and `receipt-verify` commands accept configurable policies and retain their diagnostic refusal codes.

[The test-only TypeScript reference](../tests/reference/log.ts) is a second implementation with the producing side a log writer needs. It has no theorems: it is held to the Lean by tests. The [vectors](../tests/log/vectors.json) are 433 requests with the reply both must give: 196 inclusion and consistency checks converted from the test data of transparency-dev/merkle, the examples of the C2SP documents, and cases written for this format. The [disposable Wasm test](../wasm/test-cbor.ts) checks the recorded JSON replies against native Lean, then requires both offline browsers to match the native bytes for every request, including all 135 refusals. [The log test](../tests/test_log.ts) gives every vector to both, compares both with a plain reading of RFC 9162 on every tree up to 33 entries, and serves a log of 70,000 entries as tiles. The [differential campaign](../tests/fuzz_log.ts) builds trees, proofs, tiles, notes, keys, policies and signed checkpoints from a seed, edits them, and fails if the two replies to a request differ. `make test` runs 300 cases and `make fuzz` longer campaigns. A campaign of 9,000 cases over three seeds sent 66,983 requests and found no disagreement. To see what the tests notice, 84 faults of one line each were put into the TypeScript library one at a time. The log test or its 300 cases failed for 81 of them. The other three change nothing a caller can see: each removes a second check behind a first. A campaign samples. It does not show that no disagreement exists.

<a id="signature-verification-for-the-next-record-format"></a>

## Shared openings for totals

The [research checker](../SafeVote/Shared/Check.lean) operates on typed responses for a fixed, authenticated set of counted ballots. [`check_sound` and `prepared_total`](../SafeVote/Shared/Sound.lean) prove exact integer totals of bounded binary choices, including the original marks when the prepared shares reached the honest guardians. The proof uses a prime field, distinct evaluation points with inverse differences, consistent masks and at least `2k − 1` honest respondents. Voters can choose their shares arbitrarily. [`accepted_totals_unique`](../SafeVote/Shared/Unique.lean) covers changes in the responding roster given matching aggregate shares at `k` common indices.

[Complaint replay](../SafeVote/Shared/Complaint.lean) proves equality of the received and publicly recomputed share bytes or failure, and agreement on the verdict. It assumes enrollment, binding of the two private seed commitments and envelope digest, and the same deterministic primitive functions. [The design](spec/shared-openings.md) lists the signed inputs and exposure limits. The proof covers arithmetic and replay. It leaves authentication, custody, privacy and the correctness of the cryptographic providers to separate work.

## Format 2 signature verification

[`SafeVote/Sig`](../SafeVote/Sig.lean) verifies signatures under the algorithms in the [Format 2 draft](spec/README.md), including ML-DSA (FIPS 204), ECDSA over P-256, P-384 and P-521 (FIPS 186-5), SLH-DSA with SHA-2 and small signatures (FIPS 205), Ed25519 (RFC 8032), the composite of ML-DSA with ECDSA (RFC 10073), and that composite followed by an SLH-DSA part. It also holds SHA-3, SHAKE, SHA-384 and SHA-512. The witnessed log calls these checks.

[Canonical DER](spec/signature-proof-coverage.md#canonical-der) now has a byte-level proof. Lean proves the decoder accepts exactly a complete sequence of two minimally encoded nonnegative integers. Two accepted encodings of the same pair have identical bytes. The [dispatch proofs](../SafeVote/Sig/DerDispatch.lean) connect that grammar to standalone and composite ECDSA. Zero is a valid DER integer. The subsequent ECDSA check requires both scalars to be positive and below the group order.

For arbitrary key, message, signature and context bytes, SIG-04 relates each verifier’s yes or no answer to the rule for its registered profile. ECDSA covers both signature encodings on all three curves. Ed25519 covers canonical decoding, the scalar bound, the two small-order checks and the uncofactored group equation. Its equation applies to mixed-order points too. [ECDSA verdicts](../proofs/p384/CurveProof/Named.lean) · [Ed25519 verdict](../proofs/p384/CurveProof/EdVerdict.lean)

The ML-DSA-44, -65 and -87 proofs follow the signed bytes through hint decoding, sampling, the polynomial transforms and the strict response bound to the recomputed challenge. The profile refuses if a sampler exhausts its budget. For SLH-DSA-SHA2-128s, -192s and -256s, the proof follows the signature through the FORS trees, WOTS+ chains and XMSS layers to the final comparison with the public root. The ML-DSA proof uses the SHAKE stream specifications, and the SLH-DSA proof uses the SHA-2 digest specifications. [ML-DSA verdict](../SafeVote/Sig/MlVerdict.lean) · [SLH-DSA verdict](../SafeVote/Sig/SlhVerdict.lean) · [Digest and stream proofs](spec/signature-proof-coverage.md#digest-and-stream-equivalence)

Both encodings of all five ML-DSA/ECDSA combinations require both components to accept the same message representative under their assigned contexts. The election lock requires ML-DSA-65, P-384 and SLH-DSA-SHA2-192s to accept their respective signatures on the lock representative. Identifying the rightful key holders still depends on enrollment and custody. [Composite and election lock verdicts](../proofs/p384/CurveProof/Composite.lean)

The proofs establish conformance to the written Lean specifications. Security also depends on the assumptions behind each algorithm, the signing implementation and the protection of private keys. Published test vectors and comparisons with Node exercise the byte formats and verifier behavior independently. [Proof checklist](spec/signature-proof-coverage.md) · [Signature tests](../tests/test_sig.ts)

| Verifier | Published cases | Differential cases on which Lean and Node agree |
| --- | --- | --- |
| SHA-3, SHAKE128 and SHAKE256, SHA-384, SHA-512 | 1,674: NIST example values and CAVP short, long, variable-output and Monte Carlo tests | 100,000 messages for each of the eight functions, SHAKE output also squeezed in pieces |
| ML-DSA-44, ML-DSA-65, ML-DSA-87 | 727: 90 from ACVP, 631 from Wycheproof, 6 from RFC 10073 | 100,000 for each parameter set |
| ECDSA over P-256, P-384, P-521 | 4,608 from Wycheproof, in both encodings | 100,000 for each curve |
| Ed25519 | 222: 210 from Wycheproof, 12 from ed25519-speccheck | 100,000 |
| SLH-DSA-SHA2-128s, 192s, 256s | 84 from ACVP | 100,000 for each parameter set |
| Composite ML-DSA with ECDSA, five pairs | 10 from RFC 10073, which publishes accepted signatures only | 100,000 for each pair |
| That composite followed by SLH-DSA-SHA2-192s | none exist | 100,000 |

Lean gives the published answer to every published case. Wycheproof leaves 29 of its Ed25519 cases to the verifier and ed25519-speccheck publishes no verdict for its 12. For those the expected answer is the rule stated below, and Node 26 gives the same. The last column counts differential cases, including unchanged controls. The [six final campaigns](measurements/signatures-e6bbf3f6/README.md) ran on 12 December 2026 with Node 24.24.0 and OpenSSL 3.5.10 for SLH-DSA-SHA2-128s, 256s and the four two-part composites other than ML-DSA-65 with P-384. The other long campaigns ran on 9 December 2026 with Node 26.12.1 and OpenSSL 3.5.9. No case differed. `make sig-test SIG='--cases 100000'` runs that many for every type. `make test` runs the published cases, the known cases and 200 edited cases for every type.

The default campaign also passed on 10 December 2026 with Node 24.24.0,
OpenSSL 3.5.10 and seed 1. All families ran the 200-case comparisons.
The harness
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

The [witnessed inventory experiment](../SafeVote/Reconcile/WitnessedSelection.lean) supplies that validation for a single remote contest on the test profile. Given an independently retained checkpoint and a checked lifecycle, `Checked.coverage` and `Checked.source` relate each private row in order to its authenticated header, encrypted columns and ballot proof. `Checked.aggregate` gives the product of admission vectors selected by the private winner IDs. The [signed example](../tests/WitnessedSelection.lean) rejects omission of a superseded return even when the product stays the same. The checker sees the links. It trusts the private roll, grant periods and receipt times. The [mix-row projection](../SafeVote/Format2/MixRow.lean) fixes the signed fields and the position of the signature. The [cross-channel coverage theorem](../SafeVote/Reconcile/ChannelInventory.lean) requires every nonremote channel’s final signed book for the same checked selection. Independently acquired keys and digests identify the custodians and their final inventories. Nonremote ciphertexts are synthetic in this experiment. The [private authority theorem](../SafeVote/Reconcile/PrivateEvidence.lean) connects every return in the combined inventory to the authenticated roll, grant intervals and receipt times. The caller independently supplies the three authority keys and final digests.

The [office checker](reconciliation.md#verify-the-office-records) connects private reconciliation to the signed, amended remote tally. [Definition.Checked.channel_order](../SafeVote/Format2/ChannelOrder.lean) identifies the declared priority bytes in the pinned definition. [ChannelBinding.check_complete](../SafeVote/Reconcile/ChannelBinding.lean) accounts for every admitted remote row, including superseded returns. [ChannelSelection.check_perm](../SafeVote/Reconcile/ChannelSelection.lean) preserves the multiplicity of every winning remote tracker. [ChannelCommand.office_matched](../SafeVote/Reconcile/ChannelCommand.lean) ties these checks to the parsed request and verified tally and requires the check of effective channel rulings to succeed. The [signed example](../tests/private-canvass.ts) exercises a wrong reason with identical winners and totals.

The office supplies trusted pins, identity records, grant times, complete off-channel inventories and valid reviews. Two identifiers for one person can still defeat a person-level guarantee. The checker sees registration openings. Private selection and the count of paper returns remain separate from this remote tally. See the [privacy design](private-replacement.md).

The [two-voter public replay](private-replacement.md#public-verification-of-a-private-selection) checks a signed commitment to all three admissions and their encrypted assignment. [`Hidden.verify_ok`](../SafeVote/Reconcile/HiddenVerify.lean) shows that acceptance entails the pinned inventory, both role signatures and the disjunction check on the derived alternatives. [`Hidden.alternative_relation`](../SafeVote/Reconcile/HiddenRelation.lean) relates actual witnesses for one alternative to the schedule and both encrypted totals computed by the selection rule. Proof extraction, privacy against auxiliary information and the completeness of the books at collection remain assumptions. This research target runs separately from the Format 2 tally.

The [five-channel replay](private-replacement.md#public-verification-across-five-channels) uses seven signed examples. [`ChannelProof.accepts_product`](../SafeVote/Reconcile/ChannelRule.lean) ties the product for a matching profile to the original private winners. [`validatedLabels_eq`](../SafeVote/Reconcile/ChannelSources.lean) equates the labels computed from checked inputs with those supplied by the sources. [`verify_ok`](../SafeVote/Reconcile/ChannelVerify.lean) gives the two pin matches, eight distinct role keys, signature checks and proof check on the alternatives derived from the close and totals. Correct compilation of the encrypted catalogue and secrecy of its openings remain custody assumptions. The [position tests](../tests/ChannelPositions.lean) establish which positions can win. Computational privacy and witness extraction remain unproved.

The [paired receipt experiment](private-replacement.md#a-receipt-that-hides-later-activity) compares A and B returning with identical turnout, times and totals. [`statement_publish`](../SafeVote/Reconcile/ReceiptPacket.lean) connects each honest branch to the opening of the return bit and the sum for the fixed Yes, Yes, No profile. [`commit_change`](../SafeVote/Reconcile/ReceiptMask.lean) preserves the commitment under a reversible change of mask given a logarithm of the second base. [`witness_indistinguishable`](../SafeVote/Reconcile/ReceiptSchnorr.lean) matches the actual proof transcripts by a permutation of five scalars. [`equal_views`](../SafeVote/Reconcile/ReceiptEquality.lean) combines those changes for the signed observer bytes with and without the first receipt. Equal probabilities follow for independent uniform masks and proof coins. Faithful private projection, the random source and signer behavior are assumptions. The current public Format 2 handle still links replacements.

## What the hosted service tests establish

The following checks run outside Lean. They add no formal claim about WebAuthn, identity proofing, cryptographic secrecy, database durability or managed infrastructure.

### Format 2 rehearsal

- [Virtual authenticator tests](../tests/test_organizer_account.ts) exercise passkey registration, separate accounts, sign-out and sign-in on the Format 2 dashboard. [Enrollment](organizer.md#voter-lists-and-invitations) uses synthetic assignments. The browser origin and platform remain trusted. [Federation tests](../tests/test_federation.ts) use synthetic sandbox tokens. No provider identity establishes an elector’s eligibility.
- [Retained history tests](../tests/test_retained_store.ts) cover a committed change followed by a failed retention write, older retries after further changes, primary rollback, and a lost copy before signing. [Lean checks the prefix](../SafeVote/Format2/AdmissionPrefix.lean). The database writes, process lifecycle and [device availability decisions](../scripts/dev/device-gate.ts) are tested host code. The local freeze marker detects loss of the primary freeze even when every signed byte survives. The [storage codec](../remote/format2/prefix-delta.ts) and marker are tested host code. Joint rollback remains undetectable and the marker is not a signed close.
- The [Format 2 writer handoff test](../deploy/postgres/test-transfer.ts) pauses a witness while a ballot is pending. After the transfer, the former login cannot complete the write. The new writer resumes the pending slot and exact retries return the original signed histories. A second election moves after closing. The test compares all seven journal stages byte for byte and replays the same result with signing disabled.
- The [handoff refusal tests](../deploy/postgres/test-transfer-refusals.ts) compare all five election tables and the retained copy before and after a rejected transfer. They cover a missing source election, an older signed history, an occupied destination and attempts to reactivate the retired writer. The [handoff](hosting.md#format-2-writer-handoff) assumes a trusted owner and a single available database. It gives no cross-cluster failover guarantee.
- [Prefix storage tests](../tests/test_prefix.ts) reopen full and compressed histories, compare exact signed bytes and race an append against a freeze. They reject a lost marker while the freeze flag remains. A live reader also detects removal of both. A fresh reader cannot distinguish that rollback from an earlier open copy.
- [Archive tests](../tests/test_poll_archive.ts) and the [standalone command test](../tests/test_archive_command.ts) check recovery of a single-question poll from an independently retained summary and a signed record. Recovery rechecks the exact bytes and approved pre-close head. The summary alone cannot restore the record.
- The [publication command](../publication/cli.ts) checks both pins and the retained poll summary through the same Lean-backed [archive recovery](../remote/format2/poll-archive.ts) before releasing an anchor. The [commitment encoding](../publication/commitment.ts) is host code outside the Lean proof boundary.
- [Publication tests](../publication/test.ts) check tamper detection on a local hash-chained log and a static directory. They add no claim about any external target.

## What the protocol models establish

The Lean theorems above are about what a verifier computes from a finished record. The [protocol models](../specs/README.md) are about how a record is made while requests arrive twice or at once, replies are lost, processes stop, the clock passes the deadline, a second writer appears or a witness loses its files. Each Quint module specifies its own bounds and assumptions. Some explore a proposed rule. Others have traces that run against the recorder or tests of the corresponding service operations.

| Result | What it covers |
| --- | --- |
| Proved for every size | Two different closes are never both certified. Certified prefixes are ordered by extension. A certified close contains every certified prefix. [Lean's kernel checks the proof](../specs/proofs/witness.lean) on its standard axioms, for any set of witnesses whose quorums pairwise share an honest witness. |
| Every state at a bound | The [Format 2 retention model](../specs/retention.qnt) checks six invariants in 5,750 states with a monotonic retained copy. The [writer transfer model](../specs/writer-transfer.qnt) checks six invariants in 515 states. The [guarded freeze model](../specs/guarded-freeze.qnt) checks nine invariants in 1,737 states. The [ledger binding](../specs/close-binding.qnt) checks six in 174 states. The [first close signature](../specs/guarded-close.qnt) checks seven in 372 states and the [canvass and witness model](../specs/guarded-canvass.qnt) checks six in 829 states. The [guarded count](../specs/guarded-tally.qnt) checks seven in 425 states. The [frozen count handoff](../specs/frozen-count-handoff.qnt) checks six invariants in 1,908 states. The three-of-four witness instance also checks its quorum structure. |
| Simulated | The same invariants on larger instances, by random runs from a fixed seed. |
| Expected violations | The [weaker variants](../specs/README.md#expected-violations) must reach their specified counterexamples. For example, a comparison limited to the frozen head can miss a different signed count row. |

The [Format 2 writer transfer model](../specs/writer-transfer.qnt) explores one handoff between two logins, including a witness reply that arrives after the transfer. It checks that only the current writer can complete the pending slot, earlier receipts stay fixed and retries return the stored response. The model assumes an atomic database transfer and abstracts authentication and Lean verification. It excludes freeze, the close journal, database rollback and eventual completion.

The [Format 2 recording test](../specs/mbt/revision-rival-runner.ts) holds a witness reply while two valid ballots compete for the same revision. It checks which trackers the witnessed history contains before and after commit, the rival's refusals, and the exact reply on retry after restart. SQLite and PostgreSQL each exercise both arrival orders across three witness schedules. The tests use stored signatures and the ordinary recorder. Six [supervised schedules](../specs/mbt/guarded-revision-rival.ts) on each database also check a rival on a second connection, uncertain intake and witness grants, and recovery from saved signature parts. They reopen the same writer’s stores after an injected error. Final counted and excluded statuses have [separate signed tally cases](../tests/format2-receipt-cases.ts).

The exhaustive results establish safety within the modeled bounds and depend on the Quint translation and model checker.

## Receipt and observer decisions

[Pending.confirms_receipt](../SafeVote/Format2/Pending.lean) connects the receipt verdict to the authenticated ballot and the requested revision. The response to a cast must stop at that append. A later history may include further entries. [AdmissionReceipt.signed_presence](../SafeVote/Format2/AdmissionReceipt.lean) identifies the accepted entry under the witnessed checkpoint. [Receipt.signed_outcome](../SafeVote/Format2/Receipt.lean) ties the selected row to the signed ballot header and counted set at the ordinary close. The [shared selector](clients.md#look-up-one-saved-receipt-locally) requires a unique tracker and matching revision.

[ObserverContinuity](../SafeVote/Format2/ObserverContinuity.lean) proves that a successor follows the saved approval, a signing rotation preserves the office key and observer labels, and a label match uses the supplied envelope. The host passes the exact authenticated envelope and retains the previous approval locally. The proofs assume the caller supplies the correct prior state. [Connected signing tests](../tests/test_connected_signing.ts) cover an older check finishing after a key change.

The [history tool](../SafeVote/Format2/ObserverHistoryCommand.lean) and [office tool](../SafeVote/Format2/ObserverApprovalCommand.lean) generate the bytes to sign and check the resulting public files in Lean. OpenSSH holds the signing key and enforces the office’s allowed signers. [History tests](../tests/test_observer_history.ts) · [Office tests](../tests/test_observer_authorization.ts)

## Verifiable shuffle

A candidate who filed as a registered write-in appears by name. [`contest_registered_fields`](../SafeVote/Format2/ChoiceDefinition.lean) proves the signed declaration requires policy approval, one mark column per listed option and zero text ciphertexts. The [signed election test](../tests/test_registered_tally.ts) places Lee Rivera first on the ballot and second in the count. It follows the counted tracker through the signed header to the two encrypted marks and empty text field. A newly signed count that awards the vote to the other candidate fails with `tally.combine`.

For encrypted write-ins the [signed contest proof](../SafeVote/Format2/ChoiceDefinition.lean) fixes the slot count, byte bound and mark and text widths. The ordinary profile retains its zero-text guarantee. [Admission](../SafeVote/Format2/ContestProof.lean) checks both group elements of each text ciphertext and the nonidentity pad. [Selection.signed_digest](../SafeVote/Format2/MixInput.lean) identifies the header slot and tracker for the digest used to read that counted part. [BlockSource](../SafeVote/Format2/MixInputSource.lean) fixes the order of the marks followed by text chunks, including the positions occupied by identity padding for absent contests.

The [signed example](../tests/test_open_tally.ts) exercises decryption, name reporting and the independent sum of mark columns. The general theorem that a whole row survives every shuffle and opening currently covers marks-only layouts. The connection from an encrypted text row through to the final named total still relies on the executable checks and their individual proofs.

[WitnessedMix.Verified.suffix](../SafeVote/Format2/WitnessedMix.lean) proves that the later checkpoint preserves the closed prefix and that the exact mix and opening entries follow it in order. The [compiled test](../tests/WitnessedMix.lean) extends a 16-entry history with two stages and two guardian reports. It verifies both shuffle proofs, recovers the write-in A at row index 2 and refuses the same proofs when the initial rows are reversed. Another fixture authenticates signed opaque bytes and fails proof replay. Both fixtures supply a synthetic unit and tracker list.

The [ballot-report theorem](../SafeVote/Format2/BallotsRow.lean) binds each audit ID to its supplied final ciphertext row. In the [control case](../tests/BallotsRow.lean) a canvass member signs two different plaintext claims for the same audit ID. Both signatures authenticate, so every mark still needs its decryption check. The [open count checker](../SafeVote/Format2/OpenCountRow.lean) authenticates the quorum on a canonical statement. The [combined integer preview](spec/10-tally.md#combined-integer-preview) recomputes every open total from verified ballot reports and compares it with the corresponding signed sum.

Lean authenticates the [signed integer mix stages](../SafeVote/Format2/MixRow.lean). The `body_fields` theorem fixes the canonical body as the signed fields followed by the signature. [Independent vectors](../tests/mix-row-vectors.ts) cover two linked stages, a duplicate guardian, altered signatures and ciphertext dimensions, substituted input and a point outside the group. The [integer proof decoder](../SafeVote/Format2/ShuffleProof.lean) proves exact re-encoding, field lengths and scalar and subgroup checks. [ShuffleTranscript](../SafeVote/Format2/ShuffleTranscript.lean) derives the generators and reconstructs the public commitments. Its `Verified.exact` theorem connects the decoded bytes to the computed full-width challenge. The [signed chain test](../tests/ShuffleTranscript.lean) demonstrates that a genuine signature on a proof from another stage cannot authorize that stage. The [source proof](../SafeVote/Format2/MixInputSource.lean) tracks the initial ciphertexts back to the admitted parts of the closed election.

For the binary integer preview, [Checked.sources and Checked.atUnit](../SafeVote/Format2/OpenTallySound.lean) link the participating counted ballots to the exact sequence of verified units. A missing contest in a merged unit contributes identity ciphertexts. For units with marks only, given bounded plaintexts encrypted in those matrices, correct permutation and reencryption at each checked stage, and truthful registered guardian factors, `Opened.contributions` proves the signed plaintext rows preserve every original row with its multiplicity. [Checked.sum_contributions](../SafeVote/Format2/OpenSumSound.lean) identifies the signed sum for each open report and the exact participating counted ballots behind its groups. Under the stated encryption, size and guardian assumptions, `SumContribution.honest_column` gives the corresponding sum of plaintext marks. These assumptions describe the cryptographic statements behind the accepted proofs.

[ShuffleOpening.opened_rows_perm](../SafeVote/Format2/ShuffleOpening.lean) proves that opening the final ciphertexts recovers a permutation of the complete plaintext rows, including repeated ballots. It assumes certified ceremony keys, bounded encrypted inputs, one permutation of entire rows per stage, a reencryption mask for every cell and truthful threshold factors with a bounded opening. The [proof controls](../tests/ShuffleOpening.lean) include a pair of rows whose columns separately have the right totals but whose marks have been paired differently. The [algebraic extractor](spec/shuffle-transcript.md#what-extraction-proves) derives that stage relation from spanning fork equations given binding and a successful identity test. Its premises include the equations for the same coefficients across every column. A single accepted proof supplies one transcript. Deriving a probability bound from the Fiat–Shamir challenge distribution remains outside this theorem.

The [open-count comparison](spec/14-test-vectors.md#open-count-disagreement) can also be studied directly from the two verified reports. [`locate`](../SafeVote/Format2/OpenColumnPosition.lean) finds each recounted mark in its actual ciphertext row with the selected guardian factors, including detached files. [`column_of_count` and `column_product`](../SafeVote/Format2/OpenColumnProduct.lean) give a trace in unit, chunk and ballot order and prove that its unmasked product encodes the recounted total. `accepted_iff_preserved` proves that the comparison passes exactly when this product equals the corresponding product of unmasked grouped ciphertexts in every column. The [seeded exchange test](../tests/ChapterTen.lean) checks that a shuffle pairing marks from different ballots fails even when all totals agree.

At `6d85137c`, [`OpenDecrypt.same_inputs`](../SafeVote/Format2/OpenInputAgreement.lean) proves equality of the initial column products across the entire derived plan. It follows the final counted ballots through [unit assignment](../SafeVote/Format2/OpenAssignment.lean), [contest selection](../SafeVote/Format2/OpenUnitSource.lean) and [grouping](../SafeVote/Format2/OpenBatchProduct.lean). No cryptographic soundness premise is needed for this step.

For the SVU1 opening path, [`OpenDecrypt.comparison`](../SafeVote/Format2/OpenInputAgreement.lean) proves agreement given a common election exponent, [sound shuffle statements and correct cell masks](../SafeVote/Format2/OpenUnitsProduct.lean) and [correct aggregate masks](../SafeVote/Format2/OpenSumProduct.lean). The exponent is a mathematical witness. [`correctMask_of_shares`](../SafeVote/Format2/OpenCellMask.lean) derives a cell mask by interpolation given the ordered shares, their polynomial relation and the group and threshold conditions. The inference from accepted cryptographic transcripts to the required relations remains open.

The [research implementation](../engine/shuffle.ts) provides an independent check of the equations. A mixer re-encrypts and reorders rows of ciphertexts and proves that it did, by the proof of Terelius and Wikström. [Its tests](../tests/test_shuffle.ts) shuffle rows honestly in groups of three different widths, refuse each deviation by the check that should refuse it, and decrypt small cases to find the input's ballots in the output, each whole. The [Verificatum vectors](../tests/shuffle/README.md) exercise the research equations on 512-bit parameters. The tests reproduce both sets of announcements, detect an altered response and reproduce a 9,600-byte SafeVote research transcript in isolated processes. The Format 2 integer verifier has its own 4,096-bit test above.

Unlike the selection, contest and share proofs, this proof is an argument. An accepted proof shows a correct shuffle only while the mixer cannot find a discrete logarithm among the key elements, which every verifier hashes into the group itself. Two tests forge accepted proofs where those logarithms are known. One changes the totals. The other keeps every total and regroups the marks into different ballots, which a comparison with the totals counted by addition would not show. A long list is tested for membership as a whole, and a list with an element outside the group passes with probability at most 2^-128 over a hash of the list. The [mixer review](measurements/mixer-timing.md) identifies secret-dependent memory accesses.

## Threat model and evidence

| Host action or threat | Consequence and outstanding obligation |
| --- | --- |
| Host changes a manifest or reuses an election ID | The plaintext tally model checks the supplied election ID. A deployment needs authenticated immutable election parameters and cryptographic binding of records to that exact manifest. |
| Host omits, adds, replays or relabels records | The proof counts the given input. Record-ID uniqueness is batch-local. Eligibility, one effective vote per voter, inclusion, and cast-versus-challenged evidence need an authenticated intake protocol. |
| Host splits an election into precinct batches | Additivity is a mathematical property of counts. A canvass also needs common contest definitions, disjoint and complete batches, and validated roll-up evidence. The tally model provides no certified batch merge. |
| A voting device observes or alters plaintext | The device sees the voter’s choices before encryption. Cast-as-intended verification, secrecy against corrupt devices or trustees, coercion resistance, logging controls and accessibility require explicit design and evaluation. |
| A submitted ciphertext has a valid group element but encodes an invalid choice | The Helios model checks public arithmetic for one selection. A complete verifier must check the election/key context, ballot inclusion, per-selection and contest-limit proofs, trustee proofs and the resulting plaintext tally. |
| A trustee loses a key, or multiple trustees collude | Select a threshold and corruption model, prove the protocol properties under it, and test recovery ceremonies and availability. The IACR documented a key-loss incident in an actual Helios election. [IACR account](../references/helios/election-update-2025.html) |
| Election authorities need evidence independent of software | A local recomputation cannot establish voter intent or chain of custody. An independently checkable election record or a voter-verifiable paper record with an appropriate audit must be designed into the overall system. |

A separate verifier should be able to check the full election transcript against a written cryptographic specification and shared test vectors. The [public tally verifier](spec/tally-wire.md) checks the signed test record. Independent implementations and scrutiny of the complete election process remain important. The [remote rehearsal](remote-design.md) exercises digital return with test identities. The following public-election references are background. Active software tasks are maintained in the master plan. [Remote channel scope and first acceptance example](../MASTER_PLAN.md#remote-internet-casting)

## Public-election rules

Count totals have a narrower meaning than a legal result. The [plaintext tally model](#earlier-tally-and-interoperability-models) permits abstention, rejects malformed input batches and expects previously adjudicated records. Raw overvotes, write-ins, provisional and cured ballots, voter-specific district styles, revoting and tie resolution require explicit rules. Ranked-choice transfers, proportional seat allocation and multi-round outcomes need different counting specifications. Selecting a rule, setting its jurisdictional parameters and proving its accounting properties are independent of the client language.

For a US target, establish the state's authority for electronic return by the intended voters and document the boundary of the system submitted for evaluation. VVSG 2.0 §14.2-E requires isolation from external networks. The EAC's cryptographic E2E process evaluates voter intent, recording, publicly verifiable tabulation and receipt disputes. The [public record](private-replacement.md#what-the-current-public-record-reveals) links revisions of a ballot. [Private replacement](private-replacement.md) remains an open design problem. Federal use also requires a permanent paper record with manual audit capacity. The West Virginia study traces the separate question of how a county could count and recount a remotely returned ballot. [VVSG 2.0, §14.2-E](https://www.eac.gov/sites/default/files/TestingCertification/Voluntary_Voting_System_Guidelines_Version_2_0.pdf#page=241) · [EAC protocol evaluation](https://www.eac.gov/voting-equipment/end-end-e2e-protocol-evaluation-process) · [HAVA §301](https://uscode.house.gov/us/usc/t52/s21081/) · [Federal deployment case](us-federal-election.md)

For an EU target, identify the Member State, level of election, permitted voting channel, electoral law and evaluation authority. The European Commission services' compendium surveys practices. The Council of Europe's CM/Rec(2017)5 provides standards for e-voting, including independent evaluation. They are separate institutional sources. No jurisdiction-specific conformity or certification assessment has been performed for SafeVote. [Commission compendium](../references/standards/ec-compendium.pdf) · [Council of Europe recommendation](https://search.coe.int/cm?i=0900001680726f6f)
