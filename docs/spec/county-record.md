# One county election in one record

[WIRE-04](../open-work.md#wire-04) needs a single election that a verifier
can follow from the pinned definition through the signed export. The
[design case](../us-federal-election.md) supplies a size and contest shape.
For this synthetic run assume all 48,898 voters cast once, all ballots
count, and everyone receives the same one-seat contest. Three named
options and one write-in give four encrypted marks. Even a blank ballot
carries an encrypted text slot. Use one ciphertext for that slot for the
minimum-size calculation.

All voters share one [mix unit](10-tally.md). Splitting the electorate
into independent demonstrations would change which voters can be mixed
together. Keep the same unit and the same global shuffle challenge across
file boundaries.

## Where the current reader stops

[Lean derives the exact size](../../SafeVote/Format2/ShuffleCapacity.lean)
of every integer proof the reader accepts. For `n` ballots and `w` columns,
let `h(x)` be the length of the canonical CBOR array header for `x` items.

```text
proof bytes = 1098 n + 34 w + 137 + 4 h(n) + h(w)
```

At one column, 954 rows require 1,047,676 bytes and 955 require 1,048,774.
The [proof reader](../../SafeVote/Format2/ShuffleProof.lean) caps the proof
at 1,048,576 bytes. Even the narrowest 48,898-row proof needs 53,690,188
bytes. The [stage verifier](../../SafeVote/Format2/ShuffleTranscript.lean)
also caps an entire unit at 64 rows and 256 cells.

The [encoded part and row sizes](../../SafeVote/Format2/OpenSizeBound.lean)
give this lower bound for the five-column example with two mixers and
two guardian openings.

| Retained section | Minimum bytes per item | Items |
| --- | ---: | ---: |
| Original contest part | 5,858 | 48,898 |
| Mixed ciphertext row | 5,156 | 2 × 48,898 |
| Guardian opening row | 2,926 | 2 × 48,898 |
| Complete integer proof | 53,690,324 | 2 |

These sections alone total at least **1,184,212,404 bytes**. This is a
calculation from the encodings. The roll, signatures, outer framing and
other evidence add to it. Peak working memory requires a separate
measurement.

## What runs today

The [canvass selector](../../SafeVote/Format2/Canvass.lean) indexes the last
eligible ballot for each handle in a single pass. Its Lean equality
preserves the original result in roll order, including fallback after a
rejected replacement. The [selection test](../../tests/CanvassIndex.lean)
exercises 48,898 handles without building a signed election.

The [batch challenges](../../SafeVote/Format2/ShuffleTranscript.lean)
hash the common statement and permutation once. Each row resumes the
[saved SHA-256 state](../../SafeVote/Sig/Sha256Prefix.lean) with its
canonical index. Lean proves equality to hashing each whole transcript.
The [large proof verifier](../../SafeVote/Format2/ShuffleLarge.lean)
feeds the [canonical transcript](../../SafeVote/Format2/ShuffleHash.lean)
to SHA-256 one row at a time. The incremental hash state retains at most
63 uncompressed bytes after each update. Lean proves both the batch and
final challenges equal the original equations. The decoded matrices still
occupy memory.

For 32 or more public terms, the native verifier groups the bases by
five-bit digits of their exponents. [Lean proves](../../SafeVote/Format2/ShuffleMultiExp.lean)
equality to multiplying the individual powers. The [selector](../../SafeVote/Format2/ShuffleCommitments.lean)
keeps the previous path for WebAssembly and small inputs. Bucket indices
depend on public proof values. Keep this optimization confined to public
verification.

## Parallel integer checks

The [native diagnostic](../../tests/ShuffleScale.lean) derives every
generator from the election context and checks the independently supplied
list against those values. One or eight workers can run the same
[derivation](../../SafeVote/Format2/ShuffleParallel.lean) and
[subgroup checks](../../SafeVote/Format2/ShuffleMembership.lean).
Lean proves equality to the ordered serial results. For a stateful
source, [readChecked_ok](../../SafeVote/Format2/ShuffleFile.lean)
ties the decoded proof to the ordered chunks, the pinned root and EOF.
The single-column product uses the same proved bucket calculation as
the other public weighted products.

Run the small independent check from the repository root.

```sh
make shuffle-scale-driver
dir=$(mktemp -d)
node tests/large-shuffle-vector.ts --rows 955 --workers 8 "$dir"
build/shuffle/ShuffleScale "$dir" 955 8 b1fc8e916f615d7186773e31bbfef2010ea9cf1ddf23d86c27023c89deb7fa79
```

The [50,000-row trial plan](../measurements/integer-shuffle-c3205e28/README.md) fixes the inputs, verdicts and resource ceilings for the larger run.

The 955-row rehearsal accepted the proof. It refused a substituted
generator, a truncated stream, a different root and a changed scalar
under a recomputed root. Both equation checks used the same generators
derived from the context. The proof and both matrices remain in memory.

## Proof file rehearsal

Run `make shuffle-transport-test` for the [compiled fixtures](../../tests/ShuffleTransport.lean).
They exercise the [candidate file reader](../../SafeVote/Format2/ShuffleTransport.lean)
separately from the v1 verifier. One file carries the nine canonical CBOR
fields of one integer proof. The caller supplies the expected row and
column counts and an independently obtained root. A file adapter must
limit each read to 1 MiB before allocating a buffer.

The reader checks zero-based chunk indices in order. Every chunk fills
1 MiB except a possible shorter last one. From the dimensions it calculates
the exact file length and checks each CBOR header, including headers
split over a boundary. The [streaming tree](../../SafeVote/Log/Stream.lean)
commits to the raw chunks in file order, using one leaf per chunk. The
reader requires the expected root and an immediate end of file. Lean
proves the layout size, the checks on each accepted chunk and the final
root and end-of-file conditions for a stateful source.

| Rows × columns | Bytes | Chunks | Bytes in last chunk |
| --- | ---: | ---: | ---: |
| 48,898 × 1 | 53,690,188 | 52 | 212,812 |
| 48,898 × 5 | 53,690,324 | 52 | 212,948 |
| 50,000 × 1 | 54,900,184 | 53 | 374,232 |

All three files matched roots calculated independently with Python
`hashlib`. Smaller examples check changed headers on either side of a
split, a dimension swap that preserves length, a changed payload or
root, and reordered, missing, truncated or extra chunks.

The fixtures use identity points and zero scalars to exercise the layout.
The test generator holds its reference file in memory. This run says
nothing about end-to-end peak memory, group membership, scalar ranges
or the shuffle equations. The current signed row still embeds its proof.

## First proof above the inline limit

`make shuffle-955-test` generates 955 different encrypted one-column rows,
mixes them, proves the shuffle independently and checks the binary files
with compiled Lean. The [test prover](../../tests/large-shuffle-vector.ts)
pins the proof digest. The [native test](../../tests/LargeShuffleVector.lean)
pins the two-leaf Merkle root independently. The proof spans one full MiB
and another 198 bytes. The [decoder](../../SafeVote/Format2/ShuffleFile.lean)
reassembles a field when a chunk ends partway through it. It checks the
file root, exact EOF, both vector lengths, all point memberships and
all scalar ranges before passing the decoded body to the equations.

On 12 December 2026 on Apple silicon with Node 24.24.0 and Lean 4.36.0,
one deterministic test run took 105.91 seconds to generate the files
(224,903,168 bytes peak RSS). This included 60.245 seconds for generator
derivation and checks, 0.949 for mixing, 30.501 for proving and 6.671 for
the independent reconstruction. Each process had a 600 second and 3 GiB
ceiling. Both native builds used the same files. The table retains one
wall time per case and build. These are diagnostics, with no statistical
speed claim.

| Native case | Expected and observed | Individual powers | Bucket product | Bucket build peak RSS |
| --- | --- | ---: | ---: | ---: |
| Original | accepted | 26.272 s | 25.223 s | 12,845,056 B |
| Last response changed with a fresh matching root | `proof.shuffle` | 26.700 s | 25.153 s | 12,910,592 B |
| Unrelated root | `row.body-digest` | 0.210 s | 0.211 s | 8,699,904 B |
| Final byte missing | `invalid-wire` | 0.211 s | 0.207 s | 8,683,520 B |

For the original proof the bucket build spent 2.009 seconds reading and
validating the proof and 23.068 seconds checking the equations, including
generator derivation. This run covers a standalone proof. The 50,000-row
comparison and a complete signed election have separate acceptance cases.

## Closed history and mix inputs

The [history decoder](../../SafeVote/Format2/TallyWire.lean) has two explicit
[workloads](../../SafeVote/Format2/AuditReference.lean). The caller chooses
the workload. The packet cannot request a larger allowance. Both use the
same credential, admission, signature, close and selection checks.

| Maximum | Ordinary reader | County closed history |
| --- | ---: | ---: |
| Log entries | 256 | 48,907 |
| Registrations | 64 | 48,898 |
| Ballot bodies | 256 | 48,898 |
| Encrypted parts | 4,096 | 48,898 |
| Charged evidence | 4 MiB | 768 MiB |
| Whole SVT1 | 16 MiB | 800 MiB |

[Lean proves](../../SafeVote/Format2/CountySize.lean) a lower bound of
653,326,178 bytes from credentials, signed headers and contest parts
alone, assuming 48,898 registrations, one initial hybrid ballot per
voter and this four-mark contest with encrypted text. That already
exceeds both earlier limits of 512 and 544 MiB.

In the signed two-voter example, each voter adds a 119-byte roll leaf,
two 2,067-byte copies of the credential, a 3,533-byte signed ballot header,
a 5,861-byte contest part and a 156-byte entry. These fields alone would
use more than 643 MiB for 48,898 voters. The revised budget allows 16 KiB per voter with over 3 MiB left for
shared evidence. A separate 32 MiB covers uncharged framing, the definition
and final note. Neither limit estimates peak process memory.

The county fixture reserves six entries for the guardian ceremony, one
for the lock and two for the closes. It allows no credential changes or
count suffix. The applicable signed limits still apply. The implementation
retains the closed history in memory.

Run the four independent checks with
`make signed-ballot-test drivers="CountyHistory CountyAccounts CountySumInput CountyMixInput"`.

- [History](../../tests/CountyHistory.lean) checks all count boundaries
  with empty payloads. A signed one-voter election supplies the cryptographic
  control. Both readers must recover the same ballot and root. Missing or
  reordered closes, a changed final note and trailing bytes must fail.
- [Accounts](../../tests/CountyAccounts.lean) assigns 48,898 distinct
  handles using two retained credentials. It checks exact roster order,
  lookup, duplicates and invalid credentials. [Lean proves](../../SafeVote/Format2/AccountIndex.lean)
  the builders agree for every roster within the ordinary limit.
- [Evidence lookup](../../tests/CountySumInput.lean) checks 48,898
  references in reverse log order. The [indexed collector](../../SafeVote/Format2/Contribution.lean)
  preserves the first matching position, handle and tracker, including
  the result for missing or duplicated references.
- [Mix preparation](../../tests/CountyMixInput.lean) checks row order and
  associations at 48,898 rows. A separate [signed election](../../tests/generate-views.ts)
  exercises both the county reader and mix preparation together. Two
  voters cast once each. The 11-entry log closes with a vote for Kim
  and a write-in for A. Both readers recover the same ordered trackers,
  five-column matrix and stage-zero commitment. Regenerate the two pins
  and history with `node tests/generate-views.ts --county-history 2`.
  The [county derivation](../../SafeVote/Format2/CountyMixInput.lean)
  accepts one unmerged open contest with at most five ciphertext columns.

## Signed history replay

Run `make county-history-test` for the two-voter case and the first
roster beyond the ordinary 64-voter limit. Each vote has a fresh hybrid
credential, one signed header and a five-column contest. The final
voter writes in A. All earlier voters choose Kim. These are synthetic
benchmarks with public encryption secrets. The [test generator](../../tests/county-generator.ts)
uses [compiled Lean](../../tests/CountySeal.lean) for ballot preparation,
with up to eight ballots in flight. The [writer](../../tests/county-writer.ts)
copies the framed ballots from disk into the closed SVT1 history.

The 65-voter control also generates a full set of detached files using
`--county-files 65` and verifies the signed count through checkpoint 86.
It checks that the generator omitted the combined SVU2 packet.

The [native verifier](../../tests/CountyReplay.lean) replays both closes,
checks every tracker and writes the ordered matrix for the first mixer.
The [independent extraction check](../../tests/check-county-history.ts)
compares the matrix with every ciphertext in the submitted parts.
The 65-voter control passed with 74 log entries, a 1,085,845-byte history
and a 335,142-byte matrix. The two-voter check also refuses reordered
rows and an altered ciphertext.

The [48,898-voter trial](../measurements/county-history-ddb29c2e/README.md) verified
both closes and matched every tracker and all 244,490 ciphertext pairs. For a full run, use a new
directory on a machine with room for the
history, temporary ballot files and output matrix.

```sh
make county-history-drivers
dir=$(mktemp -d)
node --max-old-space-size=4096 tests/generate-views.ts --county-history 48898 "$dir"
build/county/CountyReplay "$dir" 48898
node tests/check-county-history.ts "$dir" 48898
```

The closing checkpoint, ordered tracker commitment, matrix digest and
phase timings are in `replay.json`. The fixture supplies its definition
pin and code separately. Each run creates a new election. The scope
ends at the input to the first shuffle. The complete replay must keep
the test signers available for the remaining rows in that same election.

## Complete county trial

The [first trial at `85ffacdc`](../measurements/county-files-85ffacdc/README.md)
uses frozen executables. Keep the [15-step report](mix-files.md#reading-the-county-report)
and the stricter export checks from the subsequent revision separate
when recording the results.

Use the [detached files](mix-files.md#county-shuffle-files) for the full
case. The generator signs every stage before releasing the election's
remaining test signers. It releases voter signing callbacks as soon as
their history is staged. Eight workers derive each shuffle's bases.
Every range belongs to the same election. Both guardian tables and the
two global proofs go directly into separate files. Keep the signed inputs
unchanged through replay.

```sh
make county-history-drivers
lake build test-county-files
dir=$(mktemp -d)
node --max-old-space-size=8192 tests/generate-views.ts --county-files 48898 "$dir"
build/county/CountyReplay "$dir" 48898
node tests/check-county-history.ts "$dir" 48898
.lake/build/bin/test-county-files "$dir"
```

The current [report checker](../../tests/test_county_files.ts) runs the Lean
file reader and independently checks all 15 findings against the election
files, including the signed rule bytes, prefix roots, totals and events digest.
Use `node tests/test_county_files.ts "$dir" --report-only 48898` on the
unchanged files and retain the two output lines separately from the original
trial. It expects 24 ranges and export checkpoint 48,938. The 65-voter check
expects five ranges and checkpoint 86. Only the small aligned example has
the extra wrong-sum file used for the ten refusal tests.

To generate a reproducible county record in a separate directory, first run
`make build/fixture-openssl` and insert `--fixed-vectors` immediately before
`--county-files` in the generation command. The public test seed is independent
of the output path. The [seeded regression](../../tests/test_seeded_county.ts)
checks all 13 file digests at 65 voters. The [full fixed-seed trial](../measurements/county-files-c1087c5e/README.md)
uses a separate election at `c1087c5e`. Its digest set is pending.

The first full trial uses one generation, one independent matrix comparison
and one end-to-end replay of the same signed files. Run on the Apple M5 Max
host with 128 GiB of memory, Node 24.24.0 and Lean 4.36.0. Other tests
can run concurrently. Stop each command at eight hours or 16 GiB of
resident memory sampled across its process group every half second.
Record every result, elapsed time, final system peak for the parent
and sampled group peak. Preserve input digests and check them again
after verification. The generator retains both encoded stages and
guardian tables during signing. Its peak memory is measured separately
from the file reader.

Require all checks below and 48,897 votes for Kim and one write-in for A.
A stop or refusal ends the trial. Record the phase and keep the missing
checks open.

## What will count as the full run

1. Check one roll, one election code and one witnessed log through both
   closes. Use all 48,898 voters and 48,907 entries in the same signed
   history. Recover all 48,898 counted ballots and their ordered trackers
   before supplying the matrix to either mixer. The component tests above
   establish the individual bounds. The full signed run remains open.
2. Scale the [signed file rehearsal](mix-files.md) to the whole unit.
   The [65-voter packet](mix-packet.md#a-complete-65-voter-count)
   verifies the two signed shuffles, guardian openings, signed reports
   and events export on the five-column contest.
   The [detached file test](mix-files.md#county-shuffle-files) verifies
   both shuffles, all openings, both counts and the witnessed events
   export with bounded reads at 65 voters. Repeat on one complete county.
3. Recompute the totals and verify an export signed over the same history
   through step 15. Check the actual [export bytes](../../SafeVote/Format2/FileExport.lean),
   quorum and placement. The [current ballot projection](../../SafeVote/Format2/OpenedBallots.lean)
   excludes open text. Keep this case open until an applicable export
   verifies against this election.

### File layout for the full count

The [Lean range planner](../../SafeVote/Format2/CountyRanges.lean)
splits an authenticated row count into consecutive ranges. Lean proves
that every row appears once, in order, and that every range has between
one row and the chosen maximum. The [five-group test](mix-packet.md#a-complete-65-voter-count)
compares the planned lengths with the signed election's final ciphertexts,
both guardians' factors and the reported ballots.

Use 24 row ranges for each stage, each guardian and the ballot reports.
The first 23 ranges have 2,048 rows each. The last has 1,794. A full
output chunk needs 10,559,491 bytes and a full guardian chunk needs
5,992,451 bytes for this contest. Both fit the 16 MiB per-chunk limit.
Each stage retains one global challenge and 52 separate proof chunks.
Preserve a single ordered commitment and verify every chunk against the
signed headers. Check the last column of the last row, swapped chunks,
missing and extra rows, and an incorrect ballot report index.

The in-memory packet keeps its existing limits of 65,536 ciphertext
cells across reports and 64 MiB across guardian tables. The
[detached reader](mix-files.md#how-the-two-counts-meet) admits up to
244,490 ciphertext cells and checks one range at a time. The full
election requires all 488,980 guardian factor proofs, the signed
fingerprint, both totals and the exact events file through checkpoint
48,938. The export follows the 48,907-entry close, one sum, two
shuffles, two openings, 24 ballot reports and one open count.

The separate [SHUFFLE-04 comparison](../open-work.md#shuffle-04) uses
50,000 single-column rows. Its performance results cannot stand in for
the signed election above.
