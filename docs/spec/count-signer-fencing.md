# Fencing a count signer

**Design proposal.** SafeVote has no live independent count signer. This increment covers one test-election count key. The authorization mechanism and its wire encoding remain open.

## Where is the fence today?

The recorder checks the active writer, exact count request and preceding signed rows before and after calling the signer. The count callback receives only the unsigned contest statement. Lean checks the signing role, version, canonical bytes and supplied election scope. If the writer loses authority during the callback, the key can still produce a signature before the recorder rejects the reply. See [`guardedCounts` and `steps`](../../remote/format2/finalize.ts), [`guardedVotingJournal`](../../remote/format2/close-dispatch.ts), the [setup signer](../../remote/format2/setup.ts) and [`SigningRow.valid`](../../SafeVote/Format2/SigningRow.lean).

## What should the key holder authorize?

Provision the signer with its approved public key and role, both election pins, and the identity and verification key of its custody authority. Authenticate the calling writer. Before using the key, check each request against current authority state.

- The active writer and its generation, the reservation authority ID and the close ledger ID.
- The frozen size and root, the digest of the frozen history, and the exact pending count request, including the guardian mode and ordered statement list.
- The next contest index, a commitment to the **ordered bytes** of all preceding signed rows, and the exact canonical statement at that index.

The partial count prefix grows at close ledger serial 16. A serial comparison alone would accept an older prefix. See [`recorderClose`](../../remote/format2/recorder-close.ts), [`closeContext`](../../remote/format2/finalize.ts) and the [SQLite prefix checks](../../remote/format2/sqlite-close-custody.ts).

## What happens when signing races with a fence?

Give the key holder one durable ordering for dispatch and fencing. When the fence wins, reject queued requests from the old generation before invoking the key. When dispatch wins, record the operation as in flight. Acknowledge the fence only after that operation has a durable result or the key service confirms cancellation before signing.

Retain the exact winning signature for the election, frozen close, count request and contest index before releasing it. After a lost reply, an authorized retry receives those bytes. Reject a different statement or predecessor for the same slot. The successor authenticates in its own generation and reuses the same slot and winner.

A crash after randomized signing but before retention can lose the signature. Intent alone cannot tell whether the key ran. Resume only if the key service can recover that result or establish that signing never occurred. Otherwise the slot stays unresolved and promotion stays paused.

## What survives a restore?

Trust a current, authenticated checkpoint held outside the rollback domain of the signer, primary and ledgers. It must identify the signer and election, bind the authority and writer generation, and commit to the latest fence, authorized head, pending work and durable signing results. Its custodian must retain a monotonically advancing history and prevent conflicting checkpoints for the same version. A signed old checkpoint or a copied ledger ID alone cannot establish freshness. Before releasing a result or promoting a successor, reconcile the retained prefix, outstanding reservation and signing slots against that checkpoint. Pause on disagreement or loss of contact. See [authority and signing limits](../recovery.md#authority-and-signing-limits).

## What has been checked?

The [Quint model](../../specs/README.md#fencing-an-independent-count-signer) explores one predecessor, one contest slot and two writer generations. It distinguishes losing a reply after durable retention from losing contact after the key may have signed. In the latter case the signer stays paused until it can establish what happened. The model represents exact request matching with a Boolean and assumes an independent authority retains the latest checkpoint. The implementation and failure tests below must establish those assumptions for concrete bytes, keys and storage.

## Acceptance tests to implement

1. Pause a valid old-writer request before key dispatch, install the fence, then deliver the request. Assert zero key invocations. Reverse the order and assert the fence waits for the in-flight outcome.
2. Change the caller, generation, ledger binding, pins, frozen history, statement index, predecessor bytes or statement. Each mismatch must fail before signing. Extend the [close-binding cases](../../tests/test_close_binding.ts).
3. Kill the signer after intent, after the key returns, and after durable retention but before reply. Check the unresolved case and byte-identical recovery with a key-call counter. Reuse the [process-kill harness](../../tests/test_count_crash.ts).
4. Restore a shorter count prefix at serial 16, then restore matching old copies of the primary, ledgers and signer. The independent checkpoint must detect both rollbacks. Test unavailable authority, an unresolved signature, and successful promotion with an exact retained winner. Extend the [count recovery trace](../../tests/count-recovery.ts).
