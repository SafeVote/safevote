# Review two records under an external time policy

A reviewer can ask two separate questions. Do the histories agree? Did
enough witnesses sign each final checkpoint within a time window the
reviewer trusts? Optionally require a signed, challenge-bound delivery
from each of two pinned sources as well. The [ordinary detailed
report](checkpoint-times.md) remains available without a time policy.

Voters can import their original two-source request and both signed deliveries in the [offline comparison page](../../ui/compare/README.md#verify-signed-deliveries-from-two-sources).
Use [Review.check](../../SafeVote/Format2/Review.lean) for the whole
decision. The low-level signature reader alone omits role checks,
recounts and agreement.

## Inputs

Run `safevote verify-review test|live PINHEX CODEHEX POLICYHEX`. Supply the
mode, 32-byte definition pin, 32-byte election code and policy from
outside both records. Standard input is a four-byte unsigned big-endian
left length, the left bytes, then the right bytes through EOF. All wire
integers below are unsigned big-endian. Times are POSIX seconds. Times
and durations are bounded by 2⁵³ − 1.

| SVR1 field in order | Bytes | Meaning |
| --- | ---: | --- |
| Magic | 4 | ASCII `SVR1` |
| Family | 1 | 0 for SVT1, 1 for SVX1 |
| now | 8 | Trusted review time |
| maxAge | 8 | Maximum age in seconds |
| futureSkew | 8 | Permitted clock lead in seconds |
| Optional left request | 2081 | Composite public key (2049) then challenge (32) |
| Optional right request | 2081 | Same layout, distinct key components and challenge |

Exactly 29 bytes select the clock check with two raw packets. Exactly
4191 bytes require two signed deliveries. No automatic downgrade or
family detection. Each original packet is nonempty and at most 16 MiB.

The inclusive interval is `[max(0, now − maxAge), min(2⁵³ − 1, now + futureSkew)]`.
For each record separately, count distinct verified witnesses in this
interval on its **final** checkpoint against its locked threshold. The
two groups may differ. An older extra signature cannot veto a timely
quorum. The intake and through-canvass times remain visible and need no
renewal. Do not choose the window after inspecting the two replies.

## Optional signed delivery

Obtain each operator key independently. For every acquisition generate
a fresh, unpredictable, nonzero 32-byte challenge per source and record
its use. Never reuse one across sessions or retries. The stateless core
checks nonzero values and inequality within the pair only. Neither
component of the ML-DSA-65 and P-384 keys may be shared across sources
or with any official signing component in either locked authority block.
This check does not cover voter credentials or establish who operates a key.

Each side supplies ASCII `SVS1`, an eight-byte issue time, a 3405-byte
composite signature and the exact original packet, in that order.
The overhead is 3417 bytes. The signature context is the ASCII string
`sv2/mldsa65-p384/source`. Concatenate these message fields without separators.

1. ASCII `sv2/source/v1` then a single zero byte.
2. One mode byte (0 test, 1 live) and one family byte as above.
3. Definition pin, election code, SHA-256 of the raw source key, then that source's challenge, each 32 bytes.
4. Issue time (8 bytes), original packet length (4 bytes), SHA-256 of the original packet (32 bytes).

The operator signs its own response. The other request and the reviewer's
time limits stay local. The operator's time is a signed claim. Keep the
actual acquisition time separately. A new delivery of an old checkpoint
still needs a timely witness quorum.

## Outcomes

- **Exit 0** returns one JSON object. Both embedded records passed full
  replay and agreement. Read `satisfied` even when the exit code is zero.
- `left` and `right` follow the [checkpoint report](checkpoint-times.md).
  `policy` echoes `now`, `maxAge`, `futureSkew` and `sourcesRequired`.
  Each of `assessment.left` and `assessment.right` gives `threshold`,
  `quorum`, and three arrays of zero-based witness indices named
  `inWindow`, `stale` and `future`. Its `source` is null or an object with
  `issuedAt`, `inWindow`, `keyDigest` and `packetDigest` (lowercase SHA-256 hex).
- `satisfied` requires both timely quorums and, when requested, both
  deliveries inside the same window. A missed window leaves agreement intact.
- **Exit 1** returns a refusal. Distinguish verified conflicts from input
  failures. Signed delivery failures include `source.policy`, `source.wire`,
  `source.time`, `source.signature` and `source.role`. A missing response,
  timeout or cancellation leaves the review incomplete. Never silently
  retry with looser policy, a single source or an earlier success.

Neither outcome establishes that clocks are honest, that operators are
independent or that no newer history exists. See the [proof boundaries](../assurance.md#signed-times-on-matching-records)
and [synthetic delivery tests](../../tests/test_review.ts). Run
`make verify-agreement-report` for the offline comparison cases.

## Rehearse a lost delivery

Run `make verify-agreement-report`. The [acquisition test](../../tests/test_review_acquisition.ts) uses the two public SVT1 records from [the witness fixture](../../tests/witness-quorums-fixture.ts) at `4d6f5845`. Each [source process](../../tests/review-source.ts) owns a separate temporary SQLite database. The reviewer saves both public keys before requesting either record. Each request carries two new challenges, one for each source.

A source consumes its challenge when the transaction recording it commits. That transaction also selects the active key. The process signs only after commit. The test interrupts each source on both sides of this boundary. Each interruption leaves the reviewer with an incomplete pair and no delivery from the interrupted process.

| Interruption | Test probe after restart | Reviewer action |
| --- | --- | --- |
| Immediately before commit | The first probe can consume the challenge. A second is refused. | Discard both challenges and the other source’s delivery. Request a fresh pair. |
| Immediately after commit | The first probe returns `challenge-consumed`. | Discard the same material. Request a fresh pair. |

The probes inspect journal recovery in isolation. The reviewer never uses their replies. In all four trials the fresh pair passed Lean verification. Substituting the earlier peer reply returned `source.signature`. A missing database left the review incomplete. A returned packet with a damaged signature reached the verifier and failed with `source.signature`.

### Rotation and time

The [rotation cases](../../tests/review-rotation.ts) replace each delivery key in turn. The spent challenges stay spent. Both old-with-new and new-with-old key substitutions fail. A new request with the replacement pin succeeds. A reviewer can still replay archived evidence with its original keys and review time.

Run `node tests/test_review_acquisition.ts --case witness-rotation` for [the change of witness keys between elections](../../tests/review-witness-rotation.ts). At revision `24f8b832`, the same two sources supply an election with one witness and a successor election requiring two of three witnesses. Each definition pins its own keys. The same witness name has different public keys in the two elections. Both sources pass with the roster for their election.

Replacing a required successor signature with the retired line gives `log.cosignature`. Relabeling the retired signature with the new ID gives `log.signature`. Submitting the previous record under the new definition pin gives `row.body-digest`. An extra retired line alongside a current quorum leaves the result unchanged. The rehearsal checks each substitution independently on both sources.

The test fixes the review time at 1800000022, the maximum age at 10 seconds and future skew at one second. Moving the files’ modification times by a day has no effect. An early or late signed delivery fails the source time check. A current delivery with too few timely final witnesses fails the quorum check. In each case Lean identifies the affected side and reports `satisfied=false`.

For [AMEND-05](../open-work.md#amend-05), independent operators still need to demonstrate their identities, key custody, distribution and rotation, and supply calibration records for the sources and witness quorum. This rehearsal runs on one machine with synthetic source keys, a fixed clock and two separately locked witness rosters.
