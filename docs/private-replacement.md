# Private replacements and competing returns

**Design target for a future protocol.** The [private decision procedure](reconciliation.md) is an executable specification for the next experiment. It is currently unsafe to filter public ciphertexts using a private list of winners. A public observer must be able to check the connection between the admitted records, the private decision rule and the encrypted aggregate.

## The privacy conflict

Suppose Alice shows somebody her first tracker. They then demand that she leave the vote unchanged. In Format 2, the tracker identifies a ballot with a public voter handle and revision. The [handle stays the same](spec/08-lifecycle.md) when the voting key changes. Anyone who finds that ballot in the public record can spot a later ballot under the same handle, even if Alice keeps her phone and all later receipts private. Removing the word “superseded” from a website cannot hide that link. If auditors select the final authorizations in private, observers must trust them to choose the right set. A correct decryption proof alone can authenticate the wrong input set.

| Observer | Format 2 public record | Goal for the next experiment |
| --- | --- | --- |
| Anyone with a receipt | Check acceptance, inclusion and final status. Observe every revision under that handle. | Verify inclusion of an opaque encrypted submission. A transferable receipt alone should reveal no later activity. |
| Voter with a private verification capability | Same public status as anyone else. | Check privately which return was effective, with recovery and no requirement for another phone. Define what a coercer who also takes the capability learns. |
| Registrar | Can retain a correspondence between a person and a handle. | Verify unique eligibility and rotation without publishing identity links or learning the candidate selection. |
| Auditor | Recompute which ballot, if any, counts for each handle. | Verify correct private selection, exact coverage of the inventory and the resulting aggregate without learning which rows belong to the same person. |

This would change what a receipt proves. Preserve the old status meanings for existing records. Introduce a new version only after an independent review of the evidence and voter experience.

### What the current public record reveals

An earlier receipt lets its holder pick out one voter handle and follow its later activity. The public record already groups ballots by that handle. Lean verifies the entire final record under the election pins and reports each ballot’s position, tracker, revision and count status. The signed ballot headers also publish the handle and credential ID. [Disposition report](../SafeVote/Format2/Disposition.lean) · [Ballot header fields](../SafeVote/Format2/BallotHeader.lean)

In the [Format 2 privacy test](../tests/test_receipt_privacy.ts), a reader with just one verified final sees two handles among three ballots. One handle has revisions 1 and 2 at positions 7 and 10. At position 8, a signed credential change for that handle names the new credential and directs the count to void earlier ballots. Revision 2 uses that credential. The other handle appears once, at position 9. The earlier receipt supplies the tracker for position 7, so its holder can identify which sequence belongs to the return they saw. [Credential change fields](../SafeVote/Format2/RollAmendment.lean)

The test repeats the lookup against a second signed final that shares the voting history. In one canvass Lean counts the ballots at positions 9 and 10. In the other it counts none. Either final by itself reveals the same replacement and later use, even with the count-status column hidden. A person’s name would require another source linking them to the tracker or handle. Observing choices on a screen or obtaining a credential backup would also require separate evidence. To run the test after `make build`, use `node tests/test_receipt_privacy.ts`.

#### Can the same receipt reveal who voted again?

The [controlled Format 2 test](../tests/test_receipt_privacy.ts) gives two synthetic voters the same ballot style. Its signed definition permits self-service revoting under the [`last-counts` policy](spec/08-lifecycle.md). A and B each vote Yes. Their original admissions at positions 7 and 8 are byte-identical in the two possible histories and share a witnessed checkpoint. In one history A uses the same credential to vote No at position 9. In the other B does. Each signed final counts two ballots, one Yes and one No. The ballot positions and revisions, ordered row types, and intake and witness times at the canvass and final checkpoints also match. [Fixture](../tests/privacy-worlds.ts) · [Checkpoint time report](spec/checkpoint-times.md)

| Evidence available to the observer | What one verified final reveals |
| --- | --- |
| Public final only | The handle from position 7 or the handle from position 8 appears again at position 9. The repeated handle identifies which earlier public return was replaced, without an identity lookup or a receipt. |
| Public final and A’s first receipt | A’s tracker selects position 7. Its handle also appears at position 9 when A votes again. That first return is excluded in this history and counted when B votes again. The handle link works even if the observer ignores the count-status field. |
| Public final and the registrar’s private assignment of handles to A and B | Using the independently supplied registration mapping, a reader can attach the person’s label to the same public history without any receipt. |

Yes and No are the fixture’s known inputs. The public tally establishes the combined result. If both alternative finals turned up for the same election, the agreement check would report a voting-history conflict.

#### What can someone watching my screen see?

A person watching your [review screen](../ui/format2-voter/view.tsx) can see the choice before encryption. A separate [voter-session test](../tests/test_hosted_voter_session.ts) follows only A’s review screens. Both voters choose Yes, then one uses a replacement assignment to choose No. The observer sees Yes alone when B returns and Yes followed by No when A returns. When the voter reopens the assignment and retries, the app resends the saved packet without showing the choice again. This test observes the state passed to the screen and simulates the signing device and recording service.

#### Can someone tell when I voted?

The ordinary Format 2 final shows the order of ballot admissions. Each ballot’s public log fields give the handle, credential ID, rule state and revision. The two signed checkpoint notes in the final give the times when intake and the witnesses say they signed the history through canvass and through counting. Neither the ballot header nor the four-field receipt gives an individual cast time. [Ballot header](../SafeVote/Format2/BallotHeader.lean) · [Final record layout](spec/tally-wire.md#byte-layout)

A reader who saves public admission histories as the poll progresses can learn more. In a second fixture the [privacy regression](../tests/test_receipt_privacy.ts) verifies six snapshots, covering 8 through 13 entries. At sizes 8, 10 and 13 the last entry is a ballot. The reader can associate each of those ballots with the intake and witness signing times for the tree that ends with it. At size 9 a rule change advances the checkpoint while the latest ballot stays the same. Changing either signer’s time by one second invalidates its signature. These signatures authenticate the signers’ statements about a whole tree. They cannot establish clock accuracy or the moment a voter pressed a button. [Admission evidence](spec/admission-wire.md) · [Public history access](hosting.md)

The tracker links activity under a key. By itself it gives neither a civil identity nor a decryption key. Hiding the link would address only one part of coercion resistance. The test compares alternative histories. Two different witnessed closes actually presented for one election would be a conflict.

## Can someone prove eligibility without identifying themselves when casting?

Yes, if enrollment and casting use different evidence. An election office still checks whether a person is on the roll, which ballot style they may use and whether it has already issued their voting right. At cast time the verifier can check possession of an eligible secret without learning which person received it. This would be a new profile. The current Format 2 record verifies a signature under a listed credential and exposes a stable handle. [Current eligibility check](spec/05-roll-credentials.md#56-eligibility-anyone-can-check)

Two designs illustrate the choice.

- **Blind issuance.** After enrollment the office signs a blinded token. The voter unblinds it and presents it when casting. The verifier checks the issuer and election context and records the spent token to prevent a second use. The issuer must enforce one issuance per eligible voter. Blind issuance alone gives a transferable bearer credential and no public way to target a named voter’s previously spent token. A scheme would also have to bind the token’s authorized scope and the cast ballot to its holder. [IETF blind RSA signatures](https://www.rfc-editor.org/rfc/rfc9474.html) · [Privacy Pass architecture](https://www.rfc-editor.org/rfc/rfc9576.html)
- **Hidden roll membership.** The voter chooses a secret and the registrar enrolls its commitment in an authenticated group. At cast time a zero-knowledge proof can bind an encrypted ballot digest to membership under the approved root and to the permitted election and style. A public value derived from the secret and election, called a nullifier, lets the verifier detect a second use while hiding the roll position. Use a stable election scope across roll updates. A new root or replacement secret must not grant a second independent voting right. Semaphore illustrates the membership, message and scoped-nullifier components. SafeVote would still need to check issuance, ballot validity, accepted root versions, and selection after a replacement. [Semaphore proof interface](https://docs.semaphore.pse.dev/guides/proofs)

**What a voter history would disclose.** A public per-election nullifier permits duplicate detection. With last-return-counts it also lets a reader group a voter’s public attempts. Publishing a person-to-nullifier mapping for a named participation list would identify those attempts. A signed list of names showing who participated discloses participation even if it has no ballot identifiers. A private participation service can report to the voter-history system with a different disclosure policy, but then the public needs separate evidence that cross-channel selection followed the rules. A public log commitment proves ordering and inclusion. It cannot supply that missing evidence. [Participation in Format 2](spec/05-roll-credentials.md#56-eligibility-anyone-can-check) · [Private reconciliation](reconciliation.md)

**What a cancellation would disclose.** An office can remove a commitment from a later authorized root to prevent future use, provided intake enforces that root change. Cancelling an already cast ballot for a named voter requires a way to locate or privately compare their prior return. Publishing that link would reveal the association. A private reconciliation proof could instead demonstrate one eligible counted return per person and the right treatment of cancellations, with an independently committed inventory of all accepted returns. Whoever holds the private linking information becomes a privacy trust assumption. [Inventory omission example](#can-a-private-inventory-omit-a-losing-ballot)

**Who could still recognize the voter.** The registrar sees enrollment. A casting service or infrastructure operator may see IP addresses, timing, shared session identifiers and a rare ballot style. Correlated issuance and casting records can narrow the voter to one person even if the cryptographic proof verifies. Separating registration and ballot service sessions and minimizing linkable logs changes that exposure. A singleton style still has an anonymity set of one. [Privacy Pass threat model](https://www.rfc-editor.org/rfc/rfc9576.html#section-3.3)

**Design conclusion.** Reserve anonymous eligibility for the private-reconciliation profile. Keep the current signed-handle profile explicit about publicly visible participation and replacements. A switch to anonymous casting would need to specify who checks issuance, who can link conflicting returns, and what evidence lets everyone verify the counted set. [Trust assumptions for private replacements](#the-privacy-conflict)

## Relation the proof must establish

1. Freeze an authenticated election definition, channel precedence, style and district rules, registry commitment, review policy and closing conditions. Include the protocol version and domain in every commitment. A public hash of names or predictable identifiers is vulnerable to guessing.
2. Commit to the entire ordered, witnessed inventory, including cross-channel returns, withdrawals and authenticated adjudications. A submission must bind one encrypted ballot to one distinct admission, the intended contest definition and a valid authorization. The private inputs must open the same inventory as the receipts. Account for failed or rejected submissions separately.
3. For each admission, prove a valid private association with one eligible person and an active grant at acceptance, including the authorized serial, style and channel. Verify the full reviewer set, grant non-overlap and all rejection conditions in [Reconcile.lean](../SafeVote/Reconcile.lean). Never invent an encrypted equivalent of a paper return without a separately verified conversion and chain of custody.
4. Let the private selection bit for each row equal one exactly when that row belongs to the Lean effective set. Prove each bit is binary, each represented person has exactly one winner and all other contributions are neutral. The rule covers revocation, provisional rejection and channel precedence. Refuse any missing, duplicate or extra row.
5. Prove the released encrypted vector is the product of precisely the winning vectors, with any permitted rerandomization accounted for. Publish only that output, the committed inputs, the proof and the publicly permitted counters. Do not publish per-row selection bits or an individually comparable input/output map. Bind threshold decryption proofs to that exact vector and verified close.
6. Verify the selection proof before allowing decryption or release. A proof of filtering cannot establish that the issuer found every eligible person, or that a human saw an accurate ballot. Provide independent inventory reconciliation and private dispute handling for these boundaries.

## First experiment and rejection tests

The [Python enumerator](../tests/test_private_selection.py) independently ranks two people’s remote and provisional returns. For each person it considers every subset of the two remote grants and an absent, accepted or rejected provisional. The older grant has the maximum serial at time 139 and the newer one has serial 1 at time 140. Both channel priorities are tested. It compares 16,250 full reports against Lean, permuting inventory order and review order independently. This finite grid covers dispositions only. Run `make test-archives && python3 tests/test_private_selection.py`.

The [Lean experiment](../SafeVote/Reconcile/Selection.lean) compares a private proposal with an independently supplied, complete snapshot. Each submission pairs a return ID and its authorization data with a fixed-width encrypted vector. Exact equality freezes their order, definition label, district, style, policy, roll, grants and reviews. The checker recomputes the winners and compares the proposed IDs and each encrypted column. It allows no rerandomization. Identity products cover empty inventories.

Run `lake build SafeVote.Reconcile.Selection && lake env lean --run tests/PrivateSelection.lean`. If you already ran `make proofs`, the full library is built and you can run just the second command. The [test](../tests/PrivateSelection.lean) changes those inputs independently, including a losing row. It rejects a correctly decrypted 0–2 subset when the correct tally is 1–1. It also rejects a 1–1 subset containing both returns from one voter, and fresh encryptions of the correct totals. All three claims carry the correct winner IDs.

This first check assumes a complete authenticated snapshot and preverified ballots. A fixture label identifies the definition. Group membership checks alone cannot establish the ballot proofs or key.

### Can a private inventory omit a losing ballot?

The [witnessed inventory check](../SafeVote/Reconcile/WitnessedSelection.lean) takes a verified Format 2 test election, an independently retained checkpoint through the canvass entry, and the private snapshot and proposal. It checks the checkpoint size and root, the definition pin and election code. It requires a single unit, one contest, one style across all returns, automatic acceptance and no adjudications or unchecked fingerprint algorithms at either close.

Every remote admission must appear in log order, including superseded ballots. The private return ID must equal the tracker. The person, token and serial must match the public handle, credential digest and revision. Lean connects each encrypted vector to the exact signed header, part digest and ballot proof under the verified joint key. It proves that filtering those admissions by the privately checked winner IDs gives the claimed encrypted product.

Run `make signed-ballot-test` for the [compiled rehearsal](../tests/WitnessedSelection.lean). A voter returns at positions 7 and 9 with a credential change at 8. Dropping the first ballot from both private inputs leaves the winning product unchanged and passes the first check. The witnessed check rejects it. It also rejects reordering, substituting the winning ciphertexts for the losing ones, and changing a credential together with its private grant. Altering the original ballot part to match the substitution fails admission replay.

The checker sees every link. A handle stands in for a person. The private roll, policy, grant intervals and receipt times still need independent evidence. This experiment does not establish civil identity, cross-channel completeness or agreement between private and public winner rules. It adds no public proof, wire change, decryption or release path.

Next compare candidate proof systems on proof size, verifier memory, trusted setup, proving time, threshold operation and the information revealed to each participant. No proof system or corruption threshold for private selection has been chosen. A single prover seeing all person-to-return links is a privacy risk even with a zero-knowledge public transcript. Evaluate distributed proving and the effects of retained enrollment logs, traffic timing, rare ballot styles and small groups.

Repeat the [two-history test](#what-the-current-public-record-reveals) for each proposed public transcript. Reject a proposal if an earlier receipt and public data alone reveal a replacement. Distinguish hiding a public revision link from coercion resistance. The Format 2 rehearsal uses public test coefficients and offers no ballot secrecy. A ledger commitment cannot repair that trust boundary.
