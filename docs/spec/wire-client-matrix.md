# Format 2 public client conformance

The five public clients share a verifier. This matrix checks whether each host passes the right bytes and pins to Lean and returns the expected result. The profile list was frozen at `83b482e3` in test mode. The rows below include later adapter results. Swift, Kotlin/JVM, Rust and Python load the host library. Node TypeScript invokes the local executable. Browser Wasm, the service and the voter and organizer pages have separate paths in the [profile inventory](wire-profile-scope.md). [Client entry points](../clients.md#host-clients)

| Profile and public operation | Swift | Kotlin/JVM | Rust | Python | Node TS |
| --- | --- | --- | --- | --- | --- |
| Integer sum, SVT1 recount and disposition | Host | Host | Host | Host | Host + direct |
| Integer sum, 13 ordinary and five district SVT1 packets | Passed | Passed | Passed | Passed | Passed |
| Amended integer sum, SVD1 definition and recording, SVA1 admissions, SVC1 canvass, SVX1 recount and receipt | Host | Host | Host | Host | Host + direct recount |
| Mixed/platform credential, witnessed SVA1 admission under the test relying party | Recorded + host | Recorded + host | Recorded + host | Recorded + host | Recorded + host |
| Mixed/platform credential, SVT1 count, disposition and receipt lookup | Passed | Passed | Passed | Passed | Passed |
| Integer open, SVU1 combined recount and write-ins | Passed | Passed | Passed | Passed | Passed |
| Integer open, SVU1 final receipt | Passed | Passed | Passed | Passed | Passed |
| Curve contest preview, P-384 sealing and verification | Preview only | Preview only | Preview only | Preview only | Preview only |

**Host** identifies cases in the common adapter replay listed below. **Recorded** identifies a published five-host result for the exact fixed input. **Direct** identifies a separate run through the Node public wrapper recorded below. **Passed** covers all the listed records and controls for that operation. **Preview only** covers P-384 contest parts. A complete curve count still needs its own client operation. [Open-count packets](14-test-vectors.md#ordinary-and-open-counts) · [Curve contest vectors](../../tests/CurveParts.lean)

## Expected and observed results

| Cases | Expected result | Observed evidence |
| --- | --- | --- |
| Ordinary SVT1 `counted`, `withdrawn`, `wrong-total` | Respectively two counted at size 14, zero at size 16, and `refuse tally.combine`. The tally manifest fixes both signed roots and contest totals. | Node `verifyTally` matched both complete reports and the exact refusal. The host replay also exercises disposition, truncated evidence and the size boundary. [Ordinary manifest](../../tests/fixtures/wire-tallies.json) |
| District SVT1 `city-first` plus four signed alternates | Two counted at size 15. A copied group proof gives `proof.share`, reversed groups `tally.group`, a stale second fingerprint `log.fingerprint`, and a duplicated contest `tally.rows`. | Node `verifyTally` matched the entire manifest report and all four refusal strings. All five bindings matched these five district cases in the [SVT1 replay](#full-svt1-replay). [District manifest](../../tests/fixtures/wire-districts.json) · [Packet constructor](../../tests/districts-fixture.ts) |
| Amended rules and admissions | Accept a signed definition and first recording, refuse the stale ballot with `ballot.state` and the altered part with `ballot.part`. Replay the ordered admissions, refuse a retired credential with `ballot.credential` and a skipped revision with `ballot.revision`. Accept both signed canvass decisions and refuse the wrong voting fingerprint with `log.fingerprint`. | Host replay compares successful reply bytes with the Lean CLI and separately checks the expected refusal bytes. [Rules](../../tests/definition-fixture.ts) · [Admissions](../../tests/amended-fixture.ts) · [Canvass](../../tests/closed-amended-fixture.ts) |
| SVX1 recount and receipt | The valid count has two selected ballots. Removing the West contribution leaves one selected ballot and no city groups. Both checkpoints have size 17. A wrong total gives `tally.combine` and substituted shares give `proof.share`. The local receipt selector covers five statuses and four refusals. | Node `verifyAmendedTally` returned 2 and 1 at size 17 and both expected refusals. Host replay compares both recounts and the nine receipt replies. The browser selector refuses revision zero before processing the packet. The test then writes zero into the serialized revision and requires the verifier to refuse `invalid-wire`. The Wasm replay passed all nine with `./scripts/check-clients.sh --amended-receipt wasm`. [Count expectations](../../tests/test_amended_tally.ts) · [Receipt expectations](../../tests/clients/amended-receipt.ts) |
| Witnessed platform ballot, original and wrong tracker | Return one admitted ballot at position 8, revision 1, under a size-9 checkpoint. A genuine assertion for another tracker gives `refuse credential.webauthn`. | Chapter 14 records the matching admission report and refusal for all five bindings. Both cases use fixed keys, evidence and pins. [Recorded comparison](14-test-vectors.md#witnessed-platform-ballot) · [Replay packets](../../tests/fixtures/webauthn-witnessed.txt) |

The Node direct run used Node 24.24.0 on macOS arm64 with the retained packets on the `83b482e3` baseline. To reproduce, pass `tallyFixture().valid`, `.empty` and `.wrongTotal` to `verifyTally`, then do the same for `amendedTallyFixture()` with `verifyAmendedTally`, adding `.substituted`. For districts pass `districtsFixture().valid` and every packet in `.refusals` to `verifyTally`. Use each fixture’s hex-decoded `pin` and `election` as the independent arguments. [Node operations](../../clients/typescript/safevote.ts) · [Ordinary packets](../../tests/tally-fixture.ts) · [Amended packets](../../tests/amended-tally-fixture.ts)

## Host replay

| Gate | Expected completion | Observation at this snapshot |
| --- | --- | --- |
| `./scripts/check-clients.sh` | Each of the five drivers prints `Passed CLIENT` after comparing every applicable case. This also exercises opening and recording, log extension, observer checks, pending submissions, agreements and review policy. | All five drivers passed the full suite on macOS 27.2.1 arm64 using the script at `57eff9ce`. Each ran in a separate process with its host name as the only argument. The [18-packet comparison](#full-svt1-replay) also passed in one shared run. |
| `./scripts/check-draft-clients.sh` | Each of the four native private session drivers completes its independently signed synthetic draft. Browser and terminal drafting use the Wasm path. | Python, Rust, Swift and Kotlin passed on macOS arm64. |

Both scripts require an already built executable and native library. For an individual run, append `python`, `swift`, `rust`, `typescript` or `kotlin` to the public script command. For just the fixed platform pair use `./scripts/check-clients.sh --witnessed-platform`. The accepted reply is computed from fixed report fields and each wrong-tracker reply is checked byte-for-byte. [Public replay](../../scripts/check-clients.sh) · [Private draft replay](../../scripts/check-draft-clients.sh)

## Full SVT1 replay

Run `./scripts/check-clients.sh --wire-tallies` after building the CLI and native library. The test at [`57eff9ce`](https://github.com/SafeVote/safevote/commit/57eff9ce) checked each packet hash before calling each public wrapper. On macOS 27.2.1 arm64 with Node 24.24.0 all five wrappers produced the same three accepted reports and fifteen exact refusals. The table uses the selector and SHA-256 from the [ordinary](../../tests/fixtures/wire-tallies.json) and [district](../../tests/fixtures/wire-districts.json) manifests. An acceptance requires the entire expected report, including roots and totals.

| Packet | SHA-256 | Expected | Observed in Swift, Kotlin, Rust, Python and Node |
| --- | --- | --- | --- |
| `counted` | `10c047b7b47a85436fb3af9dceec35a815172cb0618f4bdab8b0acee8cc492c5` | `accepted` | `accepted` in all five |
| `withdrawn` | `ea42789ae6e7dec2f11011d738e2f94ac87aa761e187d7fee5bd7408ce02649b` | `accepted` | `accepted` in all five |
| `missing-count` | `ec7218679698873a8b9c1848033179d1d4f1e99f9c456ed11e13c8693801b0dd` | `refuse tally.rows` | `refuse tally.rows` in all five |
| `wrong-total` | `6b85a501eef49529f3755b7c8610d0259667e57e9aa136ba3e51c2ffe5421778` | `refuse tally.combine` | `refuse tally.combine` in all five |
| `copied-column-proof` | `97b92f0acef4731d37a1ce7b0e301a4570df0b1519ccfbf8dc53056508a9bf13` | `refuse proof.share` | `refuse proof.share` in all five |
| `wrong-proof-root` | `34f9d0f7ab9e00b6fb5705f38ac37db1b9218f0e6e957da2b60473f2b5b70963` | `refuse proof.share` | `refuse proof.share` in all five |
| `missing-guardian` | `149b86c16386f984cec1ea51de19435953ff2c9a18ae21f5f801bc2d3731ad88` | `refuse tally.quorum` | `refuse tally.quorum` in all five |
| `unauthorized-signer` | `bb2dd77f80812059e496066784e28a1f6a86746c4ea6bb08f7ca874baa5acd55` | `refuse row.signature` | `refuse row.signature` in all five |
| `stale-fingerprint` | `24ef11b10ef6a8fe1abf4348a58d65d4e14a778bdbbb84698d3cd5b311629ba8` | `refuse log.fingerprint` | `refuse log.fingerprint` in all five |
| `repeated-contest` | `beff29c7bc371ed342ba9a301097f25126f14843016b741656d4c3ee9494b4de` | `refuse tally.rows` | `refuse tally.rows` in all five |
| `reversed-guardians` | `f90991611b5cad9c4cd5567e498bbacc1666d2ee06a29481789436566226e409` | `refuse tally.quorum` | `refuse tally.quorum` in all five |
| `column-overflow` | `861374e5b76fd0b26349a296e3a60e53efa0b06b2f9575fcef84588172e47350` | `refuse tally.range` | `refuse tally.range` in all five |
| `contest-overvote` | `5d46364980a8e31ff0831a0288169bf7755b702f27f166463dfa993a53ea5dc1` | `refuse tally.range` | `refuse tally.range` in all five |
| `city-first` | `021deb3d39113b59b6c9a30ec6d76f2cf0e13eace4b45c7e362a6be3143d4fdf` | `accepted` | `accepted` in all five |
| `copied group proof` | `1b6530a582ce72c5f3bf9b277ef3593b8b94c7ed916e96b17b8a272a49bc8635` | `refuse proof.share` | `refuse proof.share` in all five |
| `reversed groups` | `9c157cc42b4459e4fa4d16ad39e6806b15c84ee142935251829c8d0e1cb88403` | `refuse tally.group` | `refuse tally.group` in all five |
| `stale second fingerprint` | `30383a4cd3e05963187a71a68bc524a291aa5fec6552763fc1b18c3d13c33947` | `refuse log.fingerprint` | `refuse log.fingerprint` in all five |
| `duplicate city omits library` | `1593126e2683cdae5ee54f0d57eb5ffbae9ddec78c84aa7ced33d0f4bb9bde60` | `refuse tally.rows` | `refuse tally.rows` in all five |

## Open count replay

Run `./scripts/check-clients.sh --wire-open-tallies` after `make build native`.
The [runner](../../scripts/check-clients.sh) compares the digest of each retained
input, every field of the resulting report and each exact refusal string.
Swift, Kotlin/JVM, Rust, Python and Node each passed all 30 cases on macOS arm64.
The native libraries and Node executable use the [same Lean check](../../SafeVote/Format2/OpenTallyReport.lean).

| Evidence | Expected and observed on each host |
| --- | --- |
| [19 retained records](../../tests/fixtures/wire-open-counts/manifest.json) | Seven reports, including write-ins, zero turnout and [both kinds of unit in one election](14-test-vectors.md#ordinary-and-open-counts). Twelve refusals matched the manifest. |
| [Six signed cases](../../tests/wire-open-faults.ts) | Two city counts of `[1, 1]`. A short chain and a [repeated mixer](14-test-vectors.md#two-shuffle-stages) both gave `tally.mixers`. The other changes returned `tally.audit-id` and `tally.opened`. |
| Five controls on the [exchange record](../../examples/sv2/exchange/open.svu) and ordinary [SVT1](../../examples/sv2/rehearsal/record.svt) | Swapped pins and a wrong definition each gave `row.body-digest`. A wrong election code gave `lock.code`. Truncation and a sum packet each gave `invalid-wire`. |

In Chromium and WebKit the [offline worker](../../wasm/test-open-browser.ts)
replayed all 30 cases, matching the five hosts on nine reports and 21
refusals. Both engines refused the ordinary rehearsal record on the open
count route with `invalid-wire` even when given its correct definition pin
and election code. Neither run made an external request. The
[page matrix](wire-page-matrix.md) tracks which profiles voters and
organizers can use through screens.

The [native boundary checks](../../tests/test_core.py) cover an 82 MiB malformed
packet, an input one byte over the limit, live mode, missing pins and ownership
of two replies. The [Lean framing theorem](../../SafeVote/Format2/DefinitionReply.lean)
shows that two 32-byte pins and any in-budget packet reach the designated check
unchanged. The host tests cover the C interface and language bindings.

## Open receipt replay

After `make build native`, run `./scripts/check-clients.sh --open-receipt`.
The [shared cases](../../tests/open-receipt-fixture.ts) pin the record
digests, expected trackers, revisions, final roots and exact responses.
The Swift, Kotlin/JVM, Rust, Python and Node clients on macOS arm64 matched
all nine responses on 12 December 2026.

| Input | Expected and observed outcome |
| --- | --- |
| Original and replacement receipts for the [exchange](../../examples/sv2/exchange/open.svu) and [write-in](../../tests/fixtures/wire-open-counts/write-in.svu) elections | Revision 1 was `excluded` and revision 2 was `counted` in each. Both elections ended at size 21 with different signed roots. |
| Replacement tracker with revision 1, then an absent tracker | `mismatch`, then `missing`. Both report the exchange record’s final checkpoint. |
| Wrong definition pin or wrong election code | `row.body-digest` or `lock.code`, respectively. |
| Signed write-in report with a changed name | `tally.totals`. No receipt verdict was returned. |

The [C and CLI checks](../../tests/test_core.py) also cover an invalid
revision, a different record family, live mode, the input limit and
ownership of independently returned replies.

In Chromium and WebKit the [direct and worker APIs](../../wasm/test-open-receipt.ts)
matched the same nine responses after the caller cleared its input immediately.
The [offline page](../../ui/receipt/test-browser.ts) checked the two exchange
receipts against the final signed checkpoint, showed the original as excluded
and its replacement as counted, and recovered after replacing a damaged record.

## Mixed credential final replay

Run `./scripts/check-clients.sh --witnessed-platform` to replay the
[retained election](../../tests/fixtures/webauthn-final.txt.gz) on all five
hosts. Chromium’s virtual authenticator signed the ballot for the test
relying party. The [continuity check](../../tests/platform-tally.ts)
compares the admitted history with the prefix of the final record.
The original admission-only sample remains a separate election.

| Input | Expected and observed on all five hosts |
| --- | --- |
| Signed admission and a second assertion for another tracker | Position 8, revision 1 at size 9. The second assertion gave `credential.webauthn`. |
| Signed SVT1 and the same independent pins | The checkpoint grew to size 12. The ballot contributed once to the city count, 1 Yes and 0 No. |
| [Local receipt lookup](../clients.md#look-up-one-saved-receipt-locally) | The saved receipt returned `counted`, the same tracker at revision 2 returned `mismatch`, and an absent tracker returned `missing`. Replacing the election code gave `lock.code`. |

The [offline worker](../../wasm/test-platform-final.ts) matched the final
count, disposition and four receipt results in Chromium and WebKit.
The [page checks](wire-page-matrix.md) exercise the same election through
the receipt form. The [native boundary tests](../../tests/test_core.py)
also check `excluded` using an election in which a later ballot replaces
the first.

## Remaining binding evidence

The curve profile remains limited to individual contest parts. The five file exports, held-close command and device-inclusion service have separate checks. The [complete record through all fifteen steps](14-test-vectors.md#conformance-plan) and the synthetic county case remain open.
