# What you can check after sending your ballot

If you return a ballot by mail, you may be able to track the envelope and learn that an election office accepted it. Once the office separates the ballot from the identifying envelope to protect your privacy, how can you tell whether your ballot was included in the count?

SafeVote offers two checks you can do at home. While voting is open, you can look for your sealed ballot in the election record. After the count, you can use a saved receipt to see whether that ballot contributed to the result.

Mail voting procedures vary by jurisdiction. The examples here draw on the [CISA mail-in voting risk assessment](https://www.cisa.gov/sites/default/files/publications/cisa-mail-in-voting-infrastructure-risk-assessment_508.pdf).

## From delivery to a signed ballot

Suppose your ballot goes to an old address or someone takes it from your mailbox. The person holding the paper can mark it and try to return it in your name. Where election officials compare envelope signatures, they have to judge whether the handwriting matches. A genuine voter whose signature has changed may have little time to correct a rejection.

In SafeVote, you receive a private [assignment file and a separate code](how-it-works.md#1-check-that-you-have-the-right-election). Your browser checks that the file matches the code before displaying the ballot. Someone who gets a copy of the file still needs the assigned voting key to sign a ballot.

You [mark and review your answer](how-it-works.md#2-mark-review-and-sign) in the browser. The browser encrypts it and produces a proof that the answer follows the ballot rules. You then approve a signature on that sealed ballot. The verifier checks the signature against your enrolled public key. Someone handling many voters’ submissions could hold them back, just as someone collecting envelopes could. But changing a signed answer in transit would invalidate its signature.

## Finding out while there is still time

A late or lost envelope may leave you guessing until the deadline has passed. With SafeVote, the poll adds accepted ballots to an ordered history. Witnesses sign a summary of that history. Your browser checks their signatures and finds your ballot by a code called its **tracker** before it offers you a receipt.

If the connection drops, the poll may already have recorded your ballot. Choose **Retry the same ballot** in the original browser. It sends the same signed ballot again. If the first submission succeeded, the poll returns the original receipt. [Save that receipt](how-it-works.md#3-save-evidence-that-the-poll-recorded-your-ballot) so you can check the result later.

<a id="the-count-is-hard-to-check"></a>

## Seeing what counted

Consider a voter who receives a replacement voting key and votes again. In the [worked example](how-it-works.md#4-see-why-two-receipts-can-lead-to-one-vote), both ballots appear in the record. The replacement invalidated the first key’s ballot under this poll’s rules. Only the second ballot counted. The verifier follows the key change and selects at most one eligible ballot for the same voter entry.

After voting closes, download the signed election record and [try both receipts offline](how-it-works.md#6-check-your-own-receipt-offline). Each receipt identifies a tracker and a revision. If the checker finds your ballot, it reports whether it contributed to the tally. If the tracker is missing, keep the original files for [review](disputes.md). Absence alone cannot tell you that a later ballot replaced yours.

You can also [check the whole count](how-it-works.md#5-close-voting-and-check-the-total) without a receipt or a seat in a counting room. Anyone with the signed record, the definition pin and the election code can repeat the calculation. The verifier checks which ballots qualify, combines the selected answers while they are encrypted and checks the guardians’ proofs that the published totals match that combination. The browser and native applications run the same [Lean verification code](assurance.md).

## What the rehearsal assumes and what remains untested

The [test poll](organizer.md#run-a-complete-format-2-test-election) lets you try both checks on one computer. **Use fictional voters and choices only.** The keys that can open the test ballots are public.

**Enrollment and key custody.** The rehearsal uses [three fictional registrations](organizer.md#voter-lists-and-invitations) and temporary signing processes on the test host. A signature establishes which key authorized a ballot. It cannot establish who used the key or whether the person was eligible. Voter-controlled signing, secure delivery and independent procedures for recovering a lost key remain [open work](open-work.md). Someone who can replace both the assignment and its code can fool the file check.

**Your device and your privacy.** A receipt cannot tell you whether a compromised device encrypted the answer you intended. The public history also links ballots and key changes under the same voter entry. A tracker can help an auditor locate a disputed ballot, but it cannot identify how a suspicious batch arrived. Recording more [arrival details](open-work.md#intake-and-services) could expose voters.

**The record and the deadline.** Get the definition pin and election code from a trusted source independent of the result. A successful check applies to the copy you received. The rehearsal keeps a second database on the same computer. Restoring both copies to an earlier state can hide a loss of records. Independent custody is still needed. A retry cannot guarantee that a blocked submission will arrive in time.

**Counting time.** Paper ballots can take days to process. Combining encrypted answers changes the work involved, but the rehearsal simulates the guardians and has no election-scale [measurements](benchmark.md) showing how quickly a real count could finish. See [what the design leaves unresolved](how-it-works.md#what-this-design-does-not-solve).
