# 14. Test-vector plan

Vectors are deterministic (all randomness from a fixed seed, §3.5) and
synthetic. Each chapter ships positive vectors (a conformant input a verifier
MUST accept) and negative vectors (one fault each, with the exact refusal code
from [chapter 12](12-verification.md) the verifier MUST return). Negative
vectors are drawn from the differential fuzzer, one per code. Vectors live under
`examples/sv2/` when the format is built; this chapter is the plan the builders
fill.

| chapter | positive vectors | negative vectors (→ code) |
| --- | --- | --- |
| 2 encoding | each of the four types; nested arrays; an optional present and absent | non-shortest int (`encoding.not-shortest`); indefinite length (`encoding.indefinite`); a map (`encoding.major-type`); bad UTF-8 (`encoding.bad-utf8`); over-long token (`encoding.token`) |
| 1 suite | `sv2-int4096-sha256` object | unknown suite id (`suite.unknown`); a non-element (`suite.element`) |
| 3 hashing | each proof's hash over a known statement, with the exact bytes | a flipped field reproduces a different challenge (→ the proof's code) |
| 4 definition | a minimal valid definition; a long general-election definition | dangling option reference, duplicate id, bad limit (each `definition.invalid`); limit over bound (`limits.exceeded`) |
| 5 roll/credentials | roll with per-unit subtrees; `voter-hybrid-prf`, `voter-hybrid`, `webauthn-es256` credentials; an amendment | out-of-order handles (`roll.order`); wrong root (`roll.root`); disallowed type (`credential.type`); bad WebAuthn assertion (`credential.webauthn`) |
| 6 ballot | vote-for-one; vote-for-N with a limit proof; approval; a `registered` and an `open` write-in; a ranked part | wrong column count (`ballot.column-count`); forged tracker signature (`ballot.signature`); altered part (`ballot.tracker`); false 0/1 (`proof.selection`); sum over L (`proof.limit`) |
| 7 log | tiles and a checkpoint with log signature and two cosignatures; a receipt with an inclusion proof | broken inclusion (`log.inclusion`); broken consistency (`log.consistency`); over-size entry (`row.oversize`) |
| 8 lifecycle | two closes; decisions; last-counts, reissue and none each resolving the counted set | missing quorum (`close.quorum`); conflicting closes (`close.conflict`); tally not over the counted set (`tally.input`) |
| 9 guardians | a 3-of-5 ceremony; a readiness proof and zero report | ceremony that fails to reconstruct K (`ceremony.incomplete`); bad share proof (`proof.share`) |
| 10 tally | a sum-path count; an open-path count with the cross-check | count out of range (`tally.range`); cross-check mismatch (`tally.cross-check`); bad shuffle (`proof.shuffle`) |
| 11 cast-as-intended | a draft-check recomputation that matches; an inclusion check | a mismatch report; a post-cast seed check refused |
| 12 verification | a full record passing steps 1–15 | one record per refusal code |

The positive full-record vector is the Kanawha County design case
([MASTER_PLAN.md](../../MASTER_PLAN.md)): a US House contest with one selection
and a write-in, at county scale, synthetic throughout.
