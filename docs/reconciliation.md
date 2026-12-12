# Private reconciliation across voting channels

When a voter returns both an online ballot and a provisional ballot, the order in the signed election rules determines which channel takes priority. The canvass records the ruling on the online ballot. An election office can use its private records to check that the ruling applies to the right voter and that the final tally follows it. SafeVote supports this check in an offline test profile.

## Check a signed election

Build the checker with `lake build safevote-channels`. For public review, supply the definition pin, election code and expected channel order. Write each channel exactly once, highest priority first, separated by commas with no spaces. The checker verifies the order against the signed definition and its amendments. Each command reads one binary packet from standard input and prints its verified JSON report. [Command implementation](../SafeVote/Reconcile/ChannelCommand.lean)

```sh
checker=.lake/build/bin/safevote-channels
ORDER=provisional,remote,mail,backup,in-person
"$checker" admissions test "$PIN" "$CODE" "$ORDER" < admissions.sva1
"$checker" canvass    test "$PIN" "$CODE" "$ORDER" < canvass.svc1
"$checker" tally      test "$PIN" "$CODE" "$ORDER" < tally.svx1
```

The example order gives provisional ballots first priority. The admissions report lists the recorded remote ballots, the canvass reports which trackers were selected, and the tally verifies their surviving contest contributions. The reason an official approved a provisional return, and the evidence linking it to the owner of a remote ballot, belong in the office review.

### Verify the office records

Run the office check on a private machine. Obtain the public definition pin and election code, and independently retain the three SHA-256 commitments to the plan, inventory and adjudication described below. All five arguments are 64 lowercase hexadecimal characters. The office command takes the channel order from the pinned plan.

```sh
"$checker" office test "$PIN" "$CODE" "$PLAN" "$INVENTORY" "$ADJUDICATION" < office.bin
```

Build `office.bin` by concatenating these pieces in order.

1. A four-byte unsigned big-endian length giving the byte count of the following JSON.
2. UTF-8 JSON `[request, openings]`, up to 1 MiB. The request is the `sv-reconcile-1` array below. Supply one `[person, saltHex]` pair per registered elector, including abstainers. Each salt is 32 bytes written as 64 lowercase hex characters.
3. The complete signed `SVX1` tally packet, up to 16 MiB, extending to the end of the input.

The checker opens each registration commitment and matches district and ballot style. It accounts for every admitted remote return, including superseded revisions, by tracker, person, credential and revision. The effective remote trackers from the private review must match the signed canvass selection. Each handle displaced by another channel must have an effective signed `not-counted` ruling with `reason.other-channel`, and every such ruling must correspond to a displacement. The checker also verifies the final tally. Success prints `matched`. A refusal prints `refuse CODE` and exits with status 1. [Office inputs](../SafeVote/Reconcile/ChannelInput.lean) · [Registration and inventory checks](../SafeVote/Reconcile/ChannelBinding.lean) · [Selection checks](../SafeVote/Reconcile/ChannelSelection.lean)

The signed test election exercises both outcomes. Approving the provisional return excludes that person's remote ballot. Rejecting the provisional return lets their remote ballot count. A ruling against a different person can yield the expected number of ballots and still fail the office check. Keep registration openings, private inventories and reviewer records out of public reports. [Signed test](../tests/private-canvass.ts)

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

The [codec](../SafeVote/Reconcile/Codec.lean) accepts restricted arrays and unescaped ASCII strings. Times and serials are canonical unsigned decimal strings below 2³². Serials begin at one. Grant `since` also serves as its generation and must match the return’s `epoch`. A remote token identifies the verified election key. Other tokens refer to separately authenticated physical-channel authorization records.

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

The office command checks the remote portion of the final tally. Physical ballot contents and their tabulation are outside its input. Deployment still needs authenticated source records for each physical channel, evidence that its inventory is complete, protected adjudication and a way to correct disputed rulings.
