# Check an observer notice before handing it to voters

An election office can check that its browser notice works with a signed
record from the approved observer. The office can also sign an approval
for a distribution team. Both steps run offline. Only the person approving
the notice needs an office signing key. No step requires a voter assignment,
saved ballot or receipt.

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
code. The command refuses to overwrite a file.

## Check the copy you will distribute

Ask the observer for a [signed sample](hosting.md#export-a-retained-voting-history)
from this election. Set `BUNDLE` to its `.svj` path and `NOTICE` to the path
of the notice on the distribution medium. Use regular files without links.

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

## Make a checked distribution copy

The distributor obtains `CURRENT` and `DIGEST` directly from the trusted
current register for this election and observer. Never take either from
the files awaiting distribution. Set `APPROVAL` to the office approval
file and use a fresh output path.

```sh
python3 -IB scripts/observer_authorization.py distribute \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision "$CURRENT" --current-digest "$DIGEST" \
  --authorization "$APPROVAL" --output "$OUT/handout.json"
```

Each command repeats the signed sample check. The office signature in
the `safevote-observer-authorization-v1` namespace covers the revision,
the exact notice including its final newline, and both public keys without
comments. It approves the notice, so another valid sample from the same
observer and election may be used. The distributor checks both the
revision and digest, including when two approvals share a revision.
Only the original checked notice is written to the new handout file.
The [regression test](../tests/test_observer_authorization.ts) uses two
observer keys signing the same witnessed history.

## Keep a local review register

For a rehearsal on one machine, a reviewer can keep one approval sequence
in a private directory with SQLite 3.37 or later. The officer still signs
approvals separately. The reviewer keeps the signed files and the latest
trusted revision, digest and pause decision independently of this database.
Run the registered distribution check under the register owner’s account
and give the distributor the checked copy. The script does not enforce
separate officer and reviewer permissions.

Set `REGISTER` to a new file in a dedicated private directory. Initialize
it once with the first signed approval and its independently confirmed
digest. Keep this same file across restarts.

```sh
python3 -IB scripts/observer_authorization.py initialize \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision 1 --current-digest "$ROOT_DIGEST" \
  --authorization "$ROOT_FILE" --register "$REGISTER"
```

After reviewing a successor, set `REVIEWED_DIGEST` to the digest of the
exact signed approval you chose. Use the prior you reviewed against.

```sh
python3 -IB scripts/observer_authorization.py advance \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --prior-revision "$PRIOR" --prior-authorization "$PRIOR_FILE" \
  --prior-digest "$PRIOR_DIGEST" --authorization "$PROPOSED" \
  --next-digest "$REVIEWED_DIGEST" --register "$REGISTER"
```

Only one update can succeed from a given prior. The register keeps up to
4,096 approval digests. Add `--register "$REGISTER"` to **every** `distribute`
command and still supply the independently confirmed current revision and
digest. Both must match the register. The read lock covers publication of
the checked copy.

For a suspected conflict, stop handouts immediately. Run the `compare`
example with `pause` in place of `compare` and add `--register "$REGISTER"`.
A verified `signed-disagreement` or `same-statement` from any recorded prior
permanently blocks further advances and registered handouts. The command
saves the comparison report before printing it. Identical approvals or
invalid inputs leave the register unchanged. Preserve both originals.

If interrupted, keep distribution stopped until the reviewer reconciles
the retained evidence. A missing reply can follow a committed change.
To check for a lost update without making a handout, supply the latest
signed approval, revision and digest the reviewer retained independently.

```sh
python3 -IB scripts/observer_authorization.py check-register \
  "$DEFINITION" "$ELECTION" "$OBSERVER" "$SOURCE" "$PUBLIC_KEY" "$NOTICE" "$BUNDLE" \
  "$OFFICE_PUBLIC" --current-revision "$CURRENT" --current-digest "$DIGEST" \
  --authorization "$APPROVAL" --register "$REGISTER"
```

A match confirms the checked approval was at the head of the active
register when read. A paused register or a different approval fails.
It writes no handout or register entry and gives no clearance to distribute.
Check the reviewer’s independent pause decision too. A restore can
erase a pause without changing the approval digest.

Never reset the register to resume. Omitting `--register` from
`distribute` bypasses the check. This local procedure
cannot detect withheld approvals or recall copies already handed out.

## Keep delivery separate

Give voters only the checked notice through an authenticated election-office
channel independent of the observer and voting service. The observer supplies
the signed record separately. The notice is unsigned. Anyone who replaces
both files can substitute a different observer. Voters
[review the observer and source](../ui/format2-voter/README.md#use-an-election-office-notice)
and approve one check at a time.

When a key changes, confirm the new public key independently, issue the
next revision and tell voters which notice supersedes the old one. Withdraw
the old copy. The browser never receives the office approval and cannot
detect an obsolete handout. Restoring the office register together with
an earlier approval can also make that approval appear current. The office
remains responsible for key custody, revocation and timely distribution.
