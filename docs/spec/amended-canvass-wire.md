# SVC1 local evidence for a canvass with amendments

Run `make verify-amended-canvass` to check a synthetic election through
both signed closes. For a supplied packet, choose the expected mode
and obtain the locked definition digest and original election code
independently, as for [SVA1](admission-wire.md).

```sh
.lake/build/bin/safevote verify-amended-canvass test PIN CODE < election.svc
```

## Layout

Use four ASCII bytes `SVC1`, a big-endian unsigned 32-bit count of
lifecycle bodies (at most 256), one length-prefixed SVA1 frame and
the listed bodies in log order. Each frame starts with a big-endian
unsigned 32-bit byte length. No padding or trailing data. Each lifecycle
body is at most 1 MiB and the complete packet fits in 16 MiB.

Only in this envelope may the nested admissions history include decisions
and both closes. Supply exactly one lifecycle body per `decision` or
`close-row`. The witnessed checkpoint must end at the close of canvass.
The verifier checks the signatures and target of each decision and the
order, quorum, prefix size, root and known fingerprints of both closes.
For each definition amendment the fingerprint covers the entry, signed
body and complete successor definition in that order. See the
[fingerprint stream](08-lifecycle.md#81-the-two-closes).

[Lean proves](../../SafeVote/Format2/AmendedCanvassExact.lean) that appending any nonempty suffix to an accepted SVC1 packet forces the binary reply to refuse under the original mode and pins. The reason is `invalid-wire` through 16 MiB and `limits.exceeded` above it. The [native test](../../tests/test_report_suffix.ts) checks both sides of the boundary.

## Reading the result

The CLI prints one JSON line or `refuse <code>`. The report gives the
witnessed `root` and `size`, final amendment `state`, and the roots of
the two prefixes before their respective close entries (`votingRoot`
and `canvassRoot`). `votingUnknown` and `canvassUnknown` list fingerprint
algorithms that could not be checked. Preserve these warnings.

`selected` lists at most one receipt per handle in registration order.
The verifier applies the final acceptance policy, credential cutoffs and
signed decisions before returning the eligible revision and its surviving
contest IDs. A selected ballot with no surviving parts contributes to
no contest. A voided earlier revision cannot supply a missing part.

In the [signed example](../../tests/test_amended_close.ts), West casts
again after a key reissue and an option reorder. East's earlier ballot
remains selected but its only part is void. Rejecting West's second
revision leaves just East's empty list. The audit checks election-record
evidence through canvass. It does not decrypt the tally, verify a private
eligibility file or establish that the checkpoint is fresh.

## Review the rules after both closes

To see which rules changed while a poll was open or during canvass, run the
rule review on the same witnessed packet and original pins.

```sh
.lake/build/bin/safevote review-canvass-rules test PIN CODE < election.svc
```

[Lean](../../SafeVote/Format2/AmendedCanvass.lean) verifies the full canvass
before reading the two signed close positions. The result includes the
[definition report](definition-wire.md), the final witnessed checkpoint,
`votingClose`, `canvassClose` and both lists of unknown fingerprints.
Positions start at zero. An amendment before the voting close has stage
`pre-close`. An amendment after that close and before the close of canvass
has stage `between-closes`. These labels describe log order. Establishing
the wall-clock time of a change requires separate evidence.

Use `ruleChanges` to compare the locked rules with the final rules. Read
`amendments` for the full sequence. Each amendment pairs every path in
`changed` with the old and new values in `values`. For example, a
[correction deadline](../../tests/test_cure_amendment.ts) at path
`[11,3,0]` can change from `{"uint":"30"}` to `{"uint":"31"}` on either
side of the voting close. When officials [remove and restore a contest](../../tests/test_canvass_rules.ts),
the report preserves both changes and their effects on earlier ballots.

## Amendment boundaries in the preview

A version linked before the lock may change the election ID. The signed lock fixes the ID for every later version. A signed `definition-amend` belongs after the lock and before the canvass close. The voting close alone does not end that interval. For example, a signed retention extension with evidence can follow the voting close and enter the canvass fingerprint. These boundaries use witnessed row order. The civil-time permissions at opening and the jurisdiction-specific requirements for evidence still need the decision in [§4.10](04-definition-policy.md#410-what-may-change-and-when).

The [signed replay test](../../tests/test_amended_close.ts) moves the same retention amendment immediately before and after each close. The verifier returns `amend.field` for a signed attempt to restore the earlier election ID between closes. Once the canvass has closed, it returns `close.order` for the same change. The entry still needs its exact amendment body. A missing or substituted body produces `row.missing` or `row.body-digest` respectively.
