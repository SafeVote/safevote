# Protocol models

Lean implements ballot preparation, admission and the public verifier. Its proofs cover specific computations, including how a signed append preserves the prior log. Quint models how the service coordinates those operations while requests arrive twice or at once, replies are lost, processes stop, the clock passes the deadline, a second writer appears or a witness loses its files.

Most [Quint](https://quint-lang.org) models transcribe the checks in the running code. The [assignment recovery model](assignment-recovery.qnt) explores a proposed design for replacing an organizer after access is withdrawn. Its exhaustive results apply only to that design. Seven traces exercise the local assignment stores. Three more check a pending credential replacement during handover. The tables distinguish three kinds of evidence.

| Result | Meaning |
| --- | --- |
| Proved for every size | The property holds for every value of the model's constants. Lean's kernel checked the proof on Lean's standard axioms. |
| Every state at a bound | A model checker visited every reachable state of one small instance. Larger instances are not covered. |
| Simulated | Random runs of a fixed length. A violation that needs an unlucky interleaving can be missed. |

All of them are statements about the models. The [model-based tests](#how-the-models-are-tied-to-the-code) are what connect a model to the code.

## What is modelled

| Model | Code or design it describes | Left out |
| --- | --- | --- |
| [release.qnt](release.qnt) | Proposed [release review and emergency repair](../docs/change-management.md) through a fresh ballot after repair or a terminal close | Authenticating the actors, implementing deployment, simultaneous loss of all retained copies and repeated incidents |
| [device-grants.qnt](device-grants.qnt) | [Two commits before the key call](#two-commits-before-the-key-call) across the voter and unlock folders | One enrolled envelope, two openers and valid messages. Each spend is atomic. The optional checkpoint must survive independently. |
| [guarded-restart.qnt](guarded-restart.qnt) | [One authorized restart](#one-authorized-restart) of a retained voting key before signing | One guarded assignment and two competing processes. The custodian’s grant and the signing checkpoint survive local restores. |
| [draft-check.qnt](draft-check.qnt) | [Challenging a sealed draft](#challenging-a-sealed-draft) before signing | One voter and two fresh seeds. Equality of byte strings represents exact recomputation. |
| [voter-signing.qnt](voter-signing.qnt) | [Restarting a voter’s terminal](#restarting-a-voters-terminal) with a one-use signing key and an independent retry slot | One assignment and revision. Validation, encryption and durable commits are abstract. No reissue or coordination across devices. |
| [admission-signer.qnt](admission-signer.qnt) | [Signing a supervised admission](#signing-a-supervised-admission) with one signer file bound to the pending reservation | One writer generation, one exact request and two keys. Authentication, verification and the freshness of custody are assumptions. |
| [append-winner.qnt](append-winner.qnt) | [Saving the first verified witness reply](#saving-the-first-verified-witness-reply) in [reservation custody](../remote/format2/reservation-custody.ts) before primary commit | One original writer, one reservation, two outstanding calls and one possible handoff. Verification and authentication are inputs. |
| [append-ack.qnt](append-ack.qnt) | [Recovering a committed recording](#recovering-a-committed-recording) before the independent journal has acknowledged it | One exact reservation, one guarded writer and two adjacent signed histories. |
| [displacement-approval.qnt](displacement-approval.qnt) | Proposed [one-time approval of a key change](../docs/spec/interrupted-recovery.md#approve-a-key-change-once) after a different ballot used the voter’s revision | One case, one handle and two callers in a scheduled or manual poll. The model assumes verified evidence, consent, independent review and a retained reservation that survives journal rollback. |
| [displacement-cases.qnt](displacement-cases.qnt) | [Two cases for one voter](#two-cases-for-one-voter) with competing or identical amendments | Proposed rule. One election, one handle, two case IDs, two ballot revisions and an independent journal. |
| [assignment-recovery.qnt](assignment-recovery.qnt) | Proposed recovery of registrar and operator assignments from an independent checkpoint | Authentication, how the authority keeps its checkpoint durable and the implementation of the proposed service |
| [access-withdrawal.qnt](access-withdrawal.qnt) | [Role withdrawals after joint rollback](#what-if-both-role-files-roll-back) | One bound poll, a fixed successor per role and a protected third copy of the assignment digest |
| [observer-review.qnt](observer-review.qnt) | [Reviewing an observer notice](#can-a-reviewer-tell-which-observer-notice-is-current) across a key change or two signed successors | One authenticated root, one office and three revisions. The reviewer protects the register. No signature implementation or delivery guarantee. |
| [observer-distribution.qnt](observer-distribution.qnt) | [Pausing distribution after a restore](#can-a-restored-register-hide-a-pause) | One authenticated successor and a separately retained reviewer register. Only paired operations are covered. |
| [observer-pause.qnt](observer-pause.qnt) | [Independent pause record](#what-if-both-registers-are-restored) | One pinned approval and register pair. An independent authority must retain and report a stop even if both files roll back. |
| [roster-approval.qnt](roster-approval.qnt) | [Consuming a signed roster approval](#consuming-a-signed-roster-approval) at enrollment | Two callers, two possible commits and a current local journal. Staging, cryptography and device delivery are outside the model. |
| [roster-binding.qnt](roster-binding.qnt) | [Closing enrollment for a poll](#when-is-enrollment-closed-for-a-poll) across a crash or restore | One spent claim, two protected polls and an older unprotected poll. Paired restores assume a reviewer has retained the binding. |
| [roster-enrollment.qnt](roster-enrollment.qnt) | [Releasing enrollment requests](#when-can-the-organizer-contact-the-devices) after two separate commits | One account, one registrar key and two approved scopes. The custodian stays current. Device delivery is outside the model. |
| [roster-recovery.qnt](roster-recovery.qnt) | [Proposed registrar rotation and journal recovery](#proposed-registrar-rotation-and-journal-recovery) for one stable election reference | Two authenticated keys, two roster versions and at most two claims. Independent custody, voter eligibility and delivery are assumed or out of scope. |
| [management.qnt](management.qnt) | [Organizer access](../remote/organizer/management.ts) during role withdrawal and supervised restart | Account authentication, durable storage failures and the contents of a signed operation |
| [guardian-exchange.qnt](guardian-exchange.qnt) | [When guardians can sign](#guardian-exchange) after checking the private shares sent to them | Authenticated public rows and private check results are inputs. Transport, key custody and complaint adjudication are outside the model. |
| [recording.qnt](recording.qnt) | [Format 2 local recording](../remote/format2/store.ts), including reservation before signing, optimistic head checks, recovery and exact retries | Authentication and byte checks are Lean verdicts. Storage rollback, witness equivocation, clock policy and liveness are outside the model. |
| [retention.qnt](retention.qnt) | [Checking replies and recovery](../remote/format2/retained-store.ts) against a [separate history and freeze marker](../remote/format2/prefix.ts) | One reply in flight. The retained copy can be unavailable but never rolls back. Lean verification and primary commits are atomic. |
| [admission-window.qnt](admission-window.qnt) | [Voting window](#format-2-voting-window) for a signed Format 2 definition. Two locked checks, retries, restart and freeze. | One slot, two candidate packets, four clock readings. The model assumes an authenticated schedule and intact storage. |
| [clock-retention.qnt](clock-retention.qnt) | [Keeping a cutoff across a restore](#retaining-the-clock-across-a-restore) when the witnessed ballot history stays the same | One scheduled poll, one writer transaction at a time and a retained clock that cannot roll back. |
| [clock-repair.qnt](clock-repair.qnt) | [Moving a stopped primary clock forward](#repairing-a-stopped-clock) after an interrupted write | One original writer, independently reviewed evidence, zero or one acknowledged append and atomic per-store commits. |
| [reservation-journal.qnt](reservation-journal.qnt) | [Keeping an unsigned reservation](#retaining-a-reservation-across-a-restore) independently of the signed history and checking which writer may finish it | Experimental policy. One slot, two possible packets and one writer change. The journal cannot roll back. |
| [guarded-freeze.qnt](guarded-freeze.qnt) | [Extending custody through freeze](#extending-custody-through-freeze) to the first permitted close-signing request | One writer, one freeze target and at most one new ballot. The independent journal and retained copy survive a primary restore. |
| [close-binding.qnt](close-binding.qnt) | [Binding one close ledger](#binding-one-close-ledger) to a frozen recorder before signing | One writer and two competing ledger identities at the same frozen head. The independent authority survives primary rollback. |
| [guarded-close.qnt](guarded-close.qnt) | [Choosing a voting close response](#choosing-a-voting-close-response) after an acknowledged freeze | One writer, one signer call at a time and two valid randomized replies. The model stops at the derived canvass request. |
| [signer-provisioning.qnt](signer-provisioning.qnt) | [Recovery before the first signing request](#provisioning-a-signer-before-its-first-request) after creating an empty checkpoint | One frozen scope and two candidate signer identities. A separate authority must retain its decision across a restore of both local files. |
| [voting-signer.qnt](voting-signer.qnt) | [Recovering a voting or canvass signature](#recovering-a-voting-close-signature) before the recorder saves it | One writer generation and one independently checkpointed key operation per role. The canvass signer also binds the acknowledged voting row. |
| [channel-precedence.qnt](channel-precedence.qnt) | [Following a private ruling into the public count](#following-a-private-ruling-into-the-public-count) | Two handles, three witnessed remote ballots, one provisional return and a fixed channel order. |
| [guarded-canvass.qnt](guarded-canvass.qnt) | [Releasing a verified close](#releasing-a-verified-close) after canvass and witness acknowledgment | One election, either voting winner and two valid replies per downstream request. |
| [checkpoint-signer.qnt](checkpoint-signer.qnt) | [Recovering checkpoint signatures](#recovering-checkpoint-signatures) between the intake and witness calls | One close or count checkpoint, two keys in order, one writer generation and an independent record of signer progress. |
| [guarded-tally.qnt](guarded-tally.qnt) | [Signing a complete count batch](#signing-a-complete-count-batch) and witnessing the tally | One verified close, an external guardian response, two ordered count rows and competing signatures for the first. |
| [count-signer-fence.qnt](count-signer-fence.qnt) | [Fencing an independent count signer](#fencing-an-independent-count-signer) through a crash or writer change | One fixed election and request, one signing slot and a trusted outside checkpoint. |
| [count-prefix-ack.qnt](count-prefix-ack.qnt) | [Acknowledging a count prefix](#acknowledging-a-count-prefix) after a row append or final compaction | Two ordered rows and a separate durable observation of the recorder’s progress. |
| [frozen-count-handoff.qnt](frozen-count-handoff.qnt) | A [handoff during a frozen count](#handoff-during-a-frozen-count) with a nonempty, incomplete prefix of signed rows | Up to four contests on one reachable primary. A [separate proposal](#loss-during-a-frozen-handoff) covers database loss during the move with two of three contests signed. |
| [primary-loss.qnt](primary-loss.qnt) | Proposed rules for resuming Format 2 voting on a different primary after database loss | The independent fence and complete recovery evidence are assumptions. No implementation or availability claim. |
| [writer-transfer.qnt](writer-transfer.qnt) | A [Format 2 writer change](../deploy/postgres/transfer.ts) between two logins in one PostgreSQL database | Authentication, signatures and the database lock are abstract. Freeze, the close journal, database rollback and progress are outside the model. |
| [freeze.qnt](freeze.qnt) | [RecordingStore.freeze](../remote/format2/store.ts), the reservation check in the write transaction and retries across freeze | One coordinator. The verified head is an exact prefix. Storage rollback and publication are outside the model. |
| [reissue.qnt](reissue.qnt) | The [recording store](../remote/format2/store.ts) when a ballot races a signed credential change, with the [reissue admission rule](../SafeVote/Format2/Admission.lean) | One handle and at most one replacement. The model assumes valid issuer and reviewer signatures and omits counting. |
| [witness.qnt](witness.qnt) | A standalone study of honest quorum intersection, live prefixes and terminal closes. The example uses three of four witnesses. | Signatures and storage implementations. A board is a name in a tree of prefixes. |

Each file describes its assumptions. The models include the following failures.

| Model | Failure actions |
| --- | --- |
| release | An author approves their own change, a different diff, configuration or artifact is installed, a frozen baseline changes, or a stale restore happens after reconciliation. |
| deviceGrants | Two openers may read the same envelope. Either can stop between the two spends. Old unspent copies can return between commits. With the optional checkpoint, both local folders can roll back repeatedly. |
| draftCheck | A voter can cancel during sealing, checking, signing or transfer to an independent checker. The signing worker can fail to retire. A late reply may arrive while a new draft is underway. |
| voterSigning | Two terminals open the same vault. A process stops before or after signing, saving or sending. The recorder can accept the ballot and lose its reply. A second reader can still hold the saved packet after the first clears it. |
| admissionSigner | Two callers can compete to open a signer or claim the same key. The signer can stop during a call, lose a local commit or lose the complete reply before the recorder saves it. A fence can arrive while the key is in use. |
| appendWinner | A verified reply can be lost before custody saves it or the primary can stop after that save. Two different valid notes can race. A fence, a missing reservation, an altered credential or a substituted note can interrupt the operation. |
| appendAck | A witness signs once. The primary commits and the process stops. The operator can lose the reply to either recovery write or lose writer authority before acknowledgment. |
| displacementApproval | Two callers race to use one approval. The reviewed head, writer, credential, pending work or freeze state can change. A restart can expose an older decision journal. |
| displacementHandoff | An older journal still shows the exact reservation and spent approval. It can omit a signer checkpoint, a retained note or the successor’s authorization. |
| displacementCases | Two approvals can race at the same head. A fresh review can name a new key and head while still disputing the same ballot revision. |
| assignmentRecovery | A local copy can lag behind the authority, disappear or return with stale or conflicting assignments. A caller can try a retained grant after a restart. |
| assignmentSigner | After a registrar handover, both role files and their separate digest agree. The admission signer’s journal can be permanently lost before the recorder receives the note. |
| accessWithdrawal | A supervisor can stop after either of the first two commits. Both local files can return to an earlier assignment or a different assignment at the same serial. |
| observerReview | Another reviewer may advance the register first. The office can issue competing approvals or withhold one. A restart loses an unrecorded review. |
| observerDistribution | The distributor can repeatedly restore an older copy. A crash can separate the two commits. The reviewer keeps the first commit independently. |
| observerPause | A reviewer can crash around the durable interlock and three database commits. A publisher may have an earlier answer. The database copies can roll back together. |
| rosterBinding | A crash and a complete local restore can leave the same gap. Explicit resolution checks the original protected poll and the provenance of the reviewed checkpoint. |
| rosterEnrollment | The process can stop between commits or before dispatch. A roster correction, key withdrawal or restored local journal can block the caller. |
| rosterRecovery | A signed approval may outlive a key or roster change. The local journal may lag or return to its initial state. A control also rolls back the independent checkpoint. |
| rosterApproval | Two callers see an unused approval. Either can reach the lock first, a grant can expire and either reply can be lost. |
| management | A lookup can finish after revocation. A request can retain an old grant while the binding drains. Work already started can finish. |
| guardianExchange | A share can arrive twice, fail a private check or be lost in a restart. A complaint ends the attempt. |
| recording | Two workers competing for the same head, identical and rival submissions, stale requests, lost or malformed witness replies, restart and a lost answer after commit. |
| retention | Retention fails after a commit or freeze, a reply is lost, or a restored primary has different history or lacks the freeze at the same head. |
| clockRetention | A retained write can fail, a transaction can stop between the two commits, or an older primary can return with exactly the same witnessed ballots. |
| clockRepair | A newer retained reading survives an interrupted repair. A stale review cannot authorize another write. A lost reply permits a checked retry without a new sample. |
| reservationJournal | A backup at the same signed head lacks a pending reservation, the journal goes offline, or a reply arrives after a writer change. |
| guardedFreeze | A reservation can win the race to freeze. Either independent store can become unavailable. The writer can be fenced or lose its transaction, and an older primary can return at the same head. |
| closeBinding | A rival ledger can be offered, a writer can lose its transaction or be fenced, and a same-head backup can lack the binding before or after acknowledgment. |
| guardedClose | A writer can stop after a request, a signature or a write. The primary can lose a row or hold a different valid response. An outage, a fence or a missing freeze can interrupt the signer. |
| signerProvisioning | A crash can leave an empty checkpoint, a signer file without a committed row or a checkpoint ahead of the signer. A restore can make an issued signer look unused. |
| votingSigner | A writer can lose authority between the grant, the key call and the reply. A crash can lose the signature before the signer saves it or lose the reply before the recorder saves it. |
| canvassSigner | A restored ledger can show an unacknowledged voting row, a different valid signature on the same voting close or a canvass statement derived from the wrong row. |
| channelPrecedence | Two reviewers may disagree or a private inventory may omit a superseded ballot. A signed ruling may name the wrong handle or give the wrong reason. A signed count may retain an excluded contribution or cite an earlier canvass. |
| guardedCanvass | A competing response can win while a signer is working. A retry can lose its local verification result or discover an acknowledged row missing from the primary. |
| checkpointSigner | The signer can stop during a key operation or between the two signatures. A competing request, a changed timestamp, a stale signer database or withdrawal of the writer’s authority can interrupt a retry. |
| guardedTally | A writer can be fenced during a callback. Two callers can sign the same row. A restart can interrupt either append or the replacement of both saved rows by their complete batch. |
| countSignerFence | The writer can lose authority after its request was sent. The signer can lose contact or crash before retaining a result, and a restore can shorten the local prefix at the same serial or roll all local state back together. |
| countPrefixAck | A recorder can stop between appending, recording an independent observation and replying. A restored copy can keep the same serial or final row while changing earlier progress. |
| frozenCountHandoff | A writer can stop partway through transfer. A restored copy can have the same frozen head and a different signed count prefix. |
| frozenPrimaryLoss | The database disappears before or after the ownership change. The original may return after B has used the replacement. |
| primaryLoss | The old database disappears after a witnessed head, an unsigned reservation, a commit or a freeze. The retained copy may still describe the previous step. |
| writerTransfer | A witness can reply after its writer retires, a transfer can present an old or conflicting copy, and a caller can retry a previously committed packet. |
| freeze | The coordinator may stop or be overtaken by a reservation or commit after inspecting the head. Proposals can finish after freeze. A restart loses the pending head check but keeps the freeze. |
| reissue | Either worker can reserve first. A key change can overtake an old proposal, a worker can crash after reservation, and both old ballots and amendments can arrive again after the key changes. |
| witness | A faulty witness signs every board, and the board operator can show any board to any witness. The negative controls add a second faulty witness or erase an honest witness’s state. |

## Properties

The first column names the invariant. Where an implementation test exists, the table or accompanying text identifies it.

### Proposed release controls

The [release model](release.qnt) follows one election through normal approval, freeze and one emergency repair. A proposal includes the exact diff, election baseline and artifact. A reviewer approves the proposal and a separate operator installs it. After voting begins, an emergency requires suspension. The operator compares restored evidence with the retained state. The election authority and the emergency reviewer each authorize resumption for that installation and comparison. The rollback and forward-repair scenarios then add a fresh ballot and checkpoint. A close keeps intake shut even when both decisions were already recorded.

| Invariant | What the check requires |
| --- | --- |
| `approvalCurrent` | An outstanding approval names the current proposal and the authority for this phase. |
| `independentlyDeployed` | Every installation matches a decision made by the appropriate reviewer and applied by a separate operator. |
| `frozenBaseline` | The active election stays on its frozen release through suspension. |
| `emergencyOnly` | Repair requires suspension and emergency approval. |
| `retainedContinuity` | Retained evidence stays fixed during recovery. Only an authorized new ballot and its checkpoint may extend it after resumption. |
| `reconciledBeforeResume` | The restored state agrees with the suspension evidence and reconciliation covers the installed repair. Resumption requires both roles. Another restore invalidates the comparison and both decisions. |

The model treats identities as authenticated and evidence as exact values. It assumes the retained copy survives independently. Voting history is represented by a small set of markers. These checks apply to the proposed process. The [retention model](#retaining-witnessed-histories) examines the storage protocol separately.

### Two commits before the key call

The [retained device](../remote/format2/device-retained-child.ts) needs the encrypted key in the voter folder and a matching grant in the unlock folder. After message validation, [`consumeDevice`](../remote/format2/device-vault.ts) rereads the encrypted key. It spends the unlock grant first, then the device grant. Each transaction compares the expected bytes and commits separately. Both must succeed before the key call.

If all processes stop between commits, the encrypted key may still be present. The spent unlock grant blocks a new opener. Neither file repairs the other. Restoring the old unlock folder at this point can allow a **first** signature. Once both grants have committed, restoring either folder alone cannot allow a second one.

The [two-folder model](device-grants.qnt) lets either folder roll back repeatedly while the same other folder stays intact throughout. In `competingTest` two openers spend the unlock grant after a restore, but only one spends the device grant. In `successiveTest` a second signature becomes possible even when the two restores happen separately and a voter tries to reopen unsuccessfully between them. Without an independent checkpoint, at least one fixed folder must therefore remain protected against rollback for the entire lifetime of the key. Separate paths alone give no such guarantee.

The [SQLite replay](mbt/device-grants.py) compares 31 observable states in five Quint scenarios. It starts fresh Node processes for the [storage calls](mbt/device-grants.ts), reads both committed files independently and kills one process between commits. One restored folder leaves a completed grant spent. Restoring both folders in succession allows another grant, even after a refusal between restores. The test stops at permission to use the key.

| Invariants | What the check requires |
| --- | --- |
| `oneGrant`, `oneCall`, `spentMarker` | At most one opener completes both spends and at most one key call starts. At least one spent marker survives a completed grant. |
| `orderedSpends`, `gapBlocks` | Counters stop at two. Key calls cannot outnumber device spends, and device spends cannot outnumber unlock spends. After a restart in the gap, the first grant stays blocked while the spent unlock marker survives. |
| `bothRequired` | Even in the rollback control, a second completed grant requires a restore of each folder. |

The ten two-folder scenarios start with one matching pair. They assume correct message and envelope checks, and replace only whole files between operations. The [storage tests](../tests/test_device_vault.ts) interrupt the first commit. The [device tests](../tests/test_device_resume.ts) exercise pre-opened copies and a restored voter folder.

#### An independent signing checkpoint

With `--checkpoint`, both local spends must finish before a process can spend the matching grant in [`signing-checkpoint.sqlite`](../remote/format2/device-vault.ts). The model remembers which process won for the checks below. The file stores only a random identifier until it is spent.

In `stepCheckpoint` both local folders may roll back repeatedly. Two processes can therefore complete both local spends. Only the one receiving a successful checkpoint reply can call the key, once. Its permission lives only in that process. Losing the reply or stopping after the spend can leave the voter unable to sign.

Six more scenarios cover competition, stopping before the spend, losing the reply, stopping after the spend, restarting the same caller, and restoring the checkpoint itself. In `checkpointRollbackTest` the first process still holds its permission when the second wins the restored grant. Both can sign.

`checkpointOrder` puts each checkpoint spend after both local commits and each call after a checkpoint spend. `oneSpend` and `oneCall` bound the independent spend and the call. `callerOnly` checks that any live permission belongs to the winner before a call. `lostBlocks` rules out a permission or call after an abandoned spend. These checks assume one correctly bound, atomic checkpoint shared by both processes, protected against rollback throughout. A third folder alone cannot establish that protection.

The [checkpoint replay](mbt/device-grants.py) compares 51 observations across five scenarios. After one Node process spends both local grants, the test restores those two files and starts another process. Both callers now hold the original checkpoint identifier. With the checkpoint intact, at most one process reaches dispatch. Killing that process after commit, either before or after its reply, leaves the other unable to sign. Restoring the original checkpoint as well lets both reach dispatch. The replay uses real SQLite spends and stops before calling a key.

### Challenging a sealed draft

After the voter challenges a sealed draft, the signing worker must confirm it has retired the draft. A second worker can then recompute the encryption. The voter can send the original commitment, seed and marks to an independent checker, including when the local result is a mismatch. The recipient may see those bytes as soon as the transfer starts. Cancelling a transfer or losing its reply still leaves the challenged draft retired. A voter who continues seals a new draft with fresh randomness. [Cast-as-intended contract](../docs/spec/11-cast-as-intended.md#111-draft-check)

The two-seed model checks eight invariants. A challenge and a signing request are exclusive for each commitment. Disclosure requires successful retirement and a local check. Each draft completes at most once, and late replies cannot revive an abandoned draft. Fourteen scenarios exercise those rules. The exhaustive reachability checks include a successful challenge disclosure followed by casting a fresh draft and an interrupted disclosure after the recipient gained access. [Model and scenarios](draft-check.qnt)

### Restarting a voter’s terminal

Two terminals can open the same [test vault](../remote/format2/device-vault.ts) before either signs. Each holds a different reviewed ballot. This model treats the [two commits](#two-commits-before-the-key-call) as a single successful claim and follows the packet through recovery. An invalid message fails before the claim. The same open [device](../remote/format2/device-child.ts) can then check a corrected message.

The [model](voter-signing.qnt) separates three ways a restart can go.

- Before the spend, `--resume` can open the original key again.
- After the spend but before the signed packet is saved, a crash can leave neither a usable key nor a packet. The model stops there.
- After the save, `--recover` can check the history or send the exact saved packet without opening the vault. The [voter session](../ui/format2-voter/session.ts) saves a verified receipt before clearing the [retry slot](../scripts/dev/holder-retry.ts). Clearing it leaves the signing key spent.

Suppose two recovery terminals have already read the packet. The first finds the ballot in the record, writes the receipt and clears the slot. The second can still send its cached copy. In `cachedRetryTest` that copy matches the first durable packet byte for byte. The second reader verifies its own exact reply and saves the same receipt. Its attempt to clear the slot conflicts, so it reads the slot again and finishes only after finding it empty.

| Invariant | What the check requires |
| --- | --- |
| `oneGrant`, `oneSignature` | At most one opener wins the claim and at most one composite ballot signing operation starts after enrollment, including across restarts. |
| `spentFirst`, `permanentSpend` | Every ballot signing operation follows a durable spend. A successful claim never becomes available again. |
| `cachedCopy` | A second reader retains only the original saved packet. If the slot has been cleared, the same ballot has a durable receipt. |
| `savedBeforeSend`, `exactRetry` | Every transmission and recording matches the first durably saved packet, even after another reader clears it. |
| `receiptFirst` | A receipt matches the recorded packet. Clearing a saved packet requires that exact receipt. |

The model assumes intact local storage, one atomic claim, one transmission at a time and correct verification of the assignment, ballot and receipt. It abstracts signed bytes as exact values. Restoring the entire grant can allow a second signature, as the rollback scenario shows. Key protection, availability and coordination with credential reissue are outside this check. The [vault tests](../tests/test_device_vault.ts) exercise the storage operation. The [device restart tests](../tests/test_device_resume.ts) race two real signers against the same slot. The [terminal test](../tests/test_holder_recovery.ts) runs two keyless recovery processes and checks that they keep the same receipt file.

### One authorized restart

Two processes can present the same signed restart authorization for one guarded assignment. The [model](guarded-restart.qnt) checks the custodian, signing purpose, checkpoint ID and envelope binding before either process can claim the grant. An ordinary restore cannot open this envelope. The winner commits the independent restart grant before it receives a signing handle. A crash in that interval consumes the restart. To sign, the winner must then spend the unlock grant, the vault and the independent signing checkpoint in that order. [Checkpoint and grant storage](../remote/format2/device-vault.ts)

Either local store or both can roll back between any two steps. The independent restart grant and signing checkpoint each have one atomic spend and survive every such restore. One assignment, one checkpoint ID and one custodian key are fixed throughout. A matching envelope represents successful authentication of the key, checkpoint ID and assignment digest. Signature verification is an input. The [ordinary restart model](voter-signing.qnt) covers packet recovery after signing. The guarded model ends at the signing call.

All ten scenarios and 1,000 fixed-seed simulations of up to 40 steps passed. Veil explored all 116 reachable states, checked five invariants and found a trace that signed once. The ordinary-restore bypass exposed a handle without a grant (2,258 reachable states). Skipping the independent restart spend allowed two openings (788 states). Each weakened model kept the independent signing checkpoint and allowed at most one signing call. Run `node specs/check.ts guarded-restart` for the scenarios and simulation and `node specs/check.ts verify guarded-restart` for the exhaustive checks.

### Signing a supervised admission

A voter retries after losing a reply. Can the supervisor finish the note without calling either key twice? The [admission model](admission-signer.qnt) follows one ballot or credential change from its pending reservation to acknowledgment. The [supervised signer](../remote/format2/admission-signer.ts) uses the [reservation journal](../remote/format2/reservation-custody.ts) to keep an independent record of the signer file’s identity, revision and digest. Changes to this record leave the reservation serial unchanged. A competing opener must compare the full record.

| Revision | What the journal confirms | After a restart with matching copies |
| --- | --- | --- |
| 0 | The reservation owns one fresh signer file. | Begin the exact request. |
| 1 | The signer saved the request and its first timestamp. | Reuse both to grant intake. |
| 2 or 4 | Intake or the witness has a grant with no saved reply. | Stop. The grant alone cannot show whether the key ran. |
| 3 | The signer verified and saved the intake signature. | Check it and call only the witness, using the original time. |
| 5 | Both verified signatures are saved in order. | Reconstruct the same note without either key. |

The model imports the [checkpoint signer’s](#recovering-checkpoint-signatures) nine invariants and its key operations. Admission adds five checks. `boundSigner` keeps the original file identity. `activeOnly` requires current writer authority even to retain a late key reply. `exactPending` confines key operations to the bound pending request. `completeWinner` requires both verified parts before the recorder can keep a note. `retiredAfterCommit` keeps the signer reference until acknowledgment after primary commit. The journal then clears that reference and keeps the winning note.

Supervised restart stops if the signer file and journal disagree. After the recorder saves the winning note, the model’s split-copy check represents a supervised restart. A running recorder can commit the retained note without keeping the signer file open. After primary commit, [explicit acknowledgment](#recovering-a-committed-recording) instead checks the original committed evidence and the journal winner. The model assumes authenticated current custody, effective fencing, exact verification and a fixed prior history. It supplies no way to clear an unresolved grant, restore a primary or establish the freshness of matching backups.

### Saving the first verified witness reply

The generic recorder also accepts witness callbacks without the supervised signer. Two calls can return different valid notes for the same checkpoint. The [model](append-winner.qnt) starts with one exact reservation in the original primary and the independent journal. If the recorder loses the reply before saving it, it can call again. Once the journal saves a verified note, a retry checks and installs those exact bytes. The reservation serial stays the same during that save, so another caller must check the saved bytes even when its serial still matches.

| Invariant | Requirement |
| --- | --- |
| `immutableWinner` | Keep the first saved note through acknowledgment. Clear it on the next reservation. |
| `verifiedWinner` | Only a verified reply can win. |
| `noRedispatch` | Start no new witness call after selection. Earlier calls can still return. |
| `exactEvidence` | Installation and acknowledgment require the original request, its credential and the exact winning note. |
| `currentWriter` | A fenced writer cannot dispatch, save, install, acknowledge or reserve again. |
| `safePromotion` | A saved winner blocks promotion while its reservation remains pending. Promotion after acknowledgment preserves the winner. |

The model assumes an authenticated current journal, effective fencing, fixed pins, matching clocks and the original primary. An older copy can contain identical pending bytes. Matching them cannot establish freshness or authorize a restore. Old replies can still arrive after a handoff. The model leaves out work on the next reservation and calls by a successor. The [acknowledgment model](#recovering-a-committed-recording) separately checks explicit recovery after primary commit.

### Recovering a committed recording

A voter sends a ballot and the primary stores the signed result. The process stops before the independent journal learns that the request succeeded. [Ordinary startup](../remote/format2/custody-dispatch.ts) pauses on the mismatch. The [operator](../docs/recovery.md#acknowledge-one-committed-recording) must first identify the original writer and current stores.

The [append model](append-ack.qnt) starts with the same outstanding request in the primary and journal. The witness runs once. The operator checks the committed request, retains the exact extension, then acknowledges it. An interruption after either write leaves enough evidence to check the same request again. A receipt requires a successful restart followed by an exact retry.

| Invariant | Requirement |
| --- | --- |
| `exactRequest` | The verified slot still contains the original request and credential. |
| `retainedFirst` | Explicit recovery saves the signed extension before acknowledging it. |
| `currentAuthority` | A fence prevents an outstanding acknowledgment, including after retention. |
| `gatedRelease` | Only a reopened, acknowledged recorder can return the exact retained result. |
| `noResigning` | Recovery never calls the witness again. |

This model focuses on explicit recovery. In an uninterrupted append, the service acknowledges the reservation before retaining the new history and returning a receipt. The model assumes correct verification, matching clocks, fixed journal identity and a current independent copy. It excludes promotion, rollback of all copies and progress guarantees.

### Proposed approval after displacement

The [approval model](displacement-approval.qnt) starts with intake open at 198 and advances a nondecreasing clock through 199, 200 and 201. Every approval needs an explicit expiry. Zero represents an omitted expiry. A scheduled poll closes at 200 and caps approval expiry there. A manual poll can still take a new reservation at 200 if its approval lasts until 201 and nobody has frozen intake.

| Invariant | What the check requires |
| --- | --- |
| `displacementRequired` | Review requires compatible histories with evidence that a different ballot used the disputed revision. |
| `reviewedContext` | The approved head, key, writer and pending-work checks still hold when reserving. |
| `oneUse` | At most one new amendment reservation consumes the approval, even if both callers inspected it. |
| `exactAmendment` | Only the approved amendment bytes and replacement credential can occupy that reservation. |
| `decisionRequired` | Finishing or returning the retained result requires the matching recorded use. |
| `onTime` | Reserve the amendment strictly before approval expiry and, if scheduled, before closing. |
| `separateBallot` | Reserve a fresh ballot only after the witnessed amendment and within the ballot’s own voting window. |
| `freezeStopsIntake` | Freeze prevents both new reservations, even if the caller inspected an unexpired approval. |
| `freezeWaits` | Freeze cannot overtake a pending amendment. |
| `currentRecoveryWriter` | Only the current writer can commit, retain, acknowledge or return the case result. |
| `releaseAfterAck` | A private lookup requires an acknowledged amendment. |
| `transferBeforeCommit` | A successor can take over pending work only before the primary commits. |
| `checkedAck` | Acknowledgment requires verified evidence of the exact commitment. |

An amendment reserved in time can finish after approval expiry. If manual intake remains open, a new ballot can follow. In `manualDrainTest`, freeze refuses while the amendment is pending. Resolve the reservation separately, then retry freeze at the resulting head. The model represents freeze intent through acknowledgment as one transition.

After freeze, `return` is a proposed read-only lookup of previously verified evidence in a private case journal. It cannot resubmit the amendment or call intake. The [guarded recorder](../remote/format2/custody-dispatch.ts) refuses even exact intake retries from freeze intent onward. Its separate [dashboard recovery check](../tests/test_custody_window.ts) requires a confirmed freeze to reconstruct a frozen poll.

If the writer fails after reservation, [the proposed handoff](../docs/spec/interrupted-recovery.md#if-the-writer-changes-after-reservation) first revokes its authority. Until a successor is confirmed neither writer can recover the case. The successor needs the exact pending amendment, the matching head and a record that the approval was used. A backup with the right head and no pending request fails this check. The old writer stays fenced even if it receives a valid delayed reply.

The narrower `displacementHandoff` model holds the clock at 198 and stops at the first primary commit. It restores a copy made just after the original writer used the approval. The head, position, amendment and credential still match. The independent reservation evidence and writer fence survive the restore.

* At promotion, `usedAtPromotion` requires the recorded use and `cleanTransfer` rules out a [signer checkpoint](#signing-a-supervised-admission) or a [saved witness reply](#saving-the-first-verified-witness-reply), even if the backup lacks it. In supervised mode even the initial checkpoint at revision 0 blocks transfer. A direct witness can supply a reply without a supervised checkpoint.
* After promotion, `successorRecorded` requires the separate authorization for the new writer to survive until commit. The original approval still names the old writer. The model also rechecks `oneUse`, `exactAmendment`, `decisionRequired` and `currentRecoveryWriter`.

The [SQLite replay](mbt/displacement-handoff.ts) compares 25 states in four traces starting after the approval was spent. It exercises a signed replacement from size 11 to 12 and checks three controls that would allow a transfer or commit without the needed evidence. The [stopped-copy check](../scripts/check-displacement.ts) reads the real primary, reservation journal and retained history. The test supplies the case decision, successor authorization and synthetic signer progress. Run `node specs/mbt/displacement-handoff.ts` after `make build` with the model dependencies installed.

The broader approval model abstracts those signing steps. It separates the primary commit from the independent acknowledgment. If the process stops between them, the same writer must verify the exact reserved change, retain it and confirm the independent record. Until that happens the change cannot authorize a new ballot, a private result, a freeze or a transfer. The model permits one handoff before commit and ends the fresh ballot path at reservation. It assumes surviving independent evidence. The [PostgreSQL service](../deploy/postgres/transfer.ts) still refuses transfer of a guarded poll while voting is open. The approval process remains a proposal.

### Two cases for one voter

The [two-case model](displacement-cases.qnt) tests a proposed limit of one replacement reservation per election, voter handle and disputed ballot revision. Consider two approved cases, A and B. If A wins, the new head makes B’s earlier review stale. The model also tests a **fresh** approval of B naming the new head and key while still disputing the same revision. An independent reviewer should already refuse that approval because the first change voided the disputed ballot. Checking each case ID only once would let both approvals be spent. The proposed limit rejects B in that situation. A genuinely later disputed ballot can support a separate review.

Under the recording lock, the independent journal records the winning case and reservation together. A restart before the primary saves the slot leaves a gap that blocks both cases. After acknowledgment, even identical signed amendments and replacement credentials cannot make one case’s private result available through the other. The model checks `onePerRevision`, `onePending`, `approvedHead` and `exactLookup`.

The eight scenarios assume authenticated decisions, consent, an original displacement finding, one active writer, open intake, a single verified history and an intact journal. Each head denotes the exact history and active key. A later dispute is an external input after ordinary voting. Run `node specs/check.ts verify displacement-cases` to check all three bounded relations and both counterexamples.

The [preview rehearsal](../docs/spec/interrupted-recovery.md#when-two-cases-name-the-same-ballot) compares the six strict traces (62 states per backend) on [SQLite](mbt/displacement-cases.ts) and [PostgreSQL](../deploy/postgres/test-displacement-cases.ts). Both keep the reviews in the independent reservation database. The replay observes the spend before the primary slot commits and checks the slot at `install`. It interrupts both that commit and the later acknowledgment in separate traces. Either case can win. Even identical approved bytes do not give the loser a lookup. A new review at a later head still cannot spend another case for revision 1. In `nextRevisionTest`, a real signed revision-2 ballot precedes the second review. The finding remains an external input. Only Quint follows the two weakened rules.

### Proposed assignment recovery

The [recovery model](assignment-recovery.qnt) fixes one election, issuer, approved scope and signer roster. Accounts A and B start as registrar and operator. After an original account loses access, an unused account C or D can take its place. Retiring the successor leaves that role permanently vacant. Both original and successor accounts are barred from reuse in either role. The host can restart once and a caller can retain one grant. Seven scenarios cover succession, final retirement, competing changes, restart, rollback, swapped assignments with the same serial number and loss of the local copy.

The design assumes authenticated accounts and an independent authority that survives host loss, never rolls back and serializes checkpoint changes with admission of new work. Reopening requires contact with the authority, availability of the original signers and an exact local copy. The model treats signer availability as a yes or no answer. It leaves signer custody, cryptography and work already in progress outside the check.

| Invariant | What the check requires |
| --- | --- |
| `rolesSeparated` | The two roles cannot belong to the same account. |
| `withdrawBeforeTakeover` | Each original holder stays until withdrawal and cannot return afterwards. |
| `currentServiceOnly` | At each opening, grant issue or invocation, the host must be ready and match the authority's serial number, live assignments and retained successor accounts. |
| `noStaleGrants` | Each admitted grant belongs to the current host generation and checkpoint serial number. |
| `onlyAssignedAccount` | Each admitted grant names the account currently assigned to the requested role. |
| `permanentRetirement` | A retired successor stays recorded against a vacant role and cannot hold either role or start work. |
| `serializedCheckpoints` | The serial number counts accepted writes. It equals the sum of the two role phases, from 0 for the original holder through 1 for withdrawal, 2 for takeover and 3 for final retirement. |

The `assignmentSigner` model narrows the restart to one pending credential replacement. Both signatures are saved but the recorder has not selected a reply. The original signer file either survives the restart or remains missing on every retry. The new `pendingEvidence` invariant requires that file before the supervisor can open or admit a grant. This check applies while the reservation journal still binds the signer. A fully acknowledged append no longer needs that signer file.

The [local trace replays](#how-the-models-are-tied-to-the-code) cover the SQLite stores and grant checks. Recovering lost signing keys and running an independent authority remain outside this rehearsal.

### What if both role files roll back?

The [withdrawal model](access-withdrawal.qnt) checks the supervised three-file rehearsal. It fixes the poll and the identity of the independent store. The registrar and operator each move from original holder to vacancy, successor and final retirement. The supervisor commits the digest of both role histories first, the access checkpoint second and the approval journal last. An interruption can block access to both roles. No copy repairs another.

The model checks that a fresh supervisor reads the pinned authority and two agreeing files (`localChecks`), that every admitted assignment matches the full independent record (`exactRecord`), that accepted withdrawals survive a local restore (`withdrawalSurvives`) and that only the current holder gets access (`currentOnly`). It assumes authenticated accounts, exact digest comparisons and serialized decisions. It does not model work already underway. A third SQLite file on the same host demonstrates the protocol but cannot protect the files from a shared rollback.

### Can a reviewer tell which observer notice is current?

The [model](observer-review.qnt) starts with an independently authenticated
first approval R. The office signs two different decisions A and B for the
next revision. Alt carries the same statement as A in a different signed envelope.
Each can have its own successor. The election, office key, observer identity
and source stay fixed. Signature, notice and sample checks are abstracted.

- `exactReview` and `continuity` require the next revision to name the
  exact previous approval, including its signature. A reviewer who checked
  A before another reviewer retained B cannot then install A.
- `readOnly` keeps review, comparison and distribution separate from
  changing the register. `exactCopy` requires the pinned approval at handout.
- `paused` stops publication and register changes after comparing A with
  B (`signed-disagreement`) or Alt (`same-statement`). Comparing A with
  itself gives `same-approval`. Only a valid pair from R is classified.

Reviewers must [protect the register](../docs/observer-notices.md#keep-a-local-review-register),
serialize its updates and preserve a pause across restarts. This first
model treats detection and pausing as a single step. The paired register
model below separates the durable commits. Use `pause` to record a verified conflict.
The read-only `compare` command cannot suspend distribution by itself.
The strict checks still reach `hiddenSibling` and `hiddenUpdate`. The distributor can give out A while B or A’s successor
remains unseen. Neither a conflict resolution policy nor
a way to learn about every approval follows from the checks.

Run `node specs/check.ts observer-review` for ten scenarios and simulation,
then `node specs/check.ts verify observer-review` to check every reachable
state at this bound and reproduce both weaker rules.

### Can a restored register hide a pause?

The [distribution model](observer-distribution.qnt) starts after pairing the
distributor’s register with a reviewer’s independently protected copy. The
only possible histories are R and R followed by A. Each name stands for an
exact signed approval. A verified conflict can pause either history without
changing its latest digest.

In this model the reviewer updates its local copy first. A crash before the
second commit leaves the distributor’s copy unchanged. A restart releases the locks
and leaves the discrepancy in place. The model allows repeated restores of
any earlier active distributor copy. It assumes both locks cover the check
through publication. Missing files, damage, incorrect roles and a different
pair identifier are abstract check failures.

- `pauseHolds` forbids handout and advance from the first durable pause.
  `noStaleHandout` forbids handing out R after the reviewer commits A.
- `checkedWrite` requires valid paired evidence to begin an update.
  `bothRequired` requires matching active histories to publish and
  `exactCopy` requires the approved digest at the distributor.

Checking only the distributor can miss a pause at the very same revision.
Even both checks can pass if all durable evidence rolls back. During the
gap between commits that can mean losing just the reviewer’s new copy.
The `distribute` command also requires the independent record below.
The separate `check-copy` command checks the supplied evidence without
issuing a handout. The model cannot detect withheld approvals or decide
how to resolve a conflict.

Run `node specs/check.ts observer-distribution` for eleven scenarios and
simulation, then `node specs/check.ts verify observer-distribution` for
the exhaustive checks and both weaker rules.

### What if both registers are restored?

An office signature still verifies after a pause at the same revision.
The [pause model](observer-pause.qnt) assumes a separate authority outside
both register backups. The [local rehearsal](../docs/observer-notices.md#pause-distribution-and-check-recovery)
keeps the authority database and its interlock outside both registers.
The original approval binds the election, office, observer and source.

The reviewer records the verified decision in the interlock first, under
the exclusive authority lock. It replaces the file, syncs the directory
and then commits the authority, reviewer and distributor databases in order.
Handout and advance hold the shared lock and require both authority records
to agree that distribution remains open. `noUseAfterStop` requires both
operations to stay blocked from the first durable stop.

The [signed replay](mbt/observer-pause.ts) covers 85 states across 13 traces.
It interrupts the process at four points. An interruption after the durable
replacement but before the authority commit leaves only one copy of the stop.
The identical verified decision can finish that commit. Even restoring all
three databases still blocks issuance if the interlock survives.
The controls show what can go wrong before the first durable event
(`beforeCommit`), with a cached answer, or if every record of the stop
rolls back. The model assumes authenticated answers and reliable locking.
Independent custody remains open.

Run `node specs/check.ts observer-pause` for 13 scenarios and simulation,
then `node specs/check.ts verify observer-pause` for the exhaustive checks.

### Consuming a signed roster approval

The [approval journal](../remote/organizer/approval-store.ts) must spend an enrollment challenge before the supervisor contacts a device. If the process stops after commit, a missing reply cannot make that challenge available again. The [model](roster-approval.qnt) starts after staging and approval. Each caller may have checked a grant before the other commits. The locked decision compares the pinned policy and signed scope, checks expiry and commits the evidence and challenge together.

| Invariant | What the check requires |
| --- | --- |
| `durable` | The journal contains every successful decision in order, including decisions whose replies were lost. |
| `oneUse` | Two successful decisions never share an election code or challenge, even under different proposal IDs. |
| `signedPolicy` | The signed scope matches the request and an alias cannot replace the policy pinned to that election code. |
| `increasing` | Each later revision for the same issuer and election reference is strictly higher. |
| `timely` | The grant is still current at the locked decision. |

The model allows at most two successful claims. It checks both orders, independent issuer and election references, and a retry after a lost reply. A committed claim can remain unused by the device. The model assumes the journal survives and abstracts the clock, signed bytes and signature checks. It gives no guarantee of eventual enrollment or protection against replacement of the journal with an older copy.

Run `node specs/check.ts roster-approval` for the 14 scenarios and simulation, or `node specs/check.ts verify roster-approval` for the bounded checks. The [signed grant tests](../tests/test_roster_grant.ts) exercise the implementation separately, including the competing SQLite writers and exact stored evidence.

### Proposed registrar rotation and journal recovery

Run `node specs/mbt/roster-recovery.ts` after building the verifier. The
[replay](mbt/roster-recovery.ts) compares 142 states across 19 traces with
the [recovery guard](../remote/organizer/roster-recovery.ts). Separate tests
exercise a committed claim with a lost reply, competing handles and a
restored checkpoint behind an independently retained copy.

Can a replacement registrar approve the same revision again? The [current rehearsal](../docs/organizer.md#sign-the-voter-list-and-election-together) starts a separate revision history when the key changes. The [model](roster-recovery.qnt) tests a [proposed custody procedure](../docs/spec/roster-recovery.md). No enrollment route implements these rules.

The proposal pins one stable election reference. An independent authority records the current registrar key, roster revision and digest, and the ordered evidence for every consumed challenge. Withdrawing the key stops new claims and dispatches immediately, even if the local copy is behind. A separately approved successor can take the vacant role once. Changing the key preserves the revision history. After withdrawal of the successor, the role stays vacant.

1. Before a claim, compare the local journal with the authority. The authority serializes changes and claims. It checks the signed approval against the current key, exact reviewed scope, roster and time. It commits the evidence and spends the challenge before the local copy advances.
2. Before contacting a device, require matching copies and recheck the key and roster. The 15-minute limit applies at claim. A lost reply, a withdrawal or a restart cannot refund that claim. Restart discards the caller’s permission to dispatch.
3. After a restore, require an explicit copy of the latest authenticated evidence. A matching revision with a different challenge fails. Recovery permits later eligible claims, never a fresh dispatch of an earlier one.

| Invariants | What the check requires |
| --- | --- |
| `evidenceKept`, `oneUse`, `increasing` | Retain every claim, use each election code and challenge at most once, and advance revisions across key changes. |
| `currentKey`, `currentRoster`, `timely` | Use the latest approved key and roster at claim and dispatch. Check expiry at claim. |
| `currentAtClaim`, `exactCopy` | Claim against an identical predecessor. Require exact agreement after copying and before dispatch. |

Restoring both copies to the old state can revive a withdrawn key or reopen a spent challenge. The model assumes an authenticated current authority and clock. The dispatcher must serialize its final check with withdrawal at that authority. It covers two keys, two roster revisions, one outstanding dispatch, and recovery from an initial backup. It does not choose who authorizes rotation, establish voter eligibility, or stop work already dispatched.

Run `node specs/check.ts roster-recovery` for 19 scenarios and simulation, or `node specs/check.ts verify roster-recovery` for the bounded checks and counterexamples.

### When can the organizer contact the devices?

The [enrollment rehearsal](../remote/organizer/roster-enrollment.ts) spends
an approval at the custodian before the organizer’s journal commits. The
[model](roster-enrollment.qnt) uses the approved offers and key check from
the two roster models above. It distinguishes durable claims from permission
held by the original caller. Inspection checks the two logs without copying
a missing claim into the local database.

- `independentFirst` requires the local claims to be an exact prefix of
  the custodian’s log. `exactInspection` requires agreement for a match.
- `bothBeforeDispatch` and `currentDispatch` require matching logs and
  the current key and roster when the caller releases the requests.
- `noReissue` rules out a second release for the same scope and release
  of a claim whose caller stopped before dispatch.

The [separate process tests](../tests/test_roster_enrollment.ts) stop on
both sides of the local commit. A lost device after dispatch is represented
by a missing reply and a later, independently approved correction. The model
stops at permission to contact all four devices. It assumes authenticated
approval, account and time checks, one serialized caller and an independently
protected custodian. It does not establish voter identity or recover a key.

Run `node specs/check.ts roster-enrollment` for eight scenarios and
simulation, then `node specs/check.ts verify roster-enrollment` to check
every reachable state at this bound and both weaker rules.

### When is enrollment closed for a poll?

The [binding model](roster-binding.qnt) starts with the same spent claim
in both enrollment logs. The custodian commits a digest of the whole poll
before the organizer saves the binding and marker together. A crash between
commits and a restore of the entire pre-binding journal look alike. Ordinary
retry and inspection cannot fill either gap.

The stopped supervisor can explicitly [finish the local binding](../remote/organizer/roster-enrollment.ts)
only for the independently reviewed poll. The original claims, account,
current registrar key and roster must agree. The original protected access
checkpoint must still show both roles active. The reviewer’s imported
checkpoint must match the live group exactly. If both local records are
absent, one transaction writes them. An exact repeat only checks them.
A torn pair stops resolution. A withdrawal before the separate readback
can prevent a successful reply even after the local commit.

- `singleBinding` and `terminal` allow only one decision and rule out a
  return to pre-poll inspection or correction after that decision.
- `exactCommit` and `checkedRead` require matching durable evidence at
  local commit and agreement with the requested poll on inspection.
- `currentRoles` checks eligibility at binding, resolution and readback.
- `priorRequired` checks any independently retained binding. The paired
  restore assumes the reviewer learned the decision before both copies
  rolled back. Losing the review too can allow a replacement.
- `reviewedResolution` requires a protected binding and a verified import.
  Neither a live digest alone nor copied fields establish that provenance.

X and Y denote complete protected polls. U uses the older access format
without a separate withdrawal record. The model fixes one election in the
group and treats claim verification and the checkpoint comparison as inputs.
It assumes genuine post-enrollment data and an independently authenticated
current digest. It cannot prove delivery, authenticate the reviewer or
detect a coordinated restore before the reviewer learns the binding.

Run `node specs/check.ts roster-binding` for 19 scenarios and simulation,
then `node specs/check.ts verify roster-binding` for exhaustive checks and
three weaker rules.

Run `node specs/mbt/roster-binding.ts` after building the verifier. The
[replay](mbt/roster-binding.ts) compares 120 states across all 19 traces
with a signed synthetic claim and separate SQLite stores. It checks both
origins of the gap, an unchanged custodian, read-only repetition and
withdrawal between commit and readback. The real guard rejects a local-only
reopening and two attempts to bypass checkpoint import. The custodian
accepts a second binding if both copies and the reviewer’s evidence roll
back together.

### Organizer access

The [management model](management.qnt) covers two roles and one supervised restart, with at most one lookup and one running callback per role. A request can keep its old grant across the restart. A lookup can resolve to the wrong role, or finish after access has been withdrawn. The model assumes synchronous directory checks and an authenticated caller. It does not model the loss of the supervisor or a compromised directory.

| Invariant | What the check requires |
| --- | --- |
| `independentRevocation` | Only withdrawn roles lose access. Restart cannot restore them. |
| `noRevokedStarts` | After withdrawal no new lookup, grant or callback can start for that role. Already running work may finish. |
| `noStaleStarts` | Retiring and replaced bindings cannot start more work. |
| `noCrossRole` | A grant can authorize only the requested role. |
| `drainedBeforeReopen` | No lookup or running callback can outlive its binding's store. |

Run `node specs/check.ts verify management` for the bounded check. [Assignment tests](../tests/test_format2_assignments.ts) exercise the callback checks and [journal tests](../tests/test_approval_store.ts) cover the stored assignments and revocations.

### Guardian exchange

In this example, two of three guardians can open the totals, but [setting up the election](../docs/spec/09-guardians.md#92-the-ceremony-record) requires all three to sign. Each guardian must first check one private share from each of the other two. Receiving the same share twice still leaves one sender unaccounted for.

The [model](guardian-exchange.qnt) starts with authenticated public commitments and share rows for all six directed pairs. It takes a pass or fail result for the [recipient's check](../SafeVote/Format2/OpenedShare.lean) of the wrapped bytes and the opened share against the sender's commitments. A public verifier can check the signed statements. It cannot observe what each guardian received privately.

Only one delivery can await a check at a time. The model assumes a process restart discards that delivery and preserves completed checks, signatures and any decision to abandon the attempt. A failed check abandons the ceremony. One fresh attempt is possible with new keys and polynomials. It inherits no checks or signatures.

| Invariant | What the check requires |
| --- | --- |
| `scheduledOnly` | Each check names an assigned sender and recipient. Only the three guardians can sign. |
| `pendingIsCurrent` | A pending delivery belongs to an active ceremony and names a valid pair. |
| `abandonedCannotLock` | An abandoned ceremony cannot lock the election. |
| `allFinalsRequired` | Lock requires all three final signatures. |
| `checkedBeforeSigning` | Each guardian checked both senders before signing. Later checks cannot excuse an early signature. |
| `lockAfterChecks` | All six directed shares have passed their checks when the election locks. |

Run `make guardian-replay` to compare the [six traces](mbt/guardian-exchange.ts) with a [compiled Lean test](../tests/GuardianExchangeReplay.lean). It checks all four possible sender subsets for each of three recipients. At each of 15 signature attempts, the replay compares the model’s checked senders with the corresponding Lean verdict. Lean rejects the first unsafe signature in both weakened runs. This checks the private evidence needed for a final. Durable progress, restart, abandonment and fresh keys remain model assumptions.

Run `node specs/check.ts guardian-exchange` for the six scenarios and simulation. Run `node specs/check.ts verify guardian-exchange` to enumerate the three relations and search for the two [expected violations](#expected-violations).

### Format 2 recording

The [Lean transition](../SafeVote/Format2/Recording.lean) establishes the contents of one valid append. The [Quint model](recording.qnt) assumes valid verdicts and atomic durable transactions, then asks what can happen if different workers stop between steps. Two workers can receive two different statements, a second valid signature on the first statement, or an invalid packet claiming its ID. The witness can also produce two valid notes for one checkpoint.

| Invariant | What must hold |
| --- | --- |
| `pendingIsCurrent`, `durableReservation` | A single current reservation persists until the matching commit. |
| `reservedBeforeWitness`, `noRivalSigned` | Every request to sign has a reservation. The service never asks for two different children of one head. |
| `verifiedBeforeRelease`, `witnessedPrefix` | Every delivered result is checked and committed. The saved results correspond to the ordered prefix, one per admitted statement. |
| `stableRetry` | The admitted packet and a valid re-signature return the original body and witnessed receipt, even with an old expected head. An invalid signature with the same ID receives no receipt. |

In `resignedRaceTest`, a rival encoding cannot take over a pending reservation. After the first commit it receives the saved receipt. `resignedRetryTest` repeats the lookup after a lost reply and restart.

The `exactNoteReuseTest` scenario lets two workers obtain different valid notes for the same proposal. Only the worker that commits the exact note can reuse its confirmation report. A retry after restart reads the saved result.

Run `node specs/check.ts verify recording` after installing Veil. Run `make check-submission` to exercise [the SQLite implementation](../tests/test_recording_store.ts) with actual signed evidence. There is no timeout that silently abandons a reservation. A missing witness can stall recording. Safety and progress are separate questions.

### Retaining witnessed histories

The [retention model](retention.qnt) distinguishes a commit in the primary database from saving the history separately and releasing a reply. The opening `O` has two rival continuations, `A` and `B`, which can grow to `AC` and `BD`. Each name stands for exact authenticated bytes. A retry for `A` can return the original receipt while the retained copy stays at `AC`. If the primary changes from `A` to `BD` before either branch is retained, the service can save `BD` but must withhold the reply for `A`.

Freezing the primary leaves the witnessed bytes unchanged. The supervisor saves a separate freeze marker at that exact head before reporting success or calling a close signer. If the marker write fails, a restart can recover it from the verified frozen primary. If the marker survives but the primary is open, recovery refuses even when the histories are identical. A shorter history, a fork or an extension of a retained freeze also fails.

| Invariant | What must hold |
| --- | --- |
| `retainedMonotone` | Every previously retained history is a prefix of the current retained copy. |
| `acknowledgedPrefix` | The retained copy covers every reply already released, even after the primary rolls back. |
| `checkedBeforeRelease`, `exactReply` | A reply is ready only when its history is covered. A released reply identifies the requested history. |
| `currentBeforeWrite` | Each new commit extends the retained head by one entry. |
| `freezeRetained` | The first retained freeze fixes the head and prevents further commits. A successful freeze reply or a call to a close signer requires both stores frozen at that head. Successful recovery requires matching histories and freeze status. |

Run `node specs/check.ts retention` for the eight scenarios and simulation, then `node specs/check.ts verify retention` for the bounded check. The model covers one poll, at most two admissions beyond the opening and one reply in flight. It assumes the independent copy survives. Restoring both stores together can hide a rollback. The model checks permission to call a signer and leaves the signatures and key custody outside the bound.

### Format 2 writer transfer

The [writer transfer model](writer-transfer.qnt) covers one change of writer in a single database. Two distinct packets can each be committed once. There is one pending slot. Both writers can have a witness request outstanding for that slot. The transfer itself is atomic. The [primary loss model](primary-loss.qnt) studies the evidence needed when the original database is unavailable.

| Invariant | What must hold |
| --- | --- |
| `currentWriterOnly` | Only the current writer can reserve, request a signature, commit, retain or return a receipt. A witness reply to the former writer can arrive but cannot commit. |
| `exactTransfer` | At transfer the supplied copy, retained history and primary history agree exactly. |
| `earlierWritesFixed` | The successor preserves all earlier commits. Only the successor can append after transfer. |
| `pendingSurvives` | An outstanding reservation remains pending until the successor commits that packet as its first append. |
| `exactRetry`, `releasedRetained` | A successful retry returns the original receipt. The retained history is a prefix of the primary history and covers every receipt already released. |

Run `node specs/check.ts writer-transfer` for the four scenarios and simulation, then `node specs/check.ts verify writer-transfer` for every reachable state at this bound.

### Retaining a reservation across a restore

Can a backup show the right ballots and voting clock but still lose a vote in progress? Yes. Reserving a position for packet `A` need not change either value. If the witness already received a request for `A`, treating that position as empty could let a replacement writer request a signature for `B` at the same position.

The [model](reservation-journal.qnt) gives the [reservation journal](../remote/format2/reservation-custody.ts) its own copy of the reservation. The [guarded recorder tests](../docs/recovery.md#guarded-intake-rehearsal) exercise this sequence. Both supervised poll backends require it on creation and restart. Guarded intake saves the exact packet in the journal before the primary commits the reservation. If the process stops between those writes, the discrepancy prevents signing. The journal never fills in a missing primary row. After a verified append, the journal must acknowledge that packet and the new signed head before a receipt can leave the service.

A fence removes the old writer’s permission to act. A successor can start only if the head and the pending packet agree exactly, including when both copies say the slot is empty. A witness reply already in flight can still arrive. Its former writer cannot commit it. The successor can retry the original packet in this model. The [additional journal check](#saving-the-first-verified-witness-reply) blocks transfer of a pending packet with a saved witness reply. The [supervised signer](#signing-a-supervised-admission) blocks promotion from revision 0, before the first key call, until the journal acknowledges the committed packet.

| Invariant | What the check requires |
| --- | --- |
| `intentPreserved` | The first reserved packet stays pending in the journal until the journal acknowledges that packet. |
| `currentWriter`, `authorityRequired` | A writer needs the current authorization and a reachable journal to reserve, request a signature, commit a witness reply, acknowledge or release a receipt. |
| `matchingBeforeSign`, `noRivalRequest` | Both stores agree on the head and exact pending packet at signing. Only one packet can be sent to the witness for this position. |
| `acknowledgedReply` | Every receipt identifies the same verified child in both stores. |

The bound covers one signed opening and one possible append, two rival packets, one outstanding witness call and one change of writer. Each packet stands for exact bytes, including a separate replacement credential when present. The model assumes serialized journal changes, verified append evidence and an independent journal that survives restoration of the primary. It leaves clock and freeze checks to separate models. It cannot establish custody of signing keys, enforce a fence on a disconnected host or guarantee progress during an outage.

Run `node specs/check.ts reservation-journal` for seven scenarios and simulation. Run `node specs/check.ts verify reservation-journal` for all four relations and three [expected violations](#expected-violations).

### Extending custody through freeze

Suppose the journal records a freeze at head `H` and the writer stops before the primary commits. The primary still looks open. The [guarded freeze model](guarded-freeze.qnt) lets the writer retry the same freeze at `H`. A competing ballot cannot claim the empty slot. Once the retained copy has a freeze marker, even that retry must stop if the primary looks open again.

For scheduled voting, a separate transaction first records the cutoff in the retained clock and then commits the primary clock. A crash between those writes leaves a mismatch that blocks freeze. Manual voting skips the clock step. In both cases any pending ballot must finish, and the retained history must catch up to the exact head.

1. Under the election lock, compare the head, check both pending slots and save the freeze intent in the independent journal.
2. Commit the primary freeze, then freeze the retained copy at that same head.
3. Have the journal acknowledge the result. Before asking a close signer, check again that the writer is authorized and all three stores still agree.

| Invariants | What the check requires |
| --- | --- |
| `drainedIntent`, `windowBeforeIntent` | An intent fixes an agreed head with both slots empty. Scheduled polls have matching clocks at cutoff. |
| `primaryAfterIntent`, `markerBound`, `ackAfterRetention` | The primary freezes under the intent. The retained marker follows the matching primary freeze. Acknowledgment requires both. |
| `currentWriter`, `guardedClose`, `rollbackStops` | A fenced writer or an outage blocks signing. The signer requires the final acknowledgment. A restored open primary cannot override a retained marker. |
| `frozenRecovery` | Restoring a frozen dashboard needs a current writer, the same verified history, both markers, a settled cutoff and the final acknowledgment. Recovery leaves those facts unchanged. |

Run `node specs/check.ts guarded-freeze` for thirteen scenarios and simulation, then `node specs/check.ts verify guarded-freeze` for the five relations and four [expected violations](#expected-violations). The model covers a single writer, an opening head and two rival requests for one position. It treats a verified append and its custody acknowledgment as one step. It assumes serialized changes, a working fence and independently durable stores. It checks permission to request a signature. Key custody, clock accuracy, promotion and eventual recovery are outside the bound.

### Binding one close ledger

A backup can have the right ballots and freeze marker but predate the choice of close ledger. The [binding model](close-binding.qnt) asks when the [recorder](../remote/format2/recorder-close.ts) may still install that choice. Ledgers `A` and `B` have distinct identities. Everything else agrees, including the reservation authority, writer, election pins, frozen head and exact history digest.

1. Record the chosen ledger with the independent authority under the election lock. A crash before primary commit permits a retry with that same ledger only.
2. Commit the binding in the primary. In a new transaction, read the committed binding under lock before the authority acknowledges it.
3. Recheck the acknowledged choice, primary binding and writer before using the ledger. If a restore erased an acknowledged binding, stop. Even the original ledger cannot rebind the backup.

| Invariants | What the check requires |
| --- | --- |
| `immutableChoice`, `intentBeforeCommit` | The authority keeps its first choice. Every primary commit names that ledger. |
| `freshAcknowledgment`, `rollbackStops` | A cached read cannot establish that the binding still exists. A lost acknowledged binding stays missing and blocks close work. |
| `exactLedger`, `currentWriter` | Only the authorized writer may use the exact ledger acknowledged by the authority and present in the primary. |

Run `node specs/check.ts close-binding` for ten scenarios and simulation, then `node specs/check.ts verify close-binding` for all five relations and four [expected violations](#expected-violations). The model starts with an acknowledged freeze and two unused ledgers. It assumes serialized authority writes, an effective fence and an authority that survives primary rollback. It ends at permission to use the ledger. The next model covers the signing requests.

### Choosing a voting close response

Two valid signatures on the same voting close can produce different row bytes. The next statement depends on the chosen row. The [guarded close model](guarded-close.qnt) follows the first two journal stages in [finalization](../remote/format2/finalize.ts) and adds an independent copy of each request and its verified response.

The model starts after an acknowledged freeze. The first journal stage, `freeze`, records the frozen history and returns the fixed byte `1` without calling a signer. The second, `voting`, requests the voting close signature. Each request includes the election pins, frozen head, guardian mode, stage and payload.

1. Save the exact request before releasing it to a signer. If a response is lost before storage, retry only that request.
2. Independently verify the response and retain its exact bytes. A retry now uses those bytes without calling the signer again.
3. Recheck and install the retained response in the primary, then read back both copies before acknowledging the stage. A missing primary row can be restored from the retained winner until acknowledgment. Losing an acknowledged row stops the writer.

| Invariants | What the check requires |
| --- | --- |
| `currentWriter`, `exactIntent`, `noReissue` | The writer remains authorized. Every signer call matches a recorded request and precedes selection of a winner. |
| `verifiedWinner`, `matchingWrite`, `orderedStages` | The authority keeps a verified response. Installation and acknowledgment require matching bytes and the preceding stage. |
| `linkedCanvass` | Only the exact acknowledged voting row in both stores can supply the next canvass statement. |

Run `node specs/check.ts guarded-close` for thirteen scenarios and simulation, then `node specs/check.ts verify guarded-close` for four relations and five [expected violations](#expected-violations). The model assumes serialized authority writes, an effective fence and an independent check of response validity. The two valid signatures and an invalid reply stand in for actual cryptography. It ends before canvass signing and makes no claim about key custody, progress or rollback of the authority itself.

### Provisioning a signer before its first request

Can setup resume if the process created the checkpoint but stopped before creating the signer? The [current supervisor](../scripts/dev/poll-recording.ts) [stops on this partial pair](../docs/recovery.md#voting-signature-rehearsal). An empty [checkpoint](../remote/format2/count-signer-checkpoint.ts) has no row identifying a signer. Restoring an old empty file and losing its companion looks just like interrupted setup.

The [model](signer-provisioning.qnt) adds a provisioning authority with separate durable storage. A [local rehearsal](../docs/recovery.md#resume-setup-before-a-signer-has-been-issued) now runs those stages against the real voting and canvass signers. Its decision must survive a restore of both local files. It serializes each decision with withdrawal of the writer’s authority. One scope fixes the writer generation, frozen history, ledger and acknowledged predecessors, signing role and keys.

The authority reserves the scope before checkpoint creation. The rehearsal’s empty checkpoint holds the custodian’s random identifier and no signer identity. The authority checks that identifier before recording “never issued”. If the registered checkpoint later goes missing, setup stops. Only an explicit provisioning attempt can use that decision. Ordinary restart opens a complete pair.

| Invariants | What the check requires |
| --- | --- |
| `neverIssued`, `beforeRequest` | Require the unused decision, the original empty checkpoint and no request for the role. Create the signer file exclusively. Even a file containing only the schema blocks another creator. |
| `singleClaim` | Once the authority grants an identity, refuse every further claim, even if neither local file recorded that identity. |
| `claimFirst`, `sameIdentity` | Bind the signer identity before the checkpoint commits revision zero. No other identity may take its place after a restore. |
| `activeWriter`, `completePair`, `requestFirst` | Match both files against the outside decision. Recheck the writer before making the signer available and again before admitting a recorded request. |

The [row signer](../remote/format2/close-signer.ts) and [witness store](../remote/format2/witness-store.ts) each commit the checkpoint separately, before their own local transaction commits. A crash between those writes leaves a mismatch and stops recovery. A local commit can finish after withdrawal without giving the former writer permission to sign.

Restoring the old empty checkpoint while the signer file survives prevents the pair from reopening. Even if both local files lose the identity, the authority’s claim still blocks a second issuer. The model remembers the first two claims solely to check this rule. If the authority also rolls back to “never issued”, a second issuer can claim the same role. This can happen even when the first issuer never committed its local checkpoint.

Run `node specs/mbt/signer-provisioning.ts` to replay ten Quint traces against
the SQLite authority, checkpoint and witness store. Separate readers inspect
the committed rows at each stage. The replay matches 109 states and checks
one intentional difference. The real authority refuses the stale writer
that the weakened model admits. Restoring the authority and both local
files reproduces the second grant before either signer anchors. The replay
stops before any key operation.

Run `node specs/check.ts signer-provisioning` for 22 scenarios and a seeded simulation. Run `node specs/check.ts verify signer-provisioning` for five relations and eight [counterexample searches](#expected-violations). Two candidate identities compete for one role. The model assumes authenticated custody and an independent authority that cannot roll back. It ends at admission to the existing signer models. The [SQLite authority](../remote/format2/signer-provisioning.ts) serializes the role fence and issuance decisions. The caller checks the separate reservation journal at each boundary. Independent custody, recovery of an unresolved grant and progress still require separate work.

### Recovering a voting close signature

What if the key holder signs but the recorder never saves the reply? The [signer model](voting-signer.qnt) starts when the recorder’s close ledger is waiting for the exact voting or canvass request. Both roles share the same [signing rules](../remote/format2/close-signer.ts). The model distinguishes two kinds of restart.

- If the signer saved the verified row and its independent checkpoint, an authorized retry returns those same bytes. The recorder can then save the row without another key call.
- If the signer only saved a pending grant, it cannot tell whether the key was used. Even a crash before the first key call blocks another grant. A missing or invalid signature also leaves the operation unresolved.

The signer rechecks the writer before using the key and before returning a row. If the writer loses authority during the call, the signer retains a valid row and withholds it. The recorder also checks authority before accepting a delayed reply. Once its ledger has the row, signer replay stops.

The [canvass signer](../remote/format2/canvass-signer.ts) also checks which voting row won. Suppose the recorder acknowledged row `X` and Lean derived the canvass statement `CX`. Another valid signature `Y` on the same voting request would give a different statement `CY`. Even after a restart, the signer must refuse `Y` with its own statement `CY`. It must also refuse `X` paired with `CY`. The frozen head alone cannot distinguish them.

| Invariants | What the check requires |
| --- | --- |
| `currentWriter`, `exactStage` | The writer is active at each grant, call, release and recorder commit. Signer use requires matching local and checkpoint state while the ledger still needs the row. |
| `durableGrant`, `unresolvedStops`, `atMostOneKeyCall` | A durable grant precedes the key call. An abandoned grant stays blocked. Even a retry producing identical bytes must never invoke the key twice. |
| `retainedFirst` | The returned row and the recorder’s saved row each match the signer’s checkpointed winner. |
| `exactVotingRow` | Canvass grants, key calls, replies and recorder commits require the acknowledged voting request and winning row, with the statement derived from that row. |

Run `node specs/check.ts voting-signer` for eighteen scenarios and both seeded simulations, then `node specs/check.ts verify voting-signer` for six relations and eight [expected violations](#expected-violations). Each role fixes the signer identity, writer generation, journal identities, pins, frozen history, head, mode and statement. It assumes a surviving independent checkpoint and close ledger. It abstracts cryptographic checks and makes no claim about promotion, progress after an unresolved grant or recovery after loss of both signer copies.

### Following a private ruling into the public count

The rehearsal ranks provisional returns ahead of remote, mail, backup and in-person returns, in that order. West’s second remote ballot replaces the first. When both reviewers approve West’s provisional return, the office bars West’s remote ballots. East remains selected, and its voided city part leaves the city contest empty. When both reviewers reject the provisional return, East and West’s replacement count. West supplies the one city vote for Yes. [Signed rehearsal](../tests/private-canvass.ts)

The model represents the decision signer, the canvass close and the final signed count as separate steps. A public checker verifies the exact remote contributions, turnout and city result authorized by the frozen ruling. If a genuine ruling bars East instead of West, the office detects the wrong selected tracker. If the ruling bars West for ineligibility, the selected tracker, turnout and city result all agree with the private review. The office still withholds release because the signed reason conflicts with the approved provisional return. Nine scenarios cover the two intended counts, wrong-handle and wrong-reason rulings, mismatched private inputs, late corrections and inconsistent signed counts. Each ruling names one candidate canvass close in this instance. The signed rehearsal checks the full checkpoint and ciphertext evidence. [Quint model and scenarios](channel-precedence.qnt)

### Releasing a verified close

Suppose a canvass signer returns row `A`, but another caller has already saved a valid row `B`. The witness must see the checkpoint built with `B`. The [canvass model](guarded-canvass.qnt) checks this handoff in [finalization](../remote/format2/finalize.ts) through the return of the verified close.

The independent authority has already chosen voting row `X` or `Y`. With `X`, the canvass request is `CX`. If `B` wins, the next request is `WXB`. These labels stand for the exact framed requests derived from the frozen history and winning rows. The [close verifier](../remote/format2/close.ts) checks the witness note against that same history and both rows.

| Invariants | What the check requires |
| --- | --- |
| `exactRequest`, `beforeWinner` | Release only the saved request for this chain. Once a response wins, retry with those bytes without signing again. |
| `validChain`, `revalidated` | Check the chosen response before installing it. A different winner or a restart requires a fresh check. |
| `currentRows`, `completeClose` | Missing acknowledged predecessors stop work. Release the verified close only after the exact witness note is present in both stores and acknowledged. |

Run `node specs/check.ts guarded-canvass` for twelve scenarios and simulation, then `node specs/check.ts verify guarded-canvass` for five relations and six [expected violations](#expected-violations). The model holds the writer, freeze, binding and guardian mode fixed. It assumes the authority survives primary loss and treats matching bytes and successful verification as exact. It ends before guardian requests and tallying.

### Recovering checkpoint signatures

The signer stops after saving the intake signature. Can it ask just the witness to finish the note? The [checkpoint signer model](checkpoint-signer.qnt) checks this case for one `close-witness` or `count-witness` request at a time. The [rehearsal signer](../remote/format2/witness-signer.ts) uses the same order at both stages.

| Revision | What the signer has saved | What a restart permits |
| --- | --- | --- |
| 0 | An empty slot for this stage and signer | Bind the authorized request and the first timestamp. |
| 1 | The exact request digest and timestamp | Grant the intake operation. |
| 2 | A pending intake operation | Stop. The signer cannot tell whether the key ran. |
| 3 | The verified intake signature | Recheck the saved signature and grant only the witness operation. |
| 4 | A pending witness operation | Stop. The signer cannot safely repeat the call. |
| 5 | Both verified signatures in order | Recheck and assemble the note using the original timestamp. |

The [store](../remote/format2/witness-store.ts) compares its state with a separate checkpoint. A mismatch stops work. A fence during a call permits the signer to save a verified reply, but blocks the next grant and release of the note.

| Invariants | What the check requires |
| --- | --- |
| `boundRequest`, `exactRetry` | Preserve the first authorized request, timestamp and exact saved signatures across restarts. |
| `currentWriter`, `matchingCheckpoint` | Check the writer at each grant, key call and release. Never resume work from mismatched copies. |
| `grantBeforeUse`, `orderedSignatures`, `completeNote` | Record a pending operation before using each key. Verify and save the intake signature before calling the witness, then verify and save both before release. |
| `noDoubleIssue`, `unresolvedStops` | Each key runs at most once. A lost or invalid result leaves its operation unresolved. |

Run `node specs/check.ts checkpoint-signer` for eighteen scenarios and a seeded simulation, then `node specs/check.ts verify checkpoint-signer` for five relations and eight [expected violations](#expected-violations). The model fixes the pins, frozen history, writer generation, enrolled keys and journal identities. The request represents the stage, checkpoint text and exact acknowledged predecessors. The model assumes independent checkpoint retention and abstracts signature verification. It covers neither simultaneous rollback of all copies nor progress after an unresolved grant.

### Signing a complete count batch

When a recorder stops between two count signatures, the next caller can reuse the first row. The [tally model](guarded-tally.qnt) follows the last three stages of [finalization](../remote/format2/finalize.ts) from the verified close to the witnessed tally.

1. Save the exact closed record as the guardian request. Verify the external response and acknowledge both copies before using the two statements derived by Lean.
2. Reserve both statements in order. Check the writer and the exact saved rows around each signing call. Verify each new row with the earlier rows, then append it to the independent ledger. If a competing caller saves a different signature first, stop and retry from the winning bytes.
3. Recheck saved rows on restart. With one row saved, sign only the second. With both saved, check full coverage and replace them atomically with their exact concatenation. The primary receives one complete batch.
4. Derive the checkpoint from the acknowledged batch. Verify the witness note and confirm both copies before releasing the tally.

| Invariants | What the check requires |
| --- | --- |
| `eachCall`, `currentReply` | Call only the next missing signer under the current intent. Losing an acknowledged predecessor or fencing the writer also blocks a delayed reply. |
| `prefixPreserved` | The winning first signature survives later appends, restarts and replacement by the complete batch. Only the independent ledger stores partial progress. |
| `wholeBatch`, `exactCheckpoint` | Both rows must be present before the batch can win. Only that batch determines the witness request. |
| `checkedWrite`, `finalNote` | Verify stored winners again on retry. The tally requires both copies of the checked final note and an independent acknowledgment. |

Run `node specs/check.ts guarded-tally` for sixteen scenarios and simulation, then `node specs/check.ts verify guarded-tally` for six relations and six [expected violations](#expected-violations). The model fixes the election, freeze, binding and guardian mode. It assumes the independent ledger survives rollback and abstracts Lean verification. Signing can repeat if interrupted before the append commits. A signer already running can still finish.

### Fencing an independent count signer

The [signer model](count-signer-fence.qnt) asks what happens when a count request reaches the key holder just as the original writer loses authority. It follows one test-election key, the original writer and its successor, and one count slot at index 1 with one required predecessor. The two prefix states share close-ledger serial 16. Two values stand for different valid randomized signatures on the same statement.

1. A request can arrive from either writer. Before granting the call, the signer checks the caller, the request, the predecessor, the active writer and an independent checkpoint. Granting the call records an outstanding intent. Invoking the key and persisting its result are separate steps.
2. A fence stops new grants. A previously granted call may finish during draining. The fence can be acknowledged after the signer retains the result or confirms it cancelled an uninvoked call. The successor can then take over and return the saved signature on an exact retry.
3. A crash loses volatile work. If an intent survives but the signer loses track of whether the key ran, the slot stays unresolved and blocks promotion. A restore can shorten the prefix at the same serial or replace all local state with the opening copy. The outside authority can advance the fence during an outage. Reopening requires contact with that authority and an exact checkpoint match.

| Invariants | What the check requires |
| --- | --- |
| `currentOnUse`, `authorizedDispatch` | A serving signer matches the outside checkpoint. Each new grant or release of a saved signature goes to the current writer while its gate is active. |
| `fenceWaits` | An acknowledged fence has no unresolved call. |
| `firstResultWins`, `atMostOneKeyCall` | Every reply carries the first durably retained signature. The key runs at most once for the slot, including after retry or takeover. |

The model assumes authenticated callers, an honest outside authority that preserves its latest checkpoint, and atomic commitment of each completed signer update with that checkpoint. A single Boolean represents exact agreement on the pinned key, election, ledgers, frozen head, count request, statement and predecessor. The [local test signer](../docs/spec/count-signer-fencing.md) checks the authenticated key roster and reads the recorder’s evidence independently. Its checkpoint and signer store commit separately. A crash between those writes stops service on a mismatch. The local signer has no cancellation operation. An unresolved grant blocks its fence acknowledgment and the [frozen handoff](#handoff-during-a-frozen-count). Isolated key custody and recovery of an unresolved result remain open.

Run `node specs/check.ts count-signer-fence` for nine scenarios and simulation and `node specs/check.ts verify count-signer-fence` for exhaustive checks and counterexamples.

### Acknowledging a count prefix

A recorder has saved two signed contest rows. Can a caller rely on both if the recorder later restores an older copy? Each append uses the same close-ledger serial. A backup can therefore have the expected serial and still lack a row. Checking only the last row can also hide a change to its predecessor.

The [count-prefix model](count-prefix-ack.qnt) follows two ordered rows through append, independent observation, acknowledgment and compaction into a complete batch. The signer retains each winner before returning it. If the recorder loses a row before the independent checkpoint observes it, the signer can return the same winner on retry. Once observed, restoring a shorter recorder prefix stops the next request. A missing acknowledgment can be repeated when the recorder and checkpoint still match. Compaction keeps both row hashes but changes their phase from loose rows to a complete batch.

| Invariants | What the check requires |
| --- | --- |
| `observedWinners`, `boundedWinners` | The checkpoint covers only the ordered winners the signer has retained. At most two winners exist, and the volatile reply refers to a retained slot. |
| `exactOnUse` | Before the signer creates or returns a winner, the recorder’s ordered rows and phase must match the independent checkpoint. |
| `ackHashes`, `ackPhase` | An acknowledgment covers the same ordered row hashes and compaction phase as the independent checkpoint. |

Run `node specs/check.ts count-prefix-ack` for eleven scenarios and seeded simulation. Run `node specs/check.ts verify count-prefix-ack` for all five step relations and five [counterexamples](#expected-violations). The model fixes one election, writer and request. Symbols stand for exact hashes of valid signed rows, and the outside checkpoint survives every recorder restore. This bounded design check assumes a working signer and durable, non-equivocating checkpoint. It abstracts cryptography, database transactions and network delivery. Signer crashes and writer takeover have a [separate model](#fencing-an-independent-count-signer).

### Handoff during a frozen count

Suppose three of four contests already have signed rows when the recorder needs a new writer. The first and last rows match the signer’s checkpoint. Could a backup have replaced the middle row? A successor checks the entire ordered prefix before requesting another signature.

The model fixes the total `n` from the count request and the number of confirmed rows `k` from the independent signer checkpoint. The close ledger holds individual rows at serial 16. A handoff can start only when `0 < k < n`. With one to four contests, the model explores all six partial prefixes and the eight empty or complete cases. In one scenario the successor still has three contests to sign.

The [handoff model](frozen-count-handoff.qnt) follows the [supervisor’s transfer](../remote/format2/frozen-transfer.ts) from writer A at generation 0 to writer B at generation 1. The signer first stops accepting work, drains outstanding work and acknowledges its fence. An unresolved grant blocks the handoff. The reservation authority then fences A. After independent authorization, the transfer rebinds the close ledger, moves the primary and advances the signer to B. Only then can B become active.

A crash can interrupt any stage. On restart, the caller can supply the original evidence, a different signer, an old or unavailable checkpoint, a missing signer slot, a prefix missing its last row or a different signature at any one position. Retrying a completed write still requires the matching evidence. An old writer can retain its pipe and try to use it after transfer.

| Invariants | What the check requires |
| --- | --- |
| `partialOnly` | The signer starts draining for handoff only after the first confirmed row and before the last. |
| `oneWriter` | Each permitted use agrees with the writer at the reservation authority, close ledger, primary and signer. |
| `fenceBeforeMove` | Authorization requires both fences and no unresolved grant. Rebinding, moving and promoting require authorization. The ledger moves before the primary. |
| `currentSigner` | Every accepted operation requires the expected signer and a current, available checkpoint. |
| `exactPrefix` | Authorization, subsequent transfer steps and signer use require all retained slots and every exact row in order. |
| `activationLast` | B’s reservation gate opens only after the ledger, primary and signer all name B. |

Run `node specs/check.ts frozen-count-handoff` for 16 handoff scenarios, 10 [primary loss scenarios](#loss-during-a-frozen-handoff) and two seeded simulations. Run `node specs/check.ts verify frozen-count-handoff` for all seven relations and eight [counterexamples](#expected-violations).

The model assumes one reachable primary, an acknowledged freeze with no pending ballot, independent authorization and a current checkpoint that identifies the signer instance, revision and state digest. The signed history, clock, key, count request and stages through guardian verification are fixed. Symbols stand for exact row hashes. The model checks safety within this bound. It leaves eventual completion and recovery of a lost primary open.

The [signed evidence test](../tests/test_frozen_evidence.ts) checks all six partial prefixes for two, three and four contests. It also checks that substituting a different valid first signature breaks agreement with the signer.

The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) exercises two transfers on one reachable primary. With no ballots and two of three rows signed, it loses each of the eight commit replies in turn. B reuses both rows and requests only the third. With district ballots and one of two rows signed, it loses the primary move reply, compares the saved histories and four admission slots byte for byte, and checks the replacement ballot and district totals. These tests run separately from Quint. See the [handoff procedure and trust assumptions](../docs/spec/frozen-count-handoff.md).

### Loss during a frozen handoff

Suppose the close ledger names B and the database disappears before the operator gets a reply to the move. The surviving journals look the same whether the move committed or rolled back. If it committed, the missing database already belongs to B. In the weaker model, revoking A alone lets B use both databases if the original comes back.

The proposed `frozenPrimaryLoss` model fixes two confirmed rows out of three. The signer has drained and the reservation gate is paused. The replacement procedure cannot inspect the old database. It checks the six handoff invariants above and four more.

| Invariant | What the check requires |
| --- | --- |
| `isolatedBeforeApproval` | Permanently block access to the original database for both writers before approving a replacement. |
| `separateDecision` | Require independent approval of the replacement site before installing the restored primary. |
| `exactRestore` | Check the site and exact admission slots and close journal at approval, installation, signer promotion, activation and each use. A missing slot or changed guardian reply can leave the frozen head unchanged. |
| `oneDatabase` | After B uses the replacement, an attempt to use the original must fail even if its ownership change committed. |

Both loss points have a path to B using the replacement with the original two signed rows. A restart can present another site, missing evidence, an old signer checkpoint or a fork in the signed rows. The model assumes a permanent storage fence and independent, current evidence of the stopped records. It checks permission to use the signer, without executing key operations or proving eventual recovery. The [running supervisor](../remote/format2/frozen-transfer.ts) still requires the original database.

### Format 2 primary loss

Suppose the last retained history is `H` and voting appears open. The database disappears. Did it reserve the next slot for ballot `A` before it stopped? The [primary loss model](primary-loss.qnt) shows why the retained copy alone cannot answer.

In `emptySlotTest` the primary stops at `H`. In `lostReservationTest` it first reserves `A` without asking for a signature. Both leave exactly the same retained bytes and freeze status. The same-database [writer transfer](#format-2-writer-transfer) can move the reservation in its transaction. A replacement primary has lost access to that row.

The reservation rule suspends voting until an independent authority fences the old writer and signer, then attests the latest history, freeze decision and reservation state. A known empty slot permits a new packet. An occupied slot permits only the exact reserved packet. If the retained history is stale or a freeze was decided, voting stays suspended.

| Invariant | What must hold |
| --- | --- |
| `fencedFirst`, `markerRespected` | A replacement may serve only after fencing. A retained freeze always blocks voting. |
| `currentHead`, `freezePreserved` | The replacement starts from the actual latest witnessed history and never reopens a frozen election, even if the freeze marker was still being saved. |
| `knownReservation`, `noRivalRequest` | The successor has positive evidence of the slot state and cannot request a rival signature. |

The weaker `stepPrefixOnly` still fences the old writer and respects a saved freeze. When the retained copy shows voting open, it assumes the next slot is empty. Veil searches for three consequences below, including an attempt to sign `B` over a lost reservation for `A`.

Run `node specs/check.ts primary-loss` for seven scenarios and simulation, then `node specs/check.ts verify primary-loss` for both relations. The bound covers one election, one possible extension from `H` to `HA`, one loss and the successor’s first signing request. The model keeps the lost state to judge the result and to simulate a trustworthy source. The promotion decision sees only the retained copy, fence and available attestation. Establishing the fence, obtaining complete fresh evidence, recovering keys and replaying the close journal remain outside the model. The current poll has no cross-primary promotion procedure.

### Format 2 voting window

A voter submits a ballot just before the deadline. The server checks the ballot while another request holds the database lock. By the time the server can reserve a place, voting has closed. Should the ballot enter the record?

The [reservation rule](admission-window.qnt) requires a new reservation to win its slot during voting. The server reads the clock under lock at dispatch and again when it can reserve the slot. If a reservation was already durable before the deadline, the witness can finish it later, even after a restart. An exact retry can still retrieve its receipt after voting closes.

[Store tests](../tests/recording-window.ts) exercise the rule on SQLite and PostgreSQL. The model assumes one authenticated, unamended [election definition](../docs/spec/04-definition-policy.md) whose voting interval includes opening and excludes closing. Times 0, 1, 2 and 3 represent before opening, opening, later during voting and the deadline. The clock can jump between any two of them. Packet names stand for complete signed bytes. The model checks one contested log position and assumes atomic transactions on intact storage. It does not check signatures, supply a trusted clock, model restoration of an older database or establish a real arrival time from a witness signature.

| Invariant | What must hold |
| --- | --- |
| `insideWindow`, `noBackdating` | A new reservation is inside the window and no earlier than the highest clock reading already kept. |
| `cutoffDurable`, `noNewSlotAfterEnd` | Even a stale request or a blocked freeze must remember an observed deadline. A restart and clock rollback cannot reopen voting. |
| `committedReservation`, `receiptBacked` | A commit uses the reserved packet. Each returned receipt identifies the saved packet. |
| `freezeFixed` | A frozen slot has no pending work and keeps the same committed contents, including an empty result. |

The [Lean replay](mbt/admission-window.ts) checks 29 clock decisions across eight scenarios. An exact pending retry must still name the current head. One trace keeps two ballots under review at the same time and checks that only the winner gets the slot. It reads the clock, stored maximum, slot and freeze state from each Quint trace and compares [Lean’s answer](../SafeVote/Format2/AdmissionWindow.lean) with the next state. In the two weaker scenarios it requires the precise difference. A check only at dispatch permits a late reservation. A refused request that loses its clock update allows a restart to reopen voting. Run the replay with `make spec-test`.

The [recorder replay](mbt/intake-format2-runner.ts) follows the same 27 states on [SQLite](mbt/intake-format2.ts) and [PostgreSQL](../deploy/postgres/test-intake-format2.ts). In `skewTest` the clock moves from 150 back to 100 during validation. Both samples are in the voting window. The earlier reading prevents reservation until the clock returns to 150. In `emptyFreezeTest` another writer freezes the original history before the first writer can reserve. In `drainTest` a witness outage leaves a signed reissue pending. A refused freeze records the cutoff. The recorder reopens, finishes the reservation, freezes the advanced head and reopens again. After clock rollback the exact request returns its saved result without another clock sample or signature. A ballot from a different election tests refusal at frozen dispatch before validation. Run `make spec-test` for SQLite and `make hosted-format2-test` for PostgreSQL.

Run `node specs/check.ts admission-window` for the ten scenarios and simulation. Run `node specs/check.ts verify admission-window` to check every state at this bound and search for both [counterexamples](#expected-violations).

### Retaining the clock across a restore

At second 200 a scheduled poll refuses a new request because voting has closed. Nobody has added a ballot. If the primary is restored from a backup taken before that refusal and the clock returns to second 100, the ballot history alone gives no warning.

The [clock retention model](clock-retention.qnt) isolates this case from the [voting window](#format-2-voting-window). It fixes the signed interval at `[100,200)` and keeps one witnessed history throughout. The [supervisor](../docs/hosting.md#retaining-the-clock) compares the primary’s highest observed second with a separately saved value. It commits any increase to the retained copy first. An interruption can leave that copy ahead. A mismatch stops recovery, even when every ballot matches.

| Invariant | What must hold |
| --- | --- |
| `boundedClocks` | The only clock values are 0 (no observation), 100 (opening) and 200 (closing). |
| `retainedCoversPrimary`, `durableFloor` | The retained value is at least the primary’s value and equals the greatest second ever written durably to either store. |
| `matchedRecovery`, `exactCommit` | Successful recovery and completed writes require equal clock values. |
| `noLateAdmission` | Once either store has durably observed closing, the clock can never authorize a new reservation. |

The model tracks the greatest durable observation in `peak` only to test the invariants. The writer cannot consult it. The retained store may be unavailable, but the model assumes it never rolls back. It cannot establish clock accuracy, protect against losing both copies or show that a stopped poll will resume. Admission here means permission to reserve a place. The model omits signing, delivery and changes to the ballot history.

Run `node specs/check.ts clock-retention` for the scenarios and simulation. Run `node specs/check.ts verify clock-retention` to enumerate the three bounded relations and find both [expected violations](#expected-violations).

### Repairing a stopped clock

The [repair model](clock-repair.qnt) starts with a separate operator review. On the original stopped primary, the poll has recorded 150 and the retained copy has recorded 200. The reviewer also identifies the opening, exact tip and independent reservation journal. A current, unfenced writer must still have the same evidence under lock. The model admits the opening or one fully acknowledged append. A different valid witness note at the same root, a missing slot, a pending request or signer, unknown custody, a changed writer, a manual poll or a close in progress all stop repair.

A fresh reading of 199 is too low. At 205 the retained store commits first. If the process stops there, the surviving pair is 150 and 205. Repair now needs a new independent review. If both commits survived, the original request can recheck equal floors at or above its approved retained value without sampling the clock or changing either store. There is no automatic restart, authority transfer, signing or ballot admission in the model.

The six invariants check exact evidence, the approved pair before sampling, the highest durable observation, commit order, equal floors on return and preservation of an observed cutoff. Equality of symbolic records stands for full verification of the history, signatures, pins and journal. The model assumes a trustworthy time source, independent custody, exclusive stopped access and atomic commits. It cannot detect a joint rollback of all evidence. Run `node specs/check.ts verify clock-repair` for the 19 scenarios, four bounded relations and four expected observations.

### Freezing the recording store

The [freeze model](freeze.qnt) adds one coordinator to the two recording workers. The coordinator checks the expected head before acquiring the write lock. A worker may reserve a slot or commit in the meantime. The coordinator must check the same head again under lock and refuse a pending slot. A repeated freeze of the same head succeeds. An exact retry still gets the original signed result, even if its proposal started before the freeze. The [SQLite tests](../tests/test_recording_store.ts) exercise these boundaries.

In addition to the seven recording invariants, `verifiedHeadOnly` compares every successful freeze with the head inspected earlier. `frozenForever` checks that the latch survives restarts. `frozenEvidenceFixed` keeps the exact prefix and stored replies fixed with no pending slot. `exactWhenFrozen` checks that only recorded packets can get a response. A freeze stops admission in this store. It does not issue the signed voting or canvass closes. Run `node specs/check.ts freeze` and `node specs/check.ts verify freeze stepFreeze`.

### Credential replacement during recording

[The reissue model](reissue.qnt) uses the same reservation, witness, commit and recovery actions as recording. It starts at a trusted head with one unused credential. Each packet name stands for the complete lookup key, including the replacement credential bytes for a signed amendment. Two workers can submit either revision 1 or 2 with either credential. A single amendment can retire the original credential before or after its first ballot. The model assumes that Lean authenticates the relevant signatures and that the database survives restarts.

Under [§8.4](../docs/spec/08-lifecycle.md#84-replacement-and-channel-precedence), `keep-earlier` leaves an occupied slot occupied. With `void-earlier`, a voter who already cast revision 1 can submit revision 2 with the new key. If the amendment wins the race before any ballot, the new key starts at revision 1. A retry of exactly the recorded bytes still gets its original response. That response says what was recorded and gives no assurance that an earlier ballot remains eligible to count.

The model checks the seven recording invariants and four more. `allowedHistory` and `allowedReservations` compare committed and reserved sequences against nine explicitly listed prefixes. `exactAfterChange` checks original replies even with a stale head or retired key. `retiredCannotPropose` excludes fresh proposals using a retired credential. Run `node specs/check.ts reissue` for the three race and recovery scenarios and simulation, then `node specs/check.ts verify reissue stepReissue` for all states at this bound. The SQLite trace below covers the original recording model only.

### Witnesses

| Property | Statement |
| --- | --- |
| `oneCertifiedClose` | Two different closes cannot both have a quorum. |
| `certifiedPrefixesOrdered` | Given two certified live prefixes, one extends the other. |
| `closeExtendsCertifiedPrefixes` | A certified close contains every certified live prefix. |

Seven further invariants describe the state each honest witness preserves. Together the ten invariants support the [general proof](#proved-for-every-size). The proof concerns the abstract quorum rule.

## What was checked

`node specs/check.ts` and `node specs/check.ts verify` run every check below and fail if an outcome differs from the one written in that file. The tables report the recorded results for each model.

The 37 files define 431 named scenarios. They include ordinary operation, interrupted work, retries and examples of what can go wrong when an assumption is removed.

### Simulated

Random walks from a fixed seed. None violated an invariant.

| Instance | Relation | Walks | Steps | Invariants |
| --- | --- | --- | --- | --- |
| `release` | `step` | 1000 | 40 | 6 |
| `deviceGrants` | `step` | 1000 | 40 | 6 |
| `deviceGrants` | `stepCheckpoint` | 1000 | 40 | 8 |
| `voterSigning` | `step` | 1000 | 40 | 8 |
| `admissionSigner` | `stepAdmission` | 1000 | 40 | 14 |
| `appendWinner` | `step` | 1000 | 30 | 6 |
| `appendAck` | `step` | 1000 | 30 | 5 |
| `displacementApproval` | `step` | 1000 | 40 | 13 |
| `displacementHandoff` | `stepReplacement` | 1000 | 25 | 7 |
| `displacementCases` | `step` | 1000 | 25 | 4 |
| `assignmentRecovery` | `step` | 1000 | 40 | 7 |
| `assignmentSigner` | `stepSigner` | 1000 | 20 | 4 |
| `accessWithdrawal` | `step` | 1000 | 30 | 4 |
| `observerReview` | `step` | 1000 | 30 | 5 |
| `observerDistribution` | `step` | 1000 | 30 | 5 |
| `observerPause` | `step` | 1000 | 30 | 4 |
| `rosterBinding` | `step` | 1000 | 30 | 7 |
| `rosterEnrollment` | `step` | 1000 | 30 | 5 |
| `rosterRecovery` | `step` | 1000 | 30 | 8 |
| `rosterApproval` | `step` | 1000 | 30 | 5 |
| `management` | `step` | 1000 | 40 | 5 |
| `guardianExchange` | `step` | 1000 | 30 | 6 |
| `recording` | `step` | 1000 | 40 | 7 |
| `retention` | `step` | 1000 | 40 | 6 |
| `admissionWindow` | `step` | 1000 | 30 | 7 |
| `clockRetention` | `step` | 1000 | 30 | 6 |
| `clockRepair` | `step` | 1000 | 30 | 6 |
| `reservationJournal` | `step` | 1000 | 30 | 6 |
| `guardedFreeze` | `step` | 1000 | 30 | 9 |
| `closeBinding` | `step` | 1000 | 30 | 6 |
| `guardedClose` | `step` | 1000 | 30 | 7 |
| `signerProvisioning` | `step` | 1000 | 40 | 8 |
| `votingSigner` | `step` | 1000 | 40 | 6 |
| `canvassSigner` | `stepCanvass` | 1000 | 40 | 7 |
| `guardedCanvass` | `step` | 1000 | 30 | 6 |
| `checkpointSigner` | `step` | 1000 | 40 | 9 |
| `guardedTally` | `step` | 1000 | 40 | 7 |
| `countSignerFence` | `step` | 1000 | 40 | 5 |
| `countPrefixAck` | `step` | 1000 | 40 | 5 |
| `frozenCountHandoff` | `step` | 1000 | 40 | 6 |
| `frozenPrimaryLoss` | `stepLoss` | 1000 | 40 | 10 |
| `primaryLoss` | `step` | 1000 | 20 | 6 |
| `writerTransfer` | `step` | 1000 | 40 | 6 |
| `freeze` | `stepFreeze` | 1000 | 40 | 11 |
| `reissue` | `stepReissue` | 1000 | 50 | 11 |
| `witness` | `step` | 200 | 30 | 11 |

Each simulation uses the same instance as its corresponding exhaustive check. The witness study also checks a second instance with no faulty witness.

### Every state at a bound

| Instance | Relation | States | Invariants that hold |
| --- | --- | --- | --- |
| `release` | `step` | 1914 | All 6 |
| `deviceGrants` | `step` | 246 | All 6 |
| `deviceGrants` | `stepRestore` | 722 | `orderedSpends`, `gapBlocks`, `bothRequired` |
| `deviceGrants` | `stepCheckpoint` | 1,304 | All 8 |
| `deviceGrants` | `stepCheckpointRestore` | 3,840 | `orderedSpends`, `gapBlocks`, `bothRequired`, `checkpointOrder` |
| `voterSigning` | `step` | 78 | All 8 |
| `voterSigning` | `stepLate` | 324 | `cachedCopy`, `savedBeforeSend`, `exactRetry`, `receiptFirst` |
| `voterSigning` | `stepSplit` | 213 | All except `oneGrant` and `oneSignature` |
| `voterSigning` | `stepRestore` | 247 | `spentFirst`, `cachedCopy`, `savedBeforeSend`, `exactRetry`, `receiptFirst` |
| `voterSigning` | `stepSend` | 96 | All except `savedBeforeSend` |
| `admissionSigner` | `stepAdmission` | 439 | All 14 |
| `admissionSigner` | `stepSerial` | 489 | All except `boundSigner` and `matchingCheckpoint` |
| `admissionSigner` | `stepGrant` | 1,756 | All except `noDoubleIssue` and `unresolvedStops` |
| `admissionSigner` | `stepFence` | 442 | All except `currentWriter` and `activeOnly` |
| `admissionSigner` | `stepEarly` | 503 | All except `retiredAfterCommit` |
| `appendWinner` | `step` | 173 | All 6 |
| `appendWinner` | `stepSerial` | 263 | All except `immutableWinner` |
| `appendWinner` | `stepRepeat` | 237 | All except `noRedispatch` |
| `appendWinner` | `stepUnchecked` | 207 | All except `verifiedWinner` |
| `appendWinner` | `stepHead` | 257 | All except `exactEvidence` |
| `appendWinner` | `stepStale` | 211 | All except `currentWriter` and `safePromotion` |
| `appendAck` | `step` | 31 | All 5 |
| `appendAck` | `stepHeadOnly` | 47 | All except `exactRequest` |
| `appendAck` | `stepEarly` | 36 | All except `retainedFirst` |
| `appendAck` | `stepStale` | 34 | All except `currentAuthority` |
| `displacementApproval` | `step` | 8,728 | All 13 |
| `displacementApproval` | `stepAbsence` | 14,668 | All except `displacementRequired` |
| `displacementApproval` | `stepCached` | 36,126 | All except `reviewedContext` and `oneUse` |
| `displacementApproval` | `stepSubstitute` | 22,638 | All except `exactAmendment` |
| `displacementApproval` | `stepJournal` | 9,784 | All except `decisionRequired` |
| `displacementApproval` | `stepTime` | 8,798 | All except `onTime` and `separateBallot` |
| `displacementApproval` | `stepFrozen` | 9,475 | All except `freezeStopsIntake` |
| `displacementApproval` | `stepEarlyFreeze` | 11,388 | All except `freezeWaits` |
| `displacementApproval` | `stepUnfenced` | 13,181 | All except `currentRecoveryWriter` |
| `displacementApproval` | `stepEarlyRelease` | 8,888 | All except `releaseAfterAck` |
| `displacementApproval` | `stepCommittedTransfer` | 9,603 | All except `transferBeforeCommit` |
| `displacementApproval` | `stepUncheckedAck` | 11,218 | All except `checkedAck` |
| `displacementHandoff` | `stepReplacement` | 180 | All 7 |
| `displacementHandoff` | `stepTrustBackup` | 228 | All except `cleanTransfer` |
| `displacementHandoff` | `stepIgnoreSuccessor` | 181 | All except `successorRecorded` |
| `displacementCases` | `step` | 640 | All 4 |
| `displacementCases` | `stepCaseOnly` | 880 | All except `onePerRevision` |
| `displacementCases` | `stepBytesOnly` | 648 | All except `exactLookup` |
| `assignmentRecovery` | `step` | 9,064 | All 7 |
| `assignmentSigner` | `stepSigner` | 46 | `currentServiceOnly`, `noStaleGrants`, `onlyAssignedAccount`, `pendingEvidence` |
| `assignmentSigner` | `stepRolesOnly` | 66 | All except `pendingEvidence` |
| `accessWithdrawal` | `step` | 942 | All 4 |
| `accessWithdrawal` | `stepSerial` | 942 | `localChecks`, `withdrawalSurvives` |
| `accessWithdrawal` | `stepRollback` | 5,025 | `localChecks`, `exactRecord` |
| `observerReview` | `step` | 203 | All 5 |
| `observerReview` | `stepRevision` | 339 | All except `continuity` and `exactReview` |
| `observerReview` | `stepDigest` | 239 | All except `exactCopy` |
| `observerDistribution` | `step` | 34 | All 5 |
| `observerDistribution` | `stepLocal` | 67 | `checkedWrite`, `exactCopy` |
| `observerDistribution` | `stepRollback` | 91 | `checkedWrite`, `exactCopy`, `bothRequired` |
| `observerPause` | `step` | 36 | All 4 |
| `observerPause` | `stepCached` | 44 | `localChecks`, `stopSurvives` |
| `observerPause` | `stepRollback` | 56 | `localChecks`, `liveCheck` |
| `rosterBinding` | `step` | 502 | All 7 |
| `rosterBinding` | `stepLocal` | 526 | All except `terminal` |
| `rosterBinding` | `stepRollback` | 2,209 | All except `singleBinding` and `terminal` |
| `rosterBinding` | `stepLive` | 754 | All except `reviewedResolution` |
| `rosterEnrollment` | `step` | 241 | All 5 |
| `rosterEnrollment` | `stepLocalFirst` | 252 | All except `independentFirst` |
| `rosterEnrollment` | `stepEarly` | 255 | All except `bothBeforeDispatch` |
| `rosterRecovery` | `step` | 2,379 | All 8 |
| `rosterRecovery` | `stepCached` | 2,823 | All except `currentKey` |
| `rosterRecovery` | `stepReset` | 2,728 | All except `increasing` |
| `rosterRecovery` | `stepRollback` | 43,671 | `timely`, `exactCopy`, `currentAtClaim` |
| `rosterApproval` | `step` | 305 | All 5 |
| `rosterApproval` | `stepCached` | 356 | All except `increasing` |
| `rosterApproval` | `stepUnpinned` | 335 | All except `signedPolicy` |
| `rosterApproval` | `stepClock` | 320 | All except `timely` |
| `rosterApproval` | `stepLate` | 860 | `signedPolicy`, `timely` |
| `management` | `step` | 1,460 | All 5 |
| `guardianExchange` | `step` | 2,002 | All 6 |
| `guardianExchange` | `stepDuplicates` | 24,910 | All except `checkedBeforeSigning` and `lockAfterChecks` |
| `guardianExchange` | `stepEarly` | 9,298 | All except `checkedBeforeSigning` and `lockAfterChecks` |
| `recording` | `step` | 12,534 | All 7 |
| `retention` | `step` | 5,750 | All 6 |
| `admissionWindow` | `step` | 500 | All 7 |
| `admissionWindow` | `stepDispatchOnly` | 1,604 | `cutoffDurable`, `committedReservation`, `receiptBacked`, `freezeFixed` |
| `admissionWindow` | `stepLostLatch` | 940 | All except `cutoffDurable` and `noNewSlotAfterEnd` |
| `clockRetention` | `step` | 25 | All 6 |
| `clockRetention` | `stepPrimaryFirst` | 47 | `boundedClocks`, `matchedRecovery`, `exactCommit` |
| `clockRetention` | `stepHeadOnly` | 30 | `boundedClocks`, `retainedCoversPrimary`, `durableFloor` |
| `clockRepair` | `step` | 152 | All 6 |
| `clockRepair` | `stepHistory` | 243 | All except `exactEvidence` |
| `clockRepair` | `stepStale` | 159 | All except `approvedPair` |
| `clockRepair` | `stepRewind` | 224 | `exactEvidence`, `approvedPair`, `retainedFirst` |
| `reservationJournal` | `step` | 351 | All 6 |
| `reservationJournal` | `stepHeadOnly` | 707 | All except `intentPreserved` and `noRivalRequest` |
| `reservationJournal` | `stepUnfenced` | 355 | All except `currentWriter` |
| `reservationJournal` | `stepOffline` | 355 | All except `authorityRequired` |
| `guardedFreeze` | `step` | 1,737 | All 9 |
| `guardedFreeze` | `stepIgnoreIntent` | 1,831 | All except `drainedIntent` |
| `guardedFreeze` | `stepIgnoreGap` | 1,809 | All except `windowBeforeIntent` |
| `guardedFreeze` | `stepEarly` | 1,743 | All except `guardedClose` |
| `guardedFreeze` | `stepUnfenced` | 1,743 | All except `currentWriter` |
| `closeBinding` | `step` | 174 | All 6 |
| `closeBinding` | `stepRebind` | 220 | All except `rollbackStops` |
| `closeBinding` | `stepCached` | 206 | All except `freshAcknowledgment` |
| `closeBinding` | `stepSubstitute` | 178 | All except `exactLedger` |
| `closeBinding` | `stepUnfenced` | 178 | All except `currentWriter` |
| `guardedClose` | `step` | 372 | All 7 |
| `guardedClose` | `stepNoIntent` | 419 | All except `exactIntent` |
| `guardedClose` | `stepTrustReply` | 430 | All except `verifiedWinner` |
| `guardedClose` | `stepHeadOnly` | 378 | All except `linkedCanvass` |
| `signerProvisioning` | `step` | 998 | All 8 |
| `signerProvisioning` | `stepEmpty` | 3,379 | All except `neverIssued`, `claimFirst` and `sameIdentity` |
| `signerProvisioning` | `stepLate` | 2,258 | All except `claimFirst` and `sameIdentity` |
| `signerProvisioning` | `stepCached` | 1,016 | All except `activeWriter` |
| `signerProvisioning` | `stepRollback` | 8,710 | All except `singleClaim` and `sameIdentity` |
| `votingSigner` | `step` | 238 | All 6 |
| `votingSigner` | `stepRetry` | 638 | All except `unresolvedStops` and `atMostOneKeyCall` |
| `votingSigner` | `stepCached` | 244 | All except `currentWriter` |
| `votingSigner` | `stepEarly` | 320 | All except `retainedFirst` and `unresolvedStops` |
| `canvassSigner` | `stepCanvass` | 1,507 | All 7 |
| `canvassSigner` | `stepHeadOnly` | 1,515 | All except `exactVotingRow` |
| `guardedCanvass` | `step` | 829 | All 6 |
| `guardedCanvass` | `stepRival` | 839 | All except `exactRequest` |
| `guardedCanvass` | `stepCached` | 889 | All except `revalidated` |
| `guardedCanvass` | `stepSkip` | 839 | All except `currentRows` |
| `guardedCanvass` | `stepEarly` | 837 | All except `completeClose` |
| `checkpointSigner` | `step` | 279 | All 9 |
| `checkpointSigner` | `stepDrift` | 1,289 | All except `boundRequest` and `exactRetry` |
| `checkpointSigner` | `stepRetry` | 992 | All except `noDoubleIssue` and `unresolvedStops` |
| `checkpointSigner` | `stepCached` | 283 | All except `currentWriter` |
| `checkpointSigner` | `stepUnchecked` | 453 | All except `orderedSignatures` and `completeNote` |
| `guardedTally` | `step` | 425 | All 7 |
| `guardedTally` | `stepOnce` | 440 | All except `eachCall` |
| `guardedTally` | `stepOverwrite` | 593 | All except `prefixPreserved` |
| `guardedTally` | `stepPartial` | 453 | All except `wholeBatch` |
| `guardedTally` | `stepStale` | 431 | All except `exactCheckpoint` |
| `guardedTally` | `stepEarly` | 427 | All except `finalNote` |
| `countSignerFence` | `step` | 286 | All 5 |
| `countSignerFence` | `stepCachedPermit` | 289 | All except `authorizedDispatch` |
| `countSignerFence` | `stepTrustLocal` | 468 | All except `currentOnUse` |
| `countSignerFence` | `stepEarlyFence` | 318 | All except `fenceWaits` |
| `countSignerFence` | `stepResign` | 382 | All except `atMostOneKeyCall` |
| `countPrefixAck` | `step` | 105 | All 5 |
| `countPrefixAck` | `stepScalar` | 123 | All except `exactOnUse` |
| `countPrefixAck` | `stepLast` | 108 | All except `ackHashes` |
| `countPrefixAck` | `stepNoPhase` | 107 | All except `ackPhase` |
| `countPrefixAck` | `stepEarlyAck` | 108 | All except `ackHashes` and `ackPhase` |
| `frozenCountHandoff` | `step` | 1,908 | All 6 |
| `frozenCountHandoff` | `stepEarly` | 2,058 | All except `activationLast` |
| `frozenCountHandoff` | `stepHeadOnly` | 2,114 | All except `exactPrefix` |
| `frozenCountHandoff` | `stepAnyCount` | 3,326 | All except `partialOnly` |
| `frozenPrimaryLoss` | `stepLoss` | 850 | All 10 |
| `frozenPrimaryLoss` | `stepWriterOnly` | 1,570 | All except `isolatedBeforeApproval` and `oneDatabase` |
| `frozenPrimaryLoss` | `stepFrozenHead` | 850 | All except `exactRestore` |
| `primaryLoss` | `step` | 44 | All 6 |
| `primaryLoss` | `stepPrefixOnly` | 48 | `fencedFirst`, `markerRespected` |
| `writerTransfer` | `step` | 515 | All 6 |
| `freeze` | `stepFreeze` | 26,281 | All 11 |
| `reissue` | `stepReissue` | 43,038 | All 11 |
| `witness` | `step` | 66,744 | All 10, and `shapeIsThreeOfFour` |
| `witnessHonest` | `step` | 2,598,416 | All 10 |

The `witness` instance has four witnesses, every three a quorum, the first of them faulty, and a tree of five boards. `witnessHonest` has no faulty witness.

### Proved for every size

The witness proof is for any set of witnesses, any quorums of which every two share an honest witness, and any tree of boards. [proofs/witness.lean](proofs/witness.lean) states `oneCertifiedClose`, `certifiedPrefixesOrdered` and `closeExtendsCertifiedPrefixes` and proves them from the ten invariants, which are inductive together. It sets `veil.smt.trust` to false, so every solver answer is replayed as a proof term and Quint reports a property as proved only when the theorem rests on Lean's standard axioms. Three of four with one faulty witness is one instance of the assumption. The `witness` instance checks that with `shapeIsThreeOfFour`.

Nothing else here is proved for every size.

### Expected violations

These are searched for, and the check fails if one is not found.

| Assumption removed | Relation | What is reached |
| --- | --- | --- |
| Protect one folder throughout | `stepRestore` of deviceGrants | In `doubleUse`, restoring both original grants lets a second signing operation start. |
| Protect the independent checkpoint | `stepCheckpointRestore` of deviceGrants | In `doubleUse`, restoring all three grants lets two key calls start. |
| Spend before calling the key | `stepLate` of voterSigning | `unspentSignature` leaves an unused vault after signing. `doubleUse` invokes the key twice. |
| Compare and spend in one transaction | `stepSplit` of voterSigning | In `doubleUse`, both openers rely on their earlier view of the unused slot and sign. |
| Preserve the spent marker | `stepRestore` of voterSigning | In `doubleUse`, restoring an unused vault after a crash permits another signature. |
| Save the retry packet before sending | `stepSend` of voterSigning | In `lostPacket`, the recorder has the ballot but a restart leaves the voter without a copy. |
| Compare the full signer record | `stepSerial` of admissionSigner | `replacedFile` substitutes a second signer at the same serial. `splitResume` resumes from disagreeing copies. |
| Stop at an unresolved admission grant | `stepGrant` of admissionSigner | `repeatedWitness` calls the witness key twice. |
| Recheck the writer at dispatch and save | `stepFence` of admissionSigner | `fencedUse` invokes a key after withdrawal. `staleSave` advances the signer record after withdrawal. |
| Confirm the primary commit before retiring the signer reference | `stepEarly` of admissionSigner | `earlyRetirement` acknowledges the journal winner while the primary is still pending. |
| Compare the saved winner as well as the reservation serial | `stepSerial` of appendWinner | `overwritten` lets a late reply replace the first valid note. |
| Reuse the saved note | `stepRepeat` of appendWinner | `calledAgain` dispatches a fresh call after selection. |
| Verify before saving | `stepUnchecked` of appendWinner | `unverified` retains an invalid reply. |
| Compare the complete evidence | `stepHead` of appendWinner | `changedCredential` installs over an altered reservation. `changedNote` acknowledges a different valid note for the same checkpoint. |
| Enforce the fence and block transfer of a pending winner | `stepStale` of appendWinner | `fencedSave` accepts a delayed reply after fencing. `carriedPending` promotes a writer with an unacknowledged winner. |
| Check the saved request against the reservation | `stepHeadOnly` of appendAck | `alteredSlot` accepts a different credential under the same signed history. |
| Retain both adjacent signed histories | `stepEarly` of appendAck | `missingRetention` acknowledges before the retained copy advances. |
| Check the writer again at acknowledgment | `stepStale` of appendAck | `fencedAck` accepts a writer that lost authority after retaining the extension. |
| Review requires verified displacement | `stepAbsence` of displacementApproval | `absenceApproved` accepts absence alone. `forkApproved` accepts incompatible histories. |
| Recheck the decision under the recording lock | `stepCached` of displacementApproval | `doubleUse` reserves twice. `staleReview` reserves after the reviewed head changes. |
| Only the approved amendment may finish | `stepSubstitute` of displacementApproval | `changedPacket` finishes with different amendment bytes. |
| Recovery requires the recorded use of the approval | `stepJournal` of displacementApproval | `lostDecision` finishes after a restore makes the approval look unused. |
| The amendment and new ballot each need a timely reservation | `stepTime` of displacementApproval | `expiredReview` and `manualExpiryIgnored` reserve at approval expiry in scheduled and manual polls. `inheritedTime` lets a fresh ballot use the amendment’s earlier reservation time. |
| Check manual freeze under the recording lock | `stepFrozen` of displacementApproval | `frozenApproval` reserves an inspected amendment after freeze. `frozenBallot` admits a fresh ballot after freeze. In both cases the approval has time left. |
| Drain the pending amendment before freezing | `stepEarlyFreeze` of displacementApproval | `frozePending` freezes a manual poll with an unfinished amendment. |
| Recheck the writer on every recovery | `stepUnfenced` of displacementApproval | In `retiredFinish` the old writer completes the successor’s pending change. In `retiredReturn` it returns a result after losing authority. |
| Require independent acknowledgment before a case lookup | `stepEarlyRelease` of displacementApproval | `unacknowledgedReturn` releases the primary result after a crash. |
| Transfer only a pending reservation | `stepCommittedTransfer` of displacementApproval | `transferredCommit` promotes a successor after the original writer committed. |
| Require exact evidence after restart | `stepUncheckedAck` of displacementApproval | `uncheckedRecovery` accepts a result without checking the extension. |
| Compare the restored journal with independent evidence before promotion | `stepTrustBackup` of displacementHandoff | `lostSignerTransfer` promotes despite a signer checkpoint. `lostNoteTransfer` promotes despite a retained witness note. |
| Check the separate successor authorization at commit | `stepIgnoreSuccessor` of displacementHandoff | `missingSuccessorCommit` lets the current writer finish from a backup that predates its authorization. |
| Check for a prior spend across cases | `stepCaseOnly` of displacementCases | `freshDuplicate` spends a second case at a newly reviewed head for the same disputed revision. |
| Check which case earned the result | `stepBytesOnly` of displacementCases | `aliasRelease` returns a private result to a different case with identical approved bytes. |
| Reconnect the pending admission signer | `stepRolesOnly` of assignmentSigner | `successorWithoutSigner` admits the correct successor at the current serial despite the loss of the signer file. |
| Compare both role histories | `stepSerial` of accessWithdrawal | `revived` admits the withdrawn registrar when both restored files instead show an operator withdrawal at the same serial. |
| Protect the independent role record | `stepRollback` of accessWithdrawal | `revived` admits the original registrar after all three files roll back together. |
| Check the exact predecessor | `stepRevision` of observerReview | `switched` accepts Alt’s successor after A, even though the two approvals have different digests. |
| Check the distribution digest | `stepDigest` of observerReview | `substituted` hands out B while A is pinned at the same revision. |
| Require the reviewer’s copy | `stepLocal` of observerDistribution | `missingEvidence` hands out a notice without the reviewer. `lostPause` and `staleHandout` permit a paused notice or an earlier one. |
| Protect the reviewer’s copy from rollback | `stepRollback` of observerDistribution | `lostPause` and `staleHandout` remain possible when both registers agree on old data. |
| Record a verified stop durably | `step` of observerPause | `beforeCommit` allows handout after a reviewer crashes before recording the stop. |
| Hold the live check through publication | `stepCached` of observerPause | `lostStop` uses a genuine earlier answer after the authority has recorded a stop. |
| Protect the independent authority | `stepRollback` of observerPause | `lostStop` permits a handout after all evidence rolls back. |
| Consult the independent poll binding | `stepLocal` of rosterBinding | `reopened` allows pre-poll inspection with a missing local binding despite a committed decision. |
| Protect the reviewer’s latest copy | `stepRollback` of rosterBinding | `replaced` accepts Y after X when both stores and the reviewer’s evidence roll back. |
| Require the verified review itself | `stepLive` of rosterBinding | `liveOnly` installs the binding from the custodian’s export alone. `copiedReview` accepts a copy of the fields of a real review. |
| Spend the grant independently first | `stepLocalFirst` of rosterEnrollment | `orphanedLocal` finds a local claim after restart that the custodian never committed. |
| Wait for the local commit | `stepEarly` of rosterEnrollment | `unrecordedDispatch` releases device requests while the organizer’s journal is still empty. |
| Check the current registrar before dispatch | `stepCached` of rosterRecovery | `oldDispatch` contacts a device after the registrar’s key was withdrawn. |
| Keep the revision history across key changes | `stepReset` of rosterRecovery | `resetFloor` lets the successor claim an already consumed revision under a new election code. |
| Protect the latest checkpoint independently | `stepRollback` of rosterRecovery | Restoring both copies lets `repeatedClaim` spend a challenge twice and `revivedKey` accept a withdrawn key. |
| Recheck revisions under the writer lock | `stepCached` of rosterApproval | `staleRevision` consumes an older revision after a newer one. `equalRevision` consumes the same revision under another code. |
| Require the staged policy and the exact signed scope | `stepUnpinned` of rosterApproval | `policySwap` substitutes a different roster. `unsignedAlias` uses another ID without a signed grant. |
| Check expiry at commit | `stepClock` of rosterApproval | `expiredGrant` accepts a grant that expired after inspection. |
| Commit before replying | `stepLate` of rosterApproval | `lostRetry` grants the same challenge twice after the first reply is lost. |
| Each sender counts once per recipient | `stepDuplicates` of guardianExchange | In `duplicateSubstitution`, a repeat delivery fills a missing sender's place. All three guardians sign and the election locks with only five distinct pairs checked. |
| A guardian checks its shares before signing | `stepEarly` of guardianExchange | In `signedWithoutOpening`, all three guardians sign and the election locks without a single private check. |
| The clock is checked again when reserving | `stepDispatchOnly` of admissionWindow | `lateReservation` reserves at the deadline after an on-time dispatch. |
| A refusal persists its deadline observation | `stepLostLatch` of admissionWindow | `reopenedAfterRollback` reserves after seeing the deadline and rolling the clock back. |
| The retained clock commits first | `stepPrimaryFirst` of clockRetention | In `lostCutoff`, only the primary saves the cutoff observation. A crash and restore erase that observation and allow a new reservation at 100. |
| Recovery compares both clock values | `stepHeadOnly` of clockRetention | `ignoredCutoff` accepts the restored ballot history and authorizes a new reservation at 100 even though the retained clock still says 200. |
| The independent journal must agree | `stepHistory` of clockRepair | `missingSlot` ignores a pending reservation absent from the primary. `otherSignature` accepts the same root with a different signed note in custody. |
| A reviewed gap names both values | `stepStale` of clockRepair | `reusedReview` takes another sample after an interrupted repair raised just the retained floor. |
| The sample must cover the retained floor | `stepRewind` of clockRepair | `erasedCutoff` brings both copies below a closing time they had already observed. |
| Promotion checks the pending packet as well as the signed head | `stepHeadOnly` of reservationJournal | `rivalAfterRestore` requests signatures for two different packets at one position after the backup loses the first reservation. |
| The writer is still authorized when a witness replies | `stepUnfenced` of reservationJournal | In `retiredCommit`, the former writer commits its delayed reply after the successor takes over. |
| Signing requires a fresh journal check | `stepOffline` of reservationJournal | `offlineSignature` sends a request to the witness while the authority is unavailable. |
| Reservations respect independent freeze intent | `stepIgnoreIntent` of guardedFreeze | In `rivalReservation`, a reservation wins after an interrupted freeze left the primary open. |
| Both clocks agree before freeze intent | `stepIgnoreGap` of guardedFreeze | `brokenClock` records an intent after only the retained clock reached cutoff. |
| The journal acknowledges both freezes before signing | `stepEarly` of guardedFreeze | `prematureClose` requests a signature before the independent acknowledgment. |
| The signer checks the writer again | `stepUnfenced` of guardedFreeze | `retiredClose` lets the fenced writer use a prior acknowledgment. |
| An acknowledged binding cannot be recreated | `stepRebind` of closeBinding | `rebound` lets an older primary bind the same ledger again and proceed after losing the acknowledged row. |
| A fresh locked read precedes acknowledgment | `stepCached` of closeBinding | `staleAcknowledgment` confirms a binding that disappeared after an earlier read. |
| Compare the ledger identity on every use | `stepSubstitute` of closeBinding | `wrongLedger` uses a different ledger with the same election and frozen head. |
| The writer must still be active | `stepUnfenced` of closeBinding | `fencedUse` lets a retired writer use the acknowledged binding. |
| Signers require the exact durable request | `stepNoIntent` of guardedClose | `missingIntent` releases a request before it is saved. `rivalRelease` releases a different request despite an existing intent. |
| The authority validates a reply before retaining it | `stepTrustReply` of guardedClose | `badWinner` stores an invalid voting response. The subsequent independent check still blocks installation. |
| Advancement compares the full acknowledged response | `stepHeadOnly` of guardedClose | `lostWinner` advances after primary rollback. `substitutedWinner` advances with a different valid signature in the primary. |
| Check independent evidence that no signer was issued | `stepEmpty` of signerProvisioning | After local rollback, `reusedEmpty` starts a second signer and `secondIdentity` anchors it. |
| Consume the grant before writing the checkpoint | `stepLate` of signerProvisioning | `lateDecision` commits a signer while the grant still looks unused. A restore then permits `secondIdentity`. |
| Check the writer before opening and admitting work | `stepCached` of signerProvisioning | `revokedPublication` opens the signer for a fenced writer. `revokedUse` admits its request. |
| Keep the issuance decision outside the local backup | `stepRollback` of signerProvisioning | After restoring the authority too, `unanchoredRival` grants B while A’s claim has no local anchor. In a separate trace, `secondIdentity` commits B’s checkpoint after A’s. |
| Stop on an unresolved grant | `stepRetry` of votingSigner | `reopenedGrant` admits a retry after a crash before key use. `doubleIssue` invokes the key twice after losing an unsaved result. |
| Recheck the writer before key use and release | `stepCached` of votingSigner | `fencedCall` invokes the key after withdrawal. `fencedReply` returns the saved signature to the withdrawn writer. |
| Retain the response before returning it | `stepEarly` of votingSigner | `unretainedReply` hands the recorder a row while the independent checkpoint still shows only a pending grant. |
| Recheck the voting row when returning a saved canvass signature | `stepHeadOnly` of canvassSigner | `otherWinner` accepts a different voting row and its own statement. `wrongStatement` accepts a statement for the wrong row. `unacknowledged` accepts a voting row without its acknowledgment. |
| Bind downstream requests to the winning rows | `stepRival` of guardedCanvass | `wrongVotingRow` asks for a canvass signature on the losing voting row. `wrongCanvassRow` asks the witness to cover the losing canvass row. |
| Recheck the exact winner | `stepCached` of guardedCanvass | `lostRace` installs a different winner using the local candidate’s check. `uncheckedRetry` installs a response after restart without checking it again. |
| Confirm every acknowledged predecessor | `stepSkip` of guardedCanvass | `absentCanvass` sends a witness request after the primary loses its acknowledged canvass row. |
| Wait for witness acknowledgment | `stepEarly` of guardedCanvass | `prematureClose` releases the verified close after the primary write but before the independent acknowledgment. |
| Preserve the request, timestamp and intake signature between key calls | `stepDrift` of checkpointSigner | `resampled` changes the time. `substituted` changes the request. `changedIntake` replaces a saved intake signature with a different valid one. |
| Refuse an unresolved operation | `stepRetry` of checkpointSigner | `repeatedWitness` invokes the witness key twice. |
| Recheck the writer before use and release | `stepCached` of checkpointSigner | `fencedUse` calls a key after withdrawal. `fencedRelease` returns a complete note to a fenced writer. |
| Verify and save each signature in order | `stepUnchecked` of checkpointSigner | `invalidIntake` grants witness work after an invalid intake reply. `earlyRelease` returns the note before the witness signature is durable. |
| Guard both callbacks | `stepOnce` of guardedTally | `fencedCall` dispatches the second callback after a fence. `redundantCall` signs the first row again after a restart despite its saved signature. |
| Compare the exact prior before every append | `stepOverwrite` of guardedTally | `overwritten` lets a delayed caller replace the first signature after its rival has committed. |
| Validate and retain the whole batch | `stepPartial` of guardedTally | `partialWinner` accepts one row as the winner in a two-contest election. |
| Derive the final checkpoint from the winning batch | `stepStale` of guardedTally | `losingCheckpoint` sends the witness a checkpoint for batch A after B won. |
| Confirm the final note before release | `stepEarly` of guardedTally | `earlyTally` releases a tally before the authority acknowledges the note. |
| Recheck the writer on delivery | `stepCachedPermit` of countSignerFence | `cachedPermitUsed` grants a delayed request from the original writer after promotion. |
| Compare local state with the outside checkpoint on reopen | `stepTrustLocal` of countSignerFence | `staleReopen` puts an older local copy back in service. Later key operations still require current state. |
| Drain an outstanding call before acknowledging the fence | `stepEarlyFence` of countSignerFence | `fenceBeforeResolution` acknowledges the fence with a call unresolved. |
| Retry from the retained signature | `stepResign` of countSignerFence | `repeatedKeyCall` invokes the key twice even though the caller receives the original signature. |
| Compare the whole prefix before releasing a saved winner | `stepScalar` of countPrefixAck | `staleSlotReturned` returns an already observed winner to a restored recorder with the same serial and fewer rows. |
| Compare every ordered row | `stepLast` of countPrefixAck | `forkAcknowledged` acknowledges a substituted first row because the final row and stage still match. |
| Compare the compaction phase | `stepNoPhase` of countPrefixAck | `lostCompaction` acknowledges two loose rows after the checkpoint already observed their compacted batch. |
| Observe before acknowledging | `stepEarlyAck` of countPrefixAck | `prematureAppend` acknowledges the first row before observation. `prematureCompaction` acknowledges a complete batch while the checkpoint still holds the loose rows. |
| Activate the successor last | `stepEarly` of frozenCountHandoff | `earlyActivation` opens B’s reservation gate while the signer is still fenced. Subsequent use still requires the new signer generation. |
| Compare the signed count rows at transfer | `stepHeadOnly` of frozenCountHandoff | `forkTransferred` changes the first of two rows. `middleTransferred` changes only the middle of three rows. Both moves preserve the frozen head and ledger serial. |
| Require a partial count | `stepAnyCount` of frozenCountHandoff | `emptyApproved` authorizes a handoff before the first confirmed row. `completeApproved` authorizes one after the last row, before compaction. |
| Fence the missing database as well as A | `stepWriterOnly` of frozenPrimaryLoss | `bothDatabasesUsed` lets B use the replacement and then the returning original after the move committed. |
| Match the restored records against independent evidence | `stepFrozenHead` of frozenPrimaryLoss | `admissionLost` permits use with a missing admission slot. `guardianChanged` accepts a different guardian response after approval. |
| An independent source confirms the latest head, freeze and reservation after primary loss | `stepPrefixOnly` of primaryLoss | `rivalAfterLoss` requests a different ballot, `staleAfterLoss` resumes behind a witnessed commit and `reopenedAfterLoss` resumes at the same head after losing a freeze decision. |
| At most one faulty witness | `witnessTwoFaulty` | `twoClosesCertified` |
| An honest witness keeps its files | `stepRollback` of witness | `twoClosesCertified`, `forkedPrefixesCertified`, `reopenedAfterClose` |

The shortest witness trace has six steps. Voting ends. Witness 2 and witness 4 close board `a`, and with the faulty witness 1 that is a quorum. Witness 2 loses its files. Witness 2 and witness 3 close board `aa`, and with witness 1 that is a second quorum.

## How to run

For the PostgreSQL replays, install the [local server tools](../docs/development.md#check-the-postgresql-path) and run as an ordinary user. Set `PG_BINDIR` if `pg_config` cannot locate them. Each replay uses a fresh disposable cluster.

```sh
npm ci --prefix specs --ignore-scripts --no-audit --no-fund

node specs/check.ts            # typecheck, scenario tests, simulation: Node only
node specs/check.ts recording  # the same for one model
node specs/mbt/roster-approval.ts      # signed enrollment claims and lost replies
node specs/mbt/assignment-recovery.ts  # seven assignment and three signer traces
node specs/mbt/access-withdrawal.ts    # all ten three-file role traces
node specs/mbt/admission-signer.ts     # supervised intake and witness grants, restart and acknowledgment
node specs/mbt/append-ack.ts           # committed reissue, interrupted retention and acknowledgment
node specs/mbt/voter-signing.ts        # SQLite vault and encrypted retry slot
python3 -IB specs/mbt/device-grants.py # local grants and independent checkpoint across restores
make poll-cli                  # Format 2 verifier for retention and writer transfer
node specs/mbt/retention.ts    # SQLite primary
node specs/mbt/clock-retention.ts  # scheduled poll, separate SQLite clock record
node specs/mbt/clock-repair.ts     # two stopped SQLite process cuts and independently signed evidence
make hosted-install            # PostgreSQL driver
./deploy/test-postgres.sh deploy/postgres/test-retention-traces.ts
./deploy/test-postgres.sh deploy/postgres/test-transfer-traces.ts
node tests/test_revision_rival.ts
./deploy/test-postgres.sh deploy/postgres/test-revision-rival.ts

(cd specs && npx quint veil install)        # once: a Lean toolchain and Veil, in your home directory
node specs/check.ts verify                  # every state at the bounds, expected violations, the proof
node specs/check.ts verify --group=1        # repeat one of the three CI jobs (1, 2 or 3)
node specs/check.ts verify release # proposed change controls
node specs/check.ts verify device-grants # two local spends and optional checkpoint
node specs/check.ts verify voter-signing # one-use key and keyless retry
node specs/check.ts verify admission-signer # supervised grants through acknowledgment
node specs/check.ts verify append-winner # save a verified note before primary commit
node specs/check.ts verify append-ack    # explicit acknowledgment after interruption
node specs/check.ts verify displacement-approval # proposed one-time approval
node specs/check.ts verify observer-review # signed successors and withheld approvals
node specs/check.ts verify observer-distribution # paired registers, crashes and rollback
node specs/check.ts verify observer-pause # independent pause record
node specs/check.ts verify roster-binding # independent binding and restored enrollment logs
node specs/check.ts verify roster-enrollment # independent and local enrollment commits
node specs/check.ts verify roster-recovery # proposed registrar rotation and recovery
node specs/check.ts verify assignment-recovery # assignment and pending signer recovery
node specs/check.ts verify access-withdrawal # both local files restored
node specs/check.ts verify signer-provisioning # proposed recovery before the first request
node specs/check.ts verify witness          # one model
node specs/check.ts verify witness stepRollback  # one step relation of one model
```

`quint veil install` puts Lean 4.35.0 under `~/.elan` and Veil under `~/.quint`, about 5.5 GB together. That toolchain is separate from the one the repository pins. The Node-only run takes a few minutes on one processor. `verify` runs 159 exhaustive checks and 162 searches for observations, then checks the witness proof. The largest check visits about 2.6 million states.

The [exhaustive workflow](../.github/workflows/models.yml) runs during [Full CI](../docs/development.md#continuous-integration) or on demand. It assigns each model to one of three jobs. Each job installs its own checker. A failure in one leaves the other jobs running. The [registry](check.ts) compares the combined groups with the Quint files on disk and refuses a missing or duplicate model. Keep all scenarios, expected violations and proof checks for a model together. The witness job also exports TLA+ and compares it with the checked-in file. Run `make spec-verify` for the complete set on one machine.

The first split and the preceding serial run checked the same 22 models and 165 commands. GitHub recorded these job durations, excluding queue time. The three jobs began together.

| Run | Elapsed | Sum of job times | Time spent installing the checker and Lean across all jobs |
| --- | ---: | ---: | ---: |
| [Serial](https://github.com/SafeVote/safevote/actions/runs/48715119031) | 34m 47s | 34m 47s | 6m 53s |
| [Three groups](https://github.com/SafeVote/safevote/actions/runs/48718119122) | 23m 57s | 63m 36s | 25m 54s |

Both runs passed. Group 1 took 23m 57s, group 2 took 19m 41s and group 3 took 19m 58s. The current suite also checks displacement approval, signer provisioning and recovery of voting, canvass and checkpoint signatures, so use a fresh baseline when comparing toolchain installation changes.

To run individual checks from `specs/`, use

```sh
npx quint test recording.qnt --backend typescript --main recording --match concurrentRetryTest
npx quint run recording.qnt --backend typescript --main recording --step step --max-samples 1000 --invariants pendingIsCurrent
PATH="$HOME/.elan/bin:$PATH" npx quint verify witness.qnt --backend veil --main witness --step stepRollback --no-invariant --observation twoClosesCertified
```

Put the model file before `--invariants`. Pass `--backend typescript` to `run` and `test`: the default backend downloads a separate evaluator.

## How the models are tied to the code

The [admission signer replay](mbt/admission-signer.ts) compares 91 states across eight traces. It uses a fresh test-election credential change, the SQLite primary, the reservation journal and the signer file. The `Complete`, `Concurrent`, `LostGrant`, `LostReply`, `Resume` and `Fence` traces follow the two verified key operations, including interruption before and after a signature is saved. The `Serial` and `Early` controls compare the first unsafe model step with the real refusal to replace a signer or acknowledge too early. The [supervised signer tests](../tests/test_admission_signer.ts) also exercise concurrent callers and missing or replaced files.

The [append replay](mbt/append-ack.ts) compares 20 states in two traces with SQLite, native Lean and a pre-signed credential change. It interrupts both recovery writes, checks refusal on startup, changes a credential and retries the exact recorded result after reopening. Five further states match a weakened model before the real journal refuses a fenced writer. The witness callback runs once.

The [voter signing replay](mbt/voter-signing.ts) compares 77 states across nine traces with the SQLite vault and encrypted retry slot. It drops volatile handles on restart and reopens the same assignment. A second reader keeps the exact packet after the first clears it, then encounters a conflict and confirms the slot is empty. In a separate comparison with `splitTest`, SQLite refuses the stale second claim that the weakened model allows. The replay uses opaque vault bytes and treats message validation, signing, recording and receipt checks as symbolic.

The [observer review replay](mbt/observer-review.ts) compares 15 CLI decisions
from six traces and the first divergence in two weaker controls. Run
`node tests/test_observer_authorization.ts --model` after building the verifier.
The [signed fixture](../tests/test_observer_authorization.ts) checks all three
comparison results, invalid pairs and handouts against an exact pin. The office
signs one decision twice in different envelopes. A successor of the second
passes review under that envelope and fails under the first. The replay
supplies the reviewer’s pins and uses paired registers for publication.
Separate cases race two updates and check that a recorded pause survives
reopening.

The [pause replay](mbt/observer-pause.ts) runs with
`node tests/test_observer_authorization.ts --pause-model`. It compares the
four durable stop flags and command outcomes across 85 states in 13
traces, sharing observations for common prefixes. A [test driver](../tests/observer-pause-crash.py)
exits before the interlock, after syncing it but before the database
commit, after the authority commit and after the reviewer’s commit.
At each exit and after an exact retry finishes the stop, the replay compares
the read-only `check-pause` report with the model’s four flags and checks
that no file changed. Fresh readers check the exact disagreement in each
paused file. Restoring both registers still blocks distribution and advance.

The model’s ghost history and cached answer stay symbolic. The real command
rechecks after a successful preflight and refuses the handout allowed by
`cachedTest`. A crash before the interlock or restoration of every file
that recorded the stop permits the original signed handout again.

The [roster approval replay](mbt/roster-approval.ts) checks 44 states across all 14 scenarios. Two SQLite connections take turns claiming approved proposals. The native verifier prepares and checks statements signed with disposable Ed25519 keys. After each step a fresh reader checks the pinned policy, challenge, exact statement and signature, including unclaimed rows. The traces cover expiry, aliases, changed scopes and revision ordering across issuers and election references.

A lost reply closes and reopens one connection, leaving the other caller's grant intact. In `lateTest` SQLite retains the claim before the lost reply. In `cachedTest` it checks the revision again under the lock. In each case the real journal must refuse the final claim that the weakened model permits. The replay assumes staging and approval, controls the clock and stops before device delivery. [Separate tests](../tests/test_roster_crash.ts) exercise process termination.

[mbt/assignment-recovery.ts](mbt/assignment-recovery.ts) compares 62 states across seven traces with the local approval journal, role checkpoint and organizer grant checks. `successionTest` covers a withdrawn account and its replacement, `competingUpdatesTest` rejects a stale write, `rollbackTest` restores an older journal, and `retirementTest` tries to reuse the former successor.

`sameSerialTest` substitutes a complete journal with the original roles reversed. Neither the original account pair nor the swapped one can pass both stores. A [separate test](../tests/test_access_checkpoint.ts) checks two journals that differ only in which successor retired. In `lostCopyTest`, the local journal disappears after the operator loses access. Reopening fails until the test supplies a complete copy saved after withdrawal. The registrar can then work, and the former operator remains blocked.

`restartTest` drains a registrar grant and reopens an unchanged approval journal. It withholds the role checkpoint, then the signer file for a pending key replacement. Each absence stops reopening. Restoring both files lets the supervisor replay the saved witness note without signing again. Only the new grant can retrieve the exact replacement result. The test uses local SQLite files and retains the original supervisor’s public roster. It does not recover lost signing keys or establish independent custody after host loss.

Three more traces compare 24 states after the registrar changes from A to C. They start from copies of the same stopped SQLite recording. In `signerLostTest` both local role files match the pinned withdrawal record. Removing the signer file still stops two fresh attempts to reopen, leaves the exact reservation and revision 5 signer checkpoint unchanged and blocks the old callback. In `signerRetainedTest` C retrieves the original result without a new signature or timestamp. In `signerRolesOnlyTest` the supervisor refuses to open. A separate test binding that checks only roles grants C a port with no working election callback.

The [withdrawal replay](mbt/access-withdrawal.ts) compares 67 states in ten traces. Fresh readers check both SQLite assignment rows and ask the [independent store](../remote/organizer/access-withdrawal.ts) to verify the expected full assignment after each commit. Exceptions interrupt the writer after the first or second commit. A new supervisor refuses a missing or misidentified authority, stale successors and a substituted pair that passes the weaker serial-only check. Restoring all three files deliberately revives the old account. The model’s historical high-water marks exist only in the checker.

[mbt/management.ts](mbt/management.ts) replays the 14 states of `retainedRevocationTest` and 17 states of `drainTest` against the organizer binding, SQLite approval journal and [separate local checkpoint](../remote/organizer/access-checkpoint.ts). A saved grant must stop working after withdrawal. The supervisor rejects a directory snapshot that would restore it. A second trace holds a lookup and callback open during shutdown, then tries old grants against the reopened service. The test substitutes stand-ins for the election operations behind the ports.

[mbt/recording.ts](mbt/recording.ts) asks Quint for the eleven states of `concurrentRetryTest`. Two connections to the real SQLite store pause at the signing callback. A third connection inspects the pending and committed bytes. Lean checks two valid line orders of the same signed note. Releasing the workers in model commit order must give the first committed history to both and to a stale-head retry. The test observes transaction boundaries and checks both signatures separately, without instrumenting the verifier. A [second SQLite replay](mbt/recording-resigned.ts) follows ten states through loss of the first response and restart. A different valid P-384 signature on the same ballot returns the original receipt. A damaged signature claiming that tracker is refused. The independent SQLite connection observes one original body and note throughout both retries.

The [Format 2 rival-revision test](mbt/revision-rival-runner.ts) runs six directed schedules on [SQLite](../tests/test_revision_rival.ts) and [PostgreSQL](../deploy/postgres/test-revision-rival.ts). Two valid signed ballots use the same handle, credential and revision 2 with different trackers. Each ballot takes the first reservation in a fresh database or tenant. A separate reader checks the stored request and note. Lean checks which trackers appear in the witnessed history.

| Witness schedule | What the test checks |
| --- | --- |
| Hold the first response | The rival gets `recording-pending` and readers see only revision 1 until the witness replies. |
| Finish on the other connection | The second connection resumes the original request while its response is delayed. The late reply returns the same result and adds no slot. |
| Interrupt and reopen | Both writer connections close after the witness call fails. The reserved bytes survive, the rival still gets `recording-pending` and resumption requests exactly the original checkpoint. |

After commit the rival receives `stale-head` at the old head and `ballot.revision` at the new one. Reopening and retrying the winner always returns the exact response without calling the witness again. The latter two schedules ask twice for the same checkpoint and replay a fixed signature. They exercise the ordinary recording store. A supervised signer with an uncertain key operation follows the [separate recovery procedure](../docs/recovery.md#resume-an-admission-signature).

The same commands run six additional [supervised schedules](mbt/guarded-revision-rival.ts)
per database with fresh signing keys. In both arrival orders, another
connection tries the rival before the first key is called. It sees the
previous head and a pending reservation. The test then interrupts the
original request at one of three points.

| Last durable signer state | Result after reopening |
| --- | --- |
| Intake grant (revision 2) | Two restart attempts stop with `witness-signer-unresolved`. The original reservation remains pending. |
| Witness grant (revision 4) | The intake result survives. Recovery still stops because the witness result is uncertain. |
| Both verified signature parts (revision 5) | Recovery reconstructs the same reply and records the winner once. Retry returns its original receipt. |

The test checks the exact request, witnessed history and signer journal.
No restart requests another signature or clock sample. It simulates lost
replies by throwing after key calls or note assembly and reopening durable
stores under the same writer. Process termination and transfer to a new
writer need separate tests.

These observations concern admission. The [receipt tests](../tests/format2-receipt-cases.ts) check final disposition at tally.

The [retention replay](mbt/retention-runner.ts) compares four traces, 27 states per backend, against [SQLite](mbt/retention.ts) and [PostgreSQL](../deploy/postgres/test-retention-traces.ts). Each uses a separate SQLite file for retained history and the freeze marker. Each PostgreSQL trace gets its own writer login. The replay steps inspect both stores directly so a service read cannot repair a missed update before the comparison.

| Trace | States | What the replay checks |
| --- | --- | --- |
| `storageFailureTest` | 7 | Saving a credential change fails after the primary commits. A head read catches up before the retry returns the original result. |
| `historicalRetryTest` | 10 | A ballot follows a credential change whose reply was lost. Retrying the change returns the original reply and preserves the later head. |
| `freezeFailureTest` | 4 | The primary freezes but saving the marker fails. Recovery reopens both stores without an in-memory hint and saves the marker before returning. |
| `freezeRollbackTest` | 6 | After a successful freeze, removing only the primary freeze restores the open poll at the same signed head. Recovery refuses with `stale-prefix`. |

The replay also checks that a matching frozen primary reopens successfully before the simulated rollback. The other four scenarios, including `closeSignerTest`, run only in Quint. Separate [retention tests](../tests/test_retained_store.ts) check the marker before the first close signer. Run `make retention-test` for those checks and [tests of the saved chain](../tests/test_prefix.ts). The [poll tests](../tests/test_poll.ts) exercise supervised restarts on both backends.

The [clock retention replay](mbt/clock-retention.ts) compares 16 states across three traces with a scheduled SQLite poll. Separate read-only connections inspect both saved clock values, including the gap between commits. The replay checks that no slot was reserved and no signer was called.

| Trace | States | What the replay checks |
| --- | --- | --- |
| `sameHeadTest` | 5 | A refused request records the cutoff. Restoring the primary to its original backup leaves the same ballots but an earlier clock, so recovery stops. |
| `gapTest` | 4 | An interruption after saving 200 in the retained file rolls back the primary transaction. The two values differ and recovery stops. |
| `retryTest` | 7 | An unavailable retained file leaves both clocks unchanged. Recovery succeeds, a retry records the cutoff and the writer still refuses a fresh request when the clock returns to 100. |

For each of the two seven-state counterexamples, `primaryFirstTest` and `headOnlyTest`, the replay checks the first difference from SQLite and the complete expected Quint trace. Only Quint runs the weaker rules. The test injects failures at the storage boundary and supplies clock readings. It does not simulate a power loss or run PostgreSQL. Run `make spec-test` for the replay.

The [stopped repair replay](mbt/clock-repair.ts) compares 28 events and durable clock pairs across six SQLite traces, starting at inspection. It kills a child after the retained commit and, separately, after the primary commit before reporting success. Reopening distinguishes a stale review from a completed repair. Other traces check a clock rollback, a pending journal without a primary slot, a signed reissue and a rival journal with the same root and reordered valid signatures. The replay checks where all four weakened traces first disagree with the real refusals. It supplies clock samples and simulates the independent review. The cuts test process death on SQLite, without simulating disk failure or running PostgreSQL.

The [reservation replay](mbt/reservation-journal.ts) uses a real SQLite journal with a symbolic primary and witness. It follows 37 states across four normal scenarios. `sameHeadTest` refuses promotion after a restore loses the pending packet. `interruptedTest` stops between reserving in the journal and committing in the primary. `outageRetryTest` retries after outages before signing and before acknowledgement. `fencedSignerTest` refuses a delayed reply and lets the new writer finish the same reservation. The replay also checks the first unsafe step of each weakened scenario. Only Quint continues along those unsafe paths.

The [guarded freeze replay](mbt/guarded-freeze.ts) compares 65 states across nine manual traces with a SQLite custody journal. It reopens the journal between writes, retries the exact freeze and checks for a lost reservation, a missing marker and primary rollback before and after acknowledgment. The recovery trace checks a read before and after acknowledgment, a refused reservation and a lost primary marker. The guards reject a rival reservation after intent, a premature signing request and a signing request after fencing. The weaker models allow those steps. The primary and retained markers are symbolic. No key is used. Run `node specs/mbt/guarded-freeze.ts` to repeat the comparison.

The [close binding replay](mbt/close-binding.ts) compares 56 states from eight traces through the [recorder](../remote/format2/recorder-close.ts). Lean verifies the history. SQLite holds the frozen prefix and reservation authority. The primary and two close ledgers are symbolic. The recorder rejects rebinding after rollback, acknowledgment from a stale read, ledger substitution and use by a fenced writer. The interruption trace stops at the second restart because the recorder has no separate acknowledgment call. The successful retry reaches the first close-ledger write and stops before signing. Run `node specs/mbt/close-binding.ts` to repeat the comparison.

The [guarded close replay](mbt/guarded-close.ts) compares 147 states across all thirteen named traces to the SQLite recorder, independent custody journal and close ledger. Lean verifies the signed voting rows and derives the canvass request. A two-caller fixture interrupts retention, the primary SQL commit and acknowledgment. After restart, the two signed replies converge on the retained winner. Five weakened transitions are refused. The Quint model represents one outstanding signer and stops before canvass signing. Run `node specs/mbt/guarded-close.ts` to repeat the comparison.

The [voting signer replay](mbt/voting-signer.ts) compares 41 observable states across six traces with the signer, checkpoint, authority and SQLite recorder. The traces cover lost replies, interrupted key use and withdrawal of the writer’s authority. The test injects exceptions and reopens the files. One further model step leaves the state unchanged inside a single API call. The replay checks that step separately. The [process test](../tests/test_recorder_signature_crash.ts) covers forced termination.

The [canvass replay](mbt/guarded-canvass.ts) compares 43 states across three traces with `prepareClosed`, Lean, a SQLite close ledger and fresh test signatures. In the successful trace, a competing caller wins both rows and the witness note. After a lost witness reply, the replay reopens the ledger and checks the exact verified close against the winning rows and note. Losing an acknowledged canvass row stops a retry. Dropping the final acknowledgment blocks the early release allowed by the weaker model. The primary and frozen reservation are simulated, and callbacks control the races. Run `node specs/mbt/guarded-canvass.ts` to repeat it.

The [checkpoint signer replay](mbt/checkpoint-signer.ts) compares 103 states across twelve traces with the [SQLite signer store](../remote/format2/witness-store.ts) and its separate checkpoint. It reopens both files and compares the request digest, original timestamp, pending grant and exact saved signature bytes. Seven traces run to completion. In five weakened traces the replay stops at the first difference. The store preserves the original time and intake signature, refuses a different request and an unresolved witness retry, and rechecks authority after committing the grant. The test supplies clock readings, authorization decisions and signature-sized byte strings. Key calls, cryptographic verification and release of the assembled note are symbolic. Run `node specs/mbt/checkpoint-signer.ts` to repeat it.

The [tally replay](mbt/guarded-tally.ts) compares 95 states across five traces through `prepareGuardedTally`. It uses Lean, a SQLite ledger and a fresh [two-contest election](../tests/two-contest-fixture.ts) with zero turnout and an external guardian callback. Reopening the ledger after each append still takes just two count calls in total. In a separate race, the stale append fails and the next caller completes the tally using the competing first signature. A fence stops the second call and a dropped witness acknowledgment blocks release. The primary and frozen reservation are simulated. Run `node specs/mbt/guarded-tally.ts` to repeat it.

The [PostgreSQL writer transfer replay](../deploy/postgres/test-transfer-traces.ts) checks the ten states of `pendingSignerTest`. The first writer reserves a ballot and waits for a witness. After transfer the successor refuses a competing credential change and resumes the reserved ballot. The former writer’s witness reply arrives first but cannot commit. Two valid orderings of the signatures distinguish the writers’ replies. The test checks the successor’s commit, retention and exact retry separately.

The other three writer transfer scenarios run in Quint only. Separate PostgreSQL tests cover [historical retries and the frozen close journal](../deploy/postgres/test-transfer.ts) and [refused or interrupted transfers](../deploy/postgres/test-transfer-refusals.ts). Changing database access cannot cancel a signature already in progress. The [rehearsal](../docs/hosting.md#format-2-writer-handoff) assumes a trusted supervisor and stable grants and retained history during the transfer.

## Limits

- The models simplify the code. A replay compares only the schedules and observations it exercises. The recorder tests cover named interleavings on both storage backends.
- The bounds are small. Two workers can miss a fault that requires three.
- The exhaustive results trust Quint's translation to Veil and Veil's model checker. The proof trusts Quint's translation and Lean's kernel. It is a proof about the model.
- The properties concern safety. A stalled signer or unavailable authority can still prevent a handoff from completing.
- A faulty witness signs everything. The example fixes the first witness as faulty by symmetry. The proof allows any choice consistent with honest quorum intersection.
- The voting window model remembers an observed deadline. If a clock passes the deadline and jumps back between observations, the recorder has no evidence of that change. The [clock retention model](clock-retention.qnt) studies restores after an observation.
- When Veil reports a violated invariant, Quint downloads a small evaluator to `~/.quint` to name it. The expected violations here use `--observation`, which does not.

## Compare model-checker installation costs

Run the [manual toolchain comparison](../.github/workflows/model-toolchains.yml) on the revision under review. One runner installs the locked Quint checker and packages its complete managed toolchain. Three fresh runners each install their own checker. Three matching runners verify the producer’s archive digest before unpacking it. An individual [checker control](../.github/scripts/veil-trial.qnt) must both prove that a two-state model stays in bounds and find a counterexample to a false invariant. The restored controls and all six model-group runs execute with only private loopback available.

The report compares the names of all checks and their explored state counts for each pair on the same source commit and runner image. It records model-checking seconds, total runner minutes for each job, and the separate cost of preparing the transferred checker. Rerun the whole workflow to obtain a new paired sample. Each result artifact contains the check list and state counts for one group and installation method. The [first completed comparison](../docs/measurements/model-toolchains-48874941681/README.md) preserved the same 409 outcomes on both paths. The ordinary model jobs continue to use fresh installations.

## Generated files

[tla/witness.tla](tla/witness.tla) is the generated TLA+ module for the `witness` instance. It uses Apalache’s `Variants` and `Apalache` modules and type annotations. The export job verifies the Apalache 0.62.4 and Temurin 21 runtime archives against their SHA-256 pins. It runs locked Quint in a fresh Linux network namespace with only private loopback available, compares the exact module bytes, and saves the generated file as the `tla` artifact. The three Veil jobs run separately. [Exhaustive workflow](../.github/workflows/models.yml)

On macOS arm64, Quint 0.35.0 with Apalache 0.62.4, Temurin 21.0.13.1+2 and Node 24.24.0 reproduced all 18,343 bytes of the checked-in module. Its SHA-256 was `73b741db330a10abf3c0510052c822080c6bc72bf322ba477825789a7e73fa43`. That run used a macOS sandbox restricted to loopback. The [Ubuntu 26.04 run](https://github.com/SafeVote/safevote/actions/runs/48873433230/job/150295743787) produced the identical file in a fresh network namespace with only loopback enabled. To repeat this check on its own, run `gh workflow run models.yml --ref main -f export_only=true`.

To repeat the comparison on macOS arm64, run from the repository root with the pinned Node on your path. This local command uses the host’s loopback interface.

```sh
make specs/node_modules/.safevote-stamp
trial=$(mktemp -d)
python3 -IB .github/scripts/model-export.py fetch "$trial/tools"
python3 -IB .github/scripts/model-export.py compare "$trial/tools" "$trial/witness.tla" "$(command -v node)"
```
