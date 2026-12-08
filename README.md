# SafeVote

**SafeVote's goal is to replace mail-in voting with a remote digital voting system.** A voter must be able to cast a secret ballot from home and verify it without visiting a polling place or returning paper. The system must be secure and easy to use, including for voters who need assistive technology or help recovering access.

We use Lean 4 so auditors can inspect the counting and verification rules and machine-check proofs about the code that runs. A shared interface lets Swift, Kotlin, Rust, TypeScript and Python clients use the same verifier while offering interfaces suited to their users. [Client integration](docs/clients.md)

**Try the one-phone practice election.** Open the [voting desk](ui/web/index.html) in a modern browser. Choose a fictional vote, review and cast it, then check its signed receipt. You can replace the ballot and close the practice election to verify the final count. Everything runs locally. Swift and Kotlin hosts package the same accessible interface. [Platform build instructions](ui/README.md)

**Available in Lean.** The remote binary profile checks encrypted ballots, intake receipts, witnessed history, private replacement and an aggregate decryption proof. The public trusts three of four independent auditors for filtering. The practice desk simulates those roles on one device. The independent ElectionGuard 2.1 context check, plaintext reference tally and Helios arithmetic check remain available. [Profile](docs/remote-profile.md) · [Proofs and trust assumptions](docs/assurance.md)

Conventional mail-in voting is the security baseline for this work. Voters should be able to check that their ballot was recorded as cast, and anyone should be able to verify the tally while individual choices remain secret. [Remote protocol decision and voter journey](docs/remote-design.md)

## Run it

Install the [Lean toolchain manager](https://lean-lang.org/install/). The repository pins Lean 4.36.0 and includes the MIT-licensed Lean SHA-256 source it builds. Once the toolchain is installed, the first build and the verifier run offline. [Source provenance](third_party/README.md#sha-256-used-by-the-executable)

```sh
make demo
make test
.lake/build/bin/safevote < examples/eg-context.json
.lake/build/bin/safevote < examples/remote-v1/remote-receipt.json
.lake/build/bin/safevote < examples/remote-v1/remote-result.json
make ui-test
```

The example has two cast records and one challenged record. Ash receives one vote for mayor. South and West receive two and one votes for council. The blank mayor response contributes to turnout. The challenged record contributes to the challenged count alone. [Input](examples/tally.json) · [Expected output](examples/tally.expected.json)

`make test` builds the executable and native library, replays project declarations in Lean's kernel, verifies the reference archive and runs the integration tests. It needs a POSIX host, a C compiler, make, Python 3 and OpenSSL 3. The command-line tool reads one request through end-of-file and writes one JSON response to standard output.

## Repository guide

Start with the [master plan](MASTER_PLAN.md) for the current milestone and its acceptance tests, and the [Belenios and ElectionGuard review](docs/protocol-review.md) for the protocol and license decisions behind it.

| Path | Contents |
| --- | --- |
| [SafeVote/Core.lean](SafeVote/Core.lean) | Contest and ballot validation, proof-carrying batches, approval tally |
| [SafeVote/Proofs.lean](SafeVote/Proofs.lean) | Acceptance, accounting, cast and challenge semantics, tally bounds and order independence |
| [SafeVote/Helios.lean](SafeVote/Helios.lean) | Fixed-group public product check and its arithmetic proofs |
| [ElectionGuard context](SafeVote/ElectionGuard/Context.lean) | Parameter and manifest checks, HMAC refinement and acceptance theorem |
| [Remote replacement model](SafeVote/Remote.lean) | Last-authorized-ballot rule and proofs about the effective set |
| [Remote ballot verifier](SafeVote/Profile/) | Encrypted ballots, signed admissions, witnessed history, private replacement audit and public decryption |
| [One-phone voting desk](ui/README.md) | Swift, Kotlin and web interfaces for casting, saving receipts and checking a closed election |
| [Wire contract](docs/wire.md) | Input grammar, limits, errors and output semantics |
| [Client integration](docs/clients.md) | C ABI, Swift, Kotlin/JNI, Rust, TypeScript and Python |
| [Assurance and election scope](docs/assurance.md) | Proof coverage, trusted inputs, election rules and remaining verification work |
| [Reference library](references/README.md) | Helios papers, related protocols, public-election guidance and the two requested articles |
| [Upstream snapshot](third_party/README.md) | Pinned Helios source, license, architecture and test fixtures |
