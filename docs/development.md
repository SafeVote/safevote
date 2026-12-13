# Developing SafeVote

## Check the signed example first

On macOS or Linux, start with Make, a C compiler, [Elan](https://lean-lang.org/install/) and Node 24.12 or later. Run `make verify` from the repository root. Elan downloads the Lean version in [`lean-toolchain`](../lean-toolchain) on first use if needed.

```sh
make verify
```

Both receipts should match the [library election](../examples/sv2/rehearsal/). Only the second ballot counts, giving **0 Yes, 1 No**. This check needs no npm packages or server. To repeat it offline with the same executable, run `node scripts/verify-example.ts`.

### Exchange election data

Run `make verify-exchange` to check both NIST examples. The pre-election example has two wards with different ballot layouts. The results example recounts the signed library election and checks the exact exported file, including its 0 Yes and 1 No totals. To inspect the imported contests and styles yourself, run the following command. [Pre-election input profile](spec/04-definition-policy.md#import-an-election-catalog-for-review) · [Generate and verify the results file](spec/results-export-preview.md)

```sh
python3 -IB scripts/import_nist_catalog.py examples/sv2/exchange/pre-election.json
```

### Try the wrong election code

Leave the signed record untouched and deliberately supply the definition pin twice. The second argument after `test` should normally be the election code.

```sh
example=examples/sv2/rehearsal
pin=$(cat "$example/definition.txt")
.lake/build/bin/safevote verify-disposition test "$pin" "$pin" < "$example/record.svt"
```

Expect `refuse lock.code` and exit status 1. The verifier withholds the tally when the election code does not match. Both codes ship with this example. For your own poll, compare the record against the codes you saved at approval.

## Prepare the browser build

Add npm, Python 3.9 or later, Git, curl and tar. Run `make doctor` to check the tools without downloading anything. For the same Node version as CI and the container image, use [`.node-version`](../.node-version) and run `make doctor PINNED=1`.

The first `make dev` or `make web` fetches pinned Lean runtime sources, the WASI SDK and the [HACL* source archive](../wasm/README.md#build). The developer page embeds separate Format 2 modules for ballot preparation and public replay. Keep `build/wasm-deps/` for reuse. Browser-only edits reuse the compiled modules. `make fuzz` builds the public Wasm module for signed tally comparisons.

The main and Wasm workflows and the rehearsal image use [scripts/install-lean.sh](../scripts/install-lean.sh) to install Elan and Lean from release files checked against pinned SHA-256 digests. The Lean build uses the checked-in SHA-256 sources.

## Follow a replacement ballot

Run `make dev`. Cast Yes, then No, then close. Before showing each receipt, the browser asks Lean to match the signed packet to the election history at the position it expected. The [rehearsal tests](../tests/test_rehearsal.ts) swap the packets and change the saved root to check that both mistakes are caught. The browser checks the signed reissue before preparing the second ballot. The first tracker remains recorded. Only the second contributes to the count. An interrupted submission can be retried in the same tab with identical signed bytes. Reloading loses that state.

Save both receipts and the original and changed records. Expand **Run the Lean verifier** to get the native command with this election’s pins. The original reports both trackers and their counted status. The one-byte change fails with `row.body-digest`. These pins came from the same local service, so this exercise assumes a trusted setup. Each [voter key](../remote/format2/device.ts) lives in a separate temporary Node process. The host still selects the election and requests signatures. The public guardian secrets give this election no secrecy.

Run `make dev-test` for service and browser checks. Use `SV_ENGINE=webkit make dev-test` for the other browser engine. `make dev-web` only rebuilds the developer page and its dependencies.

### Create an election with a passkey

Run [`make review-election`](organizer.md#create-a-format-2-test-election) to set the question and three ballot styles in the dashboard, approve the proposal and save the witnessed opening record. This uses local SQLite and works without PostgreSQL. The [standalone organizer build](../scripts/build-organizer-review.ts) uses native Lean on the server and needs no WebAssembly compiler. `make hosted-browser-test` drives the same command in a disposable directory using a virtual passkey.

Run [`make run-election`](organizer.md#run-a-complete-format-2-test-election) to keep the same election open after approval and use the full voter and organizer screens. No database server or cloud account is needed. Run `make poll-test` to drive two passkey profiles, three file handoffs, replacement, closing and verification in an isolated working directory. This test uses Chromium and the local native Lean executable.

### Test a voting schedule

Choose manual timing for a poll you want to close at will. To test a scheduled poll, compare all four UTC times on the dashboard and in the terminal before approval. The first two control when a new ballot or replacement can reserve a place in the log. The other two record the public and archive retention deadlines. The admission checks do not test deletion at those deadlines.

The automated checks use controlled clocks, so you can exercise both sides of the deadline without waiting or changing your system clock.

| What to check | Run from the repository root |
| --- | --- |
| Proposal and recovery screens | `make organizer-session-test voter-session-test` checks UTC input, review and approval, and how both sites handle a timing refusal. The voter keeps the signed packet for retry. Neither test needs a browser. |
| Signed schedule and local storage | `make format2-operator-test` checks the [native clock decisions](../tests/test_clock_command.ts) and [SQLite recording](../tests/recording-window.ts). Opening is inclusive and closing is exclusive. A reservation made in time can finish after a restart. An observed cutoff survives a clock rollback. |
| Concurrent requests | `make spec-test` compares [Quint traces](../specs/admission-window.qnt) with Lean, including two requests competing for one position. `make hosted-format2-test` checks the [PostgreSQL writer](../deploy/postgres/test-window.ts) when a lock delays a request past closing and when another writer takes over. |
| Browser journeys | `make hosted-browser-test` checks scheduled approval against the terminal and runs a manual poll in Chromium. `make format2-recording-test` submits a [fresh signed ballot](../tests/test_rehearsal.ts) before opening and retries the same bytes at opening in Chromium and WebKit. |

### Check the PostgreSQL path

Use [the PostgreSQL poll](organizer.md#run-the-poll-with-postgresql) to run both sites against a dedicated local writer. [`make package-poll`](organizer.md#package-the-postgresql-poll) builds the local runtime with the Format 2-only Lean CLI. `make postgres-poll-test` runs that package, provisions a temporary database and exercises the same terminal and browser flow through tally replay. The usual `make run-election` still works without any PostgreSQL installation.

Use `make hosted-format2-test` for the service and HTTP role checks. Set `PG_BINDIR` to a local PostgreSQL server bin directory containing `initdb` and `pg_ctl` if `pg_config` cannot find them. The harness starts a disposable cluster with no TCP listener. Run as an ordinary user.

Run `make hosted-format2-browser-test` for the local voter checks and two PostgreSQL journeys. To run either set on its own, use `make hosted-voter-browser-test` or `make hosted-postgres-browser-test`. The local checks exercise interrupted browser storage, keyboard navigation at 320 pixels and [offline history comparison](#observer-test-prerequisites) with axe enabled. The [separate sites](../tests/format2-origins.ts) use the real organizer sign-up page and two Chromium virtual passkeys. One organizer enters a custom question and ballot styles on a phone-sized dashboard, reviews the election and approves it. The test restarts the organizer service and reopens the approval journal before enrolling. The voter uses a separate browser, downloads signing requests and imports signatures from temporary test devices. The registrar replaces a key. The operator must review the new record after a stale close. Native Lean checks both receipts and the dashboard totals against the downloaded tally. Use `SV_ENGINE=webkit make hosted-format2-browser-test` for a WebKit voter. Both runs need Chromium for organizer passkeys. The second journey uses the guided rehearsal, shuts the service down, opens a new pool, disables every signing callback and compares both signed artifacts byte for byte. This tests recovery of a completed election. It does not recover a browser draft or the private keys of an unfinished election.

### Run the poll with Docker Compose

On Linux with a local Docker Engine and Compose v2, run [`make stack`](../deploy/container/README.md) for an interactive Format 2 election. Compose starts an isolated PostgreSQL 17 database. An owner provisions the schema and grants before the poll image starts with a restricted writer.

Keep the terminal open. Use the two loopback addresses it prints and follow the [two-account passkey steps](organizer.md#run-a-complete-format-2-test-election). Use fictional data. Save the receipts and final record outside the private working directory under `/tmp` before typing `quit`. The launcher removes that directory and the containers on exit.

Run `make stack-test` for the end-to-end Chromium check with Compose. To test the poll image against a temporary PostgreSQL cluster on the host, use `make poll-image-test`.

## Which executable to use

Run `lake build` for the Format 2 verifier, `.lake/build/bin/safevote`. The rehearsal, both local polls and the offline example use that same executable. It refuses unsupported commands before reading stdin.

The three executables built by `make build` are `safevote`, the test-only batch driver `safevote-diagnostics` and the signature driver `safevote-sig`. The poll package ships only `safevote`. Use `make diagnostics` for the CBOR, log and ballot-header batch tests. Run `make proofs` to build the full `SafeVote` library and replay its declarations in the Lean kernel.

Run `make research-test` for the [four research models](#research-models). The tests call Lean directly.

### Refresh an older checkout

Git leaves generated files in place when a source file disappears. If an older page or executable still opens, stop the local server and run these commands from the checkout you use to launch it.

```sh
lake clean
make manifest verify
```

This clears Lean’s build cache, rebuilds the verifier, native library and all four web interfaces, then checks the signed example and both receipts. On macOS it also rebuilds the practice app. Run `./scripts/build-swift-desk.sh ios-simulator` to refresh a separate simulator bundle. Keep any saved election evidence outside the generated output directories.

## Pick a starting point

| Command | What it does | What it stores |
| --- | --- | --- |
| `make dev` | Build native Lean and the format 2 browser workers, then start the [guided rehearsal](../scripts/dev/) on a random loopback port. Use the complete URL printed in the terminal. | Fresh roles and SQLite files under the OS temporary directory. Stop with Ctrl-C to clean up. |
| [`make stack`](#run-the-poll-with-docker-compose) | Run the Format 2 organizer and voter sites with PostgreSQL 17 on Linux. | Temporary containers and a private directory under `/tmp`, removed on exit. |
| `make verify` | Run native Lean on the [format 2 example](../examples/sv2/rehearsal/) and match both saved receipts. Requires Node, with no service or npm packages. | Lean artifacts under `.lake/`. |
| `make web` | Build all four Format 2 interfaces without starting a service. Run the individual targets below for faster iteration. | The [builder](../scripts/build-current-web.ts) clears `build/web/`, `build/format2-voter/` and `build/organizer-review/` first. |
| `make dev-web` | Build the guided rehearsal. | `build/web/scripts/dev/` |
| `make run-election-with-roster` | [Use three approved public IDs and ballot styles](organizer.md#use-an-approved-voter-list). | Have the file and separately confirmed SHA-256 ready. |
| `make run-election-with-voter` | [Run the local poll with a voter-held key](organizer.md#let-the-second-voter-hold-the-signing-key). OpenSSL generates two one-day loopback identities. Start the voter with `--paired`. | Keep the voter’s assignment and code separately for recovery. |
| `make holder-test` | Exercise mutually authenticated enrollment, terminal approval, a [reviewer-approved restart](organizer.md#one-approved-restart), replay after restoring both voter folders, a race between two signers, encrypted retry and [recovery without a key](#observer-test-prerequisites). | Uses temporary test directories. |
| `make voter-web` | Build the [voter site](../ui/format2-voter/README.md) for the separate voter origin. | `build/format2-voter/` |
| `make review-web` | Build the passkey organizer dashboard. | `build/organizer-review/` |
| `make receipt` | Build the [standalone Format 2 checker](../ui/receipt/README.md) for a saved receipt and signed SVT1 record. | Open `build/web/remote/offline.html` directly from disk. |
| `make served-test` | Check the three live Format 2 sites and a static mirror against the [web manifest](reproducible-builds.md#check-a-running-service). | Starts temporary loopback servers and checks all four interfaces. |
| `make verify-recorded` | Replay a [signed format 2 ballot](assurance.md#signed-ceremony-replay) through the native Lean CLI and check refusals. | Uses the same public bytes as the browser test. No server required. |
| `make verify-canvass` | Replay the [signed format 2 election](assurance.md#authenticated-counted-set) through both closes and compare [encrypted group products](assurance.md#encrypted-group-products). | Compiled Lean driver and public fixtures. Runs offline after setup. No plaintext result is certified. |
| `make benchmark` | Time a [Format 2 recount](benchmark.md) in an offline browser worker and compare with native Lean. | Temporary files removed on normal completion or a caught error. |
| `make poll-cli && node tests/benchmark_count_prefix.ts` | Measure native verification of [signed contest prefixes](benchmark.md#count-recovery) before the final proposal. | Prints timings as JSON and uses public fixtures. |
| `make wasm-practice` | [Practice a Format 2 ballot](../ui/README.md) in a browser or native shell. Choose, review and edit without signing or submitting. | Open `build/wasm/draft.html` offline. |
| `python3 -IB scripts/append-profile/build.py` | [Time native recording and credential changes by stage](measurements/poll-load.md#measure-each-stage-of-an-append). | Run `make poll-cli` first. Add [`--long`](measurements/poll-load.md#where-a-24-voter-append-spends-its-time) for a fixed roll of 24 voters. Only a temporary copy contains timers. |
| `make wasm-profile` | [Profile a signed Format 2 recount with portable Lean](../wasm/README.md#profile-the-signed-recount-locally). | Run locally with Node and the pinned build tools. |
| `make wasm-draft-device-test` and `make wasm-tally-device-test` | Exercise the [private ballot](../wasm/README.md#time-a-private-test-ballot-on-a-phone) and [public count](../wasm/README.md#test-a-signed-tally-on-a-phone) using the current Format 2 modules. | Desktop Chromium and WebKit. Copy the standalone pages to a phone for device measurements. |
| `make wasm-hacl` | Compare the [installed HACL* workers and temporary portable builds](../wasm/README.md#test-the-hacl-power-operation) on private Format 2 drafts and public records. | Chromium and WebKit. The comparison leaves the installed modules in place. |
| `make kit-test` | Test the [offline release kit](release-kit.md), including source identity, dependency coverage and approval. | Temporary local fixtures. |
| `make reproduce` | Build the current commit twice from nothing and compare the SHA-256 of the files covered by the manifest. [Reproducible builds](reproducible-builds.md) says what a pass proves. | Two temporary copies, removed after a pass. The manifest and both build logs under `build/reproduce/`. |
| `make check` | Check formatting, lint, types and the [hosted service import graph](../scripts/check-format2-service.ts). | Locked npm dependencies under each `node_modules/`. |
| `make screens` | Serve every component and screen as a [story](interfaces.md#sample-states-and-stories) at `http://127.0.0.1:6006`. The page redraws as you edit. | Locked Storybook packages under `ui/storybook/node_modules/`, about 130 MB. The shipped pages do not use them. |
| `make video-preview` | Play the [explainer film](../video/README.md) at `http://127.0.0.1:4173/` and redraw it as you edit. `make video` renders it with a Chromium-family browser and ffmpeg. | The page, pictures and video under `build/video/`. |
| `make format` | Rewrite TypeScript and CSS in the project style with oxfmt. | Changes tracked source files in place. |
| `make lint` | Run type-aware oxlint with warnings treated as errors. | Nothing. |

On first use each Make target installs its own pinned npm dependencies with install scripts disabled. Subsequent runs reuse them until the manifest or lock changes. For a clean reinstall remove only the applicable `node_modules/.safevote-stamp` and rerun the target. Use `make help` to list common commands.

The developer service gives its link holder control of one temporary election. Never expose the port, share the URL or supply personal data. Start a new rehearsal to generate fresh keys. A forced termination can leave temporary data behind. The development clock and co-located role keys are deliberately isolated from normal intake.

## Edit and test

All project-owned Node scripts use erasable TypeScript run directly by Node. Include the explicit `.ts` suffix on imports. The browser build compiles SolidJS `.tsx` components and generates classic scripts so that offline file imports and the separate [Swift and Kotlin hosts](../ui/README.md) work without an origin server. The clients support Chrome 111 and Safari 16.4 or later, the floor Tailwind 4 sets. `make web` checks for [known unsupported library functions](../scripts/browser-support.ts). The served pages get their script and stylesheet `integrity` values at build time. Keep these values out of source pages. Keep generated files out of Git. Only the [pinned Helios archive](../third_party/README.md) retains its original JavaScript. Never import it into a service or app.

| Change | Check from the repository root |
| --- | --- |
| Any TypeScript, TSX or CSS | `make check` must pass. It checks formatting with oxfmt, runs type-aware oxlint and checks strict types, including `isolatedDeclarations`. Run `make format` to fix formatting. |
| Independent proof replay | Run [`make independent-kernel`](independent-kernel.md) to replay all public SafeVote theorem roots and their dependencies with the pinned Rust checker. |
| Core or wire | `make test` needs [Python and OpenSSH](#observer-test-prerequisites) in addition to the build tools. It checks Lean kernel replay, archive hashes, the native interface, signed admissions, tally evidence, disputes and private reconciliation. |
| [Independent draft check](spec/independent-challenge.md) | Run `make independent-challenge-test` for packet bounds, a separate Lean/Wasm checker and the decision to discard or sign a fresh ballot. |
| [Lean WebAssembly](../wasm/README.md) | Set `CHROMIUM` and install WebKit with `make browser-engines`. Run `make wasm-test` with the default 32-bit HACL* arithmetic to check private ballot preparation, [observer signatures](#observer-test-prerequisites), public verification, the offline receipt checker and the guided rehearsal. It also runs 300 Format 2 recount cases in Node. The first build downloads pinned dependencies. |
| Edited election records | Run `make fuzz` for 2,000 [native and Wasm comparisons](../tests/fuzz_format2.ts) on signed Format 2 tallies (SVT1) and mutations. Use `make fuzz FUZZ="--seeds 1,2,3 --cases 5000"` to extend the campaign. Replay one case with `node tests/fuzz_format2.ts --seed 3 --case 117`. |
| Fresh ballots and replacements | `make format2-recording-test` exercises Chromium and WebKit. Run `make -j3 recording-matrix` for [all 27 mark combinations](../tests/fuzz/README.md#fresh-elections) in Chromium. |
| The format 2 encoding | `make engine-test` puts the [vectors](../examples/sv2/encoding/README.md) and 20,000 fuzzed inputs to the Lean codec and the TypeScript codec and fails unless both give the same answer to each. `make fuzz` runs 500,000. Pass `FUZZ_CBOR="--seeds 1,2,3,4 --cases 500000"` for a longer campaign. A failure prints the command that replays its case. |
| P-384 write-in text | `make curve-write-in-test` checks the [fixed word candidate](measurements/curve-write-in/README.md), odd limits, invalid points and undecodable names. |
| P-384 shuffle | `make curve-shuffle-test` checks the [two-row exchange](measurements/curve-shuffle/README.md), the canonical proof decoder and RFC 9380 vectors. The independent TypeScript prover stays in tests. |
| Signed format 2 ballots | `make signed-ballot-test` compiles the signature, ceremony, roll, replacement, admission, receipt and lifecycle tests against the full Lean test archives. It runs as part of `make test`. Use `lake env lean --run tests/RollAmendment.lean` after `make build` for an interpreter comparison. Run `make verify-ceremony-stream-test` to compare the streaming checker with full replay on signed ceremonies. |
| The witnessed log of format 2 | `make engine-test` gives every [vector](../tests/log/vectors.json) and 300 seeded cases to the Lean `log` mode and to `tests/reference/log.ts`, and fails if two replies differ. `make test` includes it and `make fuzz` runs 2,000 cases. `node tests/fuzz_log.ts --seed N --case K` runs one case again. If a change alters a reply on purpose, write the vectors again with `node tests/log/make_vectors.ts <a checkout of transparency-dev/merkle>` at the [recorded revision](../third_party/README.md#test-data-for-the-merkle-log). |
| Browser or service TypeScript | `make typecheck ui-test` installs the locked test and service dependencies, checks tracked source extensions, checks types and runs voter session, transport, integrity, reproducibility and locale checks. |
| A component or a screen | Set `CHROMIUM` as below and run `make screens-test`. It builds the stories, opens each one, runs the accessibility rules, requires it to fit a 320 px window and writes a phone and a desktop picture. Open `build/screens/index.html` to see them all. `make screens-test AGAINST=<folder of an earlier run>` also writes `build/screens/changes.html` with each changed picture beside the one it replaced. [How the interfaces are built](interfaces.md) |
| A build script, a pinned version or the tags of a page | `make reproduce-test integrity-test` checks the manifest tool, the pins and the integrity values of the built pages. `make reproduce` then builds the commit twice. With `CHROMIUM` set as below, `make integrity-browser-test` shows that a browser refuses a changed file. [Reproducible builds](reproducible-builds.md) |
| Local voter journey | Set `CHROMIUM` to an installed Chromium-family executable, then run `make dev-test poll-test` for the developer rehearsal and the two-site poll. |
| Offline practice ballot | `make wasm-practice-test` checks the session and the offline page in Chromium and WebKit. Check the [native shells](../ui/README.md) on devices separately. |
| Hosted rehearsal | With the same browser, run `make hosted-browser-test` for passkeys, proposal approval and the two-site poll or `make accessibility-test` to run browser flows with axe enabled. The authenticators are virtual. |
| Safari and iPhone browsers | `make browser-engines` downloads Playwright's WebKit build into your user cache. `make engines-test` exercises retry storage, concurrent returns, the developer rehearsal and organizer review. Use `SV_ENGINE=webkit make hosted-format2-browser-test` for the PostgreSQL voter journey. The [organizer test](../tests/test_organizer_review.ts) uses virtual authenticators in both engines. When WebKit lacks WebAuthn JSON helpers, it first checks the unsupported-browser message. It then supplies [test-only registration conversion](../tests/virtual-passkey.ts) so the virtual authenticator and real service can complete both roster journeys. Check a physical passkey separately. |
| [Observer history files](hosting.md#authenticate-an-observers-copy) | After `make poll-cli`, run `node tests/test_observer_history.ts`. This part of `make retention-test` uses [disposable signing keys](#observer-test-prerequisites). Run `node tests/test_observer_native.ts` for the Lean verifier. With `make wasm browser-install` complete, run `SV_ENGINE=chromium node wasm/test-observer.ts` and repeat with `SV_ENGINE=webkit` for direct and worker parity. |
| Intake, retention, witnessing or handoff | `make spec` typechecks the [protocol models](../specs/README.md), runs their scenario tests and simulates them. It needs Node only. `make spec-test` replays current protocol traces against local stores. For the same-revision race, run `node tests/test_revision_rival.ts` on SQLite and `./deploy/test-postgres.sh deploy/postgres/test-revision-rival.ts` on PostgreSQL. Both run the same [signed submissions](../specs/mbt/revision-rival-runner.ts). `make spec-verify` visits every state of the small instances and checks the witness proof. Run `npx quint veil install` in `specs/` once before it. That puts a second Lean toolchain and a model checker in your home directory, about 5.5 GB. Change a model in the same commit as the checks it transcribes. |
| [Interrupted acknowledgment](recovery.md#acknowledge-one-committed-recording) | After `make poll-cli hosted-install`, run `node tests/test_acknowledge_recording.ts` and `./deploy/test-postgres.sh tests/test_acknowledge_recording.ts`. Both run the packaged command, reopen the poll and retry the original ballot. |
| Storage or recovery | Set `PG_BINDIR` to the PostgreSQL directory containing `initdb` and `pg_ctl`. Run `make hosted-test` as a regular user. It creates disposable local clusters and uses OpenSSL for the organizer tests. See [hosting](hosting.md) for details. |
| Private Format 2 test sessions | `make draft-native-test` checks the C boundary. `make draft-clients` compares four language bindings. [`make draft-clients-hacl`](shared-core.md#try-the-private-arithmetic-in-the-desktop-library) runs them against the optional private HACL* build. `make wasm-draft-test` checks the isolated browser worker. `make wasm-practice-test` checks the interactive session and both offline browser engines. `make wasm-draft-device` produces a single offline HTML file for device testing. See the [private test contract](clients.md#private-format-2-test-sessions). |
| Format 2 client bindings | `make clients` requires all five host toolchains. Use `make build native` and `scripts/check-clients.sh python swift` to run just the named clients. [Prerequisites](clients.md) |

Use `make screens-test` to capture synthetic stories. Review each image before sharing. Use only synthetic data. Keep credentials, session links, voter-to-key mappings and receipts out of issues and application logs.

### Observer test prerequisites

`make holder-test` and `make poll-test` also need the OpenSSL command for disposable client and authority certificates. The [custodian terminal check](../tests/test_custodian_terminal.ts) exercises both sides of one authenticated delivery and checks that recovery leaves the stored submission intact.

Tests that [sign an observer’s copy](../tests/observer-fixture.ts) generate a disposable Ed25519 key. Install Python 3.9 or later and OpenSSH `ssh-keygen` with `-Y sign`, `-Y verify` and `-O print-pubkey` support on the test machine. These tools run before the offline browser checks.

This applies to `make test`, `make format2-operator-test`, `make clients`, `make wasm-test`, `make retention-test`, `make holder-test`, `make hosted-voter-browser-test` and `make engines-test`, including targets that run them. To check the tools with one signed example, run `make poll-cli` followed by `node tests/test_observer_native.ts`.

## Continuous integration

Use [Full CI](https://github.com/SafeVote/safevote/actions/workflows/full.yml) → **Run workflow** or run `gh workflow run full.yml --ref main` for an uninterrupted check. The [workflow](../.github/workflows/full.yml) runs CI, Android, the container rehearsal, the Wasm verifier, exhaustive model checks, reproducible builds and the [P-384 proof](../proofs/p384/README.md) on one commit. Run `make curve-proof-cache` once and `make curve-proof` for a local proof replay. Later pushes can cancel an older push run on the same branch. Manual and scheduled runs keep going.

At 09:17 UTC each day, GitHub checks the tip of the default branch against the last completed Full CI run on that branch. If the commit is unchanged, only the small history check runs. Open its summary to distinguish a skipped night from a tested commit. A failed suite counts as an attempt. Use **Run workflow** to try again on the same commit. A failed history check, a canceled attempt or unavailable history allows a fresh run.

The [CI workflow](../.github/workflows/ci.yml) runs on every pull request and on pushes to `main`. Separate jobs run `make check` and `make spec`. Four more jobs install the pinned Lean toolchain and run `make doctor` and `make build` before testing their part of the system.

- **Core** links the client library before building the proof archive. Pull requests and Full CI also inspect the [private HACL* build](shared-core.md#try-the-private-arithmetic-in-the-desktop-library) and run a signed session against its relocated files at that point. The job runs `make test`, including the signed schedule and SQLite checks, then the independent kernel and `make ui-test served-test`. Pull requests and Full CI also check both HACL* word sizes against Lean.
- **Store models** runs `make spec-test` against the local stores, including competing submissions and recovery after a crash.
- **Service** runs `make hosted-test` on disposable PostgreSQL clusters, including cutoff, signing and recovery checks.
- **Browsers** runs the local and PostgreSQL journeys, integrity and accessibility checks, `make screens-test` and `make engines-test`. Download the `screens` artifact to inspect every story.

The [Wasm workflow](../.github/workflows/wasm.yml) runs the fresh ballot tests on selected pushes to `main` and on demand. Run the native client tests locally for the changes listed above. Full CI includes the [reproduction workflow](../.github/workflows/reproduce.yml) and [exhaustive checks](../.github/workflows/models.yml). You can also start either one separately on demand. [Reproducible builds](reproducible-builds.md#open-work) lists what is open.

The formatting commit that introduced oxfmt is listed in [.git-blame-ignore-revs](../.git-blame-ignore-revs). Run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so that `git blame` skips it. See [CONTRIBUTING](../CONTRIBUTING.md) for the standard a change must meet.

## How to read a result

If a return is uncertain, retry the saved signed bytes. A Format 2 receipt identifies a tracker and revision. Verify the [final record](../ui/receipt/README.md) against independent pins to learn whether that ballot counted. See the [master plan](../MASTER_PLAN.md) for open engineering work and [assurance notes](assurance.md) for the scope of each claim.

## Research models

Run `make research-test` to exercise four models directly in Lean. The tests call the model functions with typed values. A [Python helper](../tests/research_vectors.py) supplies independent examples and expected answers for the arithmetic, context and replacement checks. These are test inputs only. The public verifier does not expose these models as commands. See the [proofs and assumptions](assurance.md#earlier-tally-and-interoperability-models) for what each check establishes.

### Tally

The [plaintext tally test](../tests/TallyModel.lean) supplies two cast ballots and one challenged ballot. Only the cast ballots contribute to the totals. The result includes every option in manifest order, even those with zero votes.

The [model](../SafeVote/Core.lean) accepts up to 1,024 records with distinct IDs for one election. A manifest has 1–32 contests, each with 1–64 options and a selection limit. Every record must answer each contest in order. An empty answer is an abstention. The host supplies the dispositions and the complete batch.

### Helios encrypted product

The [arithmetic check](../SafeVote/Helios.lean) multiplies up to 1,024 public ciphertext pairs for one selection. It checks subgroup membership and compares both components of the claimed product with the computed values. An empty list gives the identity pair. The caller remains responsible for the election context, the validity of the choices and which ballots belong in the product.

### ElectionGuard 2.1.0 context

The [context check](../SafeVote/ElectionGuard/Context.lean) verifies the standard group, the guardian count and quorum, and the parameter and base hashes. It hashes up to 65,536 manifest bytes exactly as supplied, including a trailing newline. The [reference data](../examples/eg-context.json) preserves the group and an example with five guardians and a quorum of three.

Matching hashes establish consistency with the supplied bytes. They do not authenticate the election or verify its ballots, joint key or tally. See [ElectionGuard §5.5.1](../references/protocols/electionguard-2.1.pdf) and the [research tests](../tests/ResearchModels.lean).

### Remote ballot replacement model

The [private model](../SafeVote/Remote.lean) takes up to 1,024 already-authorized submissions in oldest-first order. It rejects repeated ballot IDs and keeps the last submission for each credential. For example, if Alice submits A1, Bob submits B1 and Alice submits A2, the effective list is B1 followed by A2.

The model trusts the supplied authorization, order and completeness. Keep the link between credentials and ballots private. The [public evidence design](publication-evidence.md) explores how to check the selection without exposing that link.
