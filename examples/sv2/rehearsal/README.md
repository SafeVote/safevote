# Check two receipts in a Format 2 election

**You voted twice. Which ballot counted?** In the vote on Sunday library hours, you chose **Yes**, then changed your mind and chose **No**. Both receipts match the signed record. Only **No** counted.

Run this from the repository root with Lean and Node installed.

```sh
make verify
```

SafeVote builds the verifier, recounts [the signed record](record.svt) and checks both receipts. Once the build tools and dependencies are installed, the check runs offline.

```text
Verified the Format 2 test election in Lean.
Receipt 1 matched. The original ballot did not count.
Receipt 2 matched. The replacement ballot counted.
The library measure received 0 Yes votes and 1 No vote.
```

## Check each receipt in your browser

Run `make receipt` and open [the offline checker](../../../ui/receipt/README.md) at `build/web/remote/offline.html`. Enter the contents of [definition.txt](definition.txt) in **Definition pin** and [election.txt](election.txt) in **Election code**.

1. Choose [receipt-1.json](receipt-1.json) and `record.svt`. Select **Check my receipt**. You’ll see **Recorded, but not counted**.
2. Keep the same record and choose [receipt-2.json](receipt-2.json). Select **Check my receipt** again. You’ll see **Your ballot counted**.

Each receipt contains the two election codes, a tracking code and a ballot revision. Neither shows your choice. In this example, replacing the voting key invalidated the first ballot. You can still find it in the record.

For another election, use codes you saved at setup or confirmed independently. If you see a result you didn’t expect, [keep the files and check the receipt](../../../docs/disputes.md).

## Read the Lean report

After `make verify`, run this from the repository root.

```sh
example=examples/sv2/rehearsal
.lake/build/bin/safevote verify-disposition test \
  "$(cat "$example/definition.txt")" "$(cat "$example/election.txt")" \
  < "$example/record.svt"
```

Look for the tracking codes in `ballots`. Positions start at zero. The first ballot is at position 7, the signed key replacement at 8 and the second ballot at 9. Only the second ballot has `counted` set to `true`. The totals `[0, 1]` list **Yes** first and **No** second.

The files here came from a [Chromium rehearsal](../../../tests/test_rehearsal.ts). Each new run generates fresh keys and tracking codes. One process runs all the roles, and the test decryption keys are public. Anyone can read these sample ballots.

The `safevote` executable accepts Format 2 commands. The older research commands live in `safevote-reference`.
