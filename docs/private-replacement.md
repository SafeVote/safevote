# Private replacements and competing returns

**Which returns count when someone votes twice?** The [private decision procedure](reconciliation.md) answers that question using the authorized records. In a [two-voter experiment](#public-verification-of-a-private-selection), a public observer can now check the resulting encrypted tally without receiving the private list of winners. In a [separate receipt experiment](#a-receipt-that-hides-later-activity), the first receipt confirms inclusion while keeping the returning voter private under stated assumptions.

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

Repeating the comparison with [two signed withdrawals](#a-receipt-that-hides-later-activity) excludes every ballot. The repeated handle and credential still identify the returning voter’s first position. Yes and No are the fixture’s known inputs. The public tally establishes the combined result. If both alternative finals turned up for the same election, the agreement check would report a voting-history conflict.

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

### What happens when one person votes through two channels?

The [private channel checker](../SafeVote/Reconcile/ChannelInventory.lean) reads remote returns from the verified log. For mail, in-person, backup and provisional returns it requires a final inventory from each custodian. Each signs the entire ordered book, including superseded returns. A custodian who received nothing signs an empty book. The private checker takes each custodian’s key and final digest from an independent source. The signed digest covers the definition, election, district, style, contest width, remote checkpoint, priority policy, channel, returned ciphertexts and their admission fields. The provisional custodian also signs the reviewers’ decisions.

Lean joins the five books in fixed channel order and runs the [selection rule](../SafeVote/Reconcile/Selection.lean) once. The highest-priority eligible channel wins for each person. Within that channel the newer grant wins, followed by the higher serial. A provisional return needs the agreement of both reviewers to count. An [independent fixture generator](../tests/generate-channel-inventories.ts) signs four books and predicts the winner for each of seven cases. Every channel wins once. Two further cases use empty books or rejected provisional ballots. The [compiled tests](../tests/WitnessedSelection.lean) change or omit losing returns, add or duplicate rows, mix signing keys and change the priority order or review verdicts. Run `make signed-ballot-test drivers=WitnessedSelection`.

These books and their digests stay private. A custodian’s signature attests to the submitted inventory. Completeness at the point of collection depends on the independent custodian keeping an accurate final book. Nonremote fixtures supply synthetic ciphertexts. A real paper channel would need independently verified conversion and custody before its ballots could enter this relation. The [public proof experiment](#public-verification-of-a-private-selection) covers remote ballots in a two-voter election. The [five-channel replay](#public-verification-across-five-channels) covers all seven signed examples. The public Format 2 tally continues to use its own signed remote record.

### Who confirms which voter and grant each return belongs to?

The private checker receives three independently retained final digests and public keys. The registrar signs the ordered roll of eligible and withdrawn voters, their district and their ballot style. The credential issuer signs each token’s voter, channel and interval of validity. The receipt custodian signs each admission’s tracker, voter, channel, credential and time of receipt. Each signs the same election, closing checkpoint, voting window, priority order and reviewer list under a distinct role. These keys are also distinct from the four channel custodian keys.

[Lean checks all three signatures](../SafeVote/Reconcile/PrivateEvidence.lean) against the pinned digests and the actual inputs to selection. For every return, including a losing one, the voter must appear as eligible in the signed roll and the credential must cover the witnessed time in that channel. Overlapping grants for the same voter and channel fail the selection rule even when the issuer signed them.

The [independent fixture generator](../tests/generate-private-evidence.ts) signs private records for the five-channel rehearsal. The [compiled test](../tests/WitnessedSelection.lean) exchanges two remote credentials’ grant intervals and receipt times. Both ballot signatures remain valid and the earlier ciphertext becomes the winner when those private inputs are taken on trust. The pinned grants reject that substitution. Even when the test supplies an authentic alternate grant book, the original receipt times still reject it. The test also substitutes the same voter identity throughout the private records and changes a receipt time within its valid interval.

The experiment uses synthetic voter handles and separately supplied source keys and final digests. Its assurance depends on the custodians’ enrollment records, clocks and closing procedures. Choosing the actual authorities and securing their keys belong to a deployment. The private books contain voter-to-ballot links and stay with the private checker. The [worked public proof](#public-verification-of-a-private-selection) uses a fixed roll and grant schedule.

Next compare candidate proof systems on proof size, verifier memory, trusted setup, proving time, threshold operation and the information revealed to each participant. No proof system or corruption threshold for private selection has been chosen. A single prover seeing all person-to-return links is a privacy risk even with a zero-knowledge public transcript. Evaluate distributed proving and the effects of retained enrollment logs, traffic timing, rare ballot styles and small groups.

Repeat the [two-history test](#what-the-current-public-record-reveals) for each proposed public transcript. Reject a proposal if an earlier receipt and public data alone reveal a replacement. Distinguish hiding a public revision link from coercion resistance. The Format 2 rehearsal uses public test coefficients and offers no ballot secrecy. A ledger commitment cannot repair that trust boundary.

## Public verification of a private selection

Two people return three encrypted ballots. One person replaced an earlier ballot. The public checker can verify that both votes contribute to the encrypted count without receiving a list of which rows counted. Try the [saved example](../tests/fixtures/private-selection/) with just Lean and the three public files.

```sh
lake build test-hidden-selection
d=tests/fixtures/private-selection
cat "$d/pins.bin" "$d/signatures.bin" "$d/packet.bin" | .lake/build/bin/test-hidden-selection --verify
```

The expected answer is `ok`. Run `make hidden-selection-test` to check the saved example, generate another election with fresh randomness and repeat the refusal tests on both. The [test harness](../tests/test_hidden_selection.ts) runs the public checker in a separate process. To save public evidence for another run, pass a new directory to `node tests/test_hidden_selection.ts --evidence build/example-close` after building the driver.

### What the witnesses sign

The [fixed election](../SafeVote/Reconcile/HiddenSchedule.lean) has one district, one style, one two-column contest and automatic acceptance. Each voter has two successive remote grants. The old grant lasts from 100 to just before 140. Its return arrives at 139 with serial 4,294,967,295. The new grant runs from 140 to just before 200. Its return arrives at 140 with serial 1. The newer grant wins even though its serial is smaller.

The private assignment associates each encrypted row with one of four grants. The three rows use distinct grants. Witness order is independent of receipt time. There are 24 possible assignments in lexicographic order over A-old, A-new, B-old and B-new. The registrar encrypts the zero-based assignment index under a separate registry key. The tally uses a different key.

Before producing a tally, the rehearsal makes a complete inventory. It pins the SHA-256 of the UTF-8 string `SafeVote/PRIV-04/v1/two-voter-remote-close` followed by the exact [inventory bytes](../SafeVote/Reconcile/HiddenTypes.lean). This domain fixes the rules and enumeration above. The registrar attests to the assignment and the witness attests to the ordered inventory. Each signs a distinct [role prefix](../SafeVote/Reconcile/HiddenVerify.lean) followed by the same digest. The saved digest is `597d3ba658cde81db3aca1b04289f9959939c3bea0e82504410acbb262a6f382`.

| File | Bytes | Public contents in order |
| --- | ---: | --- |
| [pins.bin](../tests/fixtures/private-selection/pins.bin) | 1,152 | Election identifier, registry and tally keys, registrar and witness Ed25519 public keys, inventory digest |
| [signatures.bin](../tests/fixtures/private-selection/signatures.bin) | 128 | Registrar and witness signatures |
| [packet.bin](../tests/fixtures/private-selection/packet.bin) | 13,348 | Inventory (8,228), two encrypted totals (2,048), proof (3,072) |

The inventory contains the election identifier, both encryption keys, the encrypted assignment, the row count and the three ordered encrypted rows. The [codec](../SafeVote/Reconcile/HiddenCodec.lean) uses 32-byte identifiers and scalars, 512-byte group elements, two group elements per ciphertext and one four-byte row count. Integers are big-endian. Every proof has 24 branches with one challenge and three responses each. The public layout has no field for a grant, identity, tracker, private receipt time, winning row, individual disposition or selected branch.

### What the verifier checks

1. Check exact framing, the separately obtained election and key pins, the complete inventory digest, distinct signing keys and both signatures. The verifier checks the inventory before it reads any tally proof as evidence.
2. Check the two-column shape, group membership and nonce reuse controls. Run the existing [Lean selection rule](../SafeVote/Reconcile/Selection.lean) for each possible assignment. Multiply the two winning rows column by column.
3. For each possible assignment, [derive three equations](../SafeVote/Reconcile/HiddenStatement.lean). The first checks the encrypted index against that assignment. The others check that each published column divided by its candidate product encrypts zero. Fresh randomness on each column prevents a direct comparison against the three possible pairs of rows.
4. Verify one [disjunction proof](../SafeVote/Reconcile/HiddenOr.lean). For each equation with public values `(a,b)`, key `K`, challenge `c` and response `v`, reconstruct `(g^v a^c, K^v b^c)`. All three equations in a branch share the challenge. The sum of the branch challenges modulo the group order must match the domain-separated hash of the context, every ordered statement and the reconstructed commitments. This ties the assignment and both tally columns to the same branch.

The construction uses [Cramer, Damgård and Schoenmakers’ proof of partial knowledge](https://people.csail.mit.edu/rivest/voting/papers/CramerDamgardSchoenmakers-ProofsOfPartialKnowledge.pdf) and disjunctive Chaum–Pedersen equations of the kind used in [ElectionGuard](https://eprint.iacr.org/2024/955.pdf). The assignment relation, transcript and packet here are specific to this experiment.

### What passed

At `0f8e0483`, both the retained and fresh elections produced these results.

| Case | Expected and observed | Deciding check |
| --- | --- | --- |
| Complete signed inventory and encrypted tally | `ok` | Both signatures and all proof equations |
| Omit each of the three rows separately, correcting the length and keeping the tally and proof identical | `private.inventory` in all three runs | The signed digest includes even the superseded row |
| Add one mark to the first encrypted sum, preserving the second sum, both signatures and the proof | `private.proof` | The altered column changes the statement |
| Change either signature | `private.signature` | The corresponding role signature |
| Change a proof response or use a noncanonical challenge | `private.proof` | Transcript or scalar range |
| Truncate or append a byte | `private.encoding` | Exact frame size |

The [schedule tests](../tests/HiddenSchedules.lean) check all 24 assignments and reject all 40 three-slot sequences with a repeated grant. Every row wins in 16 assignments and loses in eight. The [proof tests](../tests/HiddenOr.lean) check a separately calculated transcript digest, wrong witnesses, altered branch ordering and reused blinders. [Lean’s acceptance theorem](../SafeVote/Reconcile/HiddenVerify.lean) shows which checks a successful run completed. [The algebraic theorem](../SafeVote/Reconcile/HiddenRelation.lean) assumes witnesses to the three equations and derives the encrypted index and both rerandomized products.

### Privacy and trust boundaries

The public sizes reveal that exactly one person replaced a ballot. The proof aims to hide which person and which two rows belong together. This depends on the decisional Diffie–Hellman assumption, fresh independent randomness, secret key custody, authentic signatures, the digest binding its inputs and Fiat–Shamir soundness in the random-oracle model. The Lean theorems do not establish witness extraction, computational privacy or side-channel resistance. The test uses one machine to simulate both authorities. A real observer would need independently retained pins and separate custody.

The example starts with prevalidated encrypted ballots. The registrar is responsible for associating actual admissions with grants and the witness for completeness at collection. The public verifier checks the encrypted aggregate against that signed commitment. The experiment stops before decryption. Enumerating assignments is practical only at this size. The production Format 2 record still exposes the links described [above](#the-privacy-conflict). The [receipt experiment](#a-receipt-that-hides-later-activity) uses a different public record.

## Public verification across five channels

Suppose a voter returns two mail ballots. Even if another channel takes priority, dropping the older mail ballot changes the signed history. In all seven [worked elections](#what-happens-when-one-person-votes-through-two-channels), the public verifier accepted the expected encrypted count and refused a history missing that ballot.

To replay the [seven saved examples](../tests/fixtures/channel-public), run

```sh
lake build test-channel-proof
node tests/replay_channel_proof.ts
```

The [replay script](../tests/replay_channel_proof.ts) checks the digest of the complete set. It starts a verifier in an empty directory for each example. Each 75,624-byte file packages the public priority, two pinned digests and eight trusted keys with the signatures and proof packet. The test fixes those trust inputs in the repository. An observer checking a live election would need to obtain them independently.

Run `make channel-proof-test` to repeat the private preparation, generate fresh proofs and check every refusal. The [private comparison](../tests/ChannelPrepare.lean) removes the outer encryption and matches all four coordinates of the two original encrypted columns against the expected return. The public verifier reports only whether the proof checks out.

| First channel in the priority order | Provisional review | Expected and observed contribution | Public result |
| --- | --- | --- | --- |
| Remote | Approved | Newer remote ballot | `ok` |
| Mail | Approved | Second mail ballot | `ok` |
| In person | Approved | In-person ballot | `ok` |
| Backup | Approved | Backup ballot | `ok` |
| Provisional | Approved | Provisional ballot | `ok` |
| Provisional | Backup and provisional books empty | Newer remote ballot | `ok` |
| Provisional | Rejected | Newer remote ballot | `ok` |

The [signed inputs](../tests/ChannelCases.lean) include the verified remote record, four channel inventories and three authority books covering the roll, grants and receipt times. The private checker authenticates each of the three scenarios for every priority order. Eight custodians sign the rule catalogue and the closing commitments before the prover produces the totals. The [public verifier](../SafeVote/Reconcile/ChannelVerify.lean) derives 21 alternatives from the three scenarios and seven possible starting positions. A single proof binds all eight source commitments and four total coordinates to the same alternative.

### Which changes did the verifier refuse?

The [private controls](../tests/ChannelFaults.lean) reproduce the accepted source bytes first. In memory only, the test holds the encryption randomness fixed and checks exactly which commitments changed. The [public controls](../tests/test_channel_proof.ts) keep the original pins and signatures. At `bcf57d2b`, each row below gave the stated result in all seven elections.

| Change | Changed commitments or output | Private result | Public result |
| --- | --- | --- | --- |
| Omit the older mail ballot, preserving the winner | Mail and receipts | `unwitnessed-receipts` | `private.inventory` |
| Shorten the first remote grant by one time unit | Grants | `unwitnessed-grants` | `private.inventory` |
| Reverse one review or add a ruling to the empty book | Provisional | `unwitnessed-channel` | `private.inventory` |
| Change one group element in the first encrypted column | Total only | Inputs unchanged | `private.proof` |

In the remote-first case, signing the altered grant commitments again and retaining the old proof gave `private.proof`. Changing the rule pin gave `private.rules`, changing the close pin gave `private.inventory`, changing a signature gave `private.signature` and truncating the packet gave `private.encoding`.

### What can a reader infer?

The packet contains seven encrypted positions, including padding for empty books. A private cyclic shift hides where the sequence starts. The [position test](../tests/ChannelPositions.lean) checks all 105 combinations. At each priority, each position wins in three alternatives, loses in sixteen and holds padding in two. The packet carries no voter identifier, tracker, grant handle, ruling or per-position verdict.

The example represents one voter. Knowing that fact links all actual returns to one person. The public priority can determine which channel wins. A cyclic shift preserves relative order, so identifying one position by other means could locate the others. The [paired receipt result](#a-receipt-that-hides-later-activity) applies only to its own two-voter profile.

The public check relies on custodians compiling the signed private inputs faithfully and protecting the outer key. One test process simulates the custodians. The [cryptographic assumptions above](#privacy-and-trust-boundaries) also apply here. The nonremote ciphertexts are synthetic. The experiment ends at the encrypted aggregate, before decryption or any conversion of paper ballots. It runs separately from the Format 2 tally.

## A receipt that hides later activity

Imagine showing someone a receipt for your first ballot. They can check that the election recorded it. Can they also tell whether you went back and changed your vote?

In the [ordinary record](#can-the-same-receipt-reveal-who-voted-again) they can. In this two-voter experiment, every observation they could make from the public evidence has exactly the same probability whichever voter returned. That remains true when they also have A’s first receipt. The [Lean theorem](../SafeVote/Reconcile/ReceiptEquality.lean) covers the bytes of the new record. The public pages and existing Format 2 receipts still use the ordinary record.

### Reproduce the comparison

Run `make private-receipt-test` to repeat the [eight public checks](../tests/test_private_receipt.ts) at `6f008c90`. The [fixture](../tests/privacy-worlds.ts) admits Yes at positions 7 and 8 and No at position 9. The first two submissions stay byte-for-byte identical. A uses the original credential to vote again in one history. B does the same in the other. In a second canvass the office signs a withdrawal for each voter. Each pair of ordinary finals shares checkpoint sizes and times. The count and withdrawal cases close at sizes 13 and 15 respectively. The [private reader](../tests/ReceiptWorlds.lean) verifies each signed Format 2 final, including the dispositions and contest result, before preparing the new public evidence.

| Returning voter | Which positions counted privately | Public verifier | With A’s first receipt |
| --- | --- | --- | --- |
| A | 8 and 9 | 2 ballots, 1 Yes, 1 No | Same result, receipt included |
| B | 7 and 9 | 2 ballots, 1 Yes, 1 No | Same result, receipt included |
| A | None | 0 ballots, 0 Yes, 0 No | Same result, receipt included |
| B | None | 0 ballots, 0 Yes, 0 No | Same result, receipt included |

The [ordinary control](../tests/test_receipt_privacy.ts) checks the reused handle and credential, trackers, positions, revisions, counted status and signed times. Those records remain private inputs in the experiment. Publishing an ordinary final next to its experimental record would disclose the answer. The registrar’s mapping from a handle to a person stays separate.

### What reaches the observer

The [public verifier](../SafeVote/Reconcile/ReceiptPacket.lean) receives the definition and election pins, two trusted Ed25519 public keys, a 4,292-byte packet and ten checkpoint signatures. An earlier receipt adds one 32-byte tracker. Anyone can recompute it from the pins, position 7 and the first pair of commitments. Knowing that A holds it identifies the initial position. It supplies no later tracker or count status.

Each admission contributes two commitments, one to a digest of the signed submission and one to the Yes mark. Two more commit to the digest of the private final and to which credential returned. A public flag identifies the canvass result. The packet ends with a 192-byte proof. Its two alternatives cover A returning and B returning. Each alternative checks the return bit and the sum of the marks on the surviving rows together. When both voters are excluded, the checker uses the empty product.

At each [checkpoint](../SafeVote/Reconcile/ReceiptCheckpoints.lean) the intake service and witness sign the public prefix, election pins, checkpoint number, role and time. The first three checkpoints cover one, two and three admissions. The next covers the entire inventory and ruling. The last includes the proof. For checkpoint number `s` in 8, 9, 10, 12 and 13 the experimental intake time is `1800000000 + s` and the witness time is one second later. The first two checkpoints and A’s tracker are identical across all four runs. The later bytes vary with fresh randomness.

### Why the distributions agree

The [commitments](../SafeVote/Reconcile/ReceiptMask.lean) use the form `g^r h^m`, following [Pedersen](https://www.cs.cornell.edu/courses/cs754/2001fa/129.PDF). Assume the [second base](../SafeVote/Reconcile/ReceiptBase.lean) is a power of the generator, say `h = g^k`. For any two messages, adding `k × (old − new)` to the mask modulo the group order preserves the commitment. Subtracting the same quantity reverses the change. This is a mathematical correspondence. The software never computes that logarithm.

The correspondence fixes the first two admissions. It changes the masks for the final submission digest, private record digest and returning credential. The other five masks stay put. For the resulting identical public commitments, the [two-branch proof](../SafeVote/Reconcile/ReceiptSchnorr.lean) admits a reversible change of its five random scalars that leaves the entire proof identical. The construction uses [proofs of partial knowledge](https://eprint.iacr.org/2020/753.pdf).

[`equal_views`](../SafeVote/Reconcile/ReceiptEquality.lean) combines the two correspondences for every tuple of thirteen scalars, every fixed signing function and both observer views. Assume independent uniform draws from the whole field, including zero and repeats. Every tuple has the same probability and exactly one partner. Summing over the tuples producing any observed bytes gives equal probabilities in the two worlds. This includes observing all five signed prefixes and conditioning on a particular earlier receipt. It requires no bound on the observer’s computation.

### Which changes did the test catch?

At `6f008c90`, substituting either ordinary count for its withdrawal record stopped private preparation with `private.disposition`. All four public records rejected a changed earlier tracker with `private.receipt`. Corrupting each of the ten signatures separately, swapping the first two genuine signatures or changing either election pin gave `private.signature`. Changing the proof response or switching the canvass flag in either direction gave `private.proof` even after signing the changed packet again. A truncated record or missing tracker in receipt mode gave `private.encoding`.

### What the proof assumes about the election

The same two people participate, at the same public times, in a single binary contest with the same totals in each comparison. The source checker and signers must faithfully associate the committed marks and return bit with the authenticated private ballots. The experiment uses the known fixture choices. The public proof alone cannot establish that private association. Binding also depends on the difficulty of finding the second base’s logarithm. Privacy of the packet does not cover disclosure of private openings, screen observation, traffic timing or malicious signers.
