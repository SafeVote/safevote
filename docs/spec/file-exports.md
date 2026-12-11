# Reproduce and verify an election export

Given a signed election record and two independently obtained pins, a reviewer can regenerate the published file locally. The [Lean verifier](../../SafeVote/Format2/FileExport.lean) checks the election, renders the requested file and checks the canvass signatures on its digest. A witnessed export also proves that the entry appeared after the tally in an extension of the same log.

## Run the examples

Build with `lake build safevote`. Run `make verify-exchange` to compare all five files byte for byte and exercise new signatures and checkpoints. The following commands reproduce the checked-in examples. The pins beside the examples are convenient test inputs. In an audit, obtain them separately from the files being checked.

```sh
set -eu
tool=.lake/build/bin/safevote
ex=examples/sv2/exchange
sum=examples/sv2/rehearsal
generated=2026-01-02T12:00:00Z
pin=$(cat "$sum/definition.txt")
code=$(cat "$sum/election.txt")
"$tool" export-results test "$pin" "$code" "$generated" < "$sum/record.svt" | cmp - "$ex/results-library.json"
for kind in participation events; do
  "$tool" "export-$kind" test "$pin" "$code" < "$sum/record.svt" | cmp - "$ex/$kind.json"
done
pin=$(sed -n '1p' "$ex/open-pins.txt")
code=$(sed -n '2p' "$ex/open-pins.txt")
"$tool" export-cvr test "$pin" "$code" "$generated" < "$ex/open.svu" | cmp - "$ex/cvr.json"
"$tool" export-print test "$pin" "$code" < "$ex/open.svu" | cmp - "$ex/print.html"
```

## File bytes at revision `26f02142`

Hash the UTF-8 file including one final LF. JSON uses compact Lean serialization, sorted object keys and array order as specified below. Report times are producer-supplied UTC metadata in `YYYY-MM-DDTHH:MM:SSZ` form. The `results` and `cvr` commands require the same timestamp for reproduction. The other three commands take no timestamp.

| Kind | Input | File | SHA-256 |
| --- | --- | --- | --- |
| `results` | [SVT1](../../examples/sv2/rehearsal/record.svt) | [results-library.json](../../examples/sv2/exchange/results-library.json) | `f146e3dcbcd4511a20e9b84e9a197e1bb7e15de718a61bf36d7818cba495178d` |
| `participation` | SVT1 | [participation.json](../../examples/sv2/exchange/participation.json) | `246a82ecfa6702469b55f7b49e078dc371fe8764ccc8e26d23d0611fdc0377b4` |
| `events` | SVT1 | [events.json](../../examples/sv2/exchange/events.json) | `6ec97ada74101280dc822899cb03de5e461dfb361123b0ab5ca699333c8c07f3` |
| `cvr` | [SVU1](../../examples/sv2/exchange/open.svu) | [cvr.json](../../examples/sv2/exchange/cvr.json) | `c820114d8d6f0541dda76d3a2b899f5dde3462fa718f09438ddea76af5b6d990` |
| `print` | SVU1 | [print.html](../../examples/sv2/exchange/print.html) | `4f10f965e3259d41f7dfbba6839cea1531f5bfdfe0552a4cb43c087cc90807b3` |

### Ordinary tallies

The [results profile](results-export-preview.md) maps one district’s ballot measures to NIST SP 1500-100 Revision 2. The [two record files](../../SafeVote/Format2/RecordExport.lean) carry the definition pin, election code and final checkpoint root as lowercase hexadecimal, plus checkpoint size as a number.

- `safevote-participation-v1` lists the handles with a counted ballot, once each, in ascending hexadecimal order. The example contains a replacement and one participating handle. People who can connect a handle to a voter learn whether that voter participated. Release of this file is a separate decision.
- `safevote-events-v1` lists all public entries through the tally checkpoint, in log order. Each event carries its zero-based position, row type, decimal version string and critical flag. This file describes the public log. The operator’s internal activity and timings are outside it.

### Opened ballots

The [cast vote record profile](../../SafeVote/Format2/CvrExport.lean) supplies one CVR per verified opened row in unit, chunk and row order. Its scope is the open contests. The [NIST SP 1500-103 specification](https://pages.nist.gov/CastVoteRecords/) defines the fields. The report uses version `1.0.0` and identifies the source as verified opened mix rows.

- The catalog derives contests and candidates from the checked definition. The election ID is `election-` plus the election code. Local codes preserve the definition pin and original identifiers. Contest IDs use `contest-` plus the contest token. Selection IDs use `selection-<contest byte length>-<contest>-<option>`.
- Each `BallotAuditId` is the verified audit ID in lowercase hexadecimal. `BatchId` is the public mix-unit digest. The current snapshot links to `snapshot-<audit ID>`. Its options carry the binary mark as `NumberVotes` with the corresponding `HasIndication`. These are post-shuffle rows. The exporter never joins them to voter handles, receipt trackers or submission order.
- The [shared projection](../../SafeVote/Format2/OpenedBallots.lean) refuses duplicate audit IDs and unsupported write-ins. A merged unit can pad absent contests with zeros. The CVR preserves those rows with a warning. [Paper remakes](print-export-preview.md) require a uniquely recoverable complete signed style. The example uses a synthetic Letter layout. Scanner comparison and jurisdiction-specific layouts require separate work.

The two sample ballots have opposite votes. The print file shows No before Yes, the order on the signed style. The CVR uses the definition’s Yes-before-No order. The audit IDs and marks agree across both files. [Regression checks](../../tests/test_open_exports.ts) also cover a substituted shuffle, two indistinguishable styles and altered signed files. [District checks](../../tests/OpenDistricts.lean) exercise distinct and merged units.

### Check the CVR schema

With `jsonschema[format]==4.25.1` available, save the [official v1.0.3 schema](https://github.com/usnistgov/CastVoteRecords/blob/4f4ca2ba2a5c558e71de2f395b949bcd74f9bb9d/NIST_V0_cast_vote_records.json) and run the [offline validator](../../tests/check_cvr_schema.py). It pins the schema by SHA-256. The example passed and a text value in place of a nested numeric vote count failed. Schema validation checks file structure. Evidence of the count comes from replaying the signed election.

```sh
curl -fsSL https://raw.githubusercontent.com/usnistgov/CastVoteRecords/4f4ca2ba2a5c558e71de2f395b949bcd74f9bb9d/NIST_V0_cast_vote_records.json -o nist-cvr-v1.json
python3 -IB tests/check_cvr_schema.py nist-cvr-v1.json
```

## Verify signatures and placement

Use `verify-KIND-export` or `verify-witnessed-KIND-export` with the same arguments as `export-KIND`. Supply frames of the record, export log entry and signed body. Each frame starts with an unsigned four-byte big-endian length. The witnessed form adds one frame with [the index, signed checkpoint and two Merkle paths](results-export-preview.md#check-where-the-export-appeared). Rejection exits with status 1. Success writes the reproduced file. Compare those bytes to the received file.

The verifier checks the version-one skippable row, statement ID, exact public fields, body digest, election-scoped canvass quorum and SHA-256 of the reproduced file. It rejects a different file even if a quorum signed its digest. Placement requires inclusion of that exact entry at or after the tally size, with a consistency proof from the tally checkpoint. [Record cases](../../tests/test_record_exports.ts) and [results cases](../../tests/test_witnessed_results_export.ts) include a different signer, position or history.

## SVU1 transport

The [reader](../../SafeVote/Format2/OpenTallyWire.lean) carries the evidence used by [OpenTally.checkClosed](../../SafeVote/Format2/OpenTally.lean). Counts and frame lengths are unsigned four-byte big-endian words. Encoded in sequence, the fields are

1. ASCII `SVU1`, then counts of sum rows, mix units and open count rows.
2. A frame containing the closed SVT1 with no tally rows and the original canvass note, then a frame for the final witnessed checkpoint.
3. The sum rows, then the mix units, then the open count rows. Each row carries a frame for the log entry and a frame for the signed body.
4. Within each unit, counts of stages, openings and ballot reports precede those three lists. Each stage and opening additionally carries a chunk count and one frame per chunk immediately after its body.

The reader requires exact end of input. It allows at most 256 units and 256 total suffix rows. Each unit allows up to 64 rows of each type and each attachment up to 64 chunks. The whole packet has an 82 MiB ceiling, including up to 16 MiB for the closed history, 64 MiB for suffix payloads and 1 MiB for the final note. [Boundary cases](../../tests/OpenTallyWire.lean) check cumulative limits, truncation and nested suffix substitution.

The [example packet](../../examples/sv2/exchange/open.svu) has SHA-256 `7e248d1af2a991e748285dc078f36cd6905ad967c44d96b1f6f194ba4504c16b`. The first line of [open-pins.txt](../../examples/sv2/exchange/open-pins.txt) identifies the definition and the second identifies the election. [Fresh elections](../../tests/open-export-fixture.ts) generate new keys for signature and placement tests.
