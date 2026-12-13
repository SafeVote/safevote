# Retained inputs for registered refusals

Of the 90 codes in [§12.1](12-verification.md#121-refusal-code-registry), 85 have at least one full verification input and 2 have timed intake observations. Each linked selector names one case. Other causes of the same refusal may still need evidence.

Ordinary and district cases reconstruct an SVT1 from retained fields. Open cases link to the SVU1 itself. For a held pair, use its selector, phase and pin choice together. The [replay instructions](14-test-vectors.md#ordinary-and-open-counts) include the separate pins and commands. The held runner also exercises the CLI errors `invalid-arguments` and `invalid-wire`.

The [command replay runner](../../tests/test_wire_replays.ts) reconstructs each named input from retained signed fixtures. Use `node tests/test_wire_replays.ts --emit ID` for the exact stdin bytes and pass the arguments from the manifest to `safevote`. The [command table](#command-results) lists the checks and outcomes for each operation.

“Component only” means the [Lean component table](refusal-vectors.md) has a case and these inventories have no matching full input. The [intake observations](14-test-vectors.md#intake-observations) retain the timed submissions, witnessed histories and signed refusals. Separate HTTP trials capture the service’s window and freeze errors.

| Registered refusal | Retained full-input examples |
| --- | --- |
| `encoding.truncated` | [`verify-tally` / `encoding-tally-truncated`](../../tests/fixtures/wire-replays.json) |
| `encoding.reserved` | [`verify-tally` / `encoding-tally-reserved`](../../tests/fixtures/wire-replays.json) |
| `encoding.depth` | [`verify-tally` / `encoding-tally-deep`](../../tests/fixtures/wire-replays.json) |
| `encoding.size` | Component only · [Reader budgets](14-test-vectors.md#decoder-byte-budget) |
| `encoding.major-type` | [`verify-tally` / `encoding-tally-map`](../../tests/fixtures/wire-replays.json) |
| `encoding.not-shortest` | [`verify-tally` / `encoding-tally-non-shortest`](../../tests/fixtures/wire-replays.json) |
| `encoding.indefinite` | [`verify-tally` / `encoding-tally-indefinite`](../../tests/fixtures/wire-replays.json) |
| `encoding.trailing` | [`verify-tally` / `encoding-tally-trailing`](../../tests/fixtures/wire-replays.json) |
| `encoding.bad-utf8` | [`verify-tally` / `encoding-tally-invalid-utf8`](../../tests/fixtures/wire-replays.json) |
| `encoding.control-char` | [`verify-intake-reply` / `encoding-intake-control-character`](../../tests/fixtures/wire-replays.json) |
| `encoding.token` | [`verify-tally` / `encoding-tally-overlong-token`](../../tests/fixtures/wire-replays.json) |
| `encoding.shape` | [`verify-admissions` / `admission-duplicate-replacement`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-duplicate-close`](../../tests/fixtures/wire-replays.json), [`verify-tally` / `encoding-tally-extra-field`](../../tests/fixtures/wire-replays.json), [`verify-tally` / `chapter-two-extra-body-field`](../../tests/fixtures/wire-replays.json) |
| `row.unknown-critical` | [`verify-tally` / `encoding-tally-critical-version`](../../tests/fixtures/wire-replays.json) |
| `row.oversize` | [`verify-intake-reply` / `encoding-intake-oversize`](../../tests/fixtures/wire-replays.json) |
| `row.missing` | [held `missing-close-body` (canvass, original)](../../tests/fixtures/held-close.json), [held `missing-close-body-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-missing-amendment`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-missing-replacement`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-missing-close`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-missing-close`](../../tests/fixtures/wire-replays.json) |
| `row.body-digest` | [open `wrong-count-body`](../../tests/fixtures/wire-open-counts/wrong-count-body.svu), [held `same` (voting, wrong-definition)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-substituted-pin`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-reversed-amendment-bodies`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-reversed-bodies`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-body`](../../tests/fixtures/wire-replays.json) |
| `row.id` | [`verify-tally` / `chapter-two-foreign-row-id`](../../tests/fixtures/wire-replays.json), [`check-submission` / `ballot-foreign-statement-id`](../../tests/fixtures/wire-replays.json) |
| `row.public` | [`check-submission` / `ballot-foreign-projected-handle`](../../tests/fixtures/wire-replays.json) |
| `row.duplicate` | [`verify-tally` / `chapter-two-resigned-duplicate`](../../tests/fixtures/wire-replays.json), [`verify-tally` / `ballot-duplicate-id`](../../tests/fixtures/wire-replays.json) |
| `row.signature` | [ordinary `unauthorized-signer`](../../tests/fixtures/wire-tallies.json) |
| `suite.unknown` | [`verify-definition` / `policy-unknown-suite`](../../tests/fixtures/wire-replays.json) |
| `suite.params` | Component only · [Registry supplies the descriptor](14-test-vectors.md#suite-parameter-boundary) |
| `suite.element` | [`verify-ceremony-stream` / `parameters-invalid-joint-key`](../../tests/fixtures/wire-replays.json) |
| `definition.invalid` | [`verify-definition` / `policy-live-declaration`](../../tests/fixtures/wire-replays.json) |
| `definition.registry` | [`verify-definition` / `policy-platform-only`](../../tests/fixtures/wire-replays.json) |
| `definition.history` | [`verify-definition` / `policy-history-before-first`](../../tests/fixtures/wire-replays.json) |
| `definition.preset` | [`verify-preset-definition` / `parameters-signed-preset-fixed`](../../tests/fixtures/wire-replays.json) |
| `limits.exceeded` | [`verify-admissions` / `admission-registration-limit`](../../tests/fixtures/wire-replays.json), [`verify-tally` / `encoding-tally-oversized-entry`](../../tests/fixtures/wire-replays.json) |
| `class.unsupported` | [`verify-definition` / `policy-unsupported-curve`](../../tests/fixtures/wire-replays.json) |
| `roll.order` | [`verify-admissions` / `ceremony-descending-handles`](../../tests/fixtures/wire-replays.json) |
| `roll.root` | [`verify-amended-ballot` / `ceremony-roll-root`](../../tests/fixtures/wire-replays.json) |
| `roll.range` | [`verify-amended-ballot` / `ceremony-roll-range`](../../tests/fixtures/wire-replays.json) |
| `credential.type` | [`prepare-enrollment` / `parameters-repeated-key-component`](../../tests/fixtures/wire-replays.json) |
| `ceremony.signature` | [`verify-ceremony-stream` / `ceremony-wrong-commitment-signer`](../../tests/fixtures/wire-replays.json) |
| `ceremony.incomplete` | [`verify-ceremony-stream` / `ceremony-wrong-final-key`](../../tests/fixtures/wire-replays.json) |
| `proof.guardian` | [`verify-ceremony-stream` / `ceremony-wrong-commitment-threshold`](../../tests/fixtures/wire-replays.json) |
| `proof.ready` | [`verify-opening` / `history-other-readiness-factor`](../../tests/fixtures/wire-replays.json) |
| `lock.order` | [`verify-tally` / `ceremony-vote-before-lock`](../../tests/fixtures/wire-replays.json) |
| `lock.signature` | [`verify-tally` / `ceremony-issuer-alone`](../../tests/fixtures/wire-replays.json) |
| `lock.code` | [held `same` (canvass, wrong-code)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-substituted-election`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-wrong-election`](../../tests/fixtures/wire-replays.json) |
| `log.root` | [open `premature-checkpoint`](../../tests/fixtures/wire-open-counts/premature-checkpoint.svu), [`verify-definition` / `definition-checkpoint-root`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-note`](../../tests/fixtures/wire-replays.json), [`verify-tally` / `encoding-tally-maximum-entry`](../../tests/fixtures/wire-replays.json) |
| `log.inclusion` | [`verify-amended-ballot` / `log-ballot-before-inclusion`](../../tests/fixtures/wire-replays.json) |
| `log.consistency` | [`verify-extension` / `log-divergent-extensions`](../../tests/fixtures/wire-replays.json) |
| `log.signature` | [held `damaged-witness` (voting, original)](../../tests/fixtures/held-close.json), [held `damaged-witness-reverse` (voting, original)](../../tests/fixtures/held-close.json) |
| `log.cosignature` | [`verify-amended-ballot` / `log-checkpoint-without-witness`](../../tests/fixtures/wire-replays.json) |
| `log.fingerprint` | [ordinary `stale-fingerprint`](../../tests/fixtures/wire-tallies.json), [district `stale second fingerprint`](../../tests/fixtures/wire-districts.json), [open `wrong-count-fingerprint`](../../tests/fixtures/wire-open-counts/wrong-count-fingerprint.svu), [`verify-amended-canvass` / `amended-canvass-voting-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-canvass-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-omit-the-first-count-from-the-second-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-omit-the-first-count-from-the-second-fingerprint`](../../tests/fixtures/wire-replays.json) |
| `report.zero` | [`verify-opening` / `history-zero-covers-ballot`](../../tests/fixtures/wire-replays.json) |
| `close.order` | [`verify-amended-canvass` / `amended-canvass-late-ballot`](../../tests/fixtures/wire-replays.json) |
| `close.root` | [`verify-amended-canvass` / `ceremony-voting-close-root`](../../tests/fixtures/wire-replays.json) |
| `close.quorum` | [`verify-amended-canvass` / `ceremony-voting-close-quorum`](../../tests/fixtures/wire-replays.json) |
| `close.conflict` | [held `voting-fingerprint` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint` (canvass, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only-reverse` (canvass, original)](../../tests/fixtures/held-close.json) |
| `amend.signature` | [`verify-definition` / `definition-amend-signature`](../../tests/fixtures/wire-replays.json) |
| `amend.credential` | [`verify-admissions` / `admission-wrong-roll`](../../tests/fixtures/wire-replays.json) |
| `amend.effect` | [`verify-admissions` / `history-void-earlier-under-none`](../../tests/fixtures/wire-replays.json) |
| `amend.chain` | [`verify-definition` / `definition-amend-chain`](../../tests/fixtures/wire-replays.json) |
| `amend.field` | [`verify-definition` / `definition-amend-field`](../../tests/fixtures/wire-replays.json) |
| `amend.contests` | [`verify-definition` / `definition-amend-contests`](../../tests/fixtures/wire-replays.json) |
| `decision.signature` | [`verify-amended-canvass` / `ceremony-decision-signer`](../../tests/fixtures/wire-replays.json) |
| `decision.target` | [`verify-amended-canvass` / `amended-canvass-wrong-target`](../../tests/fixtures/wire-replays.json) |
| `ballot.handle` | [`verify-amended-ballot` / `ballot-other-member`](../../tests/fixtures/wire-replays.json) |
| `ballot.state` | [`verify-definition` / `definition-stale-ballot`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-stale-state`](../../tests/fixtures/wire-replays.json) |
| `ballot.credential` | [`verify-admissions` / `admission-retired-key`](../../tests/fixtures/wire-replays.json) |
| `credential.webauthn` | [`verify-admissions` / `admission-platform-wrong-tracker`](../../tests/fixtures/wire-replays.json) |
| `ballot.signature` | [`check-submission` / `ballot-altered-signature`](../../tests/fixtures/wire-replays.json) |
| `ballot.style` | [`check-submission` / `contest-proof-other-style`](../../tests/fixtures/wire-replays.json) |
| `ballot.part` | [`verify-admissions` / `admission-substituted-part`](../../tests/fixtures/wire-replays.json) |
| `ballot.column-count` | [`check-submission` / `contest-proof-missing-column`](../../tests/fixtures/wire-replays.json) |
| `ballot.shape` | [`check-submission` / `contest-proof-missing-required-limit`](../../tests/fixtures/wire-replays.json), [`check-submission` / `contest-proof-approval-extra-limit`](../../tests/fixtures/wire-replays.json) |
| `proof.selection` | [`check-submission` / `contest-proof-encrypted-two`](../../tests/fixtures/wire-replays.json) |
| `proof.limit` | [`check-submission` / `contest-proof-two-selections`](../../tests/fixtures/wire-replays.json) |
| `ballot.revision` | [`verify-admissions` / `admission-skipped-revision`](../../tests/fixtures/wire-replays.json), [`check-submission` / `ballot-skipped-revision`](../../tests/fixtures/wire-replays.json) |
| `ballot.replacement` | [`check-submission` / `ballot-occupied-revision`](../../tests/fixtures/wire-replays.json) |
| `tally.rows` | [ordinary `missing-count`](../../tests/fixtures/wire-tallies.json), [ordinary `repeated-contest`](../../tests/fixtures/wire-tallies.json), [district `duplicate city omits library`](../../tests/fixtures/wire-districts.json), [open `missing-sum`](../../tests/fixtures/wire-open-counts/missing-sum.svu) |
| `tally.group` | [district `reversed groups`](../../tests/fixtures/wire-districts.json), [`verify-amended-tally` / `amended-tally-extra-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-include-the-voided-city-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-drop-the-surviving-library-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-include-the-voided-city-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-drop-the-surviving-library-part`](../../tests/fixtures/wire-replays.json) |
| `tally.quorum` | [ordinary `missing-guardian`](../../tests/fixtures/wire-tallies.json), [ordinary `reversed-guardians`](../../tests/fixtures/wire-tallies.json) |
| `proof.share` | [ordinary `copied-column-proof`](../../tests/fixtures/wire-tallies.json), [ordinary `wrong-proof-root`](../../tests/fixtures/wire-tallies.json), [district `copied group proof`](../../tests/fixtures/wire-districts.json), [`verify-amended-tally` / `amended-tally-substituted-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-stale-shares`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-substitute-the-voided-city-part-at-identical-turnout`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-read-both-library-contributions-from-slot-zero`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-substitute-the-voided-city-part-at-identical-turnout`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-read-both-library-contributions-from-slot-zero`](../../tests/fixtures/wire-replays.json) |
| `tally.combine` | [ordinary `wrong-total`](../../tests/fixtures/wire-tallies.json), [held `wrong-tally` (canvass, original)](../../tests/fixtures/held-close.json), [held `wrong-tally-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [`verify-amended-tally` / `amended-tally-wrong-total`](../../tests/fixtures/wire-replays.json) |
| `tally.range` | [ordinary `column-overflow`](../../tests/fixtures/wire-tallies.json), [ordinary `contest-overvote`](../../tests/fixtures/wire-tallies.json) |
| `tally.unit` | [open `district-reversed-units`](../../tests/fixtures/wire-open-counts/district-reversed-units.svu), [open `district-omitted-unit`](../../tests/fixtures/wire-open-counts/district-omitted-unit.svu) |
| `tally.input` | [open `omitted-write-in`](../../tests/fixtures/wire-open-counts/omitted-write-in.svu) |
| `tally.mixers` | [`verify-open-tally` / `open-fault-short-mix`](../../tests/fixtures/wire-replays.json), [`verify-open-tally` / `open-fault-repeat-mixer`](../../tests/fixtures/wire-replays.json) |
| `proof.shuffle` | [open `substituted-ballot`](../../tests/fixtures/wire-open-counts/substituted-ballot.svu), [open `displaced-write-in`](../../tests/fixtures/wire-open-counts/displaced-write-in.svu) |
| `tally.opened` | [`verify-open-tally` / `open-fault-incorrect-marks`](../../tests/fixtures/wire-replays.json) |
| `tally.audit-id` | [`verify-open-tally` / `open-fault-other-audit-id`](../../tests/fixtures/wire-replays.json) |
| `tally.totals` | [open `wrong-open-total`](../../tests/fixtures/wire-open-counts/wrong-open-total.svu), [open `renamed-write-in`](../../tests/fixtures/wire-open-counts/renamed-write-in.svu), [open `empty-false-vote`](../../tests/fixtures/wire-open-counts/empty-false-vote.svu) |
| `tally.cross-check` | Component only · [Open count comparison](14-test-vectors.md#open-count-disagreement) |
| `export.signature` | [`verify-results-export` / `export-canvass-signature`](../../tests/fixtures/wire-replays.json) |
| `export.mismatch` | [`verify-results-export` / `export-changed-time`](../../tests/fixtures/wire-replays.json) |
| `intake.not-open` | Timed observation [before-lock](../../tests/fixtures/wire-intake-protocol/observed.json) |
| `intake.closed` | Timed observation [after-close](../../tests/fixtures/wire-intake-protocol/observed.json) |

## Command results

Each row counts [replay cases](14-test-vectors.md#replay-one-verification-command). Several inputs can exercise the same refusal code.

| Command | Accepted | Refused |
| --- | ---: | ---: |
| `check-submission` | 4 | 11 |
| `prepare-enrollment` | 1 | 1 |
| `verify-admissions` | 4 | 13 |
| `verify-amended-ballot` | 3 | 5 |
| `verify-amended-canvass` | 4 | 10 |
| `verify-amended-tally` | 7 | 18 |
| `verify-ceremony-stream` | 3 | 4 |
| `verify-definition` | 2 | 14 |
| `verify-extension` | 1 | 1 |
| `verify-intake-reply` | 1 | 2 |
| `verify-open-tally` | 2 | 4 |
| `verify-opening` | 5 | 2 |
| `verify-preset-definition` | 1 | 1 |
| `verify-results-export` | 1 | 2 |
| `verify-tally` | 4 | 19 |
| Total | 43 | 107 |

## Input inventories

The inventory starts from revision `83b482e3`. Regenerate it with `python3 -IB scripts/check-wire-coverage.py --write`.

| Manifest | Inputs | Manifest SHA-256 |
| --- | --- | --- |
| [ordinary](../../tests/fixtures/wire-tallies.json) | 13 records | `23dcc0029483cd1d7adbe7d193e5f5fbc35f5bf219121ea85b9db48f1f2ff26f` |
| [district](../../tests/fixtures/wire-districts.json) | 5 records | `5eeda2fde703701634660867ff52aff38794fdf27fd3eab66522b056c4cf32a7` |
| [open](../../tests/fixtures/wire-open-counts/manifest.json) | 19 records | `28ed473b44e36c45abc9337f397e5f667401cfe0e1e0b715253001b1843f417a` |
| [held](../../tests/fixtures/held-close.json) | 16 pairs, 27 checks | `5211848fd1eda970f1801b6d0752ca577bc7afd69b252784c282f97e8b9d7f9f` |
| [replays](../../tests/fixtures/wire-replays.json) | 150 verifier inputs | `b4a8984d489ce8423ff263b010758158f34d914a7389702e417e342cd22140be` |
| [timed intake](../../tests/fixtures/wire-intake-protocol/observed.json) | 2 refusals, 1 admission | `b683036688387c5dff3f2031a3d271ad65bb2cb37f48d8bab537d9d72be7541e` |
