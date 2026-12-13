# WIRE-04 organizer and voter pages

This matrix uses the Format 2 profiles at `83b482e3`. A page observation ends at the text, status, or downloadable artifact the person receives. The same election can also have a service verdict, a command-line result, and a Wasm worker result. Those checks have their own entries in the [conformance plan](14-test-vectors.md#conformance-plan).

## Hosted integer sum election

The ordinary SVT1 rehearsal opens one binary measure, issues a replacement and closes with two counted ballots. In the `--external-second` run the second voter uses a terminal. The primary and replacement voters use Chromium. The `--paired-second` run exercises a different enrollment handoff and ends before anyone casts. All three commands passed on macOS arm64 27.2.1 with Node 24.24.0 and Playwright Chromium at the guarded restart revision `c777f3b9`. The commands were `node tests/test_poll.ts`, `node tests/test_poll.ts --external-second` and `node tests/test_poll.ts --paired-second`. [Poll driver](../../tests/test_poll.ts) · [Pairing assertions](../../tests/paired-poll.ts)

| Person and action | Expected displayed result | Observed coverage |
| --- | --- | --- |
| Registrar and operator each register a passkey | Each account page displays its own account code. | All three modes compare the codes and require them to differ. |
| Registrar enters the election title and question, proposes the election, reviews the roster, then approves | The review panel shows manual timing, the pinned definition, roll and election code, and the approved roster handles. Approval displays a confirmation. | All modes compare the displayed pins to the organizer terminal. Both external enrollment variants also compare all three handles to the approved roster. |
| Second voter enrolls through the paired holder | The holder receives the verified assignment and code. Only the holder can use the assigned key. | The paired run checks the holder terminal and the organizer's refusal to supply the assignment or sign for that voter, before and after restart. Its voter page has no cast result to record. |
| Voter opens the assignment using its separate code, chooses a mark, reviews and seals it, then imports the signature | The page shows the signed question, request digest and recorded tracker. The saved receipt identifies the tracker and revision. | The default and external-second runs check the primary vote in English and replacement in Spanish. The request digest matches the downloaded bytes. The receipts name revisions 1 and 2. |
| Registrar authorizes reissue for the displayed voter handle | The panel shows the pinned election, current record size and target. Confirmation enables download of the updated admission history. | The default and external-second runs check the target and size 8, then independently replay the downloaded history at size 9 with one replacement. |
| Operator reviews and confirms the count | The panel reaches the completed state, shows 2 counted ballots, Yes 0 and No 2, and offers the signed tally. | The default and external-second runs check both displayed columns, both counted trackers and the excluded original against the downloaded record. |
| Voter checks a saved receipt against the closed record | The checker shows the original receipt as excluded, and the replacement and other voter's receipts as counted. | The default and external-second runs open all three in the offline receipt page and check each displayed status. [Receipt checks](../../tests/format2-browser-voter.ts) |

The default run also exercised the second voter through the browser to the displayed tracker and downloaded revision-1 receipt. After a service restart and operator handover the operator page reproduced the same final tally bytes. The registrar’s revoked session lost access to its operation. [Role and restart checks](../../tests/test_poll.ts)

## Other supported profiles and attached operations

| Profile or operation | Applicable page action and expected result | Evidence and remaining observation |
| --- | --- | --- |
| Amended integer sum, SVX1 | On the offline receipt page, load the amended record and a saved receipt. Display surviving contest `city` for one ballot, and a selected ballot with no surviving parts for another. A wrong total displays `tally.combine` and clears the previous contest. On the hosted voter page for a closing extension, show the updated deadline from the signed history. | Chromium and WebKit passed the [receipt page cases](../../ui/receipt/test-browser.ts) under `make receipt-test`. Chromium and WebKit displayed the original and revised signed deadlines in English and Spanish in [the voting-hours rehearsal](../../tests/test_voter_hours.ts). Both engines also carried an [organizer-approved schedule](#from-schedule-approval-to-two-offline-receipts) through an extension, the operator’s count and two offline receipt checks. |
| Integer records with platform voter credentials, test RP | The organizer opts into a mixed policy. A voter reviews, signs and casts using the current key, then checks the receipt after counting. | Both browser engines passed the [setup and hybrid cast tests](#mixed-credential-assignment) in separate elections. The offline page also showed the counted tracker, revision and signed checkpoint for the [retained platform vote](wire-client-matrix.md#mixed-credential-final-replay). It distinguished a missing tracker from a wrong revision and refused a substituted pin. The [replacement passkey rehearsal](#vote-with-a-replacement-passkey) ran in Chromium. The [full poll](#one-election-from-roster-approval-to-the-count) also passed in Chromium. |
| Integer open count, SVU1 | Check the first and replacement receipts locally. Report a wrong revision or missing tracker. Withhold a result if the signed tally fails. | Chromium and WebKit showed `excluded`, `counted`, `mismatch` and `missing` on the [exchange example](../../ui/receipt/README.md#try-an-open-count). The [browser replay](../../ui/receipt/test-browser.ts) showed `tally.totals` for a changed write-in and recovered when only the record was replaced. The [worker](wire-client-matrix.md#open-count-replay) also verifies aggregate totals and write-ins. The [organizer dashboard](#review-a-completed-open-count) displayed completed counts and [finalized a write-in count](#confirm-an-open-count) in both engines. Both engines also [approved a fresh election](#approve-a-fresh-open-election) and checked a receipt offline after the count. |
| P-384 contest preview | Review selections and check the public contest proof in the [local terminal](../../ui/curve-review/app.ts). | The [three terminal ballots](#p-384-terminal-review) passed their local checks. A hosted organizer election, voter cast and final count page are outside that preview. |
| Preset, second-device inclusion and signed exports | The corresponding commands check a pinned policy, return a witnessed inclusion result, or produce the signed export evidence. | The [preset](04-definition-policy.md#check-a-signed-election-against-a-preset), [second-device](device-inclusion.md) and [export](file-exports.md) routes have separate inputs. None of these command results establishes a displayed organizer or voter verdict. |
| Independent comparison of ordinary or amended records | A reviewer supplies pins, two files and optionally a witness window and signed deliveries. The offline page displays agreement, conflict or an incomplete check. | [Browser assertions](../../ui/compare/test-browser.ts) cover both record families, including a bad delivery on an otherwise matching pair. Chromium and WebKit passed these cases under `make wasm-compare-test`. |

## Operator confirmation after an extension

The [supervisor fixture](../../tests/test_schedule_install.ts) starts with a signed election and extends the closing time from second 200 to 250. It accepts one ballot before the extension and one during it. The [operator test](../../tests/schedule-browser.ts) opens the dashboard with a virtual passkey and reviews the definition pin, election code and ten-entry checkpoint before confirming the count. It compares the downloaded `record.svx` byte for byte with the operator’s signed result, then loads it in the standalone checker with networking disabled.

On 13 December 2026, both Chromium and WebKit showed two counted ballots and totals of `[2, 0]`. Each download matched the signed record. Both revision-one receipts identified `city` at the same 13-entry checkpoint. In both engines the [confirmation request](../interfaces.md#organizer-accounts-and-election-actions) carried the exact organizer origin and kept the dashboard query out of the referrer. The service reproduced the same result after restart.

Run after installing the [browser engines](../../wasm/README.md).

```sh
make poll-assets browser-install
SV_ENGINE=chromium node tests/test_schedule_install.ts --operator-page
SV_ENGINE=webkit node tests/test_schedule_install.ts --operator-page
```

### From schedule approval to two offline receipts

At `43d5f8c3`, Chromium and WebKit each ran a fresh election with Node 24.24.0. In the first browser session the organizer reviewed the library question, roster, schedule and election identifiers, then approved enrollment. The poll opened at second 100 with a signed close at 200. The test checked that the running poll used the approved definition pin and election code. [Organizer review](../../tests/schedule-setup-page.ts) · [Setup and pin checks](../../tests/test_schedule_setup.ts)

Two terminal voters drafted Yes ballots with Lean compiled to WebAssembly. The first cast at second 150. At that same second the supervisor installed a cited extension to 250, signed by the issuer and reviewer using the native Lean draft path from `264a7301`. The recorder stopped, activated the witnessed schedule and restarted. The second voter drafted against the amended history and cast at 225. The recorder refused an early close at 225. The organizer page covers initial approval here; the supervisor installs the extension through the service. [Ballot drafts](../../tests/schedule-setup-cast.ts) · [Supervised extension and restart](../../tests/schedule-setup-close.ts) · [Signed draft checks](../../tests/test_schedule_draft.ts)

At 250, a separate operator browser session confirmed the ten-entry checkpoint. Both engines displayed two counted ballots with totals of `[2, 0]`. The downloaded `record.svx` matched the signed tally byte for byte. With networking disabled, the receipt page found `city` selected for each revision-one receipt at the same 13-entry checkpoint. [Operator and offline receipt assertions](../../tests/schedule-browser.ts)

Run each engine against a fresh election.

```sh
make poll-assets browser-install
SV_ENGINE=chromium node tests/test_schedule_setup.ts
SV_ENGINE=webkit node tests/test_schedule_setup.ts
```

## Review a completed open count

At `5703f389`, the [assigned organizer page](../../tests/test_open_count_page.ts) displayed two independently signed SVU1 examples in Chromium and WebKit on macOS arm64 with Node 24.24.0. In each browser a passkey account saw the definition pin, election code and file digest. Both downloads matched the exact verified bytes.

| Signed example | Counted ballots | City columns in definition order | Write-ins |
| --- | ---: | --- | --- |
| Replacement | 2 | 1, 1 | None |
| Write-in | 2 | 1, 0, 1 | A received one vote |

An anonymous request received HTTP 401. A second signed-in account had no report or file. Reassigning the report invalidated the prior download address. After withdrawal the panel disappeared on reload. The [archive test](../../tests/test_open_count_archive.ts) refused changed totals and a substituted write-in name before assigning a report.

At `8bae4730` the supervisor started with the write-in record up to its final count. Native Lean checked the evidence and requested one count signature, then one witnessed checkpoint. The test callbacks returned the archived signatures for those exact requests. In Chromium and WebKit, the assigned organizer saw the write-in result above and downloaded a byte-identical file with SHA-256 `0a6753c894e5aa6b258ebd75428b1e16d6efa90fa7c3b827402c27b17976a93c`. [Supervisor finalization](../../remote/format2/open-operator.ts) · [Browser and download checks](../../tests/test_open_count_page.ts)

A separate native test signed the count again with the election’s fixed test keys. The count row matched the original. Later intake and witness timestamps produced a different final file with the same verified tally. A signature from an unrelated canvass key returned `row.signature` before the witness was called. This test requires the native Lean CLI and the OpenSSL 3.5 fixture signer. [Signing test](../../tests/test_open_count_signer.ts) · [Test authorities](../../tests/open-count-authorities.ts)

Run `make review-open-count` for the [guided example](../organizer.md#review-a-completed-open-count). To repeat the browser checks, use Node 24.24.0 with the pinned Playwright Chromium and WebKit engines installed. Run `make poll-assets browser-install build/fixture-openssl` and then `SV_ENGINE=chromium node tests/test_open_count_page.ts` and `SV_ENGINE=webkit node tests/test_open_count_page.ts`. The full journey from organizer setup through voting and production of the signed shuffle and opening evidence remains pending.

## Approve a fresh open election

At `388ae78b`, the [same-account walkthrough](../../tests/test_open_setup_page.ts) passed in Chromium and WebKit on macOS arm64 with Node 24.24.0. The organizer selected an open count and reloaded the review. Both pages retained the question, counting method, definition pin, roll pin and election code. After approval the test host enrolled three voters and [closed voting with zero ballots](wire-service-matrix.md#opening-and-closing-an-open-election).

The organizer checked the two election identifiers and the draft digest, confirmed the count and downloaded `record.svu`. The page, server response and native Lean replay agreed on zero counted ballots and totals of `[0, 0]`. The [setup command](../organizer.md#set-up-an-election-with-an-open-count) `make review-open-election` ends at enrollment. In a separate [launcher test](../../tests/test_organizer_review.ts) at 375 CSS pixels, the form and review fit without horizontal scrolling in both engines. The command printed by the launcher verified the saved seven-entry opening record. The [command tests](../../tests/test_roster_command.ts) refused each incompatible option before starting the service. The [session tests](../../tests/test_setup_session.ts) cover a changed tally method on reload and approval.

At `8de368b2`, Chromium and WebKit each passed both of these tests on macOS arm64 with Node 24.24.0. In each populated election the local Lean voter signed a ballot. The organizer confirmed the count and downloaded the record in the browser.

| Test | Expected and observed result |
| --- | --- |
| [Fresh setup and offline receipt](../../tests/test_open_setup_page.ts) | The first election counted zero ballots. A second election counted one Yes. In a separate offline browser context, Lean WebAssembly verified the downloaded record and showed the original tracker and revision as counted. |
| [Interactive launcher](../../tests/test_run_open_election.ts) | At 375 CSS pixels, a voter chose No in the terminal and confirmed the tracker. Pressing Enter early left the count pending. After organizer confirmation, the download matched `final.svu` byte for byte. Native Lean checked the original pins, totals of zero Yes and one No, and the counted receipt. |

Run `make run-open-election` to repeat the interactive walkthrough. At `4998c904` each browser also passed the [persistent intake check](wire-service-matrix.md#restart-the-open-election-recorder). The terminal voter still prepares the ballot.

### Prepare an open ballot in the browser

Use the default private Lean WebAssembly worker in Chromium and WebKit. Give each browser a fresh manual open election with the witnessed seven-entry history, original pins and enrolled hybrid voter. Present the approved measure. Choose Yes by its identifier, verify the review tracker, sign using the enrolled device, finish once and post the signed ballot to the SQLite voter service. Verify the returned history under the same pins and count the same tracker at checkpoint 17 with totals of one Yes and zero No. A different election code, a changed presentation and a bad signature must each fail. Cancellation and an attempt to reuse a finished review must produce no second submission. No seed or plaintext selection goes to the service.

This case exercises the browser worker and transport. The full voter page has its own interaction checks.

## Confirm an open count

At `85e71d8e`, the [dashboard test](../../tests/test_open_count_page.ts) ran in Chromium and WebKit on macOS arm64 with Node 24.24.0. Each organizer registered a passkey, reviewed the three identifiers, cancelled and returned to review. A reassignment before confirmation prevented signing. When the supervisor restored the original assignment, the organizer reloaded and confirmed. One new canvass signature and one witnessed checkpoint produced a signed file that native Lean independently verified. Repeating the same request returned the identical report without another signature. [Service responses](wire-service-matrix.md#finalizing-an-open-election)

The [guided walkthrough](../organizer.md#finalize-an-open-count) also prepares a fresh signed sum. At a 375-pixel viewport, both engines displayed the three values printed by `make finalize-open-count` without horizontal scrolling. Each downloaded file verified with the two original pins. The city contest had two ballots, totals of 1, 0 and 1, and one write-in vote for A.

| Fixed write-in rehearsal | SHA-256 in both browsers |
| --- | --- |
| Input reviewed before signing | `0f61ad5e071d960b12e70a750f1a67042a170f6a7f0244568a5c1ae39b1649a8` |
| Downloaded `record.svu` | `d8c9a28a818c6cd462a477d8dea8505e168347d1eca4771d61c22e47270ef125` |

## Mixed credential assignment

Chromium and WebKit passed both page tests. Each test creates its own election.

**Organizer setup (`7b0c506e`).** Run `node tests/test_organizer_review.ts` with `SV_ENGINE=chromium` and again with `SV_ENGINE=webkit`. With `--allow-mixed-test`, the organizer can select the mixed policy and review the ballot passkey domain, `vote.example.test`, before approving the registrar-signed roster. Dropping the selected policy from the approval request returned HTTP 409. After approval, native Lean verified the signed opening with three registrations and zero ballots. The test matched the signed credential list and domain commitment to the organizer’s selection. The default setup produced a hybrid-only definition. [Organizer page test](../../tests/test_organizer_review.ts)

**Voting with the original hybrid key (`f5f4ba45`).** Run `node tests/test_voter_hours.ts` with the same two engines. The voter opened the assignment, saw both signing key types in English and Spanish, selected Yes, reviewed the ballot and imported a signature from the assigned hybrid signer. The page displayed the recorded tracker and downloaded a revision-1 receipt. Native Lean independently found that receipt at the eight-entry checkpoint. A wrong definition pin stopped the voter before submission. After the signed key replacement, neither the stale original assignment nor an assignment with valid prior evidence but no private passkey ID could submit a ballot. The service received exactly one cast. [Ordinary voter page test](../../tests/mixed-hybrid-page.ts)

The [fresh election test](../../tests/test_platform_election.ts) uses the
organizer panels with preassigned roles in Chromium. The registrar checked
the voter ID, replacement key, effect on earlier ballots and checkpoint
before downloading `admissions.sva`. A separate test client obtained the
ballot assertion and submitted it to the [service](wire-service-matrix.md#fresh-platform-election).
The operator confirmed the nine-entry checkpoint, saw one Yes and zero No,
and downloaded `record.svt`. With networking disabled, the receipt page
showed revision 1 as counted and revision 2 as a mismatch. Both showed
the same twelve-entry checkpoint.

### Vote with a replacement passkey

At `bdba356d` on macOS arm64, `node tests/test_platform_election.ts --voter-page`
ran a fresh election with the same registrar and operator panels and the
[ordinary voter page](../../tests/platform-voter-page.ts). Playwright served
the voter bundle at `https://vote.example.test`, forwarding its requests to
the local poll. Chromium used a virtual device-bound ES256 authenticator.

| Action | Observed result |
| --- | --- |
| Open a retired assignment or a replacement without its private passkey ID | Each stopped before signing. |
| Use a different passkey registered on the same authenticator | The other key signed once. Lean refused the assertion and the page sent no ballot. |
| Cancel while the authenticator is waiting | No signature or submission. A fresh review showed a different tracker. |
| Sign with the active passkey | One signature, one cast, the reviewed tracker and a downloaded revision-one receipt. The private passkey IDs stayed out of the submission and request bodies. |
| Close and open the downloaded files offline | Native Lean verified the admission at size 9 against the final log at size 12. The [offline page](../../tests/platform-receipt-page.ts) showed the saved receipt as counted and revision 2 as a mismatch. The tally was one Yes and zero No. |

### One election from roster approval to the count

At `bc6e4d25`, [the packaged poll](../../tests/test_poll.ts) passed on macOS
arm64 with Node 24.24.0 and Chromium. Run [the organizer rehearsal](../organizer.md#exercise-a-voting-passkey-replacement)
to repeat it. The registrar and closing operator registered separate accounts.
The election code and definition pin stayed the same throughout.

| Action | Observed result |
| --- | --- |
| Approve the mixed policy and roster | The dashboard showed the pinned passkey site and all three handles from the [checked roster](../../examples/sv2/approved-roster.txt). Lean found three registrations and zero ballots. |
| Review the first voter’s replacement | Both review screens showed that earlier ballots stay eligible. The downloaded history contained exactly one replacement. |
| Reopen the poll under the same supervisor | The registrar’s change survived restart. The terminal declined to sign for the passkey. The voter paired the private authenticator ID with the checked replacement file locally. |
| Cast and close | After wrong-key and cancellation checks, the voter signed once with the active passkey and saved the receipt. The operator saw one Yes and zero No. Native Lean matched the counted tracker and revision 1. The offline checker showed the downloaded receipt as counted. |

Playwright supplied the enrollment assertion and local file pairing using
a virtual authenticator at the pinned test origin. This run covers the
software handoff. Physical authenticators require separate observations.

## P-384 terminal review

At `0491e20c` on macOS arm64 with Node 24.24.0, the [native review driver](../../ui/curve-review/native.ts)
checked all three layouts. The replay supplied `1` for each contest, then
sent `check` at the review screen. Each run displayed every contest in
order and finished with “Your practice ballot passed all checks.”

| Layout | Last progress message | Process status |
| --- | --- | --- |
| `demo` | 2 of 2 contests checked | 0 |
| `typical` | 28 of 28 contests checked | 0 |
| `longest` | 100 of 100 contests checked | 0 |

Repeat with the pinned Lean and Node toolchains. The [terminal regression](../../tests/test_curve_terminal.ts)
also covers cancellation, retry and editing the last contest.

```sh
lake build test-curve-review
node tests/test_curve_terminal.ts
for layout in demo typical longest
do
  case "$layout" in
    demo) count=2 ;;
    typical) count=28 ;;
    longest) count=100 ;;
  esac
  awk -v n="$count" 'BEGIN { for (i=0; i<n; i++) print 1; print "check" }' |
    node ui/curve-review/app.ts "$layout" || exit 1
done
```

## Interrupted votes

With `SV_ENGINE=chromium` and `SV_A11Y=1`, run each of the following commands in the same environment as the poll tests. The recorded results use the browser code at `c777f3b9`.

| Command | Expected result | Observation |
| --- | --- | --- |
| [`node tests/test_voter_hours.ts`](../../tests/test_voter_hours.ts) | Display the signed deadline before signing, including an extension. | Both English and Spanish displayed the original and revised times. |
| [`node tests/test_voter_retry.ts`](../../tests/test_voter_retry.ts) | Recover a saved signed ballot after interruption. Check deletion and rollback. | Recovery retained the exact signed bytes. Storage, deletion and rollback cases passed. |
| [`node tests/test_voter_office_check.ts`](../../tests/test_voter_office_check.ts) | Require fresh office approval before signing. | Rotation, withdrawal and cancellation passed. One approved ballot was recorded. |
| [`node tests/test_concurrent_cast.ts`](../../tests/test_concurrent_cast.ts) | After interruption, compare the signed histories independently. Preserve both ballots. | Chromium kept both ballots and compared the histories offline. It issued no receipt and sent no retry. |
