# SafeVote developer preview

**Draft release notes. No version or tag has been chosen.** This preview is for developers and reviewers to run a test election and check the evidence behind its count. The rehearsal publishes its decryption keys, so choose a test question whose answers can be public.

## Try the candidate

Use a clean checkout on macOS or Linux. Follow the [setup instructions](development.md) and use the versions in [`.node-version`](../.node-version) and [`lean-toolchain`](../lean-toolchain). Run these commands from the repository root.

```sh
make verify
```

Both receipts should match the [signed example](../examples/sv2/rehearsal/). Only the replacement counts. Expect **0 Yes, 1 No**. Then [try the wrong election code](development.md#try-the-wrong-election-code) and confirm that the verifier refuses to report a tally.

For the browser rehearsal, check the [additional tools](development.md#prepare-the-browser-build) and allow downloads on the first build.

```sh
make doctor PINNED=1
make dev
```

Open the private link, vote Yes, replace it with No, then close and verify. Both ballots should appear in the record. Only the replacement counts. The browser should reject the altered copy. Download your files before stopping the demo.

For the [two-account poll](organizer.md), run `make run-election`. The registrar approves the question and voter list. The operator closes voting and downloads the tally. Use the [offline checker](../ui/receipt/README.md) with each receipt, the signed record and both election codes saved at approval.

## What to review

- **Supported profile.** Both journeys use [Format 2](spec/README.md), public voter handles, hybrid signatures, witnessed histories and an integer sum tally for one Yes/No question. The interactive poll uses SQLite or [PostgreSQL](organizer.md#run-the-poll-with-postgresql). The earlier record format has been retired. The wider specification remains a draft.
- **Evidence.** The [assurance notes](assurance.md#signed-integer-tallies) distinguish Lean proofs from tests of the compiled verifier, browser and storage adapters. Native and browser replay share the Lean implementation. Agreement can miss an error common to both.
- **Limits.** The rehearsal runs several roles under one operator. It cannot establish a voter’s eligibility, independent witness oversight, device integrity or protection from coercion. SafeVote has had no independent security review or approval for binding elections. Read the [trust assumptions](spec/13-trust.md), [open work](open-work.md) and [reporting policy](../SECURITY.md).

## Last clean checkout rehearsal

On 11 December 2026, a clean checkout of `584c8b8f` on macOS arm64 built the browser pages with networking disabled. The machine already had Lean 4.36.0, Node 24.24.0, the pinned Wasm inputs and a populated npm cache. The run covered `make web`, `make served-test` and `make verify`. `make dev`, `make run-election` and [`make review-election`](organizer.md) served their pages locally and released their ports after shutdown.

In Brave 158, the [one-voter test](../tests/test_dev.ts) saved both receipts, confirmed the replacement and rejected a changed record. In the [supervised SQLite poll](../tests/test_poll.ts), the registrar and operator completed voting. The dashboard, native recount and offline checker agreed on **0 Yes, 2 No**. Both counted ballots and the excluded original had matching receipts. After shutdown, recovery reproduced the same signed record byte for byte.

Repeat the walkthrough on the exact release candidate, including a fresh dependency install on a separate host.

## Before tagging

These are checks for the proposed release. Record the outcome for the exact candidate.

- [ ] Settle the [maintainer decisions](open-work.md#decisions-for-the-maintainers) needed for publication. Confirm that an outside reporter can reach a private reporting channel. Check the scope and warnings in the README, security policy and these notes together.
- [ ] Choose a preview version and identify the full candidate commit on `main`. Record the [change under review](change-management.md), platform, tool versions and exact build commands.
- [ ] Repeat the walkthrough from a clean checkout. Link the candidate’s [CI results](../.github/workflows/ci.yml), including `make check`, `make test` with kernel replay, and the [browser verifier checks](../.github/workflows/wasm.yml). Identify skipped checks and resolve failures before tagging.
- [ ] For distributed builds, retain the [manifest and reproduction results](reproducible-builds.md) from `make manifest` and `make reproduce`. Identify any files outside the manifest. A same-host comparison cannot establish independent reproduction.
- [ ] Review the final source and downloads for [license obligations](protocol-review.md) and private data. Publish the exact source revision, build instructions, supported profile, evidence, limitations and remaining work together. Recheck any changed candidate.
