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

This path ends at verified openings. The regular SVU1 reader continues
to consume v1 inline proofs. The candidate still needs a packet format,
fingerprint ordering for the detached proof bytes, signed ballot and count
reports, and a matching export. The roster and log limits of the current
closed-history reader still apply to the witnessed rehearsal.
