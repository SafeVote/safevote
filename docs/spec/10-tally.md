# 10. Tally paths

Each contest declares `tally: "sum"` or `tally: "open"` (C1). Both read exactly
the counted set ([chapter 8](08-lifecycle.md)).

## 10.1 The sum path (in full)

As in `sv-box-1`, generalised to k of n and to selection limits.

1. **Aggregate.** For each column j of the contest, multiply the ciphertexts of
   all counted ballots of the styles that contain the contest:
   `(A_j, B_j) = (∏ α, ∏ β)`. The empty product is `(1, 1)`.
2. **Partial decryption.** Each guardian i in a quorum of k releases, per column,
   a factor `F = A_j^{shareᵢ}` and a Chaum–Pedersen proof of equal logs for
   `(g, Yᵢ)` and `(A_j, F)`, under the `share` hash input (§3.3), bound to
   `canvassRoot`. The verifier recomputes `g^v Yᵢ^c` and `A_j^v F^c`.
3. **Combine and read.** With Lagrange weights for the quorum, for each count n
   require `B_j = g^n · ∏ᵢ Fᵢ^{weightᵢ}` and `0 ≤ n ≤ turnout`. The counts of a
   contest satisfy `Σ_j n_j ≤ L × (counted ballots of styles with the contest)`;
   for a vote-for-one contest with a `blank` option the sum equals that count.
   `recount_sound` carries this: each total is the number of counted ballots
   that encrypt one in that column. No individual ballot is decrypted.

The result is a `count-row` with `path: "sum"`, the totals, the per-guardian
factors and proofs, and the canvass signatures.

## 10.2 The open path

For `tally: "open"`, the counted ballots of the contest are shuffled and then
each is decrypted (C2). Rows, in order:

- `mix-row` per stage: `[contestId, stage, inputDigest, output, proof]`. Stage 0
  takes the counted set; each later stage takes the previous stage's output.
  `output` is the re-encrypted, permuted ciphertexts in chunks. `proof` is the
  proof of shuffle.
- `open-row` per guardian: the factors and share proofs over the final stage's
  ciphertexts (the same share proof as the sum path).
- `ballots-row`: the decoded marks per position, with `auditId =
  hash(final-ciphertext-row)`, and any opened write-in text.
- `count-row` with `path: "open"`: the result and, for a ranked contest, the
  round-by-round certificate.

**Checks.** Stage 0's input MUST be exactly the counted set that
`counted_selected` characterises (`inputDigest` equals the digest of that set).
Each `mix-row.proof` must verify against the stage input and output. The final
output is decrypted by the `open-row` factors, which `partialProof` checks.
Commitment generators come from the context hash through the suite's
`h2g`. Rows are whole ballots where paper is needed (§10.4), or per contest with
independent permutations, as the policy's `minimumGroupSize` and the anonymity
set allow.

PENDING(shuffle-algorithm): the `mix-row.proof` structure, its statement and its
field order in [§3.3](03-context-hashing.md#33-per-proof-hash-inputs) are fixed
by the prototype comparing Terelius–Wikström and Bayer–Groth. The row framing
above does not depend on the choice; only `shuffle-proof` (a blob today) and the
`mix` hash input are pending.

**Cost** *(estimate)*: a published count gives about 9N exponentiations to
verify a shuffle of N single ciphertexts; our derivation for rows of w
ciphertexts is about (5 + 4w)N. The work splits by stage and chunk, so it
streams.

**Lean target**: `open_sound` in the style of `recount_sound` — if the shuffle
and share proof statements hold, the multiset of opened ballots equals the
multiset of counted plaintexts — then special soundness of the shuffle proof,
ported from the Coq developments.

## 10.3 Cross-check between the paths (C6)

When a vote-for-N contest is on the open path, the verifier also computes its
homomorphic totals (sum path) and requires that the number of opened ballots
marking each option equals the homomorphic total. The homomorphic total rests on
`recount_sound`, which is machine-checked today, so such a contest's totals do
not depend on the shuffle verifier; only the grouping of marks into whole
ballots does. The open path may therefore be used before its own soundness proof
is complete. For a ranked contest the same check gives the sum of ranks per
candidate.

## 10.4 Cast vote records and paper remake (C3)

From the `ballots-row` rows the engine exports:

1. a **cast vote record** report (NIST SP 1500-103), signed, with
   `BallotAuditId` set to `auditId`;
2. a **print file** filling the jurisdiction's own ballot layout per style, with
   the audit id printed outside the voting area (selections in human-readable
   form; a barcode may carry the audit id, per draft VVSG 2.1);
3. after the county scans these with its other absentee ballots, a **comparison**
   of the scanner's records with the opened ballots, one for one by audit id.

Only a signed file and paper cross the certified system's boundary, so VVSG
14.2-E is respected; the electronic record shows the paper is right (every
remade ballot matches an opened ballot, and the opened ballots are the counted
ballots). The audit id plays the part of the duplication serial number (confirm
per state). How a state classifies the arrangement is for that state to say.

## 10.5 Subtotals and privacy (C5)

Sum-path totals are produced per reporting unit and per ballot category by
aggregating each group's ballots separately; unit and category come from the
roll leaf. `policy.minimumGroupSize` merges a unit into its parent, or suppresses
it, when too few ballots would expose votes; the export marks a suppressed unit
(`IsSuppressedForPrivacy`). Exports in the NIST formats let ballot-polling and
ballot-comparison audits (including ONEAudit over homomorphic subtotals) treat
remote ballots with no special handling.
