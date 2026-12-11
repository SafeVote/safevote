# Check an observer notice before handing it to voters

An election office can check that its browser notice works with a signed
record from the approved observer. To issue a handout through this tool,
the office signs an approval. The reviewer and distributor keep
[paired registers and a separate pause record](#keep-a-local-review-register).
The steps run offline.
Only the person approving the notice needs an office signing key. No step
requires a voter assignment, saved ballot or receipt.

## Prepare the notice

Use a trusted checkout with `make poll-cli` already built and Python 3.9
or later. Set `DEFINITION` and `ELECTION` to the approved definition pin
and election code. Set `OBSERVER` and `SOURCE` to the agreed identity and
collection point, and `PUBLIC_KEY` to the approved OpenSSH Ed25519 public
key file. Confirm all five inputs independently of the files being checked.

```sh
OUT=$(mktemp -d)
python3 -IB scripts/observer_history.py notice "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$PUBLIC_KEY" "$OUT/observer-notice.json"
```

The [notice](spec/observer-history.md#election-office-notice) contains the
two election identifiers, observer identity, source and public observer
code. Keep this draft for the office checks below. Voters need the
[complete signed handout](#make-a-checked-distribution-copy). The command
refuses to overwrite a file.

## Check the copy you will distribute

Ask the observer for a [signed sample](hosting.md#export-a-retained-voting-history)
from this election. Set `BUNDLE` to its `.svj` path and `NOTICE` to the path
of the proposed notice. Use regular files without links.

```sh
python3 -IB scripts/observer_history.py check-notice "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" \
  "$PUBLIC_KEY" "$NOTICE" "$BUNDLE"
```

Look for `Verified observer notice and signed history.` The command checks
every byte of the notice against the approved inputs. Lean verifies the
signed history under both election identifiers and binds the observer's
signature to the approved key, identity and source. The check writes no
files. It does not establish how recent the sample is or whether a newer
copy exists.

If the check fails, pause distribution. Check the approved inputs with
the election office and request a fresh sample from the observer. Never
take a replacement key from the sample.

## Approve a revision for distribution

Use a separate OpenSSH Ed25519 office key. The officer, reviewer and
distributor must each obtain `OFFICE_PUBLIC` from a trusted source
independent of the notice, signed sample and approval file. Keep
`OFFICE_KEY` with the officer. Use private output directories.

The office keeps one revision sequence for the two election identifiers,
observer identity and source, including across observer key changes.
Serialize approvals. Only for a new sequence, use `--prior-revision 0`
to issue revision 1. The reviewer must authenticate that first decision
through a separate trusted channel.

```sh
python3 -IB scripts/observer_authorization.py approve \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --prior-revision 0 --signing-key "$OFFICE_KEY" \
  --output "$OUT/approval.json"
```

Keep the signed file, its printed revision and SHA-256 independently
of the distributor. For every subsequent approval, set `PRIOR`,
`PRIOR_FILE` and `PRIOR_DIGEST` from the office register. Use the
proposed observer key, notice and signed sample in this command.

```sh
python3 -IB scripts/observer_authorization.py approve \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" \
  --prior-digest "$PRIOR_DIGEST" --signing-key "$OFFICE_KEY" --output "$OUT/next.json"
```

## Review one successor independently

The reviewer uses their own retained prior file, revision and digest. Set
`PROPOSED` to the new signed approval. Confirm the proposed observer key
and notice separately and obtain a signed sample for that key.

```sh
python3 -IB scripts/observer_authorization.py review \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" \
  --prior-digest "$PRIOR_DIGEST" --authorization "$PROPOSED"
```

Both operations verify the signed prior under the same office key, election
pins, observer identity and source. The observer key may change. The next
revision must be exactly one higher, at most 9007199254740991. Its signed
`previousSha256` covers the complete prior approval including the signature
and final newline. Only revision 1 omits this field. An older unlinked
approval above revision 1 cannot establish continuity.

Review prints the verified revision and digest without changing the register.
Keep the approved file and update the trusted register before distribution.
A restored distributor can accept a different branch using its own stale
register. The reviewer rejects a successor of that other branch even at
the expected revision. Two successors of the very same prior can both
verify. On conflict or an uncertain result, stop and reconcile the decision
before proceeding. Verification cannot prove that no other approval exists.

## Compare two proposed successors

If two people bring you different approvals for the next revision, pause
distribution. Use the same independently retained prior as for review.
Supply each proposed observer public key, notice, signed sample and office
approval in that order.

```sh
python3 -IB scripts/observer_authorization.py compare \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$OFFICE_PUBLIC" \
  --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" --prior-digest "$PRIOR_DIGEST" \
  --first "$KEY_A" "$NOTICE_A" "$BUNDLE_A" "$APPROVAL_A" \
  --second "$KEY_B" "$NOTICE_B" "$BUNDLE_B" "$APPROVAL_B"
```

The command checks each proposal as in a single review. It prints a JSON
report only if both pass. Read `result` even when the command exits
successfully.

| Result | Meaning |
| --- | --- |
| `same-approval` | Both signed approval files match byte for byte. The signed samples can differ. |
| `same-statement` | The office signed the same decision, but the signatures differ. Only one approval digest can be used for the next revision. |
| `signed-disagreement` | The office signed different decisions for the same revision and prior. Preserve both sets of files for investigation. |

The report includes the revision and the SHA-256 digests of the prior
and both approvals in input order. The command authenticates each voting
history separately and compares only the office approvals. It never selects
a successor or updates the register. Resolve differing digests independently
before continuing. An invalid file stops the comparison without a report.

## Check a signed copy without issuing it

Use `check-copy` to verify an approval against independently obtained
values. This read-only command checks neither the registers nor the
pause record. It accepts no output path.

The distributor obtains `CURRENT` and `DIGEST` directly from the trusted
current register for this election and observer. Never take either from
the files awaiting distribution. Set `APPROVAL` to the office approval
file.

```sh
python3 -IB scripts/observer_authorization.py check-copy \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision "$CURRENT" --current-digest "$DIGEST" \
  --authorization "$APPROVAL"
```

Each command repeats the signed sample check. The office signature in
the `safevote-observer-authorization-v1` namespace covers the revision,
the exact notice including its final newline, and both public keys without
comments. It approves the notice, so another valid sample from the same
observer and election may be used. The distributor checks both the
revision and digest, including when two approvals share a revision.
A match alone gives no permission to distribute.
The [regression test](../tests/test_observer_authorization.ts) uses two
observer keys signing the same witnessed history.

## Keep a local review register

A recorded pause must survive a restore of **both** approval registers,
even at the same revision and digest. For this rehearsal, set three new
SQLite file paths in different private directories on one machine with
SQLite 3.37 or later.

- `REGISTER` holds the distributor’s approval history.
- `REVIEWER` holds the reviewer’s copy of that history.
- `PAUSE_STORE` records an irreversible stop for that pair and the signed
  first approval. The command also reserves `$PAUSE_STORE.interlock` in
  the same directory to stop distribution before the database commits.
  Protect both files independently of the register backups.

Agree on all three paths independently of the submitted files. The
command runs as the owner of all three directories. Separate directories
let you rehearse different recovery procedures. They do not enforce
separate custody or protect against someone controlling that account.

For a new sequence only, authenticate the first signed approval and its
digest independently. Initialize the three databases and the interlock
once. All four paths must be unused. Older pause records cannot be
upgraded by copying or adding a file. If initialization is interrupted,
keep the files and suspend distribution. Never recreate a missing file
to continue an existing sequence.

```sh
python3 -IB scripts/observer_authorization.py initialize \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision 1 --current-digest "$ROOT_DIGEST" \
  --authorization "$ROOT_FILE" --register "$REGISTER" --reviewer "$REVIEWER" \
  --pause-store "$PAUSE_STORE"
```

Save the 64 lowercase hexadecimal digits printed after `Pause ID` as
`PAUSE_ID`. Keep this value in the reviewer’s trusted records outside both
backups. Use the same ID across revisions, including observer key changes.
It identifies the original pause record. It is separate from the approval
fingerprint voters use.

After reviewing a successor, set `REVIEWED_DIGEST` to the digest of the
exact signed approval you chose. Use the prior you reviewed against.

```sh
python3 -IB scripts/observer_authorization.py advance \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" \
  --prior-digest "$PRIOR_DIGEST" --authorization "$PROPOSED" \
  --next-digest "$REVIEWED_DIGEST" --register "$REGISTER" --reviewer "$REVIEWER" \
  --pause-store "$PAUSE_STORE" --pause-id "$PAUSE_ID"
```

Only one update can succeed from a given prior. The two files record
their roles, a shared random identifier and up to 4,096 approval digests
in order. The command holds a live read lock on the original pause record
until both updates commit. Keep the signed approvals and independently
trusted pins too.

## Make a checked distribution copy

Every `distribute` call requires all four files, the original pause ID,
the independently confirmed current revision and digest, and a fresh
output path. The command compares the complete approval histories and
requires both the pause record and interlock to match the original active
state. It holds all three database read locks until it has written the
exact signed approval.

```sh
python3 -IB scripts/observer_authorization.py distribute \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision "$CURRENT" --current-digest "$DIGEST" \
  --authorization "$APPROVAL" --register "$REGISTER" --reviewer "$REVIEWER" \
  --pause-store "$PAUSE_STORE" --pause-id "$PAUSE_ID" --output "$OUT/handout.json"
```

`handout.json` is a byte-for-byte copy of the verified `APPROVAL` file,
up to 8,192 bytes. It includes the notice, revision, public keys, office
signature and, after revision 1, the previous approval’s digest. Its
**approval fingerprint** is the existing `DIGEST`, the 64 lowercase
hexadecimal digits of the whole file’s SHA-256 including the final newline.
Do not reformat the file, extract the notice or substitute the observer
code for this fingerprint. Even a different valid signature on the same
notice changes the fingerprint.

## Pause distribution and check recovery

For a suspected conflict, stop handouts immediately. Use the same inputs
as for `compare`, including the independently retained prior. Preserve
both original approvals.

```sh
python3 -IB scripts/observer_authorization.py pause \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$OFFICE_PUBLIC" \
  --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" --prior-digest "$PRIOR_DIGEST" \
  --first "$KEY_A" "$NOTICE_A" "$BUNDLE_A" "$APPROVAL_A" \
  --second "$KEY_B" "$NOTICE_B" "$BUNDLE_B" "$APPROVAL_B" \
  --register "$REGISTER" --reviewer "$REVIEWER" \
  --pause-store "$PAUSE_STORE" --pause-id "$PAUSE_ID"
```

A verified `signed-disagreement` or `same-statement` from a recorded
prior permanently blocks advances and handouts from this pair. Identical
approvals and invalid inputs leave all four files unchanged.

The command takes an exclusive lock on the pause database, so a handout
already holding a read lock finishes first. It writes the verified decision
to a private file, syncs it, atomically replaces the interlock and syncs the
directory. **Distribution is durably stopped at that point**, even if the
command exits before its first database commit. It then commits the pause
database, the reviewer’s register and the distributor’s register, in that
order. Only then does it return the comparison report.

If the reply is lost, **keep distribution suspended**. To inspect the
surviving evidence, run the command above with `check-pause` in place of
`pause`. Keep the two approvals in their original order and use the
independently retained prior and pause ID. The check verifies both signed
inputs again and reads the four files under lock. It issues no handout,
makes no repair and accepts no output path.

For example, this report says only the interlock holds the exact decision
for revision 2.

```json
{"recordedBy":["interlock"],"revision":2,"status":"partial"}
```

| Status | What the reviewer found |
| --- | --- |
| `complete` | The interlock, pause database (`pause-store`), reviewer and distributor (`register`) all record this stop. |
| `partial` | Only the files in `recordedBy` record it. A crash or a restore can leave this pattern. |
| `no-record` | None records it. The command may have stopped before the first durable write, or all copies of the stop may have been lost. |

A missing, damaged or mismatched file, differing register histories or a
different recorded decision causes refusal without a report. **No result
clears an incident.** If only the interlock recorded the stop, repeating
`pause` with the same evidence in the same order can finish the database
writes. Once the pause database has committed, it refuses another pause.

To check whether both registers still match an approval and the pause
records are active, use `check-register` with the latest
signed approval, revision and digest retained independently by the reviewer.

```sh
python3 -IB scripts/observer_authorization.py check-register \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision "$CURRENT" --current-digest "$DIGEST" \
  --authorization "$APPROVAL" --register "$REGISTER" --reviewer "$REVIEWER" \
  --pause-store "$PAUSE_STORE" --pause-id "$PAUSE_ID"
```

A match applies only at the time of the check. A missing, damaged,
mismatched or paused file stops distribution. On any uncertainty
keep distribution stopped. Never replace the interlock or restore the
pause record to clear a stop. The pause ID cannot detect a rollback of
every file that recorded the stop. Until the first database commit, the
interlock alone holds that evidence. Neither pause file tracks the latest
approval revision. No local check can detect a withheld approval or
recall an earlier handout.

## Keep delivery separate

Give voters `handout.json` from a successful `distribute` run. Through a
**separate authenticated office channel**, confirm that distribution is
still active and provide the current revision and approval fingerprint
for this election and observer. Use the reviewer’s independently retained
values and `check-register` before confirming them. A fingerprint supplied
only with the handout cannot establish its origin. The observer supplies
the signed voting record separately.

The office command and the browser both verify the office signature. The
[voter page](../ui/format2-voter/README.md#use-an-election-office-notice)
checks the handout against the supplied fingerprint and election, then
asks the voter to review the observer and source for one check. It cannot
tell whether this copy came from an authorized distribution or whether
the registers changed afterward. An old handout still matches its old
fingerprint, even after a pause or key change.

On a pause or uncertainty, stop confirming fingerprints and alert voters
through the independent channel. For a key change, confirm the new public
key, approve and register the next revision, withdraw the prior copy and
send the new handout and fingerprint separately.
