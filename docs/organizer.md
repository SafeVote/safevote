# Run a Format 2 test election

**Use fictional voters and choices only.** The local host runs the signing devices and knows the test guardian secrets. Anyone with those secrets can decrypt the ballots.

Start in the repository root with the [development tools](development.md) and a browser that supports passkeys. Choose the command for the exercise you want. Each starts a new election.

| Command | What you can do |
| --- | --- |
| [`make review-election`](#create-a-format-2-test-election) | Approve a proposal with one account and save the witnessed opening record. |
| [`make run-election`](#run-a-complete-format-2-test-election) | Use two organizer accounts, cast ballots, replace a voting key and check the count with local SQLite storage. |
| [`make run-postgres-election`](#run-the-poll-with-postgresql) | Run the same two-site poll with a dedicated PostgreSQL writer and replay the completed count after shutdown. |

## Create a Format 2 test election

Run `make review-election` from the repository root. This local exercise needs a browser with passkeys. Stop any other organizer using port 9090 first. Use fictional details throughout.

1. Open the registration URL printed in the terminal. Create a test account with a passkey or sign in. Copy your private account code and paste it into the terminal to assign the review to that account.
2. Open the dashboard URL in the same browser. In **Set up an election**, enter a title and one yes/no question. Choose a ballot style for each of the three fictional voters. West shows No first and East shows Yes first.
3. Select **Review election and voter list**. Check the wording and assignments. Compare the election definition, voter list and election code with the three values in the terminal. Save the definition pin and election code for receipt checks. The dashboard and terminal share one host, so this comparison cannot authenticate the election independently.
4. Choose **Approve election and voter list** and press Enter in the terminal. The host enrolls the temporary devices, runs the ceremony, verifies the opening history and prints a command to check it again.

The command saves `admissions.sva` and `pins.json` under `build/reviews/<id>/`. The record has three registrations and no ballots. This command ends after setup and retires the signing devices. To cast ballots, start with `make run-election` instead. Each run creates a fresh election. The private accounts and approval journal remain in `organizer-data/`. Type `quit` at a prompt to cancel.

[Set up the question](screenshots/organizer.png) · [Review the voter list and election codes](screenshots/roster.png)

## Run a complete Format 2 test election

Run `make run-election` on a Mac or Linux desktop. This uses SQLite, two loopback sites and temporary signing processes. Use only fictional data. The local host controls the test devices and the guardian secrets are public. Run `make dev` for the shorter guided demo.

1. Register a test passkey on the printed organizer site. Paste the private account code into the running terminal at the registrar prompt. Use a separate browser profile to register the closing operator. Paste that account’s different code only at the operator prompt. Check which account you are assigning before you paste. The terminal hides typed input.
2. Use the first account to create and approve the election as above. Press Enter in the terminal to enroll. Keep that terminal open. It prints the voter site URL, the path to the primary assignment and a separate SHA-256 assignment code. Keep the file and code private.
3. Open the voter URL in a visible window beside the trusted terminal. Paste all 64 lowercase hexadecimal digits from the terminal into **Assignment code (SHA-256)**. Then select **Open assignment file** and choose the matching file. Mark your ballot, review it, seal it and download the signing request. Keep the browser window visible while signing. Hiding it clears the draft.
4. In the running terminal, type `primary ` and paste the full request file path, including any spaces, without quotes or shell escapes. Compare the entire SHA-256 digest of the signing request with the one on the page. This is a different check from the assignment code. If they match, type `sign`. Import the printed signature file to submit. Save the receipt. A matching digest identifies the file. It cannot tell you how the device interpreted your vote.
5. Reload the first organizer dashboard. Review the public voter ID, new key digest, and exact record before confirming replacement. This test policy removes the first ballot from the count. Save the updated record. Type `replacement` in the terminal for the new file and its own code. Repeat the ballot steps using `replacement ` before the new request path.
6. Type `second` for the other participating voter’s file and code. Paste that code before selecting the file. Sign that voter’s request using `second ` before the path. Leave the third registration unused. If a reply is lost, choose **Retry the same ballot** to resend the saved signed return. If you left the page, first return to the same voter address in the original browser profile, paste the same assignment code and reopen the original file.
7. Reload the second organizer dashboard. Compare the record, review the effect of closing, then confirm. If another ballot arrived during review, refresh and inspect the new record first. Download the final `.svt` file before ending the session.
8. Type `quit` to stop the sites and retire all signing devices. Open the [offline checker](../ui/receipt/README.md) at `build/web/remote/offline.html` to check each receipt against the downloaded record and the opening pins. The original tracker should appear as excluded from the count. The replacement and second voter’s trackers should both count. For an independent check, obtain the pins and checker from trusted sources separate from the record.

While voting is open, enter an active device name alone at the poll prompt to display its path and original code again. Use `primary` before key replacement, `replacement` after it, or `second` for the other voter. Use the code printed immediately below that assignment’s path. The terminal keeps the code from issuance across a supervised restart, even if the file changes. Repeating a command cannot restore a lost file.

A device refuses a signing request for a different election, voter or key. The primary and replacement devices share a voter handle but cannot sign each other’s requests. If a request is refused, match the device name to the assignment used to prepare the ballot. This check does not tell you which choices are sealed inside.

If the page cannot verify the assignment, choose **Try again**. Check the code and file with the organizer before proceeding. Never calculate a replacement code from the file you are trying to verify.

Keep `build/reviews/<id>/private/` private. It holds assignment files, signatures, the SQLite ballot database (`test.sqlite`), the organizer role checkpoint (`access.sqlite`) and a separate copy of the witnessed ballot history (`prefix.sqlite`). Each assignment contains a private retry key. Open it only on the printed voter site and keep the original file for retries. Never publish the directory alongside the final record. Restarting the command creates a different election. The pending return can survive a page reload, but private signing keys do not survive host shutdown.

### Withdraw organizer access

In the running poll terminal, enter `revoke operator` to stop closing and tally downloads or `revoke registrar` to stop key replacements. Repeat the exact command to confirm, or type `cancel` to keep access. **The withdrawn account cannot regain either role in this poll.** It stays signed in, but even a page left open cannot start new work with its old grant. Work already started may finish. Files already downloaded stay on that device.

### Hand over a withdrawn role

Each role can have **one successor**. Use an account that has never held either role in this poll. That rules out both original accounts and any former successor. You can withdraw a successor using the same commands. That leaves the role vacant permanently. If you withdraw the successor operator before closing starts, the poll cannot finish.

1. After confirming withdrawal, open the printed organizer registration URL in a separate browser profile. Have the successor sign in with a fresh test account. The registration page shows the private code automatically. If using the dashboard instead, select **My code**. Both routes to the code screen request `GET /manage/account-code`. Automatic dashboard checks on `GET /manage/reference` do not qualify the account for handover. Verify the person and private code through a separate trusted channel. The terminal cannot independently verify the person’s identity.
2. In the running poll terminal, enter `assign operator` or `assign registrar` for the vacant role. Paste the code at the hidden input prompt. Repeat the exact assignment command to confirm, or type `cancel` to leave the role vacant. Confirm within 15 minutes of the successor’s sign-in. Showing the code again does not extend that window. If it expires, have the successor sign in again and display the code before retrying.
3. The host automatically [restarts the poll](#restart-the-voter-site-during-a-poll). Wait for **Poll reopened** and the original voter address. Open the dashboard with the new account. Better Auth checks the account on each protected dashboard request. The former holder stays blocked. All earlier grants have expired, so the other organizer should also reload the dashboard. Voters keep their assignments.

Keep both `organizer-data/approvals.sqlite` and `build/reviews/<id>/private/access.sqlite` private. The [host checks both copies](hosting.md#supervised-role-handover) before allowing work. If they disagree, stop the rehearsal. Never delete or edit a file to restore access. The host cannot recover lost signing keys or independently detect a coordinated rollback of both files after supervisor loss.

### Restart the voter site during a poll

Enter `restart` at the running poll prompt. Wait for **Poll reopened** and the original voter address. Use the same browser profile, assignment code and original file. The organizer stays signed in. If voting has already closed, the closing account can retrieve the same tally again while its role remains active. The supervisor keeps `access.sqlite` open while it reopens the approval journal. It checks both roles against the checkpoint before reopening voting. A vacant role stays vacant, and a successor keeps the role until withdrawn. A mismatch stops the restart.

For both SQLite and PostgreSQL, the [poll](../scripts/dev/poll.ts) keeps [a separate history](../remote/format2/prefix.ts) in `prefix.sqlite` beside `access.sqlite`. Before acknowledging a ballot or key replacement, the [recording service](../remote/format2/retained-store.ts) checks that the database history matches the saved copy or [extends it without changing any earlier entry](spec/admission-wire.md#compare-two-admission-histories). It saves a verified extension before replying. A database commit can therefore succeed even if the reply fails. If a ballot reply is lost, retry the same signed return.

If the terminal reports **Signing paused**, a key replacement or freeze may have committed without a confirmed reply. Enter `restart` before requesting another signature. The [device check](../scripts/dev/device-gate.ts) waits for the recovered state before enabling any device again.

On restart the terminal drains active requests and remembers the exact history size, root and any confirmed freeze. It reopens both the recording database and the existing `prefix.sqlite`. It checks the opening packet and retained history, requires the same size and root, and refuses to reopen if a confirmed freeze is missing. It then completes any pending reservation and restores the replacement and freeze state. A missing history file or a mismatch stops the rehearsal. Never rebuild the file from the database it checks.

The primary stops accepting new reservations first. Before reporting success or requesting close signatures, the supervisor saves the same size, root and SHA-256 digest of the complete witnessed history in a separate freeze marker in `prefix.sqlite`. If only that write was interrupted, restart checks the frozen primary and completes the marker. If the marker exists but the primary has reopened, stop. Even an identical list of ballots cannot authorize reopening.

**Keep the terminal running.** The marker is local evidence of the stop decision. It cannot restore signing keys or establish a signed result. The rehearsal keeps both histories on the same machine by default. After the supervisor exits, restoring both copies together to an earlier consistent state can hide a rollback.

## Run the poll with PostgreSQL

Use `make postgres-poll-test` for a disposable end-to-end run. It creates a temporary PostgreSQL cluster, drives the real poll with three Chromium passkeys including a successor, then stops the poll and checks the saved tally against the browser download with all signers disabled. It requires Chromium and the [local PostgreSQL tools](development.md#check-the-postgresql-path). It does not use a developer database.

For an interactive synthetic election, use a **fresh, dedicated test database** on a local PostgreSQL server. Arrange two distinct login roles in advance. The setup login owns that database. The application login must have no role memberships, elevated privileges or right to create schemas or objects in `public`. Both need permission to connect over the Unix socket on port 5432. Use lowercase names such as the ones below, configure authentication separately, and substitute your actual socket directory.

```sh
export SV_POLL_SOCKET=/var/run/postgresql
export SV_POLL_DATABASE=sv_poll_db
export SV_POLL_USER=sv_poll
SV_POLL_OWNER=sv_poll_owner make provision-postgres-poll
make run-postgres-election
```

Run the [setup command](../deploy/postgres/provision-poll.ts) once. It installs the Format 2 schema and writer grants in one transaction. It refuses a preexisting election schema. Only the setup command needs owner access. The [poll writer](../deploy/postgres/poll-store.ts) checks its login and grants before either site opens. An unavailable writer stops startup. There is no switch to a local ballot file.

Follow the [same two-account steps](#run-a-complete-format-2-test-election). PostgreSQL stores the election history, reservations, frozen head and close journal. The organizer still uses private local SQLite for accounts and approvals. Keep the [role checkpoint](#hand-over-a-withdrawn-role) and the retained ballot history in `build/reviews/<id>/private/` alongside the assignment and signature files. There is no local `test.sqlite` ballot database for this run. Each invocation starts a new election. Use [the restart command](#restart-the-voter-site-during-a-poll) while the terminal holds the original devices and supervises the current roles. After terminal shutdown a completed result can be replayed with PostgreSQL and the matching `prefix.sqlite`. Both web servers stay on loopback and the test guardians use public coefficients. Use fictional data only.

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

### Package the PostgreSQL poll

Run `make package-poll` to create `build/postgres-poll`. To choose another location, set `POLL_PACKAGE` to a new absolute path under an existing directory. The builder refuses to overwrite a directory. It includes both sites, their runtime dependencies and a Format 2-only Lean executable. Provision the database separately as above.

Use the same operating system and processor architecture as the build host and Node 24.12 or later. Set the three writer variables above. From a private writable working directory outside the package, run

```sh
node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres
```

Use synthetic data only. Keep the process running through receipt export and close. The working directory contains private organizer and assignment data. The package contains no database owner tools or credentials. Build the offline checker separately with `make receipt` in a checkout. It is a local test package outside the release manifest.

## Voter lists and invitations

The registrar chooses a ballot style for each of three test registrations. The host creates temporary signing devices for the three original keys and one replacement. The devices prove possession of their keys during [enrollment](spec/submission-wire.md#enroll-test-public-keys). The approval covers this specific proposal and voter list.

The organizer cannot yet import an independently signed eligibility roster, check a person against that roster, issue a one-use invitation tied to a voter account or withdraw a voter through the dashboard. The assignment code checks the exact file against a value supplied separately by the trusted terminal. The rehearsal runs both on one machine. Someone who can substitute both can pass the check. The rehearsal does not authenticate the delivery channel or establish the recipient’s identity or eligibility. Withdrawing an organizer role affects only that role. Replacing the primary key exercises one prearranged credential change.

## Key storage and loss

An organizer passkey signs the account in. A separate voting key signs the encrypted ballot. The local host can ask the [temporary device](../remote/format2/device-child.ts) to sign while the poll is running. The assignment file, receipt and approval journal cannot restore that key.

Keep the terminal running until you have downloaded the final record. A [supervised restart](#restart-the-voter-site-during-a-poll) keeps the devices alive. If the terminal exits during voting, start a new synthetic election. Persistent voter-controlled keys, authenticated delivery and recovery after losing a device remain [open work](open-work.md#replace-format-1).

## Authentication and deployment

The [organizer service](../remote/organizer/server.ts) checks the [Better Auth session](../remote/organizer/identity.ts) for protected requests. It identifies an account by the organizer origin and an internal user ID. The terminal assigns each role using a private account code. Registration alone grants no election role. Creating or approving the proposal, replacing a key and closing require a sign-in within the last 15 minutes. The session endpoint reports only whether you are signed in and whether Google sign-in is available. If your session expires or another tab signs out, signing back in opens a fresh dashboard. Choose the action again and review the current record before confirming.

Keep `organizer-data/` private, including the account database, approval journal and generated session secret. Preserve the organizer origin and secret together. Changing either can invalidate account references. Keep account codes, session cookies, assignment files, assignment codes and private signing requests out of logs and screenshots.

The [service roles](hosting.md#format-2-service-roles) separate organizer actions from voting. The voter site accepts public history requests and signed ballots without an organizer session. The local sites use loopback addresses. A deployment would need separate authenticated HTTPS hostnames, host-specific passkey relying parties, trusted proxy configuration and independent key custody. Cookies and passkeys do not isolate services by port.

## Test the hosted election flow

Run `make hosted-format2-browser-test` with the [PostgreSQL and browser prerequisites](development.md#check-the-postgresql-path). The [two-site rehearsal](../tests/format2-origins.ts) uses two Chromium passkeys. It checks proposal approval, a lost recording reply, key replacement, refusal of a stale close, and agreement between the dashboard, receipts and native replay. The guided rehearsal also checks that a new database connection can recover the same completed count without any signers.

## Regression checks

| Command | What it checks |
| --- | --- |
| `make hosted-browser-test` | The SQLite poll, proposal approval, account isolation, passkey sign-in and sign-out. |
| `make poll-test` | The [terminal and browser journey](../tests/test_poll.ts) with SQLite, including file signing, operator handover, supervised restarts and offline receipts. |
| `make hosted-format2-test` | Organizer assignments, approval storage, service roles, voting and PostgreSQL recording and recovery. |
| `make postgres-poll-test` | The packaged poll on a disposable PostgreSQL cluster, including byte-for-byte replay after shutdown. |
| `make receipt-test` | Offline receipt checks in Chromium and WebKit. |

The browser exercises use synthetic accounts and virtual passkeys. Hardware authenticator behavior and accessibility with assistive technology still need hands-on testing.
