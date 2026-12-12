# SVT1 local evidence for a format 2 sum tally

SVT1 packages public evidence for the development verifier. Its layout and
resource limits may change. It defines no publication, storage or network
protocol. The signed record follows [chapter 2](02-encoding.md), and the
[sum tally rules](10-tally.md#101-the-sum-path-in-full) apply to the record
independently of this transport.

## Run the verifier

From the repository root, build with `lake build safevote`. For a test election, run

```sh
.lake/build/bin/safevote verify-tally test PIN CODE < packet.svt
```

Replace `PIN` with the SHA-256 digest of the exact definition bytes and
`CODE` with the [election code](03-context-hashing.md#32-the-context-chain)
`H_K`, each as 64 hex characters. Choose the expected mode (`test` or
`live`) and obtain both values independently of the packet. A sender who
also chooses the expected pins could substitute an entirely different
election. The envelope contains no fields for these three trusted inputs.

Supply one binary packet on standard input. The
[TypeScript fixture helper](../../tests/tally-fixture.ts) shows how to pack
the public test data. Its fixture pins are for that synthetic election only.

## Byte layout

Every integer in the envelope is an unsigned 32-bit big-endian word. A
**frame** is one such word giving the payload length in bytes followed by
exactly that many bytes. Supply the original entry, body or signed note
bytes unchanged. There is no base64, padding, delimiter or final newline.

The first 32 bytes are the four ASCII bytes `SVT1` (`53 56 54 31` in hex)
and seven counts in the order below. Each count gives the number of items
in its section, even when an item takes several frames.

| Byte offset | Count | Maximum |
| ---: | --- | ---: |
| 4 | Prefix entries | 256 |
| 8 | Ceremony bodies | 256 |
| 12 | Roll pairs | 64 |
| 16 | Credential replacements | Prefix entry count |
| 20 | Ballot evidence items | 256 |
| 24 | Lifecycle bodies | 256 |
| 28 | Count rows | 256 |

Starting at byte 32, read **five frames** in order. They contain the
definition, the signed checkpoint note through the close of canvass, the
lock body, the roll head body and the final signed checkpoint note through
the count rows.

Then read these seven sections in order, with no repeated section counts.

| Section | One item | Ordering |
| --- | --- | --- |
| Prefix entries | One frame containing a log entry | Every entry from position zero through the canvass close, inclusive |
| Ceremony bodies | One body frame | In the order of their entries |
| Roll pairs | Leaf frame, initial credential frame | Locked roll order, including nonvoters |
| Credential replacements | Position word, amendment body frame, new credential frame | Strictly increasing zero-based positions in the prefix, counting every entry |
| Ballot evidence | Header body frame, credential frame, part count word, then that many part frames | Every ballot header in log order, including superseded or excluded ballots. Parts follow the header's references in order |
| Lifecycle bodies | One decision or close body frame | Decisions and both closes interleaved in log order |
| Count rows | Entry frame, then its body frame | Every entry after the canvass close, in the order covered by the final note |

The packet ends immediately after the last section. Framing words never
enter a record digest, signature, Merkle leaf or fingerprint.

## Local bounds and verification

The complete envelope, including every framing word, is limited to **16 MiB**.
A second **4 MiB** budget covers the payload bytes of the first checkpoint
note, lock body, roll head and the first six sections. It excludes framing
words, the definition, the final note and the count rows. Both limits apply
alongside the following bounds.

- An entry frame holds at most 65,535 payload bytes.
- Each note, lock, ceremony body, roll leaf, credential, amendment, ballot
  header and lifecycle body holds at most 1 MiB.
- The definition, roll head, each ballot part and each count body must fit
  within 16 MiB and any smaller remaining budget.
- A ballot has at most 256 parts, with at most 4,096 parts across the packet.

The [Lean reader](../../SafeVote/Format2/TallyWire.lean) checks counts
before iterating and lengths before copying payloads. A bad marker,
truncation or trailing data gives `invalid-wire`. An exceeded bound gives
`limits.exceeded`. Duplicate, decreasing or out-of-range replacement
positions give `encoding.shape`.

Successful parsing only reconstructs the inputs. The verifier must still
authenticate the definition, roll, ceremony, lock and witnessed log, match
each body to its entry, check the closes and admission history, derive the
counted ballots and verify the tally. The final checkpoint covers the exact
prefix followed by the supplied count entries. The root signed inside the
canvass close covers the entries **before** that close and binds the
guardian share proofs. Two consistent notes alone cannot establish that
the sender supplied the latest public view.

[Lean proves](../../SafeVote/Format2/TallyExact.lean) that appending any nonempty suffix to an accepted SVT1 packet forces the binary reply to refuse under the original mode and pins. The reason is `invalid-wire` through 16 MiB and `limits.exceeded` above it. The [native test](../../tests/test_report_suffix.ts) checks both sides of the boundary.

### Structural refusal order for the admission prefix

After envelope framing, attachment positions, definition pins and resource bounds have passed, SVT1 applies the decode step of [chapter 12](12-verification.md#122-verification-steps-and-the-claim-each-establishes) to admission-prefix entries in increasing log position. At each position:

1. Decode the six-field canonical entry. Return its decoding error if it is malformed.
2. Refuse `row.duplicate` if the ID already occurred in the prefix.
3. A `roll-amend` entry needs a replacement attachment at this position (`row.missing` if absent). An attachment on another entry type gives `encoding.shape`.

The first failing position determines the diagnostic. At the same position, a repeated ID takes precedence over an attachment mismatch. Complete this scan before replaying the admission roll, checking required guardian slots or locating the lock. The verifier reuses the projected attachments during authentication. These rules cover the SVT1 admission prefix; the suffix carries its own count-row evidence.

## Result

Success exits with status 0 and one UTF-8 JSON object. Failure exits with
status 1 and one line `refuse <reason>`. A refusal never carries partial
counts. The [C API](../../native/safevote.h) returns the same bytes without
the final newline. A C status of zero means a response is available, which
can include a refusal. Free that response with `safevote_free_v1`.

| JSON field | Meaning |
| --- | --- |
| `root`, `size` | Hexadecimal final checkpoint root and number of log entries, including all count rows |
| `canvassRoot` | Hexadecimal root inside the canvass row, used in guardian proofs |
| `counted` | Number of selected ballots across the election |
| `votingUnknown`, `canvassUnknown` | Fingerprint algorithms present but unchecked at each close |
| `contests` | One object per declared contest in count-row order, with `id`, `unknown` (unchecked fingerprint algorithms) and `groups` |
| `groups[]` | The published `cells` (each with `unit` and `category`), contributing `ballots` and integer `totals` in canonical column order |

Match contests by identifier and use the pinned definition for labels.
An empty contest has an empty group list. Report any unchecked algorithms
to the caller. A successful recount does not validate those fingerprints.
Use `make verify-tally` to replay the synthetic records and refusals.

## Check which ballots counted

Build the standalone verifier with `lake build safevote`. For the
[signed example and two receipts](../../examples/sv2/rehearsal/), run `make verify`.
For your own test record, run
`.lake/build/bin/safevote verify-disposition test PIN CODE < packet.svt`
or call the Wasm client's `verifyDisposition` with the same pins and bytes.
Lean verifies the full tally before returning the usual result plus a
`ballots` array in log order. Each row contains the log `position`, hex
`tracker`, signed `revision` and Boolean `counted`. Compare the saved
tracker with the returned rows. A superseded ballot stays in the record
with `counted` false. A missing tracker is a discrepancy, never evidence
of replacement. A counted ballot contributes only to contests on its style.
The report omits voter handles and marks. This test command does not
establish that a supplied record is the latest one.

## Compare a witnessed admission with a final count

Run `safevote verify-admission-dispute test PIN CODE [--private]` on the reviewer’s machine. See the [offline guide](../disputes.md#compare-a-witnessed-admission-with-the-voting-close) for safe input handling. The reviewer supplies both pins independently. Standard input contains, in order, a zero-based position `p` (u32 big-endian), the expected tracker (32 raw bytes), the expected revision (u32 big-endian), a length-framed SVA1 saved at admission, and an ordinary final SVT1 through EOF. Both packets must be nonempty and at most 16 MiB each. Bound the full input at 33,554,476 bytes (44 bytes of framing and selector plus two 16 MiB packets) and check both packet lengths before copying. Each packet reader must consume its entire packet. The tracker, position and revision stay off the command line.

1. Independently authenticate the entire SVA1 with `AdmissionReport.verify` (pre-close) and the entire SVT1 with `TallyReport.read` under the same test mode, definition pin and election code. Require byte equality of the original locked definitions. In the verified SVA1 receipts, require exactly one ballot at `p` whose header entry ID equals the supplied tracker and whose signed header revision equals the supplied revision. An invalid input, definition mismatch or failed selection produces only `refuse <reason>` and exit 1. [Admission replay](../../SafeVote/Format2/AdmissionReport.lean) · [Final replay](../../SafeVote/Format2/TallyReport.lean)
2. Let `A` be all original SVA1 log-entry bytes in order. Let `n` be the size in the authenticated SVT1 voting-close body. Let `F` be the first `n` original SVT1 log entries. The voting-close entry itself sits at position `n`. The checked lifecycle binds the voting root to `F`. Compare raw entries at indices less than `min(A.length, n)`. [Voting boundary](../../SafeVote/Format2/Lifecycle.lean)

Compute `history` from the first applicable row. The private index counts from zero.

| Condition | `history` | First differing or excess index |
| --- | --- | --- |
| Entries differ anywhere in the overlap | `divergent` | Earliest unequal index |
| All overlapping entries agree and `A.length > n` | `extends-past-close` | `n` |
| All entries of `A` agree and `A.length ≤ n` | `consistent` | `null` |

Compute `ballot` separately. If `p ≥ n`, return `outside-close`. If `p < n` and the original entries at `p` differ, return `slot-conflict`, even if the trackers match. Otherwise require the final disposition at that position to match the tracker and revision, then return `counted` or `excluded` from its verified selection bit. A later divergence can therefore coexist with a counted ballot. [Disposition and its source](../../SafeVote/Format2/Disposition.lean)

On a completed comparison, exit 0 and emit one JSON object containing only `definitionPin`, `electionCode`, `history` and `ballot`. Appending `--private` after `CODE` additionally returns `firstDifference`, `admissionSha256` and `finalSha256`. Hash the same packet bytes passed to verification, excluding the selector and outer framing. Use lowercase hex. The admission digest or index may help someone link the case to a voter. The field allowlists exclude the tracker, selector, handle, marks, totals, signatures, times and file paths. Freshness, identity, intent and fault attribution require separate evidence.

The [native acceptance test](../../tests/test_dispute_report.ts) runs each comparison in both output modes. Signed branches cover equal and shorter matching admissions, a longer matching admission with the selected ballot before, at and after the cutoff, and forks before, at and after that ballot. Two final records can agree on the totals and still contain conflicting signed entries with the same tracker. The test also checks renewed witnesses over identical entries, incorrect selectors, forged notes, a damaged final count, exact private hashes, public field names and packet limits. A refused request returns no finding or file hash.

## Compare a witnessed admission with two final sources

Run `safevote verify-admission-dispute-sources test PIN CODE [--private]`. Authenticate the definition pin and election code separately from the sources of the final records. The native verifier accepts one shared selector and admission, followed by two source fields in acquisition order. All integers below are unsigned and big-endian. [One-source selector and findings](#compare-a-witnessed-admission-with-a-final-count) · [Operator guide](../disputes.md#check-final-copies-from-two-sources)

| In order | Bytes |
| --- | --- |
| Log position, tracker, revision | 4 bytes, 32 raw bytes, 4 bytes |
| Witnessed admission | 4-byte length, then exactly that many SVA1 bytes. Length must be 1 through 16,777,216. |
| First final source | One tag byte. `0` is unavailable and ends the field. `1` is followed by a 4-byte length (0 through 16,777,216) and that many bytes. |
| Second final source | Same encoding as the first. EOF must follow immediately. |

The maximum request size is **50,331,702 bytes**. A present source of length zero reaches final verification and produces an invalid-source finding. A missing tag, an unknown tag, a truncated or oversized frame, or trailing bytes invalidates the outer request. A malformed request, invalid shared admission, or selector that fails to identify its ballot yields `refuse <reason>` and exits 1. That single refusal line is the entire response.

After authenticating the admission and its selector, the verifier checks each supplied ordinary SVT1 under the same pins. It checks the original locked definition against the admission and compares the selected ballot with that final. A final that fails these checks receives an individual finding, so the other final can still supply verified evidence. The public JSON object contains `definitionPin`, `electionCode`, `sources` (two objects in input order), and `agreement`. A completed report exits 0 for every combination below. [Lean comparison](../../SafeVote/Format2/Dispute.lean) · [Native wire and output](../../SafeVote/Format2/DisputeCommand.lean)

| Object | Status | Additional public fields and meaning |
| --- | --- | --- |
| Source | `verified` | `history` and `ballot` have the [one-source meanings](#compare-a-witnessed-admission-with-a-final-count). |
| Source | `invalid` | `reason` gives the verification or comparison refusal for this source. |
| Source | `unavailable` | The sender marked that source unavailable. |
| Agreement | `agreed` | Both finals verified and their signed histories match at all four boundaries below. |
| Agreement | `conflict` | `reason` identifies the first differing boundary. |
| Agreement | `unavailable` | At least one source lacks a verified final. Inspect both source findings. |

The agreement check covers the original definition, voting close, canvass close and complete tally, in that order. Both verified finals already match the shared admission’s locked definition byte for byte. A mismatch there makes that source `invalid` with reason `log.definition-conflict`. A pair of verified finals can report `log.voting-conflict`, `log.canvass-conflict` or `log.tally-conflict`. Renewing checkpoint witness signatures over matching entries can preserve agreement. Two records with equal totals can still disagree at a signed boundary. [Agreement contract](#compare-two-completed-records)

With `--private`, a verified source also contains `firstDifference` (a zero-based index or `null`) and `finalSha256` (the hash of that exact SVT1). The report includes top-level `admissionSha256` only if at least one source verified. An invalid or unavailable source retains its public fields. Hashes are lowercase hex SHA-256 over the original packet bytes, excluding outer framing. The source fields carry no names, paths or collection times. The reviewer maintains those separately. [Two-source acceptance tests](../../tests/test_dispute_sources.ts)

## Check the organizer’s approved record

Run `.lake/build/bin/safevote verify-operation test PIN CODE < record.svt`. For a poll with one cited closing-time extension, supply `record.svx` under the original pins. Lean verifies the ordinary or amended tally from its signed evidence and checks that the amendment changed only the closing time and definition lineage. The compact answer contains the voting close’s
authenticated pre-close `size` and `root`, the number of `counted` ballots and
`totals` in canonical Yes, No order. These are the entries that existed at
the instant the operator approved the freeze. The full tally includes more
entries. The [host adapter](../../remote/format2/recording.ts) compares both
pre-close values with the operator’s saved approval before releasing totals.

Only the single city measure with one vote allowed and one ward/voter group
is supported. Zero counted ballots and no groups gives two zero totals.
A blank ballot contributes to turnout. Other profiles are refused.
The report is a convenience for the dashboard. Anyone can check the complete
signed record independently. It cannot establish who authorized the close.

## Compare two completed records

Run `safevote verify-agreement test DEFINITION_HEX ELECTION_HEX` (or
`live`) with the same out-of-band pins as for a single recount. Supply a
four-byte unsigned big-endian length for the first SVT1 packet, then that
packet, then a second SVT1 packet ending at EOF. Each must contain 1 to
16,777,216 bytes. The total budget is 33,554,436 bytes. The first packet
is checked before the second. A malformed or invalid election returns its
ordinary refusal before any comparison of signed histories.

Lean compares the following in order, stopping at the first disagreement.

| Required equality | Refusal |
| --- | --- |
| Original definition bytes | `log.definition-conflict` |
| Original ordered entries through voting close inclusive and its signed body | `log.voting-conflict` |
| Original ordered entries through canvass close inclusive and its signed body | `log.canvass-conflict` |
| Complete ordered log including count rows | `log.tally-conflict` |

Success returns `agreed <rootHex> <size>` and exit status 0. These are
the final checkpoint's lowercase SHA-256 digest and decimal entry count.
Failure returns `refuse <reason>` and exit status 1. Both lines end in LF.
Different valid witness signatures on the same checkpoint are allowed.
Each replay checks its attachments. The comparison uses the signed entries
and the two close bodies, without requiring all other attachments to be
byte-identical. Obtain each copy independently. A match cannot tell the
caller whether either source withheld a newer record.

Use the [detailed report](checkpoint-times.md) to inspect each copy’s signed
intake and witness times after a successful comparison.

### Check a separately held close

Use `safevote verify-held-close test DEFINITION_HEX ELECTION_HEX voting` to check a voting close. Substitute `canvass` for the canvass close, or `live` for the mode when applicable. Supply the same two bounded SVT1 packets as above. The second carries the independently held statement, signatures and authenticated history. This command accepts ordinary integer sum records.

Lean replays both packets with the same caller-supplied pins, including each tally and final witness quorum. A missing packet gives `invalid-wire`. Any error in either record takes precedence over the comparison. For two valid records, different definition bytes give `log.definition-conflict`. Lean then compares the exact version-one signing inputs for the requested close, including the kind, size, prefix root and ordered fingerprints. Different statements give `refuse close.conflict` and exit 1.

A match prints `matched voting` or `matched canvass` and exits 0. Multiple valid signatures can authenticate the same statement. A voting match can coexist with a later canvass disagreement. Run `verify-agreement` for the full history comparison. The [held-close examples](14-test-vectors.md#held-close-evidence) exercise these distinctions.

## Produce integer results locally

These native commands are for synthetic elections. Supply `test PIN CODE` after each name, with independent definition and election digests as lowercase hex. An ordinary input close is an SVT1 packet with zero count rows and the exact witnessed canvass note repeated in the final checkpoint field. An amended input close is an SVC1 packet. Lean checks the ceremony, roll, ballots, decisions and both closes under the original pins. For SVC1 it derives surviving contributions and contest order from the authenticated amendments.

1. `prepare-sum` reads the close from standard input. Each contest pools its occupied cells in definition and category order. An empty contest has no groups. Each group reports its ballot count and encrypted columns as pairs of fixed-width hexadecimal coordinates. The response includes the counted ballot count and the root inside the canvass close. Guardians must independently validate the election, root and products.
2. `finish-sum` takes a four-byte big-endian close length, the complete close, then canonical CBOR through EOF. Both sections have a 16 MiB limit. The CBOR is a list of pairs `[contestId, groups]` in definition order. Each group is the list of guardian shares from the count-row codec. Supply an empty group list for an empty contest. No totals, voter choices, selected positions or ciphertexts are accepted as inputs to this step.
3. Lean recomputes the products, checks the opening proofs and searches the allowed public totals. The producer limits each group to 524,288 candidate comparisons across all columns. The response contains base64 CBOR `statements` in definition order, each with contest ID, sum path, groups and empty optional fingerprints. Each statement still needs the prescribed record signatures, inclusion in a witnessed suffix and independent replay with `verify-tally` for SVT1 or `verify-amended-tally` for SVX1.

`rehearse-sum` accepts the same close as `prepare-sum`. It uses the two **public synthetic** guardian shares only for the matching fixture keys. These examples have no ballot secrecy. The separate `finish-sum` command never generates missing answers. Run `make verify-tally` for signed vectors, zero turnout, multiple contests, a bad proof, misplaced responses and inconsistent history.

## From witnessed admissions to a final packet

The [native operator](../../SafeVote/Format2/CloseCommand.lean) and its [host adapter](../../remote/format2/close.ts) use the same test mode and two pins as the sum commands. Each input field has a four-byte big-endian length. Each enrolled-key command begins with a fixed 32-byte key digest before the framed history. A signed row is two fields in order, the entry and its signed body. Each reply has a single JSON field containing standard base64.

| Command | Fields in order | Reply |
| --- | --- | --- |
| `prepare-voting-close` | SVA1 history | `statement` |
| `prepare-enrolled-voting-close` | Raw SHA-256 digest of the voting record key, then framed SVA1 history | `statement` |
| `prepare-canvass-close` | Same history, signed voting row | `statement` |
| `prepare-enrolled-canvass-close` | Raw SHA-256 digest of the canvass record key, framed SVA1 history, signed voting row | `statement` |
| `propose-close` | Same history, both signed close rows in order | `checkpoint` |
| `check-close` | Same history, both signed rows, signed note | `closed` |
| `check-count-prefix` | Closed SVT1 or SVC1, signed count rows starting at the first declared contest | `statements` |
| `propose-count` | Closed SVT1 or SVC1, one or more signed count rows | `checkpoint` |
| `check-count` | Closed SVT1 or SVC1, signed final note, one or more signed count rows | `tally` |

The [supervised voting signer](../recovery.md#voting-signature-rehearsal) uses `prepare-enrolled-voting-close` before taking a signing grant. Lean verifies the history under both pins. It requires a voting threshold of one and the digest of the record key at index zero of the witness roster. The digest covers the entire public record key. A different key or threshold returns `row.signature`. Success gives exactly the ordinary voting statement. The [canvass signer](../../remote/format2/canvass-signer.ts) uses `prepare-enrolled-canvass-close` with the acknowledged voting row. Lean applies the same threshold and index rule to the canvass roster, verifies the signed voting row and derives the ordinary canvass statement. Both signers check their returned signatures against the frozen history before saving a reply.

The two close statements are canonical CBOR. Sign each using its prescribed close-row domain and authorities. The producer requires automatic acceptance, no intervening decisions, no older drafts and empty optional fingerprint lists on both closes. It supports credential reissues. With a single signed and cited extension of the closing time, `check-close` returns SVC1 with the original ballots, amendment evidence and signed close rows. `check-count` then returns SVX1. For unchanged definitions both commands return ordinary SVT1. The checkpoint is the exact text to witness. Feed `closed` into the sum commands above. The final count commands accept up to 256 pairs through EOF, with a combined limit of 16 MiB including framing. An entry is at most 65,535 bytes. Notes and close bodies are at most 1 MiB each. Each admission, closed and final packet is independently limited to 16 MiB.

`check-count-prefix` authenticates a nonempty run of rows in declaration order, starting the fingerprint stream at the verified close. It checks the entry projection, signatures, group products and openings. The decoded `statements` field is the concatenation of the unsigned canonical CBOR statements, each with its four-byte big-endian length. For N returned rows, compare the entire value with the first N framed statements from `finish-sum` or `rehearse-sum`. Exclude the journal context, stage name and outer length. Preserve the exact signed entries and bodies separately because two signatures can authenticate the same statement. A prefix can omit trailing contests. Only `propose-count` checks the complete batch for a checkpoint.

The operator checks the signatures, products and contest coverage before proposing a count checkpoint. Confirmation also checks the signed note against the exact proposed text and the pinned witness policy. [TallyEncode.encode_ok](../../SafeVote/Format2/TallyEncode.lean) proves that decoding a successful output returns the exact definition, lifecycle and suffix supplied to the encoder. The [independent fixture test](../../tests/test_close_operator.ts) compares both proposals and the entire final packet with previously signed evidence.

### Verify successive signed contests

`safevote check-count-stream test PIN CODE` keeps one [Lean session](../../SafeVote/Format2/CountSession.lean) for an ordered count. The [native protocol](../../SafeVote/Format2/CountStream.lean) uses binary fields on standard input and one flushed UTF-8 line per reply on standard output. Each input field starts with its four-byte unsigned big-endian length. A single LF terminates each reply.

1. Send the witnessed closed SVT1 or SVC1 as one field. Wait for `ready`. Lean checks the pins and close and records the existing log entry IDs.
2. Send one signed count entry and its body as two fields. Wait for `{"statement":"…"}`. Decode the standard base64 value and compare its bytes with the exact unsigned statement for this contest. The value contains no length word. Repeat in declaration order, including contests with no votes.
3. Close standard input after the last pair. Require `done`, EOF on standard output and exit status 0. A refusal prints `refuse CODE` and exits with status 1. Discard the session on any failure.

The closed record has a 16 MiB limit. The 1–256 pairs share a separate 16 MiB limit including length words. An entry may occupy at most 65,535 bytes. The returned statements must also fit 16 MiB when framed. A session accepts no serialized verifier state. To restart, send the original close followed by each saved signed pair. A successful stream confirms the rows in producer order. Use `propose-count` and `check-count` for the checkpoint and witnessed tally.

## Resume a frozen election

For a [guarded recorder](../recovery.md#connecting-the-recorder-to-the-close-ledger), use `prepareTally` with its original independent ledger. It [resumes after each verified contest](../recovery.md#recovering-the-count). The steps below describe an ordinary recorder.

Call `store.finalize(expected, operators, guardians)` with the intended size and
root. The [coordinator](../../remote/format2/coordinator.ts) freezes that exact
head and refuses an outstanding reservation. The [journal](../../remote/format2/finalize.ts)
binds the pinned election, head, guardian mode and exact request to each reply.
It records the frozen history, voting close, canvass close, close checkpoint,
guardian response, count rows and final checkpoint in order. The explicit
`"rehearsal"` mode uses public synthetic coefficients and stores the expected
statements. Switching modes on replay fails with `journal-conflict`.

On restart, supply the same pins and head. Lean rechecks the saved evidence
before the next stage. Concurrent callers use the first committed reply.
Signing happens outside the transaction. A crash before commit can repeat a
request, including an entire partially signed batch of count rows. Signers
must retain their own decisions and keys for unfinished work. No signing key
is stored in this journal. The local demo starts a fresh election on launch.

Run `make format2-operator-test` for interrupted stages, SQLite reopen, competing
writers, replay with disabled signers and rejection of changed evidence.
Database recovery alone cannot detect rollback to an earlier valid snapshot.
