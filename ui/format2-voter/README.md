# Hosted Format 2 test ballot

Run [`make run-election`](../../docs/organizer.md#run-a-complete-format-2-test-election) to run the two sites locally with test devices. Run `make voter-web` to build the standalone voter site in `build/format2-voter`. Run `make hosted-format2-browser-test` with the [PostgreSQL prerequisites](../../docs/hosting.md) to exercise the site. Set `SV_ENGINE=webkit` for WebKit or `SV_A11Y=1` for accessibility checks. The test starts a private loopback origin and temporary signing processes. The build alone does not provision an election.

Use fictional data only. The guardian secrets in this rehearsal are public. The file handoff exercises an external signer interface. It does not require a second phone in the eventual product.

## From assignment to receipt

1. Obtain the [private assignment](../../scripts/dev/assignment.ts) from the test host outside the voter site. Keep the original file private. It contains the trusted definition pin, election code, handle, credential, witnessed history, previous credential and history for a replacement, and a fresh 32-byte retry key. It has no signing key. Authenticating the source of this file remains the caller’s responsibility.
2. Open the file. The [session](session.ts) reads the current public history. Lean checks the pinned presentation, any prefix extension and any credential replacement. The page supports one yes/no question in either display order. Nothing is selected initially. Leaving the question blank is an explicit choice.
3. Review the answer, seal the ballot and download the signing request. Keep the page visible. The [file signer](../../scripts/dev/file-signer.ts) asks you to compare the request digest before authorizing the [device process](../../remote/format2/device-child.ts) outside HTTP. The [browser test](../../tests/format2-browser-voter.ts) transfers the two files. A persistent, voter-controlled signer and trusted enrollment channel are still open work.
4. Selecting the returned signature submits the ballot after Lean checks it and the browser saves an encrypted pending return. If recording is uncertain, reopen the same file in the same browser profile at the same origin. Choose **Retry the same ballot**. This sends the original signed bytes without preparing another ballot. A changed origin, lost file or cleared site data can prevent recovery.
5. Save the receipt once Lean finds the tracker in the witnessed record. Use the [offline checker](../receipt/README.md) with independent election pins and the final signed record to learn whether it counted. The test checks that the first receipt is excluded and its replacement counts.

## Boundaries

The [host](app.tsx) loads the two Lean workers, handles downloads and clears the screen when the page goes into the background. Only the [head and cast requests](transport.ts) go to the service. No assignment file, signing key, retry key, seed or plaintext choice belongs in those requests.

The [retry store](retry.ts) saves the expected head, signed return and tracker in IndexedDB under AES-GCM. Its scope binds the election, handle and credential. An atomic insert prevents two tabs from replacing an outstanding return. Only verified recording triggers conditional deletion. Encryption does not protect against a compromised page while the file is open, storage rollback or deletion. A permanently stale submission needs a separate reconciliation procedure. Never silently reseal a vote after an uncertain response.
