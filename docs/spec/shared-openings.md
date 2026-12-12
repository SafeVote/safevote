# Checking guardian shares when discrete logarithms are easy

For one fixed list of counted ballots, can a voter give the guardians shares of two votes in a one-vote contest? Can a guardian report a different sum? The [Lean checker](../../SafeVote/Shared/Check.lean) answers both questions under an explicit honesty threshold. In the [test election](../../tests/SharedCheck.lean), three ballots produce one vote for each option and one abstention. The checker refuses an overvote, a pair of invalid marks that still add to one and a changed count.

This is the research model for [SECRECY-04](../open-work.md#secrecy-04). The running integer profile still uses [encrypted sums](10-tally.md). The model builds on [multi-authority sharing](https://ir.cwi.nl/pub/1953). The additional tests below are SafeVote proposals.

## Fix the inputs before requesting sums

The election supplies a prime modulus `q`, a threshold `k ≥ 2`, distinct nonzero guardian indices below `q`, the ordered options and a selection limit `L`. Close fixes a duplicate-free list of counted ballot IDs per contest and reporting group. Every guardian uses that list once. Each ID must identify the same signed attempt for everyone. Selection, identity checks, receipt inclusion and enforcement of a single witnessed close are prerequisites.

There must be at least `2k − 1` **honest respondents** in the checked roster, including the same indices for all tests and the count. With a threshold of three, five honest respondents are required. Seven respondents can include two dishonest ones. A malicious respondent can prevent acceptance. The verifier checks the number of distinct responses. It cannot observe honesty.

The voter may know all discrete logarithms, choose arbitrary shares, and collude with the other respondents. The proof requires authenticated immutable inputs, exact matching of statements to their election, and honest guardians using the actual delivered shares consistently. Authentication and hash binding must survive the assumed group break. In particular, a group signature whose security depends solely on the broken assumption cannot supply that authentication.

## What the guardians publish

Work modulo `q`. The device shares each mark as the constant of a fresh polynomial of degree below `k`. It adds `L` binary slack positions, one for each possible unused selection. An abstention fills every slack position. A guardian with index `i` receives one evaluation `sᵢ` per position. Voters need not follow this recipe for the soundness proof to apply.

This model assumes a trusted, independent preprocessing service distributes **evaluations** of fresh mask polynomials privately and consistently to the guardians. Each mask is scoped to the election, close or attempt, contest, ballot, position where applicable and purpose. The service must keep coefficients secret, authenticate the shares, prevent reuse and erase retained copies. For privacy, sample each free coefficient independently and uniformly, including the constant of the first mask. A public seed, a voter-selected mask or independent random numbers at each guardian cannot provide this service. A retry repeats the same signed response to the identical request. No second set or new query uses those masks.

Each authenticated response supplies the following evaluations. A publisher can interpolate candidate polynomials from the responses. The public checker evaluates each supplied polynomial at **every** listed guardian index and requires exact agreement.

| Row | Guardian contribution | Required public polynomial |
| --- | --- | --- |
| Masked share, for every ballot and position | `sᵢ + M(i)` | Degree below `k`. The independent mask `M` also has degree below `k`. |
| Bit test, same position | `sᵢ(sᵢ − 1) + Z(i)` | Degree at most `2k − 2`, constant zero. The fresh mask `Z` has the same bounds and zero constant. |
| Limit, per ballot | Sum of its marks and slack shares plus `U(i)` | Degree below `k`, constant `L`. The fresh mask `U` has degree below `k` and zero constant. |
| Tally, per ordinary option | Sum of that option's shares over the fixed list | Degree below `k`. The constant is the published total. |

The checker rejects duplicate ballot IDs and overlapping or repeated option and slack indices. Both turnout and the number of positions including slack must be strictly below `q`. These bounds prevent a field sum from wrapping before comparison with an ordinary count.

### Why the count follows

1. Subtract the private mask polynomial from the published masked polynomial to obtain `f(X)`. On honest indices the result agrees with the received shares. [`share_sound`](../../SafeVote/Shared/Sound.lean) identifies its constant by interpolation from just those shares.
2. The polynomial `f(X) · (f(X) − 1)` has degree at most `2k − 2`. The [polynomial lemmas](../../SafeVote/Shared/Polynomial.lean) and [bit check](../../SafeVote/Shared/Bit.lean) reconstruct the product's constant from the honest evaluations. It is zero. Over the prime field this forces a zero or one for each position. Checking each position separately prevents cancellation between invalid marks.
3. [`budget_eq`](../../SafeVote/Shared/Sound.lean) removes the zero-constant limit mask and reconstructs the sum. [`limit_sound`](../../SafeVote/Shared/Bounds.lean) turns that equality into the ordinary upper bound on marks.
4. [`aggregate_sound`](../../SafeVote/Shared/Aggregate.lean) commutes interpolation with summation over the fixed list. [`check_sound`](../../SafeVote/Shared/Sound.lean) therefore gives exact integer totals for the recovered legal vectors. [`prepared_total`](../../SafeVote/Shared/Sound.lean) gives the sum of the original constants when the corresponding polynomial evaluations reached the honest guardians.
5. For two accepted publications with the same counted set, [`accepted_totals_unique`](../../SafeVote/Shared/Unique.lean) needs only `k` common distinct indices with matching aggregate responses per option. This overlap matters if the respondent list changes.

The proof assumes the inverse differences used in interpolation satisfy their multiplicative equations. It requires neither a binding group commitment nor a restriction on the voter's computation. A dishonest voter can choose any legal vector. If the device sends different shares from the ones the voter expected, the result binds to the delivered shares. A public commitment with multiple possible openings cannot establish voter intent.

## Replaying a disputed envelope

The [complaint checker](../../SafeVote/Shared/Complaint.lean) gives each allowed **attempt** one dedicated pair of recipient keys at each guardian. An identical retry uses the same envelope. A replacement or fresh seal consumes another slot and fresh sharing randomness. Never disclose a parent key. A disclosed slot exposes everything encrypted to it.

1. Require one immutable statement per used slot and a complete key list covering all attempts. Independently pin the registrar, voter and guardian verification keys, the election and individual roll-entry digests, attempt and guardian indices, signed roster digest and signed statement digest. The roster binds the two public keys and domain-separated digests of the full private seeds. The sender binds the slot, envelope digest and original share statement. The guardian signs the complaint against that statement.
2. Check all three signatures, both pins, the unique slot and isolation of both keys from every other roster entry. Verify the archived envelope against its digest. Regenerate both keys and verify the two full seed commitments. The rejection secret is part of the [64-byte ML-KEM seed](https://csrc.nist.gov/Projects/Post-Quantum-Cryptography/faqs). A public key alone does not bind every input to decapsulation.
3. Run deterministic decapsulation and the classical shared-secret calculation, then authenticated opening bound to this context. Preserve ML-KEM implicit rejection. An auditor obtains the same bytes or the same opening failure. Apply the same share predicate against the signed share statement.

| Verdict | Meaning |
| --- | --- |
| `unauthenticated` | The evidence failed a prerequisite. It cannot establish fault. |
| `openingFailed` | The identified envelope could not be opened. |
| `badShare` | The authenticated plaintext fails the share predicate. |
| `falseComplaint` | The recipient's own verification procedure accepts the share. |

[`matches_opening` and `matches_recipient`](../../SafeVote/Shared/Complaint.lean) assume the enrolled seeds reproduce the pinned slot and the archived envelope has the signed digest. They require second-preimage resistance at the actual two seed commitments and archive digest. The host must enforce canonical framing, valid key material and point checks, and bind both shared secrets and the signed context into authenticated decryption. The functions for key generation, signatures, decapsulation, ECDH, authenticated opening and share validity are parameters. The [tests](../../tests/SharedComplaint.lean) use deterministic test functions. A verdict establishes reproducibility under those functions. Delivery, deliberate misbehavior, eligibility to exclude a ballot and the correctness of cryptographic implementations are separate questions.

### Cost and exposure

With `n` guardians and `A` authorized attempts across all voters, provision `A` hybrid recipients per guardian and `nA` overall. Each uses two component key pairs. With `V` voters and `r` attempts each, that is `2Vr` component pairs per guardian and `2nVr` overall. [`key_counts` and `component_counts`](../../SafeVote/Shared/Complaint.lean) cover these counts.

The example reserves 1,568 bytes for an [ML-KEM-1024 public key](https://nvlpubs.nist.gov/nistpubs/fips/NIST.FIPS.203.pdf#page=48), 49 for a compressed P-384 key and 64 for two SHA-256 commitments. Five guardians and 50,000 single attempts require 250,000 recipient slots and 420,250,000 bytes before identities, framing and signatures. A complaint discloses 64 and 48 bytes of private seed material for its slot.

Check the disclosure budget **before** publication. If `c` distinct guardian indices already have exposed shares, at most `k − 1 − c` additional distinct indices may be disclosed for that sharing while staying below threshold. Exposure includes private compromise and retained copies. A malicious holder can disregard policy. Neither a later refusal nor removal from a publication service makes disclosed data secret again.

## What remains outside the proof

All-zero masks can satisfy the arithmetic checks and expose votes. Privacy depends on mask generation, the higher coefficients of the published tally polynomials, guardian custody, the disclosure budget, and protection against learning individual contributions by comparing overlapping counts. No privacy theorem or deployment approval follows here. [SECRECY-02](../open-work.md#secrecy-02) covers the prototype choice and custody rules, [SECRECY-03](../open-work.md#secrecy-03) the hybrid implementation and device trials, and [SECRECY-05](../open-work.md#secrecy-05) independent review.

Run `make shared-opening-test` for both example sets, `make proofs` for fresh Lean replay and `make independent-kernel` for the second checker.
