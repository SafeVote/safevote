# Did my ballot count?

Check your saved receipt against the final election record offline. Both files stay on your computer. Your receipt doesn’t show your choice.

Choose **English** or **Español** at the top of the checker. You can switch languages without losing the files or result. The checker opens in English each time.

Para usar el verificador en español, selecciona **Español** en la parte superior. Puedes cambiar de idioma sin perder los archivos seleccionados ni el resultado. Cada vez que abras la página, se mostrará primero en inglés.

## Check your receipt

1. Open `offline.html` in Chromium or WebKit. If you need a copy, [build the checker](#build-and-test-the-checker).
2. Enter the **Definition pin** and **Election code** you saved at setup or got separately from a trusted source. Each has 64 characters, using digits 0–9 and lowercase letters a–f.
3. Choose the signed **Final record (.svt, .svx, .svu)** and **Your receipt (.json)** from the same election.
4. Select **Check my receipt**. When the check finishes, focus moves to the result.

To check a later ballot, select **Check another receipt** below the result. The old receipt and tracker clear before the file picker opens. Choose your later receipt and select **Check my receipt**. Both election codes and the final record stay selected. The checker reads and verifies the record again.

Use **Clear all** before leaving a shared computer. This clears the form and result. Your files stay on disk.

## What does the result mean?

| On your screen | What to do |
| --- | --- |
| **Your ballot counted** | The verified tally includes this ballot. Keep your receipt private. |
| **Selected for the listed contests** | In an amended election, this revision contributed to each listed contest. The record keeps your marks private. |
| **Selected, with no surviving contest parts** | The canvass selected this revision, but later rules voided every part. No contest total includes a part from this ballot. |
| **Recorded, but not counted** | Your ballot appears in the record. If you replaced it, check your later receipt. |
| **Tracker not found** | The record passed verification, but your tracker is missing. Keep both files and ask the organizer to investigate. |
| **Record not verified** | No ballot status is confirmed. Check both codes and try again with the complete signed record. |

## Try both receipts from the library vote

Open the [example files](../../examples/sv2/rehearsal/). Copy the contents of `definition.txt` and `election.txt` into the two code fields, in that order. Choose `record.svt` as the final record.

Check `receipt-1.json` first. The original ballot was recorded but left out of the count. From the result, press Tab to reach **Check another receipt** and press Enter. Choose `receipt-2.json`, then press Tab and Enter to check it. The replacement counted. If Tab skips buttons in Safari on a Mac, use Option-Tab.

## Try an open count

Use the [two codes](../../examples/sv2/exchange/open-pins.txt) in order
and select [open.svu](../../examples/sv2/exchange/open.svu). Check the
[first receipt](../../examples/sv2/exchange/open-receipt-1.json), then
the [replacement](../../examples/sv2/exchange/open-receipt-2.json).
Only the replacement counted. Both results show the same final checkpoint.

In this election, guardians shuffle the sealed ballots before opening
them. Your checker verifies the shuffle and the totals. It uses your
receipt to find out whether your ballot entered the count. The result
doesn’t show how you voted.

## What the checker verifies

The checker opens both files on your device and compares the election codes. Lean verifies the complete signed record and tally, then looks up your tracker and revision. The result shows your ballot’s status and the signed checkpoint it was checked against. [Receipt checker](session.ts).

The [browser](host.tsx) runs Lean locally. It accepts ordinary SVT1 and amended SVX1 records up to 16 MiB, open SVU1 records up to 82 MiB and receipts up to 4 KiB. The [open receipt lookup](../../SafeVote/Format2/OpenReceipt.lean) checks the entire record before reporting a status, even if your tracker appears earlier in the file. For an amended record, enter the **original** definition pin and election code. The [amended receipt lookup](../../SafeVote/Format2/AmendedReceipt.lean) checks the complete count under those pins before looking up your tracker and revision. The screen shows which contests retained your part and the signed final checkpoint. Selection alone can leave a ballot with no surviving parts.

## Build and test the checker

Run `make receipt` from the repository root. Open `build/web/remote/offline.html` directly or copy that one file to another computer. Use a trusted copy. Anyone who replaces the whole page can also replace its built-in script checks.

Run `make receipt-test` for the session tests and both browser engines. Use `SV_A11Y=1 make receipt-test` to include accessibility checks. Keep the private draft module, test generator, server and TypeScript protocol implementations out of this build.

## Compare two witnessed voting histories in a terminal

For a Format 2 test election, obtain the definition pin and election code independently.
Get a current office approval fingerprint for each observer from the office and its
independent reviewer. Collect the corresponding approval files and SVJ1 histories
from two separately operated sources. A fingerprint taken from the downloaded files
cannot establish which observer is currently authorized.

After `make build`, run this offline on the computer holding your receipt:

```sh
node scripts/check-receipt-sources.ts PIN CODE receipt.json \
  FIRST_FINGERPRINT first-approval.json first.svj \
  SECOND_FINGERPRINT second-approval.json second.svj final.svt
```

`checkpoints` reports agreement, which copy extends the other, a conflict between
authenticated entries, or an unavailable comparison. Each source reports whether
your tracker and revision are present in its voting history. A tracker can appear on
both sides of a conflict. A missing or invalid copy leaves the result for the other
source available. The checker requires distinct observer identities, source labels
and keys. Independent custody and current approvals must be confirmed separately.

Supply `--trusted-clock` before the election pins only after synchronizing this
computer's clock with the rehearsal time source. Each observer's collection and
witness quorum must be within 300 seconds before or 30 seconds after the sampled
UTC second (`timeCheckedAt`). Without clock confirmation, or after an observed clock rollback during the
check, the time status is unknown. A stale signed copy can still establish
inclusion. A newer unseen history is always possible.

The optional final SVT1 or SVX1 file supplies a separate decision for that particular record. For an amended record, `selected` means this revision contributed to at least one contest and `selected-empty` means it contributed to none. Agreement on two pre-close histories alone cannot decide which ballot
counted or link a separately supplied final record to either history. Use the
[admission dispute check](../../docs/disputes.md) with the saved position to check
that link. The command prints statuses and the time used, with exit code 1 for conflicting
or unavailable checkpoints.
