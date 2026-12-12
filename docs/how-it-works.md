# How SafeVote works

**You voted from home. How do you know your vote made it into the final count?**

Save your receipt. It gives you a tracking code for your ballot. When the results come in, you can look up that code and see whether your vote counted. You can even check the whole election on your own computer.

[The idea in five steps](in-short.md) · [Try the demo](../README.md#try-it-locally) · [Check two sample receipts](#6-check-your-own-receipt-offline)

<a id="the-journey-at-a-glance"></a>
<a id="1-check-that-you-have-the-right-election"></a>

## Should the library open on Sundays?

You get a private ballot assignment and a separate code from the organizer. The [voter page](../ui/format2-voter/README.md) uses the code to check that you have the right file. Open it and you’ll see the library question.

Suppose you choose **Yes**. Before you send it, you can read the question again and review your answer.

<a id="2-mark-review-and-sign"></a>

When you seal the ballot, your browser encrypts your answer. It also creates a proof that you followed the rules. For the library vote, the proof lets anyone check that you picked at most one answer while the choice itself stays encrypted.

Want to check that the draft contains **Yes**? Choose **Check this draft**. Your browser repeats the encryption locally. If it matches, you’ll see **Yes** and the tracker of the draft you checked. That draft is discarded. [Seal a fresh ballot](../ui/format2-voter/README.md#check-a-draft) when you’re ready to vote.

You sign the sealed ballot with your voting key. In the [full test poll](../ui/format2-voter/README.md#sign-with-the-local-poll-terminal), you compare the signing request’s fingerprint (SHA-256) on the voter page and the signing terminal. Approve only if they match. The signature lets anyone check that the ballot came from an enrolled key and arrived unchanged.

<a id="3-save-evidence-that-the-poll-recorded-your-ballot"></a>

## Your receipt takes you back to your ballot

The election record lists accepted ballots and other events, such as changes of voting key, in order. Witnesses sign a summary as the record grows. Your browser checks the signatures and looks for your exact signed ballot at the expected position. When it finds a match, you can choose **Save receipt**.

Save the receipt for your own check after voting closes. Keep it private.

**Lost your connection before you got a receipt?** On the voter page, choose [**Check the record**](../ui/format2-voter/README.md#if-you-lose-your-connection). Your browser can find the saved ballot and offer the receipt without sending the ballot again.

<a id="4-see-why-two-receipts-can-lead-to-one-vote"></a>

## What happens if you vote again?

In the [library demo](../README.md#try-it-locally), you get a replacement voting key before the polls close. Under the rules for this election, that retires your first ballot. This time you choose **No**. Save the new receipt alongside the first.

<p align="center">
  <a href="screenshots/voter-ballot.png"><img src="screenshots/voter-ballot.png" width="30%" alt="The library question with Yes, No and Leave blank available"></a>
  <a href="screenshots/voter-review.png"><img src="screenshots/voter-review.png" width="30%" alt="Review screen showing where to change an answer or seal a ballot"></a>
  <a href="screenshots/voter-recorded.png"><img src="screenshots/voter-recorded.png" width="30%" alt="Ballot recorded, with a tracker and Save receipt button"></a>
</p>

When voting closes, look up each receipt. Here’s what you’ll find.

| Receipt | What you’ll see | Why |
| --- | --- | --- |
| First | **Recorded, but not counted** | Your original ballot stays in the record so you can see what happened to it. The key replacement took it out of the count. |
| Second | **Your ballot counted** | The checker confirms your replacement counted. In this one-voter example the public total is one No. |

You know which way you voted each time. The receipts themselves show the tracking codes and leave out both answers.

<a id="5-close-voting-and-check-the-total"></a>

## Anyone can check the result

How do you add up votes without reading each one? SafeVote uses a kind of encryption that lets you add the answers **while they’re still sealed**. The people entrusted with the election keys, called guardians, open the totals and provide proof that those numbers match the encrypted sum.

The signed election record contains the evidence for every step of the count. You can download it and have SafeVote check the signatures, apply the rules that decide which ballots count, and verify the totals. A neighbor, journalist or election observer can do the same with their own copy. They don’t need your receipt.

<a id="6-check-your-own-receipt-offline"></a>

## Try both receipts yourself

The [sample election](../examples/sv2/rehearsal/) has two recorded ballots and one counted vote, so you can tell at a glance whether the result adds up. Once you have the files and the [offline checker](../ui/receipt/README.md), you can disconnect from the internet.

1. Open the checker. Enter the two codes from `definition.txt` and `election.txt`. Together they identify the election and its rules.
2. Select `record.svt` and `receipt-1.json`. Choose **Check my receipt**.
3. Keep the same election record and repeat with `receipt-2.json`.

The result is **zero Yes votes and one No vote**. You can also run `make verify` from the project folder to check both receipts at once.

[![The library result shows both receipts, one counted ballot and a failed check on an altered record.](screenshots/dev-result.png)](screenshots/dev-result.png)

If a tracker is missing or the record fails verification, keep your files. [Here’s how to follow up](disputes.md).

<a id="compared-with-a-ballot-in-the-mail"></a>

## From the mailbox to the count

With mail tracking you can follow an envelope to the election office. SafeVote’s goal is to let you follow your ballot through the count, from home. [See how the two approaches compare](mail-in.md).

<a id="what-this-design-does-not-solve"></a>

## What still depends on trust?

**Your device and the election office.** You rely on your device to show the right question and seal the answer you picked. Election officials still need to confirm who can vote, deliver the right ballot and handle lost keys. Voting at home also means someone nearby could pressure you.

**Your privacy.** The demo runs on one computer and uses public decryption keys. Anyone can read the demo ballots. A real election needs independent guardians to protect those keys. The public record also lets people link replacement ballots to the same voter identifier.

**The copy you check.** Get the election codes from a source you trust, separately from the results. The checker can verify the file in front of you. To know that everyone saw the same final result, voters and observers need independent copies they can compare.

[Glossary](glossary.md) · [SafeVote in short](in-short.md) · [Run a poll](organizer.md) · [What the proofs cover](assurance.md) · [Read the Format 2 specification](spec/README.md)
