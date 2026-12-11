# Paired recount arithmetic on two groups

The workload was fixed before timing. Use 1,024 and 4,096 counted ballots, four
vote-for-one contests, two options each, one group per contest and guardians
1 and 2 of a 2-of-2 polynomial. Each ballot contributes to all four contests.
Run two trials per size, integer then curve and curve then integer. Start
with in-memory ciphertexts treated as admitted. Time the product of both
coordinates of every ciphertext, membership checks on the eight aggregate pairs
and sixteen factors, verification of both share proofs per column, interpolation
and the eight bounded total equations. Exclude fixture generation and mutation
controls. Compare each result with a separate expected plaintext count.

The [Lean benchmark](../../tests/research/PairedRecount.lean) uses the same
loop, share challenge, bounds and final column equation for both groups.
Each option column is a lifted ElGamal sum. Ballot numbers start at zero. In
the four contests their residues modulo 3, 5, 7 and 11 select the first option
at residue zero, the second at residues one and two, and otherwise abstain.
The generator builds distinct ciphertexts with deterministic, publicly related
test nonces. The guardian fixture obtains each aggregate independently in
closed form from the nonce progression and residue counts. The timed verifier
must instead multiply the ciphertexts supplied for that column. Each column
needs two Chaum–Pedersen proofs whose challenge binds both coordinates, the
factor, the guardian, the key, the synthetic election and root, and the contest
and column. For the integer suite, a Lean equality checks that the bytes hashed
are exactly those of the normal share verifier. The curve uses compressed
49-byte points and SHA-512 with the same transcript fields.

For each group the verifier checks the two aggregate coordinates and every
factor for membership. For finite P-384 points it checks the curve equation
and multiplies by the group order. Both arithmetic runs call the same
[threshold check](../../SafeVote/Profile/Suite/Threshold.lean) to combine the
factors and verify each bounded claim. Controls change a total within the
turnout bound, change a proof response, move a proof to another column and
remove a ciphertext. All four must be refused.

## Measured costs

Native arm64 on an Apple M5 Max (18 CPU cores, 128 GiB), macOS 27.2.1.
Lean 4.36.0 (`611c117`), Lean's Clang 23.1.1 at `-O3`, Apple Clang 21.0.0
for the POSIX clock bridge. The repository base was `1530983e`. Each row
shows seconds in invocation order for one pair. Both invocations checked the
same totals. Process CPU time includes work charged to the benchmark
process. Wall time includes waits for the scheduler on this shared machine
during simulator startup. The one-minute load average exceeded 280 during
these trials.

| Ballots | Order | Integer CPU | P-384 CPU | Integer wall | P-384 wall |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1,024 | integer, P-384 | 0.242 | 0.562 | 2.230 | 4.549 |
| 1,024 | P-384, integer | 0.240 | 0.592 | 1.038 | 2.827 |
| 4,096 | integer, P-384 | 0.514 | 0.850 | 1.677 | 3.630 |
| 4,096 | P-384, integer | 0.513 | 0.857 | 1.715 | 2.727 |

At 1,024 ballots, the four contests returned `[342,682]`, `[205,410]`,
`[147,293]` and `[94,186]`. At 4,096 they returned `[1366,2730]`,
`[820,1638]`, `[586,1170]` and `[373,746]`. Both suites matched the
residue counts on every run. For the larger workload, scanning 32,768
ciphertexts and verifying the openings took about 0.51 CPU seconds on
integers and 0.85–0.86 on P-384. These costs describe these public arithmetic
paths and this host. An earlier wall-clock-only pass on the same checkout
gave 1.99–6.06 seconds on integers and 3.04–3.73 seconds on P-384 at 4,096
ballots, illustrating the effect of the concurrent load.

## Reproduce

Run from the repository root on a POSIX host with a process CPU clock and the
pinned Lean toolchain. Each invocation starts a fresh process. Both clocks
cover the in-memory recount. Process start, deterministic fixture creation
and refusal controls are outside the measured interval.

```sh
lake build SafeVote:static Hash:static
work=$(mktemp -d)
lake env lean -DwarningAsError=true -c "$work/recount.c" tests/research/PairedRecount.lean
cc -std=c11 -O3 -isystem "$(lean --print-prefix)/include" -c tests/research/recount-clock.c -o "$work/clock.o"
lake env leanc -O3 "$work/recount.c" "$work/clock.o" \
  .lake/build/lib/libsafevote_SafeVote.a \
  .lake/build/lib/libsafevote_Hash.a -o "$work/recount"
for ballots in 1024 4096; do
  for suite in int4096 p384 p384 int4096; do
    "$work/recount" "$suite" "$ballots" || exit 1
  done
done
```

## What the comparison covers

The benchmark starts with an agreed counted set, trusted guardian public
keys, one group per contest and supplied, in-memory group coordinates.
Admission proofs, cast signatures, replacements, signed closes, group
partitioning, wire decoding and guardian signatures are outside the timer.
The integer lane uses the generic arithmetic definitions, so its cost can
differ from the optimized signed verifier. The curve lane uses public
[Lean projective arithmetic](../../SafeVote/Sig/Ecdsa.lean) and converts to
affine for point encoding and comparisons. Its group-law and decoding gates
remain separate. Neither lane measures secret arithmetic.

The [definition reader](../../SafeVote/Format2/Definition.lean) explicitly
refuses the P-384 election suite with `class.unsupported`. At 4,096 ballots the integer ciphertext coordinates alone also occupy 32 MiB,
above the [16 MiB signed envelope limit](../spec/tally-wire.md). The registered
suite identifier and P-384 signature verification already used in the
integer profile do not supply a signed curve recount. A paired **signed
record** measurement needs a curve-capable definition, admission, ceremony
and tally verifier. [Definition refusal test](../../tests/Authorities.lean)
