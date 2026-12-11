# Run a Format 2 test election

Should the library open on Sundays? Put your own yes/no question on the ballot, change one voter’s key and see which votes count. In the full poll you’ll save **three receipts for two counted ballots**.

| What you want to do | Run from the repository root |
| --- | --- |
| Open voting, replace a key and check the count with two organizer accounts | [`make run-election`](#run-a-complete-format-2-test-election) |
| Practice approving the question and voter list with one account | [`make review-election`](#create-a-format-2-test-election) |
| Run the full poll with PostgreSQL and recover the count after shutdown | [`make run-postgres-election`](#run-the-poll-with-postgresql) |

**Before you start**, set up the [development tools](development.md) on a Mac or Linux computer. Use a browser that supports passkeys and free up port 9090 for the organizer site. Each command starts a new election. For a shorter guided demo, run `make dev`.

The demo runs on your computer. Its decryption keys are public, so anyone can read the demo ballots.

## Create a Format 2 test election

Run `make review-election` to practice setup. If you want to cast ballots, [start the full poll](#run-a-complete-format-2-test-election) and follow these approval steps with the registrar’s account.

1. **Sign in.** Open the registration link printed in the terminal. Create an account with a passkey or sign in. Paste your private account code into the terminal when prompted.
2. **Write the question.** Open the dashboard in the same browser profile. Under **Set up an election**, enter a title and one yes/no question. Pick a ballot style for each of the three voters. West shows No first. East shows Yes first.
3. **Choose the timing.** Leave **Set voting and retention times (UTC)** unchecked to practice at your own pace. To use a schedule, check the box and [enter all four times](#schedule-voting-and-retention).
4. **Review the election.** Select **Review election and voter list**. Check the wording, each public voter ID and its ballot style. Compare **Manual timing** or all four UTC times with the terminal. Compare the three codes labeled **Election definition**, **Voter list** and **Election code**. Stop if anything differs or a time is missing.
5. **Save the two codes you’ll need later.** The offline receipt checker calls the **Election definition** value the *definition pin*. Save it and the **Election code** separately from the result.
6. Choose **Approve election and voter list** or **Approve election, schedule and voter list**, then press Enter in the terminal. SafeVote enrolls the devices, runs the key ceremony and checks the opening record.

If the dashboard can’t confirm approval, choose **Reload review**. Check the saved details before deciding whether to approve again. Pressing Enter in the terminal before approval prints the comparison again.

[Set up the question](screenshots/organizer.png) · [Review the voter list and election codes](screenshots/roster.png)

The terminal prints a command to check the opening record again. You’ll find `admissions.sva` and `pins.json` under `build/reviews/<id>/`. The record has three registrations and no ballots. The dashboard and terminal run on the same computer, so their agreement alone can’t authenticate the election independently.

With `make review-election`, setup ends here and the signing devices shut down. The accounts and approval journal stay in `organizer-data/`. To cancel setup, type `quit` at a prompt.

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
3. **Keep the terminal open until you download the result.** It prints the voter site address, the first voter’s private assignment file path and the assignment code just below it.

**Cast the first ballot**

1. Open the voter site beside the terminal. Paste all 64 lowercase hexadecimal digits into **Assignment code (SHA-256)**. Select **Open assignment file** and choose the matching file.
2. Choose **Yes**, **No** or **Leave blank**. Select **Review answer**, then **Seal ballot for signing** and **Download signing request**. Keep the voter page visible while signing. Hiding it clears the draft.
3. In the running poll terminal, type `primary`, a space and the full path to the downloaded request. Include any spaces in the path. Leave out quotes and shell escapes.
4. Compare the entire SHA-256 digest on the voter page with the one in the terminal. This time you’re checking the signing request. Only type `sign` if the two match. A match identifies the file but can’t tell you how the device interpreted your choice.
5. Select **Choose signature file and submit** and open the signature file named by the terminal. This sends the ballot immediately. When **Ballot recorded** appears, select **Save receipt**. If you want a witnessed copy for offline review, [save it and note the ballot position](../ui/format2-voter/README.md#keep-evidence-for-a-dispute) before selecting **Finish and clear this screen**. Keep each receipt private.

**Replace the key and vote again**

1. Reload the registrar’s dashboard. Check the election codes, voter’s public ID, new key digest and the record’s size and root. Select **Review key replacement**, then **Replace voting key**. Save the updated election record. The first ballot stays in the record but no longer counts.
2. Type `replacement` in the terminal for a new assignment file and code. Repeat the ballot steps with that pair. Use `replacement` before the request path. Save the new receipt.
3. Type `second` for the other voter’s file and code. Repeat the ballot steps using `second` before the request path. Save this third receipt. Leave the last voter on the list unused.

**Close voting and check the receipts**

1. Reload the operator’s dashboard. Compare the election codes, record size and root with your copy. Select **Review close and count**. Closing permanently stops new ballots and key changes. If another ballot arrived during review, refresh and check the latest record before proceeding.
2. Choose **Close voting and count**, then **Download final election record**. Save the `.svt` file before typing `quit` to stop both sites and retire the devices.
3. Open the [offline checker](../ui/receipt/README.md) at `build/web/remote/offline.html`. Enter the definition pin and election code you saved at setup. Choose a receipt and the final record, then select **Check my receipt**. Repeat for each receipt. For an independent check, obtain the codes and checker from trusted sources separate from the record.

You should find **all three ballots** in the record. The first is excluded. The replacement ballot and the second voter’s ballot count. A blank ballot counts toward turnout without adding a Yes or No vote.

**If something goes wrong**

| What happened | What to do |
| --- | --- |
| You need an assignment again | While voting is open, type the active device name alone. Use `primary` before replacement, `replacement` afterward or `second` for the other voter. The original code survives a supervised restart, even if the file changes. The terminal can’t restore a lost file. |
| The page can’t verify the assignment | Choose **Try again** and check the file and code with the organizer. Never calculate a new code from the file you’re checking. |
| The device refuses to sign | Check the device name against the assignment. A device refuses a different election, voter or key. The primary and replacement devices belong to the same voter but can’t sign each other’s requests. |
| The voter site says it’s outside voting hours | Check the UTC schedule. If you submitted earlier, choose **Check the record** to look for your ballot without resending it. |
| The registrar sees **Voting key replacement declined** | If voting hasn’t started, wait until opening, choose **Refresh assignment** and review the latest record. You can’t start a replacement after closing. |
| The operator sees **Too early to close voting** | Wait until the scheduled closing time, choose **Refresh assignment** and review the latest record before trying again. |
| You lost the reply after submitting | Choose **Check the record**. The browser compares the saved ballot locally. If the record ends just before the expected position, choose **Retry the same ballot**. [Reopen a saved ballot](../ui/format2-voter/README.md#if-you-lose-your-connection) |
| A voter sees **Your saved ballot needs review** | Ask them to describe the [finding](../ui/format2-voter/README.md#if-your-saved-ballot-needs-review) without sending private files. If they [compared another record](../ui/format2-voter/README.md#compare-another-record), ask for both findings and any first difference before they choose **Close and keep my saved ballot**. Have them preserve the browser’s site data. |
| The dashboard says **Result unconfirmed** | Choose **Retry the same request** to check whether the key replacement or close took effect. |

**Keep the private files separate from the result.** Each assignment contains a private retry key. Open it only on the printed voter site and keep the original for retries. Never publish `build/reviews/<id>/private/`. It holds assignments, signatures, the SQLite ballot database (`test.sqlite`), the organizer role checkpoint (`access.sqlite`) and a separate copy of the witnessed ballot history (`prefix.sqlite`).

For a second opinion on an interrupted submission, a custodian can [export a verified voting history](hosting.md#export-a-retained-voting-history) from a stopped copy of the retained journal. Give the voter the history file through a separately authenticated channel. Keep the database, assignments and keys private. The rehearsal’s two stores share one operator.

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

Keep `organizer-data/approvals.sqlite` and `build/reviews/<id>/private/access.sqlite` private. The [host compares them](hosting.md#supervised-role-handover) before allowing work. If they disagree, stop. Never edit or delete either file to restore access. After supervisor loss, the host can’t detect a coordinated rollback of both copies.

### Restart the voter site during a poll

Type `restart` in the running terminal. Wait for **Poll reopened** and the original voter address. Return in the same browser profile with the original assignment file and code. Organizers stay signed in. After closing, the active operator can download the same tally again.

If you see **Signing paused**, a key replacement or freeze may already have taken effect. Enter `restart` before signing again. The [device check](../scripts/dev/device-gate.ts) waits for recovery.

**What the supervisor checks**

- **Organizer access.** It keeps `access.sqlite` open while reopening the approval journal and compares both roles. Vacancies and successions survive. A mismatch stops the restart.
- **Ballot history.** With SQLite or PostgreSQL, the [poll](../scripts/dev/poll.ts) keeps [a separate history](../remote/format2/prefix.ts) in `prefix.sqlite` beside `access.sqlite`. Before acknowledging a ballot or key replacement, the [recording service](../remote/format2/retained-store.ts) checks that the database matches the saved history or [preserves every earlier entry](spec/admission-wire.md#compare-two-admission-histories). It saves any verified extension before replying. A lost reply can follow a successful write. Voters can check the record before retrying.
- **Scheduled voting hours.** The supervisor compares the highest second observed by the voting service with [a separate copy in `prefix.sqlite`](hosting.md#retaining-the-clock). Even a refused request can move that time forward while leaving every ballot unchanged. If a crash or restore leaves the times different, the poll stops. Manual polls skip this check.
- **Closing.** The primary stops accepting reservations first. Before reporting success or requesting close signatures, the supervisor saves a freeze marker in `prefix.sqlite` with the size, root and SHA-256 digest of the complete witnessed history. If that write alone failed and the clock check passes, restart checks the frozen primary and completes the marker. A saved marker with an open primary stops recovery, even if the ballots match.

At restart the supervisor lets active requests finish and remembers the exact history size, root and any confirmed freeze. It reopens both databases and checks the opening record, saved history, size, root and freeze. Only then can it complete a pending reservation and restore the key replacement and freeze state. **Stop if the history file is missing or the checks disagree.** Preserve both databases. A restart can’t repair different clock values. Never edit the times or recreate the file from the database it checks.

The marker records a local decision to stop voting. It can’t restore keys or prove the final result. By default both histories live on one machine. After the supervisor exits, restoring both to an earlier matching state can hide a rollback. If both copies are lost, the signed schedule alone can’t tell you whether the service had already observed closing time.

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

Follow the [same two-account steps](#run-a-complete-format-2-test-election). Both sites still run on loopback. PostgreSQL stores the election history, reservations, frozen head and close journal. There’s no local `test.sqlite` ballot database. Organizer accounts and approvals stay in local SQLite. Keep the [role checkpoint](#hand-over-a-withdrawn-role) and retained ballot history in `build/reviews/<id>/private/` alongside the assignments and signatures.

To reopen the same poll, use [the restart command](#restart-the-voter-site-during-a-poll) while the terminal still holds the original devices. After shutdown, you can recover a completed result with PostgreSQL and the matching `prefix.sqlite`.

### Recover the signed record after closing

Keep the approved definition pin (`PIN`) and election code (`CODE`) separately from the database. Set each shell variable to its saved 64-character lowercase hexadecimal value. After closing, use the same PostgreSQL writer configuration. Set `PREFIX` to the absolute path of this poll’s `build/reviews/<id>/private/prefix.sqlite` in the working directory where you ran the poll. Keep the file accessible only to its owner. In a checkout, first run `make poll-cli` and `make hosted-install`. In the package, run the command from its root.

```sh
node deploy/postgres/replay-poll.ts "$PIN" "$CODE" "$PREFIX" > recovered.svt
```

Choose a new filename. Check for a successful exit before opening the file in the [offline receipt checker](../ui/receipt/README.md). Shell redirection can leave an empty file on failure.

[Replay](../deploy/postgres/replay.ts) reads a consistent, read-only PostgreSQL snapshot. Both databases must record the freeze and their latest histories must match byte for byte. Read-only replay cannot create a missing marker. Even a valid earlier copy is insufficient. Lean rechecks the history and the evidence behind each saved step. A missing step, changed request or invalid result stops the export. Replay uses no signers and can recover only a completed result.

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

### Package the PostgreSQL poll

Run `make package-poll` to create `build/postgres-poll`. To choose another location, set `POLL_PACKAGE` to a new absolute path under an existing directory. The builder refuses to overwrite a directory. It includes both sites, their runtime dependencies and a Format 2-only Lean executable. Provision the database separately as above.

Use the same operating system and processor architecture as the build host and Node 24.12 or later. Set the three writer variables above. From a private writable working directory outside the package, run

```sh
node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres
```

Keep the process running through receipt export and close. The working directory contains private organizer and assignment data. The package contains no database owner tools or credentials. Build the offline checker separately with `make receipt` in a checkout. It is a local test package outside the release manifest.

## Voter lists and invitations

The registrar chooses a ballot style for each of three test registrations. The host creates temporary signing devices for the three original keys and one replacement. The devices prove possession of their keys during [enrollment](spec/submission-wire.md#enroll-test-public-keys). The approval covers this specific proposal and voter list.

The dashboard doesn’t yet support importing a signed roster, checking eligibility, issuing one-use invitations tied to voter accounts or withdrawing a voter. Withdrawing an organizer affects only that role. The poll supports one prearranged key replacement.

The assignment code checks the exact file. Both come from one computer, so anyone who replaces both can pass the check. You still need a trusted delivery channel and independent checks of identity and eligibility.

## Key storage and loss

An organizer passkey signs the account in. A separate voting key signs the encrypted ballot. The local host can ask the [temporary device](../remote/format2/device-child.ts) to sign while the poll is running. The assignment file, receipt and approval journal cannot restore that key.

A [supervised restart](#restart-the-voter-site-during-a-poll) keeps the devices alive. Closing the terminal ends them. If that happens during voting, start a new election. Persistent voter-controlled keys, authenticated delivery and recovery after losing a device remain [open work](open-work.md#one-record-format).

## Authentication and deployment

To create or approve a proposal, replace a key or close voting, you must have **signed in during the last 15 minutes**. If your session expires or another tab signs out, sign back in, choose the action again and review the current record before confirming.

The [organizer service](../remote/organizer/server.ts) checks the [Better Auth session](../remote/organizer/identity.ts) on protected requests. The organizer origin and an internal user ID identify each account. Registration alone grants no role. The terminal assigns roles by private account code. The session endpoint reports only sign-in status and Google sign-in availability.

Keep `organizer-data/` private, including the account database, approval journal and generated session secret. Preserve the organizer origin and secret together. Changing either can invalidate account references. Keep account codes, session cookies, assignment files, assignment codes and private signing requests out of logs and screenshots.

The [service roles](hosting.md#format-2-service-roles) separate organizer actions from voting. The voter site accepts public history requests and signed ballots without an organizer session. The local sites use loopback addresses. A deployment would need separate authenticated HTTPS hostnames, host-specific passkey relying parties, trusted proxy configuration and independent key custody. Cookies and passkeys do not isolate services by port.

## Test the hosted election flow

Run `make hosted-format2-browser-test` with the [PostgreSQL and browser prerequisites](development.md#check-the-postgresql-path). The [two-site rehearsal](../tests/format2-origins.ts) uses two Chromium passkeys. It checks proposal approval, a lost recording reply, key replacement, refusal of a stale close, and agreement between the dashboard, receipts and native replay. The guided rehearsal also checks that a new database connection can recover the same completed count without any signers.

## Regression checks

| Command | What it checks |
| --- | --- |
| `make hosted-browser-test` | The SQLite poll, scheduled approval, account isolation, passkey sign-in and sign-out. |
| `make poll-test` | The [terminal and browser journey](../tests/test_poll.ts) with SQLite, including file signing, operator handover, supervised restarts and offline receipts. |
| `make hosted-format2-test` | Organizer assignments, approval storage, service roles, voting and PostgreSQL recording and recovery. |
| `make postgres-poll-test` | The packaged poll on a disposable PostgreSQL cluster, including byte-for-byte replay after shutdown. |
| `make receipt-test` | Offline receipt checks in Chromium and WebKit. |

The browser exercises use synthetic accounts and virtual passkeys. Hardware authenticator behavior and accessibility with assistive technology still need hands-on testing.
