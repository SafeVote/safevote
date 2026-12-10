# Check two receipts in a Format 2 election

A synthetic voter chose Yes on the library measure. After a credential
replacement voided the first ballot, the voter chose No. The signed public
record includes both ballots. Only the second contributes to the result.

Run `make verify` from the repository root. It builds the standalone Format 2
verifier, `safevote`, replays `record.svt` in test mode, and compares
both receipt files with the verified trackers, revisions and counting
decisions. The expected result is zero Yes votes and one No vote. Verification
uses local files once the build tools and dependencies are installed.

The `safevote` executable accepts only Format 2 commands. The older research
commands live in a separate executable, `safevote-reference`.

To inspect the Lean report directly after building, run this from the root.

```sh
example=examples/sv2/rehearsal
.lake/build/bin/safevote verify-disposition test \
  "$(cat "$example/definition.txt")" "$(cat "$example/election.txt")" \
  < "$example/record.svt"
```

The two receipts match the browser's download format. Each contains the
definition pin, election code, tracker and revision. The report lists their
zero-based log positions as 7 and 9. The signed credential replacement is
between them. The tally lists Yes first and No second.

This example came from the Chromium run of the local rehearsal in
[`tests/test_rehearsal.ts`](../../../tests/test_rehearsal.ts). Fresh runs use
new signing keys and randomness. The test ceremony uses public secrets and
one process controls all roles. Anyone can decrypt these synthetic ballots.
The pins ship with this example. In an actual verification, obtain trusted
pins independently of the record.
