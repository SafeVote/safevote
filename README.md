![SafeVote. A private ballot from home. A count anyone can check.](docs/screenshots/safevote.svg)

<p align="center">
  <a href="docs/how-it-works.md"><strong>How it works, step by step</strong></a> ·
  <a href="#try-it-locally"><strong>Run a rehearsal</strong></a> ·
  <a href="#what-can-you-check"><strong>What you can check</strong></a> ·
  <a href="docs/assurance.md"><strong>Proofs and limits</strong></a> ·
  <a href="MASTER_PLAN.md"><strong>Master plan</strong></a>
</p>

**You voted. Was your vote counted?**

**SafeVote is secure, verifiable, open-source voting from your own phone**, built so that you can answer that yourself.

https://github.com/user-attachments/assets/dd598447-97bb-4034-9284-2815b684b33f

- **Secure.** The server never sees how you voted. Your ballot is encrypted on your phone before it is sent, and no single person holds the key to the count.
- **Verifiable.** You don’t have to trust anyone to count honestly. Your receipt shows that the service accepted your ballot. Check it against the election record to see whether it counted, was replaced, or needs investigation. Anyone can recount the election.
- **Mathematically proven.** Lean 4 proves [what an accepted record tells you about the count](docs/assurance.md). The kernel rechecks those proofs in CI.
- **Open source.** You can inspect the voting and verification code. SafeVote’s own code uses the [MIT license](LICENSE). [Third-party components](third_party/README.md) retain their own licenses.

**[See how it works, step by step](docs/how-it-works.md)**

> [!IMPORTANT]
> **Research software for synthetic elections.** Use fictional voters and choices. SafeVote is under development and has no approval for binding elections. [Technical readiness and open risks](docs/technical-readiness.md)

## Try it locally

Install [Elan for Lean](https://lean-lang.org/install/) and [Node.js](https://nodejs.org/) 24.12 or newer with npm. Use macOS or Linux with Make and a C compiler. From a fresh checkout, run

```sh
make dev
```

Open the full private link printed by the terminal. Choose **Start rehearsal**, cast a ballot, replace it and select **Close and verify**. Try voting Yes and then No. You should see two receipts, one counted vote and a rejected copy of the result in which the total changed.

The first run builds the pinned Lean toolchain’s executable and installs the locked web dependencies. No account, cloud credentials, database server or real voter data are needed. All roles run on this computer with a simulated clock. **Ctrl-C** stops the service and removes the temporary election. Download the examples you want to keep first.

[![The running developer rehearsal shows a superseded receipt, a counted replacement and the rejected change.](docs/screenshots/dev-result.png)](docs/screenshots/dev-result.png)

**Prefer the command line?** Run `make verify` with the Lean toolchain installed. It checks [the same public record](examples/box-1/record.ndjson) twice with two different sample receipts. Expect `superseded` then `counted`, with three accepted returns and two voters in both reports. This runs offline once Lean is installed. To investigate a missing return or compare two archives, [check a disputed receipt offline](docs/disputes.md).

## What can you check?

| Question | Evidence you can inspect |
| --- | --- |
| **Who may vote?** | In the signed workflow, a registrar approves the eligible group for a district and style. Each participant proves control of a voting key. A separate reviewer signs the exact package before the list is locked. [Registration and review](docs/organizer.md#signed-roster-rehearsal) |
| **What leaves my phone?** | Your device encrypts the choices and proves that each contest has one valid selection, including the blank option. Open and discard a draft to check it. Casting uses a fresh preparation after a challenge. [Voter client](remote/client.tsx) |
| **What happens if the connection drops?** | The device saves the signed encrypted return before sending it. A retry requests the same receipt. Hosted intake waits for independent archive confirmation before releasing a receipt. [Interruption and recovery tests](docs/recovery.md) |
| **Which ballot counts?** | The verifier checks the voter signature, registration and consecutive revisions. For each key, the last accepted revision contributes to the total. [Lean recount and proofs](SafeVote/Box/Recount.lean) |
| **Could someone change a total?** | Three of four witnesses sign the closing record. Two of three guardians provide verifiable shares for the encrypted aggregate. Both checkers recompute that aggregate and reject a changed total, even a valid decryption of the wrong set of ballots. [Adversarial tests](tests/test_box.ts) |

### From marking a ballot to checking the result

The fictional voter below first reviews a ballot for River Chen and Yes. They later replace it with Alex Taylor and No. The last screen shows the result after the replacement. In this one-voter example, the aggregate itself reveals the choice.

<p align="center">
  <a href="docs/screenshots/voter-mobile.png"><img src="docs/screenshots/voter-mobile.png" width="31%" alt="Find your ballot from the link in your election notice, and read how your vote is protected, on a phone"></a>
  <a href="docs/screenshots/review.png"><img src="docs/screenshots/review.png" width="31%" alt="Review local selections and edit an individual contest"></a>
  <a href="docs/screenshots/counted.png"><img src="docs/screenshots/counted.png" width="31%" alt="Verify a counted receipt and see the final totals"></a>
</p>

[Desktop voter site](docs/screenshots/voter.png) · [Organizer workspace](docs/screenshots/organizer.png) · [Voter list and ballot preview](docs/screenshots/roster.png) · [Offline practice desk](ui/README.md)

### Where trust remains

A voter needs an authentic election code and a trustworthy device. An issuer can misidentify an eligible person. Two guardians working together could decrypt individual ballots. Public keys, timing and revisions can reveal participation and replacements. Independent operation, [private replacement](docs/private-replacement.md), coercion resistance and secure recovery of lost keys remain open work. The [assurance notes](docs/assurance.md) separate machine-checked statements from tested behavior and assumptions.

## Build with SafeVote

| Goal | Start here |
| --- | --- |
| Diagnose a first build | `make doctor` and `make help` |
| Run the passkey organizer | `make organizer` and the [full voter journey](docs/organizer.md). The workspace persists in the ignored `organizer-data/` directory. |
| Verify a file with no service | `make web`, then open `build/web/remote/offline.html`. Use the sample [election code](examples/box-1/fingerprint.txt), [record](examples/box-1/record.ndjson) and [receipt](examples/box-1/counted.json). Obtain a real election code independently. |
| Compare two signed records | `make wasm-compare comparison-examples` builds an [offline Format 2 verifier](ui/compare/README.md) and synthetic elections. Try two copies with identical totals but different signed decisions. |
| Work on the web interfaces | [SolidJS, Tailwind and shadcn-solid](ui/components/README.md) · [Voter](remote/client.tsx) · [Organizer](remote/organizer/organizer.tsx) · [Practice desk](ui/web/desk.tsx) |
| Integrate a client | [Swift, Kotlin/JNI, Rust, TypeScript and Python](docs/clients.md) · [Swift and Android hosts](ui/README.md) |
| Check changes | `make check` runs the format check, type-aware lint and strict types. `make test` replays Lean proofs and adversarial tests. `make ui-test` compares verifier results. See [contributor setup](docs/development.md) for prerequisites and browser tests, and [CONTRIBUTING](CONTRIBUTING.md) for the standard a change must meet. |
| Run Lean in the browser | Try `make wasm-recount-dev` for the public count or `make wasm-dev` for [both counting and ballot preparation](wasm/README.md). `make wasm-profile` shows where it spends time on a public example. [Proof coverage and measurements](docs/shared-core.md) |
| Measure a real encrypted workload | `make benchmark` runs four synthetic voters and two replacements. [Measured phases and limits](docs/benchmark.md) |
| Work on the explainer film | `make video-preview` plays it and redraws as you edit. `make video` renders it. [Storyboard, shots and sound](video/README.md) |
| Evaluate hosting | [AWS and PostgreSQL design](docs/hosting.md) · [Controlled writer handoff](docs/recovery.md) · [Login.gov sandbox boundary](docs/login-gov.md) |

The [pure Lean core](SafeVote/) has no network, cloud or ledger dependencies. The public format is [SafeVote’s own protocol](docs/box-wire.md). Its [ElectionGuard context check](SafeVote/ElectionGuard/Context.lean) is a separate interoperability test. The [private cross-channel model](docs/reconciliation.md) checks competing returns and credential rotation separately from the public count.

### Research library

Read [how it works](docs/how-it-works.md), [what SafeVote does about the weaknesses of a mailed ballot](docs/mail-in.md), the [design rationale](docs/remote-design.md), [peer comparison](docs/protocol-review.md), [publication options](docs/publication-evidence.md) and [paper catalog](references/README.md). The [archived Helios source](third_party/README.md) is kept byte-for-byte for comparison. SafeVote builds and runs independently of that archive.

## Security, contributing and license

- **Security.** Report a vulnerability privately. See [SECURITY.md](SECURITY.md).
- **Contributing.** Changes must pass `make check` and the tests for the area they touch. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License.** [MIT](LICENSE). The archived Helios source and the vendored components keep their own licenses. See the [third-party notices](third_party/README.md).
