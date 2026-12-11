# Indexed admission on a signed 32-registration roll

Run `make indexed-roll-test` with the repository's pinned Node and Lean versions. The [generator](../../tests/generate-views.ts) creates three fresh synthetic elections. Each has 16 West registrations in the ward and 16 East registrations in the annex. Four people from each unit cast in alternating log order. The remaining 24 registrations have no ballot. The generator signs each policy into its definition before the ceremony and lock. Both scans receive the same packet, pins and signed limits for each comparison.

The [compiled driver](../../tests/IndexedRoll.lean) authenticates the roll, ceremony, lock and checkpoint with `Audit.verify`. It runs the single-pass `Audit.scanAccounts` and the original `Audit.checkAccounts` on the authenticated changes. For each of the 32 handles it then compares the indexed account to `Audit.replay` and checks the expected style, unit, current credential, amendment position, cutoff, revisions and occupied state.

| Signed policy | History of the first West voter | Expected final state |
| --- | --- | --- |
| `none` | Votes once, then receives a replacement credential with `keep-earlier`. | One ballot, new credential, occupied slot, no cutoff. |
| `last-counts` | Votes twice on the original credential. | Two consecutive revisions, original credential, occupied slot, no cutoff. |
| `reissue` | Votes once, receives a replacement credential with `void-earlier`, then votes again. | Two consecutive revisions, new credential, occupied slot, cutoff at position 11. |

## First refusal

The driver retains the signed entries and pinned definition. It restores one detached input at a time. A faulty earlier East ballot precedes the faulty West ballot in the log even though West comes first on the roll.

| First outstanding fault | Public indexed refusal |
| --- | --- |
| Last leaf omitted from the roll | `roll.root` |
| Wrong credential for the last registration | `row.body-digest` |
| Wrong part for the earlier East ballot | `ballot.part` |
| Wrong credential for the later West ballot | `row.body-digest` |
| One unused ballot attachment | `encoding.shape` |

The original reference stage checks the attachment count before per-leaf replay. With the surplus attachment it returns `encoding.shape` for every combined admission case. After removing the surplus, the reference visits the West registration first and returns `row.body-digest`. The public indexed path returns `ballot.part` for the earlier East ballot. Both reject those inputs.

## Desktop measurements

The readings below used an Apple M5 Max on macOS 27.2.1 with Node 24.24.0 on 11 December 2026. Each reading times a single native admission scan after the full history was authenticated. The indexed scan ran first. Other work ran on the host. Each fresh run generates new signing keys and packet hashes.

| Policy | Signed rows | Ballots | Indexed ms | Reference ms | SVA1 SHA-256 |
| --- | ---: | ---: | ---: | ---: | --- |
| `none` | 16 | 8 | 257 | 303 | `e142ab14d3883097de8805059996ec3aefdc73f175b86fccf538fae90d75896e` |
| `last-counts` | 16 | 9 | 297 | 374 | `51e1484675867c86ab5a8f9616f740714b421db9330e9dd44c5818f3e8fbdf87` |
| `reissue` | 17 | 9 | 729 | 1062 | `dabc0211db141cd2ed753212c923362604f4e1c4e391cf86da8261d4ce4b3960` |
