# Developing SafeVote

Use a macOS or Linux shell with Make, a C compiler, [Elan](https://lean-lang.org/install/) and Node 24.12 or later with npm. CI builds with exactly the Node in [.node-version](../.node-version), the container image is the one for that version, and `make doctor PINNED=1` accepts only that one. The root [toolchain file](../lean-toolchain) pins Lean. Run `make doctor` to check what is installed. Elan downloads the toolchain on first use if necessary. [scripts/install-lean.sh](../scripts/install-lean.sh) installs both from release files that it checks against a pinned SHA-256. It has run on macOS only, and CI does not use it yet. The Lean build uses the checked-in SHA-256 sources.

## Pick a starting point

| Command | What it does | What it stores |
| --- | --- | --- |
| `make dev` | Build the verifier and start the [guided rehearsal](../scripts/dev/) on a random loopback port. Use the complete URL printed in the terminal. | Fresh roles and SQLite files under the OS temporary directory. Stop with Ctrl-C to clean up. |
| `make verify` | Replay the portable [sample record](../examples/box-1/) with two receipts. No service or npm packages needed. | Lean artifacts under `.lake/`. |
| `make web` | Compile the three user interfaces and the guided rehearsal. Repeat after editing TypeScript, HTML or CSS. | Browser output under `build/web/`. No external scripts or fonts at runtime. |
| `make organizer` | Open a persistent practice workspace at [localhost](http://localhost:9090). Follow the [organizer guide](organizer.md) to launch a separate voting origin. | A private SQLite store and session secret in `organizer-data/`. |
| `make benchmark` | Execute a fresh encrypted [workload](benchmark.md) and print checked metrics. | Temporary files removed on normal completion or a caught error. |
| `make reproduce` | Build the current commit twice from nothing and compare the SHA-256 of every shipped file. [Reproducible builds](reproducible-builds.md) says what a pass proves. | Two temporary copies, removed after a pass. The manifest and both build logs under `build/reproduce/`. |
| `make check` | Run the gate for every TypeScript change: `make format-check`, `make lint` and `make typecheck`. | Locked npm dependencies under each `node_modules/`. |
| `make screens` | Serve every component and screen as a [story](interfaces.md#sample-states-and-stories) at `http://127.0.0.1:6006`. The page redraws as you edit. | Locked Storybook packages under `ui/storybook/node_modules/`, about 130 MB. The shipped pages do not use them. |
| `make video-preview` | Play the [explainer film](../video/README.md) at `http://127.0.0.1:4173/` and redraw it as you edit. `make video` renders it with a Chromium-family browser and ffmpeg. | The page, pictures and video under `build/video/`. |
| `make format` | Rewrite TypeScript and CSS in the project style with oxfmt. | Changes tracked source files in place. |
| `make lint` | Run type-aware oxlint with warnings treated as errors. | Nothing. |

On first use each Make target installs its own pinned npm dependencies with install scripts disabled. Subsequent runs reuse them until the manifest or lock changes. For a clean reinstall remove only the applicable `node_modules/.safevote-stamp` and rerun the target. Use `make help` to list common commands. A [container stack and development container](../deploy/container/README.md) package the same toolchain. CI builds the image and rehearses the default services. The hosted profile and the development container have not been run yet.

The developer service gives its link holder control of one temporary election. Never expose the port, share the URL or supply personal data. Start a new rehearsal to generate fresh keys. A forced termination can leave temporary data behind. The development clock and co-located role keys are deliberately isolated from normal intake.

## Edit and test

All project-owned Node scripts use erasable TypeScript run directly by Node. Include the explicit `.ts` suffix on imports. The browser build compiles SolidJS `.tsx` components and generates classic scripts so that offline file imports and the separate [Swift and Kotlin hosts](../ui/README.md) work without an origin server. The clients support Chrome 111 and Safari 16.4 or later, the floor Tailwind 4 sets. `make web` fails if a bundle names a library function those browsers lack. It writes an `integrity` value on each script and stylesheet tag of the pages that a service sends, so never write one into a source page. Keep generated files out of Git. Only the [pinned Helios archive](../third_party/README.md) retains its original JavaScript. Never import it into a service or app.

| Change | Check from the repository root |
| --- | --- |
| Any TypeScript, TSX or CSS | `make check` must pass. It checks formatting with oxfmt, runs type-aware oxlint and checks strict types, including `isolatedDeclarations`. Run `make format` to fix formatting. |
| Core or wire | `make test` requires Python 3 and OpenSSL 3 in addition to the build tools. It includes the compiler, Lean kernel replay, archive hashes, host ABI, eligibility, private reconciliation and ballot-box tests. |
| Either recount | `make test` gives the Lean recount and the browser's recount 300 edited records and fails if one accepts what the other refuses or if two accepted results differ. `make fuzz` runs 2,000. Pass `FUZZ="--seeds 1,2,3 --cases 5000"` for a longer campaign. A failing case is saved with its record, and `node tests/fuzz_recount.ts --seed N --case K` runs it again. |
| The format 2 encoding | `make engine-test` puts the [vectors](../examples/sv2/encoding/README.md) and 20,000 fuzzed inputs to the Lean codec and the TypeScript codec and fails unless both give the same answer to each. `make fuzz` runs 500,000. Pass `FUZZ_CBOR="--seeds 1,2,3,4 --cases 500000"` for a longer campaign. A failure prints the command that replays its case. |
| The witnessed log of format 2 | `make engine-test` gives every [vector](../tests/log/vectors.json) and 300 seeded cases to the Lean `log` mode and to `engine/log.ts`, and fails if two replies differ. `make test` includes it and `make fuzz` runs 2,000 cases. `node tests/fuzz_log.ts --seed N --case K` runs one case again. If a change alters a reply on purpose, write the vectors again with `node tests/log/make_vectors.ts <a checkout of transparency-dev/merkle>` at the [recorded revision](../third_party/README.md#test-data-for-the-merkle-log). |
| Browser or service TypeScript | `make typecheck ui-test` installs the locked test and service dependencies, checks tracked source extensions, checks types and replays shared examples. |
| A component or a screen | Set `CHROMIUM` as below and run `make screens-test`. It builds the stories, opens each one, runs the accessibility rules, requires it to fit a 320 px window and writes a phone and a desktop picture. Open `build/screens/index.html` to see them all. `make screens-test AGAINST=<folder of an earlier run>` also writes `build/screens/changes.html` with each changed picture beside the one it replaced. [How the interfaces are built](interfaces.md) |
| A build script, a pinned version or the tags of a page | `make reproduce-test integrity-test` checks the manifest tool, the pins and the integrity values of the built pages. `make reproduce` then builds the commit twice. With `CHROMIUM` set as below, `make integrity-browser-test` shows that a browser refuses a changed file. [Reproducible builds](reproducible-builds.md) |
| Local voter journey | Set `CHROMIUM` to an installed Chromium-family executable, then run `make dev-test desk-browser-test remote-browser-test`. The practice desk also accepts `BROWSER_BIN`. |
| Hosted rehearsal | With the same browser, run `make hosted-browser-test` for passkeys and roster review or `make accessibility-test` to run browser flows with axe enabled. The authenticators are virtual. |
| Safari and iPhone browsers | `make browser-engines` downloads Playwright's WebKit build into your user cache. `make engines-test` then runs the voter, practice desk and rehearsal journeys in it. The hosted rehearsal stays on Chromium, because only it offers a virtual authenticator. |
| Intake, retention, witnessing or handoff | `make spec` typechecks the [protocol models](../specs/README.md), runs their scenario tests and simulates them. It needs Node only. `make spec-test` replays simulated runs against the local intake. `make spec-verify` visits every state of the small instances and checks the witness proof. Run `npx quint veil install` in `specs/` once before it. That puts a second Lean toolchain and a model checker in your home directory, about 5.5 GB. Change a model in the same commit as the checks it transcribes. |
| Storage or recovery | Set `PG_BINDIR` to the PostgreSQL directory containing `initdb` and `pg_ctl`. Run `make hosted-test` as a regular user. It creates disposable local clusters. See [hosting](hosting.md) for details. |
| Native adapters | `make clients` requires all five host toolchains. Use `make native` and `scripts/check-clients.sh python swift` to run just the named clients. [Prerequisites](clients.md) |

To capture the synthetic UI, set `SV_SCREENSHOTS` to a fresh directory and run the browser tests above. Review each image before sharing. Use only synthetic data. Keep credentials, session links, voter-to-key mappings and receipts out of issues and application logs.

## Continuous integration

The [CI workflow](../.github/workflows/ci.yml) runs on every pull request and on pushes to `main`. One job runs `make check`. Another runs `make spec`. A third installs the pinned Lean toolchain and runs `make doctor`, `make test`, `make ui-test`, `make spec-test`, `make hosted-test` on disposable PostgreSQL clusters, the four browser journeys, `make accessibility-test`, `make screens-test` and `make engines-test`. It keeps the pictures of every story as the `screens` artifact of the run. Native client tests are not in CI yet. Run them locally for the changes listed above. `make reproduce` and `make integrity-browser-test` are not in CI yet either. [Reproducible builds](reproducible-builds.md#open-work) lists what is open.

The formatting commit that introduced oxfmt is listed in [.git-blame-ignore-revs](../.git-blame-ignore-revs). Run `git config blame.ignoreRevsFile .git-blame-ignore-revs` once so that `git blame` skips it. See [CONTRIBUTING](../CONTRIBUTING.md) for the standard a change must meet.

## How to read a result

A draft check destroys the draft. A pending return has no released receipt. A signed receipt proves acceptance. A verified close establishes which accepted revision counted relative to that record. The separate [Lean checker](../SafeVote/Box/Stream.lean) and [browser implementation](../remote/recount.ts) must agree before the guided rehearsal reports success. Commitments, polling services and storage belong outside the pure verifier. Use the [master plan](../MASTER_PLAN.md) for open engineering work and [assurance notes](assurance.md) for the exact scope of each claim.
