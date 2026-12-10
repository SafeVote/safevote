# Check a disputed receipt offline

**Preserve the original receipt, signed record and election notice.** Work on copies. Keep the receipt and any report private. Never send a voting key, recovery file, passphrase or ballot choices to a reviewer.

## Check a Format 2 receipt

The current test poll saves a JSON reference to a ballot. A receipt alone cannot prove acceptance or omission. Obtain the definition pin and election code independently of the disputed files. Check the provenance of the software as well.

1. Run `make receipt` on a trusted checkout. Open `build/web/remote/offline.html` from disk. The [offline checker](../ui/receipt/README.md) can be moved to a separate computer after the build.
2. Enter both identifiers, choose the saved JSON receipt and signed `.svt` record, then select **Check my receipt**. The checker replays the tally and matches the tracker and signed revision. Run `make verify` to try both outcomes on the [bundled sample](../examples/sv2/rehearsal/).
3. A **counted** ballot contributed to the contests on its style. A **recorded but excluded** ballot appears in the verified history but did not count. This result alone does not explain why. A **missing** tracker is a discrepancy. Never infer replacement from absence. A mismatch or failed verification leaves the receipt unresolved.

Preserve each archive copy separately with its source and acquisition time. Ask an independent reviewer to [compare both signed records](spec/tally-wire.md#compare-two-completed-records) under the same pins. Equal totals can conceal different histories. Different file hashes can reflect renewed witness signatures on the same history. Neither a successful [disposition check](spec/tally-wire.md#check-which-ballots-counted) nor agreement establishes that a copy is the latest one.

## Historical Format 1 tickets

The remaining instructions apply only to signed `sv-box-1` tickets and newline-delimited records. The commands, findings and exit codes below do not apply to Format 2.

In Format 1 a signed receipt is evidence of acceptance. The final record lets a reviewer check whether that return counted, a later one replaced it, or the signed evidence conflicts.

If you did not receive a signed receipt, save any pending return on the original device. Ask the election team to check its status through the designated private support channel. A screenshot, timeout or pending response alone cannot establish a signed omission.

### Run a check

Use an independently obtained copy of the software and the authenticated election fingerprint from the election notice. Confirm the fingerprint through a separate trusted channel. It must be exactly 64 lowercase hexadecimal characters. A code taken solely from the disputed files cannot establish their origin.

Build the Format 1 reference checker with `make reference-cli` in the repository root. Once the verifier is built, the checker works offline using Node and local files. Supply paths to the signed receipt and one or two complete `sv-box-1` final records. The optional second record should come from an independent archive. Keep filenames neutral and use a private working directory because paths can appear in shell history or process listings.

```sh
read -r PIN
node scripts/check-evidence.ts "$PIN" private/receipt.json private/first.ndjson
node scripts/check-evidence.ts "$PIN" private/receipt.json private/first.ndjson private/second.ndjson
```

For a local exercise, the bundled examples give `counted` and `superseded` respectively. Use this bundled fingerprint only for the exercise.

```sh
SAMPLE=examples/box-1
PIN=$(cat "$SAMPLE/fingerprint.txt")
node scripts/check-evidence.ts "$PIN" "$SAMPLE/counted.json" "$SAMPLE/record.ndjson"
node scripts/check-evidence.ts "$PIN" "$SAMPLE/superseded.json" "$SAMPLE/record.ndjson"
```

### Interpret the finding

The report lists the records in input order. A verified entry has a file SHA-256, a witnessed close digest and a receipt status. The close commits to the history of signed admissions. Different final files can authenticate the same history, for example when different pairs of guardians provide valid proofs.

| Finding | Exit | What to do |
| --- | --- | --- |
| `counted` | 0 | The receipt matches a ballot included in the verified tally. Keep it until review ends. |
| `superseded` | 0 | A later signed return under the same voting key counted. Check your newer receipt. If you did not replace your ballot, report an unexpected replacement privately. |
| `outside-close` | 2 | The signed receipt names a position beyond the last admission in a verified record. Preserve both artifacts and escalate. |
| `slot-conflict` | 2 | A different signed admission occupies the position on the receipt. Preserve both artifacts and escalate. |
| `conflicting-witnessed-closes` | 2 | Two complete records verify against the same fingerprint but have different witnessed histories. Escalate even if the receipt counted in both or the totals agree. |
| `invalid-pin`, `invalid-receipt`, `invalid-arguments` | 1 | Check the election notice, input order and original signed receipt. A wrong election can cause this failure. |
| `incomplete-record`, `invalid-record` | 1 | Request a complete, unmodified copy and retain the failed copy separately. A failed recount alone does not establish omission. An `invalid-record-receipt` reason concerns a signature inside the record. |
| `input-unavailable`, `input-changed`, `verifier-unavailable` | 1 | Check read access, obtain a stable local copy or restore the trusted verifier. No conclusion follows from a tool failure. |

A verified contradiction takes priority over an unreadable second file. Otherwise, an invalid or incomplete comparison prevents an overall success. Inspect each entry. A `superseded` result establishes use of the key, without establishing who used it. A conflict establishes inconsistent signed statements, without identifying the responsible party. The tool cannot select a winning history, change the count, establish voter intent or resolve an incident.

### Preserve evidence without identifying a voter

1. Preserve the exact original receipt, each complete record, the authenticated election notice and the source and acquisition time of each copy. Avoid opening and resaving the files in an editor. Keep restricted originals read-only and work on separate copies. Record the verifier version and the time of the check.
2. Compare the record SHA-256s with independently retained copies. A matching digest identifies identical bytes. It cannot authenticate the source. If a copy fails verification, preserve it unchanged even though the checker withholds its verified fingerprint.
3. Keep the report and case log private. The standard report omits filenames, tracker, position, timestamps, signatures, keys, ballot selections and totals. If an authorized custodian needs a receipt file fingerprint, place `--private-receipt-hash` before the pin. It adds the SHA-256 of the original receipt file after at least one successful recount. **Keep that digest restricted.** An observer could hash published tickets and find a match. Even a status alone may identify someone in a small group.
4. Use an independently authenticated, confidential incident channel. Give an authorized reviewer the original signed evidence if needed. Never publish a voter’s receipt, forward a signing key, share a recovery file or submit choices to a help desk. Record who received each copy, when and how, separately from the public tally.
5. Have an independent reviewer rerun the checks from the preserved copies. Ask the responsible operators to retain their witness state, archived versions and intake evidence before investigating any discrepancy. Preserve both branches if two closes conflict. No automatic remedy or public allegation follows from this report.

### Technical boundary

The [streaming helper](../remote/evidence.ts) reads the private receipt once with a 4 KiB input limit. It sends a canonical ticket as the first line of the Lean `recount-with-receipt` stdin stream. The ticket stays outside the file digest, public history and process arguments. The checker feeds the exact subsequent archive chunks to SHA-256 and Lean from one open file, checks for source changes and emits a fingerprint only after successful consumption and verification. It holds a bounded header and transfer buffers. The [Lean recount](../SafeVote/Box/Recount.lean) maintains the public roll and latest ballot per participating key as described in the [wire format](box-wire.md). The tool writes no evidence files and makes no network requests.

Run `node tests/test_evidence.ts` after building. The [synthetic test](../tests/test_evidence.ts) forks a local rehearsal before close, including its test signing state. It demonstrates two valid conflicting closes with identical totals and the same counted receipt, valid alternative proofs for a single close, a signed omission, a conflicting slot, forged signatures and incomplete records.
