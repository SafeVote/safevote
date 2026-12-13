# Detached integer shuffle proofs

The [county record](county-record.md) needs one shuffle across the whole
unit. This candidate keeps the [TW equations](shuffle-transcript.md) and
changes what a guardian signs. The signed statement commits to an ordered
file. A verifier can authenticate every statement before requesting any
proof or output file.

## Signed bytes

Use the Format 2 integer suite. Encode every array below in canonical CBOR.
The log entry has type `mix-row`, version **2**, critical flag set and
public fields `[unit, stage, mixer]`. The signing context remains
`sv2/mldsa65-p384/mix-row`. The message begins with the UTF-8 bytes of
`sv2/id` followed by one zero byte.

```text
descriptor = [rowCount, columnCount, proofByteLength, proofChunkRoot]
fields     = [unit, stage, mixer, input, outputChunkDigests, descriptor]
message    = prefix || CBOR([electionCode, "mix-row", 2, fields])
body       = CBOR([unit, stage, mixer, input, outputChunkDigests, descriptor, signature])
id         = SHA-256(message)
bodyDigest = SHA-256(body)
```

The [header reader](../../SafeVote/Format2/MixFile.lean) requires the
submitted dimensions to match the counted unit. It recomputes the byte
length from the [proof layout](county-record.md#where-the-current-reader-stops).
The root is 32 bytes. Each output digest commits to a complete CBOR array
of rows. The separate proof file holds one canonical nine-field proof.
Use the [fixed 1 MiB chunks](county-record.md#proof-file-rehearsal) and
their ordered Merkle root. The last chunk may be shorter.

The initial input commits to the counted trackers in log order using
`MixRow.firstInput`. Each later input is the previous signed statement ID.
Stage numbers start at zero. The one-based mixer index selects the
guardian's enrolled row key. The [shared signature check](../../SafeVote/Format2/MixRow.lean)
verifies the versioned message. The signed stages must use distinct
guardians and reach the threshold. Lean proves both properties for each
accepted plan.

## Reading one unit

[MixReplay.verifyFrom](../../SafeVote/Format2/MixReplay.lean) takes a
source per signed stage. Each source provides separate ordered reads
for the output and proof. File adapters must bound allocation before
reading. The local ceilings are 50,000 rows, 256 columns, 250,000 cells
per matrix, 64 guardians, 1 MiB per signed header, 16 MiB per output
chunk and 1 MiB per proof chunk. Each file ends with an explicit EOF
observation. The verifier retains decoded matrices and proof fields.

1. Check the whole signed plan against the expected code, unit, dimensions
   and tracker order.
2. [Verify each output chunk](../../SafeVote/Format2/MixOutput.lean)
   against its signed digest. Check all ciphertexts and keep the original
   row and chunk order.
3. [Read the proof](../../SafeVote/Format2/ShuffleFile.lean) against its
   signed commitment. Check field sizes, scalar ranges and group membership.
4. [Check the permutation and re-encryption equations](../../SafeVote/Format2/ShuffleLarge.lean)
   over the preceding and current matrices. Each later stage consumes
   exactly the previous verified output. Preserve the last signed stage
   ID and chunk boundaries for the guardian openings.

## Witnessed rehearsal

Run `make signed-ballot-test drivers="MixOutput MixReplay MixWitness"`.
The [signed chain test](../../tests/MixReplay.lean) changes a scalar,
computes a new root and obtains a fresh guardian signature. Both headers
authenticate. The equation check refuses the new file with `proof.shuffle`.

The [election fixture](../../tests/MixWitness.lean) starts with 13 entries
through the witnessed canvass. [Lean](../../SafeVote/Format2/MixWitness.lean)
derives the sole mix unit, including both eligible ballots, from the signed
history. The later checkpoint covers the same prefix, two signed mix
statements and two guardian opening rows. The guardian rows name the
last v2 statement ID. All 16 factor proofs pass. The resulting cells
recover one Yes and a write-in for A. A separately signed checkpoint
placing an opening between stages fails the ordered replay.

The [SVU2 rehearsal](mix-packet.md) carries the same two ballots through
the signed reports and the events export. Its count fingerprint includes
the detached proof bytes in order. The regular SVU1 reader continues to
consume v1 inline proofs. Both readers retain the current roster and
closed-history limits.

## County shuffle files

The [65-voter election](mix-packet.md#a-complete-65-voter-count) has a
second way to verify the count through export. The [fixture writer](../../tests/county-files.ts)
saves the same signed evidence as separate files. The reader derives the
initial matrix from the signed history and reads each stage on demand.
Use a fresh directory for the generated test pins and files.

```sh
make county-history-drivers
lake build test-county-files
dir=$(mktemp -d)
node tests/generate-views.ts --county-aligned 65 "$dir"
.lake/build/bin/test-county-files "$dir"
node tests/test_county_files.ts "$dir"
```

| File | Contents |
| --- | --- |
| `history.svt`, `pin.hex`, `code.hex` | Signed history and the fixture's two expected identifiers |
| `rows.bin` | Witnessed checkpoint note, then an entry and body for each suffix row. Each field starts with a four-byte big-endian length. |
| `stage-0.outputs`, `stage-1.outputs` | One length-prefixed ciphertext array per signed digest, in order |
| `stage-0.proof`, `stage-1.proof` | One complete proof per stage, read in consecutive 1 MiB chunks |
| `guardian-0.factors`, `guardian-1.factors` | Length-prefixed factor chunks, one per signed digest in each guardian's order |
| `events.json`, `export.bin` | Exact events file, plus the framed export entry, signed body and checkpoint evidence |

[Lean](../../SafeVote/Format2/CountyStages.lean) authenticates the checkpoint,
row order and body digests. It checks the signed sum before reading the
first shuffle proof. Both signed shuffle stages use the same verifier
as the packet. The [file adapter](../../scripts/dev/CountyStreams.lean)
checks lengths before allocation. A partial length, an oversized frame,
swapped outputs or a changed proof must fail. The theorem
`CountyStages.Checked.rows` ties the final row count to the counted
ballots. The 65-voter test uses five ranges ending in a single ballot.

### How the two counts meet

[OpenRanges](../../SafeVote/Format2/OpenRanges.lean) reads matching
ranges from both guardians. It checks their signed digests, verifies
each opening proof against the absolute row and column, and checks
the corresponding signed ballot report. The verifier retains the
reports and releases the factor chunks as it advances. The
[coverage proof](../../SafeVote/Format2/CountyCoverage.lean) shows that
each report covers its planned range and that their sizes sum to the
number of ballots in the signed count.

The [fingerprint](../../SafeVote/Format2/CountyFingerprint.lean) covers
the exact shuffle bytes read by the verifier. The signed order places all
of the first guardian's chunks before the second guardian's. A second
pass in that order rechecks each digest before adding the bytes and
then the ballot reports. The [count verifier](../../SafeVote/Format2/CountyCount.lean)
checks the signed fingerprint, recomputes the marks and write-ins, and
compares each column to its signed group sum. Lean proves the column
equalities. The [export check](../../SafeVote/Format2/MixExport.lean)
reproduces every byte of the events file, checks the signature and
verifies inclusion and consistency at the later checkpoint. The detached
reader also requires the export to occupy the next index, advance the
checkpoint by exactly one and use an ID absent from the entire prefix.
The [ID regression](../../tests/MixPacket.lean) checks two different
entry encodings with the same ID.

### Reading the county report

On success, the first output line is a [JSON report](../../scripts/dev/CountyReport.lean).
Its `steps` array gives a claim, verdict and supporting evidence for each
of the [15 verification steps](12-verification.md#122-verification-steps-and-the-claim-each-establishes).
Compare the definition pin and election code with the expected values.
The ordered rules appear as readable `rules` and canonical hex `rulesCbor`.
Steps 12 and 13 show the sum and open counts. Step 14 gives the number
of columns compared. Step 15 includes the export index, checkpoint root
and events digest. The second line summarizes the count.

On refusal the command exits unsuccessfully and leaves standard output
empty. The reported order on success describes the checks. The tests
establish precedence for a bad sum and a bad shuffle together. A single
fault in each step cannot establish which error wins for other combinations.

The [file test](../../tests/test_county_files.ts) verified 64 votes for
Kim and one write-in for A, with the export at checkpoint 86. It also
refused a changed count body, partial and oversized frame lengths,
swapped outputs, an altered proof, a damaged final factor, a missing
or repeated final range and a changed event position. In the tenth
case, `wrong-sum.bin` carries a freshly signed and witnessed claim of
63 votes for Kim against shares for 64. The test also damages the first
shuffle proof. Lean returns `tally.combine` before reading that proof.
The fixture writer produces this extra file only for `--county-aligned 65`.
The same checks
at [48,898 voters](county-record.md#file-layout-for-the-full-count)
remain outstanding.
