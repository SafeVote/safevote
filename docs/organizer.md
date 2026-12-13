# Run a Format 2 test election

Should the library open on Sundays? Put your own yes/no question on the ballot, change one voter’s key and see which votes count. In the full poll you’ll save **three receipts for two counted ballots**.

| What you want to do | Run from the repository root |
| --- | --- |
| Open voting, replace a key and check the count with two organizer accounts | [`make run-election`](#run-a-complete-format-2-test-election) |
| Offer voting passkeys as an election rule | [Start a poll with the test passkey option](#offer-voting-passkeys-in-a-test-election) |
| Use three public voter IDs and ballot styles from an approved file | [`make run-election-with-roster`](#use-an-approved-voter-list) |
| Require a separate registrar signature before enrollment | [`make run-election-with-signed-roster`](#sign-the-voter-list-and-election-together) |
| Vote on a fresh question, approve its open count and check your receipt offline | [`make run-open-election`](#cast-a-ballot-and-check-an-open-count) |
| Set up a fresh election whose ballots will be shuffled and opened for counting | [`make review-open-election`](#set-up-an-election-with-an-open-count) |
| Review a completed open count and download the signed record | [`make review-open-count`](#review-a-completed-open-count) |
| Practice approving the question and voter list with one account | [`make review-election`](#create-a-format-2-test-election) |
| Run the full poll with PostgreSQL and recover the count after shutdown | [`make run-postgres-election`](#run-the-poll-with-postgresql) |

**Before you start**, set up the [development tools](development.md) on a Mac or Linux computer. Use a browser that supports passkeys and free up port 9090 for the organizer site. The poll commands start a new election. The open-count review uses a completed election and chooses a free local port. For a shorter guided demo, run `make dev`.

The demo runs on your computer. Its decryption keys are public, so anyone can read the demo ballots.

## Review a completed open count

Run `make review-open-count` to inspect the [signed exchange example](../examples/sv2/exchange/open.svu). Lean checks the complete record against its [definition pin and election code](../examples/sv2/exchange/open-pins.txt) before the organizer site opens.

1. Open the registration address printed in the terminal. Create an account with a passkey.
2. Copy **My code** into the terminal and press Enter. Open the dashboard address in the same browser.
3. Under **Verified election count**, check the two counted ballots. The city contest has one vote in each column. Match the column numbers to the options in the signed definition. Open counts with write-ins also show the names and their votes.
4. Choose **Download signed election record** to save `record.svu`. Compare its SHA-256 with the digest on screen. Type `quit` in the terminal to close the site and remove its temporary account store.

The launcher accepts a code from a sign-in within the past 15 minutes. For another completed test count, run `node scripts/dev/review-open-count.ts PIN CODE FILE` with the independently obtained definition pin, election code and path to the SVU1 file. [What the organizer can check](spec/wire-page-matrix.md#review-a-completed-open-count)

## Finalize an open count

Run `make finalize-open-count` to approve a write-in count on your computer. This walkthrough uses the [fixed test election and signing keys](../tests/open-count-rehearsal.ts). It requires the [OpenSSL 3.5 development files](spec/14-test-vectors.md#regenerate-signed-examples) for the test signer.

1. Open the registration address and create a passkey. Paste **My code** into the terminal and open the dashboard in the same browser.
2. Choose **Review count file**. Compare the election code, definition pin and count input SHA-256 with the three values in the terminal.
3. If all three match, choose **Confirm and request signatures**. The local authorities sign the count and witness the completed election record.
4. Check the two counted ballots. The city columns show 1, 0 and 1. The write-in table shows one vote for A. Download `record.svu` and compare its SHA-256 with the final digest on the page. This digest includes the new signatures.
5. Type `quit` to close the site. Keep the downloaded file if you want to [review the completed count](#review-a-completed-open-count) later.

The [rehearsal](spec/wire-service-matrix.md#finalizing-an-open-election) starts with a signed close, guardian responses and shuffle evidence. The terminal prepares the encrypted sum before your review. Your confirmation authorizes the open count and its final checkpoint.

## Create a Format 2 test election

Run `make review-election` to practice setup. If you want to cast ballots, [start the full poll](#run-a-complete-format-2-test-election) and follow these approval steps with the registrar’s account.

1. **Sign in.** Open the registration link printed in the terminal. Create an account with a passkey or sign in. Paste your private account code into the terminal when prompted.
2. **Write the question.** Open the dashboard in the same browser profile. Under **Set up an election**, enter a title and one yes/no question. Pick a ballot style for each of the three voters. West shows No first. East shows Yes first.
3. **Choose the timing.** Leave **Set voting and retention times (UTC)** unchecked to practice at your own pace. To use a schedule, check the box and [enter all four times](#schedule-voting-and-retention).
4. **Review the election.** Select **Review election and voter list**. Check the wording, each public voter ID and its ballot style. Compare **Manual timing** or all four UTC times with the terminal. Compare the three codes labeled **Election definition**, **Voter list** and **Election code**. Stop if anything differs or a time is missing.
5. **Save the two codes you’ll need later.** The offline receipt checker calls the **Election definition** value the *definition pin*. Save it and the **Election code** separately from the result.
6. Choose **Approve election and voter list** or **Approve election, schedule and voter list**, then press Enter in the terminal. If you requested a [signed voter list](#sign-the-voter-list-and-election-together), supply the registrar’s signature next. SafeVote enrolls the devices, runs the key ceremony and checks the opening record.

If the dashboard can’t confirm approval, choose **Reload review**. Check the saved details before deciding whether to approve again. Pressing Enter in the terminal before approval prints the comparison again.

[Set up the question](screenshots/organizer.png) · [Review the voter list and election codes](screenshots/roster.png)

The terminal prints a command to check the opening record again. You’ll find `admissions.sva` and `pins.json` under `build/reviews/<id>/`. The record has three registrations and no ballots. The dashboard and terminal run on the same computer, so their agreement alone can’t authenticate the election independently.

With `make review-election`, setup ends here and the signing devices shut down. The accounts and approval journal stay in `organizer-data/`. To cancel setup, type `quit` at a prompt.

### Set up an election with an open count

Run `make review-open-election` to approve a new question and enroll three test voters. You’ll use one organizer account.

1. Sign in at the registration address, paste **My code** into the terminal and open the dashboard. Enter your yes/no question and choose each voter’s ballot style.
2. Select **Shuffle and open ballots for counting**, then **Review election and voter list**. Check that the dashboard shows **Open count** and that the terminal shows the same counting method. This election uses manual timing and hybrid voting keys.
3. Compare **Election definition**, **Voter list** and **Election code** on both screens. Save the definition pin and election code. Choose **Approve the open count and voter list**, then press Enter in the terminal.
4. The terminal enrolls the voters, verifies the witnessed opening record and saves `admissions.sva` and `pins.json` under `build/reviews/<id>/`. Run the printed `verify-open-admissions` command to check the record again.

This setup walkthrough ends at enrollment. To cast a ballot and check its receipt, start a fresh election with the command below.

### Cast a ballot and check an open count

Run `make run-open-election`. You’ll use the dashboard as the organizer and the terminal as one enrolled voter.

1. Follow the [open-count setup steps](#set-up-an-election-with-an-open-count). Save the definition pin and election code at approval. You’ll use them again after downloading the result.
2. When the terminal shows your question, enter `Yes`, `No` or `Blank`. Review your selection and ballot tracker. Type `sign` to cast the ballot. The terminal prints the path to your witnessed `receipt.json`.
3. The rehearsal reopens `open-intake.sqlite` in the review folder, checks the witnessed ballot, then closes voting and prepares the count. Reload the dashboard in the same account and choose **Review count file**. Compare the definition pin, election code and count input SHA-256 with the three values in the terminal. Choose **Confirm and request signatures**.
4. Check the counted ballot and column totals. Choose **Download signed election record** to save `record.svu`. Press Enter in the terminal after the download. It saves a matching copy as `build/reviews/<id>/final.svu`.
5. Open `build/web/remote/offline.html` in Chromium or WebKit. Enter the two codes you saved at approval, choose the downloaded `record.svu` and your `receipt.json`, and select **Check my receipt**. The result should say **Your ballot counted**. You can do this with the organizer site closed and the browser offline. [Receipt checker guide](../ui/receipt/README.md#check-your-receipt)

### Offer voting passkeys in a test election

By default, voters sign ballots with hybrid voting keys. To let the registrar offer voting passkeys as well, start the poll from the repository root with these commands.

```sh
make poll-assets
node scripts/dev/organizer-review.ts --vote --allow-mixed-test
```

On **Set up an election**, check **Allow a voting passkey in this test election**. Leave it unchecked to keep the default. On the review screen, check that **Voting passkeys allowed in this test election** names `vote.example.test`. Compare that site and the election codes with the terminal before approving. The signed definition fixes which voting keys the election accepts. The passkey you use to sign in as an organizer serves your account.

Each voter starts with a hybrid key and can cast and save a receipt on the ordinary voter page. Choosing this policy allows a later passkey replacement. The command above keeps the prearranged hybrid replacement. To try the entire passkey journey, run the [browser test](#exercise-a-voting-passkey-replacement). [Hybrid voter rehearsal](../tests/mixed-hybrid-page.ts)

### Schedule voting and retention

Enter each time in UTC, including seconds and the final `Z`. For example, `2030-01-01T09:00:00Z` means 09:00 UTC on January 1, 2030. Choose dates that leave you enough time for setup, voting and key replacement.

| Field | What to enter |
| --- | --- |
| **Voting opens** | The first second when a new ballot or key replacement can be accepted. |
| **Voting closes** | A later time. From this second onward, the operator can close and count once pending work finishes. |
| **Keep public records until** | A time at or after voting closes. |
| **Keep the archive until** | A time at or after the public retention deadline. |

The signed election definition records these times. Both SQLite and PostgreSQL check voting hours when reserving a new ballot or key replacement. A request that already secured a place can finish after closing. The operator still needs to close and count.

If the service reports that voting is outside its hours while you expect it to be open, check the service clock. A clock that has moved backward can also block new requests. Don’t change the schedule or the stored record to force a vote through.

You’re responsible for keeping the records. The rehearsal doesn’t automatically publish, archive or delete files at the retention deadlines.

## Run a complete Format 2 test election

```sh
make run-election
```

The **registrar** approves the question and voter list and can replace a voting key. The **operator** closes voting and downloads the result. Use a separate browser profile for each account. The organizer and voter sites run locally, with SQLite for storage.

**Set up the poll**

1. Open the printed registration link. Create a passkey account for the registrar or sign in. Paste that account’s private code at the first prompt. At the second prompt, open the link in the other profile and sign in as the operator. Check the account before pasting its code. The terminal hides your input.
2. In the registrar’s profile, follow [steps 2–6 above](#create-a-format-2-test-election) to approve the question, timing and voter list. Keep the definition pin and election code for the receipt checks.
3. **Keep the terminal open until you download the result.** It prints the voter site address and instructions in both languages, followed by the first voter’s private assignment file path and code.

**Invite a browser voter.** The terminal prints English and Spanish instructions just below `Voter site`. Copy only the block in the voter’s language. The address opens on this computer. Give the voter their private assignment file and provide its code separately through a trusted channel. Never share the terminal transcript. The invitation gives directions only. It does not enroll a voter or establish eligibility.

**Cast the first ballot**

1. Open the voter site beside the terminal. Paste all 64 lowercase hexadecimal digits into **Assignment code (SHA-256)**. Select **Open assignment file** and choose the matching file.
2. Choose **Yes**, **No** or **Leave blank**. Select **Review answer**, then **Seal ballot for signing** and **Download signing request**. Keep the voter page visible while signing. Hiding it clears the draft.
3. In the running poll terminal, type `primary`, a space and the full path to the downloaded request. Include any spaces in the path. Leave out quotes and shell escapes.
4. Compare the entire SHA-256 digest on the voter page with the one in the terminal. This time you’re checking the signing request. Only type `sign` if the two match. A match identifies the file but can’t tell you how the device interpreted your choice.
5. Select **Choose signature file and submit** and open the signature file named by the terminal. This sends the ballot immediately. When **Ballot recorded** appears, select **Save receipt**. If you want a witnessed copy for offline review, [save it and note the ballot position](../ui/format2-voter/README.md#keep-evidence-for-a-dispute) before selecting **Finish and clear this screen**. Keep each receipt private.

**Replace the key and vote again**

1. Reload the registrar’s dashboard. Check the election codes, voter’s public ID, new key digest and the record’s size and root. Select **Review key replacement**. Confirm that the voter must vote again. In this poll the old key stops working and the first ballot stays in the record but no longer counts. Select **Replace voting key** and save the updated record.
2. Type `replacement` in the terminal for a new assignment file and code. Repeat the ballot steps with that pair. Use `replacement` before the request path. Save the new receipt.
3. Type `second` for the other voter’s file and code. Repeat the ballot steps using `second` before the request path. Save this third receipt. The middle registration stays unused.

**Close voting and check the receipts**

1. Reload the operator’s dashboard. Compare the election codes, record size and root with your copy. Select **Review close and count**. Closing permanently stops new ballots and key changes. If another ballot arrived during review, refresh and check the latest record before proceeding.
2. Choose **Close voting and count**, then **Download final election record**. Save the `.svt` file before typing `quit` to stop both sites and retire the devices. If you need another copy later, you can [recover a completed result](#recover-the-signed-record-after-closing) with either database.
3. Open the [offline checker](../ui/receipt/README.md) at `build/web/remote/offline.html`. Enter the definition pin and election code you saved at setup. Choose a receipt and the final record, then select **Check my receipt**. Repeat for each receipt. For an independent check, obtain the codes and checker from trusted sources separate from the record.

You should find **all three ballots** in the record. The first is excluded. The replacement ballot and the second voter’s ballot count. A blank ballot counts toward turnout without adding a Yes or No vote.

**If something goes wrong**

| What happened | What to do |
| --- | --- |
| You need an assignment again | While voting is open, type the active device name alone. Use `primary` before replacement, `replacement` afterward or `second` for a file-based second voter. A paired voter keeps their original private copy. The original code survives a supervised restart, even if the file changes. The terminal can’t restore a lost file. |
| The page can’t verify the assignment | Choose **Try again** and check the file and code with the organizer. Never calculate a new code from the file you’re checking. |
| The device refuses to sign | Check the device name against the assignment. A device refuses a different election, voter or key. The primary and replacement devices belong to the same voter but can’t sign each other’s requests. |
| The voter site says it’s outside voting hours | Check the UTC schedule. If you submitted earlier, choose **Check the record** to look for your ballot without resending it. |
| The registrar sees **Voting key replacement declined** | If voting hasn’t started, wait until opening, choose **Refresh assignment** and review the latest record. You can’t start a replacement after closing. |
| The operator sees **Too early to close voting** | Wait until the scheduled closing time, choose **Refresh assignment** and review the latest record before trying again. |
| You lost the reply after submitting | Choose **Check the record**. The browser compares the saved ballot locally. If the record ends just before the expected position, choose **Retry the same ballot**. [Reopen a saved ballot](../ui/format2-voter/README.md#if-you-lose-your-connection) |
| A voter sees **Your saved ballot needs review** | Ask them to describe the [finding](../ui/format2-voter/README.md#if-your-saved-ballot-needs-review) without sending private files. If they [compared another record](../ui/format2-voter/README.md#compare-another-record), ask for both findings and any first difference before they choose **Close and keep my saved ballot**. Have them preserve the browser’s site data. |
| The dashboard says **Result unconfirmed** | Choose **Retry the same request** to check whether the key replacement or close took effect. |

**Keep the private files separate from the result.** Each assignment contains a private retry key. Open it only on the printed voter site and keep the original for retries. Never publish `build/reviews/<id>/private/`. It holds assignments, signatures and the [private journals](#restart-the-voter-site-during-a-poll). In the SQLite poll it also holds the primary ballot database, `test.sqlite`.

For a second opinion on an interrupted submission, a custodian can [export a verified voting history](hosting.md#export-a-retained-voting-history) from the retained journal during voting or after stopping it. The [observer handoff](hosting.md#authenticate-an-observers-copy) lets a recipient check who supplied the file before comparing it locally. Keep the database, assignments and keys private. The rehearsal’s stores share one operator.

### Use an approved voter list

Start with the [sample roster](../examples/sv2/approved-roster.txt) to practice checking the registrar’s list against a separate copy. Use only pseudonymous test IDs, also called voter handles. These IDs are public. Keep names, contact details and any link to a person out of the file.

Get the SHA-256 digest of the exact file through a separate trusted channel. For example, call the person who approved the list at a number you already know and have them read the digest from their copy. Someone who can replace the file and the digest together can substitute a different list.

```sh
make run-election-with-roster
```

1. At **Approved roster file**, enter `examples/sv2/approved-roster.txt`. At **Approved roster SHA-256**, paste all 64 lowercase hexadecimal digits of the confirmed digest. For this sample only, use `191b3e7ebbc5f21df726bbfd8429f00b01737656fc82c71fb95f2e559af2c900`. If verification fails, setup stops. Check the file and digest with the source before starting again.
2. Follow the [poll setup](#run-a-complete-format-2-test-election) with separate registrar and operator accounts. For the sample, leave the styles at **West**, **West**, **East**.
3. Before approval, check **Roster SHA-256** in the terminal against the confirmed digest. Compare all three public IDs and styles in the terminal and dashboard with the approved copy. Check the election codes as usual. Stop if anything differs.
4. Continue voting. The first row is `primary`, the middle row sits out and the third row is `second`. The replacement key belongs to the first row.

The file digest covers only the roster text. The dashboard’s **Voter list** code commits to the election’s registrations, including the voting credentials and a fresh salt. Expect a different value. [Enrollment](spec/submission-wire.md#enroll-test-public-keys) checks that the devices hold the corresponding private keys. These checks establish neither a person’s identity nor their eligibility.

To use another test list, choose a regular file with no symbolic links in its path. Save plain ASCII with `safevote-test-roster-v1` on the first line. Add exactly three rows, each a 64-digit lowercase hexadecimal ID, one space and `east` or `west`. Sort by ID in strictly increasing order. End every line with a single LF, including the last.

To combine the list with a [voter-held key](#let-the-second-voter-hold-the-signing-key), start the organizer with the commands below. Then follow the voter steps below. Confirm the voter’s public key digest directly with them, separately from the roster digest.

```sh
make poll-assets
node scripts/dev/organizer-review.ts --vote --roster --external-second
```

### Sign the voter list and election together

Use two terminals to practice a second approval. The registrar signs the exact roster digest and the three election codes **after dashboard approval and before enrollment**. This Ed25519 key is separate from the passkey used to sign in.

**Registrar terminal.** Run this once for a new test election. It creates a private temporary folder for the signature and keeps a throwaway private key in memory. Leave it running at **Request path**.

```sh
node --input-type=module -e '
import { generateKeyPairSync, randomBytes, sign } from "node:crypto"
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline/promises"

const dir = mkdtempSync(join(realpathSync(tmpdir()), "sv-registrar-"))
const { privateKey, publicKey } = generateKeyPairSync("ed25519")
const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url")
console.log("Registrar public key", raw.toString("hex"))
console.log("Election reference", randomBytes(32).toString("hex"))
console.log("Current roster revision", 1)
const tty = createInterface({ input: process.stdin, output: process.stdout })
const request = readFileSync(await tty.question("Request path: "))
if (!/^safevote-test-roster-approval-v1\n[ -~\n]+\n$/.test(request.toString("latin1")))
  throw Error("Unexpected approval request")
process.stdout.write(request)
console.log("Current Unix seconds", Math.floor(Date.now() / 1000))
if (await tty.question("Type sign after checking every line: ") === "sign") {
  const file = join(dir, "approval.sig")
  writeFileSync(file, sign(null, request, privateKey), { flag: "wx", mode: 0o600 })
  console.log("Signature file", file)
}
tty.close()
'
```

**Organizer terminal.** From the repository root run the following command. If you invoke the script directly, use `--signed-roster` in place of `--roster`.

```sh
make run-election-with-signed-roster
```

1. Enter the [sample file and its confirmed SHA-256](#use-an-approved-voter-list). Then enter the registrar’s public key, election reference and current roster revision in that order. The first two are each 64 lowercase hexadecimal digits. For this fresh example the revision is `1`.
2. [Review and approve the election](#create-a-format-2-test-election) as usual, including all three IDs and their styles. Press Enter in the organizer terminal. Copy just the path after **Registrar approval request file** to **Request path** in the registrar terminal.
3. **Check every line before signing.** Expect `safevote-test-roster-approval-v1`, then the correct `issuer`, `reference`, `revision` and `roster` digest. Compare `definition`, `roll` and `election` with **Election definition**, **Voter list** and **Election code** on the reviewed dashboard. Compare `issued` with **Current Unix seconds** and check that `expires` is 900 seconds after `issued`. Stop on any mismatch or extra line.
4. Type `sign` in the registrar terminal. It signs the exact bytes you just saw, including the final line break. At **Detached registrar signature file** in the organizer terminal, enter the printed signature path. Use the original 64-byte binary file with no symlinks in its path. SafeVote must accept the signature and claim enrollment within 15 minutes of issue. The expiry second is already too late. Once enrollment succeeds, [continue voting](#run-a-complete-format-2-test-election).

**If setup stops**, keep `organizer-data/approvals.sqlite` in place. The organizer records the revision and challenge together before asking devices to sign.

- If you know the claim never committed, check the clock and inputs, then start a new review. Obtain a fresh signature for the new request. The registrar can approve the same revision if it is still current and unused.
- If the claim committed or you are unsure, treat that revision as spent. Even a crash before the first device signs can leave the claim committed. Ask the registrar to confirm a higher approved revision before starting another review of that election.

**Keep the trust inputs separate.** For independent approval, the registrar should control the key on a separate device. Confirm the registrar public key, stable election reference, current positive revision and roster digest independently of the request. For later revisions, keep the same key, reference and journal. The journal rejects revisions at or below the highest consumed for that key and reference. Changing either starts a separate revision history. Replacing or restoring the journal can lose that protection. SafeVote has no authoritative voter feed to detect a newer list elsewhere.

The sample registrar command generates a new key and reference every time and discards the private key on exit. Rerun it only to practice a **new test election**. To approve multiple revisions of one election, the registrar needs to retain control of the same key and sign each [new request](spec/submission-wire.md#registrar-approval-before-enrollment) on a trusted device.

### Let the second voter hold the signing key

The second voter can read the question, choose an answer, sign and check the receipt in a terminal they control. The terminal prepares the ballot with the same Lean code as the browser. The organizer receives the public key and proof of enrollment.

Use two terminals on the same computer for this rehearsal. The voter site listens only on the loopback address. Both terminals need the same [development tools](development.md). Have OpenSSL on the command path. The organizer command creates two private folders with different one-day test certificates. Each terminal trusts the other certificate in its folder. This demonstrates delivery on one computer where the person running setup controls both folders. An election would need separate provisioning and an eligibility check for the person behind each certificate.

**Organizer** — start the poll in the first terminal.

```sh
make run-election-with-voter
```

Keep the two identity paths handy. Sign in to both organizer accounts. At **Enrollment identity folder** enter the **Authority identity folder**. The terminal will print a port number.

**Voter** — after the organizer site starts, open a second terminal in the repository root. Create an empty private folder and save its path for recovery.

```sh
VOTER_DIR="$(mktemp -d "$HOME/safevote-voter.XXXXXX")"
echo "$VOTER_DIR"
```

Choose **one** way to start.

- **Vote in one sitting.** Run the usual command below. The signing key lasts only while this terminal is running.

  ```sh
  node scripts/dev/voter-device.ts --paired "$VOTER_DIR"
  ```

- **Keep the option to pause before signing.** Create a second empty private folder and save its path too. Use separate storage you control for the unlock folder when possible. Both folders must stay writable until signing finishes. Neither folder can be inside the other. Use direct paths without symbolic links.

  ```sh
  UNLOCK_DIR="$(mktemp -d "$HOME/safevote-unlock.XXXXXX")"
  echo "$UNLOCK_DIR"
  node scripts/dev/voter-device.ts --paired --keep "$VOTER_DIR"
  ```

  **Optional extra protection against restoring an old key.** If you can keep a third folder outside the backups of the first two, use the following command **instead of** the plain `--keep` command. Create the unlock folder as above and choose a separate, empty, private, writable checkpoint folder. None of the three folders can be inside another.

  ```sh
  node scripts/dev/voter-device.ts --paired --keep --checkpoint "$VOTER_DIR"
  ```

  The extra file, `signing-checkpoint.sqlite`, records whether the key can still sign. Keeping this file current prevents reuse even if both other folders revert to their earlier state. Restoring all three together defeats this safeguard. Separate folder names alone cannot prevent that.

- **Require a reviewer to approve one restart.** Set up the three folders described above. Ask the reviewer to run `node scripts/dev/approve-restart.ts` in a separate terminal and keep it open. Confirm the **Restart reviewer key** directly with the reviewer, independently of the voting site. Use this command for enrollment.

  ```sh
  node scripts/dev/voter-device.ts --paired --keep --guarded "$VOTER_DIR"
  ```

1. **Pair the terminals.** In the voter terminal, enter the **Voter identity folder** and the enrollment port. The voter key stays on the device. The organizer receives the public key over the encrypted connection.
2. **Check the election.** The organizer creates a proposal, completes the dashboard approval and presses Enter. Compare the definition, voter list digest and election code on the voter terminal with the approved proposal. Type `enroll` to sign the enrollment request.
3. **Activate the assignment.** Lean checks the assignment against the witnessed voter list and the device key. Review the voter handle and type `bind` to approve. The terminal saves `assignment.json` in the voter folder. Keep the assignment code separately for recovery. The organizer cannot reissue this file with the `second` command. If the connection times out or either step fails, stop the test election and start a fresh rehearsal. The channel has a two-minute inactivity limit.
4. **If you chose `--keep`**, paste the second folder’s path at **Unlock folder**. For `--checkpoint` or `--guarded`, paste the third path at **Checkpoint folder**. For `--guarded`, enter the reviewer’s public key and save the **Restart request** with the reviewer. If the terminal asks again, keep it open and correct the path. Choose an empty private folder you can write to. Leave any existing files where they are. The voter folder holds the encrypted signing key in `device.sqlite`. The unlock folder holds `safevote-unlock.bin` and a one-use record in `unlock-grant.sqlite`. Keep every file in its original folder. Wait for **Signing key saved**. You can now type `quit` and [resume before signing](#resume-before-signing), or continue voting.
5. **Vote in the terminal.** At **Voter site**, paste the printed address including the port. Read the election name, question and answer labels. Type `yes`, `no` or `skip`. Check the displayed choice before typing `cast`. If the record changed during review, the terminal checks the new history and asks you to choose again if still eligible.
6. **Keep the receipt.** The terminal verifies the recorded ballot and saves `receipt.json` in the private folder. After the terminal exits, the organizer can finish counting. Use the [offline checker](../ui/receipt/README.md) to check the receipt against the final count.

#### Practice the file handoff

For the separate file-based exercise, run `make poll-assets`, then `node scripts/dev/organizer-review.ts --vote --external-second`. Omit `--paired` from the voter command. The organizer checks the public key against an independently confirmed digest before creating the proposal. After approval, give the voter the request file. Confirm the three approval values and enrollment digest separately. Return the voter’s proof file to the organizer. Once the poll opens, the organizer types `second` and delivers the private assignment file and its separately confirmed code. The same voter checks and approves binding before voting.

#### Resume before signing

For `--guarded`, follow [One approved restart](#one-approved-restart).

Use this if you chose `--keep` and paused after **Signing key saved** but before signing. If setup stopped earlier, you may have an unlock file and a one-use record without a saved signing key. Neither can recreate the key. Keep all your folders private, leave every file in place and check with the organizer before restarting the rehearsal.

While the poll is running, open a terminal in the repository root and set `VOTER_DIR` to the **original voter folder path** you saved.

```sh
node scripts/dev/voter-device.ts --resume "$VOTER_DIR"
```

If you saved the key with `--checkpoint`, use this command instead. It requires the original checkpoint. You cannot add or remove this option after saving the key.

```sh
node scripts/dev/voter-device.ts --resume --checkpoint "$VOTER_DIR"
```

Enter the original **Private assignment file** and **Assignment code**. If the terminal finds a saved ballot, it stops before asking for the unlock or checkpoint folder. Run [`--recover`](#recover-a-saved-terminal-ballot) with the same voter folder and choose `check`. This works even if the key is unavailable.

Otherwise enter the **Unlock folder** path, the **Checkpoint folder** path if prompted, then the **Voter site** address. The terminal checks the assignment against your key and asks you to choose and review your answer again. It does not restore a draft.

**If you typed `cast` and the terminal stopped**, use [`--recover`](#recover-a-saved-terminal-ballot). Before signing, the signer marks the unlock record, the voter record and finally any checkpoint as used. If the terminal stops before saving the signed ballot, the key can be spent even though there’s nothing to resend.

**If the key won’t open**, check that you selected the original folders and used the same checkpoint option as at setup. Keys saved before `unlock-grant.sqlite` was introduced cannot resume. A missing file alone does not identify an older key. Never create a replacement file or restore a backup. Keep all your folders private.

- **You may have typed `cast`.** Check for `receipt.json` and use [`--recover`](#recover-a-saved-terminal-ballot). If you cannot confirm what happened, contact the organizer before doing anything else.
- **You know you never approved a ballot.** If the key is unavailable, ask the organizer about fresh enrollment for a new rehearsal. A failed unlock does not authorize a replacement or another vote.

#### One approved restart

Use this rehearsal when the voter chose `--guarded` and quit before signing. If you may have typed `cast`, go directly to [ballot recovery](#recover-a-saved-terminal-ballot).

1. **Reviewer.** Check that the original session ended before signing. Compare the saved **Restart request** with the ID in the independently kept checkpoint folder. Set `CHECKPOINT_DIR` to that folder and read the ID from the repository root.

   ```sh
   node --input-type=module -e 'import { readSigningCheckpoint } from "./remote/format2/device-vault.ts"; console.log(readSigningCheckpoint(process.argv[1]).toString("hex"))' "$CHECKPOINT_DIR"
   ```

2. In the original reviewer terminal enter the matching ID. Check the echoed request and type `approve` once. Give the voter the **Restart approval** directly. The reviewer's private key lasts only for this session. If the IDs differ or the session was lost, stop and keep the original files.
3. **Voter.** Run the command below. Enter the original assignment file, assignment code, unlock folder and checkpoint folder. Enter the original reviewer key and the approval. At **Voter site**, continue with the poll and review your choice again.

   ```sh
   node scripts/dev/voter-device.ts --resume --guarded "$VOTER_DIR"
   ```

Opening the key spends the restart approval, even if you quit before voting. Signing consumes a separate permission. Keep both records in the checkpoint folder outside backups of the other two folders. If a restart is interrupted, preserve the folders and contact the organizer. An approval can never resolve a disputed ballot.

#### Recover a saved terminal ballot

If you lose the voting device after sending, a separately retained copy of the closed `retry.sqlite` and the original assignment file and code can recover the receipt. Put the database in a private folder and use `--recover`. Choose `check` to look for the saved ballot without signing again. If the device stopped before saving a packet, the retry folder alone cannot tell you what happened.

If the service stops responding before signing, type `retry` when prompted to check again. Before transmission the terminal saves the signed ballot in an encrypted local database. If the reply is lost, choose `check` to look for it in the signed voting record. Choose `retry` to resend the exact saved ballot, or `stop` to leave it in the folder. Preserve the original assignment and its code. You can type `quit` while a check is running. This stops local work. A ballot already sent may still be recorded.

If `check` finds a signed history that leaves the ballot unconfirmed, you can compare it with a second copy on your device. Choose the command that matches the file you received.

- **`compare`** — Enter the path to a voting history (`.sva`). The terminal checks the election signatures. The source of the file remains unconfirmed.
- **`observer`** — Get the [observer code](hosting.md#authenticate-an-observers-copy) through a separate trusted channel. Enter the code first, then the path to the signed bundle (`.svj`). The terminal also checks the observer’s signature against that code. If the check fails, confirm the code through that trusted channel and the bundle with the observer before trying again.

The terminal marks a signed bundle as recent if the observer collected it and enough witnesses signed the record between 24 hours ago and five minutes ahead, according to your device clock. If the copy falls outside that window, check your clock and ask the observer for a newer copy.

The terminal compares both records even if the bundle falls outside the window. A recent copy can still miss a later entry. Neither comparison sends your ballot, issues a receipt, clears your saved ballot or authorizes another vote.

When the records disagree at the same position, the terminal saves both originals together in a new private `disputed-<id>` folder. The first is the service history. The second is the complete signed observer bundle or a second voting history. Keep this folder with your original submission. Note the first differing position. Contact the organizer before taking further action. Keep the assignment and retry database private.

After closing the terminal, set `VOTER_DIR` to the original voter folder path. This command works with either starting option.

```sh
node scripts/dev/voter-device.ts --recover "$VOTER_DIR"
```

Enter the original assignment file, its code and the voter site address. **Recovery never opens a signing key or asks for the unlock or checkpoint folder.** It can check the record or resend the exact saved ballot. It cannot make another ballot. A conflicting receipt file stops cleanup. Keep both files for investigation.

**Get the observer copy directly from a custodian.** In the [local rehearsal](../tests/test_custodian_terminal.ts), run `make pair-identities` to create a fresh pair specifically for this transfer. Keep these identities separate from enrollment and the voting service. Supply the authority folder to the custodian and the voter folder to the voter. The custodian needs a [signed observer bundle](hosting.md#authenticate-an-observers-copy). Obtain the observer code independently.

1. In the voter terminal run `node scripts/dev/voter-device.ts --recover --custodian "$VOTER_DIR"`. Open the original assignment, enter the voter site and choose `check`.
2. If the saved ballot remains unconfirmed and the terminal offers `observer`, select it and enter the observer code.
3. In a separate terminal the custodian runs `node scripts/dev/observer-custodian.ts "$AUTHORITY_FOLDER" "$BUNDLE"`, using the authority folder and the path of the signed `.svj` file. Enter the **voter** identity folder at the voter terminal and the port printed by the custodian. Each listener serves one transfer on the same computer.
4. Check the comparison. If delivery or verification fails, keep the original submission and ask the custodian to check the bundle and pairing. Reopen the listener for a new transfer. A disagreement requires review before any new vote.

**If recovery finds no saved ballot to resend**, check the original voter folder. An empty retry slot alone cannot tell you whether the ballot was recorded.

- **You have `receipt.json`.** The terminal saves a verified receipt before clearing the saved ballot. Keep the file and [check it against the final record](../ui/receipt/README.md#check-your-receipt) to see whether your ballot counted.
- **There’s no receipt and you may have typed `cast`.** Keep your files private and contact the organizer. Don’t restore an older copy or sign again. A restored copy can make a spent key look unused.
- **You stopped before approving.** If you saw **Signing key saved**, follow [the resume instructions](#resume-before-signing), including the advice for older keys. If you used the ordinary command, the key is gone and you’ll need a new rehearsal.

The [integration test](../tests/test_poll.ts) checks separate processes on one computer. The assignment and voting record still come from one operator. A second read can detect a changed record, but a service can return the same old signed copy twice.

### Withdraw organizer access

In the poll terminal, enter `revoke registrar` to stop key replacements or `revoke operator` to stop closing and tally downloads. Repeat the command to confirm, or type `cancel` to keep access.

**The account can never hold either role again in this poll.** It stays signed in, but even an open page can’t start new work. Work in progress may finish. Downloaded files stay on the device.

### Hand over a withdrawn role

Each role can have **one successor**. Choose an account that has never held either role in this poll. Revoking a successor leaves the role permanently vacant. If you revoke the successor operator before closing starts, you can’t finish the poll.

1. Ask the successor to sign in through the printed registration link in a separate profile. The page shows their private code. On the dashboard, choose **My code**. Verify the person and code through a separate trusted channel. The terminal can’t verify identity.
2. Enter `assign operator` or `assign registrar` for the vacant role. Paste the code at the hidden prompt.
3. Repeat the command **within 15 minutes of sign-in** to confirm, or type `cancel` to leave the role vacant. Viewing the code again doesn’t extend the deadline. If it expires, ask the successor to sign in again and display the code before retrying.
4. The host [restarts the poll](#restart-the-voter-site-during-a-poll) automatically. Wait for **Poll reopened** and the original voter address. Have both organizers reload their dashboards. Earlier grants expire and the former holder stays blocked. Voters keep their assignments.

Both code screens request `GET /manage/account-code`. Automatic dashboard checks on `GET /manage/reference` don’t qualify an account for handover. Better Auth checks each protected dashboard request.

Save the terminal’s **Role checkpoint ID** separately from the poll files. The [supervisor](hosting.md#supervised-role-handover) checks `organizer-data/approvals.sqlite` and two private files, `access.sqlite` and `withdrawal.sqlite`. Keep all three private. If they disagree, suspend access and preserve the files for review. Never recreate a missing file or restore an older decision to reopen access. During a supervised restart the host remembers the last assignments it saw. If the supervisor process is lost, restoring all three files together can hide a withdrawal.

### Restart the voter site during a poll

Type `restart` in the running terminal. Wait for **Poll reopened** and the original voter address. While voting is open, use the same browser profile, assignment file and code. Organizers stay signed in and can reload their dashboards.

If you see **Signing paused**, a key replacement or freeze may already have taken effect. If a close is unconfirmed, have the operator choose **Retry the same request** for the same record before restarting. A restart checks the saved state and cannot complete an [interrupted freeze](recovery.md#recovering-an-interrupted-freeze).

**Keep the original journals.** The [supervisor](../scripts/dev/poll-recording.ts) uses these files in `build/reviews/<id>/private/` with both SQLite and PostgreSQL.

| File | What it protects |
| --- | --- |
| `access.sqlite` | Organizer roles and handovers, checked against the approval journal. |
| `withdrawal.sqlite` | Latest decision for both roles, including each successor and retirement. |
| `prefix.sqlite` | The witnessed voting history, its freeze marker and, for scheduled polls, the [highest second observed](hosting.md#retaining-the-clock). |
| `reservation.sqlite` | The writer, pending request and signer checkpoint, verified witness note and history digests, and the decision to stop voting. [Version 6 required](recovery.md#guarded-restarts). |
| `admission-<position>-signer.sqlite` | The signing time and progress for one ballot or key replacement. Keep each file as it appears. |
| `close.sqlite` | The requests, chosen responses and acknowledgments for closing and counting. The supervisor creates it after voting freezes. |
| `voting-signer.sqlite` | The pending voting-close operation or its saved, verified signature. |
| `voting-checkpoint.sqlite` | The signer identity and state required for [safe recovery](recovery.md#voting-signature-rehearsal). |
| `canvass-signer.sqlite` | The pending canvass operation or its verified signature for the acknowledged voting row. |
| `canvass-checkpoint.sqlite` | The canvass signer’s identity and latest state. |
| `close-witness-signer.sqlite` | The signing time, pending operation and verified signatures for the note covering both closes. |
| `close-witness-checkpoint.sqlite` | The identity and latest state of the signer for that note. |
| `count-witness-signer.sqlite` | The signing time, pending operation and verified signatures for the note covering the count. |
| `count-witness-checkpoint.sqlite` | The identity and latest state of the signer for the final note. |

The supervisor lets active requests finish and remembers the last record’s size, root and freeze status. It checks the opening, the saved history and the original reservation journal before resuming any pending request.

- **Both stores still show the same reservation.** The [recorder](recovery.md#resume-an-admission-signature) rechecks the saved signatures. If it already has the intake signature, only the witness needs to sign. If it has both, neither key is used again. If it cannot tell whether a key was used, keep the poll paused. Never replace a signer file or restore a backup to try again.
- **The database recorded the entry but the journal still shows it as pending.** Keep voting stopped. Follow the [acknowledgment procedure](recovery.md#acknowledge-one-committed-recording) with the original writer and stores. A restart cannot resolve this discrepancy.

**After a confirmed freeze**, restart restores the dashboard and any completed key replacement through read-only checks. Voting and key changes stay closed. The active operator can repeat the close at the same head to finish an interrupted count or download the same completed tally. Keep the terminal running until the count finishes.

If the recorder stops after saving the intake signature but before authorizing the witness, retrying the same close reuses that signature and its original time. Only the witness still needs to sign. A completed note can be recovered without either key signing again. If a key operation started but its result is unknown, leave the poll paused and preserve the files for review.

If a required file is missing or the copies disagree, stop and preserve them. Never edit a clock or recreate a journal from the database it checks. Restoring every copy to the same earlier state can hide lost work. These files cannot restore signing keys.

## Run the poll with PostgreSQL

To try PostgreSQL without setting up a database, run `make postgres-poll-test` with Chromium and the [local PostgreSQL tools](development.md#check-the-postgresql-path). It uses a disposable cluster and three passkeys, including a successor’s. After shutdown it compares the saved tally against the browser download while all signers are disabled.

To run your own poll, start with a **fresh, dedicated test database** on a local PostgreSQL server. Set up two logins.

- The setup login owns the database.
- The application login must have no role memberships, elevated privileges or right to create schemas or objects in `public`.

Allow both to connect over the Unix socket on port 5432. Use lowercase names, configure authentication separately and substitute your actual socket directory below.

```sh
export SV_POLL_SOCKET=/var/run/postgresql
export SV_POLL_DATABASE=sv_poll_db
export SV_POLL_USER=sv_poll
SV_POLL_OWNER=sv_poll_owner make provision-postgres-poll
make run-postgres-election
```

Run the [setup command](../deploy/postgres/provision-poll.ts) once. It installs the Format 2 schema and writer grants in one transaction. It refuses a preexisting election schema. Only the setup command needs owner access. The [poll writer](../deploy/postgres/poll-store.ts) checks its login and grants before either site opens. An unavailable writer stops startup. There is no switch to a local ballot file.

Follow the [same two-account steps](#run-a-complete-format-2-test-election). Both sites still run on loopback. PostgreSQL replaces `test.sqlite` as the primary database. Organizer accounts, approvals and the [private journals](#restart-the-voter-site-during-a-poll) stay in local SQLite. Keep the same PostgreSQL writer login for the life of the poll.

## Recover the signed record after closing

After a **completed count**, stop the poll cleanly with `quit`. Leave all writers stopped during export. You need the original primary database and three files together in the poll’s private directory. Preserve `prefix.sqlite`, `reservation.sqlite` and `close.sqlite`. For SQLite, leave `test.sqlite` there too. This read-only export checks the completed record without opening the signer files or calling any key.

If a `-wal`, `-shm` or `-journal` file remains beside any of those databases, replay stops. Don’t delete it to force an export.

Set `PIN` and `CODE` to the separately saved definition pin and election code, each 64 lowercase hexadecimal characters. Set `PREFIX` to the absolute path of `build/reviews/<id>/private/prefix.sqlite` where you ran the poll. In a checkout, run `make poll-cli` first. For PostgreSQL also run `make hosted-install` and use the original writer configuration. In a packaged PostgreSQL poll, run the command from the package root.

Choose a new output filename. For **SQLite**, run

```sh
node scripts/dev/replay-poll.ts "$PIN" "$CODE" "$PREFIX" > recovered.svt
```

For **PostgreSQL**, run

```sh
node deploy/postgres/replay-poll.ts "$PIN" "$CODE" "$PREFIX" > recovered.svt
```

Check the exit status before opening `recovered.svt` in the [offline receipt checker](../ui/receipt/README.md). Shell redirection can leave an empty file on failure.

[Read-only replay](../remote/format2/guarded-replay.ts) checks the frozen history, clock, original journals and all seven acknowledged steps against the primary. Lean checks the saved evidence again. Replay uses no signers. It cannot finish a missing step, repair a journal or resume voting.

### Check signed retention deadlines

For a scheduled poll, keep the signed result and the reviewer’s [separate
summary](#check-an-archived-result-after-database-loss). After one approved
closing extension, use the signed amended result and the original election
pins. The cited amendment moves the close later. It preserves both retention
deadlines. The verifier reads all three from the signed successor definition.
The supervisor can check the period with

```sh
node scripts/poll-archive.ts retention "$PIN" "$CODE" summary.txt result.svt
```

Lean verifies the complete tally under the approved pins and reads both
deadlines from its signed definition. The host checks the exact record digest
and voting boundary against the summary. The answer includes the observed
Unix second, both deadlines and a phase.

| Phase | What the office does |
| --- | --- |
| `public` | From closing through `publicUntil`, make the complete record available to everyone. |
| `archive` | After public service ends, keep the record and private eligibility file through `archiveUntil`. |
| `review` | Review continued retention with the custodian. All files remain in place. |

During the public period, send a checked copy to a **fresh path** with

```sh
node scripts/poll-archive.ts serve "$PIN" "$CODE" summary.txt result.svt > public-copy.svt
```

Check the exit status before distributing the copy. The command writes
no record on refusal. Each invocation reads the local clock. Moving it back
inside the public period can make the same record available again.
The [supervised test](../tests/test_poll_retention.ts) supplies a controlled
clock and exercises both sides of both deadlines. The real commands accept
no clock override. Manual polls have no operational dates. The office must
manage custody, clock quality, availability and independent backups. The
private eligibility file stays separate. No command deletes a record or
revokes copies already distributed.

### Check an archived result after database loss

For the single-question Format 2 rehearsal, save the signed download as `result.svt`. While the verified prefix and its freeze marker are still available, check it against the approved closing head and create a small [summary](../remote/format2/poll-archive.ts). Use the approved pins and prefix path from the previous section. Use a fresh output file for each command and check the exit status before relying on it.

```sh
node scripts/poll-archive.ts summarize "$PIN" "$CODE" "$PREFIX" result.svt > summary.txt
```

Keep the exact summary bytes with the trusted reviewer, separately from the archive. The summary binds the pins, the size and root before closing, and the SHA-256 digest of the complete record. Keep a separate backup of the record itself. A person who can replace both files can substitute another valid result for the same election. The summary has no signature or trusted timestamp of its own.

After losing the primary and the prefix database, obtain the trusted summary and the saved record. Run the [archive command](../scripts/poll-archive.ts) with the original pins. Only regular files are accepted for the summary and record. In a checkout, build the verifier with `make poll-cli`. The packaged poll already includes it.

```sh
node scripts/poll-archive.ts recover "$PIN" "$CODE" summary.txt result.svt > checked.svt
```

The command compares the exact bytes with the saved digest and asks Lean to recheck the full signed tally against both pins and the approved head. It emits the checked record only on success. It needs no database, signers or network. This recovers a completed result for review. It cannot resume voting or reconstruct a missing record.

To check that copies of the approved result agree, use the [local publication walkthrough](../publication/README.md#try-it) from a checkout. It uses the same two codes, summary and signed record. Keep the original files even after both targets return receipts.

## Package the PostgreSQL poll

Run `make package-poll` to create `build/postgres-poll`. To choose another location, set `POLL_PACKAGE` to a new absolute path under an existing directory. The builder creates the voter site directly in the package from the current sources and installed Wasm workers. It checks the file list and refuses to overwrite a directory. If packaging stops partway through, leave the partial directory unused and choose a new path. The finished package includes both sites, their runtime dependencies and a Format 2-only Lean executable. Provision the database separately as above.

Use the same operating system and processor architecture as the build host and Node 24.12 or later. Set the three writer variables above. From a private writable working directory outside the package, run

```sh
node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres
```

Keep the process running through receipt export and close. The working directory contains private organizer and assignment data. The package contains no database owner tools or credentials. Build the offline checker separately with `make receipt` in a checkout. It is a local test package outside the release manifest.

## Voter lists and invitations

The registrar chooses a ballot style for each of three test registrations. With an [approved voter list](#use-an-approved-voter-list), those choices must match the file. By default the host creates temporary signing devices for three original keys and one replacement. In the [two-terminal rehearsal](#let-the-second-voter-hold-the-signing-key), the second voter supplies one original public key and controls its signer. The devices prove possession of their keys during [enrollment](spec/submission-wire.md#enroll-test-public-keys). The approval covers this specific proposal and voter list.

Both file-based options check the supplied digest. Only the [signed option](#sign-the-voter-list-and-election-together) also requires the registrar’s signature on the list and election codes. The dashboard has no eligibility checks, one-use invitations tied to voter accounts or voter withdrawal. Withdrawing an organizer affects only that role. The poll supports one prearranged key replacement.

The assignment code checks the exact file. Both come from one computer, so anyone who replaces both can pass the check. You still need a trusted delivery channel and independent checks of identity and eligibility.

## Key storage and loss

An organizer passkey signs the account in. A separate voting key signs the encrypted ballot. By default, closing a [signer process](../remote/format2/device-child.ts) loses its temporary key. The assignment file, receipt and approval journal cannot restore it.

The second voter can [keep an encrypted key for one signing attempt](#resume-before-signing). Keep the folders private, separate and out of shared storage. Share only the public key and enrollment proof with the organizer. Once the signer spends the key, restoring one folder still leaves a used record elsewhere. Restoring both the voter and unlock folders can re-enable signing unless you used `--checkpoint` and kept the third record current. This risk applies even if the restores happen at different times. The rehearsal still relies on a trusted computer and cannot recover a lost unlock file.

A [supervised restart](#restart-the-voter-site-during-a-poll) keeps the supervisor’s devices alive. Closing the supervisor terminal ends them. A [saved terminal ballot](#recover-a-saved-terminal-ballot) can still be checked while the poll runs. If the supervisor loses its own devices during voting, start a new rehearsal. Long-term device custody, authenticated delivery and recovery after losing a device remain [open work](open-work.md#one-record-format).

## Authentication and deployment

To create or approve a proposal, replace a key or close voting, you must have **signed in during the last 15 minutes**. If your session expires or another tab signs out, sign back in, choose the action again and review the current record before confirming.

The [organizer service](../remote/organizer/server.ts) checks the [Better Auth session](../remote/organizer/identity.ts) on protected requests. The organizer origin and an internal user ID identify each account. Registration alone grants no role. The terminal assigns roles by private account code. The session endpoint reports only sign-in status and Google sign-in availability.

Keep `organizer-data/` private, including the account database, approval journal and generated session secret. Preserve the organizer origin and secret together. Changing either can invalidate account references. Keep account codes, session cookies, assignment files, assignment codes and private signing requests out of logs and screenshots.

The [service roles](hosting.md#format-2-service-roles) separate organizer actions from voting. The voter site accepts public history requests and signed ballots without an organizer session. The local sites use loopback addresses. A deployment would need separate authenticated HTTPS hostnames, host-specific passkey relying parties, trusted proxy configuration and independent key custody. Cookies and passkeys do not isolate services by port.

## Test the hosted election flow

Run `make hosted-format2-browser-test` with the [PostgreSQL and browser prerequisites](development.md#check-the-postgresql-path). The [two-site rehearsal](../tests/format2-origins.ts) uses two Chromium passkeys. It checks proposal approval, a lost recording reply, key replacement, refusal of a stale close, and agreement between the dashboard, receipts and native replay. The guided rehearsal also checks that a new database connection can recover the same completed count without any signers.

### Exercise a voting passkey replacement

The [poll test](../tests/test_poll.ts) runs the organizer dashboards, voter page and offline checker for the same election.

```sh
make poll-assets browser-install
node tests/test_poll.ts --platform
```

1. The test registers two organizer accounts. The registrar checks the three-voter list and approves the election with voting passkeys enabled. The other account will close voting.
2. The voter proves control of a new passkey. The registrar reviews the replacement and confirms that earlier ballots stay eligible. The service reserves that exact change before requesting both authority signatures.
3. The test restarts the poll under the same supervisor. The voter checks the replacement file against the code and adds the private passkey ID locally. The voter page opens the ballot and asks the authenticator to sign the reviewed tracker.
4. The operator closes voting and sees one Yes and zero No. The offline checker matches the downloaded receipt to the counted ballot.

The test supplies the enrollment exchange and file handling. It uses a virtual authenticator in Chromium at `https://vote.example.test` and a local SQLite recorder. The loopback organizer alone cannot register a voting passkey for that origin. The poll runs with `--vote --allow-mixed-test --enroll-passkey --roster`. The five-minute approval window starts when the registrar receives the public key. Confirm the change before any ballot advances the opening checkpoint.

For a shorter run from an existing election, use `node tests/test_platform_election.ts --voter-page`. [Browser journey](../tests/platform-voter-page.ts) · [Private assignment and signing instructions](../ui/format2-voter/README.md#sign-with-a-voting-passkey)

## Regression checks

Check the [Python and OpenSSH prerequisites](development.md#observer-test-prerequisites) before running `make holder-test`, `make poll-test` or `make hosted-browser-test`. These tests generate signed observer files for recovery.

| Command | What it checks |
| --- | --- |
| `make hosted-browser-test` | The SQLite poll, scheduled approval, account isolation, passkey sign-in and sign-out. |
| `make holder-test` | Local Lean draft and recount, review after a changed record, cancellation, encrypted storage and recovery without a key. |
| `make poll-test` | The [terminal and browser journey](../tests/test_poll.ts) with SQLite, including the default signature files, a direct vote from the separate terminal, operator handover, supervised restarts, replay after shutdown and offline receipts. |
| `make hosted-format2-test` | Organizer assignments, approval storage, service roles, voting and PostgreSQL recording and recovery. |
| `make postgres-poll-test` | The packaged poll on a disposable PostgreSQL cluster, including byte-for-byte replay after shutdown. |
| `make receipt-test` | Offline receipt checks in Chromium and WebKit. |

The browser exercises use synthetic accounts and virtual passkeys. Hardware authenticator behavior and accessibility with assistive technology still need hands-on testing.
