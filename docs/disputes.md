# Check a disputed receipt offline

**You saved two receipts. Did both votes count?** In the [library vote](../examples/sv2/rehearsal/), you chose **Yes**, then replaced it with **No**. Both ballots appear in the signed record. Only **No** counted.

Your receipt gives you a tracking code. The signed record tells you [which ballots counted](spec/tally-wire.md#check-which-ballots-counted). You can check both on your own computer without uploading either file.

## Check a Format 2 receipt

Keep the original receipts, signed record and election notice. Work on copies. Keep your receipts and any report private. If you need help, never send your voting key, recovery file, passphrase or ballot choices.

1. Run `make receipt` from a trusted copy of SafeVote. Open the [offline checker](../ui/receipt/README.md) at `build/web/remote/offline.html` from disk. You can copy that one file to another computer.
2. Enter the **Definition pin** and **Election code** you saved at setup or confirmed through a separate trusted source. Codes copied from the disputed files alone can’t confirm you have the right election.
3. Choose your receipt (`.json`) and the complete final record (`.svt`). Select **Check my receipt**. To check another receipt, leave the record in place, choose the next receipt and select **Check my receipt** again.

The checker recounts the election and looks for your tracking code and ballot revision in the signed record.

| What you see | What to do |
| --- | --- |
| **Your ballot counted** | This ballot contributed to the result. The receipt itself doesn’t show your choice. |
| **Recorded, but not counted** | The checker found your ballot. If you voted again, check the later receipt. If you expected this ballot to count, ask the organizer why it was excluded. |
| **Tracker not found** | The record passed verification, but your tracker is missing. Keep both files and ask the organizer to investigate privately. The missing tracker alone can’t tell you whether a later ballot replaced yours. |
| **Receipt does not match** | Check that the receipt, codes and record belong to the same election. The codes or ballot revision may differ. |
| **Record not verified** or **Could not complete the check** | No ballot status is available. Check both codes, try again with a complete copy of the record and keep the failed copy too. |

To see both outcomes from the library vote in the terminal, run `make verify`.

**What if two copies of the record disagree?** Keep each copy separately and note where and when you obtained it. Ask an independent reviewer to [compare both signed records](spec/tally-wire.md#compare-two-completed-records) using the same definition pin and election code. Two different histories can give the same total. New witness signatures can change a file’s hash even when the history stays the same. Even if both copies agree, a newer record may exist.

## Which older dispute checks does Format 2 cover?

The [voter app](../ui/format2-voter/session.ts) verifies the witnessed recording before offering a receipt download. The downloaded JSON contains only the definition pin, election code, tracker and revision. It carries no signature, log position or checkpoint. Keep any separately obtained recording evidence if you need to dispute what happened at intake.

| Question from the [Format 1 dispute tests](../tests/test_evidence.ts) | What Format 2 checks today |
| --- | --- |
| Did this ballot count? Was it replaced? | The [receipt cases](../tests/format2-receipt-cases.ts) check both revisions against a signed tally, a canvass that counted neither, an unknown tracker, mismatched revisions and invalid records. The [disposition test](../tests/test_disposition.ts) also checks log positions. An excluded ballot alone gives no reason for its exclusion. |
| Did the recorder accept a ballot at a particular position? | With separate witnessed recording evidence, the [recording and extension tests](../tests/test_recorded.ts) verify each revision at its own position and reject a rollback or divergent extension. They compare two recording histories. The offline receipt checker cannot establish a signed omission from a missing tracker. |
| Can two verified records disagree despite equal totals? | The [agreement tests](../tests/test_tally.ts) detect a different voting close with the same totals, a different canvass, and reordered count rows. Renewed witness signatures can agree on the same history. A damaged second record fails verification before it can establish a conflict. |
| Can I identify the exact file or share a private incident report? | The [poll archive test](../tests/test_poll_archive.ts) checks an exact record against a separately retained summary for the single-question poll. The [browser test](../ui/receipt/test-browser.ts) checks local use without network requests. Neither provides the older redacted dispute report. |

**Still needed before retiring the older tests.** Preserve a way to compare a voter’s independently saved, witnessed admission against a completed record. Test both a signed position beyond the voting close and a different entry occupying the signed position. A tracker lookup cannot distinguish those cases. A replacement incident report needs tests for redaction, exact file hashes, the optional private receipt hash and how to report a verified contradiction alongside an unreadable second file.

Keep the [two-history privacy test](private-replacement.md#what-the-current-public-record-reveals) until the corresponding Format 2 scenario is covered. A public handle still links revisions. The old test also distinguishes what a receipt holder, an issuer, a backup holder and a person watching the screen can learn. Its backup result depends on the Format 1 key file.

## Historical Format 1 tickets

Use this section only if you have a signed `sv-box-1` ticket and a newline-delimited final record. These older tickets carry a signature confirming that the ballot was accepted. The commands and exit codes below apply only to Format 1.

If you never received a signed ticket, keep any pending return on the original device. Ask the election team to check its status privately. A screenshot or timeout alone cannot show that an accepted ballot was left out.

### Run a check

Get the software independently. Find the election fingerprint on the election notice and confirm it through a separate trusted channel. The fingerprint has 64 lowercase hexadecimal characters.

Run `make reference-cli` from the repository root. You can then work offline with Node. Use a private directory and neutral filenames because paths can appear in shell history or process listings.

Enter the fingerprint when `read` waits for input. Run the first check for one complete record. Use the second if you also have a copy from an independent archive.

```sh
read -r PIN
node scripts/check-evidence.ts "$PIN" private/receipt.json private/first.ndjson
node scripts/check-evidence.ts "$PIN" private/receipt.json private/first.ndjson private/second.ndjson
```

To try both outcomes, run these commands with the sample fingerprint. The first receipt should give `counted` and the second `superseded`. Use this fingerprint only for the exercise.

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
