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

**What if two copies of the record disagree?** Keep each copy separately and note where and when you obtained it. If you saved a witnessed admission, you can [check both final copies against it](#check-final-copies-from-two-sources). With just the two final records, an independent reviewer can [compare their signed histories](spec/tally-wire.md#compare-two-completed-records).

## Compare a witnessed admission with the voting close

If you kept a witnessed admission from before voting closed, you can check whether its entries appear in the signed final record and what happened to one ballot. Use the offline `verify-admission-dispute` command for an ordinary Format 2 test election. It verifies the signatures and election rules in both packets under the same definition pin and election code.

On the hosted voter page, save the receipt JSON while **Ballot recorded** is on screen. It contains the tracker and revision. To retain your own copy of the witnessed history, open **Keep evidence for a dispute** and select **Save witnessed record**. Keep the downloaded `witnessed-admission.sva` (the original **SVA1** bytes). Privately note **Your ballot’s position in the record** when it appears after you select Save. This zero-based position counts every log entry. Keep each ballot’s position, receipt and witnessed file together.

The witnessed history ends with the ballot just recorded. Possessing that copy may link its holder to the last ballot. The file contains encrypted choices. In this rehearsal the guardian secrets are public and permit decryption. Download only to private storage. Clearing the voter screen leaves downloaded copies on disk.

After the election, obtain the complete signed **SVT1** final record and compare it with the SVA1 you retained at admission. If you have only the JSON and the final record, use the [receipt checker](#check-a-format-2-receipt).

### Run the comparison locally

Build the verifier with `lake build safevote` in a trusted checkout. From the checkout root, use a private terminal on macOS or Linux with Python 3. Enter the public definition pin and election code from the independently confirmed election notice when the two `read` commands wait for input. The [local helper](../scripts/check-admission-dispute.py) then prompts for the position, tracker, revision and paths to the two existing files. It hides those answers as you type and sends the selector and both packets to the verifier through standard input. It writes no intermediate evidence file.

```sh
read -r PIN
read -r CODE
python3 scripts/check-admission-dispute.py "$PIN" "$CODE"
```

### Read the report

A completed comparison exits **0**, including when it finds conflicting evidence. In the [synthetic district test](../tests/test_dispute_report.ts), this report says every saved entry matches the history through voting close and the selected ballot contributed to the result.

```json
{"ballot":"counted","definitionPin":"9e600d02790a82063f046bbf98f19b8eb8f77e0d6a26ee04d9ef3a995cae06a3","electionCode":"01c0bfefc9d002bd525c3e90306b52dd29512b57d27946b6056bbf4008de4d1e","history":"consistent"}
```

| Field | Value | What the verifier found |
| --- | --- | --- |
| `history` | `consistent` | Every entry in the saved admission matches the entry at that position before the voting close. The close may cover more entries. |
| | `extends-past-close` | All overlapping entries agree. The saved admission continues past the last entry covered by the voting close. |
| | `divergent` | At least one entry in the saved admission differs from the entry at the same position before voting closed. |
| `ballot` | `counted` or `excluded` | Both records contain the same ballot entry at the supplied position. The verified final tally selected it or excluded it, respectively. |
| | `outside-close` | The witnessed ballot’s position is at or beyond the voting-close boundary. |
| | `slot-conflict` | The final record has different signed entry bytes at the witnessed position, even if the trackers match. |

Read the two fields independently. For example, a fork after your ballot can produce `divergent` and `counted` together. If the inputs fail verification or the selected position, tracker and revision fail to identify the witnessed ballot, the verifier exits **1** with one `refuse <reason>` line.

Appending `--private` after `"$CODE"` adds `firstDifference` (the earliest differing or excess zero-based position, or `null` for consistent histories) and the SHA-256 hashes `admissionSha256` and `finalSha256` of the two verified packet files. Keep these details restricted. The index and admission hash can link the report to a voter. A fresh witness signature can change a file hash while the entries still agree. Preserve both originals and their sources. Establishing which record is current, who cast a ballot, voter intent or responsibility for a conflict requires separate evidence. See the [wire specification](spec/tally-wire.md).

### Check final copies from two sources

For example, you might receive one final record from the organizer and a second from an observer who retained a copy. Keep the files as received. In your private notes, label them first and second and record who provided each copy, when, and how. Two paths can point to the same file. Only the collection history tells you whether the sources were independent. Confirm the election’s public pin and code from your trusted election notice.

Using the same witnessed SVA1, receipt and saved log position as above, run the local helper in your private terminal.

```sh
python3 scripts/check-admission-dispute.py "$PIN" "$CODE" --two-sources
```

Enter the position, tracker and revision, the SVA1 path, then the first and second SVT1 paths in the order you recorded. The prompts hide your answers. Leave a final path blank if you could not obtain that copy. The helper also marks a copy unavailable if it cannot read it within the file-size limit. An empty file that the helper can read is submitted for verification and comes back `invalid`.

Read the two `sources` in order. Each verified source tells you how its voting history relates to your admission and what happened to the selected ballot. The separate `agreement` field compares the two finals’ signed histories. Read the following table from the top.

| What you see | What it means for this case |
| --- | --- |
| A single `refuse` line | The request, shared admission or ballot selector failed. Recheck the inputs using your retained originals. |
| A verified source says `divergent`, `extends-past-close`, `slot-conflict` or `outside-close` | That final conflicts with the witnessed admission. Preserve the finding even if the other source is invalid or unavailable. |
| `agreement.status` is `conflict` | Both finals verified, but their signed histories disagree. The `reason` identifies the first conflicting boundary. This can happen even when both finals count your ballot or report the same totals. |
| A source is `invalid` or `unavailable`, with no verified conflict above | The two-source comparison is incomplete. Keep any finding from the verified source and seek a complete copy of the other record. |
| Both sources verify, both histories are `consistent` and the finals are `agreed` | The copies agree on the signed history. Read `ballot` to see whether the selected ballot counted. An excluded ballot can be consistent with both records. Agreement alone cannot establish that this is the latest record. |

A structured report exits 0 even when neither copy verifies or the two verified finals conflict. A bad shared input exits 1. The report leaves out the tracker, log position, revision and file paths. Even a ballot status can identify someone in a small group. For a confidential incident report, append `--private` after `--two-sources`. A verified source then includes its exact final-file hash and first difference, and the report includes the admission hash when at least one final verifies. These details can help someone link the submission to a voter. Keep the report, provenance notes and copies with the authorized reviewer. [Wire format and report fields](spec/tally-wire.md#compare-a-witnessed-admission-with-two-final-sources)

## Which older dispute checks does Format 2 cover?

| Question from the [Format 1 dispute tests](../tests/test_evidence.ts) | What Format 2 checks today |
| --- | --- |
| Did this ballot count? Was it replaced? | The [receipt cases](../tests/format2-receipt-cases.ts) check both revisions against a signed tally, a canvass that counted neither, an unknown tracker, mismatched revisions and invalid records. The [disposition test](../tests/test_disposition.ts) also checks log positions. An excluded ballot alone gives no reason for its exclusion. |
| Did the recorder accept a ballot at a particular position? | The [admission comparison](#compare-a-witnessed-admission-with-the-voting-close) authenticates a retained SVA1 and distinguishes a ballot outside the final voting close from a different entry at the same position. The [recording and extension checks](../tests/test_recorded.ts) verify continuity between two recording histories. |
| Can two verified records disagree despite equal totals? | The [agreement tests](../tests/test_tally.ts) detect a different voting close with the same totals, a different canvass, and reordered count rows. Renewed witness signatures can agree on the same history. A damaged second record fails verification before it can establish a conflict. |
| Can I identify the exact file or share a private incident report? | The [admission report](#read-the-report) can include hashes of both verified packets for a private reviewer. The [poll archive test](../tests/test_poll_archive.ts) separately checks an exact final record against a retained summary. |

The [two-source comparison](#check-final-copies-from-two-sources) retains a verified contradiction alongside a second source’s invalid or unavailable status. Preserve the signed originals and the source notes for any subsequent incident review.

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
