# 12. Refusal codes and verification steps

Every verifier — Lean, TypeScript, and any written from this specification —
runs the same numbered steps and reports the same refusal codes, so a refusal
means the same thing everywhere (J5). `sv-box-1` fixed no codes; `sv2` does.

## 12.1 Refusal-code registry

Codes are tokens `area.reason`. A verifier that refuses reports exactly one code
and the row or field at fault. Decision and reason codes on `decision` rows draw
from the public reason set (`reason.*`), whose detail stays private.

| code | raised when |
| --- | --- |
| `encoding.major-type` | a value uses a CBOR major type outside {0,2,3,4} |
| `encoding.not-shortest` | an item is not in preferred (shortest) serialization |
| `encoding.indefinite` | an indefinite-length item appears |
| `encoding.bad-utf8` | a text string is not well-formed UTF-8 |
| `encoding.control-char` | a disallowed control character appears in text |
| `encoding.token` | a token is empty, too long, or has a disallowed byte |
| `row.unknown-critical` | an unrecognised critical row type or version |
| `row.body-digest` | a body does not hash to the entry's `body-digest` |
| `row.oversize` | a log entry exceeds 65,535 bytes |
| `suite.unknown` | the definition names an unknown suite id |
| `suite.element` | a value is not a group element, or a scalar is ≥ the order |
| `definition.invalid` | a definition validity rule (§4.5) fails |
| `limits.exceeded` | a declared limit exceeds this verifier's configured bound |
| `roll.order` | roll handles are not strictly ascending, or the roll is empty |
| `roll.root` | the roll root or size does not match `H_R` |
| `credential.type` | a credential type is not in `policy.credentialTypes` |
| `credential.webauthn` | a `webauthn-*` assertion fails to verify |
| `ballot.style` | a ballot's contests are not those of the voter's style |
| `ballot.column-count` | a part's column count differs from the style |
| `ballot.signature` | the voting-key signature over the tracker fails |
| `ballot.tracker` | a part does not hash to the header's `partDigest` |
| `proof.selection` | a 0/1 selection proof fails |
| `proof.limit` | an L+1 limit proof fails |
| `proof.rank` | a rank range proof fails |
| `proof.share` | a partial-decryption proof fails |
| `proof.guardian` | a guardian knowledge proof fails |
| `proof.shuffle` | a proof of shuffle fails |
| `log.inclusion` | an inclusion proof does not reach the checkpoint root |
| `log.consistency` | a consistency proof between checkpoints fails |
| `log.signature` | the log signature on a checkpoint fails |
| `close.quorum` | a close lacks its quorum of valid signatures |
| `close.cosignature` | a required witness cosignature is missing or invalid |
| `close.conflict` | two closes sign different roots at one size |
| `ceremony.incomplete` | the ceremony record does not reconstruct K or a share key |
| `tally.input` | the tally input is not the counted set |
| `tally.range` | a decrypted count is outside `0..turnout` |
| `tally.cross-check` | opened ballots do not match the homomorphic totals (C6) |
| `reason.ineligible` · `reason.late` · `reason.duplicate` · `reason.affidavit` · `reason.superseded` · `reason.withdrawn` | public decision reasons |

## 12.2 Verification steps and the claim each establishes

A verifier runs these in order and stops at the first refusal. Each line states,
in one sentence, what passing the step establishes. The verification report
([J5](../assurance.md)) lists each step, its claim, counts, and pass or code.

1. **Decode.** Every row decodes under the four-type deterministic subset — the
   bytes are a well-formed `sv2` record.
2. **Suite.** The suite id is known and its parameters check — the group and
   widths every later step uses are fixed.
3. **Context.** `H_S, H_D, H_R, H_K` recompute from the definition, roll and
   keys — this is the election named by the election code the voter holds.
4. **Definition.** The definition is valid (§4.5) — contests, options, styles
   and policy are internally consistent.
5. **Roll.** The roll root and size match `H_R` and handles ascend — the voter
   list is exactly the one bound into the election code.
6. **Ceremony.** The ceremony record reconstructs K and every share key — the
   decryption key is shared k of n as declared.
7. **Ballots.** For each counted ballot: the credential type is allowed, the
   signature over the tracker verifies, each part hashes to its `partDigest`,
   the style and columns match, and every selection, limit and rank proof holds
   — each counted ballot is a well-formed encrypted ballot of an eligible
   credential, encrypting marks within the contest's rules, and is bound to this
   voter and revision.
8. **Amendments and decisions.** Amendments and decisions are correctly signed
   — credential replacements and eligibility outcomes are authorised.
9. **Counted set.** The counted set is derived by the declared replacement,
   precedence and decision rules — the ballots that count are exactly those the
   rules allow.
10. **Log.** Checkpoints carry the log signature and the witness quorum's
    cosignatures, and consistency holds across them — the record is the one the
    witnesses fixed, at an agreed content, with independent time evidence.
11. **Close.** Both closes carry their quorums and no conflict — the voting set
    and the canvass set are fixed.
12. **Sum tally.** For each sum-path contest, the aggregate, share proofs and
    range hold — each total is the number of counted ballots encrypting one in
    that column.
13. **Open tally.** For each open-path contest, the shuffle proofs verify, the
    input is the counted set, and the final ciphertexts decrypt with valid share
    proofs — the opened ballots are a re-encryption-equivalent permutation of the
    counted ballots, decrypted.
14. **Cross-check.** For a vote-for-N contest on the open path, opened marks
    equal the homomorphic totals — the grouping into ballots did not change any
    option's total.
15. **Exports.** Signed exports (results, CVR, events) match the rows they
    summarise — what officials publish equals what the record proves.

## 12.3 Conformance classes

- **Core (first use).** Steps 1–12 and 15; `variation` in {plurality, n-of-m};
  write-in modes `registered` and `open`; measures and retention contests; sum
  path, and open path with the cross-check (14) for vote-for-N; `voter-hybrid`
  and `voter-hybrid-prf` credentials; the integer suite.
- **Ranked.** Adds step 13 for ranked contests and their counting certificates.
- **Hidden replacement.** Adds the encrypted voter tag and its mix.

A verifier states which classes it implements; a record states which class it
requires (derivable from the definition).
