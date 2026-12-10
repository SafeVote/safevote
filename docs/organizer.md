# Run an election from the workspace

**A passkey signs you in. An invitation lets you enroll. Your voting key signs your encrypted return.** Signing in alone cannot cast a ballot. Once the list is locked and the election is set up, the identity service can go offline and enrolled voters can still vote.

[Organizer sign-in](screenshots/organizer.png) · [Voter list](screenshots/roster.png) · [Voter homepage](screenshots/voter.png) · [Phone layout](screenshots/voter-mobile.png)

For a quick trial, use the loopback steps below. For the hosted path, follow the [signed roster rehearsal](#signed-roster-rehearsal) with an issuer and an independent reviewer.

Optional Google sign-in accepts only the server-initiated authorization code redirect. Direct provider tokens cannot start or refresh an organizer session. The [HTTP regression test](../tests/test_organizer.ts) checks both paths locally without sending credentials to Google.

## Create a Format 2 test election

Run `make review-election` from the repository root. This local exercise needs a browser with passkeys. Stop any other organizer using port 9090 first. Use fictional details throughout.

1. Open the registration URL printed in the terminal. Create a test account with a passkey or sign in. Copy your private account code and paste it into the terminal to assign the review to that account.
2. Open the dashboard URL in the same browser. In **Set up an election**, enter a title and one yes/no question. Choose a ballot style for each of the three fictional voters. West shows No first and East shows Yes first.
3. Select **Review election and voter list**. Check the wording and assignments. Compare the three codes with the terminal output. Both come from the same local host, so this exercises the comparison without providing independent authentication.
4. Choose **Approve election and voter list** and press Enter in the terminal. The host enrolls the temporary devices, runs the ceremony, verifies the opening history and prints a command to check it again.

The command saves `admissions.sva` and `pins.json` under `build/reviews/<id>/`. The record has three registrations and no ballots. The command retires the signing devices on exit. A new run creates a fresh election. The private accounts and approval journal remain in `organizer-data/`. Type `quit` at a prompt to cancel.

## Run a complete Format 2 test election

Run `make run-election` on a Mac or Linux desktop. This uses SQLite, two loopback sites and temporary signing processes. Use only fictional data. The local host controls the test devices and the guardian secrets are public. Run `make dev` for the shorter guided demo.

1. Register a test passkey on the printed organizer site. Paste that private account code into the terminal. Use a separate browser profile to register the closing operator and paste its different code when asked. The terminal hides typed input throughout.
2. Use the first account to create and approve the election as above. Press Enter in the terminal to enroll. Keep that terminal open. It prints the independent voter site URL and the full path of the primary assignment.
3. Open the voter URL in a visible window beside the terminal. Select the assignment file, mark your ballot, review it, seal it and download the signing request. Keep the browser window visible while signing. Hiding it clears the draft.
4. In the running terminal, type `primary ` and paste the full request file path, including any spaces, without quotes or shell escapes. Compare the entire SHA-256 digest with the one on the page. If they match, type `sign`. Import the printed signature file to submit. Save the receipt. A matching digest identifies the file. It cannot tell you how the device interpreted your vote.
5. Reload the first organizer dashboard. Review the public voter ID, new key digest, and exact record before confirming replacement. This test policy removes the first ballot from the count. Save the updated record. Type `replacement` in the terminal to obtain the new assignment. Repeat the ballot steps using `replacement ` before the new request path.
6. Type `second` for the other participating voter’s assignment. Sign that voter’s request using `second ` before the path. The third voter can abstain. If a reply is lost, reopen the original assignment in the same browser and retry the stored ballot.
7. Reload the second organizer dashboard. Compare the record, review the effect of closing, then confirm. If another ballot arrived during review, refresh and inspect the new record first. Download the final `.svt` file before ending the session.
8. Type `quit` to stop the sites and retire all signing devices. Use the [offline checker](../ui/receipt/README.md) to check each receipt against the downloaded record and the opening pins. In this rehearsal the organizer and test devices share a host, so checking the codes exercises the steps without independent delivery.

Private assignments, signature files and the local database are in `build/reviews/<id>/private/`. Keep that directory private. Share only the intended public files. Restarting the command creates a different election. The pending return can survive a page reload, but private signing keys do not survive host shutdown.

### Withdraw organizer access

In the running poll terminal, enter `revoke registrar` to stop key replacements or `revoke operator` to stop closing and tally downloads. Repeat the command when prompted to confirm, or type `cancel` to keep access. **Revocation is permanent for this rehearsal.** Withdrawing the only closing operator before the count means the poll cannot finish. There is no reassignment command.

The withdrawn account stays signed in. Reloading the dashboard clears its operation. An already open page cannot start new work with the old grant. An operation that started before withdrawal can finish, and files already downloaded remain on that device. Withdrawing a role leaves the other account and voter credentials unchanged.

Keep `organizer-data/approvals.sqlite` private. It records the issuer, both account references, the approved election digests, the exact signed replacement request and replacement credential, and each role’s revocation status. The organizer uses this journal even when the ballot store is PostgreSQL. It contains no private signing keys and cannot bring back an exited signer.

### Restart the voter site during a poll

Enter `restart` at the running poll prompt. Wait for **Poll reopened** and the original voter address. Use the same browser profile and assignment file. The organizer stays signed in. If voting has already closed, the closing account can retrieve the same tally again while its role remains active. The poll reopens the private journal, requires the original approval and both exact assignments, and refuses to restore a role the running supervisor saw revoked.

This works with SQLite and PostgreSQL. The terminal drains active requests, retains the latest checkpoint and closes the voter listener and recording store. Before reopening, it checks the exact opening packet, [verifies the signed history](spec/admission-wire.md#compare-two-admission-histories), completes a pending reservation and restores the original replacement and freeze state. A mismatch stops the rehearsal. Keep the terminal running throughout. Quitting it retires the devices.

## Run the poll with PostgreSQL

Use `make postgres-poll-test` for a disposable end-to-end run. It creates a temporary PostgreSQL cluster, drives the real poll with two Chromium passkeys, then stops the poll and checks the saved tally against the browser download with all signers disabled. It requires Chromium and the [local PostgreSQL tools](development.md#check-the-postgresql-path). It does not use a developer database.

For an interactive synthetic election, use a **fresh, dedicated test database** on a local PostgreSQL server. Arrange two distinct login roles in advance. The setup login owns that database. The application login must have no role memberships, elevated privileges or right to create schemas or objects in `public`. Both need permission to connect over the Unix socket on port 5432. Use lowercase names such as the ones below, configure authentication separately, and substitute your actual socket directory.

```sh
export SV_POLL_SOCKET=/var/run/postgresql
export SV_POLL_DATABASE=sv_poll_db
export SV_POLL_USER=sv_poll
SV_POLL_OWNER=sv_poll_owner make provision-postgres-poll
make run-postgres-election
```

Run the [setup command](../deploy/postgres/provision-poll.ts) once. It installs the Format 2 schema and writer grants in one transaction. It refuses a preexisting election schema. Only the setup command needs owner access. The [poll writer](../deploy/postgres/poll-store.ts) checks its login and grants before either site opens. An unavailable writer stops startup. There is no switch to a local ballot file.

Follow the [same two-account steps](#run-a-complete-format-2-test-election). PostgreSQL stores the election history, reservations, frozen head and close journal. The organizer still uses private local SQLite for accounts and approvals. The test assignment and signature files stay on the host. Each invocation starts a new election. Use [the restart command](#restart-the-voter-site-during-a-poll) while the terminal holds the original devices and roles. After terminal shutdown the database can replay a completed result. Both web servers stay on loopback and the test guardians use public coefficients. Use fictional data only.

### Recover the signed record after closing

Keep the approved definition pin (`PIN`) and election code (`CODE`) separately from the database. After closing, use the same PostgreSQL writer configuration and both saved values to export a fresh copy. In a checkout, first run `make poll-cli` and `make hosted-install`. In the package, run the command from its root.

```sh
node deploy/postgres/replay-poll.ts "$PIN" "$CODE" > recovered.svt
```

Choose a new filename. Check for a successful exit before opening the file in the [offline receipt checker](../ui/receipt/README.md). Shell redirection can leave an empty file on failure.

[Replay](../deploy/postgres/replay.ts) reads a consistent, read-only snapshot. The frozen checkpoint must match the latest stored history. Lean rechecks the history and the evidence behind each saved step. A missing step, changed request or invalid result stops the export. This recovers a completed synthetic election. An interrupted vote still depends on temporary devices and assignments.

### Package the PostgreSQL poll

Run `make package-poll` to create `build/postgres-poll`. To choose another location, set `POLL_PACKAGE` to a new absolute path under an existing directory. The builder refuses to overwrite a directory. It includes both sites, their runtime dependencies and a Format 2-only Lean executable. Provision the database separately as above.

Use the same operating system and architecture as the build host and Node 24.12 or later. Set the three writer variables above. From a private writable working directory outside the package, run

```sh
node /absolute/path/to/package/scripts/dev/organizer-review.ts --vote --postgres
```

Use synthetic data only. Keep the process running through receipt export and close. The working directory contains private organizer and assignment data. The package contains no database owner tools or credentials. It is a local test package outside the release manifest.

## Test the hosted election flow

The older workspace below still creates format 1 elections. For the format 2 integration run `make hosted-format2-browser-test` with [these prerequisites](development.md#check-the-postgresql-path). It uses the same passkey registration screen for two distinct accounts. A test host assigns the registrar and operator separately. The registrar reviews the assigned public handle and key change. The operator separately reviews the exact record before freezing and counting. If another ballot arrives, the operator must refresh and confirm the new record. The [management requests](hosting.md#format-2-service-roles) return the signed files for independent checks.

## Try the complete journey

Use fictional participants. Work from the repository root with the pinned Lean toolchain and recent Node with SQLite and Web Crypto. The development run used Node 26.12.1. Install the locked service dependencies once.

```sh
make build legacy-web hosted-install
node remote/organizer/start.ts
```

1. Open [the organizer workspace](http://localhost:9090/) on this computer. Create an account with a passkey. Choose **Create election**, write a question and give at least two choices on separate lines. A blank is added automatically, so a choice of your own that reads as “Leave blank” is refused, whatever its case, spacing or punctuation. Set the opening far enough ahead to finish enrollment and operator setup. Review the dates, time zone and wording before creating the election. Only the owner can manage it.
2. Choose **Copy voter sign-up link**. In another browser profile, open [voter registration](http://localhost:9090/register). Sign in or create an account and copy the account code. Give the code privately to the organizer. In a distributed exercise use the HTTPS registration hostname on each device. A localhost link works only on the machine running the service.
3. Independently check the person against the intended list. Under **Add voters**, give each person a line of their own: a unique private label, a comma and their account code. Several lines can be pasted at once. Choose **Create invitations** and give each one-time link to the person it names. Links are shown until you leave the page. The link expires at opening or in seven days, whichever comes first. **New link** invalidates its predecessor. **Withdraw** removes a pending or enrolled voter before the list is locked. Both ask first. The loopback version also permits leaving the code out for an exercise where the first holder of the link can enroll. The HTTPS path uses the signed list below.
4. Open the invitation as that voter. The browser creates a fresh voting key. Choose a long unique passphrase, download the encrypted backup and confirm it is recoverable. **Finish enrollment** sends the public key and a signed, single-use challenge. The organizer never needs the private file or passphrase. An enrollment confirmation means you are on the list. Voting comes later.
5. Back in the workspace, the voter list updates by itself. Resolve every outstanding invitation. Check the enrolled people and ballot, choose **Review and lock voter list**, tick the confirmation and choose **Lock voter list**. Locking requires a session created in the last 15 minutes and the precise roster revision reviewed. The workspace offers to sign in again when the session is older. There is no unlock. Download the election package and communicate its 64-character check code separately to the election team.
6. In another terminal, run the commands below with a fresh directory. The single-machine shortcut places all operator secrets on one computer. Use it only for local rehearsals.

```sh
PACKAGE="$HOME/Downloads/safevote-election.json"
# Paste the value from the organizer's locked list, independently of the downloaded file.
read -r FREEZE_DIGEST
node remote/cli.ts from-frozen rehearsal "$PACKAGE" "$FREEZE_DIGEST"
SAFEVOTE_ORGANIZER_URL=http://localhost:9090 node remote/cli.ts serve rehearsal/intake 8080
```

7. The election team gives voters the **election code** from `rehearsal/public/fingerprint.txt` through an authenticated notice. This second code covers the operator keys too. Use it at [the voter site](http://localhost:8080/) or send a trusted link of the form `http://localhost:8080/#pin=ELECTION_CODE`. The page compares the code with the election it loads. A link from an untrusted sender cannot authenticate itself.
8. Open the encrypted file, enter its passphrase and optionally save a copy with a passkey on a personal device. During the voting window, mark and review each question, cast, then save the receipt. A pending return needs another check. Retrying resends the identical encrypted return. A signed receipt confirms acceptance. The final count establishes whether that return counted or a replacement superseded it.
9. After close, run `node remote/cli.ts finish rehearsal` in another terminal and choose **Check a receipt**. Compare the receipt with the complete verified election record. For a saved format 1 record, expand **Use a saved election record** on the voter site. The [standalone offline checker](../ui/receipt/README.md) accepts format 2 only. If a receipt conflicts with the record, preserve both and escalate before accepting the result.

For independent operators, use the exported `spec.epoch` when creating the eight announcements. Run `node remote/cli.ts configure-frozen PUBLIC PACKAGE FREEZE_DIGEST ANNOUNCEMENT...` with those eight files, then follow [delivery and activation](remote-box.md#separate-operators). In the [hosted configuration](hosting.md#hosted-operator-handoff) use the KMS public announcement for the intake role. Do not run the co-located setup. Neither the package digest nor the election code proves who should be eligible.

## Signed roster rehearsal

Use this path to rehearse a hosted election. HTTPS startup requires it. Loopback can opt in. The issuer determines who is eligible for this election and ballot style. The organizer invites only those IDs. An independent reviewer must approve the exact ballot, list and proposed public keys before the organizer can lock them.

For an automated rehearsal, run `make hosted-install browser-install hosted-browser-test` with `CHROMIUM` set to the browser executable. The test creates two independent accounts and two signing keys, rejects a forged list and a missing approval, enrolls the voter, then checks that the approved package contains only their public key and the election definition.

### Set up the trust policy

Use a new private directory outside the repository. These commands simulate both signing roles on one computer with synthetic data. For a separation-of-duties exercise, each person runs their own `keygen` on an offline workstation and retains the unencrypted, mode-0600 `.pem` file there. Exchange only authenticated `.pub` files. Confirm the issuer and reviewer pins separately with each person. Give the registration service only `policy.json`. Distinct signatures show control of distinct keys. Keeping those keys under separate human control is an operational responsibility.

```sh
make build legacy-web hosted-install
umask 077
LAB=$(mktemp -d)
CLI="$PWD/remote/control/roster-cli.ts"
node "$CLI" keygen "$LAB/issuer"
node "$CLI" keygen "$LAB/reviewer"
node "$CLI" policy D1 B2 "$LAB/issuer.pub" "$LAB/reviewer.pub" "$LAB/policy.json"
SAFEVOTE_ROSTER_POLICY="$LAB/policy.json" node remote/organizer/start.ts "$LAB/service" 9091 &
```

Open [the signed workspace](http://localhost:9091). Create an organizer account and election, allowing enough time for review. Choose **Download roster request**. Open [voter registration](http://localhost:9091/register) in a different browser profile and create a voter account. Give the account code privately to the issuer. Keep the same registration origin, port, secret, district, style and policy on restart. The registrar refuses a practice database or an unexpected policy. Use a separate data directory for each profile.

### Issue and import the signed list

The issuer checks the request against an independently supplied manifest, including the service origin, election ID, epoch, text, times, district and style. On the issuer workstation, create `$LAB/people.json` with one row per eligible synthetic person. Replace the placeholder with the entire account code. Assign a fresh, opaque 32-character lowercase hexadecimal ID to each person. Never derive it from names, addresses or contact details. Deduplicate individuals across accounts before issuance.

```json
[
  {
    "id": "ff0c90f3549df627de481ac802836c7a",
    "accountCode": "PASTE_THE_VOTER_ACCOUNT_CODE_HERE",
    "district": "D1",
    "style": "B2"
  }
]
```

```sh
DOWNLOADS="$HOME/Downloads"
node "$CLI" issue "$LAB/policy.json" "$DOWNLOADS/safevote-request.json" \
  "$LAB/people.json" "$LAB/issuer.pem" "$LAB/roster.json"
```

Send only `roster.json` to the organizer and independently to the reviewer. It contains opaque IDs and election-specific commitments to account codes. Keep the source file with the issuer. The workspace accepts a single signed list of 1–2,048 entries for one district and one style. It checks every entry, rejects duplicate IDs and accounts, and will not substitute a list from another election. To correct a signed list, restart with a new election and request.

Under **Signed roster file**, choose `roster.json`, then **Import signed roster**. Use **Create invitation** beside the expected ID. Give the one-time link to that participant. The voter opens it in their registered profile and follows the voting-key setup above. An intercepted link alone cannot enroll a different account. Withdrawing an invitation or key makes that ID available to invite again. Every member of this small rehearsal group must finish enrollment to prevent silent omissions. Casting remains optional. A larger deployment needs a process for eligible people who never enroll.

### Review, approve and check the handoff

The voter list updates by itself. Choose **Review and lock voter list**, then **Download review packet**. Send the packet privately to the reviewer. Review the ballot, UTC window, voter IDs, number of enrolled keys and package digest against independently held records. The reviewer uses the issuer’s copy of the signed roster and a separately authenticated trust policy.

```sh
REVIEW="$DOWNLOADS/safevote-review.json"
node "$CLI" inspect "$LAB/policy.json" "$LAB/roster.json" "$REVIEW"
# After checking the output, enter the full reviewDigest, including all 64 hex characters.
read -r REVIEW_DIGEST
node "$CLI" approve "$LAB/policy.json" "$LAB/roster.json" "$REVIEW" \
  "$REVIEW_DIGEST" "$LAB/reviewer.pem" "$LAB/approval.json"
```

The reviewer returns only `approval.json` to the organizer. Select it under **Reviewer’s approval**, tick the confirmation and choose **Lock voter list**. The server recomputes the reviewed data under a write lock and verifies the signature, including the history head and exact revision. If the session is older than 15 minutes, sign in again. If enrollment changed, download a new packet and repeat the review. The CLI never overwrites a file, so give each revision its own filenames.

After **Download election package**, an authorized operator checks the actual handoff with the independent copies. Pass the returned digest to the ceremony only on success.

```sh
PACKAGE="$DOWNLOADS/safevote-election.json"
FREEZE_DIGEST=$(node "$CLI" verify "$LAB/policy.json" "$LAB/roster.json" \
  "$REVIEW" "$LAB/approval.json" "$PACKAGE") &&
  node remote/cli.ts from-frozen "$LAB/rehearsal" "$PACKAGE" "$FREEZE_DIGEST"
```

The last command is the single-computer shortcut. Independent operators use `configure-frozen` as described above. The public package format stays unchanged. Keep the roster, review and approval on the private administration side. The generic ceremony accepts an externally authenticated digest and cannot infer which review policy produced it. Require the signed handoff check in the operator’s release procedure.

**Trust limits.** The reviewer verifies the authorized cohort and the proposed public keys without receiving voter-to-key assignments. The reviewer relies on the registrar to check each account-to-key match and enrollment proof. The registrar clears the live mapping on lock. Logs, backups, database journals, linked service accounts and an operator who observed enrollment can still correlate identities. A signature cannot detect an issuer giving the same person two IDs and two accounts. The rehearsal has no connection to a government voter registry, no independent proof of correct identity matching, no key-rotation ceremony for the authorities, and no recovery for a stolen voting key after lock.

## Key storage and loss

| Item | Where it lives and what to do |
| --- | --- |
| Account passkey | The authenticator or passkey provider manages it. Better Auth verifies a discoverable credential with user verification required. The account database holds the registration and sessions. Account recovery and a second authenticator flow still need implementation. A voter who loses account access **after enrollment** can use the separate voting key. |
| Account code and invitation | The code is an opaque keyed reference to a local account. It can correlate that account across registrations with this service. Treat it as private. Invitation secrets travel in a URL fragment, are removed from the address bar and are posted only to registration. The database stores their hashes. Anyone with a loopback bearer invitation can use it first. |
| Voting key backup | A unique election signing key is generated locally. The `sv-key-1` file contains a public modulus and encrypted PKCS#8 private key protected by PBKDF2-HMAC-SHA256 with 600,000 iterations, a random salt and AES-256-GCM. A stolen file permits offline passphrase guessing. Use a password manager or a long random phrase stored separately. Keep the backup somewhere accessible after a device loss. |
| Optional faster unlock | The [browser vault](../remote/vault.ts) requests user verification and [WebAuthn PRF](https://www.w3.org/TR/webauthn-3/#prf-extension). HKDF-SHA256 derives an AES-256-GCM wrapping key. Authenticated context binds the format, exact origin, election fingerprint and credential ID. IndexedDB stores the encrypted key, encrypted modulus and the public inputs for opening them. Normal unlock yields a non-exportable signing key. Web Crypto briefly allows rewrapping when saving. The service never receives the PRF result. |
| Shared, replaced or unsupported device | Choose **Skip for now** or use the key file instead. One local vault entry can exist per browser profile and election. **Manage this device** removes that copy. Passkeys may sync, but the IndexedDB entry does not follow the passkey. Clearing site data can erase it. An unsupported authenticator may still leave a passkey entry with its provider. Removing a local copy does not revoke a credential. |
| Interrupted submission and receipt | The browser keeps a signed encrypted packet in local storage until confirmation or deliberate removal. This exposes the election, public voting key and participation to someone with browser access. Keep the retry until the signed receipt arrives. Save the receipt separately. It contains no selections or ballot openings. |
| Lost or stolen voting key | Before lock, withdraw the old enrollment, confirm identity and issue a new invitation for a fresh key. After lock, restore the **same** key from the backup or use the saved copy. There is no safe post-lock credential replacement or remote revocation yet. A stolen usable copy can sign replacements. Escalate the incident. Never add a second key as an improvised fix. |
| Witness, guardian and receipt keys | Operate in distinct custody domains. A personal passkey cannot substitute for a trustee share. Use independent, rollback-resistant witness state and reviewed trustee systems. The [hosted worker](../deploy/worker.ts) supports a pinned KMS signing key for receipts. File-based guardian custody remains experimental. |

The browser and downloaded code can see marks in memory and use unlocked keys. WebAuthn cannot establish the integrity of that software. Use independent release verification, avoid third-party scripts and keep the ordinary path usable with one phone. Native Swift and Kotlin clients should use platform credential APIs, the same recovery and signing contract, and an authenticated wrapper tied to the election. Physical-device interoperability, accessibility and compromise tests are outstanding.

## Authentication and deployment

The [portal](../remote/organizer/server.ts) serves account, enrollment and owner operations. Its [Better Auth adapter](../remote/organizer/identity.ts) checks the server-side session for every protected request. The account's principal is the canonical portal origin plus an internal user ID. Passkey-only sign-up generates an internal identifier with no claim to an external email address. Automatic account linking is disabled. A browser that is already signed in is refused a second account with `already-signed-in`, before it is asked for a passkey. Only needed authentication routes are exposed. The owner ID in a request body has no authority. The [domain guide](../remote/control/README.md) details the roster checks and private history.

The portal answers every refusal with a status and one code, as `{"error":"invite-expired"}`. Better Auth names its refusals in its own words, so the adapter answers each of them in a code of the portal: `passkey-step-expired`, `unknown-passkey`, `passkey-refused` or `already-signed-in` for what a person can meet, `invalid-request` for any other refusal and `request-failed` for a fault of the service. The [organizer catalogue](../ui/i18n/locales/en/organizer.ts) has a sentence for every code a request can be answered with. The [portal test](../tests/test_organizer.ts) reads the codes from the source of the service and fails when one has no sentence. A code that only stops the service from starting is read by the person who started it and has none.

- Set `SAFEVOTE_ROSTER_POLICY` to the trusted JSON policy file. Run `node remote/organizer/start.ts DIRECTORY PORT TLS_JSON` with an explicit `bind`, canonical HTTPS `origin` and paths `cert` and `key`. Provide a stable, randomly generated `SAFEVOTE_AUTH_SECRET` of at least 32 bytes through a managed secret. Development loopback generates a mode-0600 file in the private data directory. Preserve the origin and secret across restarts. Secret changes can break sessions, provider token decryption and outstanding account references. Plan versioned rotation before service use.
- Use separate HTTPS hostnames for registration and casting. Use a host-specific relying party ID on each. The portal scopes HttpOnly, SameSite=Lax cookies to `/manage` and sets Secure under HTTPS. Different localhost ports are only a development convenience. Cookies and WebAuthn relying parties do not isolate by port. Retain exact Host and Origin through the edge. Reject forged forwarding headers, limit abuse at the trusted edge and avoid recording URL queries, credentials, cookies, IP-to-ballot associations or request bodies. Behind a load balancer or CDN, set `SAFEVOTE_TRUSTED_PROXIES` to the exact number of proxies you operate that append to `X-Forwarded-For`, and make the portal reachable only through them. The default of 0 ignores that header and counts requests by TCP peer. IPv6 clients are counted by /64 network.
- Each account may create 256 elections and issue 16,384 invitation links per election. Change these with `SAFEVOTE_MAX_ELECTIONS` and `SAFEVOTE_MAX_INVITATIONS`. Organizer writes are limited to 120 a minute for each account and each client address, and enrollment requests to 60. Each account route is limited for each client address to 60 requests a minute, and the start of a Google sign-in to 3 in ten seconds. Beyond a rate limit the portal answers 429 with the code `slow-down`, on the account routes too, where it also says in `Retry-After` how many seconds to wait. Beyond a cap it answers `election-limit-reached` or `invitation-limit-reached`. Elections and invitations cannot be deleted, so the caps bound what one account can add to the private store. They do not bound the store as a whole, because anyone can create an account.
- For a Google demo, configure both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and register the exact callback `https://YOUR-REGISTRATION-HOST/manage/auth/callback/google`. Leave both unset for passkey-only use. The tests check redirect construction and reject foreign return destinations. Live provider exchange and recovery need a separate exercise. [Better Auth passkey setup](https://better-auth.com/docs/plugins/passkey) · [Google configuration](https://better-auth.com/docs/authentication/google)
- The [Login.gov sandbox verifier](login-gov.md) is disabled and tested offline. Add a reviewed backend exchange, key refresh, session binding and required authentication policy before exposing it. Map identities by exact issuer and subject. Deduplicate against an independent eligibility record across providers. A provider account does not confer the right to vote.
- The current portal uses two local SQLite stores, one for identity and one for administration. Use one persistent instance for rehearsal. Before horizontal scaling, port both stores to isolated managed databases with conditional updates, one-use and uniqueness constraints, shared rate limits, backup and rollback tests. Require independent custody of the signing keys, step-up verification, authoritative identity records and tested recovery procedures before service use. [Hosting design](hosting.md)

## Regression checks

After `make hosted-install`, run `make hosted-test` with local PostgreSQL server binaries. Set `PG_BINDIR` to the folder containing `pg_ctl` and `initdb` if `pg_config --bindir` does not locate them. Run as a non-root account. The database tests create and remove their own private cluster.

```sh
make browser-install
# Set CHROMIUM to an installed Chromium-based browser executable when needed.
make hosted-browser-test remote-browser-test
make accessibility-test
```

The browser install uses the pinned test dependencies only. It does not download a browser. The optional `PLAYWRIGHT_CORE` variable can override the module path. The accessibility target runs axe-core and horizontal overflow checks on every state the journeys reach: the organizer and hosted journey, including signed-list import and approval, the voter site and the local developer rehearsal. It cannot measure screen reader comprehension, touch interaction, hardware authenticators or actual voter success.

The [browser exercise](../tests/test_hosted_browser.ts) uses virtual authenticators, isolated profiles and a synthetic election. It tests account restrictions, signed eligibility, independent approval, private package verification, backup, unsupported PRF fallback, ciphertext tampering, casting and local removal. No live identity provider, wallet, hosting account or real voter is needed.
