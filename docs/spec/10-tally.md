# 10. Tally paths

Each contest declares `tally: "sum"` or `tally: "open"`. Both read exactly
the counted set ([chapter 8](08-lifecycle.md)), and every tally row follows the
close of canvass. In this chapter the **ballots of a contest** are the counted
ballots whose part for the contest counts
([§4.9](04-definition-policy.md)) — in a record without definition amendments,
the counted ballots whose style contains the contest — and the **cell** of a
ballot is the pair `[unitId, category]` of its handle's roll leaf.

**Running test profile.** The verifier checks integer sum tallies in
[SVT1](tally-wire.md) and, after rule changes, [SVX1](amended-tally-wire.md).
A separate [Lean entry point](#combined-integer-preview) checks unamended binary elections with open contests and the mandatory sum cross-check. The standard clients and rehearsal use the sum profile.

## 10.1 The sum path (in full)

The sum path supports k of n guardians, selection limits and subtotals.
For each contest on the sum path — and, as the cross-check of §10.3, for each
contest on the open path — the canvass quorum signs one row:

```
count-row = [contestId, "sum", groups, fingerprints, signatures]
group     = [cells, ballots, totals, shares]
```

`fingerprints` is as in a close ([§8.1](08-lifecycle.md)), over the entries
before the row.

1. **Groups.** A tally group is a set of cells, and the contest is counted
   once per group. Every cell that holds at least one ballot of the contest
   MUST be in exactly one group, and a group lists no other cell. Cells are
   listed in the definition's unit order and, within a unit, in bytewise order
   of the category; groups in the order of their first cell. `ballots` MUST be
   the number of the contest's ballots in the group's cells. Each group MUST
   hold at least `policy.minimumGroupSize` ballots, unless it is the only
   group of the row. A contest without any ballot has a row without groups
   (`tally.group`).
2. **Aggregate.** For each group and each column j, multiply the ciphertexts of
   the group's ballots: `(A_j, B_j) = (∏ α, ∏ β)`. The verifier computes the
   aggregate itself; it is not in the row.
3. **Partial decryption.** `shares` has exactly k entries `[i, factors]`, by
   ascending guardian index, each with one `[F, proof]` per column
   (`tally.quorum`). Guardian i's factor is `F = A_j^{sᵢ}`, and `proof = [c, v]`
   is a Chaum–Pedersen proof of equal logarithms for `(g, Yᵢ)` and `(A_j, F)`.
   The verifier recomputes `U = g^v · Yᵢ^c` and `V = A_j^v · F^c` and requires
   the `share` challenge of
   [§3.3](03-context-hashing.md#33-per-proof-hash-inputs) with
   `position = ["sum", contestId, group, j]`, where `group` is the index of the
   group in the row (`proof.share`).
4. **Combine and read.** `totals` is `[n_0, n_1, …]`, one count per column.
   With the Lagrange weights of the quorum Q,
   `wᵢ = ∏_{l ∈ Q, l ≠ i} l · (l − i)^{-1}` mod the group order, the verifier
   requires, for each column,

   ```
   B_j = g^{n_j} · ∏_{i ∈ Q} Fᵢ^{wᵢ}                                (tally.combine)
   ```

   and `n_j ≤ ballots × B`, where B is the column bound, and
   `Σ_j n_j ≤ ballots × L` where the contest carries a limit proof
   (`tally.range`).

Each total must equal the sum of the values the group's ballots encrypt in
that column. For an ordinary mark this is the number of ballots that mark
the option. In Lean, [`aggregate_lifted`](../../SafeVote/Format2/SumAggregate.lean)
relates individual openings to their product. Given an aggregate opening
below the group order and honest guardian factors for the sharing polynomial,
[`Checked.honest_total`](../../SafeVote/Format2/SumShares.lean) identifies the
reported value. No individual ballot is decrypted. Votes not used are
`ballots × L − Σ_j n_j` per group.

A record MUST hold exactly one `count-row` for each path a contest needs —
`sum` for every contest, and `open` as well for a contest on the open path —
and no other (`tally.rows`). A second grouping of the same contest would let
small groups be read by subtraction; the guardian tool refuses to serve one
([§9.4](09-guardians.md)).

## 10.2 The open path

For `tally: "open"`, the ballots of the contest are shuffled and then each is
decrypted.

**Mix units.** Every open-path contest names a mix group
([§4.2](04-definition-policy.md)). For a mix group and a counted ballot, take
the contests of the group for which the ballot's part counts, in the contest
order of the definition's last version. A **mix unit** is a mix group together
with one such non-empty list; its ballots are the counted ballots that give
that list, in log order.
All ballots of a unit have the same contests and so the same columns. A
definition that needs whole ballots, for paper (§10.4), puts every contest in
one mix group; a contest in a mix group of its own is shuffled independently of
every other contest, over all its voters.

**Short units.** The size of every unit is known from the counted set and the
styles before any guardian acts. Let m be `policy.minimumGroupSize`. A unit
with fewer than m ballots is short. If a group has a short unit and more than
one unit, its short units are joined into one **merged unit**; while that has
fewer than m ballots and another unit of the group remains, the smallest
remaining unit joins it (among equals, the one with the lowest `unit` digest).
The contests of a merged unit are all contests of the group. A ballot's row
carries, for a contest its style does not contain, the fixed ciphertext whose
two parts are the identity (`[1, 1]` on the integer suite) in every place of
that contest — the encryption of zero with nonce zero, which a shuffle
re-encrypts like any other. A group's only unit, and a
merged unit that has taken in every unit of its group, is opened even if it is
short: no larger set exists.

An opened row of a merged unit does not show which contests its ballot held: a
contest that reads all zero was absent or left blank. Totals are unaffected,
and the number of ballots that held each contest is known from the counted
set. Such a row cannot be remade as paper of one style; a jurisdiction that
needs paper for every ballot chooses its mix groups and its minimum so that no
unit is merged.

The digest `unit` of
[§3.6](03-context-hashing.md#36-derived-identifiers-and-commitments) names a
unit by its group, its contests and whether it is merged. A verifier forms the
units itself and refuses a record whose rows name any other (`tally.unit`).

**Rows.** The row of a ballot is the concatenation, over the unit's contests in
order, of the ciphertexts of the ballot's part: its columns in canonical order
where the contest is on the open path, then the ciphertexts of its `writeIn`
field where the contest has one ([§6.7](06-ballot.md)).

**Stages.** Each stage is a row signed by the guardian who mixed, with its
output in separate bodies:

```
mix-row   = [unit, stage, mixer, input, chunks, proof, signature]
mix-chunk = [+ [+ ciphertext]]              rows of the stage's output
```

Stages are numbered from 0. `input` of stage 0 is
`H("mix-input", H_K, unit, trackers)`, with `trackers` the trackers of the
unit's ballots in order; the tracker of a ballot fixes its row. `input` of a
later stage is the id of the stage before it. `chunks` lists the body digests
of the stage's `mix-chunk` bodies; the output is their rows in order, as many
rows as the input and as many ciphertexts in each row. `proof` is the proof
of shuffle, of the type the unit's contests declare (`shuffle`, below). A unit
MUST have at least k stages, and no guardian mixes two stages of one unit
(`tally.mixers`): with fewer than k guardians colluding, at least one stage's
permutation stays unknown to them.

The [integer attachment reader](../../SafeVote/Format2/MixRow.lean) accepts a pinned authority roster, election code, unit, counted trackers in order and row width. It authenticates each critical version-one log entry and signed body, checks the public projection, stage number and predecessor, and requires at least k distinct mixing guardians. It reads the output chunks in signed order, checking the digests, row count, width and both group elements of every ciphertext. The local reader bounds a complete unit’s attachments at 64 MiB and the roster at 64 guardians.

The [attachment controls](../../tests/OpenRow.lean) use opaque bytes to isolate signature and chunk checks. The [proof checks](../../tests/ShuffleTranscript.lean) also reconstruct the challenge on each signed output and require the next proof to use exactly those ciphertexts as input. The [combined verifier](../../SafeVote/Format2/OpenTally.lean) derives both the unit and the ordered inputs from the counted ballots before calling the stage verifier.

**Opening.** Exactly k guardians each sign one row per unit (`tally.quorum`):

```
open-row   = [unit, guardian, final, chunks, signature]
open-chunk = [+ [+ [F, proof]]]
```

`final` is the id of the unit's last stage. `chunks` lists one `open-chunk`
for each chunk of that stage, in order, and an `open-chunk` holds, row for row
and ciphertext for ciphertext, the guardian's factor and share proof. The
proof is the `share` proof of §10.1 with `position = ["open", unit, r, t]`: r
the index of the row in the final output, t the index of the ciphertext in
the row.

The [integer-suite text-slot check](../../SafeVote/Format2/OpenRow.lean) replays the signed ceremony against the test definition, roll head and election code. For exactly k distinct guardians, it verifies the critical version-one `open-row` under the one-based guardian’s row key, its entry ID, body digest, public fields, unit and final-stage ID. It reads every supplied factor chunk in the signed order and checks each chunk digest, row count and ciphertext count against the supplied final output. The requested slot’s share proofs use the absolute row number across chunks and absolute ciphertext positions. The existing [text opening](../../SafeVote/Format2/WriteInOpening.lean) combines the factors and decodes the slot. The signed row order across guardians is immaterial. [Independent signed vectors](../../tests/open-row-vectors.ts) · [Checks](../../tests/OpenRow.lean)

The [witnessed reader](../../SafeVote/Format2/WitnessedMix.lean) starts from an authenticated close of canvass. For one contiguous unit immediately after that close, it checks a new signed checkpoint over the original log, the mix entries in order and the guardian opening entries. The two lists of attachments together must fit 64 MiB. The reader takes the keys and canvass root from the closed audit and the selected ciphertexts from the last signed stage. The [combined test](../../tests/WitnessedMix.lean) changes guardian order with and without a new checkpoint, and checks that a newly witnessed reversal of the mix order still fails.

The signed text fixture appends a synthetic unit to a closed sum election. The [complete plaintext tests](../../tests/OpenPlaintext.lean) compare each reported mark and text slot with its opening and reject a mismatched factor in the last row. The [combined reader](#combined-integer-preview) derives both binary marks and open-mode write-ins from the signed ballots.

**Opened ballots.** A canvass key signs one row for each chunk of the last
stage:

```
ballots-row   = [unit, chunk, ballots, signature]
opened-ballot = [auditId, marks, writeIns]
```

`chunk` is the chunk's index and `ballots` has one `opened-ballot` for each of
its rows, in order. Each opened ballot has its own
`auditId = H("audit-id", H_K, unit, row)`, with `row` the array of that row's
ciphertexts in the last stage. `marks` has one list per contest of the unit:
the value of each column, or an empty list where the contest's columns are
not in the row. `writeIns` lists `[contest, slot, text]` for each write-in slot
whose text is not empty, by the contest's index in the unit and the slot's
index; `text` is absent where the slot's chunks do not decode to text.

For the ciphertext `(A, B)` at row r and index t the verifier computes
`M = B / ∏_{i ∈ Q} Fᵢ^{wᵢ}` and requires `M = g^x` for the stated value x: a
mark no greater than the column bound, or the chunk of the stated text
([§6.7](06-ballot.md)) (`tally.opened`); and it recomputes each `auditId`
(`tally.audit-id`).

**The count.** The canvass quorum signs, per open-path contest,

```
count-row = [contestId, "open", totals, writeIns, certificate, fingerprints, signatures]
```

`totals` has, per column, the sum of that column's marks over all opened
ballots of the units that hold the contest. `writeIns` lists `[text, votes]`
for each distinct text, in bytewise order: the sum of the marks of the slots
that hold it. `certificate` is present for a ranked contest and holds the
round-by-round count. The verifier recomputes all of it from the
`ballots-row` rows (`tally.totals`).

**Checks, in order.** The units are the ones the counted set gives. Stage 0
names the input the verifier computes (`tally.input`); each stage names the one
before it and its `proof` verifies against its input and output
(`proof.shuffle`). The share proofs of the `open-row` rows verify against the
last stage, the opened ballots match the decryption, and the count matches the
opened ballots.

**Shuffle types.** A contest with a mix group declares the type of its proof
of shuffle in `shuffle` ([§4.2](04-definition-policy.md)); the contests of one
group declare the same type.

| `shuffle` | status | an accepted proof rests on |
| --- | --- | --- |
| `tw-rows` | registered | the binding of commitments in the suite group, on generators that every verifier derives with `h2g`: discrete logarithms at the time of mixing; and the suite hash as a random oracle |
| `hash-only` | reserved | the suite hash alone; not specified |

`tw-rows` is the proof of shuffle of Terelius and Wikström ("Proofs of
Restricted Shuffles", AFRICACRYPT 2010), widened from single ciphertexts to
rows of ciphertexts under one permutation. A stage re-encrypts and permutes
the rows of its input. The mixer commits to the permutation with Pedersen
commitments on generators from `h2g` ([§1.6](01-notation-suites.md)), between
which nobody knows a discrete logarithm, and proves without revealing the
permutation that its output is its input under the committed permutation. A
verifier derives the generators itself and never takes them from a mixer. A
mixer that can find such a logarithm while it mixes can prove a shuffle it
did not perform; what follows from that is in
[§13.5](13-trust.md#135-what-a-proof-of-shuffle-rests-on). `hash-only` is
reserved for a proof whose soundness needs no such assumption.

The [integer transcript](shuffle-transcript.md) defines the proof body and both challenges. The [shared verifier](../../SafeVote/Format2/ShuffleChain.lean) checks the signed stage links and proof equations for a supplied matrix. The [witnessed entry point](../../SafeVote/Format2/WitnessedMix.lean) supplies the closed history, ordered attachments and selected opening. A valid signature on an incorrect proof still fails `proof.shuffle`.

The [bounded P-384 verifier](../../SafeVote/Format2/CurveShuffle.lean) checks a supplied stage context, input and output matrices, ordered generators and one proof commitment. The [two-row experiment](../measurements/curve-shuffle/README.md) uses a provisional generator tag and seed convention. Each batch scalar hashes the complete statement. The integer verifier caches the common SHA-256 prefix. [SHUFFLE-04](../open-work.md#shuffle-04) records the separate large integer trial.

PENDING(shuffle-algorithm): registration of the curve parameters and integration of this check into the signed stage sequence remain open.

The [conditional extraction argument](shuffle-transcript.md#what-extraction-proves) identifies the assumptions needed to recover one permutation of complete rows. [Threshold opening](../../SafeVote/Format2/ShuffleOpening.lean) preserves this multiset when the guardians supply truthful factors.

## 10.3 Cross-check between the paths

Every contest on the open path also has its `count-row` of path `sum` (§10.1)
over the same ballots. The verifier requires, for each column, that the sum of
the groups' totals equals the `totals` entry of the open-path count
(`tally.cross-check`): for an ordinary mark, that the number of opened ballots
marking an option equals its homomorphic total; for a ranked contest, the same
for the sum of ranks per candidate.

**What the cross-check catches, and what it does not.** Given a correct
homomorphic total (§10.1), a shuffle that changes the total of any column
fails the cross-check, whatever its proof says. A shuffle that
moves marks between ballots and keeps every column's total passes it: two
ballots that exchange their marks in one contest give the same totals. That
the opened ballots are the counted ballots, each with its own marks together,
rests on the proof of shuffle and so on what its type rests on — for
`tw-rows`, discrete logarithms in the suite group at the time of mixing
([§13.5](13-trust.md#135-what-a-proof-of-shuffle-rests-on)). The outcome of a
ranked contest, the text of a write-in, the remade paper and the cast vote
record of a ballot depend on that grouping. The per-option totals of a
contest that is counted by adding marks do not.

The sum-path row also gives the open-path contest its subtotals by unit and
category, which opened ballots cannot give: they carry no unit.

### Combined integer preview

Run `safevote verify-open-tally test PIN CODE < election.svu` with the definition digest and election code from independent sources. The command verifies the [SVU1 record](file-exports.md#svu1-transport) and reports the counted ballot count and the open contests. Each result includes its ID, column totals and the vote count for each opened name. It omits ballot-level identifiers and original positions.

The [signed write-in example](../../tests/test_open_tally.ts) counts two ballots after one replacement. The city contest has two ordinary options and one write-in slot. Its totals are `[1, 0, 1]` with one vote for A. Each signed part supplies three mark ciphertexts followed by the text chunk, including a padded chunk for the unused slot. Changing the signed shuffle to omit the text column fails with `tally.input`. Swapping the two text cells before making a fresh shuffle proof fails with `proof.shuffle`. A new signed count naming B fails with `tally.totals`.

Run `node tests/test_open_tally.ts` after `make build` to generate fresh records and check all four outcomes. The [definition tests](../../tests/Authorities.lean) also cover two slots and a three-byte limit, which require four text chunks. The public CVR and print commands refuse elections with encrypted write-in slots, including when turnout is zero.

Call [`OpenTally.checkClosed`](../../SafeVote/Format2/OpenTally.lean) with an independently pinned definition digest and election code, the closed SVT1 bytes and a typed suffix. [`TallyWire.readClosed`](../../SafeVote/Format2/TallyWire.lean) verifies the empty tally suffix and repeated closing note before replaying the unamended test election. The final suffix supplies signed entries, bodies, chunks and a witness note. The caller supplies no selection, layout, tracker list, unit ID or plaintext verdict. The closed packet alone cannot carry the later named chunks.

The opt-in definition reader accepts binary `dl` contests with `"open"`, a single mix-group token and `"tw-rows"`. The ordinary reader rejects that profile. A final sum-only candidate also refuses any open contest. The combined reader accepts these sections in sequence.

1. A sum row for each contest in definition order. [Ordered verification](../../SafeVote/Format2/Tally.lean) authenticates all the groups, shares and fingerprints against the closed audit.
2. One complete section per [derived unit](../../SafeVote/Format2/MixInput.lean). Groups follow first appearance in the definition. Natural units follow the [unit builder](../../SafeVote/Format2/MixUnits.lean) in contest-list order, with a merged unit last if needed. Within each section the signed mix stages precede the guardian openings and the ballot reports. The verifier retains log order when the roster order differs, using the signed parts chosen for the sum and identity padding for missing contests in a merged unit.
3. Exactly one signed open count for each open contest. [Fingerprint replay](../../SafeVote/Format2/WitnessedReports.lean) includes every earlier row and each named chunk. [Recounting](../../SafeVote/Format2/OpenTotals.lean) covers all units containing the contest. The [cross-check](../../SafeVote/Format2/OpenCrossCheck.lean) compares every column with the sum of its authenticated groups. A single final checkpoint must cover the full ordered suffix and preserve the original closed prefix.

The local suffix budget is 256 entries and 64 MiB of entries, bodies and named chunks in total. Each [integer shuffle](shuffle-transcript.md) is bounded at 64 rows and 256 ciphertext cells. Zero turnout has no unit, empty sum groups and zero open totals.

Run `make signed-ballot-test drivers="WitnessedReports OpenDistricts"` to replay both sets of signed examples. The [district cases](../../tests/OpenDistricts.lean) check the same two voters in separate units and in one merged unit. Both produce city totals `[1, 1]` and library totals `[1, 0]`. The East ballot has no library contest, so the merged row carries two identity ciphertexts in its library columns. Swapping the separate units or omitting the merged unit fails verification.

The [replacement case](../../tests/WitnessedReports.lean) checks which ballot supplies the shuffle input. The counterexample retains the latest tracker but uses the superseded ballot's ciphertexts. The proof passes for those supplied inputs. Deriving the actual inputs from the log makes the very same proof fail with `proof.shuffle` before the count comparison.

## 10.4 Cast vote records and paper remake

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

**Export rows.** Each exported file is announced by a row the canvass quorum
signs:

```
export-row = [kind, fileDigest, signatures]
```

`kind` is `results` (SP 1500-100), `cvr` (SP 1500-103), `print`,
`participation` (the handles with a counted return,
[§5.6](05-roll-credentials.md)) or `events`; `fileDigest` is the SHA-256 of the
file. A verifier that implements exports produces the file from the record
itself and requires its digest to equal `fileDigest` (`export.mismatch`): it
writes an export and never parses one, so no reader of JSON or XML enters the
verified path.

The [file profiles and digest vectors](file-exports.md) define all five test exports. SVT1 supplies results, participation and events. SVU1 supplies verified opened ballots for cast vote records and printable sheets. The [witness check](file-exports.md#verify-signatures-and-placement) binds each signed digest to a later checkpoint extending that tally. Print layouts for individual jurisdictions and comparison with scanner records are separate integration work.

## 10.5 Subtotals and privacy

Sum-path totals are produced per tally group (§10.1). The canvass chooses the
groups — a reporting unit, a ballot category within it, or several cells
together — and the verifier checks that they cover every ballot once and that
none is below `policy.minimumGroupSize`. A cell with too few ballots is
therefore reported only together with others; the export marks its unit
(`IsSuppressedForPrivacy`). On the open path the same minimum governs the
size of a shuffled unit (§10.2). Exports in the NIST formats let
ballot-polling and ballot-comparison audits treat remote ballots with no
special handling, including ONEAudit, which builds a comparison audit on
"batch-level results (e.g., precinct subtotals)" (arXiv 2303.03335, abstract).
