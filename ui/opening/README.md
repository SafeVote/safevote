# Check opening evidence offline

Use the Format 2 developer preview, `opening.html`, to see which guardians proved they held their key shares and which entries the canvass team certified were free of ballots. The file stays on your device. You can check a snapshot before every guardian has reported.

## Check a snapshot as an observer

1. Open a trusted copy of `opening.html` in Chromium or WebKit. You can open it directly from disk while offline. If you need a copy, [build the checker](#try-the-four-examples).
2. Get the expected **Election mode**, original **Definition pin** and **Election code** through a trusted channel independent of the `.svo` file. For example, use the details you recorded at the election setup meeting. Each code has 64 characters using digits 0–9 and lowercase letters a–f.
3. Choose **Test** for a rehearsal or **Live** for a record you expect to be live. Enter both codes. Keep the expected mode and codes fixed if verification fails.
4. Under **Opening evidence (.svo)**, choose one complete file, up to 16 MiB. Select **Check evidence**.
5. If you see **Signed snapshot verified**, record the **Checkpoint root** and **Entries in the snapshot** with your findings. Compare both with the checkpoint other observers witnessed. If the counts match but the roots differ, keep both copies and report the discrepancy.

**Cancel check** stops the current check and keeps your inputs for another attempt. Changing any input clears the previous result. Use **Clear all** before changing elections.

## Try the four examples

With the [development tools](../../docs/development.md) and [Wasm prerequisites](../../wasm/README.md) installed, run this from the repository root.

```sh
make wasm-opening opening-examples
```

Open `build/wasm/opening.html`. The command prints a new `build/opening-…` folder. For this exercise, open its `pins.json`, choose **Test**, and copy the values of `definitionPin` and `electionCode` into the matching fields. Leave those details in place and select **Check evidence** after choosing each file.

| File | What you should see |
| --- | --- |
| `1-before.svo` | The 7-entry snapshot verifies. It contains no readiness statements or zero reports. |
| `2-first-guardian.svo` | The 8-entry snapshot verifies. Guardian 1 has reported. Two are required, so **Readiness quorum** is **Not met**. |
| `3-quorum.svo` | The 10-entry snapshot verifies. Guardians 1 and 2 meet the threshold. The zero report at position 8 covers the first 8 entries. |
| `4-missing-body.svo` | **Opening evidence could not be verified**. The verifier returns `row.missing` because a signed statement is missing from the file. |

The first and fourth examples show why completeness matters. The first checkpoint contains no readiness entries. The fourth checkpoint names a statement that the checker cannot inspect.

![The verified third example shows two guardians and a zero report for the first eight entries.](../../docs/screenshots/opening.png)

## What the result establishes

**Guardian numbers** start at 1. Each guardian counts once toward the threshold in the election definition. A verified quorum describes the proofs in this snapshot. It cannot tell you whether the guardians are still available.

**Zero reports** use log positions starting at 0. The third example covers positions 0 through 7. The report itself is at position 8 and says nothing about later entries. A snapshot without a zero report gives you no such certification.

The checker cannot establish when the statements were made or whether a newer checkpoint exists. Follow the election authority’s procedure for confirming freshness and deciding whether voting may open.

If the verifier refuses a file, save the **Verifier response**, recheck both codes and the mode, and request a complete copy from the publisher. If you see **The check could not finish**, retry with the original file or reopen the checker. Neither outcome confirms readiness.

See the [SVO1 packet limits and command-line check](../../docs/spec/opening-wire.md) for the exact fields and refusal format. Run `make wasm-opening-test` for the [session tests](test-session.ts) and [offline browser checks](test-browser.ts).
