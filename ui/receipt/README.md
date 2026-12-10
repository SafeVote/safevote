# Check a saved ballot offline

Run `make receipt`. Open `build/web/remote/offline.html` directly in Chromium or WebKit. The file contains the interface, fonts, public Lean verifier, worker and licenses. Copy it alone to another computer if needed. Confirm the file’s provenance before relying on it. Hashes inside the page detect a changed script under the original policy, but someone replacing the entire page could change the policy too.

1. Enter the definition pin and election code saved at setup. For the [sample](../../examples/sv2/rehearsal/), use the contents of `definition.txt` and `election.txt`. In independent use, obtain those values separately from the files being checked.
2. Choose one JSON receipt and the signed `.svt` record. Use `receipt-1.json` and `record.svt` for the sample.
3. Select **Check my receipt**. The original ballot appears in the verified record but did not count. Choose `receipt-2.json` and repeat. The replacement counted.

The checker supports synthetic SVT1 records up to 16 MiB and receipts up to 4 KiB. A receipt is a saved reference, not a proof on its own. The [session](session.ts) requires both pins to match before replay. The [host](host.tsx) reads files locally and runs [Lean](../../SafeVote/Format2/Disposition.lean) in a disposable worker. The session matches a unique tracker and its signed revision. The [view](view.tsx) reports a missing tracker separately from a recorded ballot that did not count. Neither outcome identifies the reason. This check does not establish whether the record is the latest one or who owns the receipt.

Run `make receipt-test` for the session tests and both browser engines. Run with `SV_A11Y=1` to include accessibility checks. Keep the private draft module, test generator, server and TypeScript protocol implementations outside this build.
