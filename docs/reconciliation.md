# Private reconciliation across voting channels

**Separate research model.** The current Format 2 [canvass](assurance.md#last-eligible-ballot) selects the last eligible ballot in log order for each voting handle. It applies signed decisions and credential changes. It does not decide whether a mail, in-person or provisional return takes precedence over an online ballot.

The experiment below asks which return should reach the count when one person uses multiple keys or channels.

The [Lean model](../SafeVote/Reconcile.lean) takes a frozen policy and synthetic private registry, a complete inventory of returns, and a separate provisional review file. It gives every return a disposition and identifies at most one effective return per person. It consumes no selections, ciphertexts, names, login identifiers or private keys. The example uses invented handles throughout.

**Keep these files private.** Even an opaque return ID can identify a voter when joined to other records. The private `sv-reconcile-1` report feeds neither the Format 2 tally nor the historical [Format 1 recount](box-wire.md). Never drop a ciphertext from a public record on the strength of this report.

## Replay the synthetic case

Run the standalone [Lean driver](../ReconcileMain.lean) from the repository root. It sits outside the public `safevote` command. The three independently calculated fixture commitments are fixed to this particular sample.

```sh
lake build SafeVote.Reconcile.Codec
lake env lean --run ReconcileMain.lean check \
  42853b93fa65e72f9b628656276335f87d1a193bd9ebd18b25b440869a71bcfa \
  868a3c829a0aee7c113babd77061dbed1c92ea399db667bf26b1121bfb6cea00 \
  34dc026d445cb2a73eb9264a0913889b56a7e40273718c2cc892c2f2607e4e4e \
  < tests/reconcile.json
```

The [sample](../tests/reconcile.json) contains eight returns. The result selects `a-latest`, `b-desk` and `c-hold`. The first person’s old key had serial 4,294,967,295. A rotation at time 140 makes the newer key’s serial 3 the effective return, even though serial 1 arrived later. The second person’s in-person return outranks both mail and backup under this sample policy. Two reviewers admit the third person’s provisional ballot and reject the fourth person’s. An inactive person and an eligible abstainer contribute no return.

Run `python3 tests/test_reconcile.py` to replay the case and [adversarial tests](../tests/test_reconcile.py), including every pair of channels in both arrival orders under two opposing policies. This is a private policy experiment. Neither precedence order is a default for public elections.

## Decisions and stop conditions

1. **Freeze an explicit policy.** Supply every channel exactly once, highest priority first. Supported names are `remote`, `mail`, `in-person`, `backup` and `provisional`. The issuer uses a stable election-scoped person handle across accounts, channels and keys. Duplicate people, reused grant tokens and overlapping grants for the same person and channel halt the batch.
2. **Check every return against the frozen registry.** The person must be eligible for the exact district and style. The credential or issuance handle must belong to that person and channel. Election and grant windows include the start and exclude the end. The imported acceptance time determines validity. A revoked grant can retain earlier authorized returns. Receiving a ballot on an inactive key stops reconciliation. Issuing a new key without receiving a new valid return preserves a prior one.
3. **Resolve provisional cases independently.** Each provisional record requires exactly two distinct reviewers from the frozen reviewer list, with a matching election, ballot, person and verdict. Both must supply reason codes. Pending, conflicting, surplus, unauthorized or misplaced reviews block the entire report. A rejected provisional receives an explicit disposition and cannot displace another ballot.
4. **Select from authorized contenders.** Compare channel priority first, then the authenticated grant start, then the authorization serial within that grant. A higher serial always outranks a lower one under the same grant. Gaps are allowed. Neither receipt time nor the order of the input rows breaks a tie. Duplicate ballot IDs or duplicate ranks for one person stop the whole batch. A rejected provisional does not excuse a conflicting authorization.
5. **Account for every input.** Each decision is `[returnId, status, selectedReturnIdOrNull]`. Status is `effective`, `superseded` within a channel, `channel-precedence` or `provisional-rejected`. The effective list and decision log retain input display order. Errors return a code and no partial effective list. Investigate the discrepancy, record any correction separately, and authenticate new commitments before retrying.

## Private input and commitments

The [codec](../SafeVote/Reconcile/Codec.lean) accepts the restricted arrays and unescaped ASCII strings of the [wire grammar](wire.md). Times and serials are canonical unsigned decimal strings below 2³². Serials begin at one. Grant `since` also serves as its generation and must match the return’s `epoch`. A remote token identifies the verified election key. Other tokens refer to separately authenticated physical-channel authorization records.

```text
["sv-reconcile-1", plan, returns, reviews]
plan     = [election, policyId, opens, closes, channelOrder, reviewerIds, electors, grants]
elector  = [person, district, style, "eligible"|"withdrawn"]
grant    = [token, person, channel, since, until]
return   = [election, returnId, person, district, style, channel, token, epoch, serial, received]
review   = [election, returnId, person, reviewer, "accept"|"reject", reasonCode]
```

The rehearsal cap is 1 MiB with at most 256 electors, 1,024 grants, 512 returns, 32 authorized reviewers and 1,024 decisions. The reference checker favors direct predicates and bounded batch scans. It makes no throughput claim.

Let J be compact UTF-8 JSON. Let H(label, value) be lowercase hex SHA-256 of the concatenation of UTF-8 `SafeVote/reconcile-1/`, the label, a zero byte and J(value). Use the previous digest as an ASCII hex string inside the next JSON array.

| Commitment | Calculation | Expected independent source |
| --- | --- | --- |
| P | H("plan", plan) | Registry and policy reviewers |
| I | H("inventory", [P, returns]) | Custodians who reconciled every channel’s intake |
| D | H("adjudication", [I, reviews]) | Provisional review authority |

The `pins` command prints commitments even for an unresolved case. It establishes no provenance or authority. Supplying the record’s own freshly generated pins defeats omission detection. The CLI checks all three independently supplied values before evaluating the private rules. Reordering inputs changes their byte commitments. Reordering the same valid returns and authenticating that new inventory leaves the effective membership unchanged.

## What is proved and what remains

- `effective_iff` characterizes the winner as the approved maximum for that person. `one_per_person` proves uniqueness. `represented_people` proves every person with an approved contender has a winner.
- `effective_authorized` ties each winner to an eligible person, correct district and style, the election and the active grant. `approved_provisional` characterizes provisional approval by two distinct affirmative decisions.
- `rank_strict` and `superseded_cannot_win` establish the ranking rule across generations, authorizations and channel priorities. `arrival_invariant` proves order independence for fixed policy and reviews. `disposition_correct` equates an effective decision on an input row with membership in the selected set.

The checker assumes authentic person identifiers, grants, timestamps, decisions and independent digests. It cannot detect one person assigned two authoritative identifiers, forged evidence endorsed by its custodians, or an omitted return absent from every trusted inventory. Reviewer names represent external attestations. The model does not authenticate reviewers cryptographically.

The [private encrypted experiment](private-replacement.md#first-experiment-and-rejection-tests) checks one district and style under an independently supplied full snapshot. It keeps the winning IDs private. Its vectors are outside the three CLI digests above. Neither those digests nor the experimental relation authenticate a submission on their own.

A future composition needs signed source records, verifiable coverage of all channel inventories, a confidential mapping to encrypted ballot commitments, protected adjudication and a proof that exactly the authorized winners entered the aggregate. It also needs a correction mechanism for disputes. Keep the private mapping and reviewer records out of voter-facing and public artifacts.
