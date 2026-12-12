# Retained inputs for registered refusals

Of the 90 codes in [§12.1](12-verification.md#121-refusal-code-registry), 34 have at least one full verification input in the inventories below. Each linked selector names one case. Other causes of the same refusal may still need evidence.

Ordinary and district cases reconstruct an SVT1 from retained fields. Open cases link to the SVU1 itself. For a held pair, use its selector, phase and pin choice together. The [replay instructions](14-test-vectors.md#ordinary-and-open-counts) include the separate pins and commands. The held runner also exercises the CLI errors `invalid-arguments` and `invalid-wire`.

The [command replay runner](../../tests/test_wire_replays.ts) reconstructs each named input from retained signed fixtures. Use `node tests/test_wire_replays.ts --emit ID` for the exact stdin bytes and pass the arguments from the manifest to `safevote`. A command can check a definition, admission, amended count or export. Its result covers the steps that command performs.

“Component only” means the [Lean component table](refusal-vectors.md) has a case and these inventories have no matching full input. The two intake codes require a timed request and the corresponding protocol response. The [HTTP observations](14-test-vectors.md#intake-observations) capture the service’s window and freeze errors.

| Registered refusal | Retained full-input examples |
| --- | --- |
| `encoding.truncated` | Component only |
| `encoding.reserved` | Component only |
| `encoding.depth` | Component only |
| `encoding.size` | Component only |
| `encoding.major-type` | Component only |
| `encoding.not-shortest` | Component only |
| `encoding.indefinite` | Component only |
| `encoding.trailing` | Component only |
| `encoding.bad-utf8` | Component only |
| `encoding.control-char` | Component only |
| `encoding.token` | Component only |
| `encoding.shape` | [`verify-admissions` / `admission-duplicate-replacement`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-duplicate-close`](../../tests/fixtures/wire-replays.json) |
| `row.unknown-critical` | Component only |
| `row.oversize` | Component only |
| `row.missing` | [held `missing-close-body` (canvass, original)](../../tests/fixtures/held-close.json), [held `missing-close-body-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-missing-amendment`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-missing-replacement`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-missing-close`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-missing-close`](../../tests/fixtures/wire-replays.json) |
| `row.body-digest` | [open `wrong-count-body`](../../tests/fixtures/wire-open-counts/wrong-count-body.svu), [held `same` (voting, wrong-definition)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-substituted-pin`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-reversed-amendment-bodies`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-reversed-bodies`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-body`](../../tests/fixtures/wire-replays.json) |
| `row.id` | Component only |
| `row.public` | Component only |
| `row.duplicate` | Component only |
| `row.signature` | [ordinary `unauthorized-signer`](../../tests/fixtures/wire-tallies.json) |
| `suite.unknown` | Component only |
| `suite.params` | Component only |
| `suite.element` | Component only |
| `definition.invalid` | Component only |
| `definition.registry` | Component only |
| `definition.history` | Component only |
| `definition.preset` | Component only |
| `limits.exceeded` | [`verify-admissions` / `admission-registration-limit`](../../tests/fixtures/wire-replays.json) |
| `class.unsupported` | Component only |
| `roll.order` | Component only |
| `roll.root` | Component only |
| `roll.range` | Component only |
| `credential.type` | Component only |
| `ceremony.signature` | Component only |
| `ceremony.incomplete` | Component only |
| `proof.guardian` | Component only |
| `proof.ready` | Component only |
| `lock.order` | Component only |
| `lock.signature` | Component only |
| `lock.code` | [held `same` (canvass, wrong-code)](../../tests/fixtures/held-close.json), [`verify-definition` / `definition-substituted-election`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-wrong-election`](../../tests/fixtures/wire-replays.json) |
| `log.root` | [open `premature-checkpoint`](../../tests/fixtures/wire-open-counts/premature-checkpoint.svu), [`verify-definition` / `definition-checkpoint-root`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-note`](../../tests/fixtures/wire-replays.json) |
| `log.inclusion` | Component only |
| `log.consistency` | Component only |
| `log.signature` | [held `damaged-witness` (voting, original)](../../tests/fixtures/held-close.json), [held `damaged-witness-reverse` (voting, original)](../../tests/fixtures/held-close.json) |
| `log.cosignature` | Component only |
| `log.fingerprint` | [ordinary `stale-fingerprint`](../../tests/fixtures/wire-tallies.json), [district `stale second fingerprint`](../../tests/fixtures/wire-districts.json), [open `wrong-count-fingerprint`](../../tests/fixtures/wire-open-counts/wrong-count-fingerprint.svu), [`verify-amended-canvass` / `amended-canvass-voting-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-canvass` / `amended-canvass-canvass-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-wrong-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-omit-the-first-count-from-the-second-fingerprint`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-omit-the-first-count-from-the-second-fingerprint`](../../tests/fixtures/wire-replays.json) |
| `report.zero` | Component only |
| `close.order` | [`verify-amended-canvass` / `amended-canvass-late-ballot`](../../tests/fixtures/wire-replays.json) |
| `close.root` | Component only |
| `close.quorum` | Component only |
| `close.conflict` | [held `voting-fingerprint` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint` (canvass, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only-reverse` (canvass, original)](../../tests/fixtures/held-close.json) |
| `amend.signature` | [`verify-definition` / `definition-amend-signature`](../../tests/fixtures/wire-replays.json) |
| `amend.credential` | [`verify-admissions` / `admission-wrong-roll`](../../tests/fixtures/wire-replays.json) |
| `amend.effect` | Component only |
| `amend.chain` | [`verify-definition` / `definition-amend-chain`](../../tests/fixtures/wire-replays.json) |
| `amend.field` | [`verify-definition` / `definition-amend-field`](../../tests/fixtures/wire-replays.json) |
| `amend.contests` | [`verify-definition` / `definition-amend-contests`](../../tests/fixtures/wire-replays.json) |
| `decision.signature` | Component only |
| `decision.target` | [`verify-amended-canvass` / `amended-canvass-wrong-target`](../../tests/fixtures/wire-replays.json) |
| `ballot.handle` | Component only |
| `ballot.state` | [`verify-definition` / `definition-stale-ballot`](../../tests/fixtures/wire-replays.json), [`verify-admissions` / `admission-stale-state`](../../tests/fixtures/wire-replays.json) |
| `ballot.credential` | [`verify-admissions` / `admission-retired-key`](../../tests/fixtures/wire-replays.json) |
| `credential.webauthn` | [`verify-admissions` / `admission-platform-wrong-tracker`](../../tests/fixtures/wire-replays.json) |
| `ballot.signature` | Component only |
| `ballot.style` | Component only |
| `ballot.part` | [`verify-admissions` / `admission-substituted-part`](../../tests/fixtures/wire-replays.json) |
| `ballot.column-count` | Component only |
| `ballot.shape` | Component only |
| `proof.selection` | Component only |
| `proof.limit` | Component only |
| `ballot.revision` | [`verify-admissions` / `admission-skipped-revision`](../../tests/fixtures/wire-replays.json) |
| `ballot.replacement` | Component only |
| `tally.rows` | [ordinary `missing-count`](../../tests/fixtures/wire-tallies.json), [ordinary `repeated-contest`](../../tests/fixtures/wire-tallies.json), [district `duplicate city omits library`](../../tests/fixtures/wire-districts.json), [open `missing-sum`](../../tests/fixtures/wire-open-counts/missing-sum.svu) |
| `tally.group` | [district `reversed groups`](../../tests/fixtures/wire-districts.json), [`verify-amended-tally` / `amended-tally-extra-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-include-the-voided-city-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-drop-the-surviving-library-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-include-the-voided-city-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-drop-the-surviving-library-part`](../../tests/fixtures/wire-replays.json) |
| `tally.quorum` | [ordinary `missing-guardian`](../../tests/fixtures/wire-tallies.json), [ordinary `reversed-guardians`](../../tests/fixtures/wire-tallies.json) |
| `proof.share` | [ordinary `copied-column-proof`](../../tests/fixtures/wire-tallies.json), [ordinary `wrong-proof-root`](../../tests/fixtures/wire-tallies.json), [district `copied group proof`](../../tests/fixtures/wire-districts.json), [`verify-amended-tally` / `amended-tally-substituted-part`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-stale-shares`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-substitute-the-voided-city-part-at-identical-turnout`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-reordered-read-both-library-contributions-from-slot-zero`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-substitute-the-voided-city-part-at-identical-turnout`](../../tests/fixtures/wire-replays.json), [`verify-amended-tally` / `amended-tally-restored-read-both-library-contributions-from-slot-zero`](../../tests/fixtures/wire-replays.json) |
| `tally.combine` | [ordinary `wrong-total`](../../tests/fixtures/wire-tallies.json), [held `wrong-tally` (canvass, original)](../../tests/fixtures/held-close.json), [held `wrong-tally-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [`verify-amended-tally` / `amended-tally-wrong-total`](../../tests/fixtures/wire-replays.json) |
| `tally.range` | [ordinary `column-overflow`](../../tests/fixtures/wire-tallies.json), [ordinary `contest-overvote`](../../tests/fixtures/wire-tallies.json) |
| `tally.unit` | [open `district-reversed-units`](../../tests/fixtures/wire-open-counts/district-reversed-units.svu), [open `district-omitted-unit`](../../tests/fixtures/wire-open-counts/district-omitted-unit.svu) |
| `tally.input` | [open `omitted-write-in`](../../tests/fixtures/wire-open-counts/omitted-write-in.svu) |
| `tally.mixers` | Component only |
| `proof.shuffle` | [open `substituted-ballot`](../../tests/fixtures/wire-open-counts/substituted-ballot.svu), [open `displaced-write-in`](../../tests/fixtures/wire-open-counts/displaced-write-in.svu) |
| `tally.opened` | Component only |
| `tally.audit-id` | Component only |
| `tally.totals` | [open `wrong-open-total`](../../tests/fixtures/wire-open-counts/wrong-open-total.svu), [open `renamed-write-in`](../../tests/fixtures/wire-open-counts/renamed-write-in.svu), [open `empty-false-vote`](../../tests/fixtures/wire-open-counts/empty-false-vote.svu) |
| `tally.cross-check` | Component only |
| `export.signature` | [`verify-results-export` / `export-canvass-signature`](../../tests/fixtures/wire-replays.json) |
| `export.mismatch` | [`verify-results-export` / `export-changed-time`](../../tests/fixtures/wire-replays.json) |
| `intake.not-open` | Intake observation missing |
| `intake.closed` | Intake observation missing |

## Input inventories

The inventory starts from revision `83b482e3`. Regenerate it with `python3 -IB scripts/check-wire-coverage.py --write`.

| Manifest | Inputs | Manifest SHA-256 |
| --- | --- | --- |
| [ordinary](../../tests/fixtures/wire-tallies.json) | 13 records | `23dcc0029483cd1d7adbe7d193e5f5fbc35f5bf219121ea85b9db48f1f2ff26f` |
| [district](../../tests/fixtures/wire-districts.json) | 5 records | `5eeda2fde703701634660867ff52aff38794fdf27fd3eab66522b056c4cf32a7` |
| [open](../../tests/fixtures/wire-open-counts/manifest.json) | 18 records | `784f1a2fc8661b3ade0ff14b420b28bbbeed3818ab83d41981019e4f244ec8bb` |
| [held](../../tests/fixtures/held-close.json) | 16 pairs, 27 checks | `5211848fd1eda970f1801b6d0752ca577bc7afd69b252784c282f97e8b9d7f9f` |
| [replays](../../tests/fixtures/wire-replays.json) | 61 verifier inputs | `4ef49681edc8430f412538cb1d290ea775fc830e3756ef3e0c063b8b85376189` |
