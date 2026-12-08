# SafeVote

SafeVote is an offline Lean 4 voting kernel. It answers two questions independently. What are the approval totals for a validated batch of cast and challenged records? Does an encrypted aggregate for one Helios selection equal the product of its input ciphertexts?

**This is a research foundation.** The tally command reads plaintext selections and is suitable for synthetic records and controlled recount experiments. A public election would also need evidence of voter intent, eligibility, ballot secrecy, custody of the complete record set, and independent verification of decryption. The [assurance notes](docs/assurance.md) map those obligations to the current code and the US and European references.

**Mail-in voting is the security benchmark for SafeVote’s planned online channel.** If a ballot is intercepted, can the voter learn it never arrived in time to cast a replacement? If someone submits a ballot in the voter’s name, what prevents it from being counted? Weigh risks in both channels by their likelihood, how many voters they could affect, and what remedy is available. Supervised in-person voting has its own evaluation. [Remote voting benchmark and acceptance criteria](MASTER_PLAN.md#remote-internet-casting)

## Run it

Install the [Lean toolchain manager](https://lean-lang.org/install/). The repository pins Lean 4.36.0 and has no third-party Lake dependencies. The first toolchain download requires connectivity. Building, tallying and running the tests then work offline.

```sh
make demo
make test
```

The example has two cast records and one challenged record. Ash receives one vote for mayor. South and West receive two and one votes for council. The blank mayor response contributes to turnout. The challenged record contributes to the challenged count alone. [Input](examples/tally.json) · [Expected output](examples/tally.expected.json)

`make test` builds the executable and native library, replays project declarations in Lean's kernel, verifies the reference archive and runs the integration tests. It needs a POSIX host, a C compiler, make and Python 3. The command-line tool reads one request through end-of-file and writes one JSON response to standard output.

## Repository guide

Start with the [master plan](MASTER_PLAN.md) for the current milestone and its acceptance tests, and the [Belenios and ElectionGuard review](docs/protocol-review.md) for the protocol and license decisions behind it.

| Path | Contents |
| --- | --- |
| [SafeVote/Core.lean](SafeVote/Core.lean) | Contest and ballot validation, proof-carrying batches, approval tally |
| [SafeVote/Proofs.lean](SafeVote/Proofs.lean) | Acceptance, accounting, cast and challenge semantics, tally bounds and order independence |
| [SafeVote/Helios.lean](SafeVote/Helios.lean) | Fixed-group public product check and its arithmetic proofs |
| [Wire contract](docs/wire.md) | Input grammar, limits, errors and output semantics |
| [Client integration](docs/clients.md) | C ABI, Swift, Kotlin/JNI, Rust, TypeScript and Python |
| [Assurance and election scope](docs/assurance.md) | Proof coverage, trusted inputs, election rules and remaining verification work |
| [Reference library](references/README.md) | Helios papers, related protocols, public-election guidance and the two requested articles |
| [Upstream snapshot](third_party/README.md) | Pinned Helios source, license, architecture and test fixtures |
