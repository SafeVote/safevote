# Fencing a count signer

SafeVote has an opt-in, local test key holder for count rows. Both guarded recorders can send it a contest statement and the preceding signed rows. Before using its key, the holder reconstructs the approved count request from the acknowledged close and guardian evidence. The frozen election, writer and signer state must still agree when it releases a reply. The [recovery guide](../recovery.md#run-the-local-count-signer) gives the provisioning steps and runnable checks.

Before the signer grants a slot, Lean reads the closed SVT1 under the independent pins. It accepts the key digest only for the canvass record key at the producer’s signer index, zero, when a single signature satisfies the quorum. `CountKey.checked_signature` ties that selection to the key used by the verified count row. A misplaced or unenrolled key leaves the signer slot available. A provisioned key device that returns a corrupt signature still leaves an unresolved intent. [Enrollment check](../../SafeVote/Format2/CountKey.lean) · [Signed threshold and role tests](../../tests/test_count_key_enrollment.ts)

## Where is the fence today?

The supervisor binds a private stdin/stdout pipe to one writer and generation when it starts the key holder. The child reads operator-selected files and accepts count requests on this pipe. Its local store records grants, retained results and fence state in durable order. Fence and promotion require a separate administrative capability. A recorder configured with an ordinary count callback still depends on the checks around that callback. [Supervisor](../../remote/format2/test-count-endpoint.ts) · [Signer](../../remote/format2/count-signer.ts) · [Guarded recorder](../../remote/format2/recorder-close.ts)

## What should the key holder authorize?

The configured signing key must match the approved public-key digest. The holder checks the following fields against its provisioned binding and independently read custody state.

- Both election pins, the frozen size and root, the digest of the frozen history, the reservation authority ID and the close ledger ID.
- The configured writer and generation, the authority’s active frozen writer, the acknowledged predecessors of the count and the pending count request for the same guardian mode.
- The next contest index, the canonical statement at that index and the exact ordered bytes of all earlier signed rows. A commitment to those rows also enters the signing slot’s identifier.

The count prefix grows at close ledger serial 16. Checking only this serial would miss a shorter restored prefix. The holder independently rebuilds the acknowledged closed record and guardian-derived count statements with Lean. The holder replays each new or saved row with its full signed prefix in Lean before release. The recorder performs its own row checks. The cost of key-side prefix replay for a large tally remains unmeasured. [Authorization](../../remote/format2/count-signer-adapter.ts) · [Row checks](../../remote/format2/finalize.ts)

## What happens when signing races with a fence?

If the fence wins, the signer refuses a new grant. If a grant wins, the fence drains. Its acknowledgment waits for the signer to retain the exact entry and signed body. A draining signer can finish that admitted key operation. It rechecks authorization before releasing the result. Once the original writer is fenced, its old pipe cannot obtain the row.

A crash after grant and before durable retention leaves an unresolved slot, including when the process stopped just before using the key. The surviving intent cannot distinguish that case from loss of an already generated randomized signature. The signer blocks another invocation, fence acknowledgment and promotion. When the result was retained before the crash, an authorized exact retry gets the same bytes. The signer core admits one successor only with independent authorization after the fence. The current frozen recording authority has no successor handoff through this interface. [Crash and fence tests](../../tests/test_count_signer_crash.ts)

## What survives a restore?

The signer checkpoint binds an instance identity, revision and digest of its state. Each signer update advances the separate checkpoint by compare-and-swap before the local transaction commits. Every open and use compares the two. If the process stops between those commits, or the signer store returns to an older snapshot, a mismatch stops work. Evidence for the latest checkpoint must survive independently. [Signer storage](../../remote/format2/count-signer-store.ts) · [Checkpoint](../../remote/format2/count-signer-checkpoint.ts)

The checkpoint covers the requests the signer observed. Once it grants the second contest, shortening the close ledger to omit the first signed row is detectable. If the signer retained the first row and never saw the next request, a recorder restore that loses the first append looks like a lost reply. The exact first row can be returned again without another key invocation. Independently checkpointing each recorder acknowledgment and the completed batch remains open.

## Evidence and limits

The [SQLite](../../tests/test_count_signer_recorder.ts) and [PostgreSQL](../../deploy/postgres/test-count-signer.ts) recorder rehearsals check a two-contest tally, lost replies and a shorter count prefix. The SQLite exercise uses rehearsal guardian responses and PostgreSQL uses the external guardian callback. The [process test](../../tests/test_count_signer_crash.ts) kills a signer after grant, after key use and after retention. The [finite design model](../../specs/README.md#fencing-an-independent-count-signer) covers both orders of the fence race and assumes an honest, current outside authority.

The local experiment shares an OS account. Its owner can read the unencrypted test key or restore the checkpoint together with the signer and recorder. A deployment would need an authenticated, independently protected checkpoint, separate key custody, authenticated remote writer channels, and a handoff policy for the frozen recorder. The same test election key also authorizes canvass close. Scope the local capability used for that operation to close rows.
