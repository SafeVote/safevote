# Did my ballot count?

Check your saved receipt against the final election record offline. Both files stay on your computer. Your receipt doesn’t show your choice.

Choose **English** or **Español** at the top of the checker. You can switch languages without losing the files or result. The checker opens in English each time.

Para usar el verificador en español, selecciona **Español** en la parte superior. Puedes cambiar de idioma sin perder los archivos seleccionados ni el resultado. Cada vez que abras la página, se mostrará primero en inglés.

## Check your receipt

1. Open `offline.html` in Chromium or WebKit. If you need a copy, [build the checker](#build-and-test-the-checker).
2. Enter the **Definition pin** and **Election code** you saved at setup or got separately from a trusted source. Each has 64 characters, using digits 0–9 and lowercase letters a–f.
3. Choose the signed **Final record (.svt)** and **Your receipt (.json)** from the same election.
4. Select **Check my receipt**. When the check finishes, focus moves to the result.

To check a later ballot, select **Check another receipt** below the result. The old receipt and tracker clear before the file picker opens. Choose your later receipt and select **Check my receipt**. Both election codes and the final record stay selected. The checker reads and verifies the record again.

Use **Clear all** before leaving a shared computer. This clears the form and result. Your files stay on disk.

## What does the result mean?

| On your screen | What to do |
| --- | --- |
| **Your ballot counted** | The verified tally includes this ballot. Keep your receipt private. |
| **Recorded, but not counted** | Your ballot appears in the record. If you replaced it, check your later receipt. |
| **Tracker not found** | The record passed verification, but your tracker is missing. Keep both files and ask the organizer to investigate. |
| **Record not verified** | No ballot status is confirmed. Check both codes and try again with the complete signed record. |

## Try both receipts from the library vote

Open the [example files](../../examples/sv2/rehearsal/). Copy the contents of `definition.txt` and `election.txt` into the two code fields, in that order. Choose `record.svt` as the final record.

Check `receipt-1.json` first. The original ballot was recorded but left out of the count. From the result, press Tab to reach **Check another receipt** and press Enter. Choose `receipt-2.json`, then press Tab and Enter to check it. The replacement counted. If Tab skips buttons in Safari on a Mac, use Option-Tab.

## What the checker verifies

The [checker](session.ts) compares both codes, [verifies the signed record and tally](../../SafeVote/Format2/Disposition.lean), then matches the tracker and ballot revision. The [result](view.tsx) cannot explain an exclusion or missing tracker, identify the receipt owner or tell you whether a newer record exists.

The [browser](host.tsx) runs Lean locally and accepts Format 2 SVT1 records up to 16 MiB and receipts up to 4 KiB.

## Build and test the checker

Run `make receipt` from the repository root. Open `build/web/remote/offline.html` directly or copy that one file to another computer. Use a trusted copy. Anyone who replaces the whole page can also replace its built-in script checks.

Run `make receipt-test` for the session tests and both browser engines. Use `SV_A11Y=1 make receipt-test` to include accessibility checks. Keep the private draft module, test generator, server and TypeScript protocol implementations out of this build.
