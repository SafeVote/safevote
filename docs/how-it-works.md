# How SafeVote works, step by step

A voter answers **Yes** to a library measure. Later, the registrar issues the voter a replacement key. The voter uses it to submit a new ballot, this time choosing **No**. When the election closes, the voter has [two receipts](../examples/sv2/rehearsal/). Which ballot counted?

SafeVote lets the voter follow each ballot from the moment it was sealed to the final count. The browser gives each sealed ballot a **tracker**, a reference you can save on a receipt. After voting closes, anyone can use the signed election record to check the totals. The voter can use the trackers to find out how the count treated each ballot while keeping the choices off the receipts.

Here’s how that works in the Format 2 test election. We’ll follow the first ballot, see what changes when the key is replaced, then check both receipts offline.

## The journey at a glance

```mermaid
sequenceDiagram
    actor V as Voter
    participant B as Voter's browser
    participant D as Test signing device
    participant P as Poll
    participant C as Offline checker
    V->>B: Check assignment, mark and review
    B->>B: Encrypt the answer and prove it follows the rules
    B->>D: Download a signing request for approval
    D-->>B: Return the signature file
    B->>P: Submit the signed, sealed ballot
    P-->>B: Return the witnessed voting history
    B->>V: Find the ballot and save a receipt
    opt Voting key replaced in this test
        V->>B: Open the new assignment and vote again
        Note over V,P: Repeat signing and recording. Keep both receipts.
    end
    P->>P: Freeze the history, select ballots and check the totals
    P-->>V: Download the signed election record
    V->>C: Supply the two opening codes, record and one receipt
    C-->>V: Check the count and report the ballot's status
```

## 1. Check that you have the right election

> [!IMPORTANT]
> **Use fictional choices only.** One computer runs the rehearsal. Its test decryption keys are public, so anyone can read the test ballots.

In the [supervised poll](organizer.md#run-a-complete-format-2-test-election), two organizers sign in with passkeys. The registrar reviews the question and three fictional registrations. A separate signing process holds each voter’s key. The other organizer will close voting.

You’ll use three codes at different points in the election.

| What you receive | When you use it |
| --- | --- |
| **Assignment code** | Paste this private code from the trusted terminal before opening your assignment file on the [voter page](../ui/format2-voter/README.md). The browser checks that you have the exact file the organizer issued. |
| **Definition pin** | Save this at setup. It identifies the approved ballot text and rules. |
| **Election code** | Save this alongside the pin. It ties those rules to the opening voter list and the keys used for this election. |

Keep the pin and election code somewhere you trust. After voting closes, the checker will use them to recognize the election you started with.

## 2. Mark, review and sign

Choose **Yes**, **No** or **Leave blank**. In our example the voter starts with **Yes**. Review the question and answer, then seal the ballot.

The browser runs [SafeVote’s Lean code](shared-core.md) locally through WebAssembly. It encrypts the answer and attaches a proof that the selection follows the rules. This is how the poll can check that the voter chose at most one option while the answer stays encrypted.

Download the signing request. The voter page and the terminal each display a fingerprint of that request. Compare the two fingerprints before approving it. The signing process uses the voter’s key to authorize the ballot. Select the returned signature file in the browser to submit the signed, sealed ballot.

## 3. Save evidence that the poll recorded your ballot

The poll adds each accepted ballot to an ordered history. Witnesses sign a checkpoint identifying the history so far. Your browser checks those signatures and looks for your ballot’s tracker. When it finds a match, it offers a receipt.

**Save the receipt file.** It holds the tracker, the ballot’s revision number and the two election identifiers. Together they tell the offline checker exactly which entry to look up in the signed record.

If the reply gets lost, choose **Retry the same ballot**. The browser saves an encrypted copy before sending the signed ballot, so it can repeat the original submission. Keep the site data and use the same browser profile, voter site and assignment to resume.

## 4. See why two receipts can lead to one vote

Now the registrar approves a replacement key. Under this election’s rules, that change takes the first ballot out of the count. Its entry stays in the history so anyone checking the result can follow the decision.

The voter opens the new assignment, chooses **No** and repeats the signing and recording steps. The second receipt has a different tracker. The record now contains two ballots from the same voter, with one eligible to count.

The [saved example](../examples/sv2/rehearsal/) stops there so you can check the arithmetic yourself. In the [full poll walkthrough](organizer.md#run-a-complete-format-2-test-election), a second voter participates too.

## 5. Close voting and check the total

The closing organizer reviews the exact history. If another ballot arrives during review, the organizer must review the new history. Once voting is frozen, the rules determine which ballots count. The tally combines the selected answers while they are encrypted. Guardians supply evidence that lets the verifier check the opened totals against that combination.

Download the signed election record (a `.svt` file). Anyone with the record and trusted opening codes can replay the checks, including the signatures, ballot proofs, selection and totals. You need a receipt only to look up a particular ballot.

## 6. Check your own receipt offline

Build the [standalone checker](../ui/receipt/README.md) with `make receipt` and open `build/web/remote/offline.html`. You can disconnect before opening the files. Use a copy of the checker you trust.

1. For the [saved example](../examples/sv2/rehearsal/), enter the contents of `definition.txt` and `election.txt` as the definition pin and election code.
2. Choose `record.svt` and `receipt-1.json`. Select **Check my receipt**.
3. Keep the same record and use `receipt-2.json`. Check again.

| What you see | What it means |
| --- | --- |
| **Recorded, but not counted** | The first tracker is present. The replacement rule explains its exclusion in this example. |
| **Your ballot counted** | The second tracker identifies the ballot that contributed to the total. The verified result is zero Yes votes and one No vote. |
| **Tracker not found** | The record passed verification, but the ballot could not be found. Keep the files and ask the organizer to investigate. |
| **Record not verified** | No ballot status can be confirmed. Check both opening codes and obtain the complete record. |

The receipt check tells you the outcome for one ballot. To understand an unexpected exclusion, keep the record and receipts for [review with the organizer](disputes.md). Developers can run `make verify` to check the same example with native Lean.

## Compared with a ballot in the mail

SafeVote aims to replace mail-in voting. The design gives you two distinct checks at home. You can confirm that the poll recorded your sealed ballot, then check its treatment in the count after voting closes. Anyone can recheck the arithmetic from the same evidence. See the [mail-in comparison](mail-in.md) for the safeguards and their limits.

### What this design does not solve

The checks above start with a trusted assignment, a device you control and a copy of the election record. Each needs its own safeguards.

- **Enrollment and delivery.** People still have to establish eligibility and decide when to replace a key. Someone who supplies both a false assignment and a matching code can pass the file check.
- **Voter intent.** A compromised device could display one answer and seal another valid answer. The proof checks the ballot rules. Knowing the voter’s intention, or whether someone pressured them, is beyond its scope.
- **Privacy.** The rehearsal uses public test keys. A real poll needs protected keys and independent guardians. The public voter identifier also links a voter’s ballots across key changes.
- **A common final record.** The checker verifies the file you give it. The rehearsal keeps a second copy of the voting history on the same computer. Restoring both databases together could hide a rollback. Independently held copies would help voters check that everyone saw the same final history.

## Where to go next

[Run the poll](organizer.md#run-a-complete-format-2-test-election) · [Glossary](glossary.md) · [Format 2 specification](spec/README.md) · [Proofs and assumptions](assurance.md) · [Technical readiness](technical-readiness.md) · [Open work](open-work.md)
