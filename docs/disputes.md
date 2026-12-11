# Check a disputed receipt offline

**You saved two receipts. Did both votes count?** In the [library vote](../examples/sv2/rehearsal/), you chose **Yes**, then replaced it with **No**. Both ballots appear in the signed record. Only **No** counted.

Your receipt gives you a tracking code. The signed record tells you [which ballots counted](spec/tally-wire.md#check-which-ballots-counted). You can check both on your own computer without uploading either file.

**Lost the reply before you got a receipt?** Keep your browser’s site data. Return to the same voter site and browser profile, enter your original code and reopen the assignment. Choose [**Check the record**](../ui/format2-voter/README.md#if-you-lose-your-connection). If your exact signed ballot appears at the expected position, you can save your receipt without resending your ballot.

If the first record verifies but doesn’t confirm your ballot, you can [compare it locally with a separately obtained voting history](../ui/format2-voter/README.md#compare-another-record) (`.sva`). Even an exact match in that file opens a review without issuing a receipt. The offline checker below requires one.

If you see **The signed records disagree**, open **Keep both records** and select **Save the first record**. Keep both files private and note their sources, both findings and the first differing position. Tell the organizer what you see before selecting **Close and keep my saved ballot**.

## Check a Format 2 receipt

Keep the original receipts, signed record and election notice. Work on copies. Keep your receipts and any report private. If you need help, never send your voting key, recovery file, passphrase or ballot choices.

1. Run `make receipt` from a trusted copy of SafeVote. Open the [offline checker](../ui/receipt/README.md) at `build/web/remote/offline.html` from disk. You can copy that one file to another computer.
2. Enter the **Definition pin** and **Election code** you saved at setup or confirmed through a separate trusted source. Codes copied from the disputed files alone can’t confirm you have the right election.
3. Choose the final record (`.svt`) and your receipt (`.json`). Select **Check my receipt**. If you voted again, select **Check another receipt** from the result and choose the later receipt. The checker keeps both codes and verifies the same record again.

The checker recounts the election and looks for your tracking code and ballot revision in the signed record.

| What you see | What to do |
| --- | --- |
| **Your ballot counted** | This ballot contributed to the result. The receipt itself doesn’t show your choice. |
| **Recorded, but not counted** | The checker found your ballot. If you voted again, check the later receipt. If you expected this ballot to count, ask the organizer why it was excluded. |
| **Tracker not found** | A recorded ballot should still appear after a replacement. Keep the receipt and verified record and ask the organizer to investigate privately. |
| **Receipt does not match** | Check that the receipt, codes and record belong to the same election. The codes or ballot revision may differ. |
| **Record not verified** or **Could not complete the check** | No ballot status is available. Check both codes, try again with a complete copy of the record and keep the failed copy too. |

To see both outcomes from the library vote in the terminal, run `make verify`.

**What if two copies of the record disagree?** Keep each copy separately and note where and when you obtained it. If you saved a witnessed admission, you can [check both final copies against it](#check-final-copies-from-two-sources). With just the two final records, an independent reviewer can [compare their signed histories](spec/tally-wire.md#compare-two-completed-records).

## Compare a witnessed admission with the voting close

If you saved a witnessed voting history, you can check whether its entries appear in the signed final record and what happened to one ballot. Use the offline `verify-admission-dispute` command for an ordinary Format 2 test election. It verifies the signatures and election rules in both packets under the same definition pin and election code.

On the hosted voter page, save the receipt JSON while **Ballot recorded** is on screen. It contains the tracker and revision. To retain your own copy of the witnessed history, open **Keep evidence for a dispute** and select **Save witnessed record**. Keep the downloaded `witnessed-admission.sva` (the original **SVA1** bytes). Privately note **Your ballot’s position in the record** when it appears after you select Save. This zero-based position counts every log entry. Keep each ballot’s position, receipt and witnessed file together.

If you used [**Check the record**](../ui/format2-voter/README.md#if-you-lose-your-connection) after a lost reply, the file may include later ballots. Use the position shown on screen to identify yours.

Keep the download private. It can link you to your ballot, and the rehearsal’s public guardian secrets can reveal encrypted choices. Clearing the voter screen leaves downloaded copies on disk.

After the election, obtain the complete signed final record and compare it with the SVA1 you saved. An ordinary count uses **SVT1**. A count under amended rules uses **SVX1**. If you have only the JSON and the final record, use the [receipt checker](#check-a-format-2-receipt).

For an election with amended rules, use the [SVX1 comparison](spec/amended-tally-wire.md#compare-a-witnessed-admission-with-an-amended-tally). A `selected` result identifies the ballot chosen at canvass. An amendment can still void a particular contest. Restoring the contest later leaves those earlier votes void. The [signed example](../tests/test_amended_dispute.ts) includes a selected ballot with no surviving contest parts.

### Run the comparison locally

Build the verifier with `lake build safevote` in a trusted checkout. From the checkout root, use a private terminal on macOS or Linux with Python 3. Enter the public definition pin and election code from the independently confirmed election notice when the two `read` commands wait for input. The [local helper](../scripts/check-admission-dispute.py) then prompts for the position, tracker, revision and paths to the two existing files. It hides those answers as you type and sends the selector and both packets to the verifier through standard input. It writes no intermediate evidence file.

```sh
read -r PIN
read -r CODE
python3 scripts/check-admission-dispute.py "$PIN" "$CODE"
```

For an amended count, use the same independently confirmed pin and code. Run this command in place of the last line above.

```sh
python3 scripts/check-admission-dispute.py "$PIN" "$CODE" --amended
```

Enter the position, tracker and revision when prompted. Give the path to the saved SVA1 first and the signed SVX1 second. The two-source comparison is available only for ordinary counts.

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
| `ballot` | `counted` | The ordinary count included the ballot you saved. |
| | `selected` | The amended count chose this ballot. Check the amendments to see which contests still contributed. All of them may have been voided. |
| | `excluded` | The final record contains the same ballot at that position and the count left it out. |
| | `outside-close` | The witnessed ballot’s position is at or beyond the voting-close boundary. |
| | `slot-conflict` | The final record has different signed entry bytes at the witnessed position, even if the trackers match. |

Read the two fields independently. For example, a fork after your ballot can produce `divergent` and `counted` together. If the inputs fail verification or the selected position, tracker and revision fail to identify the witnessed ballot, the verifier exits **1** with one `refuse <reason>` line.

Appending `--private` at the end of either command adds `firstDifference` (the earliest differing or excess zero-based position, or `null` for consistent histories) and the SHA-256 hashes `admissionSha256` and `finalSha256` of the two verified packet files. Keep these details restricted. The index and admission hash can link the report to a voter. A fresh witness signature can change a file hash while the entries still agree. Preserve both originals and their sources. Establishing which record is current, who cast a ballot, voter intent or responsibility for a conflict requires separate evidence. See the [wire specification](spec/tally-wire.md).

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

## Which questions can the evidence answer?

| Your question | What the checks establish |
| --- | --- |
| Did this ballot count? Was it replaced? | The [receipt cases](../tests/format2-receipt-cases.ts) check both revisions against a signed tally, a canvass that counted neither, an unknown tracker, mismatched revisions and invalid records. The [disposition test](../tests/test_disposition.ts) also checks log positions. An excluded ballot alone gives no reason for its exclusion. |
| Did the recorder accept a ballot at a particular position? | The [admission comparison](#compare-a-witnessed-admission-with-the-voting-close) authenticates a retained SVA1 and distinguishes a ballot outside the final voting close from a different entry at the same position. The [recording and extension checks](../tests/test_recorded.ts) verify continuity between two recording histories. |
| Can two verified records disagree despite equal totals? | The [agreement tests](../tests/test_tally.ts) detect a different voting close with the same totals, a different canvass, and reordered count rows. Renewed witness signatures can agree on the same history. A damaged second record fails verification before it can establish a conflict. |
| Can I identify the exact file or share a private incident report? | The [admission report](#read-the-report) can include hashes of both verified packets for a private reviewer. The [poll archive test](../tests/test_poll_archive.ts) separately checks an exact final record against a retained summary. |

The [two-source comparison](#check-final-copies-from-two-sources) preserves a verified contradiction alongside an invalid or unavailable second copy. For incident review, retain the signed originals, election notice, source notes, verifier version and time of the check. Share them through a confidential channel with an independent reviewer who can repeat the check.
