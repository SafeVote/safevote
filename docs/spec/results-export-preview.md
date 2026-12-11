# Ballot-measure results in NIST ERR v2

The offline `safevote-err-measure-v1` preview exports an unofficial, complete test result in the NIST SP 1500-100 Revision 2 Election Results Reporting (ERR) format. The Cedar County example reports **0 Yes and 1 No** on Sunday library hours. Its two signed ballots include a replacement. Supply both pins from an independent source when checking a different election. [Signed example](../../examples/sv2/rehearsal/README.md) · [Expected ERR file](../../examples/sv2/exchange/results-library.json)

```sh
example=examples/sv2/rehearsal
.lake/build/bin/safevote export-results test \
  "$(cat "$example/definition.txt")" "$(cat "$example/election.txt")" \
  2026-01-02T12:00:00Z < "$example/record.svt" > results.json
cmp results.json examples/sv2/exchange/results-library.json
```

The timestamp is public report-generation metadata supplied by the producer. Reuse it to reproduce the same file. Lean runs the complete pinned SVT1 tally verification before rendering. The file includes the definition pin, election code and final witnessed root as local identifiers. The preview accepts the manual test window, a dated local election, one signed district, and sum-path measures with named choices. Definitions with multiple reporting units need a mapping for scope, pooled totals and privacy suppression. [Renderer](../../SafeVote/Format2/ResultsExport.lean) · [Tally verifier](../../SafeVote/Format2/TallyReport.lean)

Each contest appears in definition order. Its selections carry their local option IDs in canonical order even when the ballot style displays them in reverse. Each selection reports one district-wide total from the verified group columns. An empty tally has zero for each named selection. The report uses `summary-contest`, `unofficial-complete`, `IsTest: true` and the preview name in `VendorApplicationId`. The signed district and election types `district` and `local` use ERR’s `other` plus their original type. UTF-8 compact Lean JSON, sorted object keys and one trailing LF define the signed file bytes. The Cedar County file above has SHA-256 `f146e3dcbcd4511a20e9b84e9a197e1bb7e15de718a61bf36d7818cba495178d`.

## Check the canvass signatures

Run `safevote verify-results-export test DEFINITION ELECTION GENERATED` with three concatenated frames on stdin. Each starts with its four-byte big-endian byte length. Supply the signed SVT1, the canonical export log entry, and its canonical signed body, in that order. Success writes the reproduced file for byte comparison with a received copy. A refusal exits with status 1. The verifier checks the skippable version-one entry, both hashes and the public fields. It verifies the indexed canvass quorum over the election-scoped export statement and compares its signed digest with the reproduced file, including its final LF. SVT1 witnesses the tally through the counts. This detached export check supplies no inclusion proof for a subsequent export entry. [Row definition](10-tally.md#104-cast-vote-records-and-paper-remake) · [Signed controls](../../tests/test_results_export.ts)

## Check where the export appeared

`safevote verify-witnessed-results-export test DEFINITION ELECTION GENERATED` checks the same reproduced file and canvass signatures, then checks the exact export entry against a later witnessed checkpoint. Supply the three frames above followed by a fourth length-prefixed frame containing the canonical SafeVote CBOR array `[index, note, inclusion, consistency]`. `index` is the zero-based export position. `note` is the signed checkpoint as a byte string. Both paths are arrays of 32-byte sibling hashes in RFC 9162 proof order. Use an inclusion path for that position and a consistency path from the final SVT1 checkpoint to the checkpoint in `note`. The entry can appear anywhere in that extension. The tally’s pinned intake and witnesses authenticate the later note. On success the command emits the same file bytes as the detached check. [Verification code](../../SafeVote/Format2/ResultsExportWitness.lean) · [Signed placement cases](../../tests/test_witnessed_results_export.ts)

## Repeat the independent schema check

The upstream JSON schema is pinned by SHA-256. Save the schema once, then run the check offline in a Python environment with `jsonschema` 4.25.1 installed. The check validates the exact example and confirms the schema rejects a text vote count nested in a selection. Schema validation alone cannot authenticate an election. [NIST Revision 2 specification](https://pages.nist.gov/ElectionResultsReporting/) · [Pinned official schema](https://github.com/usnistgov/ElectionResultsReporting/blob/6f0586c023096e710be46ebadbf4a7f493e74bef/NIST_V2_election_results_reporting.json)

```sh
curl -fL https://raw.githubusercontent.com/usnistgov/ElectionResultsReporting/6f0586c023096e710be46ebadbf4a7f493e74bef/NIST_V2_election_results_reporting.json -o nist-err-v2.json
python3 -IB tests/check_results_schema.py nist-err-v2.json
node tests/test_results_export.ts
```
