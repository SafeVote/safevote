# Format 2 service operations at `83b482e3`

This matrix freezes the service surface for the [WIRE-04 profile inventory](wire-profile-scope.md). A hosted recorder starts with a witnessed lock and handles admissions before the final tally exists. The file names SVT1, SVX1 and SVU1 below identify the eventual count. Each observation names the boundary actually exercised. Historical measurements retain their original revision. **Pending** means the cited evidence does not retain the expected outcome at that service boundary for that profile. An offline verification result can establish the validity of a returned record without establishing that a service produced it.

## Integer sum poll

The reusable adapter takes two election pins on every request and an expected head for writes. The standalone voter host mounts only the two voter operations. The organizer host grants replacement and count separately. The store has an additional recovery port for its supervisor. [Route dispatch](../../remote/format2/routes.ts) · [Service ports](../../remote/format2/service.ts) · [Voter host](../../remote/format2/voter-server.ts) · [Organizer grants](../../remote/organizer/format2.ts)

| Operation | Expected result for the positive and control cases | Observed evidence |
| --- | --- | --- |
| Voter reads `POST /api/head` | Return HTTP 200 with the witnessed size, root and history. A changed election pin gives 409 `stale-election`. | In the 24 requests/s trials, 62 SQLite and 45 PostgreSQL head reads completed. Both polls retained the one witnessed ballot after upload disconnects and retry. In the local HTTP rehearsal the valid read returned size 7 and a root matching native replay. Changing one hex digit of the election pin returned 409 `stale-election`. [HTTP rehearsal](../../tests/test_wire_service.ts) [Measured HTTP outcomes](../measurements/poll-load.md#desktop-trials-on-11-december-2026) · [Transport controls](../../tests/test_format2_voter_server.ts) |
| Voter submits or retries `POST /api/cast` | An admissible submission appends one entry and returns its witnessed history. An exact retry returns the stored history. A one-bit change to the signed ballot’s contest part gives 422 `cast-rejected`. | At second 100 the retained HTTP 200 returned the eight-entry history from a seven-entry lock. The mixed-load trials separately recorded 63 exact retries and 64 altered requests on SQLite, 58 and 45 on PostgreSQL. [Timed request and responses](../../tests/fixtures/wire-intake/observed.json) · [Load results and expected HTTP codes](../measurements/poll-load.md#desktop-trials-on-11-december-2026) |
| Scheduled intake refuses a cast | For the locked interval [100, 200), refuse a new reservation at 99, 200 and 201. If already frozen, report the freeze. | All three window requests returned HTTP 409 `outside-window`. The frozen request at 201 returned 409 `recording-frozen`. All retained the seven-entry root. The [local protocol trial](../../tests/test_timed_protocol.ts) separately records signed `intake.not-open` before lock and `intake.closed` after close. The hosted HTTP route returns unsigned errors. [Intake observations](14-test-vectors.md#intake-observations) |
| Registrar replaces a credential via `POST /api/replace` or its `/manage/api/replace` mount | The approved change at the expected head returns the witnessed extended history. On the organizer mount, a substituted target, credential or effect in `If-Match` gives 409 `stale-review`. | The two store trials confirmed an exact retry at row 256 for a signed history with 124 credential rotations. The trials preload the earlier rotations. The local organizer returned 409 `stale-review` when the request changed only the target, only the replacement credential digest (one hex digit), or only the effect. A voter head read returned the original seven-entry history byte for byte, and the witness received zero signing requests. The approved replacement returned 200 with a witnessed eight-entry history matching the next voter head. [HTTP rehearsal](../../tests/test_wire_service.ts) [SQLite and PostgreSQL trial scope](../measurements/poll-load.md#admission-at-the-256-row-limit) · [Replacement tests](../../tests/test_format2_service.ts) |
| Operator finishes via `POST /api/finish` or its `/manage/api/finish` mount | Freeze the expected head, close voting and canvass, and return the signed SVT1. Where the host supplies a report, also return verified counted ballots and totals. A stale head gives 409 `stale-head`. | The local dispatcher refused the seven-entry pre-replacement head with 409 `stale-head`. Closing the eight-entry head returned 200. Native verification of the returned SVT1 agreed with the HTTP report (zero counted ballots, totals [0, 0]). Repeating the close returned identical tally bytes. The port test also covers a repeat after signer retirement. [HTTP rehearsal](../../tests/test_wire_service.ts) The ordinary full-record vectors cover the recount separately. [Port test](../../tests/test_format2_service.ts) · [Record vectors](14-test-vectors.md#ordinary-and-open-counts) |
| Supervisor resumes interrupted recording | Resume the pending operation at its original reservation. A completed exact retry returns the same bytes. A conflicting or unresolved operation cannot create a second accepted return. | The two-store trials retained the exact accepted retry and reconstructed history at row 256. In the [SQLite HTTP test](../../tests/test_wire_service.ts), an unavailable witness caused 500 `service-failed` while the public history stayed at seven entries. The supervisor reopened the store with the original pins and recovered the approved replacement at position 7. A second resume found no work. Two HTTP retries returned the exact recovered eight-entry history with 200. The witness signed once. [Measured Linux results](../measurements/poll-load.md#measured-linux-results) · [Recovery port test](../../tests/test_format2_service.ts) |

Run `node tests/test_wire_service.ts` after building the native verifier to repeat the 12 December 2026 SQLite rehearsal on macOS arm64. It uses fresh test-election keys, the production voter HTTP host and the organizer dispatcher. Each organizer test listener supplies one preassigned local principal to the dispatcher; sign-in and account-binding coverage is tracked separately below.

### Local demo and organizer

Run `make poll-cli dev-web` and then `node tests/test_dev_server.ts`. The [loopback demo](../../tests/test_dev_server.ts) exercised all five POST routes on 12 December 2026. Each checkpoint below comes from a verified response.

| Request under `/api/` | HTTP result | Verified checkpoint size |
| --- | --- | --- |
| `start` | 200 | 7 |
| `sign`, then `cast` | 200 for each | 8 |
| `finish` after the first ballot | 409 `two-returns-required` | |
| `replace` | 200 | 9 |
| `sign`, then `cast` again | 200 for each | 10 |
| `finish` | 200 | 13 |

Lean confirmed each receipt at admission. With the original pins it found both revisions in the signed final record. The first was excluded and the replacement counted. The city totals were `[0, 1]`.

For a supervised poll, the organizer's GET operations are `/manage/session`, `/manage/reference`, `/manage/account-code`, `/manage/operation` and `/manage/review`. They expose session state, the caller's account binding or the caller's authorized operation/review. `POST /manage/propose` stages the exact proposal and `POST /manage/approve` approves its reviewed scope. Protected calls without a session give 401 `sign-in-required`. A changed or spent review on approval gives 409 `stale-review`. In two [ordinary SQLite elections](../../tests/format2-origins.ts), Chromium received 200 for proposal, review, approval and operation reads. The approved definition, roll and election code survived restart. Native verification gave city totals of `[0, 1]` in both elections. The profile-specific cases below need their own results. [Organizer host](../../remote/organizer/server.ts) · [Session and approval tests](../../tests/test_organizer.ts)

## Profile-specific paths

| Profile or attachment | Applicable operation and expected outcome | Observed evidence or boundary |
| --- | --- | --- |
| Amended integer sum (SVX1) | For the supported scheduled poll, the store installs one co-signed closing extension at the expected head. Separate authorization activates it. A voter can read the updated head and cast under the new schedule. A fresh reservation at the new close is refused. The operator can freeze and produce SVC1 and SVX1. | The [HTTP replay and archive checks](#voting-after-a-closing-extension) recovered the cast at 225 and distinguished a receipt retry from a new reservation at 250. Both stores reproduced the same SVC1 and SVX1 after restart. The separate 256-row trials cover retry and `limits.exceeded` on the next eligible submission. Other verifier-supported definition amendments have no general-purpose installation route. [Hosted extension and restart](schedule-amendments.md#what-the-hosted-poll-does-today) · [SQLite observation](../measurements/index-history-fd039707/sqlite-extended.json) · [PostgreSQL observation](../measurements/index-history-fd039707/postgres-extended.json) |
| Mixed hybrid/platform credentials (test relying party) | Approve the specific device change, refuse an assertion for a different tracker and accept the signed ballot at the expected head. | The [SQLite service replay](#platform-ballot-admission) checked the registrar capability and both public voter routes. The [adapter tests](14-test-vectors.md#witnessed-platform-ballot) also refuse a damaged witness signature with `log.signature`. The [fresh platform election](#fresh-platform-election) exercised registrar approval, platform casting and the signed final count. Separate [organizer and voter page trials](#mixed-policy-setup-and-hybrid-casting) cover setup and casting with the original hybrid key. |
| Integer open (SVU1) | Verify the encrypted sums, signed shuffle stages, guardian openings and ballot reports. Obtain signatures on the open counts and witness the full record. | The [supervised finalization](#finalizing-an-open-election) checked the two counts, signed the record and served the verified result and file to the assigned organizer. The [fresh setup](#opening-and-closing-an-open-election) reached a witnessed count with zero ballots. A [local voter](#from-one-vote-to-the-signed-open-count) checked the original receipt against a fresh signed count. The vote came from a local Lean process. The [voter HTTP service](#restart-the-open-election-recorder) returned the identical acknowledgment after reopening SQLite. |
| P-384 contest preview | A correctly repinned P-384 definition presented for end-to-end verification gives `class.unsupported`. No P-384 poll is provisioned for head, cast, replacement or finish. | The applicable check is at definition verification. Contest-proof measurements exercise individual parts. [Definition gate](../../SafeVote/Format2/Definition.lean) · [Definition suite controls](../../tests/DefinitionSuites.lean) |
| Independently pinned policy preset | Verifying the adoption or final count consumes the separate preset evidence. The hosted poll has no provision or tally endpoint for a bound preset. | The signed standalone examples verify their adopted terms. The ordinary hosted flow requires a definition without the preset. [Preset procedure and scope](04-definition-policy.md#check-a-signed-election-against-a-preset) |
| Second-device inclusion | The separate loopback `POST /api/check-inclusion` takes a 36-byte tracker/revision query. An available entry returns its signed packet. Missing entry, wrong revision, exhausted allowance or expired window gives the same empty 404. The offline client checks the returned signatures under the original pins. | The [HTTP replay](../../tests/test_wire_inclusion.ts) checked all three signed method lists with two downloads in 60 seconds. Lean verified nine signed packets, including the second fetch across SQLite restart and a separate fetch at second 74. All twelve refusals returned empty 404s, including expiry at second 75 with one download left. [Expected and observed responses](../../tests/fixtures/wire-inclusion.json) · [Method lists and service test](14-test-vectors.md#timed-inclusion) · [Service implementation](../../remote/format2/device-server.ts) · [Checker](../../tests/test_device_service.ts) |
| Results, participation, events, CVR and print | These are local file operations. The first three consume an SVT1. CVR and print consume an eligible SVU1. The service's finish response carries the tally. | The five reference file digests are available for offline comparison. No HTTP export dispatcher appears in the service route table. [Export file profiles](file-exports.md) · [Service routes](../../remote/format2/routes.ts) |

## Opening and closing an open election

At `fc0b5a0b`, the manual test profile used hybrid credentials and a two-option measure. The [setup test](../../tests/test_open_setup.ts) bound the reviewed pins to the enrolled keys and checked the seven-entry witnessed lock with `verify-open-admissions`. The ordinary close refused the open definition. With zero turnout, [the open operator](../../remote/format2/operator.ts) signed both closes and obtained a witnessed SVT1. The guardian response contained no groups. Lean verified the final SVU1 under the original pins with no shuffle units and zero votes for each choice.

A separate [populated close](../../tests/test_open_close.ts) used three existing signed submissions and one key replacement. The test witnessed the eleven entries, signed a voting close over eleven and a canvass close over twelve, then witnessed all thirteen. Two ballots counted, giving totals of `[1, 0, 1]` in the sum rehearsal. An invalid ballot signature returned `ballot.signature` before either close signer ran, even with a matching updated body digest and witness note.

To repeat both cases, run `make build build/fixture-openssl`, then `node tests/test_open_setup.ts` and `node tests/test_open_close.ts`. The [organizer walkthrough](wire-page-matrix.md#approve-a-fresh-open-election) covers approval through download for the empty case.

### One vote in a fresh open election

The [case agreed at `7176ca4e`](https://github.com/SafeVote/safevote/blob/7176ca4e/docs/spec/wire-service-matrix.md#opening-and-closing-an-open-election) passed at `2b003f3e` on macOS arm64 with Node 24.24.0. An enrolled device signed Yes under the approved pins. The [local test](../../tests/test_open_cast.ts) verified the first revision at position seven, the eight-entry witnessed checkpoint, both signed closes and a sum of one Yes and zero No. It issued only one witness request.

| Input | Observed result |
| --- | --- |
| Unrelated signing key | The test voter returned `ballot.signature` before emitting a ballot. |
| Changed contest part | Proposal and confirmation returned `ballot.part`. The original log still had seven entries. |
| Separately signed No from the same starting point with the Yes witness note | Confirmation returned `log.root`. |
| The same No submitted after recording Yes | Both operations returned `ballot.revision`. The log still had eight entries and the original Yes root. |

Run `lake build safevote test-open-draft` and `node tests/test_open_cast.ts`. The [recording commands](submission-wire.md#one-open-ballot) run locally. The next check continues with this same signed close.

### From one vote to the signed open count

Use the fresh Yes election above, with the same signed close, enrolled guardians, canvass key and original pins. The two closes must reach entry 10. The signed sum, two shuffle stages, two guardian openings, one opened-ballot report and one open count must reach checkpoint 17 in that order. Verify the final file independently with the original pins. Expect one counted ballot and totals of one Yes and zero No. A different guardian, altered evidence or an election without permission to sign these rows must fail. The local case ends when these checks pass. Persistent intake and casting from the browser have separate checks.

The [case agreed at `9e5db95d`](https://github.com/SafeVote/safevote/blob/9e5db95d/docs/spec/wire-service-matrix.md#from-one-vote-to-the-signed-open-count) passed at `eb0a7a0f` on macOS arm64 with Node 24.24.0. The [signed count test](../../tests/open-cast-count.ts) recovered the original closed record byte for byte. Its signed sum brought the record to 11 entries. The two mix rows brought it to 13, the two openings to 15, the ballot report to 16 and the signed count to 17. The public verifier found one Yes and zero No. The original receipt returned `counted` at the same witnessed root with no unchecked steps.

| Change to the rehearsal | Last operation reached |
| --- | --- |
| Wrong definition pin or election code | Lean refused the input before the first signature request. |
| Signing without opt-in or with the other guardian’s key | The first mix request failed. The host made no further requests. |
| Changed ciphertext in the first mix attachment | Lean returned `row.body-digest` before the final count or witness request. |

The commands above run both halves of the case. Run `lake env lean -DwarningAsError=true --run tests/TestShuffle.lean` to check the [shuffle producer](../../tests/TestShuffle.lean) separately. For one, two and three rows the ciphertexts and complete proofs matched the [independent fixtures](../../tests/test_shuffle_producer.ts) byte for byte. A proof replayed at a different stage failed with `proof.shuffle`. The [test ceremony](submission-wire.md#produce-a-signed-mix-unit) uses public guardian secrets on a single host.

### Restart the open-election recorder

Use the manual, automatically accepted integer open election above. Keep the same election pins, voter and witness across each restart. These cases cover persistent intake through the voter service. The browser voting page has its own check.

| Boundary | Required result |
| --- | --- |
| SQLite and PostgreSQL | Stop after reserving Yes and before signing. Reopen and resume once. A second resume finds no work. Exact and correctly re-signed retries return the original witnessed receipt. A different ballot at that position cannot replace it. Freeze the verified head. Reopen with the same frozen bytes. Refuse unrelated pins and opening an ordinary tally as an open one or vice versa. |
| Voter HTTP host on SQLite | Read the seven-entry lock. Refuse changed pins and a stale head with HTTP 409 before signing. Accept Yes with HTTP 200. Restart both store and listener. Return the identical receipt on retry with only one witness signature. Close the frozen history, verify one Yes and zero No, then verify the same receipt at checkpoint 17. |
| Supervised walkthrough | Reopen the voter's witnessed history before closing. Confirm the organizer download and counted No receipt under the original pins in Chromium and WebKit, then verify the frozen intake after exit. |

The [restart cases agreed at `32452592`](https://github.com/SafeVote/safevote/blob/32452592/docs/spec/wire-service-matrix.md#restart-the-open-election-recorder) passed on macOS arm64 with Node 24.24.0.

- At `9158b2f5`, [both stores](../../tests/test_open_store.ts) kept the seven-entry opening visible during interruption and refused to freeze a pending vote. Resumption signed once. A second voter advanced the log to nine entries. Both forms of the first retry returned the original eight-entry history even after freeze and restart. The rival submission failed and both cross-profile opens were refused.
- At the same revision, the [HTTP test](../../tests/test_open_wire_service.ts) observed `stale-election` and `stale-head` before the first witness call. The accepted response matched byte for byte after a listener and database restart. A fresh vote after freeze returned 409 `recording-frozen`. The signed count and original receipt verified at 17.
- At `4998c904`, the [guided walkthrough](../../tests/test_run_open_election.ts) passed in both browsers at 375 CSS pixels. The signed download counted one No. SQLite retained the exact eight-entry frozen history after the command exited.

Run `make open-election-cli hosted-install`, then `node tests/test_open_store.ts`, `./deploy/test-postgres.sh tests/test_open_store.ts` and `node tests/test_open_wire_service.ts`. The [store adapter](../../remote/format2/coordinator.ts) reopens the intake database with the original pins. Tests retain the same signers across restarts.

## Finalizing an open election

At `3f90f515`, the [guardian exchange](../../tests/test_open_sum.ts) replayed the exchange, merged districts, write-in and zero-turnout elections. The [producer](../../remote/format2/open-sum.ts) pools occupied cells per contest. Five sum statements matched the independent group and share data. All four sets of signed sums returned the exact framed statements. The distinct-district case used separate groups and its proofs failed the pooled request with `proof.share`.

| Test-mode operation | Required result and replay evidence |
| --- | --- |
| `prepare-open-sum` and `finish-open-sum` | Lean derives products from the witnessed close and checks external guardian shares against those products. [The operator test](../../tests/test_open_sum_operator.ts) rejected an unregistered guardian and swapped proofs before any signature. Only `rehearse-open-sum` generates shares with public test secrets. |
| `check-open-sum-prefix` | Require all sums in definition order, authenticated under the pinned canvass roster. A missing sum returned `tally.rows` and a substituted body returned `row.body-digest`. The ordinary and open commands rejected each other’s definitions. |
| `prepare-open-count` | The input is an SVU1 with an empty final note. After the signed sums and all signed units, append accepted open counts one at a time. [Four statements and three checkpoint texts](../../tests/test_open_count_draft.ts) matched the signed examples. [Lean proves](../../SafeVote/Format2/OpenCountDraftSound.lean) how each request binds the preceding rows. |
| `verify-open-tally` | The [operator](../../remote/format2/open-operator.ts) attaches the signed checkpoint and checks the complete record. An [earlier witnessed checkpoint](../../tests/test_open_operator.ts) returned `log.root`. The [fixed write-in election](../../tests/test_open_sum_operator.ts) retained the same closed history and signed mix units while producing new signatures on the sum, count and checkpoint. The verified totals were 1, 0 and 1 with one write-in vote for A. |

Run `make verify-exchange` for the public records. For the signing tests run `make build build/fixture-openssl` followed by `node tests/test_open_count_signer.ts` and `node tests/test_open_sum_operator.ts`. The test signer uses [OpenSSL 3.5](14-test-vectors.md#regenerate-signed-examples).

At `85e71d8e`, `GET /manage/open-count` returned the assigned definition, election and input digest. [Both browsers](wire-page-matrix.md#confirm-an-open-count) sent precisely those fields to `POST /manage/open-count/finish`. The [route test](../../tests/test_open_count_page.ts) observed 401 without a session, 403 for the wrong account or a sign-in older than 15 minutes, 409 for a replaced assignment and 200 after confirmation. A second POST returned the same report. The [job tests](../../tests/test_open_count_job.ts) also covered concurrent confirmation and lost signer replies. A failure left the file unavailable and the job retained that failure for the rest of its lifetime.

The supervisor keeps this job in memory. The [restart case](#restart-the-open-election-recorder) covers intake and the frozen history. Recovery of a partially signed count remains separate.

## Voting after a closing extension

The [scheduled election](../../tests/test_schedule_install.ts) moved the
close from second 200 to 250. SQLite and PostgreSQL both ran the same
[HTTP requests](../../tests/schedule-http.ts) on 12 December 2026.
The trial used an injected clock. The first cast deliberately loses
the custodian's acknowledgement after the winner has been retained.

| Second | Voter request | Observed response |
| ---: | --- | --- |
| 225 | Read the amended head | 200 with the signed nine-entry history |
| 225 | Cast during the extension | 500 `service-failed` after loss of the acknowledgement |
| 225 | Retry the exact ballot after recovery, then read the head | Both returned 200 with the same ten-entry history |
| 250 | Request the receipt again | 200 with that same history |
| 250 | Request a reservation for a different signed ballot without a stored receipt | 409 `outside-window`. Reading the head still returned the ten-entry history |

The operator's early freeze at 225 returned `still-open`. The supervised
close produced SVC1 and SVX1. Lean counted one ballot on each side of
the extension, for city totals of `[2, 0]` at checkpoint 13. Restarting
with the signing keys unavailable returned identical packets.

The [archive command](../../tests/amended-retention.ts) delivered the
verified tally at 250 and 300, withheld it at 249 and 301, and recovered
the archived bytes at 401 after removal of the office copy. This trial
uses the operator interface for closing and the command line for final
delivery. A [separate browser run](wire-page-matrix.md#operator-confirmation-after-an-extension)
confirmed the same extension through `POST /manage/api/finish` on the organizer
host. Chromium and WebKit both received HTTP 200 and the exact signed SVX1.

## Platform ballot admission

After `make build`, run `node tests/test_platform_service.ts`. The
[replay](../../tests/test_platform_service.ts) starts SQLite with the
seven entries from the [retained test election](wire-client-matrix.md#mixed-credential-final-replay).
It checks the approved enrollment statement before sending the signed change
to the registrar. The witness callback returns a retained signature only
when the requested checkpoint matches its original bytes.

| Operation | Observed result |
| --- | --- |
| Read `/api/head` before and after the registrar applies the device change | The history grew from seven entries to eight. Both signed roots matched the pinned values. |
| Submit a valid assertion for a different tracker to `/api/cast` | HTTP 422 `cast-rejected`. The recorder requested no witness signature and returned the same eight entries on the next read. |
| Submit the correct ballot at the same head | HTTP 200. The response and the next head matched the archived nine-entry history byte for byte. |
| Repeat the exact signed submission with the original head | HTTP 200 with the same history. The witness received no additional request. |

This replay uses the registrar directly and checks the [archived signed count](wire-client-matrix.md#mixed-credential-final-replay) separately.

## Fresh platform election

Run `make holder-platform-test`. At `6e6a40bd` on macOS arm64, the [Chromium test](../../tests/test_platform_election.ts)
ran a new SQLite election with a virtual ES256 authenticator. Local listeners
supply the two organizer identities. The organizer panels use the management
routes and the voter submits over HTTP.

| Request | Observed result |
| --- | --- |
| Confirm the wrong effect at size 7 | HTTP 409 `stale-review`. The head stayed at 7 and neither signer nor witness was called. |
| Confirm the reviewed `keep-earlier` replacement at `/manage/api/replace` | HTTP 200. Lean checked both signatures against the [reserved statement](submission-wire.md#match-a-signed-amendment-to-its-reservation). One signing request and one witness request covered the change and its retry. Both returned the same eight entries. |
| Sign for a different tracker after verifying the change | HTTP 422 `cast-rejected` at size 8. No new witness request. |
| Submit the signed ballot and retry | Both replies returned the same nine entries. Only the first submission needed a witness. |
| Close at size 8, then at size 9 | HTTP 409 `stale-head`, then 200 with one counted ballot and totals `[1, 0]`. The retry returned the same signed SVT1. |

The [native check](../../tests/platform-tally.ts) matched the nine-entry
admission root to the prefix of the twelve-entry final record. The
[offline page](wire-page-matrix.md#mixed-credential-assignment) read that
same download. Retries here use the same running service and valid permit.
The [negative controls](../../tests/test_platform_lifecycle.ts) also check
that a changed reservation or a damaged signature stops the change before
the recorder receives it.

## Mixed policy setup and hybrid casting

Chromium and WebKit each passed two separate rehearsals. Each test starts a fresh local election. [Organizer review](../../tests/test_organizer_review.ts) · [Hosted voter journey](../../tests/test_voter_hours.ts)

| Rehearsal | Observed service result |
| --- | --- |
| Organizer setup at `7b0c506e` | With `--allow-mixed-test`, the organizer selected the mixed signing policy and reviewed the fixed passkey site `vote.example.test`. Removing the choice from `POST /manage/approve` gave HTTP 409. Approving the displayed proposal gave 200. After a lost reply, reloading recovered the approved definition pin, roll pin and election code. Native Lean verified the signed history with three registrations and zero ballots. The signed definition allowed `voter-hybrid` and `webauthn-es256` and contained the independently calculated digest of the site policy. [Browser and signed definition checks](../../tests/test_organizer_review.ts) |
| Voter casts with the original hybrid key at `f5f4ba45` | An assignment with a changed definition pin stopped before any cast. With the correct assignment the voter selected Yes, downloaded the signing request and returned the original device’s signature. The page sent one `POST /api/cast`. Native Lean verified the revision-one receipt at checkpoint 8 with the tracker shown before signing. After a signed change to the platform credential at checkpoint 9, the page stopped both the stale original assignment and a replacement assignment missing the private passkey ID before another cast. [Voter, recorder and receipt checks](../../tests/mixed-hybrid-page.ts) |

To repeat these two journeys, run `node tests/test_organizer_review.ts` and `node tests/test_voter_hours.ts` with `SV_ENGINE=chromium`, then with `SV_ENGINE=webkit`. The organizer trial ends at the witnessed lock. The voter trial starts from a separate mixed lock and signs through the file exchange. The [fresh platform election](#fresh-platform-election) uses a dedicated client by default. At `bdba356d` the [ordinary voter page](wire-page-matrix.md#vote-with-a-replacement-passkey) also passed in Chromium. One witnessed change advanced the head from 7 to 8, one vote advanced it to 9 and the final count had 12 entries. The [combined organizer and voter rehearsal](wire-page-matrix.md#one-election-from-roster-approval-to-the-count) at `bc6e4d25` then used one approved roster and one election code throughout.

In that run the [supervisor](../../scripts/dev/platform-plan.ts) checked possession against the opening head. The registrar confirmed the change and the private journal committed its reservation before the two authorities signed. The [recovery test](../../tests/test_platform_lifecycle.ts) also reopened the journal and checked the saved amendment against its witnessed prefix. An exact retry returned the original result. Missing approval or a changed signed body stopped recovery. After the permit expired the operator could still close the poll.
