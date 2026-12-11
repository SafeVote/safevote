# Open work

The next release is a [developer preview](developer-preview.md). The rehearsal, hosted service, offline checker and five client bindings use the Format 2 integer profile. Lean prepares ballots and verifies the count in native builds and browser WebAssembly. **The Format 1 migration and removal of the duplicate TypeScript ballot and recount code are complete.**

## What remains at a glance

The [current milestone](../MASTER_PLAN.md#next-agent-task) has four priorities.

1. [Choose arithmetic by operation](#choose-arithmetic-by-operation). Account for private operations on each client and enforce resource limits on the server.
2. [Recover an interrupted vote](#voter-recovery). Help a voter check independent evidence and resolve a disputed replacement.
3. [Protect voter keys](#voter-keys-and-eligibility). Bind an eligible voter to a device and recover safely from an interrupted signature.
4. [Recover a poll](#operator-recovery). Let a successor resume with the same signed history after the original operator is lost.

Other milestones cover the [preview](#the-developer-preview), [protocol](#format-2-implementation), [ballot privacy](#private-replacement-and-selection), [election rules](#choices-an-election-authority-makes), [interfaces](#interfaces), [proofs](#verifier-and-proofs) and [release process](#builds-and-releases). [Election readiness](#readiness-for-a-real-election) requires independent exercises.

## How to close an item

**Stop when the last column passes.** Pick one ID. Record the target revision, platform or policy profile before starting. Apply recurring checks to one named candidate and keep the check in its release procedure thereafter. For measurements, record the workload, environment and result. If the question is which design to use, a documented decision to keep the current design can finish the investigation.

| State | Who closes it and what to keep |
| --- | --- |
| Open | The implementer links the passing test, proof, report or demonstration for the stated cases and records the revision in the change or report. |
| Decision | The responsible maintainer or election authority records the choice, rationale and required examples. Other engineering work can proceed independently. |
| External | The named party or device owner supplies the required observation or sign-off. Record exactly what remains unverified until then. |
| Done | The linked evidence covers this outcome. Move to the next open ID. |

Change the row to **Done** and link its evidence in the same change. Keep its ID. A local test can finish a local item even when a separate field trial remains. If only part passes, name the missing case. Keep enhancements out of the current acceptance test. Give a necessary follow-up its own ID and finish line. Reopen a completed item only for a specific regression or a changed requirement.

Run `python3 -IB scripts/check-open-work.py` for counts by state. The check validates the table structure and evidence links. Reviewers decide whether the evidence meets the finish condition.

The [engineering notes](work-evidence.md) preserve prior measurements and test histories. Follow the [contributing guide](../CONTRIBUTING.md) when coordinating a large change.

## What is fixed

These decide many of the questions below.

1. **Anyone can check the count.** Given the published voter list, every step from "my ballot is in the record" to the announced totals can be checked by anyone from the public record. No step rests on a restricted set of verifiers, or on a signed statement in place of a check.
2. **SafeVote sets the rules and makes them public. The election authority chooses.** Where reasonable alternatives trade one property for another, each is a registered option. The election's definition declares the one in use, the verifier refuses a record that departs from it, and the documentation states what each option rests on. Anyone can read the rules of an election, and experts can compare the options. An option that gives up the first point is not registered.
3. **The next format's cryptography is chosen against two adversaries at once.** One can break today's common sizes, such as RSA-2048 and 256-bit curves. For the other, factoring and discrete logarithms are easy at every size. Where two families of mathematics are combined, a break must need both, and no lattice scheme stands alone under a property.
4. **The voter's side stays ordinary.** A current phone and browser, one gesture, no wait a voter would notice. Passkeys and secure hardware are used as the platform provides them.
5. **Synthetic data only.** Fictional voters, choices and elections, in code, tests, issues and pictures.

## First priority — one Lean core

The [shared core](shared-core.md) prepares and checks Format 2 ballots in Lean. The browser runs separate Wasm modules for private drafts and public verification. Host applications use native Lean. Both are built from the same voting rules. Phone measurements and secret-processing review remain open.

### One record format

[Engineering notes](work-evidence.md#one-record-format)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="core-01"></a>CORE-01 | Open | Exercise the candidate commands | On the [preview revision](#preview-01), record the signed example and wrong-code refusal, `make web`, `make dev`, `make run-election` and `make review-election`. Attach passing served-page, restricted poll, organizer route and Lean research checks. |
| <a id="core-02"></a>CORE-02 | Done | Whole-image contents | The [Linux container job](https://github.com/SafeVote/safevote/actions/runs/48843157366/job/150188303586) passed the [whole-image comparison](../deploy/container/README.md#inspect-the-application-files) for standalone poll, Compose poll and provision, including paths outside /app. Docker identified the running PostgreSQL image as the exact pinned image. |
| <a id="core-03"></a>CORE-03 | Done | Shuffle experiment | The [design decision](spec/README.md) requires the shared Lean verifier before voting can use a shuffle. The TypeScript experiment is retained for research vectors and comparisons only. [Composition checks](../scripts/check-format2-service.ts) keep it out of the service and shared Node client. The Lean implementation and proof remain under [SHUFFLE-03](#shuffle-03). |
| <a id="core-04"></a>CORE-04 | Done | Timely reservation | The [developer-preview clock decision](spec/submission-wire.md#which-clock-decides-whether-a-ballot-is-on-time) names the recorder clock, zero grace, rollback handling and evidence visible to each party. The [signed SQLite and PostgreSQL examples](../tests/recording-window.ts) distinguish reservation at 199 with witnessing at 201 from first receipt at 201 for a poll closing at 200. The public record gives signed checkpoint times. The preview relies on the host for reservation time and UTC accuracy. |
| <a id="core-05"></a>CORE-05 | Done | Changes to voting hours | The [two-store rehearsal](../tests/test_schedule_install.ts) admits a signed ballot inside the verified extension and refuses at the new cutoff and after clock rollback. The [hosted voter walkthrough](../tests/test_voter_hours.ts) shows the original and revised deadlines from the witnessed extension before signing, in English and Spanish. [Signed example and policy](spec/schedule-amendments.md) |
| <a id="core-06"></a>CORE-06 | Done | Publication and archive deadlines | The [supervised poll](../tests/test_poll_retention.ts) checks both sides of the signed deadlines and the exact seconds. The [host command](organizer.md#check-signed-retention-deadlines) stops public delivery after the first deadline. The reviewer’s summary and archive remain usable after both. |
| <a id="core-07"></a>CORE-07 | External | Eligibility before enrollment | Document acceptable eligibility evidence and which enrollment data each voter sees. A hosted rehearsal consults an independent current source and stops before signing on missing roster approval, ineligible assignments or revocation. |
| <a id="core-08"></a>CORE-08 | Done | Resume the original enrollment round | [Round interruption tests](../tests/test_enrollment_round.ts) resume the original scope with the surviving issuer and devices after the second or final reply. Lean verifies retained replies. A rolled-back approval, unresolved grant or changed scope stops the [round](spec/roster-recovery.md#resume-between-device-signatures). |
| <a id="core-09"></a>CORE-09 | External | Work after role withdrawal | Race new work against withdrawal and record which decision came first. A separate administrator verifies the terminal account independently of the organizer site and shows the retired operator cannot start work after restart. |
| <a id="core-10"></a>CORE-10 | Done | Retry storage boundaries | [Chromium and WebKit tests](../tests/test_voter_retry.ts) exercised same-origin access to an encrypted retry, alteration, deletion, rollback and recovery. The [voter guide](../ui/format2-voter/README.md#privacy-and-recovery) explains what scripts can see and why an empty slot cannot establish delivery. |
| <a id="core-11"></a>CORE-11 | External | Signer approval across supervisor loss | Independent signers validate the proposal, scope and role, retain approvals and refuse conflicting requests after restart. With the original supervisor unavailable and backups conflicting, reconnect original signers or require independent proof of nonissuance before provisioning. |
| <a id="core-12"></a>CORE-12 | Done | Opening and larger witness groups | The [two-of-three opening test](../tests/test_opening_witness.ts) accepts every intake-plus-quorum combination and refuses insufficient signatures. After forced exits it recovers saved signatures and their original times, or pauses on an unresolved grant. The [supervised poll](recovery.md#opening-with-two-of-three-witnesses) still uses one witness. |
| <a id="core-13"></a>CORE-13 | External | Archive capacity and recovery | Extend [small trials](measurements/poll-load.md) on both databases through sustained load, filesystem exhaustion and recovery. Report physical writes, temporary journals, checkpoints and restart time before replacing the 64 MiB cap with documented retention and checkpoint rules. |

### Choose arithmetic by operation

[Engineering notes](work-evidence.md#choose-arithmetic-by-operation)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="arith-01"></a>ARITH-01 | Done | Check installed arithmetic paths | [Browser checks](../wasm/README.md) cover HACL* routing, parity, allocation and clearing, and [Lean](../SafeVote/Profile/ScalarSchedule.lean) proves the 256 masked steps. [Native checks](server-arithmetic.md#runtime-evidence-and-backend-limits) identify public GMP on macOS arm64 and Linux x86-64. |
| <a id="arith-02"></a>ARITH-02 | Open | Trace private calls and surviving copies | Follow closures beyond the 41 inspected Wasm functions into browser instructions on each target, recording unresolved calls, stack depth, heap use, registers and spills. Interrupt power, product and reduction, compare surviving copies and cleanup with normal returns and identify deployment blockers. |
| <a id="arith-03"></a>ARITH-03 | Done | Connect compiled operations to proofs | The [Lean proof](../SafeVote/Profile/JointWords.lean) checks word loading, all table entries and 128 scan windows. The [compiled Wasm probe and source mapping](../wasm/README.md#test-the-hacl-power-operation) validate five field contracts over 5,044 observed calls, seven fallback cases, five malformed-call controls and six allocation failures. The mapping identifies object lifetimes and the extraction, compiler and engine assumptions. |
| <a id="arith-04"></a>ARITH-04 | Done | Trace reviewed responses through amendments | The independently replayed [Lean theorem](../SafeVote/Format2/AmendedFinalResponse.lean) connects review, signing, exact retry and recorded position with selection, eligible successors and contest parts retained after amendments. A disagreement keeps its explicit collision alternative. Numerical decryption is a separate claim. |
| <a id="arith-05"></a>ARITH-05 | Done | Evaluate direct SHA-256 vector construction | The [compiled comparison](benchmark.md#direct-vectors-in-the-compiled-sha-256-module) reproduced all three independent digests and reduced allocation calls per block from 422 to 334. Keep the pin. Direct vectors added `Classical.choice` to the upstream proof’s assumptions. |
| <a id="arith-06"></a>ARITH-06 | Done | Verify packaged and additional native targets | The [packaged poll and native target results](server-arithmetic.md#public-arithmetic-in-the-packaged-poll) bind the Linux image and executable digests to both public guardian calls. The identical Linux CLI and the macOS CLI also passed the subgroup trace. Each supported server target passed the [relocated API and provider check](../tests/test_core.py). Repeat these checks when qualifying a new target. |
| <a id="arith-07"></a>ARITH-07 | Done | Include private libraries in offline verification | Two [offline Apple silicon builds](release-kit.md#check-the-private-desktop-library-offline) matched 44 ordinary files, both private libraries and both notices for the [recorded revision](measurements/private-hacl-2b8ff045.json). The private manifest binds the revision, input kit and platform. Independent reproduction remains under [ARITH-08](#arith-08). |
| <a id="arith-08"></a>ARITH-08 | External | Reproduce private builds independently | Independent builders use the same revision, target and retained inputs. Publish matching digests for both private libraries and notices or resolve each discrepancy before claiming reproducibility. |
| <a id="arith-09"></a>ARITH-09 | Done | Measure refusals at the host limit | The [Linux quota trial](measurements/poll-load.md#all-eight-bodies-under-the-linux-quota) completed eight bodies and checked all eight receipts per store. Each accepted one valid ballot, refused seven damaged submissions and returned two busy replies. Eight preparations closed, one signature was dispatched and capacity returned. [CI run](https://github.com/SafeVote/safevote/actions/runs/48840604331). |
| <a id="arith-10"></a>ARITH-10 | Open | Compare parallel signer preparation on Linux | The [matched Linux trial](measurements/poll-48846617756/README.md) records both stores and signer modes, including admissions, drain, retries, CPU, poll memory, proposal-child RSS and journal waits. The earlier [PostgreSQL HTTP 500](measurements/poll-48832375542/README.md) remains unexplained. Close it with evidence of the cause and a passing regression check. |
| <a id="arith-11"></a>ARITH-11 | Done | Separate proposal, confirmation and receipt costs | The [paired native trial](measurements/recording-stages-f1baa4dc/README.md) covers unchanged credentials, a replacement, a signed rule change and a retired credential. Both builds agree on signed bytes, receipts and refusals against full replay. The same-build control repeats the stage comparisons with the same signed election. [Aggregate samples](measurements/recording-stages-f1baa4dc/samples.json). |
| <a id="arith-12"></a>ARITH-12 | Done | Select server arithmetic by operation and target | Retain ordinary Lean/GMP for the measured public server operations. Matched [macOS](server-arithmetic.md#public-verification-on-macos) and [Linux](server-arithmetic.md#public-verification-on-linux) trials cover accepted and refused records at both HACL limb widths, with identical outputs. The [caller inventory](server-arithmetic.md#choosing-arithmetic-for-the-current-server-targets) records private-use restrictions and deployment limits. |
| <a id="arith-13"></a>ARITH-13 | Done | Establish a mixed local baseline | The [SQLite and PostgreSQL trials](measurements/poll-load.md#one-valid-cast-alongside-five-damaged-copies) accepted one valid cast alongside five refused copies and two held uploads. Both returned to zero children at the first cleanup sample. |

### Validate the default browser path

[Engineering notes](work-evidence.md#validate-the-default-browser-path)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="device-01"></a>DEVICE-01 | Done | Establish desktop controls | [Browser trials](../wasm/README.md) compare HACL* with portable Lean and exercise cancellation and retry on signed fixtures. [Receipt profiles](measurements/poll-load.md#profiling-receipts-in-the-installed-verifier) separate startup from replay and report joint-power gains at eight ballots in both desktop engines. |
| <a id="device-02"></a>DEVICE-02 | External | Recover signed phone recounts | Retain [4, 16 and 64 ballot reports](../wasm/README.md#test-a-signed-tally-on-a-phone) with matching workload hashes, module hashes, native agreement, both timings, process memory, warnings and timeouts. Repeat desktop cancellation controls during recount and agreement separately, recording crashes and memory before, during and after, then retry to a native match. |
| <a id="device-03"></a>DEVICE-03 | External | Compare private phone drafts | On iOS and Android, [check four alternating pairs](../wasm/check-draft-pairs.ts) against the original page and retain module and fixture hashes, order, conditions and samples alongside desktop controls. After reissue, match signed bytes and report display, preparation, completion and memory readings with three-run medians and ranges, excluding platform signing. |
| <a id="device-04"></a>DEVICE-04 | External | Profile workers and WebViews on phones | Record launch, first use and repeat timings for public and private workers on iOS and Android. Separate live allocations during preparation, recount, agreement and cancellation from Wasm capacity and app and renderer baseline, peak and post-cancel memory, noting device, build, profiler, sampling gaps and Android’s four snapshots. |
| <a id="device-05"></a>DEVICE-05 | Decision | Set deadlines by record size | Cite cold and repeat measurements by workload and device for each deadline. Worker tests demonstrate warnings, timeout, cancellation and retry at each supported size boundary. |
| <a id="device-06"></a>DEVICE-06 | Open | Repeat desktop comparisons without competing load | The [dedicated hosted-VM comparison](../wasm/README.md#measure-on-a-dedicated-linux-runner) records observed CPU idle and steal before each pair, exact hashes, engine versions and four alternating pairs per workload. Run it on a quiet host and retain its report. Report whether the comparison under load still holds. |
| <a id="device-07"></a>DEVICE-07 | External | Scale browser and receipt checks | Declare the larger signed workloads and devices before measuring, including a phone workload above eight ballots. Retain both backends’ hashes, samples and verdicts and report where a crossover occurred, or that none occurred over the tested sizes. Match phone receipts to reference verdicts and report startup, replay and peak memory for each size and build. |
| <a id="device-08"></a>DEVICE-08 | External | Compare three native phone builds | Identify providers from Swift and Kotlin link maps and loaded images for portable, private HACL* and private plus public HACL* builds on the same devices. Match signed bytes, refusals and host tally and agreement replies, time private operations, conversions and clearing apart from public work and justify each route including public GMP. |
| <a id="device-09"></a>DEVICE-09 | External | Verify native cleanup on hardware | Retain the arm64 probe’s NDK inventory and independent digest approval, then show the [JNI probe](native-arithmetic.md#prepare-the-android-jni-cleanup-probe) passes under ART and detects a shortened clear. Run ownership and shortened-clear controls apart from timings per target, recording device, runtime, library hashes, outcomes, conversions, caller buffers, allocation owners and residual copies through release. |
| <a id="device-10"></a>DEVICE-10 | External | Review private timing and dispatch | Match device disassembly and buffer traces to binary hashes and follow both private callers’ fixed-width inputs through reduction, power and product. Relate instructions and timings to public widths and secrets, recording conversion gaps, residual variation and a rollout decision within upstream proof limits. |
| <a id="device-11"></a>DEVICE-11 | Done | Bound private worker memory | The [private worker budget](../wasm/README.md#private-draft-memory-budget) accounts for one admitted operation, its HACL* context, reserved stack, shared linear-memory ceiling and simultaneous copies. The [compiled tests](../tests/test_draft_memory.ts) exercise maximum reissue framing and allocator exhaustion with cleanup. Engine and caller memory are outside the module budget. |
| <a id="device-12"></a>DEVICE-12 | External | Repeat HACL* extraction independently | A separate builder records pinned inputs, disabled proof admission and the extracted inventory. Compare source and header digests to the pinned distribution and resolve differences before relying on extraction parity. |

### Complete the shared core

[Engineering notes](work-evidence.md#complete-the-shared-core)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="shared-01"></a>SHARED-01 | Done | Bind reviews to signed bytes | [Preparation](../SafeVote/Format2/ChoiceComplete.lean) and [delivery](../SafeVote/Format2/DraftFits.lean) proofs connect marks, ordered parts, signing input and tracker under snapshot, draw, memory and delivery assumptions. [Terminal recovery](../tests/test_holder_recovery.ts) resends saved bytes without preparing or signing again. |
| <a id="shared-02"></a>SHARED-02 | External | Assess platform entropy | Identify each platform source and record repeated draws, longer cycles, restart and separate-host trials across drafts. Distinguish detected failures from evidence of unpredictability and record remaining risks. |
| <a id="shared-03"></a>SHARED-03 | Open | Stress review storage and disposal | Trace answers, seeds and signing buffers across the host boundary through normal disposal and forced termination, identifying accessible copies when cleanup cannot run. Interrupt storage, cancellation and completion under memory pressure and after lost replies, ruling out second consumption, cross-session signatures and stale completions. |
| <a id="shared-04"></a>SHARED-04 | External | Check device buffers and atomic consumption | Compare compiled ranges and transferred reviews per build with the [Wasm model](../SafeVote/Format2/DraftMemory.lean), recording memory peaks, collision assumptions and display requirements. Race aliased finish and cancel in each runtime and show losing aliases and immediate retries see the winning swap even on signature failure. |
| <a id="shared-05"></a>SHARED-05 | External | Interrupt review, signing and retry on devices | Check both labels and the selection limit, then exercise cancellation, suspension, backgrounding, resume and forced termination under memory pressure at each phase, rejecting late replies and recovering discarded batches with fresh workers. Trace challenge, platform approval, denial and return to the intended key and review, recording consumption, retained evidence and exact retry without fresh preparation or signing. |
| <a id="shared-06"></a>SHARED-06 | External | Qualify arithmetic for real keys | For the named release targets, an independent report identifies the compiled fixed-width backend, conversions and cleanup for each secret operation. Every variable-time secret path must be replaced and checked before qualification for real keys. |
| <a id="shared-07"></a>SHARED-07 | Done | Handle insufficient admission history space | The [preview capacity decision](spec/submission-wire.md#when-a-valid-ballot-exceeds-the-remaining-history-capacity) preserves the signed packet when a valid ballot would overflow the current 4 MiB history limit. The [signed regression](../tests/admission-capacity.ts) exercises browser and terminal transports against the recorder, checks the refusal before any reservation or signature, and verifies the durable head and journal stay intact. |
| <a id="shared-08"></a>SHARED-08 | External | Exercise installed phone libraries and views | Match native labels, order, limits, signing bytes and completed ballots to signed fixtures after same-key refresh and explicit replacement. Compare phone sealing and public verification with desktop results including refusals, cancellation and buffer ownership, retaining device, ABI and binary hashes. |
| <a id="shared-09"></a>SHARED-09 | Done | Establish freshness for signing and receipts | The [connected signing test](../tests/test_connected_signing.ts) and [browser journey](../tests/test_voter_office_check.ts) require independently confirmed approval, a trusted clock and fresh signed evidence before releasing a signing request. A changed history requires renewed agreement. The [native receipt check](../tests/test_receipt_sources.ts) compares two witnessed histories, separates tracker inclusion on each from agreement, and reports counting only for a separately supplied signed final record. |
| <a id="shared-10"></a>SHARED-10 | Done | Map write-in chunks to ballot slots | The [Lean layout](../SafeVote/Format2/WriteInChunks.lean) gives each accepted chunk a unique slot, column and offset. [Independent byte vectors](../tests/Parts.lean) cover ordered reconstruction, split UTF-8, padding and refusals for missing, repeated or misplaced assignments. Authenticated final-row decryption is a separate shuffle requirement. |
| <a id="shared-11"></a>SHARED-11 | Open | Keep protocol decisions in Lean | Trace configuration, receipt checks, encoding and checkpoint messages from both hosts to shared Lean calls with matching signed and malformed decisions. Keep independent vectors, counts and refusals for each migration, including altered proofs and rows for the [shuffle verifier](../tests/test_shuffle.ts), and distinguish predicted outcomes from [refusal-order checks](../tests/fuzz/README.md). |
| <a id="shared-12"></a>SHARED-12 | External | Rehearse independent publication | Authenticate a separately held summary through a documented handoff, reject substitutions and show independent operators publish or inspect each target without voting or verification services holding duties or credentials. Remove each target in turn, report partial failure, verify the survivor and retry exactly after restoration, then preserve conflicting anchors and distinguish file differences from verified history or count differences before assigning a cause. |

## The developer preview

[Engineering notes](work-evidence.md#the-developer-preview)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="preview-01"></a>PREVIEW-01 | Decision | Candidate and publication scope | The [release checklist](developer-preview.md#before-tagging) names the version, full commit on `main`, change record, platform, tools and commands. Before tagging, record applicable maintainer decisions and reconcile the README, security policy and release warnings. |
| <a id="preview-02"></a>PREVIEW-02 | External | Private reporting | An outside reporter reaches the designated private channel. Record the successful test in the candidate checklist without publishing the report or private contact details. |
| <a id="preview-03"></a>PREVIEW-03 | Open | Candidate walkthroughs and checks | A clean checkout on another host passes [both walkthroughs](developer-preview.md#try-the-candidate), including receipt, replacement, tally and altered-record checks. Link that revision’s `make check`, `make test`, kernel and browser results, explain skips, fix failures and repeat affected checks after changes. |
| <a id="preview-04"></a>PREVIEW-04 | Open | Reviewed preview downloads | Publish the exact source, profile, build instructions, limitations and remaining work with license, notice and private-data review results. Attach `make manifest` and `make reproduce` results, identifying uncovered files and distinguishing local comparisons from independent rebuilds. |

## Where a review helps most

[Engineering notes](work-evidence.md#where-a-review-helps-most)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="review-01"></a>REVIEW-01 | External | Trust and theorem claims | Independent reviewers map each [chapter 13](spec/13-trust.md) property to assumptions and honest parties, then compare the [assurance claims](assurance.md) with Lean hypotheses and conclusions, particularly `recount_sound` and `recount_forced`. Record corrections or reasons to retain disputed claims. |
| <a id="review-02"></a>REVIEW-02 | External | Shuffle security arguments | An independent cryptographer checks whole-list membership, tests the forgery analysis against regrouping that preserves totals and rederives the soundness estimate at the stated challenge parameters. Publish the reasoning and resolve discrepancies. |
| <a id="review-03"></a>REVIEW-03 | External | Secrecy and policy combinations | An outside report assesses what guardian coalitions can learn or change in shared ballots and whether public evidence supports the count. A reviewed compatibility table records counterexamples and dispositions for disputed combinations of election choices. |
| <a id="review-04"></a>REVIEW-04 | External | Draft review findings | An independent review ledger covers all eight [pending clauses](spec/README.md#pending-clauses) and eleven [open points](spec/README.md#open-review-points), recording each finding, its evidence and any settlement condition still unmet. |

## Format 2 implementation

[Engineering notes](work-evidence.md#format-2-implementation)

### Specification decisions

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="spec-01"></a>SPEC-01 | Done | Running integer profile | The [service import check](../scripts/check-format2-service.ts) and [walkthroughs](developer-preview.md#try-the-candidate) cover the shared Format 2 integer profile used by the local rehearsal, supervised polls, hosted routes and offline checker. |
| <a id="spec-02"></a>SPEC-02 | Decision | Draft and policy registry | Resolve each draft review entry against its published settlement test, recording exclusions, checks unavailable from the record, proof and random-oracle assumptions, and dispositions for reserved options. Keep unqualified options disabled under [§4.14](spec/04-definition-policy.md#414-what-may-be-registered). |
| <a id="spec-03"></a>SPEC-03 | Decision | Secrecy and credential choices | Record adopt, reserve or reject and the rationale for each candidate ballot construction, ML-DSA-65 browser fallback and composite credential. For adoption, link evidence of public verification, secrecy review, device costs and vectors as applicable, a reviewed fallback and independent review or standard for `mldsa65-p384-slh192s`. For a reservation, identify the missing evidence and its owner. Name the passkey providers proposed for the two-device trial. |
| <a id="spec-04"></a>SPEC-04 | Decision | Set close thresholds | Decide whether to permit quorums at or below half and document conflicting-close consequences with proofs for both close types. |
| <a id="spec-05"></a>SPEC-05 | Done | Definition and roster checks | The [signed definition tests](../tests/test_definition.ts) refuse wrong pins, invalid bodies and an unsupported critical version. The [original roster comparison](../tests/test_approved_roster.ts) rejects fully signed alternatives that substitute a handle, assignment or device credential. The [contract](spec/admission-wire.md#comparing-the-original-roll-to-an-independent-approval) specifies the three-person test profile and the independent approval input. |
| <a id="spec-06"></a>SPEC-06 | Open | Define export bytes | Publish byte mappings, generators and digest vectors for results, cast vote records, print files, participation and event logs. Include altered-file refusals. |
| <a id="spec-07"></a>SPEC-07 | External | Confirm supported credential providers on devices | For each provider proposed under [SPEC-03](#spec-03), test the same synced test passkey and [§5.3 input](spec/05-roll-credentials.md#voter-hybrid-prf-a-key-derived-from-the-passkey) on two devices. Record each result without the secret. List a provider as supported for `voter-hybrid-prf` only if both devices return the same 32 bytes. Test the `prf` extension on an RS256-only authenticator and record whether that profile works. |

### Canonical encoding

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="codec-01"></a>CODEC-01 | Done | Shared typed codecs | The [host inventory and API](spec/02-encoding.md#reading-a-compact-log-entry-in-a-client) identify the compact log entry as the standalone decode needed by clients. All five SDKs plus direct and worker Wasm use Lean. [Fourteen vectors](../tests/log-entry-vectors.ts) check exact public fields, UInt64 versions, canonical encodings, depth and length bounds and refusal codes. |
| <a id="codec-02"></a>CODEC-02 | External | Browser and phone coverage | Retain results for the [478 vectors](../examples/sv2/encoding/README.md) on Chrome 111 and Safari 16.4. Report peak memory on physical phones with the device, operation, input size and measurement scope. |
| <a id="codec-03"></a>CODEC-03 | Open | Registered suites and signed rows | The [sum and open codecs](../SafeVote/Format2/CountPath.lean) use disjoint tags, and [count fixtures](../tests/CountRow.lean) pin bytes, digest, statement ID and projection. Finish the curve definition profile and per-suite authenticated row fixtures, including cross-suite substitution, duplicate IDs, unknown versions and criticality. |
| <a id="codec-04"></a>CODEC-04 | Decision | Verification order and budgets | The [typed text rule](spec/02-encoding.md#23-identifiers-and-text) admits U+007F. Specify text checking for [skipped rows](spec/02-encoding.md#critical-and-skippable), adopt cross-section fault priority with [PROOF-05](#proof-05), and pin text, list and whole-record limits in the specification and schema. Check the limits with boundary fixtures and record a chunking decision from a county-sized record. |
| <a id="codec-05"></a>CODEC-05 | Done | Exact decoding failures | Nine [Lean refusal results](../SafeVote/Cbor/Refusal.lean) cover malformed length heads, byte strings and UTF-8, a failing child after canonical siblings, whole items and prefix decoding. Array windows are bounded below 2^64 bytes. The [independent cases](../tests/test_cbor.ts) fix 64 answers for 32 competing faults. |
| <a id="codec-06"></a>CODEC-06 | Done | Reproducible encoding vectors | The [offline generator](../examples/sv2/encoding/README.md#regenerating-the-vectors) reproduces all 478 answers from 303 synthetic inputs and 175 RFC 8949 examples. [The parity test](../tests/test_cbor.ts) compares the complete corpus with native Lean and the TypeScript test oracle. |

### Integer group

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="group-01"></a>GROUP-01 | Done | Complete recount soundness | The [two executable check theorems](../SafeVote/Format2/RecountSound.lean) connect every integer sum column in an accepted ordinary or amended packet to its canonical signed body, ordered distinct threshold shares and encoded selection and guardian challenges. The [contest proof](../SafeVote/Format2/RecountCap.lean) covers the across-column limit. Both roots are mandatory in [independent replay](independent-kernel.md). |
| <a id="group-02"></a>GROUP-02 | Open | Private share transport | Validate guardian transport keys and reproduce the pinned HPKE vector with election-specific `info`. Show that independently held keys open valid shares against signed commitments and reject substitutions. Keep the standards comparison in [GROUP-07](#group-07). |
| <a id="group-03"></a>GROUP-03 | Open | Guardian approval and abandonment | Separate devices sign finals and permit lock only after complete private checks. Restart tests preserve failure and abandonment, require fresh keys on retry and demonstrate the complaint procedure’s rules for disclosure, privacy and assigning fault. |
| <a id="group-04"></a>GROUP-04 | Open | Independent opening evidence | Independent canvass and guardian producers supply signed zero reports and readiness quorums. Opening rehearsals apply documented freshness and start authority, distinguish earlier covered prefixes, and refuse false coverage, repeated guardians, stale evidence and insufficient quorums. |
| <a id="group-05"></a>GROUP-05 | Done | Election key and exact marks | The [authenticated draft theorem](../SafeVote/Format2/AuthenticatedDraft.lean) fixes the ceremony key across signed pre-close histories or identifies a hash collision. The [exact-count proofs](../SafeVote/Profile/Suite/ExactContest.lean) tie the encrypted sum to the number of selections under the stated challenge assumptions. [Contest tests](../tests/Suite.lean) cover totals 0 through 3 and reject undervotes under the exact-count rule. |
| <a id="group-06"></a>GROUP-06 | Done | Suite validation rules | The [suite comparison](spec/09-guardians.md#membership-and-guardian-indices) records membership for received group elements and derived sums. The [checked quorum theorem](../SafeVote/Format2/SumShares.lean) gives distinct positive indices below the order. [Boundary cases](../tests/SumShares.lean) and [wire fixtures](../tests/CountRow.lean) exercise duplicate, zero, maximal and unrepresentable indices. |
| <a id="group-07"></a>GROUP-07 | External | Compare the published guardian transport standard | On publication of the final hybrid KEM standard, cite the final text and compare the encoded suite and vectors with the [pinned guardian transport profile](spec/09-guardians.md). Record whether the bytes agree and assign a new token if they change. |

### Curve profile

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="curve-01"></a>CURVE-01 | External | Current ballot costs | Check in the comparison benchmark and input layout. Report Lean and Wasm sealing and checking times for both [reference ballots](spec/06-ballot.md#69-bounds-on-the-voters-device) on named physical phones, distinguishing current results from earlier laptop estimates. |
| <a id="curve-02"></a>CURVE-02 | Open | Faster device sealing | A voter journey seals each contest in the background when the voter leaves it, discards obsolete work after edits and verifies final selections. Differential tests compare combined self-check multiplications on valid and invalid inputs, with before-and-after times for both ballots. |
| <a id="curve-03"></a>CURVE-03 | External | Secret arithmetic and timing | Trace secret inputs through sealing, measure timing variation and record the release decision and limitations. Identify a constant-time P-384 Wasm implementation with an applicable audit covering the chosen version and operations. |
| <a id="curve-04"></a>CURVE-04 | Open | P-384 group proof | Bring primality and closure proofs into a [separate Mathlib package](crypto-reuse.md#p-384-group-law). Kernel replay establishes associativity, bridges runtime point encodings and operations including exceptional cases to `Suite.Laws`, and proves membership by point count or order multiplication. |
| <a id="curve-05"></a>CURVE-05 | Decision | Curve tags and write-ins | Two implementations agree on the selected P-384 domain tag and reproduce RFC 9380 Appendix J.2.1 under its own tag. Publish both vector sets and a reversible write-in embedding with round trips, retry counts and timings. |
| <a id="curve-06"></a>CURVE-06 | Open | Large-record recount | Run the Lean P-384 recount on a documented large record. Publish record dimensions, platform, verified totals and measured cost alongside the integer reference on equivalent inputs. |

### Shuffle

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="shuffle-01"></a>SHUFFLE-01 | Decision | Proof options and assumptions | Specify and test the hash-only opened-copy proof, comparing size, time and assumptions with combined rows. Document the exact Neff-style candidate, analysis and Lean argument before registration, and admit only options with explicit verification rules and assumptions. |
| <a id="shuffle-02"></a>SHUFFLE-02 | Open | Record framing and transcript | Specify proof form, challenge width, stage numbering, mix context and deterministic CBOR inputs. Decoder vectors reproduce ordered mixed rows, chunks and challenges and reject malformed proofs, missing or reordered chunks and changed context or stage. |
| <a id="shuffle-03"></a>SHUFFLE-03 | Open | Lean verification and extraction | Independent vectors exercise the Lean shuffle verifier. Kernel replay proves opened ballots coincide with counted ballots assuming correct shuffles, and checks the soundness extractor using matrices over the exponent field under explicit hypotheses. |
| <a id="shuffle-04"></a>SHUFFLE-04 | Open | Scalable mixing and checking | Compare multicore streaming and cheaper generator checks with the single-thread integer baseline on 50,000 single-ciphertext ballots. Report time, memory and proof size, test P-384 alongside integers, and reject altered proofs, substituted generators and truncated streams. |
| <a id="shuffle-05"></a>SHUFFLE-05 | Open | Independent shuffle vectors | Record the license and provenance of both Verificatum proofs and automate the comparison using permitted data. A test-only seeded hook reproduces known-answer transcripts byte for byte without changing ordinary mixer randomness. |
| <a id="shuffle-06"></a>SHUFFLE-06 | Open | Mixer timing risk | A review traces secret-dependent mixer operations and documents exposure. Test mitigations on the mixing path before claiming constant-time behavior. |

### Witnessed log

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="log-01"></a>LOG-01 | Done | Verify witnessed logs | [Log tests](../tests/test_log.ts) compare Lean with an independent tree, tile, note and quorum oracle. [Chromium and WebKit](../wasm/README.md#check-the-format-2-encoding-in-browsers) match all 433 native replies. |
| <a id="log-02"></a>LOG-02 | Done | Exchange C2SP witness evidence | The [offline exchange tests](../tests/C2SPExchange.lean) read and write checkpoint requests, replies, policies and proofs, check quorum and reject malformed or altered inputs. The [pinned independent fixture generator](../tests/log/c2sp/README.md) reproduces the signing bytes for a full checkpoint and a non-root subtree and checks the verdicts. |
| <a id="log-03"></a>LOG-03 | Open | Append, publish and witness the log | Across a tile boundary, published tiles and bundles match a full rebuild at each append and reproduce the signed root. After restart a witness checks a consistency proof from its last cosigned checkpoint without rehashing history and refuses shorter or conflicting histories. |
| <a id="log-04"></a>LOG-04 | Done | Prove log reconstruction and encoding | The [tile theorems](../SafeVote/Log/TileReconstruction.lean) equate roots, inclusion paths and consistency paths to the RFC tree for every admitted historical prefix, including successful sparse fetches from genuine tiles. The [canonicality proofs](../SafeVote/Log/Canonical.lean) reconstruct the exact bytes for each accepted full note and checkpoint, including extension and signature order, and reach the executable quorum verifier. |
| <a id="log-05"></a>LOG-05 | Decision | Set witness acceptance and close rules | [Chapter 7](spec/07-log.md) gives verdicts for zero and future times and explains disjoint quorums at thresholds of half or less. Checkpoint traces map the [witness model’s](../specs/witness.qnt) cursor, prefix and terminal close to repeated and conflicting closes. |
| <a id="log-06"></a>LOG-06 | Decision | Specify interoperable receipts and limits | An offline receipt example fixes entry, index, proof and checkpoint bytes and rejects substituted keys using independently trusted keys. Boundary vectors cover note, signature-line and consistency-proof budgets including the intake line, and reconcile `log.checkpoint`, `log.origin` and `log.tile` with [chapter 12](spec/12-verification.md). |

### Signatures

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="sig-01"></a>SIG-01 | Done | Verify current signatures | [Lean checks](assurance.md#format-2-signature-verification) match 7,325 published cases and edited-signature comparisons. Proofs cover fixed lengths and composition, with component keys separated across signature types. |
| <a id="sig-02"></a>SIG-02 | Open | Extend record signature coverage | The [signed-row controls](spec/signed-row-coverage.md) cover authentic, altered and wrong-signer cases for all 12 supported row types. The [ballot assertion](spec/webauthn-ballot-preview.md) and [enrollment preview](spec/webauthn-enrollment-preview.md) check a real ES256 assertion and bind the RP policy to both the locked election and the enrollment challenge. Finish the remaining draft row signatures and enforce the approved profile in witnessed ballot replay, returning credential.webauthn for a bad assertion. |
| <a id="sig-03"></a>SIG-03 | Done | Resolve signature encoding and identity rules | The [cross-host encoding fixtures](../tests/signature-encoding-fixture.ts) check uncompressed and hybrid EC keys and strict Ed25519 public and signature points. The [signed ballot test](../tests/SignedBallot.lean) exercises two valid ECDSA encodings of one statement in both orders. The [roll proof](../SafeVote/Format2/RollPrefix.lean) identifies the duplicate. |
| <a id="sig-04"></a>SIG-04 | Open | Prove signature verification | After [reviewing reusable proofs](crypto-reuse.md#signature-checks), Lean proves canonical DER decoding and connects each supported algorithm’s verification result to its specified procedure beyond structural checks. |
| <a id="sig-05"></a>SIG-05 | Open | Complete campaigns and measure optimization | [Reports](../tests/test_sig.ts) show 100,000 edited-signature comparisons each for SLH-DSA-SHA2-128s, 256s and the remaining four composites with no skips or unexplained differences. Matched single-core trials show lower two- and three-part verification costs with unchanged answers. |
| <a id="sig-06"></a>SIG-06 | External | Clear vector redistribution | For every [converted vector set](../tests/sig/vectors/) proposed for public distribution, record the applicable redistribution terms or written permission from the rights holder. Record exclusion from the public distribution for any set whose redistribution is unresolved. |

### Record and wire formats

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="wire-01"></a>WIRE-01 | Done | Bind integer ballots to the record | [Authenticated preparation](../SafeVote/Format2/AuthenticatedDraft.lean), completion and [roll replay](../SafeVote/Format2/RollHistory.lean) check ordered parts, styles, signatures and replacements. Lean proofs cover signed change positions, consecutive revisions and reissue effects. |
| <a id="wire-02"></a>WIRE-02 | Open | Complete roll and ballot proofs | The [roll-range checker](../SafeVote/Format2/RollRange.lean) recovers the pinned root from leaves and border hashes. The [signed opening-row checker](../SafeVote/Format2/OpenRow.lean) binds exactly k distinct roster signers and their ordered chunks to a supplied final stage, verifies the selected write-in slot and recovers its text. Finish by authenticating the stage, unit, layout and ciphertexts through a verified shuffle of counted ballots and completing curve ballot proofs with positive and altered vectors. |
| <a id="wire-03"></a>WIRE-03 | Open | Complete lifecycle and tally verification | Signed tests cover remaining [lifecycle rows](spec/08-lifecycle.md), authorization and order. Lean derives both [tally paths](spec/10-tally.md) from the closed audit, checks shuffles, openings and the cross-check, and proves which selected ballots contribute under explicit assumptions. |
| <a id="wire-04"></a>WIRE-04 | Open | Complete vectors and profile bindings | [Chapter 14](spec/14-test-vectors.md) supplies deterministic examples per chapter, a complete valid record and single faults for each refusal code. A matrix of the selected draft’s supported profiles shows consistent verdicts across the service, organizer and voter sites and five host clients. |
| <a id="wire-05"></a>WIRE-05 | Open | Exchange NIST election data | The [pre-election catalog](spec/04-definition-policy.md#import-an-election-catalog-for-review) preserves contests, options, styles and units. The [single-district results profile](spec/results-export-preview.md) generates schema-checked SP 1500-100 totals from pinned SVT1, verifies a detached canvass-quorum export signature and detects changed bytes. Finish the SP 1500-103 cast-vote export against verified opened ballots by audit ID and verify its signed digest. |
| <a id="wire-06"></a>WIRE-06 | External | Check the specification independently | A separate author implements the draft from the specification alone and runs [chapter 14](spec/14-test-vectors.md). Record the disposition of every discrepancy in acceptance, output and refusal, with corrected reruns for any errors. |

### Indexed admission replay

[Engineering notes](work-evidence.md#indexed-admission-replay)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="index-01"></a>INDEX-01 | Done | Establish indexed admission and exact reuse | [Scan proofs](../SafeVote/Format2/AccountScan.lean) cover ordered evidence, preserved accounts and the reference contract. [Signed comparisons](../tests/MultiAudit.lean) cover interleaved replacement and a nonvoter, and [prefix tests](../tests/test_prefix.ts) restrict confirmation reuse to the exact winning append. |
| <a id="index-02"></a>INDEX-02 | Done | Compare indexed and reference scans at scale | The [signed multi-unit comparisons](measurements/indexed-roll.md) cover all three replacement policies. The [compiled regression](../tests/IndexedRoll.lean) checks all 96 indexed accounts against reference replay and fixes the production reader’s first refusal across roll, ordered ballots and surplus evidence. |
| <a id="index-03"></a>INDEX-03 | Open | Measure longer histories before raising limits | [Linux trials](measurements/poll-load.md) cover both stores and report process memory at maximum amendments and revotes. Optimizations preserve exact confirmation reuse, divergent-history refusal and independent signer and archive checks. |
| <a id="index-04"></a>INDEX-04 | Open | Isolate concurrent upload memory | Compare both readers on one host and both stores under fixed verifier and database settings. Hold total bytes equal in sequential and concurrent [upload trials](measurements/poll-load.md#resource-boundaries). Report supervisor and service-tree RSS increases, separating buffering, decoding, verification, overlap and unexplained memory for two full uploads reserving 32 MiB. |
| <a id="index-05"></a>INDEX-05 | Open | Stream log and ceremony replay | Without buffering entire inputs, streaming tests match complete replay on tree roots, prefix verdicts, derived ceremony keys and refusals for divergent histories and malformed signed ceremonies. |

### Closing and public selection

[Engineering notes](work-evidence.md#closing-and-public-selection)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="close-01"></a>CLOSE-01 | Done | Select eligible ballots and compare completed records | [Canvass proofs](../tests/Canvass.lean) and [lifecycle tests](../tests/Lifecycle.lean) cover signed closes, decisions, last-eligible fallback and uniqueness. [Offline comparisons](clients.md#compare-two-completed-elections) distinguish conflicting histories with equal totals, renewed signatures and invalid partners. |
| <a id="close-02"></a>CLOSE-02 | Done | Compare independent records in the voter workflow | The [voter journey](../ui/compare/README.md#verify-signed-deliveries-from-two-sources) accepts the original independently retained request and two signed deliveries. The [offline Chromium and WebKit tests](../ui/compare/test-browser.ts) cover agreement, verified conflict, invalid partners, wrong pins, stale or missing evidence, and separately report source and witness times. Callers obtain the keys, time window and copies through their chosen sources. |
| <a id="close-03"></a>CLOSE-03 | Done | Connect decisions to private eligibility | The [private-to-public rehearsal](../tests/private-canvass.ts) opens salted registration commitments and follows a reviewed competing return to a signed canvass decision and the selected trackers. It distinguishes a genuine ruling on the wrong handle from the office’s private finding. The [lifecycle notes](spec/08-lifecycle.md) identify the exposed handle and public replacement links. |
| <a id="close-04"></a>CLOSE-04 | Done | Finish a hosted poll after a closing extension | The [signed SQLite and PostgreSQL rehearsal](../tests/test_schedule_install.ts) runs the normal supervisor through the authorized extension and new cutoff, verifies the SVC1 canvass and SVX1 tally under the original pins, and counts ballots from both intervals. Restart with signing keys disabled reproduces both files byte for byte. [Production and recovery procedure](spec/tally-wire.md#from-witnessed-admissions-to-a-final-packet) |

### Counting across definition changes

[Engineering notes](work-evidence.md#counting-across-definition-changes)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="amend-01"></a>AMEND-01 | Done | Recount across amendments | [Signed replay](spec/amended-tally-wire.md) follows rule changes and reissues through canvass and recount. [Restoration](../tests/test_mixed_amended_tally.ts) and [dispute](../tests/test_amended_dispute.ts) cases distinguish exclusion from selection with no surviving parts, with proofs tracing surviving totals to signed positions under opening assumptions. |
| <a id="amend-02"></a>AMEND-02 | Done | Compare amended records offline | [Delivery checks](spec/review-policy.md) and [browser tests](../ui/compare/README.md) cover conflicting decisions, count order, signed checkpoint times, quorum windows, delivery substitutions, cancellation and retry. |
| <a id="amend-03"></a>AMEND-03 | Decision | Set amendment timing rules | Election officials and counsel settle the [§4.10 table](spec/04-definition-policy.md#410-what-may-change-and-when) for the chosen jurisdiction. For each field and stage, specify permitted changes, signers, required evidence and effects on existing ballots, including wrong styles and units. |
| <a id="amend-04"></a>AMEND-04 | Open | Enforce agreed amendment boundaries | The [signed boundary tests](../tests/test_amended_close.ts) cover the lock, voting close and canvass close under the adopted [§4.10 rules](spec/04-definition-policy.md#410-what-may-change-and-when), including missing or changed attachments and an immutable-field change after canvass. After [AMEND-03](#amend-03) selects the remaining time-dependent permissions, replay signed changes on either side of each additional boundary and check the prescribed refusals. |
| <a id="amend-05"></a>AMEND-05 | Open | Rehearse independent record acquisition | Real acquisitions demonstrate independent operator identification, key distribution and rotation, refusal of substituted keys and calibrated clock checks for each quorum separately from file-selection times. Interrupted retries follow documented challenge-consumption rules and distinguish unavailable sources from failed verification. |
| <a id="amend-06"></a>AMEND-06 | External | Measure comparison on physical phones | Before voter integration, repeat the [cancellation trial](../ui/compare/README.md#measure-cancellation-and-retry) on physical phones. Report process memory, worker cancellation, return to idle and retry separately from Wasm linear memory. |

### Integer tally after canvass

[Engineering notes](work-evidence.md#integer-tally-after-canvass)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="tally-01"></a>TALLY-01 | Done | Verify and profile integer recounts | [District cases](../tests/districts-fixture.ts) and [Lean proofs](../SafeVote/Format2/TallySound.lean) cover signed groups, count orders, selected columns and turnout. [Desktop profiles](shared-core.md#reuse-checks-for-admitted-coordinates) measure public power reuse and removal of redundant membership checks for proven coordinates. |
| <a id="tally-02"></a>TALLY-02 | Open | Evaluate multiplication and cross-contest reuse | Run `node wasm/benchmark-tally.ts --compare BASELINE.wasm 4 16 64` in both orders on identical evidence and report timings and verdicts. Changed-key cases prevent table reuse across different authenticated keys, and missing admission proofs require independent membership checks. |
| <a id="tally-03"></a>TALLY-03 | Done | Measure mixed styles and revotes | All 16 fresh Chromium and WebKit workers matched native Lean and the independent expected tally on one signed mixed-style record with replacements. [Paired measurements](measurements/tally-mixed-styles.json) cover both execution orders and both backends. The [benchmark](../wasm/README.md#mixed-styles-and-replacement-ballots) records the workload and timings. |
| <a id="tally-04"></a>TALLY-04 | External | Measure recounts on phones | Before changing defaults, phone reports identify the device and matched evidence, compare timings in both execution orders and confirm equal verifier results. |
| <a id="tally-05"></a>TALLY-05 | Done | Prove last-eligible selection after amendments | The [amended canvass theorem](../SafeVote/Format2/AmendedCanvassSource.lean) identifies the latest eligible receipt for its handle before the signed close. The [collector theorem](../SafeVote/Format2/AmendedSum.lean) characterizes each counted input by this selection and its retained contest. Both run through the independent kernel. |

## Private replacement and selection

[Engineering notes](work-evidence.md#private-replacement-and-selection)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="priv-01"></a>PRIV-01 | Open | Hide replacement links | Repeat the [paired elections](../tests/privacy-worlds.ts) with turnout, checkpoint times and totals fixed. Show why neither a public observer nor a [receipt holder](../tests/test_receipt_privacy.ts) can identify who returned, even when neither ballot counts. |
| <a id="priv-02"></a>PRIV-02 | Open | Authenticate private selection inputs | Verify the roll, grant intervals and receipt times against independent evidence. Tests reject substituted voter associations, conflicting grants and altered times that would change the effective return. |
| <a id="priv-03"></a>PRIV-03 | Open | Cover competing channels | Extend the [witnessed inventory check](private-replacement.md) across channels. Fixtures agree with the independent selection rules under competing priorities and reject missing, duplicate or extra returns, including superseded ballots. |
| <a id="priv-04"></a>PRIV-04 | Open | Prove the tally without disclosing selection | Specify how anyone can verify that the encrypted tally follows from the complete witnessed inventory and selection rules. Show that omitted losers and changed contributions fail verification without publishing individual decisions or replacement links. |

## Long-term secrecy of the ballot

[Engineering notes](work-evidence.md#long-term-secrecy-of-the-ballot)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="secrecy-01"></a>SECRECY-01 | Done | Explain each ballot type’s guarantees | The [five ballot designs](spec/13-trust.md#what-each-ballot-design-lets-you-check) explain which records a voter can check, who could recover a vote later, and the count and custody assumptions for each design. The running integer sum profile uses the discrete-log seal. The other four designs have explicit proof and custody requirements. |
| <a id="secrecy-02"></a>SECRECY-02 | Decision | Choose a prototype and its custody rules | Record whether to develop shared openings for totals first and why. For that design, specify where envelopes reside and when holders destroy keys and pieces. |
| <a id="secrecy-03"></a>SECRECY-03 | Open | Demonstrate shared openings for totals | Produce a worked election with classical and post-quantum envelope protection, publicly checked sums and one counted set per contest fixed before sums appear. State what Lean can verify, test changed sums and subsets, and report phone costs by device and holder count. |
| <a id="secrecy-04"></a>SECRECY-04 | Open | Resolve bad shares and protect counts | Prove how anyone can recompute a disputed share and quantify the required key list. Justify the holder check against a voter who can compute discrete logarithms during the election and would otherwise change totals. |
| <a id="secrecy-05"></a>SECRECY-05 | External | Review the secrecy arguments | An independent cryptographic review records which claims in the five-design comparison hold, including whether the proposed holder check protects totals during a group break, and identifies remaining assumptions and attacks. |
| <a id="secrecy-06"></a>SECRECY-06 | Open | Evaluate a private store of openings | Map the primary construction to the format’s groups and individual openings. Document unsupported operations, public checks and the guard and destruction rules needed because a copied store plus a later break exposes every ballot. |
| <a id="secrecy-07"></a>SECRECY-07 | Open | Verify both halves of a hybrid seal | Demonstrate on a phone a proof that both halves encode the same mark and give a publicly checkable opening of the post-quantum total. Verification examples reject inconsistent halves and incorrect holder contributions. |
| <a id="secrecy-08"></a>SECRECY-08 | Done | Assess anonymous voting rights | The [anonymous eligibility assessment](private-replacement.md#can-someone-prove-eligibility-without-identifying-themselves-when-casting) compares blind issuance and hidden roll membership. It identifies who sees enrollment and casting, how metadata can link them, and the conflicts among duplicate detection, publishing participation and cancelling a previously cast ballot. |

## Choices an election authority makes

[Engineering notes](work-evidence.md#choices-an-election-authority-makes)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="rule-01"></a>RULE-01 | Decision | Classify authority choices | Map each choice in the selected draft to fixed, registered or reserved values. Link each changeable field to its [amendment rule](#amend-03). |
| <a id="rule-02"></a>RULE-02 | Open | Complete the choice registry | The [registry coverage table](spec/rule-registry-coverage.md) maps every active test-profile rule row to voter wording in two languages and signed or pinned examples. [Reader and display tests](../tests/test_rule_registry.ts) exercise accepted choices, refusals and unsupported rows. Finish the assumptions, voter sentences, positive and negative vectors and refusal codes for the remaining draft-registered options, including open tally, shuffle and second-device checking. |
| <a id="rule-03"></a>RULE-03 | Done | Derive and show the same rules everywhere | Lean includes every [ordered §4.13 rule](spec/04-definition-policy.md#413-the-rules-of-an-election) from the checked current definition in the [ballot presentation](spec/private-choices.md#ballot-presentation). The voter hosts match the original pins, bind the selection to the full presentation and refuse unsupported rules before preparation. The [signed host cases](../tests/test_draft_host.ts) and [hosted journey tests](../tests/test_hosted_voter_session.ts) check both languages and distinguish public checks, signed officials’ statements and promises. |
| <a id="rule-04"></a>RULE-04 | Done | Apply amendments before sealing | The [signed fixtures](../tests/test_definition.ts) check the adopted stages, roll compatibility and invalidation when a choice changes identity under the same ID. The [voter walkthrough](../ui/draft/test-browser.ts) exercises a stale review, shows the effective changes and their effects, and requires fresh selections before sealing. [AMEND-03](#amend-03) tracks the outstanding policy decisions. |
| <a id="rule-05"></a>RULE-05 | Decision | Assess proposed cryptographic options | Before implementation, record whether public verification remains possible for hidden replacement, a second-device check without transferable evidence, mailed codes, delegation, weighted voting and results without individual openings. Identify unresolved proof or delivery assumptions for each. |
| <a id="rule-06"></a>RULE-06 | Open | Exercise every registered combination | Enumerate valid combinations from the registry and run a small election under each. A coverage report identifies missing or failing combinations and excludes them from live use. |
| <a id="rule-07"></a>RULE-07 | External | Check preset rules against local law | Start with a state-by-state legal table for US military and overseas voting. For each proposed municipal, primary, union or association, shareholder and European public election preset, cite the governing law and identify required and unsupported choices. |
| <a id="rule-08"></a>RULE-08 | Open | Encode legally reviewed presets | Publish the registered choices for each supported authority with their legal mapping. Definition tests show each preset expands to its reviewed rules and cannot override fixed requirements. |

## Interfaces

[Engineering notes](work-evidence.md#interfaces)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="ui-01"></a>UI-01 | Done | Recover device signing safely | The [terminal crash and recovery test](../tests/test_voter_resume.ts) spends the grant, kills the process before packet storage and refuses a second signature. With a saved packet, a replacement terminal recovers the exact submission and receipt without a signing key. [Registration changes](../tests/test_holder_refresh.ts) and [restored grants](../tests/test_device_vault.ts) are covered. |
| <a id="ui-02"></a>UI-02 | Open | Authenticate delivery and restart independently | Replace manual enrollment and assignment exchange with authenticated delivery and reject substituted files before activation. A recovery rehearsal authenticates the custodian and history delivery independently of the voting service, requires separate restart authorization and preserves the signed packet and conflicting histories. |
| <a id="ui-03"></a>UI-03 | Done | Retire stale account reviews across windows | The [two-window journey](../tests/test_organizer_account.ts) in Chromium and WebKit simulates the provider’s return and blocked or dropped notifications. Old reviews clear without refocusing. Stale approval sends no request and notification payloads carry no account reference. |
| <a id="ui-04"></a>UI-04 | Decision | Authenticate translations of election text | Specify how an authority supplies authenticated translations tied to the signed questions and choices. Include what the voter sees when a translation cannot be authenticated. |
| <a id="ui-05"></a>UI-05 | Done | Localize organizer journeys | The [organizer journey](../tests/test_organizer_review.ts) covers English and Spanish setup, review, lost-reply recovery, keyboard focus, plurals and UTC dates in Chromium and WebKit. [Operation tests](../tests/format2-origins.ts) check reissue, close and verified totals with unchanged signed text. |
| <a id="ui-06"></a>UI-06 | External | Check wording and accessibility with voters | Report how Spanish-speaking voters interpret voting, receipt and comparison instructions. Test interrupted-vote comparison and replacement receipts on physical phones and with assistive technology, including spoken observer findings, correcting bad files and keeping both codes and disagreement evidence. |
| <a id="ui-07"></a>UI-07 | Open | Deliver native views on shared logic | Swift and Kotlin walkthroughs reproduce the practice journey with decisions in the shared session. Document whether a common toolkit is now justified and, if selected, run that journey through it on each supported platform. |
| <a id="ui-08"></a>UI-08 | Open | Finish the film soundtrack | Render a score composed for the five-step film’s current length. Demonstrate the current narrator through `make video-sound` or retain [tested instructions](../video/audio/README.md) for the separate command and Runway routes. |

## Verifier and proofs

[Engineering notes](work-evidence.md#verifier-and-proofs)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="proof-01"></a>PROOF-01 | Decision | Specify the adaptive hash model | Document the oracle, how queries may depend on earlier outputs and why the model applies to the verifier’s challenges. Distinguish these assumptions from the existing count of outputs for fixed targets. |
| <a id="proof-02"></a>PROOF-02 | Open | Bound false acceptance under that model | The [finite experiment](../SafeVote/Format2/ChallengeCount.lean) proves the exact one-draw probability and a 2n/2²⁵⁶ bound for n independent uniform answers when targets depend only on earlier answers. Finish by justifying the hash model and covering fresh and repeated inputs and collision alternatives for all guardian and selection challenges in ordinary and amended verification, including surviving option identities. |
| <a id="proof-03"></a>PROOF-03 | Done | Check canonical admission encoding | [Three Lean theorems](../SafeVote/Format2/AdmissionCanonical.lean) establish byte-for-byte re-encoding for every successful SVA1 read and connect the bytes to a verified report. The [independent replay](../scripts/export-proofs.lean) requires all three results by name. |
| <a id="proof-04"></a>PROOF-04 | External | Identify what Lean does not establish | An assurance review records the scope and assumptions of independent evidence for ballot secrecy and compiler correctness. Keep both outside the kernel’s claims about the verifier. |
| <a id="proof-05"></a>PROOF-05 | Decision | Set protocol refusal priorities | The [admission-prefix order](spec/tally-wire.md#structural-refusal-order-for-the-admission-prefix) fixes position, duplicate and attachment precedence there. The [signed ceremony control](../tests/test_tally.ts) checks that swapping two known entries returns ceremony.incomplete. Finish by specifying precedence across complete-record sections in [the verification procedure](spec/12-verification.md), including the expected first refusal for an early duplicate and a later malformed count entry. |
| <a id="proof-06"></a>PROOF-06 | Done | Check refusal priorities independently | The [SVT1 structural rules](spec/tally-wire.md#structural-refusal-order-for-the-admission-prefix) order faults by log position and give the tie rule within a row. The [independent oracle and replay](../tests/fuzz/README.md#which-fault-should-the-verifier-report-first) check all 837 first refusals and 63 complete acceptances across 900 signed cases on native Lean and Lean/Wasm, plus both directions of the attachment tie. |
| <a id="proof-07"></a>PROOF-07 | Done | Replay failures and races on real stores | The [guarded close replay](../specs/mbt/guarded-close.ts) matches 147 states in thirteen traces to real SQLite commits and Lean-verified voting responses. The two-caller test checks the retained winner through failed retention, a deferred primary commit failure and failed acknowledgment. Restart and five unsafe transitions are covered. |
| <a id="proof-08"></a>PROOF-08 | Open | Review the candidate’s rule changes | For the selected preview diff, map changed rules to premises, replay the affected proofs and correct unsupported claims. Link the reviewed diff and results. |
| <a id="proof-09"></a>PROOF-09 | Done | Resolve the SHA-256 proof split | The [upstream replay](../third_party/README.md#replaying-the-upstream-round-proof) on macOS arm64 exhausted the independent checker’s default stack. The split proof passed both comparisons with byte-identical generated C. Retain the split for this toolchain. |
| <a id="proof-10"></a>PROOF-10 | Done | Read back producer output | The [Lean encoders and checked readers](../SafeVote/Format2/ReportReadback.lean) recover the SVC1 canvass, the SVX1 tally rows in order and the SVO1 opening bodies under packet limits. Five named roots replay independently. The [cross-language test](../tests/test_report_readback.ts) compares five signed fixtures byte for byte. |

## Intake and services

### Voter recovery

[Engineering notes](work-evidence.md#voter-recovery)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="voter-01"></a>VOTER-01 | Done | Verify observer evidence and remember approvals | [Signed approval cases](../tests/test_observer_approval.ts) check native and Wasm verdicts. [Both browsers](../tests/test_concurrent_cast.ts) remember an approval on request, check linked updates after reload, flag rollback and preserve conflicts and retries when evidence ages or the service fails. |
| <a id="voter-02"></a>VOTER-02 | Done | Pause local distribution | The [office rehearsal](observer-notices.md) distinguishes conflicting successors from repeat signatures and stops distribution on a recorded pause. The 85-state replay covers four process interruptions under one account. |
| <a id="voter-03"></a>VOTER-03 | Decision | Resolve disputed or missing office decisions | Name who protects the registers and resolves conflicting successors. Work through withheld revisions, interruption before the first durable pause and loss of the pause authority, preserving conflicting decisions and refusing to infer clearance or recreate missing files. |
| <a id="voter-04"></a>VOTER-04 | External | Deliver current approvals independently | A restore drill shows the distributor cannot replace the pause database or interlock and rolling back local registers cannot lift a pause. Voters receive current fingerprints, revisions, status and pause alerts separately from a still-valid old handout. |
| <a id="voter-05"></a>VOTER-05 | Done | Establish observer freshness and revocation | The [connected rehearsal policy](spec/observer-history.md#freshness-policy-for-a-connected-rehearsal) fixes the clock, age/skew limits, office withdrawal and independent current-approval channel. Worked cases cover corrections, key compromise and unseen or conflicting heads. [Signed time-window tests](../tests/test_observer_recency.ts) exercise both boundaries. Election authorities select their deployment profile. |
| <a id="voter-06"></a>VOTER-06 | Done | Reserve one disputed replacement | [Both database rehearsals](spec/interrupted-recovery.md#rehearse-one-reservation) enforce timing and preserve the spent approval across interruptions. They assume authenticated decisions and stop before signing. |
| <a id="voter-07"></a>VOTER-07 | Decision | Authorize or decline another ballot | Name decision issuers, authentication, consent, expiry, freeze, appeal and retention rules. Cover forks, missing packets, late or outstanding requests and loss of a replacement key without reversing a prior void or treating absence as permission. |
| <a id="voter-08"></a>VOTER-08 | Done | Continue a disputed replacement after handover | The [PostgreSQL rehearsal](../deploy/postgres/test-displacement-handoff.ts) stops after a spent approval without a primary slot. A matching reservation, retained decision, fence and explicit successor authorization allow continuation. An acknowledged change allows private lookup only. |
| <a id="voter-09"></a>VOTER-09 | Done | Resolve competing cases for one revision | The [stopped preview policy](spec/interrupted-recovery.md#when-two-cases-name-the-same-ballot) allows one replacement and only the winning case’s private lookup. [Six traces](../specs/mbt/displacement-cases.ts) matched all 62 states on SQLite and PostgreSQL, covering both orders, interruption and a later head while retaining both cases. |

### Voter keys and eligibility

[Engineering notes](work-evidence.md#voter-keys-and-eligibility)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="key-01"></a>KEY-01 | Done | Resume a terminal key or recover a receipt | [Resume tests](../tests/test_voter_resume.ts) cover partial saves and keyless receipt recovery. [Checkpoint tests](../tests/test_device_resume.ts) cover competing restored folders and missing checkpoints. Rolling back all three stores can still permit another signature. |
| <a id="key-02"></a>KEY-02 | External | Protect signing decisions independently | Restore both local folders after an interrupted signature. Evidence outside the voter’s backup and administration must distinguish a known result from an unresolved call and prevent repeat signing, including when the checkpoint is missing or substituted. |
| <a id="key-03"></a>KEY-03 | Done | Unlock the assigned key on the device | The [local passkey rehearsal](../scripts/dev/holder-platform.md) unlocks a separate assigned signing key after independent enrollment approval. The [Chromium platform test](../tests/test_platform_device.ts) refuses the wrong assignment, a replay and missing user verification. Cancelling leaves the original saved ballot recoverable with its witnessed receipt. Physical device behavior is a separate observation. |
| <a id="key-04"></a>KEY-04 | Done | Consume approvals and recover exact bindings | [Crash tests](../tests/test_roster_crash.ts) preserve the challenge and signed revision together. The [binding replay](../specs/mbt/roster-binding.ts) blocks renewed enrollment after rollback and permits only an exact missing local binding against the reviewed custodian and protected roles. |
| <a id="key-05"></a>KEY-05 | Decision | Govern succession and shared eligibility | Name who approves and authenticates a successor, when the old key loses authority and how roster groups consult a common authority. Work through outstanding claims, cross-group challenge reuse and an unavailable authority. |
| <a id="key-06"></a>KEY-06 | External | Confirm every registrar decision | Deliver complete decisions independently to reviewers and authenticate the custodian’s latest checkpoint and claim time. A restore test exposes a withheld claim or withdrawal, altered time and older valid export before enrollment resumes. |
| <a id="key-07"></a>KEY-07 | Decision | Resolve incomplete enrollment and binding commits | A decision table assigns investigation of spent claims missing locally, torn bindings, lost independent decisions and conflicting copies. Account for possible prior device contact without recreating permission from a backup. |
| <a id="key-08"></a>KEY-08 | External | Keep role withdrawals effective | Restore the journal and role file together. A separately administered current role digest must prevent retired access and completion of a disputed poll binding. |

### Operator recovery

[Engineering notes](work-evidence.md#operator-recovery)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="ops-01"></a>OPS-01 | Done | Recover guarded admissions locally | [Signed races](../specs/mbt/revision-rival-runner.ts) and [restart tests](recovery.md#guarded-intake-rehearsal) on both databases preserve the winning reservation, signature and receipt, reconcile a committed append on the original writer and require matching freeze markers. |
| <a id="ops-02"></a>OPS-02 | Decision | Resolve uncertain admission signatures | A custodian procedure names who establishes the original signing outcome and what independent evidence suffices. Work through a retained note with an unresolved grant and the stop condition when no reply can be established. |
| <a id="ops-03"></a>OPS-03 | External | Transfer admission after primary or writer loss | With separate key and journal operators, interrupt [competing returns](../scripts/admission-witness-custody.ts) before and after reservation and reply saves. A timed transfer verifies current writer identity, all slots, signatures, clock and retries against independent records, blocks retired writers and unresolved calls, and reports deadline compliance. |
| <a id="ops-04"></a>OPS-04 | Done | Check partial counts and proposed replacements | [Count retries](../tests/count-recovery.ts) reuse saved signatures and the [PostgreSQL handoff](../deploy/postgres/test-frozen-handoff.ts) survives lost replies. [Preflight](../deploy/postgres/test-retained-count.ts) checks either original owner after a lost move reply under simulated isolation and leaves replacement authority unknown. |
| <a id="ops-05"></a>OPS-05 | External | Recover the original count signer’s result | After process death during local save, recover the original signer history, latest checkpoint and exact verified signature from separate custody without signing again. Reject a different same-key instance, a digest alone, another valid reply or an unresolved grant. |
| <a id="ops-06"></a>OPS-06 | External | Activate a restored count under independent control | For both lost-reply outcomes in the [stopped rehearsal](#ops-12), demonstrate that an independent authority keeps both original logins fenced across restart. Resume only with approval of the exact replacement and successor, then verify the final signed count. |
| <a id="ops-07"></a>OPS-07 | Done | Measure count traffic after handover | Three [disposable PostgreSQL measurements](benchmark.md#reconnecting-and-handing-over-a-count) varied counted voters and nonempty contest groups. Each verified the final tally through a signer reconnect and writer handover. Two full acknowledged prefixes explained the extra bytes over a matched uninterrupted run. |
| <a id="ops-08"></a>OPS-08 | External | Exercise native review privacy | Verify review visibility and clearing on hide on an unlocked Mac, retaining the hidden-page guard. Check iPhone switcher privacy and Android 15 and earlier activity, contrast and insets, confirming cancellation and app switching clear choices, including return to the same Android WebView. |
| <a id="ops-09"></a>OPS-09 | External | Qualify the Android release candidate | Authenticate retained JDK, SDK and build tools and verify Gradle’s actual runtime. Independent machines rebuild Wasm from the same commit. Require matching page digests and [byte-identical unsigned APKs](../ui/README.md#compare-two-unsigned-android-builds), and retain the passing [Android workflow](../.github/workflows/android.yml) for that commit. |
| <a id="ops-10"></a>OPS-10 | Decision | Limit delivery evidence | Exercise a disputed group with existing trackers and checkpoints. Identify unresolved claims and justify each proposed additional field against its privacy cost before collection, specifying permitted readers, deletion, separation from the public record and dispute handling. |
| <a id="ops-11"></a>OPS-11 | External | Measure remote count signing | Compare local and remote signing latency for the [same count workload](#ops-07), recording network conditions and verifying the same totals. |
| <a id="ops-12"></a>OPS-12 | Done | Reconstruct a stopped count | The [PostgreSQL rehearsal](recovery.md#check-a-replacement-after-a-lost-move-reply) restores four slots and five complete stages under both possible owners. [Controls](../deploy/postgres/test-retained-count.ts) reject conflicting evidence, a missing reservation or an unresolved grant. The archive is in memory and both writers remain stopped. |
| <a id="ops-13"></a>OPS-13 | Done | Recover an interrupted clock update after an extension | The [signed two-store recovery](../tests/schedule-clock-recovery.ts) interrupts the clock update at 225/235. Review checks the independently retained activation pin, refuses substituted history and leaves intake stopped. Exact repair and retry restore 235/235 while preserving the signed receipt and custody state. [Operator procedure](hosting.md) |

## Builds and releases

Treat the following three items as **open release requirements for election use**. A reviewer must be able to identify the approved source and every input, rebuild it without depending on a live supplier, and match the result to what voters and operators received.

### Fully vendored build chain

[Engineering notes](work-evidence.md#fully-vendored-build-chain)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="kit-01"></a>KIT-01 | Done | Verify retained core inputs | [Kit tests](release-kit.md) check source reconstruction, archive and package identities, compiler and runtime pins, and changes to prepared Wasm inputs. The offline macOS `--models` run at `3a5da748` matched all 44 manifest files. |
| <a id="kit-02"></a>KIT-02 | Open | Sign a complete input inventory | The [npm inventory checks](../scripts/kit_npm.py) resolve per-installation dependency edges and compare declarations and licenses against the retained tarballs. Two signed builder statements bind the [native CLI](../scripts/kit_verifier.py) to its actual linked modules, build recipe, release executable and retained compiler archive. The [browser module inventory](../scripts/kit_reactors.py) binds both Wasm modules, their normalized link inputs, math providers and shipped copies to the approved candidate manifest. For each remaining release artifact, complete the transitive graph across source and binary tools, runtimes, crypto, proofs/tests, scripts, generated data and fonts. Reject missing signatures, origins, versions, digests, available upstream signatures, licenses, patches or dependency links. |
| <a id="kit-03"></a>KIT-03 | Open | Restore the build environment offline | The [offline macOS cvc5 binding rehearsal](../tests/replay_kit_cvc5.py) uses the retained Clang, SDK headers, upstream binding source and pinned solver archive. Restore remaining OS packages, bootstrap tools, native SDKs, browser engines, CI actions, runner and container images, and mobile toolchains by digest. Demonstrate tar and gzip bootstrap and Android assembly with retained JDK, SDK, Gradle and Maven inputs. |
| <a id="kit-04"></a>KIT-04 | External | Confirm custody and redistribution rights | Independent custodians restore the retained NDK and verify it against a separately approved host digest. Withhold restricted SDKs without permission and list missing rights, unavailable source and external bootstrap tools as unresolved trust assumptions for each affected target. |
| <a id="kit-05"></a>KIT-05 | Open | Pass the clean offline build | On each supported host, bootstrap the release commit from the documented image with empty caches and networking disabled, verify the kit, replay proofs and `--models`, run release tests and retain all outputs. Missing, substituted or corrupt inputs must stop before use. |
| <a id="kit-06"></a>KIT-06 | External | Survive loss of the registry and mirror | Keep acquisition and updates outside compilation, with reviewed inputs in Git or an immutable, independently mirrored archive included in the kit. A separate custodian must repeat the clean build from a retained copy without either original source, using a separately held digest or approved signature. |

### Rigorous change management

[Engineering notes](work-evidence.md#rigorous-change-management)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="change-01"></a>CHANGE-01 | Done | Replay release evidence | [Tests](../tests/test_kit_change.py) cover distinct review keys, stopped files and permissions, challenge races, retirement, lost replies and changed-page refusal. The [historical audit](change-management.md#audit-an-earlier-release-after-replacement) verifies all five signatures and the prior report digest after removal without authorizing activation. |
| <a id="change-02"></a>CHANGE-02 | Decision | Assign release and emergency authority | Record separate proposing, specialist review, approval and deployment duties, including cryptography, proofs and election rules. The emergency procedure must identify who authorizes repairs and resumption, when to suspend voting, how to notify reviewers and how to reconcile state. |
| <a id="change-03"></a>CHANGE-03 | Open | Enforce the approved baseline | Protect branches and tags, require signed commits and bind each election to immutable signed software, inventory, configuration, migrations and deployed hashes. Promotion tests must reject unreviewed changes, stale approvals, unauthorized settings and artifact mismatches across code, tooling, dependencies, infrastructure and feature flags. |
| <a id="change-04"></a>CHANGE-04 | Open | Trace and recheck each change | For one named release, every request records rationale, requirements, threat assumptions, protocol and data compatibility, exact diff, specialist and independent approvals, test results and an exercised recovery plan. Demonstrate that a changed diff invalidates approval. |
| <a id="change-05"></a>CHANGE-05 | Open | Freeze releases and rehearse repair | Lock routine updates before opening while eligible voting continues. Under suspension, exercise rollback and forward repair, refusing resumption on any discrepancy in accepted ballots, witnessed checkpoints, revocations or freeze decisions. |
| <a id="change-06"></a>CHANGE-06 | External | Reconstruct deployment independently | Independent examiners verify actual key custody, live accounts, access lists and settings, then restore examiner records without reopening decided challenges. Append-only evidence outside deployment control must reconstruct normal and emergency releases from request to deployment, including exceptions, notifications, continuity and the resumption decision. |

### Independently reproducible builds

[Engineering notes](work-evidence.md#independently-reproducible-builds)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="repro-01"></a>REPRO-01 | Done | Compare builds under local control | [Mirror and attestation tests](release-kit.md#compare-signed-results-from-two-builders) matched 40 files at `914a555` with temporary keys on one Mac. The [Linux native comparison](reproducible-builds.md#linux-native-link-order) checked link order, relocation and a full rebuild. |
| <a id="repro-02"></a>REPRO-02 | External | Rebuild under independent administration | Two independent builders verify the signed kit, varying paths, clocks, locale, permissions and cache state. Retain a byte-for-byte match for each same-target build, covering the Linux native rebuild and relocation, directly linked CLI, library and runtime on two Macs, and unsigned Android and iOS applications. A difference keeps that target open until a corrected comparison matches. |
| <a id="repro-03"></a>REPRO-03 | Done | Block unexplained differences | The [named Linux and macOS builds](measurements/web-48804484877/README.md) match on all 37 web files. The [release review](change-management.md) checks the pinned peer manifest before signing or installing. [Refusal tests](../tests/test_kit_change.py) cover a missing path, different digest, wrong candidate and same-platform report. |
| <a id="repro-04"></a>REPRO-04 | External | Reproduce both container images | Retain Debian packages offline and verify the signed snapshots and three pinned release hashes. Before signing, [compare poll and provision images](../deploy/container/README.md#compare-clean-image-builds) built from one commit on fresh, independently administered BuildKit hosts, requiring identical commands, manifests, configurations and ordered layers. |
| <a id="repro-05"></a>REPRO-05 | Open | Publish signed build evidence | Each builder signs its provenance and artifact manifest. Publish the signed CI rebuild manifest and provenance for one named release, retaining source, toolchain and inventory digests, commands, comparisons, signed release decision and evidence linking compared unsigned payloads to exact signed or notarized distributions. |
| <a id="repro-06"></a>REPRO-06 | External | Check what reached users | Independently compare deployed binaries and applications against trusted release evidence. Retain the [served-file comparison](reproducible-builds.md#check-a-running-service) and show that a changed response fails verification. |

### Build performance

[Engineering notes](work-evidence.md#build-performance)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="build-01"></a>BUILD-01 | Done | Reduce proof memory and exercise parallel CI | The [macOS rerun](https://github.com/SafeVote/safevote/actions/runs/48779331734/job/149972250895) finished within its limit after a proof change preserving generated C and object bytes. [Parallel CI](development.md#continuous-integration) exercises both browser comparison orders, offline journeys and tally profiling. |
| <a id="build-02"></a>BUILD-02 | Open | Measure scheduling and caching | The [ten-push cohort](measurements/push-schedules-2026-12-11/README.md) reports runner minutes and time to each observed first failure for both schedules. Finish by retaining a fully warm run and a cold install on the same commit with cache records and timings from the [isolated core trial](../.github/workflows/core-cache.yml). |
| <a id="build-03"></a>BUILD-03 | Open | Compare verified model toolchains | Verify the checker itself before reuse and compare the same three model groups against three fresh installs, recording coverage, elapsed time and runner minutes. Pin Java and Apalache and pass the [TLA+ export comparison](../.github/workflows/models.yml) separately with isolated private loopback, keeping ordinary builds offline. |

## Readiness for a real election

[Engineering notes](work-evidence.md#readiness-for-a-real-election)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="ready-01"></a>READY-01 | Open | Demonstrate engineering readiness | Link each remaining [production readiness](../MASTER_PLAN.md#production-readiness) condition to a passing test or review for the release. An unresolved condition remains a blocker. |
| <a id="ready-02"></a>READY-02 | External | Complete the operational exercises | Election administrators, operators, accessibility specialists and security reviewers document the [readiness exercises](technical-readiness.md#engineering-gates-and-acceptance-exercises) against their stop conditions. Separate independently witnessed results from local tests and the [trust assumptions voters still face](how-it-works.md#what-still-depends-on-trust). |

## Decisions for the maintainers

[Engineering notes](work-evidence.md#decisions-for-the-maintainers)

| ID | State | Outcome | Finish when |
| --- | --- | --- | --- |
| <a id="policy-01"></a>POLICY-01 | Decision | Decide what becomes public | Record the maintainer’s decision on opening the repository, its date or triggering condition and whether to publish the supporting studies. A decision to keep it private completes this item. Verify the public reporting channel under [PREVIEW-02](#preview-02) before relying on it. |
| <a id="policy-02"></a>POLICY-02 | Decision | Set language and voting policy | Record which languages follow Spanish and who reviews election translations. Decide separately whether votes may be provable or recorded by name, then identify endorsed presets and the exact voter-facing wording for each. |
| <a id="policy-03"></a>POLICY-03 | Decision | Commission and fund reviews | Record the scope of outside examination of the protocol and code. Decide funding for legal review by jurisdiction, independent review of options needing new cryptography and tests of voter comprehension. |
| <a id="policy-04"></a>POLICY-04 | External | Obtain independent findings | Retain the outside examiner’s findings for both the protocol and implementation, identifying any agreed areas left unexamined. Internal tests cannot complete this review. |
| <a id="policy-05"></a>POLICY-05 | Decision | Select a pilot and settle format stability | Name the pilot partner and separately record the criteria and decision for declaring Format 2 stable. Pilot selection alone establishes neither format stability nor election approval. |
| <a id="policy-06"></a>POLICY-06 | External | Obtain pilot requirements | The [partner’s answers](technical-readiness.md#decisions-to-request-from-a-pilot-partner) supply synthetic examples and expected dispositions, independent role assignments, peak and outage expectations and disclosure rules. Capture them in fixtures, executable checks and measured thresholds. |
