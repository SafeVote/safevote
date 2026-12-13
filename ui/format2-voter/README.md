# How do I know my ballot arrived?

When SafeVote verifies your exact signed ballot at the expected position in the election record, you’ll see **Ballot recorded**. Select **Save receipt** to [check whether it counted](../receipt/README.md) after the election closes.

Lost your connection after submitting? [Check the record without resending your ballot](#if-you-lose-your-connection).

## Choose a language

Use **English** or **Español** at the top of the voter page. You can switch languages while voting, signing or checking a saved ballot. The page keeps your progress and starts in English when you reload. The election title, question and answer choices keep their original wording so you can check exactly what the election published.

Selecciona **Español** en la parte superior para ver las instrucciones en español. Puedes cambiar de idioma sin perder lo que llevas hecho. El título de la elección, la pregunta y las opciones conservan el texto original. Si no entiendes la pregunta o las opciones, pide ayuda a quien organiza la elección antes de firmar.

## From assignment to receipt

Ask the organizer for the voter site address and your [private assignment file](../../scripts/dev/assignment.ts). Get the assignment code separately through a trusted channel. Keep both private and save them for retries.

1. Paste all 64 characters into **Assignment code (SHA-256)**. Use digits 0–9 and lowercase letters a–f, without spaces or line breaks. Select **Open assignment file** and choose your file.
2. Choose **Yes**, **No** or **Leave blank**. Select **Review answer**, then **Change answer** if you need to make a correction.
3. Select **Seal ballot for signing**. You have two minutes to [check the draft](#check-a-draft) or choose **Continue to signing**. Keep the page visible while you sign.
4. If the page offers **Download signing request**, compare its full SHA-256 digest with the one on the [signing terminal](#sign-with-the-local-poll-terminal). Sign when they match, then use **Choose signature file and submit** to send your ballot. If it offers **Sign with voting passkey**, [confirm on your device](#sign-with-a-voting-passkey).
5. When you see **Ballot recorded**, save your receipt and keep it private.

If you see **We couldn’t verify this assignment**, select **Try again** and try the original code and file. If they still don’t match, contact the organizer. Never calculate the expected code from the file you received.

## Check a draft

When you see **Your ballot is sealed**, choose **Check this draft**. The browser can do this offline. It repeats the encryption on your device and compares the result with the draft identified by the tracker on your screen.

If the check passes, compare the answer on the screen with the choice you made. The browser has discarded that draft. Choose **Review for a fresh ballot** to keep your answer or **Change answer** to edit it. Seal again and look for a new tracker. Choose **Continue to signing** when you’re ready.

If the check fails or you see an unexpected answer, stop and contact the organizer. Keep the draft tracker private. A check applies only to the draft you chose to test. [Save the receipt](../receipt/README.md) for the ballot you eventually cast.

## Keep evidence for a dispute

On **Ballot recorded**, **Save receipt** gives you a small JSON file with your tracker and ballot revision for the usual [offline receipt check](../receipt/README.md). To keep the signed history your browser checked, take these steps before clearing the screen.

1. Open **Keep evidence for a dispute** and select **Save witnessed record**. The browser offers `witnessed-admission.sva`. If you checked the record after a lost reply, the file may include later ballots.
2. Write down **Your ballot’s position in the record**. Positions start at zero. Keep this number with your receipt and the witnessed file.
3. After voting closes, an independent reviewer can [compare that saved history with the signed final record](../../docs/disputes.md#compare-a-witnessed-admission-with-the-voting-close) under the separately confirmed election codes.

This download can link you to your ballot. Keep it private. Clearing the screen leaves downloaded files on disk. Choices in the file are encrypted. The rehearsal publishes its guardian secrets, so anyone with the record and those secrets can recover the choices. Use fictional votes.

## If you lose your connection

If you left the page, return to the same voter address in the same browser profile. Enter the same code and open the original assignment file. Keep the browser’s site data.

On **Recording unconfirmed**, choose **Check the record**. Your browser sends only the two public election codes to fetch the signed history. It [compares your saved ballot and tracker](../../docs/spec/submission-wire.md#check-an-interrupted-submission) on your device.

| What you see | What to do |
| --- | --- |
| **Ballot recorded** | The exact signed ballot appears at the expected position. Save your receipt. |
| The record ends just before the expected position | Choose **Retry the same ballot** to resend the original without signing again. A newer copy of the record might already include it. |
| A different entry appears at that position and the screen still says **Recording unconfirmed** | Keep your saved ballot and contact the organizer. This check couldn’t establish what happened to your ballot. |
| The check couldn’t finish | Try **Check the record** again or [check an observer’s copy](#if-the-service-check-cant-finish). |
| **Your saved ballot needs review** | [Read the finding and keep your saved ballot](#if-your-saved-ballot-needs-review). |

A message about voting hours can’t tell you whether an earlier attempt arrived. You can still check the record. Ask the organizer for help before preparing another ballot if you lose access to the saved one.

### If the service check can’t finish

With the page still open, choose **Check a signed copy from an observer**. Get the observer code through a trusted channel separate from the file. Paste the code and select the signed `.svj` file, or [use an election-office notice](#use-an-election-office-notice). The check runs on your device without contacting the voting service.

The result describes that one copy. Even if it shows your exact ballot, it can’t tell you whether the voting service has the same record. Keep the file private. Choose **Close and keep my saved ballot** and reopen your assignment to check the service again. An observer check never issues a receipt or clears the saved ballot.

### Compare another record

If **Check the record** verifies a history but can’t confirm your exact ballot, you can compare a second copy on your device. Keep your ballot and tracker private.

- For a witnessed voting history (`.sva`), choose **Compare another record (optional)** and select the file.
- For a signed observer file (`.svj`), get the observer code through a separate trusted channel. Open **Compare an observer’s signed record**, paste all 64 lowercase hexadecimal characters into **Observer code**, then choose the file. A match means the key identified by that code signed this history. If the check fails, recheck the code through that separate channel. Ask the observer to confirm the file.

For a signed observer file, the page checks the times given by the observer and the witnesses. A recent copy needs both a collection time and enough witness signatures between 24 hours ago and five minutes ahead on your device clock. If the file falls outside that window, check your clock and ask for a newer copy. Keep the original. The page still compares it so you can spot disagreements.

The page shows what each record says about your ballot. The first comes from the voting service and the second from your file. Their entries can match, or one record can continue where the other ends. If entries at the same position differ, you’ll see **The signed records disagree**. Note the first differing position before leaving the screen. Positions start at zero. A disagreement stops further file selection on this screen.

If a reviewer needs to locate the two records, open **Identify these records for a private review** and choose **Save checkpoint references**. The file lists the size and root of the service record first and the file you chose second. It leaves out your ballot and tracker. Share it privately, since a record size can help narrow down when you voted.

To keep both sides of a disagreement, open **Keep both records** and select **Save the first record** before you leave. Store `disputed-history.sva` privately with the second file you chose. Keep track of where each came from. These records may identify your ballot.

If a file check fails, the earlier finding stays visible and you can try again. A successful comparison opens the review screen and keeps your saved ballot, even if the second file contains an exact match. You can’t resend a ballot or get a receipt from that screen. Even a recent copy can miss a later ballot. The time check can’t establish that the sources are independent or give you permission to vote again.

### Use an election-office notice

If the office sent you a `.json` approval file, you can use it to check one signed observer record.

1. Ask the election office for the current **approval revision** and **fingerprint** through a channel you already trust, separate from the file. A fingerprint is a string of 64 letters and digits that identifies this exact file. If the office has paused distribution or can’t confirm the latest revision, stop here and keep your saved ballot.
2. Paste the fingerprint into **Approval file fingerprint (SHA-256)** and choose **Open the approval file (.json)**. Check the revision, observer and record source. If the observer’s key has changed, choose **Cancel and go back** until the office confirms the new observer code.
3. Choose **Use this code for one check** and select the signed `.svj` file. Your device checks who signed it and compares the record with your saved ballot.

**Use this code for one check** leaves no new reference. On your own device you can instead choose **Check once and save the fingerprint**. After a successful file check this browser keeps the approval revision, the fingerprint and a digest of the office key. It indexes them by a digest of the election identifiers, observer and source. Other people using this browser could tell which approvals you checked. This separate store contains no ballot or assignment.

For the same election, observer and source, the browser accepts the same approval again. To move forward, review the next linked revision and choose **Check once and update the saved fingerprint**. A different office key, an older or conflicting approval, or a missing revision stops this path. If the reference changes during a check, start the review again. On disagreement, keep the files and contact the office. Don’t clear the warning by forgetting the reference.

**Get the current fingerprint independently every time.** A saved reference cannot reveal a pause, a withheld decision or a restore of older browser data. A different browser, site address or profile won’t have this reference. Pasting an independently obtained observer code directly checks that one file without using or changing saved approvals.

To remove the references, return to **Open your test ballot**. Expand **Saved office approvals on this browser**, then choose **Forget all office approvals for this site**. This removes the local check against older or conflicting approvals for every election at this site. It leaves encrypted retry data alone. Clearing all site data can erase your saved ballot.

### If your saved ballot needs review

You’ll see this screen after a successful comparison or if the first check finds a problem below. Each finding applies only to the record it describes.

- **Your tracker appears.** The same tracker can appear later or with a different signature. SafeVote can’t confirm your exact signed ballot at the expected position.
- **A different ballot used your ballot number.** Your saved ballot can’t be added to this record, even as more entries arrive. Your ballot number counts ballots for your account. The position counts entries across the entire election.
- **Your voting credential changed.** The saved ballot was signed with an earlier credential. The record checked here requires a different one. A later key change could affect that finding.

Tell the organizer what the screen says. Keep your private files to yourself. Select **Close and keep my saved ballot** to clear the findings and return to the assignment screen. The encrypted ballot stays in this browser’s site data. Reopen the original assignment with its code in the same browser profile to check again. Clearing site data can erase the saved ballot.

Only the [final record](../receipt/README.md) can show whether your ballot counted.

## Sign with a voting passkey

In the [passkey replacement rehearsal](../../docs/organizer.md#exercise-a-voting-passkey-replacement), the registrar approves your replacement key before you receive a new private assignment. Open that file with its separately supplied code. The file tells your browser which passkey to request.

After **Continue to signing**, check that the address is `https://vote.example.test`. Choose **Sign with voting passkey** and confirm using your device. This signs and sends the ballot you just reviewed. Keep the page open for **Ballot recorded**, then save the receipt. If you change your mind while the prompt is open, choose **Cancel signing and start over** on the voter page.

## Sign with the local poll terminal

Keep the terminal beside the voter page. For the first voter, type `primary` followed by a space and the full request path. Keep any spaces in the path and omit quotation marks. Compare the terminal digest with the one on the page. If they match, type `sign` and use the signature file at the printed path.

In the default rehearsal, use `second` for the second voter. If you enrolled with the [voter terminal](../../docs/organizer.md#let-the-second-voter-hold-the-signing-key), make your choice and cast the ballot directly in that terminal. It checks the record and saves your receipt. Keep the private folder for [recovery](../../docs/organizer.md#recover-a-saved-terminal-ballot). After the registrar replaces the first voter’s key, use `replacement` with the new assignment. The old and new devices can’t sign each other’s requests. While voting is open, enter the active device name alone to see its assignment path and original code again.

## Privacy and recovery

Your [assignment](assignment.ts) contains the election codes, voter handle, credential, witnessed history and a private retry key. A replacement also holds the previous credential and history. A passkey replacement file includes the ID your browser uses to find the approved passkey on your device. That ID stays private when the browser submits the signed ballot. In the default local poll, each [signing device](../../remote/format2/device-child.ts) runs as a separate process on the organizer’s computer. Your key stays in that process. The organizer’s `quit` command shuts down the devices it started. A separately held voter key lasts until its own terminal closes.

Someone who replaces both the file and its code can pass the assignment check. The assignment check alone cannot confirm who delivered the file, who you are or whether you’re eligible. The [signer’s digest](../../scripts/dev/file-signer.ts) identifies the request bytes. It cannot tell you how the device interpreted your choice.

Hiding the [page](app.tsx) clears the screen and assignment code. The [voter page’s requests](transport.ts) leave out your assignment file and code, private keys, random seed and plain-text choice.

Before submitting, the browser [saves an encrypted copy](retry.ts) of your signed ballot, tracker and expected record position. Two voter tabs using SafeVote cannot overwrite each other’s pending ballot for the same assignment. SafeVote removes the matching copy only after confirming the exact ballot through submission or **Check the record**. Comparing a separate file leaves it in place.

**Trust the site before opening your assignment.** The retry database does not store the decryption key. Scripts from the same origin (scheme, host and port) can see which slots in that browser profile are occupied, their stable identifiers and the lengths of the encrypted ballots. They can also copy, replace or delete those bytes. Once you open the assignment, a compromised page could read the key, the saved packet and your choices on screen.

The [browser storage tests](../../tests/test_voter_retry.ts) show that a wrong key or altered ciphertext stops recovery. An older intact copy for the same assignment can bring the retry prompt back even after confirmation. An empty slot cannot tell you whether the ballot arrived, and the assignment alone cannot recreate the signed packet. If your saved ballot disappears, keep any receipt, contact the organizer and avoid signing again while the outcome is uncertain.

## Run and test the voter site

Run [`make run-election`](../../docs/organizer.md#run-a-complete-format-2-test-election) for both sites and the local signing devices. `make voter-web` builds the site in `build/format2-voter` without starting an election. The [session](session.ts) checks the question, election history and any credential replacement with Lean before showing the ballot. It supports one yes/no question in either display order.

Run `make hosted-format2-browser-test` with the [PostgreSQL prerequisites](../../docs/hosting.md). The [browser test](../../tests/format2-browser-voter.ts) transfers the signing files and checks that the replacement counts and the first ballot is excluded. Set `SV_ENGINE=webkit` for WebKit or `SV_A11Y=1` for accessibility checks.

### Check independent evidence before signing

The page rechecks the service’s witnessed history before offering the signing request, downloading it and accepting a returned signature. A verified successor requires a fresh review and choice. An amendment to the deadline shows the previous and revised date and time in UTC. Another copy may exist, and the signed amendment alone cannot establish that a recorder has activated it. An already downloaded request stays on the holder’s device.

In a connected practice election, select **Check independent evidence before signing** before opening the assignment. Keep the election office and its independent reviewer available on an authenticated channel separate from this voter site. Use another device or speak to the reviewer so the ballot page can stay visible. At each prompt, obtain their current approval fingerprint for this election. Select the signed office approval and the independent observer’s signed checkpoint, then confirm the rehearsal operator has synchronized this device’s clock. The page checks the files locally. It requests fresh input when opening the ballot, preparing the signing handoff, downloading the request and importing the signature.

If the office and reviewer disagree, have withdrawn the approval or cannot confirm it, select **Stop**. Escape also cancels. A changed approval or a later verified history can require reviewing the ballot again. The host relies on the separate channel and the operator’s clock confirmation. The signed files can be retained and replayed, and two matching views cannot rule out an unseen later checkpoint. See the [connected rehearsal policy](../../docs/spec/observer-history.md#freshness-policy-for-a-connected-rehearsal).

## Compare the completed count

After counting closes, open the offline comparison page with your independently obtained election digest and code. You can verify signed deliveries of the completed records from two sources and check when the sources and final witnesses signed. [Compare signed deliveries](../compare/README.md#verify-signed-deliveries-from-two-sources)
