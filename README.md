# SafeVote

**SafeVote's goal is to replace mail-in voting with a remote digital voting system.** A voter must be able to cast a secret ballot from home and verify it without visiting a polling place or returning paper. The system must be secure and easy to use, including for voters who need assistive technology or help recovering access.

We use Lean 4 so auditors can inspect the counting and verification rules and machine-check proofs about the code that runs. A shared interface lets Swift, Kotlin, Rust, TypeScript and Python clients use the same verifier while offering interfaces suited to their users. [Client integration](docs/clients.md)

**Start with the [voter experience](docs/screenshots/voter.png), [phone layout](docs/screenshots/voter-mobile.png) or [organizer workspace](docs/screenshots/roster.png).** A voter opens a trusted notice, makes choices locally and saves a receipt. The receipt confirms that a return was accepted. After voting closes, the voter can check whether it counted or a later ballot replaced it.

**Run a remote election rehearsal.** The [remote ballot box](docs/remote-box.md) accepts encrypted returns from multiple voters on one shared ballot style. A voter can mark, review, check and discard a draft, cast, retry, replace and verify a saved receipt from home. Lean and a separate browser verifier independently recompute the effective ballots and check two-of-three guardian decryption. The public record makes revisions under a single election key linkable. Use synthetic votes only.

**Create your own practice election.** With Lean and recent Node installed, run the commands below from the repository root, then open [the organizer workspace](http://localhost:9090/). Create a passkey account, write the ballot and invite fictional voters. The [walkthrough](docs/organizer.md) covers voter registration, key backup, locking the list and starting a separate ballot service.

```sh
make build hosted-install
node remote/organizer/start.mjs
```

**Review the hosted design.** The [AWS and PostgreSQL architecture](docs/hosting.md) separates login, ballot intake, signing, archive and public verification. [Login.gov sandbox checks](docs/login-gov.md) run offline. The [technical readiness brief](docs/technical-readiness.md) gives election teams a test agenda and lists what still blocks binding use. No cloud deployment or blockchain is needed to run the local exercises.

**Check a finished election offline.** Open the [browser verifier](remote/index.html) locally. Paste the [example fingerprint](examples/box-1/fingerprint.txt) and select the [record](examples/box-1/record.ndjson) and [receipt](examples/box-1/superseded.json). Expect two voters, three accepted returns and a superseded receipt. Try the [replacement receipt](examples/box-1/counted.json) to see it counted. For a new election, follow the [operator walkthrough](docs/remote-box.md#run-a-complete-rehearsal).

**Try the one-phone practice election.** Open the [voting desk](ui/web/index.html) in a modern browser. Choose a fictional vote, review and cast it, then check its signed receipt. You can replace the ballot and close the practice election to verify the final count. Everything runs locally. Swift and Kotlin hosts package the same accessible interface. [Platform build instructions](ui/README.md)

**Earlier private-audit profile.** The remote binary profile checks encrypted ballots, intake receipts, witnessed history, private replacement and an aggregate decryption proof. The public trusts three of four independent auditors for filtering. The practice desk simulates those roles on one device. The independent ElectionGuard 2.1 context check, plaintext reference tally and Helios arithmetic check remain available. [Profile](docs/remote-profile.md) · [Proofs and trust assumptions](docs/assurance.md)

Conventional mail-in voting is the security baseline for this work. Voters should be able to check that their ballot was recorded as cast, and anyone should be able to verify the tally while individual choices remain secret. [Remote protocol decision and voter journey](docs/remote-design.md)

## Run it

Install the [Lean toolchain manager](https://lean-lang.org/install/). The repository pins Lean 4.36.0 and includes the MIT-licensed Lean SHA-256 source it builds. Once the toolchain is installed, the first build and the verifier run offline. [Source provenance](third_party/README.md#sha-256-used-by-the-executable)

```sh
make demo
PIN=$(cat examples/box-1/fingerprint.txt)
.lake/build/bin/safevote recount "$PIN" < examples/box-1/record.ndjson
make test
.lake/build/bin/safevote < examples/eg-context.json
.lake/build/bin/safevote < examples/remote-v1/remote-receipt.json
.lake/build/bin/safevote < examples/remote-v1/remote-result.json
make ui-test
```

The plaintext demo has two cast records and one challenged record. Ash receives one vote for mayor. South and West receive two and one votes for council. The blank mayor response contributes to turnout. The challenged record contributes to the challenged count alone. [Input](examples/tally.json) · [Expected output](examples/tally.expected.json)

`make test` builds the executable and native library, replays project declarations in Lean's kernel, verifies the reference archive and runs the integration tests. It needs a POSIX host, a C compiler, make, Python 3, OpenSSL 3 and Node with built-in SQLite and Web Crypto. The remote tests ran under Node 26.12.1. With no arguments, the command-line tool reads one request through end-of-file and writes one JSON response to standard output.

## Repository guide

Start with the [master plan](MASTER_PLAN.md) for the current milestone and its acceptance tests, and the [Belenios and ElectionGuard review](docs/protocol-review.md) for the protocol and license decisions behind it.

| Path | Contents |
| --- | --- |
| [SafeVote/Core.lean](SafeVote/Core.lean) | Contest and ballot validation, proof-carrying batches, approval tally |
| [SafeVote/Proofs.lean](SafeVote/Proofs.lean) | Acceptance, accounting, cast and challenge semantics, tally bounds and order independence |
| [SafeVote/Helios.lean](SafeVote/Helios.lean) | Fixed-group public product check and its arithmetic proofs |
| [ElectionGuard context](SafeVote/ElectionGuard/Context.lean) | Parameter and manifest checks, HMAC refinement and acceptance theorem |
| [Remote replacement model](SafeVote/Remote.lean) | Last-authorized-ballot rule and proofs about the effective set |
| [Public remote recount](SafeVote/Box/) | Lean checks for the election, each signed envelope and revision, the witnessed close, threshold proofs and exact totals |
| [Registration and administration](docs/organizer.md) | Better Auth, optional Google sign-in, account-bound invitations, passkey-protected local voting keys and the frozen public package |
| [Hosted service](deploy/) | PostgreSQL reservations and replay protection, AWS KMS and S3 adapters, recovery and verified release |
| [Remote voting service and browser](remote/) | One-phone client, operator ceremonies, durable intake, CLI and separate web recount |
| [Remote ballot verifier](SafeVote/Profile/) | Encrypted ballots, signed admissions, witnessed history, private replacement audit and public decryption |
| [One-phone voting desk](ui/README.md) | Swift, Kotlin and web interfaces for casting, saving receipts and checking a closed election |
| [Wire contract](docs/wire.md) | Input grammar, limits, errors and output semantics |
| [Client integration](docs/clients.md) | C ABI, Swift, Kotlin/JNI, Rust, TypeScript and Python |
| [Assurance and election scope](docs/assurance.md) | Proof coverage, trusted inputs, election rules and remaining verification work |
| [Reference library](references/README.md) | Helios papers, related protocols, public-election guidance and the two requested articles |
| [Upstream snapshot](third_party/README.md) | Pinned Helios source, license, architecture and test fixtures |
