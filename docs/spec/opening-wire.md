# Checking opening evidence with SVO1

An observer can check which guardians demonstrated possession of their shares and how much of the witnessed log the canvass team certified as ballot-free. Use the definition pin and election code obtained independently of the file.

```sh
make verify-opening
.lake/build/bin/safevote verify-opening test PIN CODE < opening.svo
```

Replace `PIN` and `CODE` with the original 64-digit hex values. Choose the expected mode, `test` or `live`, before reading the file. The [signed example](../../tests/opening-fixture.ts) uses test mode.

## Packet

All numbers are unsigned 32-bit big-endian words. Each frame starts with one word giving the byte length of its contents. The entire file including framing is limited to 16 MiB.

1. Four ASCII bytes `SVO1`.
2. One word giving the number of statement bodies, at most 128.
3. One framed [SVA1 admission snapshot](admission-wire.md) including its signed checkpoint.
4. One frame per supported version 1 readiness or zero-report entry in log order, each at most 1 MiB.

The [Lean reader](../../SafeVote/Format2/OpeningReport.lean) checks the admission snapshot against both pins. It derives the roster, ceremony keys and statement positions from that snapshot. The [scan](../../SafeVote/Format2/OpeningEvidence.lean) pairs each statement with its entry, checks the signatures and checks the proofs or covered prefix. It refuses missing or extra bodies, duplicate entries and trailing bytes. Reaching the guardian threshold never stops the scan.

[Lean proves](../../SafeVote/Format2/OpeningExact.lean) that any nonempty suffix on an accepted packet forces refusal under the same mode and pins, even below quorum. The [CLI test](../../tests/test_report_suffix.ts) repeats an entire readiness frame with the declared count unchanged. The binary reply gives `invalid-wire` up to 16 MiB and `limits.exceeded` above it.

## Reading the result

A successful response is a UTF-8 JSON object. A refusal is `refuse <code>`. The CLI adds a final newline and exits with status 1 on refusal.

| Field | Meaning |
| --- | --- |
| `root`, `size` | Hex root and entry count of the witnessed checkpoint |
| `guardians` | Distinct one-based indices of guardians with verified statements, in log order |
| `threshold` | Number of guardians required by the locked definition |
| `quorum` | Whether the verified statements reach that threshold |
| `zeroReports` | Signed statements in log order. Each `position` is the zero-based index of the statement. Its `size` counts entries from the start of the log covered by the statement. |

A report at position 8 with size 7 covers entries 0 through 6. Entry 7 may already be a ballot. An empty list means there was no supported statement of that kind. The [three signed checkpoints](../../tests/test_opening.ts) show a valid history with no statements, one guardian below threshold, and a quorum with one zero report. A quorum describes the evidence at that checkpoint. The election authority still sets its own opening policy and must establish freshness.

## Stopped test opening review

For the developer rehearsal the start authority supplies the independently reviewed definition pin, election code and **current witnessed size and root**. Confirm that the authority permits starting at precisely that head, with intake still stopped during review. If that decision is unavailable, withdrawn or the head moves, obtain a new decision. Reading the four values from the submitted file cannot establish its currency.

```sh
node scripts/rehearse-opening.ts current.svo PIN CODE CURRENT_SIZE CURRENT_ROOT --authorize-start
```

The script calls `safevote check-opening-start test PIN CODE` with the same SVO1 bytes. Lean returns only the authenticated `root` and `size` after the [complete-evidence check](../../SafeVote/Format2/OpeningReport.lean) passes. This check requires the guardian threshold and a signed zero report as the last entry, covering every entry before itself. Thus a valid older zero statement can appear in the public report and still fail this opening review. Success prints a review result and leaves the recorder stopped. Selection of the authority, independent communication, holding intake stopped and the eventual operational start remain external.

To generate a new public test packet, run `node tests/generate-views.ts --independent-opening current.svo` with an unused output filename. It prints the fixture pins and head for comparison. The external start authority must still confirm them.

The [signed rehearsal](../../tests/independent-opening.ts) enrolls distinct row keys held by two guardian processes and a canvass process. Each replays the witnessed admission packet with Lean under its supplied pins and compares the requested head before producing a row. Each guardian independently generates a readiness proof for its fixture share. The canvass producer signs the derived size and root only for a ballot-free history. The coordinator witnesses the assembled entries and checks the final SVO1. The synthetic polynomial is public, and all processes and the simulated authority run on the same machine.
