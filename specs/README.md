# Protocol models

Lean implements ballot preparation, admission and the public verifier. Its proofs cover specific computations, including how a signed append preserves the prior log. Quint models how the service coordinates those operations while requests arrive twice or at once, replies are lost, processes stop, the clock passes the deadline, a second writer appears or a witness loses its files.

Most [Quint](https://quint-lang.org) models transcribe the checks in the running code. The [assignment recovery model](assignment-recovery.qnt) explores a proposed design for replacing an organizer after access is withdrawn. Its exhaustive results apply only to that design. Four traces also exercise the local assignment stores. The tables distinguish three kinds of evidence.

| Result | Meaning |
| --- | --- |
| Proved for every size | The property holds for every value of the model's constants. Lean's kernel checked the proof on Lean's standard axioms. |
| Every state at a bound | A model checker visited every reachable state of one small instance. Larger instances are not covered. |
| Simulated | Random runs of a fixed length. A violation that needs an unlucky interleaving can be missed. |

All of them are statements about the models. The [model-based tests](#how-the-models-are-tied-to-the-code) are what connect a model to the code.

## What is modelled

| Model | Code or design it describes | Left out |
| --- | --- | --- |
| [release.qnt](release.qnt) | Proposed [release review and emergency repair](../docs/change-management.md) through the first resumption of voting | Authenticating the actors, implementing deployment, simultaneous loss of all retained copies and repeated incidents |
| [assignment-recovery.qnt](assignment-recovery.qnt) | Proposed recovery of registrar and operator assignments from an independent checkpoint | Authentication, how the authority keeps its checkpoint durable and the implementation of the proposed service |
| [management.qnt](management.qnt) | [Organizer access](../remote/organizer/management.ts) during role withdrawal and supervised restart | Account authentication, durable storage failures and the contents of a signed operation |
| [guardian-exchange.qnt](guardian-exchange.qnt) | [When guardians can sign](#guardian-exchange) after checking the private shares sent to them | Authenticated public rows and private check results are inputs. Transport, key custody and complaint adjudication are outside the model. |
| [recording.qnt](recording.qnt) | [Format 2 local recording](../remote/format2/store.ts), including reservation before signing, optimistic head checks, recovery and exact retries | Authentication and byte checks are Lean verdicts. Storage rollback, witness equivocation, clock policy and liveness are outside the model. |
| [retention.qnt](retention.qnt) | [Checking replies and recovery](../remote/format2/retained-store.ts) against a [separate history and freeze marker](../remote/format2/prefix.ts) | One reply in flight. The retained copy can be unavailable but never rolls back. Lean verification and primary commits are atomic. |
| [admission-window.qnt](admission-window.qnt) | [Voting window](#format-2-voting-window) for a signed Format 2 definition. Two locked checks, retries, restart and freeze. | One slot, two candidate packets, four clock readings. The model assumes an authenticated schedule and intact storage. |
| [clock-retention.qnt](clock-retention.qnt) | [Keeping a cutoff across a restore](#retaining-the-clock-across-a-restore) when the witnessed ballot history stays the same | One scheduled poll, one writer transaction at a time and a retained clock that cannot roll back. |
| [reservation-journal.qnt](reservation-journal.qnt) | [Keeping an unsigned reservation](#retaining-a-reservation-across-a-restore) independently of the signed history and checking which writer may finish it | Experimental policy. One slot, two possible packets and one writer change. The journal cannot roll back. |
| [guarded-freeze.qnt](guarded-freeze.qnt) | [Extending custody through freeze](#extending-custody-through-freeze) to the first permitted close-signing request | One writer, one freeze target and at most one new ballot. The independent journal and retained copy survive a primary restore. |
| [close-binding.qnt](close-binding.qnt) | [Binding one close ledger](#binding-one-close-ledger) to a frozen recorder before signing | One writer and two competing ledger identities at the same frozen head. The independent authority survives primary rollback. |
| [guarded-close.qnt](guarded-close.qnt) | [Choosing a voting close response](#choosing-a-voting-close-response) after an acknowledged freeze | One writer, one signer call at a time and two valid randomized replies. The model stops at the derived canvass request. |
| [guarded-canvass.qnt](guarded-canvass.qnt) | [Releasing a verified close](#releasing-a-verified-close) after canvass and witness acknowledgment | One election, either voting winner and two valid replies per downstream request. |
| [guarded-tally.qnt](guarded-tally.qnt) | [Signing a complete count batch](#signing-a-complete-count-batch) and witnessing the tally | One verified close, an external guardian response, two ordered count rows and competing signatures for the first. |
| [count-signer-fence.qnt](count-signer-fence.qnt) | [Fencing an independent count signer](#fencing-an-independent-count-signer) through a crash or writer change | One fixed election and request, one signing slot and a trusted outside checkpoint. |
| [count-prefix-ack.qnt](count-prefix-ack.qnt) | [Acknowledging a count prefix](#acknowledging-a-count-prefix) after a row append or final compaction | Two ordered rows and a separate durable observation of the recorder’s progress. |
| [frozen-count-handoff.qnt](frozen-count-handoff.qnt) | A [handoff during a frozen count](#handoff-during-a-frozen-count) after two confirmed rows out of three | One reachable primary, one successor and a trusted signer checkpoint. |
| [primary-loss.qnt](primary-loss.qnt) | Proposed rules for resuming Format 2 voting on a different primary after database loss | The independent fence and complete recovery evidence are assumptions. No implementation or availability claim. |
| [writer-transfer.qnt](writer-transfer.qnt) | A [Format 2 writer change](../deploy/postgres/transfer.ts) between two logins in one PostgreSQL database | Authentication, signatures and the database lock are abstract. Freeze, the close journal, database rollback and progress are outside the model. |
| [freeze.qnt](freeze.qnt) | [RecordingStore.freeze](../remote/format2/store.ts), the reservation check in the write transaction and retries across freeze | One coordinator. The verified head is an exact prefix. Storage rollback and publication are outside the model. |
| [reissue.qnt](reissue.qnt) | The [recording store](../remote/format2/store.ts) when a ballot races a signed credential change, with the [reissue admission rule](../SafeVote/Format2/Admission.lean) | One handle and at most one replacement. The model assumes valid issuer and reviewer signatures and omits counting. |
| [verifier.qnt](verifier.qnt) | `nextRevision`, `replace`, `Board.admit` and `Board.status` in [Recount.lean](../SafeVote/Box/Recount.lean), `ticket` in [Protocol.lean](../SafeVote/Box/Protocol.lean) | Cryptography. A signature or proof is valid or it is not. |
| [admission.qnt](admission.qnt) | The checks of `accept` in [remote/intake.ts](../remote/intake.ts), as pure functions in the code's order | |
| [intake.qnt](intake.qnt) | `openIntake` in remote/intake.ts: `accept` in its two parts around the Lean check, `lookup`, `freeze`, restart | The bytes of the exported board |
| [hosted.qnt](hosted.qnt) | `submit`, `lookup`, `retainNext`, `freeze`, `recoverBoard` and `reconstruct` in [deploy/postgres/intake.ts](../deploy/postgres/intake.ts) with the functions of [001_intake.sql](../deploy/postgres/001_intake.sql) | Database roles, object versions, batch limits, the writer gate |
| [witness.qnt](witness.qnt) | `withWitness` and `requirePrefix` in [remote/witness-state.ts](../remote/witness-state.ts), `witness` in [remote/operations.ts](../remote/operations.ts), `attest` and `certify` in [deploy/postgres/recovery.ts](../deploy/postgres/recovery.ts), the three-of-four quorum rule | Signatures. A board is a name in a tree of prefixes. |
| [handoff.qnt](handoff.qnt) | `writerGate`, `halt`, `settle`, `challenge`, `stagePromotion` and `finishPromotion` in deploy/postgres/recovery.ts, `sv_guard.enter`, `offer` and `retain` in [authority.sql](../deploy/postgres/authority.sql), the gated paths of deploy/postgres/intake.ts | The admission rule, racing signatures, the witnesses as individuals, the gate's pauses before it refuses a primary that is one row behind, a restore that moves the authority back a generation |

Each file describes its assumptions. The models include the following failures.

| Model | Failure actions |
| --- | --- |
| release | An author approves their own change, a different diff, configuration or artifact is installed, a frozen baseline changes, or a stale restore happens after reconciliation. |
| assignmentRecovery | A local copy can lag behind the authority, disappear or return with stale or conflicting assignments. A caller can try a retained grant after a restart. |
| management | A lookup can finish after revocation. A request can retain an old grant while the binding drains. Work already started can finish. |
| guardianExchange | A share can arrive twice, fail a private check or be lost in a restart. A complaint ends the attempt. |
| recording | Two workers competing for the same head, identical and rival submissions, stale requests, lost or malformed witness replies, restart and a lost answer after commit. |
| retention | Retention fails after a commit or freeze, a reply is lost, or a restored primary has different history or lacks the freeze at the same head. |
| clockRetention | A retained write can fail, a transaction can stop between the two commits, or an older primary can return with exactly the same witnessed ballots. |
| reservationJournal | A backup at the same signed head lacks a pending reservation, the journal goes offline, or a reply arrives after a writer change. |
| guardedFreeze | A reservation can win the race to freeze. Either independent store can become unavailable. The writer can be fenced or lose its transaction, and an older primary can return at the same head. |
| closeBinding | A rival ledger can be offered, a writer can lose its transaction or be fenced, and a same-head backup can lack the binding before or after acknowledgment. |
| guardedClose | A writer can stop after a request, a signature or a write. The primary can lose a row or hold a different valid response. An outage, a fence or a missing freeze can interrupt the signer. |
| guardedCanvass | A competing response can win while a signer is working. A retry can lose its local verification result or discover an acknowledged row missing from the primary. |
| guardedTally | A writer can be fenced during a callback. Two callers can sign the same row. A restart can interrupt either append or the replacement of both saved rows by their complete batch. |
| countSignerFence | The writer can lose authority after its request was sent. The signer can lose contact or crash before retaining a result, and a restore can shorten the local prefix at the same serial or roll all local state back together. |
| countPrefixAck | A recorder can stop between appending, recording an independent observation and replying. A restored copy can keep the same serial or final row while changing earlier progress. |
| frozenCountHandoff | A writer can stop partway through transfer. A restored copy can have the same frozen head and a different signed count prefix. |
| primaryLoss | The old database disappears after a witnessed head, an unsigned reservation, a commit or a freeze. The retained copy may still describe the previous step. |
| writerTransfer | A witness can reply after its writer retires, a transfer can present an old or conflicting copy, and a caller can retry a previously committed packet. |
| freeze | The coordinator may stop or be overtaken by a reservation or commit after inspecting the head. Proposals can finish after freeze. A restart loses the pending head check but keeps the freeze. |
| reissue | Either worker can reserve first. A key change can overtake an old proposal, a worker can crash after reservation, and both old ballots and amendments can arrive again after the key changes. |
| intake | A request that arrives twice or while another is at the verifier, a lost reply followed by a retry, a restart that drops the requests in flight, an export that stops after the frozen flag commits, the clock passing the deadline, a clock that steps back. Outside the assumptions: a database file restored to an earlier state. |
| hosted | Two workers on one slot with different signatures, a worker that stops between any two calls, an archive write whose reply is lost, a retry at any point, a clock that steps back. Outside the assumptions: a primary restored without rows, an archive that loses objects, both together. |
| witness | A faulty witness whose signature exists on every board, an intake that shows any board to any witness. Outside the assumptions: two faulty witnesses, an honest witness that loses its files. |
| handoff | Workers that stop and resume at any call, a worker that starts after the object is archived, a `halt` lost between its two commits, a `halt` aimed at any database, a staging run that writes its target and does not get the claim, two candidates for one certificate. Outside the assumptions: one relation for each line of the [table below](#what-breaks-without-each-assumption). |

## Properties

The first column names the invariant. Where an implementation test exists, the table or accompanying text identifies it.

### Proposed release controls

The [release model](release.qnt) follows one election through normal approval, freeze and one emergency repair. A proposal includes the exact diff, election baseline and artifact. A reviewer approves the proposal and a separate operator installs it. After voting begins, an emergency requires suspension. The operator must reconcile the restored election with the retained state before resuming. The model ends at resumption.

| Invariant | What the check requires |
| --- | --- |
| `approvalCurrent` | An outstanding approval names the current proposal and the authority for this phase. |
| `independentlyDeployed` | Every installation matches a decision made by the appropriate reviewer and applied by a separate operator. |
| `frozenBaseline` | The active election stays on its frozen release through suspension. |
| `emergencyOnly` | Repair requires suspension and emergency approval. |
| `retainedContinuity` | Retained election evidence stays fixed during recovery. |
| `reconciledBeforeResume` | The restored state agrees with the suspension evidence and reconciliation covers the installed repair. Another restore invalidates the earlier comparison. |

The model treats identities as authenticated and evidence as exact values. It assumes the retained copy survives independently. Voting history is represented by a small set of markers. These checks apply to the proposed process. The [retention model](#retaining-witnessed-histories) examines the storage protocol separately.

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

The [local trace replays](#how-the-models-are-tied-to-the-code) cover the SQLite stores and grant checks. The rehearsal has no independent checkpoint authority or signer recovery after host loss.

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

The [Lean transition](../SafeVote/Format2/Recording.lean) establishes the contents of one valid append. The [Quint model](recording.qnt) assumes valid verdicts and atomic durable transactions, then asks what can happen if different workers stop between steps. Two distinct valid packets and one invalid packet are available to two workers. Signatures identify distinct valid ways to witness the same text.

| Invariant | What must hold |
| --- | --- |
| `pendingIsCurrent`, `durableReservation` | A single current reservation persists until the matching commit. |
| `reservedBeforeWitness`, `noRivalSigned` | Every request to sign has a reservation. The service never asks for two different children of one head. |
| `verifiedBeforeRelease`, `witnessedPrefix` | Every delivered result is checked and committed. The saved results correspond to the ordered prefix, one per packet. |
| `stableRetry` | An exact retry gets the originally committed result, even with an old expected head. |

Run `node specs/check.ts verify recording step` after installing Veil. Run `make check-submission` to exercise [the SQLite implementation](../tests/test_recording_store.ts) with actual signed evidence. There is no timeout that silently abandons a reservation. A missing witness can stall recording. Safety and progress are separate questions.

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

The [writer transfer model](writer-transfer.qnt) covers one change of writer in a single database. Two distinct packets can each be committed once. There is one pending slot. Both writers can have a witness request outstanding for that slot. The transfer itself is atomic. The separate [Format 1 handoff model](handoff.qnt) covers promotion between databases.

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

The [model](reservation-journal.qnt) gives an [experimental journal](../remote/format2/reservation-custody.ts) its own copy of the reservation. The [guarded recorder tests](../docs/recovery.md#guarded-intake-rehearsal) exercise this sequence. The ordinary poll still runs without the journal. Guarded intake saves the exact packet in the journal before the primary commits the reservation. If the process stops between those writes, the discrepancy prevents signing. The journal never fills in a missing primary row. After a verified append, the journal must acknowledge that packet and the new signed head before a receipt can leave the service.

A fence removes the old writer’s permission to act. A successor can start only if the head and the pending packet agree exactly, including when both copies say the slot is empty. A witness reply already in flight can still arrive. Its former writer cannot commit it. The successor can retry the original packet.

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

Run `node specs/check.ts guarded-freeze` for twelve scenarios and simulation, then `node specs/check.ts verify guarded-freeze` for the five relations and four [expected violations](#expected-violations). The model covers a single writer, an opening head and two rival requests for one position. It treats a verified append and its custody acknowledgment as one step. It assumes serialized changes, a working fence and independently durable stores. It checks permission to request a signature. Key custody, clock accuracy, promotion and eventual recovery are outside the bound.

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

### Releasing a verified close

Suppose a canvass signer returns row `A`, but another caller has already saved a valid row `B`. The witness must see the checkpoint built with `B`. The [canvass model](guarded-canvass.qnt) checks this handoff in [finalization](../remote/format2/finalize.ts) through the return of the verified close.

The independent authority has already chosen voting row `X` or `Y`. With `X`, the canvass request is `CX`. If `B` wins, the next request is `WXB`. These labels stand for the exact framed requests derived from the frozen history and winning rows. The [close verifier](../remote/format2/close.ts) checks the witness note against that same history and both rows.

| Invariants | What the check requires |
| --- | --- |
| `exactRequest`, `beforeWinner` | Release only the saved request for this chain. Once a response wins, retry with those bytes without signing again. |
| `validChain`, `revalidated` | Check the chosen response before installing it. A different winner or a restart requires a fresh check. |
| `currentRows`, `completeClose` | Missing acknowledged predecessors stop work. Release the verified close only after the exact witness note is present in both stores and acknowledged. |

Run `node specs/check.ts guarded-canvass` for twelve scenarios and simulation, then `node specs/check.ts verify guarded-canvass` for five relations and six [expected violations](#expected-violations). The model holds the writer, freeze, binding and guardian mode fixed. It assumes the authority survives primary loss and treats matching bytes and successful verification as exact. It ends before guardian requests and tallying.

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

Suppose the recorder must change writers after two of three contests have signed rows. The ballot history is already frozen. The close ledger still holds the two individual rows at serial 16. What must the successor verify before it can ask for the last signature?

The [handoff model](frozen-count-handoff.qnt) follows the [supervisor’s transfer](../remote/format2/frozen-transfer.ts) from writer A at generation 0 to writer B at generation 1. The signer first stops accepting work, drains outstanding work and acknowledges its fence. An unresolved grant blocks the handoff. The reservation authority then fences A. After independent authorization, the transfer rebinds the close ledger, moves the primary and advances the signer to B. Only then can B become active.

A crash can interrupt any stage. On restart, the caller can supply the original evidence, a different signer, an old or unavailable checkpoint, a missing signer slot, a shorter prefix or a different first row with the same last row. Retrying a completed write still requires the matching evidence. An old writer can retain its pipe and try to use it after transfer.

| Invariants | What the check requires |
| --- | --- |
| `oneWriter` | Each permitted use agrees with the writer at the reservation authority, close ledger, primary and signer. |
| `fenceBeforeMove` | Authorization requires both fences and no unresolved grant. Rebinding, moving and promoting require authorization. The ledger moves before the primary. |
| `currentSigner` | Every accepted operation requires the expected signer and a current, available checkpoint. |
| `exactPrefix` | Authorization, subsequent transfer steps and signer use require the retained slot and both exact rows in order. |
| `activationLast` | B’s reservation gate opens only after the ledger, primary and signer all name B. |

Run `node specs/check.ts frozen-count-handoff` for eleven scenarios and seeded simulation. Run `node specs/check.ts verify frozen-count-handoff` for all three relations and both [counterexamples](#expected-violations).

The model assumes one reachable primary, an acknowledged freeze with no pending ballot, independent authorization and a current checkpoint that identifies the signer instance, revision and state digest. The signed history, clock, key, count request and stages through guardian verification are fixed. Symbols stand for exact row hashes. The model checks safety within this bound. It leaves eventual completion and recovery of a lost primary open.

The [PostgreSQL rehearsal](../deploy/postgres/test-frozen-handoff.ts) exercises the same order on one reachable primary. It loses a reply after each of eight durable changes and reopens the stores on retry. B reuses both signed rows and requests only the third. The [evidence test](../tests/test_frozen_evidence.ts) also substitutes a different valid signature on the first statement while keeping the second row. The comparison refuses that combination. These tests run separately from the Quint scenarios. [Handoff procedure and trust assumptions](../docs/spec/frozen-count-handoff.md)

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

### Freezing the recording store

The [freeze model](freeze.qnt) adds one coordinator to the two recording workers. The coordinator checks the expected head before acquiring the write lock. A worker may reserve a slot or commit in the meantime. The coordinator must check the same head again under lock and refuse a pending slot. A repeated freeze of the same head succeeds. An exact retry still gets the original signed result, even if its proposal started before the freeze. The [SQLite tests](../tests/test_recording_store.ts) exercise these boundaries.

In addition to the seven recording invariants, `verifiedHeadOnly` compares every successful freeze with the head inspected earlier. `frozenForever` checks that the latch survives restarts. `frozenEvidenceFixed` keeps the exact prefix and stored replies fixed with no pending slot. `exactWhenFrozen` checks that only recorded packets can get a response. A freeze stops admission in this store. It does not issue the signed voting or canvass closes. Run `node specs/check.ts freeze` and `node specs/check.ts verify freeze stepFreeze`.

### Credential replacement during recording

[The reissue model](reissue.qnt) uses the same reservation, witness, commit and recovery actions as recording. It starts at a trusted head with one unused credential. Each packet name stands for the complete lookup key, including the replacement credential bytes for a signed amendment. Two workers can submit either revision 1 or 2 with either credential. A single amendment can retire the original credential before or after its first ballot. The model assumes that Lean authenticates the relevant signatures and that the database survives restarts.

Under [§8.4](../docs/spec/08-lifecycle.md#84-replacement-and-channel-precedence), `keep-earlier` leaves an occupied slot occupied. With `void-earlier`, a voter who already cast revision 1 can submit revision 2 with the new key. If the amendment wins the race before any ballot, the new key starts at revision 1. A retry of exactly the recorded bytes still gets its original response. That response says what was recorded and gives no assurance that an earlier ballot remains eligible to count.

The model checks the seven recording invariants and four more. `allowedHistory` and `allowedReservations` compare committed and reserved sequences against nine explicitly listed prefixes. `exactAfterChange` checks original replies even with a stale head or retired key. `retiredCannotPropose` excludes fresh proposals using a retired credential. Run `node specs/check.ts reissue` for the three race and recovery scenarios and simulation, then `node specs/check.ts verify reissue stepReissue` for all states at this bound. The SQLite trace below covers the original recording model only.

### Local intake

| Property | Statement | Code | Existing test |
| --- | --- | --- | --- |
| `slotsContiguous` | Slots are contiguous from 0. | The transaction of `accept` | [tests/test_box.ts](../tests/test_box.ts), receipt slots |
| `revisionsInOrder` | Each voter's admitted revisions are exactly 1..m, in slot order. | `accept`, both revision checks | test_box.ts, `revision-conflict` for a skipped revision |
| `verifierAccepts` | The Lean rule accepts the admitted rows, and counts each voter's revision m. | `accept` against `Board.admit` | test_box.ts, `audit("inspect")` of the frozen board |
| `retryReturnsTheReceipt` | An exact retry gets the stored receipt, at any time and after freeze, and adds no row. | `retry` in both locked checks | test_box.ts, concurrent submissions on two connections and a retry after freeze |
| `usedRevisionRefused` | A different envelope at an admitted revision is refused and adds no row. | `retry`: `revision-conflict` | test_box.ts, only one rival revision gets a receipt |
| `insideTheWindow` | Every admission time is inside the window and times do not go back. | The transaction: `outside-window`, `invalid-clock-or-size` | test_box.ts, `outside-window` at the deadline |
| `frozenBoardFixed` | Nothing is admitted after freeze. A second export equals the first. | `freeze`, the frozen flag | test_box.ts, export again after a restart |
| `receiptOnlyForAdmittedSlot`, `everyRowHasItsReceipt` | A receipt exists exactly for each admitted row, and a restart changes neither. | Row and receipt are one insert | test_box.ts, the same receipt after a restart |
| `receiptsVerify` | The Lean rule classes every issued receipt as counted or superseded. | `Board.status` | [tests/test_evidence.ts](../tests/test_evidence.ts) |
| `onlyTheRoll`, `statusIsAdmitted` | Only listed keys have rows. A lookup reports only an admitted row. | `enrolled`, `lookup` | test_box.ts, direct lookup |
| `nothingAfterTheDeadline` | Once the intake has read its clock at the deadline it admits nothing, whatever the clock reads later and after a restart. | The latch `election.ended`, stored by the transaction of `accept` and by `freeze` | test_box.ts, `outside-window` after the clock steps back and again after a restart |

### Hosted intake

| Property | Statement | Code | Existing test |
| --- | --- | --- | --- |
| `adaptersAgree` | For every model packet, both adapters agree on refusal, whether to verify proofs and whether to read the clock before verification. | [Local](../remote/intake.ts) and [hosted](../deploy/postgres/intake.ts) | The model checks ordering. [SQLite](../tests/test_box.ts) and [PostgreSQL](../deploy/postgres/test.ts) retain the deadline regression. |
| `reservesWhatLocalAdmits` | A reservation is made exactly when the local intake would admit, and it is the same row. | `submit`, `sv_box.reserve` | [deploy/postgres/test.ts](../deploy/postgres/test.ts) |
| `nothingAfterTheDeadline` | Once the database has read its clock at the deadline it reserves nothing, whatever the clock reads later. | The latch `poll.ended`, stored by `sv_box.preflight`, `sv_box.reserve` and `sv_box.freeze`, which return that refusal and do not raise it | test.ts, `outside-window` after the clock steps back, for a reservation and for a freeze that answered `archive-pending` |
| `pendingIsNotAccepted` | A reservation is not a receipt. A retry is answered pending until the slot is retained. | `submit`, `lookup` | test.ts, `{ state: "pending" }` |
| `evidenceIsArchived`, `releasedIsRetained` | A receipt is released only after the archive holds exactly that row and it was read back. | `retainNext`: `createOnce`, read, `sv_box.confirm` | test.ts, `archive-conflict`, `archive-mismatch` |
| `oneReceiptPerSlot` | A lost archive reply or a second worker neither loses nor duplicates the return. | `retainNext` publishes the bytes read back | test.ts, `write-response-lost` |
| `archiveHoldsReservedRows` | The archive has one object per slot, for that slot's row, and none beyond the slot in progress. | `sv_box.next_packet`, `createOnce` | test.ts |
| `frozenBoardIsComplete` | A frozen poll has nothing pending and the board is the evidence. | `sv_box.freeze`: `archive-pending` | test.ts, `archive-pending` |
| `recoveryReproducesTheBoard`, `recoveryNeverInvents` | Recovery from the archive reproduces exactly the acknowledged prefix or refuses. | `recoverBoard`, `reconstruct` | test.ts, `stale-primary`, `recovery-mismatch` |
| `exportKeepsReleased` | No exported board drops a released receipt. | `freeze`, `reconstruct` | test.ts, the admission count of the frozen board and the retry after freeze |
| `slotsContiguous`, `revisionsInOrder`, `insideTheWindow`, `verifierAccepts`, `receiptsVerify` | As for the local intake, on reservations and on the retained prefix. | `sv_box.reserve` | test.ts, `revision-conflict` |

### Witnesses

| Property | Statement | Code | Existing test |
| --- | --- | --- | --- |
| `oneCertifiedClose` | Two different closes are never both certified. | `close` in `withWitness`: `conflicting-close` | test_box.ts, `conflicting-close`, `invalid-quorum` |
| `certifiedPrefixesOrdered` | Certified live prefixes are ordered by extension. | `requirePrefix`: `checkpoint-rollback`, `checkpoint-fork` | [deploy/postgres/test-recovery.ts](../deploy/postgres/test-recovery.ts), both refusals |
| `closeExtendsCertifiedPrefixes` | A frozen poll is never reopened: a certified close contains every certified prefix. | `witness` in operations.ts, `attest`: `witness-closed` | test-recovery.ts, witness continuity through close |

Seven further invariants say what each honest witness keeps on disk. Together with these three they are inductive.

### Writer handoff

| Property | Statement | Code | Existing test |
| --- | --- | --- | --- |
| `oneReleasingWriter` | At most one generation can release receipts, from one database, and it serves the authority's prefix. | `sv_guard.enter`, the comparison in `writerGate` | test-recovery.ts, `writer-fenced` |
| `fencedWriterIsIdle`, `staleDatabasesAreRetired` | A fenced or stale writer cannot admit, retain or release, through the gate or beside it. `halt` retires only the database the authority bound. | `halt`: `wrong-primary`, `retired` in every `sv_box` function | test-recovery.ts, `writer-fenced` after `halt` and after promotion, `wrong-primary` for the candidate that lost |
| `successorStartsFromCertificate` | Every later database was built from a handoff certificate that names its binding. | `stagePromotion`: `wrong-successor`, `handoff-mismatch` | test-recovery.ts, `wrong-successor`, `wrong-candidate` |
| `releasedIsRecorded`, `recordsAreArchived`, `servingKeepsReleased` | No acknowledged return is lost: a database that serves holds every released receipt at its slot. | `sv_guard.retain` before `sv_box.confirm`, `reconstruct` in `stagePromotion` | test-recovery.ts, the retained receipt after promotion |
| `reservedIsKept`, `certificateCoversReservations` | A handoff does not discard a reservation. | `halt`: `drain-required`, `settle` | test-recovery.ts, `drain-required`, `unsettled-authority` |
| `certificateKeepsReleased`, `certificateKeepsWitnessed`, `witnessedIsKept` | No handoff certificate drops a released receipt or a witnessed row. | `withBoard` and `reconstruct`: `checkpoint-rollback`, `stale-primary` | test-recovery.ts, `checkpoint-rollback` |
| `generationsAreCounted` | One generation per binding. A binding or a certificate is not used twice. | `halt`: `reused-writer`, the claim in `stagePromotion` | test-recovery.ts, `reused-writer` |
| `retainedOnce` | No return is retained twice. The authority keeps the first row offered for a slot. | `sv_guard.offer`, `sv_guard.retain` | test-recovery.ts, the lost confirmation |
| `cutoffSurvivesHandoff` | After a serving source sees the cutoff, every serving successor has its own latch set and refuses new reservations. | `halt` saves the bit in the authority and `finishPromotion` restores it atomically with activation. | [mbt/handoff.ts](mbt/handoff.ts) interrupts the halt, settles a pending receipt and tests a slower successor. |
| `sourceNeverStranded` | A `halt` lost between its commits can be repeated: while a generation is active, a retired source passes every source check of `halt`. See finding 1. | `retain` in `writerGate`: `authority-prefix-disagreement` | test-recovery.ts, the refused retention and the repeated `halt`. [mbt/handoff.ts](mbt/handoff.ts) |

## What was checked

`node specs/check.ts` and `node specs/check.ts verify` run every check below and fail if an outcome differs from the one written in that file. The tables report the recorded results for each model.

All twenty-seven files typecheck. The 227 scenario tests cover 2 for release review, 7 for assignment recovery, 4 for management, 6 for guardian exchange, 4 for recording, 8 for retention, 10 for the voting window, 5 for clock retention, 7 for reservation custody, 12 for guarded freeze, 10 for close binding, 13 for guarded close, 12 for guarded canvass, 16 for guarded tally, 9 for count signer fencing, 11 for count prefix acknowledgment, 11 for frozen count handoff, 7 for primary loss, 4 for writer transfer, 3 for freeze, 3 for reissue, 15 for intake, 16 for hosted, 6 for witness and 26 for handoff. Each is a named run with expectations. The traces of the findings and of the expected violations are among them.

### Simulated

Random walks from a fixed seed. None violated an invariant.

| Instance | Relation | Walks | Steps | Invariants |
| --- | --- | --- | --- | --- |
| `release` | `step` | 1000 | 40 | 6 |
| `assignmentRecovery` | `step` | 1000 | 40 | 7 |
| `management` | `step` | 1000 | 40 | 5 |
| `guardianExchange` | `step` | 1000 | 30 | 6 |
| `recording` | `step` | 1000 | 40 | 7 |
| `retention` | `step` | 1000 | 40 | 6 |
| `admissionWindow` | `step` | 1000 | 30 | 7 |
| `clockRetention` | `step` | 1000 | 30 | 6 |
| `reservationJournal` | `step` | 1000 | 30 | 6 |
| `guardedFreeze` | `step` | 1000 | 30 | 8 |
| `closeBinding` | `step` | 1000 | 30 | 6 |
| `guardedClose` | `step` | 1000 | 30 | 7 |
| `guardedCanvass` | `step` | 1000 | 30 | 6 |
| `guardedTally` | `step` | 1000 | 40 | 7 |
| `countSignerFence` | `step` | 1000 | 40 | 5 |
| `countPrefixAck` | `step` | 1000 | 40 | 5 |
| `frozenCountHandoff` | `step` | 1000 | 40 | 5 |
| `primaryLoss` | `step` | 1000 | 20 | 6 |
| `writerTransfer` | `step` | 1000 | 40 | 6 |
| `freeze` | `stepFreeze` | 1000 | 40 | 11 |
| `reissue` | `stepReissue` | 1000 | 50 | 11 |
| `intake` | `step` | 5000 | 30 | 13 |
| `intake` | `stepSkew` | 3000 | 30 | 13 |
| `hosted` | `step` | 2000 | 40 | 17 |
| `hosted` | `stepSkew`, `stepInterleaved`, `stepRollback`, `stepLoss` | 300 each | 40 | 17, 17, 11 and 12 |
| `witness` | `step` | 200 | 30 | 11 |
| `handoff` | `step` | 200 | 40 | 16 |
| `handoff` | Seven fault relations | 40 each | 40 | Those that hold under each |

Assignment recovery, management, guardian exchange, recording, retention, the voting window, clock retention, reservation custody, guarded freeze, close binding, guarded close, guarded canvass, guarded tally, count signer fencing, count prefix acknowledgment, frozen count handoff, primary loss, writer transfer, freeze and reissue each use the same instance for both checks. The other simulations use larger instances. `intake` and `hosted` have two voters and a key outside the roll, three revisions, and a ballot whose proof is bad. `handoff` has three bindings, three databases and three returns.

### Every state at a bound

| Instance | Relation | States | Invariants that hold |
| --- | --- | --- | --- |
| `release` | `step` | 525 | All 6 |
| `assignmentRecovery` | `step` | 9,064 | All 7 |
| `management` | `step` | 1,460 | All 5 |
| `guardianExchange` | `step` | 2,002 | All 6 |
| `guardianExchange` | `stepDuplicates` | 24,910 | All except `checkedBeforeSigning` and `lockAfterChecks` |
| `guardianExchange` | `stepEarly` | 9,298 | All except `checkedBeforeSigning` and `lockAfterChecks` |
| `recording` | `step` | 5,243 | All 7 |
| `retention` | `step` | 5,750 | All 6 |
| `admissionWindow` | `step` | 500 | All 7 |
| `admissionWindow` | `stepDispatchOnly` | 1,604 | `cutoffDurable`, `committedReservation`, `receiptBacked`, `freezeFixed` |
| `admissionWindow` | `stepLostLatch` | 940 | All except `cutoffDurable` and `noNewSlotAfterEnd` |
| `clockRetention` | `step` | 25 | All 6 |
| `clockRetention` | `stepPrimaryFirst` | 47 | `boundedClocks`, `matchedRecovery`, `exactCommit` |
| `clockRetention` | `stepHeadOnly` | 30 | `boundedClocks`, `retainedCoversPrimary`, `durableFloor` |
| `reservationJournal` | `step` | 351 | All 6 |
| `reservationJournal` | `stepHeadOnly` | 707 | All except `intentPreserved` and `noRivalRequest` |
| `reservationJournal` | `stepUnfenced` | 355 | All except `currentWriter` |
| `reservationJournal` | `stepOffline` | 355 | All except `authorityRequired` |
| `guardedFreeze` | `step` | 1,731 | All 8 |
| `guardedFreeze` | `stepIgnoreIntent` | 1,825 | All except `drainedIntent` |
| `guardedFreeze` | `stepIgnoreGap` | 1,803 | All except `windowBeforeIntent` |
| `guardedFreeze` | `stepEarly` | 1,737 | All except `guardedClose` |
| `guardedFreeze` | `stepUnfenced` | 1,737 | All except `currentWriter` |
| `closeBinding` | `step` | 174 | All 6 |
| `closeBinding` | `stepRebind` | 220 | All except `rollbackStops` |
| `closeBinding` | `stepCached` | 206 | All except `freshAcknowledgment` |
| `closeBinding` | `stepSubstitute` | 178 | All except `exactLedger` |
| `closeBinding` | `stepUnfenced` | 178 | All except `currentWriter` |
| `guardedClose` | `step` | 372 | All 7 |
| `guardedClose` | `stepNoIntent` | 419 | All except `exactIntent` |
| `guardedClose` | `stepTrustReply` | 430 | All except `verifiedWinner` |
| `guardedClose` | `stepHeadOnly` | 378 | All except `linkedCanvass` |
| `guardedCanvass` | `step` | 829 | All 6 |
| `guardedCanvass` | `stepRival` | 839 | All except `exactRequest` |
| `guardedCanvass` | `stepCached` | 889 | All except `revalidated` |
| `guardedCanvass` | `stepSkip` | 839 | All except `currentRows` |
| `guardedCanvass` | `stepEarly` | 837 | All except `completeClose` |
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
| `frozenCountHandoff` | `step` | 259 | All 5 |
| `frozenCountHandoff` | `stepEarly` | 282 | All except `activationLast` |
| `frozenCountHandoff` | `stepHeadOnly` | 283 | All except `exactPrefix` |
| `primaryLoss` | `step` | 44 | All 6 |
| `primaryLoss` | `stepPrefixOnly` | 48 | `fencedFirst`, `markerRespected` |
| `writerTransfer` | `step` | 515 | All 6 |
| `freeze` | `stepFreeze` | 26,281 | All 11 |
| `reissue` | `stepReissue` | 43,038 | All 11 |
| `intakeSmall` | `step` | 557,792 | All 13 |
| `intakeSmall` | `stepSkew` | 1,763,232 | All 13 |
| `hostedSmall` | `step` | 113,180 | All 17 |
| `hostedPair` | `step` | 6,678,532 | All 17 |
| `hostedSmall` | `stepSkew` | 311,073 | All 17 |
| `hostedRace` | `stepInterleaved` | 6,932 | All 17 |
| `hostedSmall` | `stepRollback` | 464,422 | 11 |
| `hostedSmall` | `stepLoss` | 906,334 | 12 |
| `hostedSmall` | `stepBoth` | 10,183,052 | 9 |
| `witness` | `step` | 66,744 | All 10, and `shapeIsThreeOfFour` |
| `witnessHonest` | `step` | 2,598,416 | All 10 |
| `handoffSmall` | `step` | 1,130 | All 16 |
| `handoffSpare` | `step` | 2,967 | All 16 |
| `handoffTwice` | `step` | 1,797 | All 16 |
| `handoff` | `step` | 214,669 | All 16 |

The [exhaustive run at `b844c5e`](https://github.com/SafeVote/safevote/actions/runs/48479739525) includes `adaptersAgree` in every hosted row. The eleven properties that hold when the hosted primary loses rows are `adaptersAgree`, the reservation properties `slotsContiguous`, `revisionsInOrder`, `insideTheWindow`, `verifierAccepts`, `reservesWhatLocalAdmits`, `nothingAfterTheDeadline`, `pendingIsNotAccepted` and `oneReceiptPerSlot`, with `recoveryNeverInvents` and `exportKeepsReleased`. When the archive loses objects, `releasedIsRetained` holds as well. When both lose state, `oneReceiptPerSlot` and `exportKeepsReleased` fail and the other nine hold. A restored primary loses the latch with its rows. `nothingAfterTheDeadline` holds under these relations because their clock does not go back. The fault relations of handoff.qnt are in the [last table of this section](#what-breaks-without-each-assumption).

The bounds are small on purpose. `intakeSmall` has two voters, two revisions each, two ballots and two requests in flight. `hostedSmall` has one voter and two workers, `hostedPair` two voters. `witness` has four witnesses, every three a quorum, the first of them faulty, and a tree of five boards. `witnessHonest` has no faulty witness. `handoffSmall` has two bindings, two databases and two returns. `handoffSpare` adds a third database, `handoffTwice` has three bindings, three databases and one return, and `handoff` has three of each.

### Proved for every size

The witness proof is for any set of witnesses, any quorums of which every two share an honest witness, and any tree of boards. [proofs/witness.lean](proofs/witness.lean) states `oneCertifiedClose`, `certifiedPrefixesOrdered` and `closeExtendsCertifiedPrefixes` and proves them from the ten invariants, which are inductive together. It sets `veil.smt.trust` to false, so every solver answer is replayed as a proof term and Quint reports a property as proved only when the theorem rests on Lean's standard axioms. Three of four with one faulty witness is one instance of the assumption. The `witness` instance checks that with `shapeIsThreeOfFour`.

Nothing else here is proved for every size.

### Expected violations

These are searched for, and the check fails if one is not found.

| Assumption removed | Relation | What is reached |
| --- | --- | --- |
| Each sender counts once per recipient | `stepDuplicates` of guardianExchange | In `duplicateSubstitution`, a repeat delivery fills a missing sender's place. All three guardians sign and the election locks with only five distinct pairs checked. |
| A guardian checks its shares before signing | `stepEarly` of guardianExchange | In `signedWithoutOpening`, all three guardians sign and the election locks without a single private check. |
| The clock is checked again when reserving | `stepDispatchOnly` of admissionWindow | `lateReservation` reserves at the deadline after an on-time dispatch. |
| A refusal persists its deadline observation | `stepLostLatch` of admissionWindow | `reopenedAfterRollback` reserves after seeing the deadline and rolling the clock back. |
| The retained clock commits first | `stepPrimaryFirst` of clockRetention | In `lostCutoff`, only the primary saves the cutoff observation. A crash and restore erase that observation and allow a new reservation at 100. |
| Recovery compares both clock values | `stepHeadOnly` of clockRetention | `ignoredCutoff` accepts the restored ballot history and authorizes a new reservation at 100 even though the retained clock still says 200. |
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
| Bind downstream requests to the winning rows | `stepRival` of guardedCanvass | `wrongVotingRow` asks for a canvass signature on the losing voting row. `wrongCanvassRow` asks the witness to cover the losing canvass row. |
| Recheck the exact winner | `stepCached` of guardedCanvass | `lostRace` installs a different winner using the local candidate’s check. `uncheckedRetry` installs a response after restart without checking it again. |
| Confirm every acknowledged predecessor | `stepSkip` of guardedCanvass | `absentCanvass` sends a witness request after the primary loses its acknowledged canvass row. |
| Wait for witness acknowledgment | `stepEarly` of guardedCanvass | `prematureClose` releases the verified close after the primary write but before the independent acknowledgment. |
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
| Compare the signed count rows at transfer | `stepHeadOnly` of frozenCountHandoff | `forkTransferred` permits a move with a different first row despite an unchanged frozen head, serial and second row. |
| An independent source confirms the latest head, freeze and reservation after primary loss | `stepPrefixOnly` of primaryLoss | `rivalAfterLoss` requests a different ballot, `staleAfterLoss` resumes behind a witnessed commit and `reopenedAfterLoss` resumes at the same head after losing a freeze decision. |
| The database file is not rolled back | `stepRollback` of intake | `receiptOutsideRecord`, `receiptSlotConflict`: a receipt the record no longer backs |
| The primary keeps its rows | `stepRollback` of hosted | `receiptMissingFromPrimary`. Freeze then refuses with `stale-primary`. |
| The primary and the archive do not both lose state | `stepBoth` of hosted | `exportDropsReceipt`: an exported board without a released receipt. `slotSignedTwice`: a second receipt for one slot. |
| At most one faulty witness | `witnessTwoFaulty` | `twoClosesCertified` |
| An honest witness keeps its files | `stepRollback` of witness | `twoClosesCertified`, `forkedPrefixesCertified`, `reopenedAfterClose` |

The shortest witness trace has six steps. Voting ends. Witness 2 and witness 4 close board `a`, and with the faulty witness 1 that is a quorum. Witness 2 loses its files. Witness 2 and witness 3 close board `aa`, and with witness 1 that is a second quorum.

### What breaks without each assumption

[docs/recovery.md](../docs/recovery.md) says the runtime checks assume "one trusted primary per binding, durable independent authority state, uncompromised application paths and independently held witness state". handoff.qnt has a step relation that removes each one, and three for its warning never to restore the authority along with a ballot database. The normal and fault runs include separate deadline latches. Each fault run checks the invariants that still hold under its weakened assumption. Where a row gives a second count, every state of `handoffTwice` was visited as well. `fencedWriterIsIdle` and `generationsAreCounted` hold in every row. `sourceNeverStranded` holds in every row but the first and the third.

| Assumption removed | Relation | States | Still holds | Breaks |
| --- | --- | --- | --- | --- |
| A copy of the primary takes traffic | `stepClone` | 3,373,692 in `handoffSpare` | Every receipt property | Two databases serve. A reservation made on the copy is not in the database the authority bound, and a certificate can leave it out. The copy carries the instance, so the checks added for findings 1 and 2 accept it. A worker pointed at the copy moves the authority past a source that a lost `halt` retired, and `halt` then refuses that source. A `halt` aimed at the copy leaves the source unretired. |
| The primary is restored to an earlier state | `stepPrimaryRollback` | 20,752 and 8,673 | Every receipt property. The successor is rebuilt from the archive. | A reservation that was only in the lost state. The recovery document says so. A source restored after its `halt` is no longer retired, and only the stopped authority fences it. A restored source that trails by two rows it holds without evidence is neither caught up nor accepted by `halt`. |
| The authority loses rows | `stepAuthorityRollback` | 3,442 and 3,517 | No serving database and no certificate lacks a receipt. | The authority no longer records a released receipt or a witnessed row. A source that a lost `halt` retired can hold a row the authority lost, and `halt` then refuses it. |
| A process releases beside the gate | `stepDirect` | 1,418 and 1,901 | Everything else | The authority and the archive never had that receipt. |
| The witnesses lose their cursors | `stepWitnessRollback` | 1,902 and 2,985 | Everything else | Only the cursors. The last row needs this loss. |
| The archive loses objects | `stepArchiveLoss` | 3,330 and 3,185 | Everything else. No certificate is made over a missing row. | The archive lacks a recorded row. |
| The authority is restored with the database | `stepRestore` | 9,302 and 3,833 | No certificate lacks a receipt: the archive still holds the next slot. | A serving database lacks a released receipt. |
| The same, and the archive loses objects | `stepRestoreAndLoss` | 3,017,839 | No certificate drops a witnessed row. | A certificate lacks a released receipt that no checkpoint had covered. A worker from before the restore can offer a retained return for a second slot. |
| The same, and the witnesses lose their cursors | `stepRestoreUnwitnessed` | 48,151 in `handoffTwice` | Only the fencing: one releasing writer, and stale databases retired | A certificate drops a witnessed row. |

With two returns the last relation has too many states to visit, so it is enumerated with one. Each entry under Breaks is reached by a search in `check.ts` or shown by a scenario test.

## Findings

1. **Fixed: a `halt` lost between its two commits could strand the source.** `halt` accepts a source with one signed row in flight when that row is the authority's intent. If the coordinator is lost after the source commits `retired` and before the authority commits the stop, the authority is still active. A worker in flight then passed `sv_guard.retain`, which did not consult the primary. The authority was one row ahead of a retired source. The confirmation was refused because the gate found no unretired poll, the same `halt` answered `drain-required` on every retry because it only accepts a pending row when the two counts are equal, and `settle` answered `stop-required`. The row was safe in the archive and the authority and the voter held no receipt for it, but no documented step applied, and the recovery document said to repeat the same halt. The model reached that state under `step`, and an earlier version of [mbt/handoff.ts](mbt/handoff.ts) reproduced it on PostgreSQL. The gate now records the retention and compares the worker's primary with the result in one authority transaction, under the writer row lock that `halt` must take before it retires the source, and rolls the retention back unless the primary still serves the slot before that row. The row stays the authority's intent, the same `halt` passes, and `settle` completes the row. In the model, `sourceNeverStranded` holds in every state of the four instances, `lostHaltTest` is the repaired run, and mbt/handoff.ts replays it on PostgreSQL. With the comparison taken out of the model, the search finds the stranded state again. Two faults outside the stated assumptions still reach it: a copy of the primary, and an authority that loses rows. Both are in the [table above](#what-breaks-without-each-assumption).
2. **Fixed: `halt` checked the binding of the source and not its instance.** A disabled candidate left by an earlier promotion carries the current binding. Aimed at it, `halt` passed, the real source was not retired, and its pending reservations were not seen by the drain check. The model showed this under a step relation of its own, in which the operator could aim `halt` at any database. `halt` now retires only the instance the authority bound to the current generation and answers `wrong-primary` for any other database. In the model the operator can now aim `halt` at any database under `step`, and every invariant holds in the four instances. `wrongSourceTest` shows the refusal, and that the certificate then covers the pending reservation. With the instance check taken out of the model, `staleDatabasesAreRetired` and `certificateCoversReservations` fail under `step`. A byte copy of the source carries its instance and is still accepted. That is the first line of the table above.
3. **Fixed: a clock that stepped back reopened admission until freeze.** Both intakes compared the clock with the window and with the last admission only. Between the deadline and `freeze`, a clock set back admitted again, and the record still verified. The deadline is now a latch. A transaction of `accept`, `sv_box.reserve` or a freeze that reads the clock at the deadline or later stores `ended` beside the frozen flag. Nothing is admitted after that, whatever the clock reads and after any restart, and an exact retry of an admitted return still gets its receipt. The refusal that follows such a read is returned and thrown only after the latch has committed. `nothingAfterTheDeadline` now speaks of the clock the intake has read. It holds in every state of `intakeSmall` under `stepSkew`, and the hosted model has the same invariant. `deadlineLatchTest` in both models and `freezeLatchTest` are the repaired runs. The retired SQLite replay inspected the latch at each step. The [historical SQLite](../tests/test_box.ts) and [PostgreSQL](../deploy/postgres/test.ts) tests still roll the clock back. The [Format 2 voting window traces](#format-2-voting-window) exercise its signed window and saved clock on both stores. With the latch taken out of the model's rule, `deadlineLatchTest` fails and the search reaches a late admission again. What the latch does not cover is in the [limits](#limits).
4. **Fixed. The intakes disagreed about refusal order and could diverge after rollback.** A revision gap at the deadline used to skip the clock on SQLite. PostgreSQL remembered the cutoff. When the clock moved back, only SQLite admitted the next valid revision. Both now authenticate before roll lookup, return exact retries before reading the clock, and check the window before revision gaps and proofs. A second locked check protects the write after verification. The historical stores each replay the deadline followed by rollback. The [Format 2 retry tests](../tests/recording-retries.ts) check the shared coordinator on both stores, including changed submissions and exact retries after freeze. They exercise a different admission rule and make no wall-clock claim.
5. **The last revision check in the local transaction cannot fail.** Once the retry check has passed inside the transaction, no row for that voter and revision exists, and the check before Lean has already passed on a prefix of the same rows. The historical SQLite replay observed the same replies and stored rows when that final check moved.
6. **An exact retry means equal bytes.** The voter signature is randomized, so an envelope signed again for the same ballot is a different envelope and gets `revision-conflict`.

Findings 1 and 2 led to fixes in the historical coordinator. Findings 3 and 4 led to fixes in both historical intakes. Findings 5 and 6 describe the revision check and the exact-retry rule.

## How to run

For the PostgreSQL replays, install the [local server tools](../docs/development.md#check-the-postgresql-path) and run as an ordinary user. Set `PG_BINDIR` if `pg_config` cannot locate them. Each replay uses a fresh disposable cluster.

```sh
npm ci --prefix specs --ignore-scripts --no-audit --no-fund

node specs/check.ts            # typecheck, scenario tests, simulation: Node only
node specs/check.ts handoff    # the same for one model
node specs/mbt/assignment-recovery.ts  # four local assignment traces
make poll-cli                  # Format 2 verifier for retention and writer transfer
node specs/mbt/retention.ts    # SQLite primary
node specs/mbt/clock-retention.ts  # scheduled poll, separate SQLite clock record
make hosted-install            # PostgreSQL driver
./deploy/test-postgres.sh deploy/postgres/test-retention-traces.ts
./deploy/test-postgres.sh deploy/postgres/test-transfer-traces.ts
node tests/test_revision_rival.ts
./deploy/test-postgres.sh deploy/postgres/test-revision-rival.ts
make reference-cli             # needed by the historical PostgreSQL handoff replay

(cd specs && npx quint veil install)        # once: a Lean toolchain and Veil, in your home directory
node specs/check.ts verify                  # every state at the bounds, expected violations, the proof
node specs/check.ts verify release # proposed change controls
node specs/check.ts verify assignment-recovery # proposed design only
node specs/check.ts verify witness          # one model
node specs/check.ts verify handoff stepClone   # one step relation of one model

./deploy/test-postgres.sh specs/mbt/handoff.ts
```

`quint veil install` puts Lean 4.35.0 under `~/.elan` and Veil under `~/.quint`, about 5.5 GB together. That toolchain is separate from the one the repository pins. The Node-only run takes a few minutes on one processor. `verify` runs 88 exhaustive checks and 73 searches for observations, then checks the witness proof. The largest visits about ten million states. Allow half an hour, and more on a busy machine.

One check by hand, from `specs/`:

```sh
npx quint test handoff.qnt --backend typescript --main handoff --match lostHaltTest
npx quint run hosted.qnt --backend typescript --main hosted --step stepSkew --max-samples 1000 --invariants oneReceiptPerSlot
PATH="$HOME/.elan/bin:$PATH" npx quint verify witness.qnt --backend veil --main witness --step stepRollback --no-invariant --observation twoClosesCertified
```

Put the model file before `--invariants`. Pass `--backend typescript` to `run` and `test`: the default backend downloads a separate evaluator.

## How the models are tied to the code

[mbt/assignment-recovery.ts](mbt/assignment-recovery.ts) compares 42 states across four traces with the local approval journal, role checkpoint and organizer grant checks. `successionTest` covers a withdrawn account and its replacement, `competingUpdatesTest` rejects a stale write, `rollbackTest` restores an older journal, and `retirementTest` tries to reuse the former successor. The test uses local SQLite files to stand in for the authority. It does not exercise independent custody, recovery of signing keys or restoration of a lost host.

[mbt/management.ts](mbt/management.ts) replays the 14 states of `retainedRevocationTest` and 17 states of `drainTest` against the organizer binding, SQLite approval journal and [separate local checkpoint](../remote/organizer/access-checkpoint.ts). A saved grant must stop working after withdrawal. The supervisor rejects a directory snapshot that would restore it. A second trace holds a lookup and callback open during shutdown, then tries old grants against the reopened service. The test substitutes stand-ins for the election operations behind the ports.

[mbt/recording.ts](mbt/recording.ts) asks Quint for the eleven states of `concurrentRetryTest`. Two connections to the real SQLite store pause at the signing callback. A third connection inspects the pending and committed bytes. Lean checks two valid line orders of the same signed note. Releasing the workers in model commit order must give the first committed history to both and to a stale-head retry. The test observes transaction boundaries and checks both signatures separately, without instrumenting the verifier. This is one concrete trace, not all 5,243 model states.

The [Format 2 rival-revision test](mbt/revision-rival-runner.ts) runs one directed sequence on [SQLite](../tests/test_revision_rival.ts) and [PostgreSQL](../deploy/postgres/test-revision-rival.ts). Two valid ballots have the same handle, credential and revision 2, but different trackers. While the first ballot awaits its witness, the public history contains only the earlier revision 1. The rival receives `recording-pending`. After commit the public history contains the winning tracker. The rival receives `stale-head` at the old head and `ballot.revision` at the new one. Reopening and retrying the winner returns the original witnessed response with one stored addition and one witness call in total. These observations concern admission. The [receipt tests](../tests/format2-receipt-cases.ts) check final disposition at tally.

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

The [reservation replay](mbt/reservation-journal.ts) uses a real SQLite journal with a symbolic primary and witness. It follows 37 states across four normal scenarios. `sameHeadTest` refuses promotion after a restore loses the pending packet. `interruptedTest` stops between reserving in the journal and committing in the primary. `outageRetryTest` retries after outages before signing and before acknowledgement. `fencedSignerTest` refuses a delayed reply and lets the new writer finish the same reservation. The replay also checks the first unsafe step of each weakened scenario. Only Quint continues along those unsafe paths.

The [guarded freeze replay](mbt/guarded-freeze.ts) compares 53 states across eight manual traces with a SQLite custody journal. It reopens the journal between writes, retries the exact freeze and checks for a lost reservation, a missing marker and primary rollback before and after acknowledgment. The guards reject a rival reservation after intent, a premature signing request and a signing request after fencing. The weaker models allow those steps. The primary and retained markers are symbolic. No key is used. Run `node specs/mbt/guarded-freeze.ts` to repeat the comparison.

The [close binding replay](mbt/close-binding.ts) compares 56 states from eight traces through the [recorder](../remote/format2/recorder-close.ts). Lean verifies the history. SQLite holds the frozen prefix and reservation authority. The primary and two close ledgers are symbolic. The recorder rejects rebinding after rollback, acknowledgment from a stale read, ledger substitution and use by a fenced writer. The interruption trace stops at the second restart because the recorder has no separate acknowledgment call. The successful retry reaches the first close-ledger write and stops before signing. Run `node specs/mbt/close-binding.ts` to repeat the comparison.

The [guarded close replay](mbt/guarded-close.ts) compares 125 states across eleven traces with the SQLite close ledger. It reopens the ledger after lost replies, restores the chosen bytes only before acknowledgment and checks a delayed reply after fencing. The guards reject four unsafe steps, including release without the exact intent and advancement with a lost or substituted primary winner. The primary, frozen authority and response verification are symbolic. The outage and unchecked-response controls remain in Quint.

The [canvass replay](mbt/guarded-canvass.ts) compares 43 states across three traces with `prepareClosed`, Lean, a SQLite close ledger and fresh test signatures. In the successful trace, a competing caller wins both rows and the witness note. After a lost witness reply, the replay reopens the ledger and checks the exact verified close against the winning rows and note. Losing an acknowledged canvass row stops a retry. Dropping the final acknowledgment blocks the early release allowed by the weaker model. The primary and frozen reservation are simulated, and callbacks control the races. Run `node specs/mbt/guarded-canvass.ts` to repeat it.

The [tally replay](mbt/guarded-tally.ts) compares 95 states across five traces through `prepareGuardedTally`. It uses Lean, a SQLite ledger and a fresh [two-contest election](../tests/two-contest-fixture.ts) with zero turnout and an external guardian callback. Reopening the ledger after each append still takes just two count calls in total. In a separate race, the stale append fails and the next caller completes the tally using the competing first signature. A fence stops the second call and a dropped witness acknowledgment blocks release. The primary and frozen reservation are simulated. Run `node specs/mbt/guarded-tally.ts` to repeat it.

The [PostgreSQL writer transfer replay](../deploy/postgres/test-transfer-traces.ts) checks the ten states of `pendingSignerTest`. The first writer reserves a ballot and waits for a witness. After transfer the successor refuses a competing credential change and resumes the reserved ballot. The former writer’s witness reply arrives first but cannot commit. Two valid orderings of the signatures distinguish the writers’ replies. The test checks the successor’s commit, retention and exact retry separately.

The other three writer transfer scenarios run in Quint only. Separate PostgreSQL tests cover [historical retries and the frozen close journal](../deploy/postgres/test-transfer.ts) and [refused or interrupted transfers](../deploy/postgres/test-transfer-refusals.ts). Changing database access cannot cancel a signature already in progress. The [rehearsal](../docs/hosting.md#format-2-writer-handoff) assumes a trusted supervisor and stable grants and retained history during the transfer.

The [retired Format 1 SQLite replay](https://github.com/SafeVote/safevote/blob/64c6ec2984935988122af2a2bdeeed54f90f8dda9d7565da40e81f3f41c04407/specs/mbt/intake.ts) used two fixed seeds for 240 walks of `explore` and 60 of `stepSkew`, each 20 transitions long. It compared 6,300 states including the initial state of each walk. It held the Lean verifier open so a second request, a deadline or a restart could intervene. At each state it checked the reply, refusal, signed receipt and SQLite rows, including the close and deadline latch. It detected each of ten deliberate changes, including switching the order of the window and retry checks. Moving the redundant revision check in [finding 5](#findings) produced the same observations. The [historical intake model](intake.qnt) remains part of the Quint checks and [TLA+ exports](#generated-files).

[mbt/handoff.ts](mbt/handoff.ts) replays one run of handoff.qnt, `lostHaltTest`, against the coordinator on a disposable PostgreSQL cluster, from the reservation to the settled stop. A `halt` is lost between its two commits while a worker is between its offer and its archive write. The replay then expects what the model gives: the retention is refused and the authority keeps its prefix and its intent, nothing is served, the same `halt` passes, `settle` completes the row, and the stopped authority reports one retained row to the witnesses. After each step it compares the authority's row, the source's row and the refusal code. It takes a few seconds. The rest of the model's run, from the certificate to the successor's receipt, has no replay: test-recovery.ts exercises that promotion. If the coordinator changes so that an outcome differs, this test fails and the model must change with it.

The hosted and witness models are tied to the code by reading and by the existing tests in the tables above. They have no replay of their own.

## Limits

- Models of the running code are transcriptions made by reading. Where no replay exists, a difference between model and code goes unnoticed until someone reads both again. The Format 2 recorder tests cover their named interleavings on both backends. Other schedules, including those explored by the retired Format 1 random walks, require separate evidence.
- The bounds are small. Two voters and two revisions do not show a fault that needs three.
- The exhaustive results trust Quint's translation to Veil and Veil's model checker. The proof trusts Quint's translation and Lean's kernel. It is a proof about the model.
- The properties are safety properties. Nothing here shows that a return is eventually retained or that a handoff completes. `sourceNeverStranded` says that `halt` would pass, not that it is run.
- A faulty witness signs everything. Which witness is faulty is fixed as the first one: the model is symmetric in the witnesses, and the proof does not depend on the choice.
- The restore of a primary alone puts its `retired` and `frozen` flags back with its rows, as a snapshot does. The other restores in handoff.qnt take back rows only: the authority keeps its stop and its generation, and a database restored with it keeps its flags. Object versions are not modelled: an archive object is its bytes.
- The deadline's latch is set by a read. A clock that passes the deadline and steps back before a new return or a freeze reads it leaves nothing behind, and admission goes on: `unreadDeadlineTest`. A database restored to an earlier state loses the latch with its rows. The controlled handoff copies the latch through the independent authority. The handoff model tracks the observation separately from the local and authority bits. Restoring a snapshot before the observation can still erase it.
- The storage rollback relation of intake.qnt has too many states to visit. Its expected violations are found by search and by `storageRollbackTest`.
- When Veil reports a violated invariant, Quint downloads a small evaluator to `~/.quint` to name it. The expected violations here use `--observation`, which does not.

## Generated files

[tla/](tla) holds four TLA+ modules, written by `quint compile --target tlaplus` from the `intake`, `hosted`, `witness` and `handoff` instances. Do not edit them. They use Apalache's `Variants` and `Apalache` modules and its type annotations. The command needs Java 17 or later:

```sh
cd specs
for m in intake hosted witness handoff; do
  npx quint compile --target tlaplus $m.qnt --main $m | awk '/^-+ MODULE /{on=1} on' > tla/$m.tla
done
rm -rf _apalache-out
```

The [workflow that visits every state](../.github/workflows/models.yml) writes the same four files and keeps them as the artifact `tla` of its run. It fails when they differ from the files in the repository.
