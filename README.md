![SafeVote. A private ballot from home. A count anyone can check.](docs/screenshots/safevote.svg)

<p align="center">
  <a href="docs/in-short.md"><strong>The idea in short</strong></a> ·
  <a href="docs/how-it-works.md"><strong>How it works, step by step</strong></a> ·
  <a href="#try-it-locally"><strong>Try the demo</strong></a> ·
  <a href="#what-can-you-check"><strong>What you can check</strong></a> ·
  <a href="docs/assurance.md"><strong>Proofs and limits</strong></a> ·
  <a href="MASTER_PLAN.md"><strong>Master plan</strong></a>
</p>

**You voted. Did it count?**

With a mail-in ballot, you can often track the envelope. **SafeVote lets you follow your vote all the way to the count.**

https://github.com/user-attachments/assets/4a9abbec-bef0-41ba-a20d-f261c5bd04a7

Vote from home and save your receipt. When the results come in, use its tracking code to see whether your ballot counted. Your choice stays off the receipt.

SafeVote is open source. Anyone can [recount the election](docs/how-it-works.md#6-check-your-own-receipt-offline) on their own computer, even offline.

## How it works

1. **Your ballot is sealed before it leaves your phone.** Your phone encrypts your choices, and you sign the sealed ballot with your own voting key. A ballot that is changed on the way fails the signature check.
2. **Every ballot proves that it is valid.** A proof travels with the ballot. Anyone can check that it holds at most one answer to each question, and the proof shows nothing about the answer.
3. **Ballots are counted without being opened.** The encryption lets sealed ballots be added together. The election's key holders, called guardians, open only the totals and prove that they opened them correctly.
4. **Anyone can recount the election.** Everything needed to recheck the count is in one signed public file: the rules, the sealed ballots and the proofs. Download it and recount on your own computer. The code that seals and recounts is written in Lean 4, and a machine rechecks the proofs about the count on every change.
5. **You can see that your ballot counted.** Your receipt holds a tracking code and nothing about your choice. When the results come in, look it up in the public file.

Checking the count takes an ordinary computer, with no blockchain and no special hardware. [SafeVote in short](docs/in-short.md) answers the questions people ask first, such as who can read a ballot and what a quantum computer would change.

The demo below plays every role on one computer with public test keys. [What a real election needs](#what-it-takes-to-run-a-real-election)

## Try it locally

Should the library open on Sundays? Cast a vote, change your mind, then see which ballot counted.

The demo runs on your Mac or Linux computer. You’ll need [Elan for Lean](https://lean-lang.org/install/), [Node.js](https://nodejs.org/) 24.12 or newer with npm, Make and a C compiler.

```sh
make dev
```

1. Open the full private link printed by the terminal and choose **Start rehearsal**.
2. Vote **Yes**, then replace your ballot with **No**. Save both receipts.
3. Select **Close and verify**. You should see one counted vote. The verifier also checks a copy of the result with one byte changed and rejects it.

[![The running developer rehearsal shows a superseded receipt, a counted replacement and the rejected change.](docs/screenshots/dev-result.png)](docs/screenshots/dev-result.png)

On the first run, SafeVote builds the [Lean verifier and browser app](docs/development.md). Download any files you want to keep before pressing **Ctrl-C**. Stopping the service removes the temporary election.

**Prefer the command line?** Run `make verify` with Lean and Node installed. Native Lean replays a [signed Format 2 example](examples/sv2/rehearsal/) offline. The library measure gets zero Yes votes and one No vote. To check your own run, download the original record and use the command shown on the results screen.

## What can you check?

In the [library vote](examples/sv2/rehearsal/), you said **Yes** first and **No** the second time. [Look up both receipts](docs/how-it-works.md#6-check-your-own-receipt-offline). You’ll find both ballots, and the final tally will show one vote for **No**.

| Your question | How to check |
| --- | --- |
| **Did my ballot arrive?** | Your browser finds your ballot in the signed election record before offering you a receipt. |
| **Which vote counted?** | Open the [offline checker](ui/receipt/README.md) and select a receipt. It shows whether that ballot contributed to the result. |
| **What if I lose my connection?** | [Reopen your assignment](ui/format2-voter/README.md#if-you-lose-your-connection) in the same browser. Choose **Check the record** to look for your ballot without resending it. If the record ends just before your position, you can [retry the same ballot](ui/format2-voter/retry.ts). |
| **Would I spot a changed result?** | Try it in the demo. SafeVote changes one byte in a copy of the result so you can watch the [verifier](SafeVote/Format2/Tally.lean) reject it. The [browser tests](tests/record-fresh.ts) also cover a signed result with the wrong total. |

### Run your own poll

For a hands-on poll, start with [`make run-election`](docs/organizer.md#run-a-complete-format-2-test-election). Two passkey accounts divide the work. The registrar approves the question and [voter list](docs/organizer.md#voter-lists-and-invitations) and can replace a voting key. The operator closes the poll and downloads the count.

To practice just the setup with one account, use [`make review-election`](docs/organizer.md#create-a-format-2-test-election). Each command starts a fresh election. In either exercise, enter a question, assign ballot styles and compare the dashboard’s three codes with the terminal before approving. Both displays run on the same computer.

<p align="center">
  <a href="docs/screenshots/organizer.png"><img src="docs/screenshots/organizer.png" width="48%" alt="Format 2 organizer with a library proposal and three voter assignments"></a>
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

### What it takes to run a real election

The demo runs the entire election on one computer, including the temporary devices that sign ballots. The [readiness review](docs/technical-readiness.md) explains what remains before SafeVote can be used in a public election.

**Eligibility and devices.** The issuer must identify eligible voters and deliver the right assignment to each one. Voters need a trustworthy device and an independent way to authenticate the assignment, definition pin and election code. Real-world eligibility checks, independent operation and secure recovery of lost keys remain open problems.

**Privacy.** The demo uses public decryption keys, so anyone can read the sample ballots. Public identifiers and revisions can reveal who participated or replaced a ballot. Even a correct total can reveal the choice of a lone voter. [Private replacement](docs/private-replacement.md) and resistance to coercion remain research questions.

The [assurance notes](docs/assurance.md) distinguish machine-checked proofs from behavior covered by tests and assumptions about the people and devices involved.

## Build with SafeVote

You can inspect the voting and verification code, including the Lean 4 proofs of [what an accepted record tells you about the count](docs/assurance.md). The Lean kernel rechecks these proofs in CI.

SafeVote’s own code uses the [MIT license](LICENSE). [Third-party components](third_party/README.md) retain their own licenses.

| Goal | Start here |
| --- | --- |
| Diagnose a first build | `make doctor` and `make help` |
| Run a complete Format 2 test election | [`make run-election`](docs/organizer.md#run-a-complete-format-2-test-election) takes two passkey accounts from setup through voting, key replacement, counting and offline receipt checks. Local SQLite and temporary test keys. |
| Create a Format 2 election | [`make review-election`](docs/organizer.md#create-a-format-2-test-election) lets you write a question, approve three voter assignments with a passkey session and verify the opening record. |
| Run the poll with PostgreSQL | Follow the [database setup](docs/organizer.md#run-the-poll-with-postgresql) or use the [disposable Linux Compose stack](deploy/container/README.md). |
| Check a receipt offline | Run `make receipt`, then open `build/web/remote/offline.html` from disk. Enter the definition pin and election code, then select a receipt and the signed record. [Try both sample receipts](ui/receipt/README.md) or use downloads from `make dev`. |
| Compare two signed records | `make wasm-compare comparison-examples` builds an [offline Format 2 verifier](ui/compare/README.md) and sample elections. Try two copies with identical totals but different signed decisions. |
| Work on the web interfaces | `make web` builds the Format 2 [voter](ui/format2-voter/app.tsx), [organizer](remote/organizer/organizer.tsx), [rehearsal](scripts/dev/app.tsx) and [offline checker](ui/receipt/README.md) with [SolidJS, Tailwind and shadcn-solid](ui/components/README.md). |
| Integrate a client | [Swift, Kotlin/JNI, Rust, TypeScript and Python](docs/clients.md) · [Swift and Android hosts](ui/README.md) |
| Check changes | `make check` runs the format check, type-aware lint and strict types. `make test` replays Lean proofs and adversarial tests. `make wasm-practice-test` checks offline practice in Chromium and WebKit. `make ui-test` checks Format 2 voter sessions, transport, translations and browser asset integrity. See [contributor setup](docs/development.md) for prerequisites and browser tests, and [CONTRIBUTING](CONTRIBUTING.md) for the standard a change must meet. |
| Run Lean in the browser | `make dev` uses [Lean WebAssembly](wasm/README.md) for ballot preparation and recounting. `make poll-test` exercises the Format 2 election in Chromium. `make receipt-test` checks the standalone receipt checker in Chromium and WebKit. |
| Measure a Format 2 recount | [`make benchmark`](docs/benchmark.md) times browser verification of four sample ballots and checks the result against native Lean. |
| Work on the explainer film | `make video-preview` plays it and redraws as you edit. `make video` renders it. [Storyboard, shots and sound](video/README.md) |
| Evaluate hosting | [AWS and PostgreSQL design](docs/hosting.md) · [Format 2 writer handoff](docs/hosting.md#format-2-writer-handoff) · [Login.gov sandbox boundary](docs/login-gov.md) |

The [pure Lean core](SafeVote/) has no network, cloud or ledger dependencies. The default verifier implements the [Format 2 integer profile](docs/spec/README.md). `make build` adds diagnostics and a signature test driver. The [ElectionGuard context check](SafeVote/ElectionGuard/Context.lean) is a separate interoperability test. The [private cross-channel model](docs/reconciliation.md) checks competing returns and credential rotation separately from the public count.

### Research library

Read [how it works](docs/how-it-works.md), [what SafeVote does about the weaknesses of a mailed ballot](docs/mail-in.md), the [design rationale](docs/remote-design.md), [peer comparison](docs/protocol-review.md), [publication options](docs/publication-evidence.md) and [paper catalog](references/README.md). The [archived Helios source](third_party/README.md) is kept byte-for-byte for comparison. SafeVote builds and runs independently of that archive.

## Security, contributing and license

- **Security.** Report a vulnerability privately. See [SECURITY.md](SECURITY.md).
- **Contributing.** Changes must pass `make check` and the tests for the area they touch. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License.** [MIT](LICENSE). The archived Helios source and the vendored components keep their own licenses. See the [third-party notices](third_party/README.md).
