# How do I know my ballot arrived?

When SafeVote finds your ballot in the signed election record, you’ll see **Ballot recorded**. Select **Save receipt** to [check whether it counted](../receipt/README.md) after the election closes.

Lost your connection after submitting? [Retry the same ballot](#if-you-lose-your-connection).

## From assignment to receipt

Ask the organizer for the voter site address and your [private assignment file](../../scripts/dev/assignment.ts). Get the assignment code separately through a trusted channel. Keep both private and save them for retries.

1. Paste all 64 characters into **Assignment code (SHA-256)**. Use digits 0–9 and lowercase letters a–f, without spaces or line breaks. Select **Open assignment file** and choose your file.
2. Choose **Yes**, **No** or **Leave blank**. Select **Review answer**, then **Change answer** if you need to make a correction.
3. Select **Seal ballot for signing**, then **Download signing request**. Keep the voter page visible while you sign. Hiding it can clear your draft.
4. Compare the entire SHA-256 digest of the request with the one on the [signing terminal](#sign-with-the-local-poll-terminal). Sign only if they match.
5. Select **Choose signature file and submit**. Picking the returned signature file sends your ballot immediately. Save your receipt and keep it private.

If you see **We couldn’t verify this assignment**, select **Try again** and try the original code and file. If they still don’t match, contact the organizer. Never calculate the expected code from the file you received.

## Keep evidence for a dispute

On **Ballot recorded**, **Save receipt** gives you a small JSON file with your tracker and ballot revision for the usual [offline receipt check](../receipt/README.md). To keep the history verified when your ballot arrived, take these steps before clearing the screen.

1. Open **Keep evidence for a dispute** and select **Save witnessed record**. The browser offers `witnessed-admission.sva`, the verified voting history through your ballot.
2. When **Your ballot’s position in the record** appears, write down the number privately. Positions start at zero. Keep it with the receipt and witnessed file for this ballot.
3. After voting closes, an independent reviewer can [compare that saved history with the signed final record](../../docs/disputes.md#compare-a-witnessed-admission-with-the-voting-close) under the separately confirmed election codes.

The last ballot in the witnessed file is yours. Someone with the file may associate its holder with that ballot. Download it only where you can keep it private. Clearing the screen leaves downloaded files on disk. Choices in the file are encrypted. The rehearsal publishes its guardian secrets, so anyone with the record and those secrets can recover the choices. Use fictional votes.

## If you lose your connection

If you see **Recording unconfirmed**, your ballot may already have arrived. Choose **Retry the same ballot** to resend the original without signing again.

If you left the page, open the same voter address in the same browser profile. Paste the same code, reopen the original file and choose **Retry the same ballot**. Keep the browser’s site data. If you can’t recover the saved ballot, ask the organizer for help before preparing another one.

## Sign with the local poll terminal

Keep the terminal beside the voter page. For the first voter, type `primary` followed by a space and the full request path. Keep any spaces in the path and omit quotation marks. Compare the terminal digest with the one on the page. If they match, type `sign` and use the signature file at the printed path.

Use `second` for the second voter or `replacement` for a replacement ballot. While voting is open, enter the active device name alone to see its assignment path and original code again.

## Privacy and recovery

Your [assignment](assignment.ts) contains the election codes, voter handle, credential, witnessed history and a private retry key. A replacement also holds the previous credential and history. Your signing key stays on the [signing device](../../remote/format2/device-child.ts).

Someone who replaces both the file and its code can pass the assignment check. The assignment check alone cannot confirm who delivered the file, who you are or whether you’re eligible. The [signer’s digest](../../scripts/dev/file-signer.ts) identifies the request bytes. It cannot tell you how the device interpreted your choice.

Hiding the [page](app.tsx) clears the screen and assignment code. The [voter page’s requests](transport.ts) leave out your assignment file and code, private keys, random seed and plain-text choice.

Before submitting, the browser [saves an encrypted copy](retry.ts) of your signed ballot, tracker and expected record position. A second tab cannot overwrite it. SafeVote deletes it once recording is verified. A compromised page can read an open ballot. Lost or restored browser data can prevent recovery.

## Run and test the voter site

Run [`make run-election`](../../docs/organizer.md#run-a-complete-format-2-test-election) for both sites and the local signing devices. `make voter-web` builds the site in `build/format2-voter` without starting an election. The [session](session.ts) checks the question, election history and any credential replacement with Lean before showing the ballot. It supports one yes/no question in either display order.

Run `make hosted-format2-browser-test` with the [PostgreSQL prerequisites](../../docs/hosting.md). The [browser test](../../tests/format2-browser-voter.ts) transfers the signing files and checks that the replacement counts and the first ballot is excluded. Set `SV_ENGINE=webkit` for WebKit or `SV_A11Y=1` for accessibility checks.
