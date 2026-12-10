![SafeVote. A private ballot from home. A count anyone can check.](docs/screenshots/safevote.svg)

<p align="center">
  <a href="docs/how-it-works.md"><strong>How it works, step by step</strong></a> ·
  <a href="#try-it-locally"><strong>Run a rehearsal</strong></a> ·
  <a href="#what-can-you-check"><strong>What you can check</strong></a> ·
  <a href="docs/assurance.md"><strong>Proofs and limits</strong></a> ·
  <a href="MASTER_PLAN.md"><strong>Master plan</strong></a>
</p>

**You voted. Was your vote counted?**

**SafeVote is an open-source voting prototype.** Imagine your library is considering opening on Sundays. You vote Yes, then change your mind and vote No. How can you tell that both ballots arrived and only your second vote counted?

https://github.com/user-attachments/assets/dd598447-97bb-4034-9284-2815b684b33f

*The film shows the intended phone experience.*

Your browser encrypts your answer and a voting device signs the encrypted ballot. The voting service checks the signature and adds the ballot to the election record. Once your browser checks that the record includes your ballot, you can save a receipt with a tracker for that ballot. If you replace your ballot, you get a second receipt.

When voting closes, open the signed election record in the offline checker and check each receipt in turn. Both ballots appear in the record. Only the second contributes to the count. Anyone with the record, definition pin and election code can check the count independently.

> [!IMPORTANT]
> **Use fictional voters and choices only.** The rehearsal uses public test secrets, so anyone can decrypt its ballots. One computer controls the voting service and the temporary signing devices. SafeVote is research software and has no approval for binding elections. See [technical readiness and open risks](docs/technical-readiness.md).

## Try it locally

The guided rehearsal runs on macOS or Linux without an account, cloud credentials or a database server. Install [Elan for Lean](https://lean-lang.org/install/) and [Node.js](https://nodejs.org/) 24.12 or newer with npm. You’ll also need Make and a C compiler. From a fresh checkout, run

```sh
make dev
```

The first run builds the native Lean verifier and two Format 2 WebAssembly modules, then bundles the browser app. Each voter key stays in a separate local process. See the [developer guide](docs/development.md) for build prerequisites.

1. Open the full private link printed by the terminal and choose **Start rehearsal**.
2. Vote **Yes**, then replace your ballot with **No**. Save both receipts.
3. Select **Close and verify**. You should see one counted vote. The verifier also checks a copy of the result with one byte changed and rejects it.

[![The running developer rehearsal shows a superseded receipt, a counted replacement and the rejected change.](docs/screenshots/dev-result.png)](docs/screenshots/dev-result.png)

Download any files you want to keep before pressing **Ctrl-C**. Stopping the service removes the temporary election.

**Prefer the command line?** Run `make verify` with Lean and Node installed. Native Lean replays a [signed Format 2 example](examples/sv2/rehearsal/) offline. The library measure gets zero Yes votes and one No vote. To check your own run, download the original record and use the command shown on the results screen.

## What can you check?

**Recorded** means the verifier found your ballot in the election record. **Counted** means it contributed to the final tally. [Try the two-receipt example](docs/how-it-works.md#6-check-your-own-receipt-offline) to see both outcomes in the [sample election](examples/sv2/rehearsal/).

| Question | Evidence you can inspect |
| --- | --- |
| **Who may vote?** | The [organizer](docs/organizer.md#voter-lists-and-invitations) approves three fictional registrations and their ballot styles. |
| **What leaves my browser?** | The [voter site](ui/format2-voter/README.md) sends a signed, encrypted ballot. Your assignment file, assignment code, retry key and plaintext answer stay out of the requests to the voting service. |
| **What if I lose the connection?** | In the [hosted poll](docs/organizer.md#run-a-complete-format-2-test-election), the browser saves the signed return before submitting it. At the same address in the same browser profile, reenter the assignment code, reopen the original file and choose **Retry the same ballot**. The [retry store](ui/format2-voter/retry.ts) preserves the original signed bytes. Clearing site data can prevent recovery. |
| **Which ballot counts?** | The [offline checker](ui/receipt/README.md) matches the tracker and revision on your receipt against the signed record. In the [two-account poll](docs/organizer.md#run-a-complete-format-2-test-election), replacing the primary voter’s key excludes the original ballot. |
| **Could someone change a total?** | [Lean checks the tally](SafeVote/Format2/Tally.lean) against the verified ballots. Try the changed record in `make dev`. The [browser tests](tests/record-fresh.ts) also check a signed but incorrect total. |

### Set up a Format 2 election

For a hands-on poll, start with [`make run-election`](docs/organizer.md#run-a-complete-format-2-test-election). Two passkey accounts divide the work. The registrar approves the question and voter list and can replace a voting key. The operator closes the poll and downloads the count.

To practice just the setup with one account, use [`make review-election`](docs/organizer.md#create-a-format-2-test-election). Each command starts a fresh election. In either exercise, enter a question, assign ballot styles and compare the dashboard’s three codes with the terminal before approving. Both displays run on the same computer.

<p align="center">
  <a href="docs/screenshots/organizer.png"><img src="docs/screenshots/organizer.png" width="48%" alt="Format 2 organizer with a library proposal and three fictional voter assignments"></a>
  <a href="docs/screenshots/roster.png"><img src="docs/screenshots/roster.png" width="48%" alt="Review the voter list, ballot styles and election codes before approval"></a>
</p>

### From marking a ballot to saving a receipt

In the full poll, paste the 64 lowercase hexadecimal digits from the trusted terminal into **Assignment code (SHA-256)** on the voter site. Select **Open assignment file** and choose the matching private file. Choose **Yes**, **No** or **Leave blank**, then select **Review answer**. The example below shows a vote against opening the library on Sundays.

<p align="center">
  <a href="docs/screenshots/voter-ballot.png"><img src="docs/screenshots/voter-ballot.png" width="31%" alt="Library ballot with Yes, No and Leave blank options, none selected"></a>
  <a href="docs/screenshots/voter-review.png"><img src="docs/screenshots/voter-review.png" width="31%" alt="Reviewing No on Sunday opening, with options to change the answer or seal the ballot for signing"></a>
  <a href="docs/screenshots/voter-recorded.png"><img src="docs/screenshots/voter-recorded.png" width="31%" alt="Ballot recorded, with a sample tracker and a Save receipt button"></a>
</p>

Choose **Seal ballot for signing** and download the request. Keep the voter page visible while signing so the browser retains your draft. Compare its full digest with the one in the terminal before signing. Import the signature file to submit the ballot. When **Ballot recorded** appears, select **Save receipt** and keep the file private.

After the election closes, open the [offline checker](ui/receipt/README.md). Enter the definition pin and election code you saved at setup, then select the receipt and final signed record. You can also [practice marking a ballot offline](ui/draft/README.md).

### Where trust remains

**Eligibility and devices.** The issuer must identify eligible voters and deliver the right assignment to each one. Voters need a trustworthy device and an independent way to authenticate the assignment, definition pin and election code. Real-world eligibility checks, independent operation and secure recovery of lost keys remain open problems.

**Privacy.** Public identifiers and revisions can reveal who participated or replaced a ballot. Even a correct total can reveal the choice of a lone voter. [Private replacement](docs/private-replacement.md) and resistance to coercion remain research questions.

The [assurance notes](docs/assurance.md) distinguish machine-checked proofs from behavior covered by tests and assumptions about the people and devices involved.

## Build with SafeVote

You can inspect the voting and verification code, including the Lean 4 proofs of [what an accepted record tells you about the count](docs/assurance.md). The Lean kernel rechecks these proofs in CI.

SafeVote’s own code uses the [MIT license](LICENSE). [Third-party components](third_party/README.md) retain their own licenses.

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
| Check changes | `make check` runs the format check, type-aware lint and strict types. `make test` replays Lean proofs and adversarial tests. `make wasm-practice-test` checks offline practice in Chromium and WebKit. `make ui-test` checks Format 2 voter sessions, transport, translations and browser asset integrity. See [contributor setup](docs/development.md) for prerequisites and browser tests, and [CONTRIBUTING](CONTRIBUTING.md) for the standard a change must meet. |
| Run Lean in the browser | `make dev` uses [Lean WebAssembly](wasm/README.md) for ballot preparation and recounting. `make poll-test` exercises the Format 2 election in Chromium. `make wasm-test` checks the rehearsal and offline receipt checker in Chromium and WebKit and runs the historical Format 1 checks with both portable and HACL* Wasm. |
| Measure a Format 2 recount | [`make benchmark`](docs/benchmark.md) times browser verification of four synthetic ballots and checks the result against native Lean. |
| Work on the explainer film | `make video-preview` plays it and redraws as you edit. `make video` renders it. [Storyboard, shots and sound](video/README.md) |
| Evaluate hosting | [AWS and PostgreSQL design](docs/hosting.md) · [Format 2 writer handoff](docs/hosting.md#format-2-writer-handoff) · [Login.gov sandbox boundary](docs/login-gov.md) |

The [pure Lean core](SafeVote/) has no network, cloud or ledger dependencies. The default verifier implements the [Format 2 integer profile](docs/spec/README.md). `make build` adds diagnostics and a signature test driver. `make reference-test` builds the historical readers for regression tests. The [ElectionGuard context check](SafeVote/ElectionGuard/Context.lean) is a separate interoperability test. The [private cross-channel model](docs/reconciliation.md) checks competing returns and credential rotation separately from the public count.

### Research library

Read [how it works](docs/how-it-works.md), [what SafeVote does about the weaknesses of a mailed ballot](docs/mail-in.md), the [design rationale](docs/remote-design.md), [peer comparison](docs/protocol-review.md), [publication options](docs/publication-evidence.md) and [paper catalog](references/README.md). The [archived Helios source](third_party/README.md) is kept byte-for-byte for comparison. SafeVote builds and runs independently of that archive.

## Security, contributing and license

- **Security.** Report a vulnerability privately. See [SECURITY.md](SECURITY.md).
- **Contributing.** Changes must pass `make check` and the tests for the area they touch. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License.** [MIT](LICENSE). The archived Helios source and the vendored components keep their own licenses. See the [third-party notices](third_party/README.md).
