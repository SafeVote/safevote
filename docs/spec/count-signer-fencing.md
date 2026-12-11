# Fencing a count signer

SafeVote has an opt-in, local test key holder for count rows. Both guarded recorders can send it a contest statement and the preceding signed rows. Before using its key, the holder reconstructs the approved count request from the acknowledged close and guardian evidence. The frozen election, writer and signer state must still agree when it releases a reply. The [recovery guide](../recovery.md#run-the-local-count-signer) gives the provisioning steps and runnable checks.

Before the signer grants a slot, Lean reads the closed SVT1 under the independent pins. It accepts the key digest only for the canvass record key at the producer’s signer index, zero, when a single signature satisfies the quorum. `CountKey.checked_signature` ties that selection to the key used by the verified count row. A misplaced or unenrolled key receives no signing grant. The recorder may already have saved a request bound to that digest. A provisioned key device that returns a corrupt signature still leaves an unresolved intent. [Enrollment check](../../SafeVote/Format2/CountKey.lean) · [Signed threshold and role tests](../../tests/test_count_key_enrollment.ts)

## Where is the fence today?

The supervisor binds a private stdin/stdout pipe to one writer and generation when it starts the key holder. The child reads operator-selected files and accepts signing requests and observations of recorder progress on this pipe. Each reply carries a hash of the exact request, which includes a fresh nonce. [Pipe protocol](../../remote/format2/count-signer-pipe.ts)

The local signer store records grants, retained results and fence state in durable order. Fence and promotion require a separate administrative capability. A recorder configured with an ordinary count callback still depends on the checks around that callback. [Supervisor](../../remote/format2/test-count-endpoint.ts) · [Signer](../../remote/format2/count-signer.ts) · [Guarded recorder](../../remote/format2/recorder-close.ts)

## What does the key holder authorize?

The configured signing key must match the approved public-key digest. The holder checks the following fields against its provisioned binding and independently read custody state.

- Both election pins, the frozen size and root, the digest of the frozen history, the reservation authority ID and the close ledger ID.
- The configured writer and generation, the authority’s active frozen writer, the acknowledged predecessors of the count and the pending count request for the same guardian mode.
- The next contest index, the canonical statement at that index and the exact ordered bytes of all earlier signed rows. A commitment to those rows also enters the signing slot’s identifier.

For an independent signer, the `counts` request adds `"count-signer-1"` and the lowercase public-key digest to its context. The recorder saves this request before dispatch. Retries must match every byte, including the ordered statements, signer policy and guardian mode. The other stages keep their original contexts. An older unmarked request retains ordinary callback semantics. It cannot establish an independent signer’s prior observations. [Request construction](../../remote/format2/finalize.ts)

The holder independently rebuilds the acknowledged closed record and guardian-derived statements with Lean. The signer process starts a native verifier for that approved batch. On restart it replays the saved rows in order. Each new row must produce the exact expected statement in Lean. On a retry, the holder checks the bytes of the entire prior prefix and any saved winner before reuse. The final row requires a clean end of the verifier stream. The recorder runs its own verifier. [Authorization](../../remote/format2/count-signer-adapter.ts) · [Session checks](../../tests/test_key_verifier.ts)

## Which recorder changes does the signer remember?

During the count, the close ledger stays at serial 16 as verified rows accumulate. The signer tracks the SHA-256 of the complete `counts` request, the number of rows it has confirmed and whether the ledger has combined them into one batch. The signer keeps the exact signed entry and body for each slot.

1. Before requesting a missing signature, the recorder reports the current ordered prefix, including an empty one. The signer checks the active writer and independently reads the reservation authority and close ledger. Every reported pair must match both the ledger and its own retained winner.
2. After appending and rereading each verified pair, the recorder reports the enlarged prefix. The signer can advance by one row or confirm the same observation again. It checkpoints the change and rechecks the committed state and the recorder’s evidence before replying. Signing and replay of a saved signature require the exact confirmed predecessor list.
3. At serial 17, the ledger replaces the complete prefix with the same bytes in a single batch. The recorder commits and rereads that batch in the primary, acknowledges it in the ledger and sends a separate compaction observation. The signer requires the ledger acknowledgment at serial 18 or later and prior confirmation of every row in order. Once it confirms compaction it refuses a return to separate rows, even with identical bytes. The recorder repeats this check before the final witness stage on every attempt, including a cached tally.

The signer reads the authority and close ledger directly. The recorder checks the primary database. An observation confirms the ledger’s row bytes and phase, without independently attesting to a primary commit, final witness signature or tally delivery. [Recorder checks](../../remote/format2/close-dispatch.ts) · [Signer transitions](../../remote/format2/count-signer.ts)

## What happens when signing races with a fence?

If the fence wins, the signer refuses a new grant. If a grant wins, the fence drains. Its acknowledgment waits for the signer to retain the exact entry and signed body. A draining signer can finish that admitted key operation. It rechecks authorization before releasing the result. Once the original writer is fenced, its old pipe cannot obtain the row.

If both stores still show only a grant after a crash, the slot is unresolved. The surviving intent cannot distinguish a stop just before key use from loss of an already generated randomized signature. The signer blocks another invocation, fence acknowledgment and promotion. Once the checkpoint and local write have both committed, an authorized exact retry gets the same bytes. [Crash and fence tests](../../tests/test_count_signer_crash.ts)

## When can another writer finish the count?

The [supervised PostgreSQL handoff](frozen-count-handoff.md) requires a frozen election. Stop both writers and signer dispatch. At close ledger serial 16, the signer must have confirmed the first *k* rows of an *n*-contest request, with **1 ≤ k < n ≤ 256**. The supervisor verifies the complete request, all *k* signed rows in order, their signing slot identifiers and the signer’s acknowledgment of exactly those rows before compaction. An extra slot, uncertain result or unconfirmed append blocks the move.

The [signer administrator](../../remote/format2/frozen-signer.ts) compares each change against the original instance, binding, checkpoint and exact prior state under lock. The [transfer decision](../../remote/format2/frozen-decision.ts) commits to one successor and the expected signer checkpoints immediately before and after promotion. A lost reply can be reconciled from either side. A fresh signer with the same public key cannot take the original signer’s place.

Once the close ledger and primary name the successor, the supervisor promotes the fenced signer from generation 0 to 1. Reservation custody must still activate the successor before its new pipe can recover a result or request the next signature. The old pipe remains blocked. [Handoff test](../../deploy/postgres/test-frozen-handoff.ts) · [Decision and checkpoint tests](../../tests/test_frozen_decision.ts)

## What survives a restore?

The signer checkpoint binds an instance identity, revision and digest of its state. Each signer update advances the separate checkpoint by compare-and-swap before the local transaction commits. Every open and use compares the two. If the process stops between those commits, or the signer store returns to an older snapshot, a mismatch stops work. Evidence for the latest checkpoint must survive independently. [Signer storage](../../remote/format2/count-signer-store.ts) · [Checkpoint](../../remote/format2/count-signer-checkpoint.ts)

A recorder crash can interrupt delivery of an observation or its reply. If the row survived, the recorder can report it again. If an unobserved append vanished, the signer can still return its exact saved winner. Once the signer has checkpointed the append, even a lost acknowledgment or a crash before the next contest cannot authorize a shorter prefix.

An empty legacy signer store can establish a fresh observation. A nonempty legacy store has unknown recorder progress. It remains inspectable and can be fenced, but refuses signing, saved-result release, observation and promotion. A pending grant still blocks completion of a fence.

## Evidence and limits

The [SQLite](../../tests/test_count_signer_recorder.ts) and [PostgreSQL](../../deploy/postgres/test-count-signer.ts) recorder rehearsals check a two-contest tally, lost replies and a shorter count prefix. The SQLite exercise uses rehearsal guardian responses and PostgreSQL uses the external guardian callback. Their [shared recovery cases](../../tests/count-signer-ack.ts) interrupt compaction before primary commit and on both sides of signer confirmation. They restore the same row bytes at the earlier phase and check that the signer refuses them.

The [process test](../../tests/test_count_signer_crash.ts) kills the signer after grant, after key use and after retention. It also interrupts the first verified result on either side of the checkpoint commit, before the local commit. A stop just before that checkpoint leaves both stores at revision 2 with an unresolved grant. A stop just after it leaves the checkpoint at revision 3 and the local store at 2, so reopening fails. In both cases the recorder still has the original request and no signed rows.

The [fence model](../../specs/README.md#fencing-an-independent-count-signer) covers both orders of the fence race. The [prefix model](../../specs/README.md#acknowledging-a-count-prefix) covers two appends and compaction. Both assume the outside checkpoint remains current.

The local experiment shares an OS account and an unencrypted test key between canvass close and count signing. Separate capabilities restrict the two operations in the harness. A digest identifies the public key alone. It cannot distinguish another signer with the same key and separate state. The trusted supervisor must preserve the original signer instance and checkpoint. A rollback to before the first policy binding can erase the choice of signer, and a coherent restore of all copies including the checkpoint can conceal prior signatures.

The [local handoff](../hosting.md#guarded-count-handoff) assumes one reachable, authoritative PostgreSQL primary and a trusted supervisor who excludes competing writers and writable copies. Network deployment still needs isolated key custody, authenticated writer channels and independent protection of the transfer decision and latest checkpoint. Recovery after primary loss remains open.
