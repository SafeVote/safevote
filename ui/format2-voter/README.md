# Hosted Format 2 test ballot

Run [`make run-election`](../../docs/organizer.md#run-a-complete-format-2-test-election) to run the two sites locally with test devices. Run `make voter-web` to build the standalone voter site in `build/format2-voter`. Run `make hosted-format2-browser-test` with the [PostgreSQL prerequisites](../../docs/hosting.md) to exercise the site. Set `SV_ENGINE=webkit` for WebKit or `SV_A11Y=1` for accessibility checks. The test starts a private loopback origin and temporary signing processes. The build alone does not provision an election.

Use fictional data only. The guardian secrets in this rehearsal are public. The file handoff exercises an external signer interface. It does not require a second phone in the eventual product.

## From assignment to receipt

1. Get the [private assignment file](../../scripts/dev/assignment.ts) from the organizer. Obtain its SHA-256 code separately through a trusted channel. In the rehearsal the trusted terminal prints the code just below the file path. While voting is open, enter the active device name (`primary`, `second` or `replacement`) alone to show its path and original code again. Keep both private.
2. Paste all 64 lowercase hexadecimal digits into **Assignment code (SHA-256)**, without spaces or line breaks. Then select **Open assignment file** and choose the matching file. If verification fails, choose **Try again** and check the original file and code with the organizer. Once the file matches, the [session](session.ts) can read the current public history. Lean checks the pinned presentation, any prefix extension and any credential replacement. The page supports one yes/no question in either display order. Nothing is selected initially. Leaving the question blank is an explicit choice.
3. Review the answer, seal the ballot and download the signing request. Keep the page visible. The [file signer](../../scripts/dev/file-signer.ts) asks you to compare a second digest, this time for the signing request, before authorizing the [device process](../../remote/format2/device-child.ts) outside HTTP. The [browser test](../../tests/format2-browser-voter.ts) transfers the two files. A persistent, voter-controlled signer and trusted enrollment channel are still open work.
4. Selecting the returned signature submits the ballot after Lean checks it and the browser saves an encrypted pending return. If recording is uncertain, choose **Retry the same ballot**. If you left the page, return to the same address in the original browser profile, paste the same assignment code and reopen the original file first. Retry sends the original signed bytes without preparing another ballot. A changed origin, lost file or cleared site data can prevent recovery.
5. Save the receipt once Lean finds the tracker in the witnessed record. Use the [offline checker](../receipt/README.md) with independent election pins and the final signed record to learn whether it counted. The test checks that the first receipt is excluded and its replacement counts.

## Boundaries

The [file reader](assignment.ts) checks the exact bytes before parsing them or opening the retry store. The file contains the definition pin, election code, handle, credential, witnessed history and a private 32-byte retry key. A replacement also includes the previous credential and history. The signing key stays outside the file.

A match identifies the exact file vouched for by the code’s source. Never derive the expected code from the file you received. Someone who replaces both can pass the check. The rehearsal runs on one machine and cannot authenticate the delivery channel, the voter’s identity or their eligibility.

The [host](app.tsx) loads the two Lean workers, handles downloads and clears the screen when the page goes into the background. Hiding the page also clears an entered assignment code. Only the [head and cast requests](transport.ts) go to the service. The assignment file, assignment code, signing key, retry key, seed and plaintext choice stay out of those requests.

The [retry store](retry.ts) saves the expected head, signed return and tracker in IndexedDB under AES-GCM. Its scope binds the election, handle and credential. An atomic insert prevents two tabs from replacing an outstanding return. Only verified recording triggers conditional deletion. Encryption does not protect against a compromised page while the file is open, storage rollback or deletion. A permanently stale submission needs a separate reconciliation procedure. Never silently reseal a vote after an uncertain response.
