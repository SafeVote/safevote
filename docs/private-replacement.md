# Private replacements and competing returns

**Design target for a future protocol.** Keep [the public box](box-wire.md) interoperable with its existing evidence. The [private decision procedure](reconciliation.md) is an executable specification for the next experiment. It is currently unsafe to filter public ciphertexts using a private list of winners. A public observer must be able to check the connection between the admitted records, the private decision rule and the encrypted aggregate.

## The privacy conflict

Suppose Alice shows somebody her first tracker. They then demand that she leave the vote unchanged. Today the public record binds that tracker to a key, revision and time. Searching later admissions reveals a replacement even if Alice keeps her phone and all later receipts private. Removing the word “superseded” from a website cannot hide that link. In the earlier [private binary profile](remote-profile.md), the public depends on auditors to select the right final authorizations. A correct decryption proof alone can authenticate the wrong input set.

| Observer | Current public box | Goal for the next experiment |
| --- | --- | --- |
| Anyone with a receipt | Check acceptance, inclusion and final status. Observe every revision under that key. | Verify inclusion of an opaque encrypted submission. A transferable receipt alone should reveal no later activity. |
| Voter with a private verification capability | Same public status as anyone else. | Check privately which return was effective, with recovery and no requirement for another phone. Define what a coercer who also takes the capability learns. |
| Registrar | Can retain a correspondence between a person and a voting key. | Verify unique eligibility and rotation without publishing identity links or learning the candidate selection. |
| Auditor | Recompute the winning revision for each public key. | Verify correct private selection, exact coverage of the inventory and the resulting aggregate without learning which rows belong to the same person. |

This would change what a receipt proves. Preserve the old status meanings for existing records. Introduce a new version only after an independent review of the evidence and voter experience.

## Relation the proof must establish

1. Freeze an authenticated election definition, channel precedence, style and district rules, registry commitment, review policy and closing conditions. Include the protocol version and domain in every commitment. A public hash of names or predictable identifiers is vulnerable to guessing.
2. Commit to the entire ordered, witnessed inventory, including cross-channel returns, withdrawals and authenticated adjudications. A submission must bind one encrypted ballot to one distinct admission, the intended contest definition and a valid authorization. The private inputs must open the same inventory as the receipts. Account for failed or rejected submissions separately.
3. For each admission, prove a valid private association with one eligible person and an active grant at acceptance, including the authorized serial, style and channel. Verify the full reviewer set, grant non-overlap and all rejection conditions in [Reconcile.lean](../SafeVote/Reconcile.lean). Never invent an encrypted equivalent of a paper return without a separately verified conversion and chain of custody.
4. Let the private selection bit for each row equal one exactly when that row belongs to the Lean effective set. Prove each bit is binary, each represented person has exactly one winner and all other contributions are neutral. The rule covers revocation, provisional rejection and channel precedence. Refuse any missing, duplicate or extra row.
5. Prove the released encrypted vector is the product of precisely the winning vectors, with any permitted rerandomization accounted for. Publish only that output, the committed inputs, the proof and the publicly permitted counters. Do not publish per-row selection bits or an individually comparable input/output map. Bind threshold decryption proofs to that exact vector and verified close.
6. Verify the selection proof before allowing decryption or release. A proof of filtering cannot establish that the issuer found every eligible person, or that a human saw an accurate ballot. Provide independent inventory reconciliation and private dispute handling for these boundaries.

## First experiment and rejection tests

Start with a small synthetic relation and a second, independently written enumerator. Compare every permutation of the two-person, two-channel cases against the Lean procedure, including a rotation at the time boundary and a rejected provisional. Attempt a duplicate, omitted row, swapped credential, changed review, changed policy, a valid decryption of the wrong subset and the same winner from a different election. All must fail before release.

Next compare candidate proof systems on proof size, verifier memory, trusted setup, proving time, threshold operation and the information revealed to each participant. No proof system or corruption threshold for private selection has been chosen. A single prover seeing all person-to-return links is a privacy risk even with a zero-knowledge public transcript. Evaluate distributed proving and the effects of retained enrollment logs, traffic timing, rare ballot styles and small groups.

Test two histories with matching public totals and turnout but different replacement links. Include a person holding an earlier receipt, an issuer colluding with intake, a compromised recovery service and a voter whose device is observed. Record the distinguishing information available to each. Distinguish hiding a public revision link from coercion resistance. Two colluding decryption guardians in the current configuration can still read individual ciphertexts. A ledger commitment cannot repair that trust boundary.
