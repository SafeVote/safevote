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
- **Verifiable.** You don’t have to trust anyone to count honestly. Check your receipt against the signed election record to see whether your ballot was recorded and whether it counted. Anyone can recount the election.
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

Open the full private link printed by the terminal. Choose **Start rehearsal**, cast a ballot, replace it and select **Close and verify**. Try voting Yes and then No. You should see two receipts, one counted vote and a rejected copy of the result with one byte changed.

The first run builds the native Lean verifier and two format 2 WebAssembly modules, then bundles the browser app. See the [developer guide](docs/development.md) for build prerequisites. No account, cloud credentials, database server or real voter data are needed. Each voter key stays in a separate local process. This computer still controls the whole rehearsal. The test guardian secrets are public, so use fictional choices only. **Ctrl-C** stops the service and removes the temporary election. Download the examples you want to keep first.

[![The running developer rehearsal shows a superseded receipt, a counted replacement and the rejected change.](docs/screenshots/dev-result.png)](docs/screenshots/dev-result.png)

**Prefer the command line?** Run `make verify` with Lean and Node installed. Native Lean replays a [signed format 2 example](examples/sv2/rehearsal/) offline. The first receipt matches a superseded ballot. The replacement counts, giving the library measure zero Yes votes and one No vote. For your own run, download the original record and use the command shown on the results screen.

## What can you check?

In the [Format 2 rehearsal](examples/sv2/rehearsal/), the receipt saves a tracker and revision. The [offline checker](ui/receipt/README.md) matches both against the signed record using the definition pin and election code you saved at setup.

The table and screenshots below describe the older [Format 1 hosted workflow](docs/remote-box.md).

| Question | Evidence you can inspect |
| --- | --- |
| **Who may vote?** | The legacy [registrar tests](tests/test_control.ts) check signed rosters and reviewer approval. The current [Format 2 organizer](docs/organizer.md#voter-lists-and-invitations) uses three synthetic registrations. Binding them to real voters remains open. |
| **What leaves my phone?** | Your device encrypts the choices and proves that each contest has one valid selection, including the blank option. Open and discard a draft to check it. Casting uses a fresh preparation after a challenge. [Voter client](remote/client.tsx) |
| **What happens if the connection drops?** | The device saves the signed encrypted return before sending it. A retry requests the same receipt. Hosted intake waits for independent archive confirmation before releasing a receipt. [Interruption and recovery tests](docs/recovery.md) |
| **Which ballot counts?** | The verifier checks the voter signature, registration and consecutive revisions. For each key, the last accepted revision contributes to the total. [Lean recount and proofs](SafeVote/Box/Recount.lean) |
| **Could someone change a total?** | Three of four witnesses sign the closing record. Two of three guardians provide verifiable shares for the encrypted aggregate. The native and browser builds of Lean recompute that aggregate and reject a changed total, even a valid decryption of the wrong set of ballots. [Adversarial tests](tests/test_box.ts) |

### From marking a ballot to checking the result

The fictional voter below first reviews a ballot for River Chen and Yes. They later replace it with Alex Taylor and No. The last screen shows the result after the replacement. In this one-voter example, the aggregate itself reveals the choice.

<p align="center">
  <a href="docs/screenshots/voter-mobile.png"><img src="docs/screenshots/voter-mobile.png" width="31%" alt="Find your ballot from the link in your election notice, and read how your vote is protected, on a phone"></a>
  <a href="docs/screenshots/review.png"><img src="docs/screenshots/review.png" width="31%" alt="Review local selections and edit an individual contest"></a>
  <a href="docs/screenshots/counted.png"><img src="docs/screenshots/counted.png" width="31%" alt="Verify a counted receipt and see the final totals"></a>
</p>

[Legacy desktop voter](docs/screenshots/voter.png) · [Offline Format 2 practice ballot](ui/draft/README.md)

### Set up a Format 2 election

With [`make review-election`](docs/organizer.md#create-a-format-2-test-election), sign in with a passkey, enter a question and assign ballot styles. Before you approve the election, compare the dashboard’s three codes with the terminal. The local rehearsal runs both on one computer.

<p align="center">
  <a href="docs/screenshots/organizer.png"><img src="docs/screenshots/organizer.png" width="48%" alt="Format 2 organizer with a library proposal and three fictional voter assignments"></a>
  <a href="docs/screenshots/roster.png"><img src="docs/screenshots/roster.png" width="48%" alt="Review the voter list, ballot styles and election codes before approval"></a>
</p>

### Where trust remains

A voter needs an authentic election code and a trustworthy device. An issuer can misidentify an eligible person. Two guardians working together could decrypt individual ballots. Public keys, timing and revisions can reveal participation and replacements. Independent operation, [private replacement](docs/private-replacement.md), coercion resistance and secure recovery of lost keys remain open work. The [assurance notes](docs/assurance.md) separate machine-checked statements from tested behavior and assumptions.

## Build with SafeVote

| Goal | Start here |
| --- | --- |
| Diagnose a first build | `make doctor` and `make help` |
| Run a complete Format 2 test election | [`make run-election`](docs/organizer.md#run-a-complete-format-2-test-election) takes two passkey accounts from setup through voting, key replacement, counting and offline receipt checks. Local SQLite and temporary test keys. |
| Create a Format 2 election | [`make review-election`](docs/organizer.md#create-a-format-2-test-election) lets you write a question, approve three fictional voter assignments with a passkey session and verify the opening record. |
| Run the poll with PostgreSQL | Follow the [database setup](docs/organizer.md#run-the-poll-with-postgresql) or use the [disposable Linux Compose stack](deploy/container/README.md). |
| Check a receipt offline | Run `make receipt`, then open `build/web/remote/offline.html` from disk. Enter the definition pin and election code, then select a receipt and the signed record. [Try both sample receipts](ui/receipt/README.md) or use downloads from `make dev`. |
| Compare two signed records | `make wasm-compare comparison-examples` builds an [offline Format 2 verifier](ui/compare/README.md) and synthetic elections. Try two copies with identical totals but different signed decisions. |
| Work on the web interfaces | `make web` builds the Format 2 [voter](ui/format2-voter/app.tsx), [organizer](remote/organizer/organizer.tsx), [rehearsal](scripts/dev/app.tsx) and [offline checker](ui/receipt/README.md) with [SolidJS, Tailwind and shadcn-solid](ui/components/README.md). |
| Integrate a client | [Swift, Kotlin/JNI, Rust, TypeScript and Python](docs/clients.md) · [Swift and Android hosts](ui/README.md) |
| Check changes | `make check` runs the format check, type-aware lint and strict types. `make test` replays Lean proofs and adversarial tests. `make wasm-practice-test` checks offline practice in Chromium and WebKit. `make ui-test` checks the legacy voter and asset integrity. See [contributor setup](docs/development.md) for prerequisites and browser tests, and [CONTRIBUTING](CONTRIBUTING.md) for the standard a change must meet. |
| Run Lean in the browser | `make dev` uses [Lean WebAssembly](wasm/README.md) for ballot preparation and recounting. `make poll-test` exercises the Format 2 election in Chromium. `make wasm-test` checks the legacy voter. |
| Measure a Format 2 recount | [`make benchmark`](docs/benchmark.md) times browser verification of four synthetic ballots and checks the result against native Lean. |
| Work on the explainer film | `make video-preview` plays it and redraws as you edit. `make video` renders it. [Storyboard, shots and sound](video/README.md) |
| Evaluate hosting | [AWS and PostgreSQL design](docs/hosting.md) · [Controlled writer handoff](docs/recovery.md) · [Login.gov sandbox boundary](docs/login-gov.md) |

The [pure Lean core](SafeVote/) has no network, cloud or ledger dependencies. The default verifier implements the [Format 2 integer profile](docs/spec/README.md). The [ElectionGuard context check](SafeVote/ElectionGuard/Context.lean) is a separate interoperability test. The [private cross-channel model](docs/reconciliation.md) checks competing returns and credential rotation separately from the public count.

### Research library

Read [how it works](docs/how-it-works.md), [what SafeVote does about the weaknesses of a mailed ballot](docs/mail-in.md), the [design rationale](docs/remote-design.md), [peer comparison](docs/protocol-review.md), [publication options](docs/publication-evidence.md) and [paper catalog](references/README.md). The [archived Helios source](third_party/README.md) is kept byte-for-byte for comparison. SafeVote builds and runs independently of that archive.

## Security, contributing and license

- **Security.** Report a vulnerability privately. See [SECURITY.md](SECURITY.md).
- **Contributing.** Changes must pass `make check` and the tests for the area they touch. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License.** [MIT](LICENSE). The archived Helios source and the vendored components keep their own licenses. See the [third-party notices](third_party/README.md).
