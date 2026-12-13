# Refusal codes exercised by Lean

Lean accepted 71 controls and refused 124 cases across 11 suites. The refusals exercise 90 of 90 codes in [§12.1](12-verification.md#121-refusal-code-registry).

Run `make wire-vectors` to replay the cases. Each link opens the test that checks the exact verdict. The [chapter 14 plan](14-test-vectors.md#conformance-plan) also requires complete records and site checks.

| Registered code | Refused cases |
| --- | --- |
| `encoding.truncated` | [`cbor.truncated-argument`](../../tests/WireVectors/Encoding.lean) |
| `encoding.reserved` | [`cbor.reserved`](../../tests/WireVectors/Encoding.lean) |
| `encoding.depth` | [`cbor.one-level`](../../tests/WireVectors/Encoding.lean) |
| `encoding.size` | [`cbor.byte-budget`](../../tests/WireVectors/Encoding.lean) |
| `encoding.major-type` | [`cbor.map`](../../tests/WireVectors/Encoding.lean) |
| `encoding.not-shortest` | [`cbor.non-shortest`](../../tests/WireVectors/Encoding.lean) |
| `encoding.indefinite` | [`cbor.indefinite`](../../tests/WireVectors/Encoding.lean) |
| `encoding.trailing` | [`cbor.trailing`](../../tests/WireVectors/Encoding.lean), [`preset.noncanonical-policy`](../../tests/WireVectors/Preset.lean), [`preset.noncanonical-body`](../../tests/WireVectors/Preset.lean) |
| `encoding.bad-utf8` | [`cbor.invalid-utf8`](../../tests/WireVectors/Encoding.lean) |
| `encoding.control-char` | [`plain.control`](../../tests/WireVectors/Encoding.lean) |
| `encoding.token` | [`token.overlong`](../../tests/WireVectors/Encoding.lean) |
| `encoding.shape` | [`entry.extra-field`](../../tests/WireVectors/Encoding.lean) |
| `row.unknown-critical` | [`critical.unknown-type`](../../tests/WireVectors/Encoding.lean), [`critical.unknown-version`](../../tests/WireVectors/Encoding.lean), [`count-row.unknown-version`](../../tests/WireVectors/Rows.lean) |
| `row.oversize` | [`entry.over-limit`](../../tests/WireVectors/Encoding.lean), [`amendment.over-limit`](../../tests/WireVectors/Encoding.lean) |
| `row.missing` | [`projection.unattached`](../../tests/WireVectors/Rows.lean) |
| `row.body-digest` | [`preset.wrong-body`](../../tests/WireVectors/Preset.lean), [`count-row.digest`](../../tests/WireVectors/Rows.lean) |
| `row.id` | [`count-row.statement`](../../tests/WireVectors/Rows.lean) |
| `row.public` | [`count-row.path`](../../tests/WireVectors/Rows.lean) |
| `row.duplicate` | [`projection.repeated`](../../tests/WireVectors/Rows.lean) |
| `row.signature` | [`count-row.signer`](../../tests/WireVectors/Rows.lean) |
| `suite.unknown` | [`suite.unknown`](../../tests/WireVectors/Encoding.lean) |
| `suite.params` | [`suite.parameter`](../../tests/WireVectors/Encoding.lean) |
| `suite.element` | [`element.outside-subgroup`](../../tests/WireVectors/Encoding.lean), [`scalar.at-order`](../../tests/WireVectors/Encoding.lean) |
| `definition.invalid` | [`definition.wrong-mode`](../../tests/WireVectors/Definition.lean), [`definition.dangling-option`](../../tests/WireVectors/Definition.lean), [`definition.duplicate-option-id`](../../tests/WireVectors/Definition.lean), [`definition.zero-votes`](../../tests/WireVectors/Definition.lean), [`definition.guardian-affiliation`](../../tests/WireVectors/Definition.lean), [`preset.invalid-open-value`](../../tests/WireVectors/Preset.lean) |
| `definition.registry` | [`definition.unregistered-credential`](../../tests/WireVectors/Definition.lean), [`definition.unknown-cipher`](../../tests/WireVectors/Definition.lean), [`definition.reserved-cipher`](../../tests/WireVectors/Definition.lean), [`shared-mix.reserved-algorithm`](../../tests/WireVectors/Definition.lean), [`credential-preset.unknown-type`](../../tests/WireVectors/Preset.lean) |
| `definition.history` | [`history.skipped-version`](../../tests/WireVectors/Definition.lean) |
| `definition.preset` | [`preset.fixed-credential-order`](../../tests/WireVectors/Preset.lean), [`preset.no-reference`](../../tests/WireVectors/Preset.lean), [`preset.wrong-reference`](../../tests/WireVectors/Preset.lean), [`preset.unknown-open-field`](../../tests/WireVectors/Preset.lean), [`preset.misnamed-open-field`](../../tests/WireVectors/Preset.lean), [`preset.nested-preset`](../../tests/WireVectors/Preset.lean) |
| `limits.exceeded` | [`definition.declared-contest-limit`](../../tests/WireVectors/Definition.lean) |
| `class.unsupported` | [`definition.ranked-core`](../../tests/WireVectors/Definition.lean), [`definition.attached-preset`](../../tests/WireVectors/Definition.lean) |
| `roll.order` | [`roll-audit.descending-handles`](../../tests/WireVectors/Roll.lean) |
| `roll.root` | [`roll-audit.wrong-root`](../../tests/WireVectors/Roll.lean), [`roll-range.missing-border`](../../tests/WireVectors/Roll.lean) |
| `roll.range` | [`roll-audit.misplaced-unit`](../../tests/WireVectors/Roll.lean) |
| `credential.type` | [`roll-credential.disallowed-type`](../../tests/WireVectors/Roll.lean), [`roll-credential.authority-key`](../../tests/WireVectors/Roll.lean) |
| `ceremony.signature` | [`ceremony.wrong-commit-signer`](../../tests/WireVectors/Guardian.lean) |
| `ceremony.incomplete` | [`ceremony.missing-final`](../../tests/WireVectors/Guardian.lean) |
| `proof.guardian` | [`ceremony.short-knowledge-proof`](../../tests/WireVectors/Guardian.lean) |
| `proof.ready` | [`readiness.another-guardian-factor`](../../tests/WireVectors/Guardian.lean) |
| `lock.order` | [`lock-order.ballot-before-lock`](../../tests/WireVectors/Log.lean) |
| `lock.signature` | [`lock.issuer-alone`](../../tests/WireVectors/Log.lean) |
| `lock.code` | [`lock.wrong-code-pin`](../../tests/WireVectors/Log.lean) |
| `log.root` | [`log-root.changed-entry`](../../tests/WireVectors/Log.lean) |
| `log.inclusion` | [`inclusion.changed-sibling`](../../tests/WireVectors/Log.lean) |
| `log.consistency` | [`consistency.changed-sibling`](../../tests/WireVectors/Log.lean) |
| `log.signature` | [`checkpoint.bad-log-line`](../../tests/WireVectors/Log.lean), [`checkpoint.duplicate-line`](../../tests/WireVectors/Log.lean), [`checkpoint.bad-third-witness`](../../tests/WireVectors/Log.lean) |
| `log.cosignature` | [`checkpoint.below-quorum`](../../tests/WireVectors/Log.lean) |
| `log.fingerprint` | [`close-fingerprint.wrong-transcript`](../../tests/WireVectors/Lifecycle.lean), [`fingerprint.changed-digest`](../../tests/WireVectors/Log.lean) |
| `report.zero` | [`zero-report.covered-ballot`](../../tests/WireVectors/Guardian.lean) |
| `close.order` | [`close-order.missing-voting`](../../tests/WireVectors/Lifecycle.lean) |
| `close.root` | [`voting-close.wrong-root`](../../tests/WireVectors/Lifecycle.lean) |
| `close.quorum` | [`voting-close.no-witness-signer`](../../tests/WireVectors/Lifecycle.lean) |
| `close.conflict` | [`held-close.other-root-at-same-size`](../../tests/WireVectors/Lifecycle.lean) |
| `amend.signature` | [`roll-amendment.issuer-alone`](../../tests/WireVectors/Roll.lean), [`roll-amendment.swapped-ecdsa`](../../tests/WireVectors/Roll.lean), [`roll-amendment.truncated-record-signature`](../../tests/WireVectors/Roll.lean) |
| `amend.credential` | [`roll-succession.retired-key`](../../tests/WireVectors/Roll.lean) |
| `amend.effect` | [`roll-succession.void-earlier-disabled`](../../tests/WireVectors/Roll.lean) |
| `amend.chain` | [`amendment.wrong-sequence`](../../tests/WireVectors/Definition.lean) |
| `amend.field` | [`effects.changed-election-id`](../../tests/WireVectors/Definition.lean), [`effects.replaced-witness-key`](../../tests/WireVectors/Definition.lean) |
| `amend.contests` | [`effects.omitted-contest`](../../tests/WireVectors/Definition.lean), [`options.count-new-option`](../../tests/WireVectors/Definition.lean) |
| `decision.signature` | [`decision-row.undeclared-signer`](../../tests/WireVectors/Lifecycle.lean) |
| `decision.target` | [`decision-row.other-handles-tracker`](../../tests/WireVectors/Lifecycle.lean) |
| `ballot.handle` | [`hybrid-ballot.unknown-handle`](../../tests/WireVectors/Ballot.lean) |
| `ballot.state` | [`hybrid-ballot.changed-state`](../../tests/WireVectors/Ballot.lean), [`state.old-ballot-after-first-amendment`](../../tests/WireVectors/Definition.lean) |
| `ballot.credential` | [`hybrid-ballot.replaced-key`](../../tests/WireVectors/Ballot.lean) |
| `credential.webauthn` | [`platform-ballot.other-challenge`](../../tests/WireVectors/Ballot.lean) |
| `ballot.signature` | [`hybrid-ballot.forged-signature`](../../tests/WireVectors/Ballot.lean) |
| `ballot.style` | [`hybrid-ballot.other-style`](../../tests/WireVectors/Ballot.lean) |
| `ballot.part` | [`hybrid-ballot.altered-part`](../../tests/WireVectors/Ballot.lean) |
| `ballot.column-count` | [`contest-proof.missing-column`](../../tests/WireVectors/Ballot.lean) |
| `ballot.shape` | [`approval.extra-limit`](../../tests/WireVectors/Ballot.lean) |
| `proof.selection` | [`contest-proof.above-column-bound`](../../tests/WireVectors/Ballot.lean) |
| `proof.limit` | [`contest-proof.above-total-limit`](../../tests/WireVectors/Ballot.lean) |
| `ballot.revision` | [`ballot-admission.skipped-revision`](../../tests/WireVectors/Lifecycle.lean) |
| `ballot.replacement` | [`ballot-admission.single-ballot-policy`](../../tests/WireVectors/Lifecycle.lean) |
| `tally.rows` | [`tally-coverage.missing-count`](../../tests/WireVectors/Tally.lean) |
| `tally.group` | [`tally-groups.overlap`](../../tests/WireVectors/Tally.lean) |
| `tally.quorum` | [`tally-shares.missing-guardian`](../../tests/WireVectors/Tally.lean) |
| `proof.share` | [`tally-shares.changed-response`](../../tests/WireVectors/Tally.lean) |
| `tally.combine` | [`tally-shares.lower-total`](../../tests/WireVectors/Tally.lean) |
| `tally.range` | [`tally-shares.above-turnout`](../../tests/WireVectors/Tally.lean) |
| `tally.unit` | [`tally-mix.wrong-contest`](../../tests/WireVectors/Tally.lean) |
| `tally.input` | [`tally-mix.reversed-trackers`](../../tests/WireVectors/Tally.lean) |
| `tally.mixers` | [`tally-mix.short-chain`](../../tests/WireVectors/Tally.lean) |
| `proof.shuffle` | [`tally-shuffle.changed-proof`](../../tests/WireVectors/Tally.lean), [`tally-shuffle.swap-one-column`](../../tests/WireVectors/Tally.lean) |
| `tally.opened` | [`tally-opened.changed-mark`](../../tests/WireVectors/Tally.lean) |
| `tally.audit-id` | [`tally-audit.other-row`](../../tests/WireVectors/Tally.lean) |
| `tally.totals` | [`tally-count.changed-total`](../../tests/WireVectors/Tally.lean) |
| `tally.cross-check` | [`tally-cross.changed-column`](../../tests/WireVectors/Tally.lean) |
| `export.signature` | [`export.canvass`](../../tests/WireVectors/Rows.lean) |
| `export.mismatch` | [`export.timestamp`](../../tests/WireVectors/Rows.lean) |
| `intake.not-open` | [`intake.before-opening`](../../tests/WireVectors/Intake.lean) |
| `intake.closed` | [`intake.at-closing`](../../tests/WireVectors/Intake.lean), [`intake.after-closing`](../../tests/WireVectors/Intake.lean) |

## Accepted controls

Match a case to its controls by suite and the name before the dot.

| Suite | Accepted cases |
| --- | --- |
| [Ballot](../../tests/WireVectors/Ballot.lean) | `hybrid-ballot.good`, `contest-proof.good`, `contest-proof.alternate`, `approval.good`, `platform-ballot.good` |
| [Definition](../../tests/WireVectors/Definition.lean) | `definition.good`, `shared-mix.good`, `history.good`, `effects.good`, `options.good`, `state.good`, `amendment.good` |
| [Encoding](../../tests/WireVectors/Encoding.lean) | `cbor.uint`, `cbor.uint-argument`, `cbor.array`, `cbor.two-levels`, `cbor.bytes`, `cbor.utf8`, `plain.printable`, `token.full-width`, `entry.at-limit`, `entry.six-fields`, `amendment.at-limit`, `critical.known-type`, `suite.integer`, `suite.curve`, `element.subgroup`, `scalar.below-order`, `element.curve-even-y`, `element.curve-odd-y`, `element.curve-identity` |
| [Guardian](../../tests/WireVectors/Guardian.lean) | `ceremony.good`, `readiness.good`, `zero-report.good` |
| [Intake](../../tests/WireVectors/Intake.lean) | `intake.at-opening`, `intake.last-open-second`, `intake.in-range-after-rollback` |
| [Lifecycle](../../tests/WireVectors/Lifecycle.lean) | `ballot-admission.good`, `close-order.good`, `voting-close.good`, `decision-row.good`, `close-fingerprint.good`, `held-close.good` |
| [Log](../../tests/WireVectors/Log.lean) | `checkpoint.good`, `checkpoint.additional-witness`, `checkpoint.unknown-line`, `log-root.good`, `inclusion.good`, `consistency.good`, `lock-order.good`, `lock.good`, `fingerprint.good` |
| [Preset](../../tests/WireVectors/Preset.lean) | `preset.good`, `credential-preset.good` |
| [Roll](../../tests/WireVectors/Roll.lean) | `roll-audit.good`, `roll-range.good`, `roll-credential.good`, `roll-amendment.good`, `roll-succession.good` |
| [Rows](../../tests/WireVectors/Rows.lean) | `count-row.signed`, `projection.complete`, `export.signed` |
| [Tally](../../tests/WireVectors/Tally.lean) | `tally-groups.two-cells`, `tally-shares.good`, `tally-coverage.good`, `tally-mix.good`, `tally-shuffle.good`, `tally-audit.good`, `tally-opened.good`, `tally-count.good`, `tally-cross.good` |
