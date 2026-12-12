# Retained inputs for registered refusals

Of the 90 codes in [§12.1](12-verification.md#121-refusal-code-registry), 18 have at least one full verification input in the four inventories below. Each linked selector names one case. Other causes of the same refusal may still need evidence.

Ordinary and district cases reconstruct an SVT1 from retained fields. Open cases link to the SVU1 itself. For a held pair, use its selector, phase and pin choice together. The [replay instructions](14-test-vectors.md#ordinary-and-open-counts) include the separate pins and commands. The held runner also exercises the CLI errors `invalid-arguments` and `invalid-wire`.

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
| `encoding.shape` | Component only |
| `row.unknown-critical` | Component only |
| `row.oversize` | Component only |
| `row.missing` | [held `missing-close-body` (canvass, original)](../../tests/fixtures/held-close.json), [held `missing-close-body-reverse` (canvass, original)](../../tests/fixtures/held-close.json) |
| `row.body-digest` | [open `wrong-count-body`](../../tests/fixtures/wire-open-counts/wrong-count-body.svu), [held `same` (voting, wrong-definition)](../../tests/fixtures/held-close.json) |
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
| `limits.exceeded` | Component only |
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
| `lock.code` | [held `same` (canvass, wrong-code)](../../tests/fixtures/held-close.json) |
| `log.root` | [open `premature-checkpoint`](../../tests/fixtures/wire-open-counts/premature-checkpoint.svu) |
| `log.inclusion` | Component only |
| `log.consistency` | Component only |
| `log.signature` | [held `damaged-witness` (voting, original)](../../tests/fixtures/held-close.json), [held `damaged-witness-reverse` (voting, original)](../../tests/fixtures/held-close.json) |
| `log.cosignature` | Component only |
| `log.fingerprint` | [ordinary `stale-fingerprint`](../../tests/fixtures/wire-tallies.json), [district `stale second fingerprint`](../../tests/fixtures/wire-districts.json), [open `wrong-count-fingerprint`](../../tests/fixtures/wire-open-counts/wrong-count-fingerprint.svu) |
| `report.zero` | Component only |
| `close.order` | Component only |
| `close.root` | Component only |
| `close.quorum` | Component only |
| `close.conflict` | [held `voting-fingerprint` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint` (canvass, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (voting, original)](../../tests/fixtures/held-close.json), [held `voting-fingerprint-reverse` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only` (canvass, original)](../../tests/fixtures/held-close.json), [held `canvass-only-reverse` (canvass, original)](../../tests/fixtures/held-close.json) |
| `amend.signature` | Component only |
| `amend.credential` | Component only |
| `amend.effect` | Component only |
| `amend.chain` | Component only |
| `amend.field` | Component only |
| `amend.contests` | Component only |
| `decision.signature` | Component only |
| `decision.target` | Component only |
| `ballot.handle` | Component only |
| `ballot.state` | Component only |
| `ballot.credential` | Component only |
| `credential.webauthn` | Component only |
| `ballot.signature` | Component only |
| `ballot.style` | Component only |
| `ballot.part` | Component only |
| `ballot.column-count` | Component only |
| `ballot.shape` | Component only |
| `proof.selection` | Component only |
| `proof.limit` | Component only |
| `ballot.revision` | Component only |
| `ballot.replacement` | Component only |
| `tally.rows` | [ordinary `missing-count`](../../tests/fixtures/wire-tallies.json), [ordinary `repeated-contest`](../../tests/fixtures/wire-tallies.json), [district `duplicate city omits library`](../../tests/fixtures/wire-districts.json), [open `missing-sum`](../../tests/fixtures/wire-open-counts/missing-sum.svu) |
| `tally.group` | [district `reversed groups`](../../tests/fixtures/wire-districts.json) |
| `tally.quorum` | [ordinary `missing-guardian`](../../tests/fixtures/wire-tallies.json), [ordinary `reversed-guardians`](../../tests/fixtures/wire-tallies.json) |
| `proof.share` | [ordinary `copied-column-proof`](../../tests/fixtures/wire-tallies.json), [ordinary `wrong-proof-root`](../../tests/fixtures/wire-tallies.json), [district `copied group proof`](../../tests/fixtures/wire-districts.json) |
| `tally.combine` | [ordinary `wrong-total`](../../tests/fixtures/wire-tallies.json), [held `wrong-tally` (canvass, original)](../../tests/fixtures/held-close.json), [held `wrong-tally-reverse` (canvass, original)](../../tests/fixtures/held-close.json) |
| `tally.range` | [ordinary `column-overflow`](../../tests/fixtures/wire-tallies.json), [ordinary `contest-overvote`](../../tests/fixtures/wire-tallies.json) |
| `tally.unit` | [open `district-reversed-units`](../../tests/fixtures/wire-open-counts/district-reversed-units.svu), [open `district-omitted-unit`](../../tests/fixtures/wire-open-counts/district-omitted-unit.svu) |
| `tally.input` | [open `omitted-write-in`](../../tests/fixtures/wire-open-counts/omitted-write-in.svu) |
| `tally.mixers` | Component only |
| `proof.shuffle` | [open `substituted-ballot`](../../tests/fixtures/wire-open-counts/substituted-ballot.svu), [open `displaced-write-in`](../../tests/fixtures/wire-open-counts/displaced-write-in.svu) |
| `tally.opened` | Component only |
| `tally.audit-id` | Component only |
| `tally.totals` | [open `wrong-open-total`](../../tests/fixtures/wire-open-counts/wrong-open-total.svu), [open `renamed-write-in`](../../tests/fixtures/wire-open-counts/renamed-write-in.svu), [open `empty-false-vote`](../../tests/fixtures/wire-open-counts/empty-false-vote.svu) |
| `tally.cross-check` | Component only |
| `export.signature` | Component only |
| `export.mismatch` | Component only |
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
