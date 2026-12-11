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
