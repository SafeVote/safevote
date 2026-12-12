# Signed selection limits and capacity boundaries

This RULE-06 campaign follows a signed measure from its locked definition through its final tally. It fixes rule combination 0, a plurality measure with automatic acceptance, one hybrid credential per voter and one ballot per credential. The following cases define the stopping test. C is the number of choices and V is the signed selection limit.

| Case | C | V | Registered voters | Signed caps | Expected definition and tally |
| --- | ---: | ---: | ---: | --- | --- |
| one-equal | 1 | 1 | 1 | exact | accept |
| one-above | 1 | 2 | 2 | exact | accept |
| two-below | 2 | 1 | 2 | exact | accept |
| two-equal-roll | 2 | 2 | 64 | exact | accept |
| two-above | 2 | 3 | 3 | exact | accept |
| two-uint64 | 2 | 18446744073709551615 | 2 | maximum | accept |
| four-below | 4 | 2 | 3 | exact | accept |
| four-equal | 4 | 4 | 2 | exact | accept |
| four-above | 4 | 5 | 2 | exact | accept |
| wide | 1024 | 1 | 1 | exact | accept |
| short-options | 2 | 1 | 2 | options cap 1 | refuse `limits.exceeded` |
| short-columns | 2 | 1 | 2 | columns cap 1 | refuse `limits.exceeded` |
| short-roll | 2 | 1 | 2 | roll cap 1 | refuse `limits.exceeded` |

The exact signed policy binds one contest, C options per contest, C columns per ballot, the actual registration count and zero write-in bytes. The maximum policy uses 256 contests, 1024 options per contest, 2048 columns per ballot, 4294967295 registrations and zero write-in bytes. Each refusal changes one capacity from the accepted two-below case.

The contest lists choice-1 through choice-C. The ballot style displays them in reverse. Voters numbered 0, 2, 4 and so on mark the first min(C, V) options in contest order. The other voters submit blank ballots. Every registered voter casts once. Each marked option must have one vote per even-numbered voter and each remaining option must have zero.

The runner checks the definition hash and two pins, reads the signed caps and option orders, and checks every ciphertext against the known rehearsal key. It checks the attached limit proof is present exactly when V is below C. The public verifier authenticates the definition, selects the counted revisions and verifies the entire tally. Reconciliation checks each observation against its specified case and requires exactly one observation per case.

From the repository root, with the native verifier built, run

```sh
mkdir -p build/wire02
node tests/test_rule_capacity.ts --small > build/wire02/capacity-small.jsonl
node tests/test_rule_capacity.ts --wide > build/wire02/capacity-wide.jsonl
node tests/test_rule_capacity.ts --reconcile build/wire02/capacity-small.jsonl build/wire02/capacity-wide.jsonl
```

The wide case can also consume a saved four-line generator output with `--wide FILE`. Its single 1024-column ballot exercises the profile option ceiling. The 64-registration case separately exercises actual roll size. The maximum signed cap case uses two actual voters.

## Recorded run

On December 12, 2026 the verifier accepted all ten positive definitions and their tallies. All three short-cap definitions and their tallies returned `limits.exceeded`. The 64-voter tally counted every ballot and returned 32 votes for each choice. The 1024-column tally returned one vote for choice-1 and zero for the remaining 1023 choices. Reconciliation returned `{"verified":13}`.

| Observations | Cases | SHA-256 of the JSONL |
| --- | ---: | --- |
| capacity-small.jsonl | 12 | `6a355cba89b8fa530d1a9fc167ba3bc83721844885b14d5fcc1ed6f7e7ca0e85` |
| capacity-wide.jsonl | 1 | `f7045f61a39d71ddaea241016b1862e1a8283ea2e33f6fba4f1660e8aaf72a26` |

The [combined report](results.jsonl) contains the 12 small cases followed by the wide case. Each run signs fresh evidence. The observation digests cover the public outcomes printed after verification.
