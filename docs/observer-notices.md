# Check an observer notice before handing it to voters

An election office can check that its browser notice works with a signed
record from the approved observer. This rehearsal runs offline. It needs
no private key, voter assignment, saved ballot or receipt.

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

## Keep delivery separate

Give voters only the checked notice through an authenticated election-office
channel independent of the observer and voting service. The observer supplies
the signed record separately. The notice is unsigned. Anyone who replaces
both files can substitute a different observer. Voters
[review the observer and source](../ui/format2-voter/README.md#use-an-election-office-notice)
and approve one check at a time.

When a key changes, confirm the new public key independently, repeat both
steps and tell voters which notice supersedes the old one. Withdraw the
old copy from distribution. An old notice and matching signed sample can
still pass with the old key. The check cannot detect revocation.
