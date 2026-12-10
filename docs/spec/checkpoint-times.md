# Inspect the signed times on two matching records

Two copies can describe the same election even if a witness signed one
of them later. Keep the times for each copy separate. They answer “When
did these signers say they saw this tree?” A valid signature cannot tell
you if a newer tree exists.

## Try the signed examples

Run `make comparison-examples` from the repository root. It creates a new
folder under `build/` and prints eight commands you can run directly.
Each subfolder includes individual public packets, the test pins in
`pins.json` and paired CLI inputs. All keys and records are synthetic.

| Example | Expected outcome |
| --- | --- |
| `renewed.pair` | Match with different final witness times |
| `different-count-order.pair` | `refuse log.tally-conflict` |
| `same-record.pair` | Match with identical times |
| `different-decision.pair` | `refuse log.canvass-conflict` despite identical totals |
| `wrong-total.pair` | `refuse tally.combine` because one record fails its own recount |
| `two-quorums.pair` | Different pairs of witnesses signed the same final checkpoint |

For the last pair, the generator also prints two [review commands](review-policy.md).
The first window ends one second too early for the second quorum and
returns `satisfied: false`. Extending the window by one second returns
`satisfied: true`. Both recounts agree in either run.

These pins come from the test fixtures. In a real comparison, authenticate
the pins separately from the sources of both records.

## Run the check

Run `make verify-agreement-report` for synthetic records, or supply the
same independently trusted mode and pins and binary pair as for the short
[SVT1](tally-wire.md#compare-two-completed-records) or
[SVX1](amended-tally-wire.md#compare-two-completed-records) comparison.
Choose the command for the expected record format.

```sh
.lake/build/bin/safevote verify-agreement-report test PIN CODE < pair.svt
.lake/build/bin/safevote verify-amended-agreement-report test PIN CODE < pair.svx
```

Both recounts and all agreement checks must succeed. Any failed check
returns the same `refuse <code>` as the short command with no partial
report. Success prints a single JSON line.

## Read the report

`left` and `right` follow the caller's packet order. Each has two objects.

- `throughCanvass` covers the log **including** the canvass close entry.
  The tally's `canvassRoot` ends immediately **before** that entry.
- `final` also covers the ordered count entries.

Each object has these fields.

| Field | Meaning |
| --- | --- |
| `origin` | Pinned log origin as lowercase hex bytes |
| `size`, `root` | Entry count and lowercase hexadecimal tree root |
| `intakeSignedAt` | POSIX seconds signed by the intake |
| `witnesses` | All counted witnesses in policy order |
| `witnesses[].index`, `.name`, `.signedAt` | Zero-based policy index, name as lowercase hex bytes and signed POSIX seconds |

Keep raw integer seconds when a date is outside the host's display range.
Two matching trees can have different valid witness sets and times. Do
not collapse those into one “last updated” date. The [test records](../../tests/test_agreement_report.ts)
exercise a renewed signature in both input orders.

## Show the source separately

A host should label each copy with how it was obtained and the local
retrieval time. These are host observations. The signed log origin is
shared by both copies and cannot identify which mirror supplied either
one. A file modification date cannot stand in for a signing or retrieval
time. An accurate display keeps these distinctions visible.

- **Records match** means both replays passed and their signed histories agree.
- **Records differ** requires a conflict between two verified histories.
- **Could not compare** covers unreadable input, an invalid record, a
  timeout or cancellation. Clear any previous result when either input
  or either pin changes.

This report applies no clock check. The separate [review operation](review-policy.md)
accepts a trusted window and optionally requires signed deliveries. Source independence requires separate
evidence about the operators and delivery paths. Neither is inferred by
this verifier.
