# Run an election from the workspace

**A passkey signs you in. An invitation gives you a place on one voter list. Your voting key signs your encrypted return.** Signing in alone cannot cast a ballot. Once the list is locked and the election is set up, the identity service can go offline and enrolled voters can still vote.

[Organizer sign-in](screenshots/organizer.png) · [Voter list](screenshots/roster.png) · [Voter homepage](screenshots/voter.png) · [Phone layout](screenshots/voter-mobile.png)

## Try the complete journey

Use fictional participants. Work from the repository root with the pinned Lean toolchain and recent Node with SQLite and Web Crypto. The development run used Node 26.12.1. Install the locked service dependencies once.

```sh
make build hosted-install
node remote/organizer/start.mjs
```

1. Open [the organizer workspace](http://localhost:9090/) on this computer. Create an account with a passkey. Choose **Create election**, write a question and give at least two choices on separate lines. A blank is added automatically. Set the opening far enough ahead to finish enrollment and operator setup. Review the dates, time zone and wording before creating the election. Only the owner can manage it.
2. Choose **Copy voter sign-up link**. In another browser profile, open [voter registration](http://localhost:9090/register). Sign in or create an account and copy the account code. Give the code privately to the organizer. In a distributed exercise use the HTTPS registration hostname on each device. A localhost link works only on the machine running the service.
3. Independently check the person against the intended list. Enter a unique private label and their account code. Choose **Create invitation** and give the one-time link to that person. The link expires at opening or in seven days, whichever comes first. **New link** invalidates its predecessor. **Withdraw** removes a pending or enrolled voter before the list is locked. The loopback version also permits leaving the code empty for an exercise where the first holder of the link can enroll. The HTTPS service requires the code.
4. Open the invitation as that voter. The browser creates a fresh voting key. Choose a long unique passphrase, download the encrypted backup and confirm it is recoverable. **Finish enrollment** sends the public key and a signed, single-use challenge. The organizer never needs the private file or passphrase. An enrollment confirmation means you are on the list. Voting comes later.
5. Back in the workspace, **Refresh list**. Resolve every outstanding invitation. Check the enrolled people and ballot before **Review and lock list**. Locking requires a session created in the last 15 minutes and the precise roster revision reviewed. Sign out and back in if needed. There is no unlock. Download the election package and communicate its 64-character check value separately to the election team.
6. In another terminal, run the commands below with a fresh directory. The single-machine shortcut places all operator secrets on one computer. Use it only for local rehearsals.

```sh
PACKAGE="$HOME/Downloads/safevote-election.json"
# Paste the value from the organizer's locked list, independently of the downloaded file.
read -r FREEZE_DIGEST
node remote/cli.mjs from-frozen rehearsal "$PACKAGE" "$FREEZE_DIGEST"
SAFEVOTE_ORGANIZER_URL=http://localhost:9090 node remote/cli.mjs serve rehearsal/intake 8080
```

7. The election team gives voters the **election code** from `rehearsal/public/fingerprint.txt` through an authenticated notice. This second code covers the operator keys too. Use it at [the voter site](http://localhost:8080/) or send a trusted link of the form `http://localhost:8080/#pin=ELECTION_CODE`. The page compares the code with the election it loads. A link from an untrusted sender cannot authenticate itself.
8. Open the encrypted file, enter its passphrase and optionally save a copy with a passkey on a personal device. During the voting window, mark and review each question, cast, then save the receipt. A pending return needs another check. Retrying resends the identical encrypted return. A signed receipt confirms acceptance. The final count establishes whether that return counted or a replacement superseded it.
9. After close, run `node remote/cli.mjs finish rehearsal` in another terminal and choose **Check a receipt**. Compare the receipt with the complete verified election record. Also try [the offline verifier](../remote/index.html) on a separate copy. If a receipt conflicts with the record, preserve both and escalate before accepting the result.

For independent operators, use the exported `spec.epoch` when creating the eight announcements. Run `node remote/cli.mjs configure-frozen PUBLIC PACKAGE FREEZE_DIGEST ANNOUNCEMENT...` with those eight files, then follow [delivery and activation](remote-box.md#separate-operators). In the [hosted configuration](hosting.md#hosted-operator-handoff) use the KMS public announcement for the intake role. Do not run the co-located setup. Neither the package digest nor the election code proves who should be eligible.

## Key storage and loss

| Item | Where it lives and what to do |
| --- | --- |
| Account passkey | The authenticator or passkey provider manages it. Better Auth verifies a discoverable credential with user verification required. The account database holds the registration and sessions. Account recovery and a second authenticator flow still need implementation. A voter who loses account access **after enrollment** can use the separate voting key. |
| Account code and invitation | The code is an opaque keyed reference to a local account. It can correlate that account across registrations with this service. Treat it as private. Invitation secrets travel in a URL fragment, are removed from the address bar and are posted only to registration. The database stores their hashes. Anyone with a loopback bearer invitation can use it first. |
| Voting key backup | A unique election signing key is generated locally. The `sv-key-1` file contains a public modulus and encrypted PKCS#8 private key protected by PBKDF2-HMAC-SHA256 with 600,000 iterations, a random salt and AES-256-GCM. A stolen file permits offline passphrase guessing. Use a password manager or a long random phrase stored separately. Keep the backup somewhere accessible after a device loss. |
| Optional faster unlock | The [browser vault](../remote/vault.js) requests user verification and [WebAuthn PRF](https://www.w3.org/TR/webauthn-3/#prf-extension). HKDF-SHA256 derives an AES-256-GCM wrapping key. Authenticated context binds the format, exact origin, election fingerprint and credential ID. IndexedDB stores the encrypted key, encrypted modulus and the public inputs for opening them. Normal unlock yields a non-exportable signing key. Web Crypto briefly allows rewrapping when saving. The service never receives the PRF result. |
| Shared, replaced or unsupported device | Choose **Skip for now** or use the key file instead. One local vault entry can exist per browser profile and election. **Manage this device** removes that copy. Passkeys may sync, but the IndexedDB entry does not follow the passkey. Clearing site data can erase it. An unsupported authenticator may still leave a passkey entry with its provider. Removing a local copy does not revoke a credential. |
| Interrupted submission and receipt | The browser keeps a signed encrypted packet in local storage until confirmation or deliberate removal. This exposes the election, public voting key and participation to someone with browser access. Keep the retry until the signed receipt arrives. Save the receipt separately. It contains no selections or ballot openings. |
| Lost or stolen voting key | Before lock, withdraw the old enrollment, confirm identity and issue a new invitation for a fresh key. After lock, restore the **same** key from the backup or use the saved copy. There is no safe post-lock credential replacement or remote revocation yet. A stolen usable copy can sign replacements. Escalate the incident. Never add a second key as an improvised fix. |
| Witness, guardian and receipt keys | Operate in distinct custody domains. A personal passkey cannot substitute for a trustee share. Use independent, rollback-resistant witness state and reviewed trustee systems. The [hosted worker](../deploy/worker.mjs) supports a pinned KMS signing key for receipts. File-based guardian custody remains experimental. |

The browser and downloaded code can see marks in memory and use unlocked keys. WebAuthn cannot establish the integrity of that software. Use independent release verification, avoid third-party scripts and keep the ordinary path usable with one phone. Native Swift and Kotlin clients should use platform credential APIs, the same recovery and signing contract, and an authenticated wrapper tied to the election. Physical-device interoperability, accessibility and compromise tests are outstanding.

## Authentication and deployment

The [portal](../remote/organizer/server.mjs) serves account, enrollment and owner operations. Its [Better Auth adapter](../remote/organizer/identity.mjs) checks the server-side session for every protected request. The account's principal is the canonical portal origin plus an internal user ID. Passkey-only sign-up generates an internal identifier with no claim to an external email address. Automatic account linking is disabled. Only needed authentication routes are exposed. The owner ID in a request body has no authority. The [domain guide](../remote/control/README.md) details the roster checks and private history.

- Run `node remote/organizer/start.mjs DIRECTORY PORT TLS_JSON` with an explicit `bind`, canonical HTTPS `origin` and paths `cert` and `key`. Provide a stable, randomly generated `SAFEVOTE_AUTH_SECRET` of at least 32 bytes through a managed secret. Development loopback generates a mode-0600 file in the private data directory. Preserve the origin and secret across restarts. Secret changes can break sessions, provider token decryption and outstanding account references. Plan versioned rotation before service use.
- Use separate HTTPS hostnames for registration and casting. Use a host-specific relying party ID on each. The portal scopes HttpOnly, SameSite=Lax cookies to `/manage` and sets Secure under HTTPS. Different localhost ports are only a development convenience. Cookies and WebAuthn relying parties do not isolate by port. Retain exact Host and Origin through the edge. Reject forged forwarding headers, limit abuse at the trusted edge and avoid recording URL queries, credentials, cookies, IP-to-ballot associations or request bodies.
- For a Google demo, configure both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` and register the exact callback `https://YOUR-REGISTRATION-HOST/manage/auth/callback/google`. Leave both unset for passkey-only use. The tests check redirect construction and reject foreign return destinations. Live provider exchange and recovery need a separate exercise. [Better Auth passkey setup](https://better-auth.com/docs/plugins/passkey) · [Google configuration](https://better-auth.com/docs/authentication/google)
- The [Login.gov sandbox verifier](login-gov.md) is disabled and tested offline. Add a reviewed backend exchange, key refresh, session binding and required authentication policy before exposing it. Map identities by exact issuer and subject. Deduplicate against an independent eligibility record across providers. A provider account does not confer the right to vote.
- The current portal uses two local SQLite stores, one for identity and one for administration. Use one persistent instance for rehearsal. Before horizontal scaling, port both stores to isolated managed databases with conditional updates, one-use and uniqueness constraints, shared rate limits, backup and rollback tests. Separate registrar and reviewer roles, step-up verification, an independent roster source and recovery procedures are required for higher assurance. [Hosting design](hosting.md)

## Regression checks

After `make hosted-install`, run `make hosted-test` with local PostgreSQL server binaries. Set `PG_BINDIR` to the folder containing `pg_ctl` and `initdb` if `pg_config --bindir` does not locate them. Run as a non-root account. The database tests create and remove their own private cluster.

```sh
make browser-install
# Set CHROMIUM to an installed Chromium-based browser executable when needed.
make hosted-browser-test remote-browser-test
make accessibility-test
```

The browser install uses the pinned test dependencies only. It does not download a browser. The optional `PLAYWRIGHT_CORE` variable can override the module path. The accessibility target runs both journeys with axe-core and horizontal overflow checks on 16 screens. It cannot measure screen reader comprehension, touch interaction, hardware authenticators or actual voter success.

The [browser exercise](../tests/test_hosted_browser.mjs) uses virtual authenticators, isolated profiles and a synthetic election. It tests account restrictions, backup, unsupported PRF fallback, ciphertext tampering, casting and local removal. No live identity provider, wallet, hosting account or real voter is needed.
