# SVU2 single-unit mix rehearsal

SVU2 carries one integer-suite test election from its witnessed canvass close through a signed count and events export. The verifier derives one mix unit from the counted ballots and checks the [detached version 2 shuffle proofs](mix-files.md). The regular open-tally reader uses SVU1. SVU2 is a separate, bounded, in-memory rehearsal.

## Byte envelope

Start with the four ASCII bytes `SVU2`. Every count is an unsigned 32-bit big-endian integer. Every frame is a count of bytes followed by exactly that many bytes. A signed row occupies two frames, its entry followed by its body. Read these sections in order and require end of input after the last frame. [Lean reader](../../SafeVote/Format2/MixPacket.lean)

| Section | Bytes in wire order |
| --- | --- |
| Counts | Five counts giving the number of sum rows, mix stages, guardian openings, ballot reports and open count rows |
| Election | Two frames containing the closed SVT1 history and the witnessed final tally note |
| Sum rows | One signed row per sum |
| Mix stages | Per stage, one signed row, output chunk count and frames, then proof chunk count and frames. Position supplies each zero-based proof chunk index |
| Guardian openings | Per opening, one signed row, chunk count and chunk frames |
| Ballot reports and open counts | One signed row per ballot report, then one per open count |
| Events export | Four frames containing the exact UTF-8 file including its final LF, export entry, export body and later checkpoint placement proof |

The five counts sum to at most 256. Stages, openings and ballot reports each have a ceiling of 64. A stage or opening carries up to 64 output or guardian chunks of at most 16 MiB each. A stage can frame at most 53 proof chunks of at most 1 MiB each. Its signed descriptor further fixes the exact proof dimensions, byte length and chunk root.

Tally attachments share 64 MiB. Individual entries are at most 65,535 bytes. Stage and opening bodies are limited to 1 MiB, ballot reports to 16 MiB, and count bodies to 64 MiB. The history and events file each have a 16 MiB limit, the tally note and export body each have a 1 MiB limit, and placement has a 1,052,960-byte limit. The complete envelope is capped at 104,927,519 bytes. These are allocation ceilings for this reader. [Field limits](../../SafeVote/Format2/MixPacket.lean)

## What the signatures cover

The open count's SHAKE256 fingerprint continues from the canvass through each sum entry and body. For each mix stage it takes the signed entry and body, the output chunk bytes in order, then the detached proof bytes in order. Guardian openings, including their chunks, and signed ballot reports follow. The framing lengths and inferred chunk indices are transport metadata. The verifier checks the signed sum against the opened ballots and the reported totals. [Count replay](../../SafeVote/Format2/MixReports.lean)

The rehearsal has 13 entries at canvass close and 21 through the open count. Its counted choices are one Yes and one write-in for A. Lean reproduces the events file from those 21 ordered entries and compares every byte. It verifies the canvass signature on the file digest, the export entry's inclusion at index 21 and consistency with the later 22-entry checkpoint. The controls exercise changed proof bytes, an omitted proof in the count fingerprint, changed totals, a missing final LF, a different signer and a reordered log prefix. [Packet controls](../../tests/MixPacket.lean) · [Signed export controls](../../tests/mix-file-export.ts)

## Run the rehearsal

`make mix-file-test` runs the standalone check. To keep a fresh election and compare its verified events with the independently generated file, run these commands from the repository root. The two hex arguments are the definition pin and election code supplied separately to the verifier.

```sh
lake build safevote-mix-test
dir=$(mktemp -d)
node tests/mix-packet.ts "$dir"
.lake/build/bin/safevote-mix-test "$(cat "$dir/pin.hex")" "$(cat "$dir/code.hex")" \
  < "$dir/record.svu2" > "$dir/verified-events.json"
cmp "$dir/events.json" "$dir/verified-events.json"
```

## A complete 65-voter count

`make county-packet-test` builds three fresh elections. They cover two
voters, 65 voters split into two groups, and 65 voters split into five
groups. Each voter has a separate credential and casts once. There is one contest with three named candidates and one write-in
slot. The final voter writes in A. The other voters select Kim.

The [county producer](../../tests/county-packet.ts) carries the same
election through both closes, the sum, two independent signed shuffles,
two guardians' openings, the ballot reports, the open count and the events
export. The [verifier](../../SafeVote/Format2/MixReports.lean) selects
the counted inputs under the caller's workload and then applies the
same checks to both workloads. The Lean theorem
`MixPacket.Checked.countySource` ties the shuffle input to the counted
ballots in the signed history.

| Rows per group | Totals from each path | Write-in | Entries through close | Through count | Including export |
| --- | --- | --- | ---: | ---: | ---: |
| 1, 1 | 1, 0, 0, 1 | A received 1 | 11 | 19 | 20 |
| 1, 64 | 64, 0, 0, 1 | A received 1 | 74 | 82 | 83 |
| 16, 16, 16, 16, 1 | 64, 0, 0, 1 | A received 1 | 74 | 85 | 86 |

The five-group case tests a final chunk with a single ballot. Both
mixers, both guardians and the five signed ballot reports use the same
boundaries. The three extra reports move the export checkpoint from
83 to 86. Each shuffle still has a single proof over all 65 rows.
Swapping two output chunks must fail with `row.body-digest`. Presenting
the first signed report in the second position must fail with `tally.input`.

The [native test](../../tests/CountyPacket.lean) checks all registered,
cast, counted and reported ballots. It requires an exact match to the
independently generated events file. Truncation, a different election
code and a changed proof must return `invalid-wire`, `lock.code` and
`row.body-digest`, respectively. The ordinary reader refuses the 65-voter
case with `limits.exceeded`. To retain and replay one election, run

```sh
make county-history-drivers
lake build safevote-mix-test
dir=$(mktemp -d)
node tests/generate-views.ts --county-packet 65 "$dir"
.lake/build/bin/safevote-mix-test --county "$(cat "$dir/pin.hex")" "$(cat "$dir/code.hex")" \
  < "$dir/record.svu2" > "$dir/verified-events.json"
cmp "$dir/events.json" "$dir/verified-events.json"
```

Use `--county-aligned 65` in place of `--county-packet 65` for five groups.

The county reader keeps all SVU2 envelope limits described above, including
the 16 MiB nested history and 64 MiB attachment budgets. The standalone
[closed-history test](county-record.md#signed-history-replay) has a larger
budget. A full 48,898-voter count needs a stream of authenticated files.
