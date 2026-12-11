# Rule review for the amended tally archive

This engineering review covers one [seven-file change](https://github.com/SafeVote/safevote/compare/bd4e21683aae8c092480ff949ef29ef2c028f3fd45fd557af98b248775541a25...1530983efc5a2f98f571ecd262c44f852cc418e990020c93df5c4d231094ef2c). The base is `bd4e2168` and the candidate is `1530983e`. The [preview checklist](../developer-preview.md#before-tagging) still requires a maintainer to select a version and full candidate commit. PROOF-08 remains open for that selection. A reviewer can reuse this evidence for the same change and replay the affected proofs for any additional rule changes in the selected diff.

| Rule under review | What must hold | Evidence and claim |
| --- | --- | --- |
| Use the effective close for a scheduled amended result | In test mode, the original definition pin and election code authenticate a complete SVX1 tally. The admission timeline has exactly one signed amendment with a recognized evidence citation. Only the version-history field and closing time may change, and the closing time must increase. | [Timeline replay](../../SafeVote/Format2/DefinitionTimeline.lean) identifies the final checked definition. [The extension check](../../SafeVote/Format2/ScheduleReview.lean) restricts its changes. A citation records the authority’s stated basis. The verifier does not adjudicate that basis. |
| Use the signed dates and the approved voting boundary | Read the dates from the checked successor and the size and root from the signed voting close. Require `20 < opens` and `closes ≤ publicUntil ≤ archiveUntil ≤ Log.maxNumber`. Before the effective close, refuse `still-open`. | [Retention.check](../../SafeVote/Format2/Retention.lean) adds the SVX1 branch. The SVT1 branch still reads the original definition and voting close. The [archive host](../../remote/format2/poll-archive.ts) checks the exact record digest against the separately retained summary, and its [verifier adapter](../../remote/format2/recording.ts) compares the returned voting boundary. |
| Decide which copy the command may return | Given the caller’s observed second at or after closing, the public period includes `publicUntil`. Archive custody continues through `archiveUntil`. The next second starts review. | The three `Retention` phase theorems establish these inequalities. They prove a result for supplied numbers. Per-call wall time, the custodian’s possession of the approved summary and file availability remain external inputs. The program never deletes a copy. The independent archive recovery command checks the summary and tally in every period. |

## Replay at the candidate

The replay used macOS arm64, Lean 4.36.0, Node 24.24.0 and a disposable PostgreSQL 17.12 cluster. From the candidate checkout:

```sh
lake build SafeVote.Format2.Retention safevote
lake env leanchecker --fresh SafeVote.Format2.Retention
node tests/test_poll_retention.ts
node tests/test_schedule_install.ts
./deploy/test-postgres.sh tests/test_schedule_install.ts
```

The focused independent kernel replay exported seven roots from these namespaces.

- `DefinitionTimeline` — `verifyRows_pins`, `verifyRows_current`
- `AmendedTally.Checked` — `extends_prefix`, `once`
- `Retention` — `serving_iff`, `custody_iff`, `review_iff`

Nanoda accepted **10,413 declarations** with the [repository’s axiom policy](../../scripts/check-independent-kernel.py). The tally results establish that the final witnessed tree extends the checked canvass and covers each declared contest once. The phase theorems establish the time partition. The signed integration cases below exercise their composition with the archive command.

The two revisions also received identical bytes from the SQLite rehearsal. For `verify-retention test PIN CODE`, the input was the unsigned eight-byte big-endian value 300 followed by the same complete signed SVX1. The base returned `refuse invalid-wire` (exit 1). The candidate returned `public` (exit 0) with voting-boundary size 10, the approved root and deadlines 300 and 400.

The [ordinary regression](../../tests/test_poll_retention.ts) retained the scheduled SVT1 behavior. The [supervised amended test](../../tests/test_schedule_install.ts) exercised two distinct revision-one receipts from opposite sides of the extension. Both matched the same witnessed size-13 final tally, which counted two Yes votes. Receipt verification was already in the base. The new [archive cases](../../tests/amended-retention.ts) refused service at the old closing second 200 and at 249, served the exact bytes at the effective close 250 and public cutoff 300, reported archive at 301 and 400, and reported review at 401. After observing 401, a new invocation given 300 served the same bytes. Recovery still returned the approved bytes after loss of the office copy. A wrong digest in the supplied summary released zero bytes. The verifier also refused an altered count body, a mismatched voting head and an unsupported amendment history.
