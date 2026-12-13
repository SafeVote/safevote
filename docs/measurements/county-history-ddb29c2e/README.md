# One signed history for 48,898 voters

The [county election case](../../spec/county-record.md#signed-history-replay)
starts with a single closed history. This trial uses the generator,
native sealer and replay driver at `ddb29c2e`. It stops at the ordered
input to the first shuffle. The separate [65-voter count](../../spec/mix-packet.md#a-complete-65-voter-count)
exercises the later stages on a smaller election.

## Conditions

The trial began on 12 December 2026 on an Apple M5 Max with 18 cores
and 128 GiB of RAM running macOS 27.2.1, Node 24.24.0 and Lean 4.36.0.
Other test processes were active. Use one generation attempt and
one native replay on those bytes. Each process group has a 5,400-second
wall limit and an 8 GiB sampled resident memory limit. Sample every
half second, stop on either limit and retain the result. Record the
parent's peak resident bytes from the operating system separately.

Each synthetic voter gets a fresh hybrid signing credential and casts
once. The generator checks the plaintexts with the public test key.
The first 48,897 votes select Kim and the last writes in A. Each part
has four encrypted marks and one encrypted two-byte text value.
[Eight Lean workers](../../../tests/CountySeal.lean) prepare the parts.
Node uses a 4,096 MiB heap limit and spools the signed ballot bodies
before writing the complete file.

| Check | Required outcome |
| --- | --- |
| Generate | Produce one SVT1, separate definition pin and code, and 48,898 ordered trackers. |
| Native replay | Verify 48,907 entries through both closes, recover all 48,898 counted ballots and match every tracker in log order. |
| Matrix comparison | Independently recover every ciphertext pair from the signed parts and match the 48,898 × 5 matrix, both roots and the first stage's input commitment. |

## Observations

Generation succeeded in 523.942 seconds. The parent process peaked at
2,842,476,544 resident bytes. The highest sampled process-group total
was 2,816,131,072 bytes. Sampling can miss a short peak. The signed
history is 676,495,081 bytes. The [reproduction commands](../../spec/county-record.md#signed-history-replay)
produce a new set of signing keys each time.

| Input | Identifier for this run |
| --- | --- |
| Definition pin | `64edd975467e46d61a36a3470a9ca44daf354ae9cac8ec6039b4edbc953a427c` |
| Election code | `f4f82fcde4138fb54365f374edb62159404f5e0851e3430d445465b382dc41dd` |
| History SHA-256 | `264d798688396887fa88b442acf120ab23ecdd44cffe3cebde9d45a09251b19a` |
| Tracker file SHA-256 | `4a70ace56ec55fe9226b77c8dcb10dda20879ac445e7024953eca502710a333d` |

## Replay result

Lean recovered all **48,898 counted ballots** from 48,907 entries. The
voting and canvass closes occupied positions 48,905 and 48,906. Every
tracker matched in order. The [independent reader](../../../tests/check-county-history.ts)
matched all 244,490 ciphertext pairs against the signed parts, checked
the roots and reproduced the commitment to the first shuffle input.
The input and output digests still matched after comparison.

| Phase | Wall seconds | Parent peak bytes | Sampled group peak bytes |
| --- | ---: | ---: | ---: |
| Native replay | 3,340.750 | 1,507,590,144 | 1,507,590,144 |
| Independent matrix comparison | 3.240 | 431,849,472 | 431,095,808 |

The [native report](replay.json) records 3,200.806 seconds verifying the
closed history, 126.044 seconds deriving the matrix and checking trackers,
and 12.712 seconds writing and hashing the 252,118,091-byte matrix.
The matrix comparison checks extraction separately from signature and
proof verification. Neither process reached a resource limit.

| Output | SHA-256 |
| --- | --- |
| Native report | `4e5aa4b9b7db6d59e276170125dd067706b9102dbfff0e9d52acef15d320230c` |
| Matrix | `525f2fd154ff860313829ff25a6c287e475e4c00911eed4e7a978c1264239530` |

Keep the full signed count open until both shuffle stages, the opening
proofs, both counts and the signed export verify for one county election.
