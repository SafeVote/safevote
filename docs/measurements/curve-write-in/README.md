# P-384 write-in experiment

[CURVE-05](../../open-work.md#curve-05) asks how the curve suite should
encode a write-in name. This experiment tries the fixed two-byte layout
from [§6.7](../../spec/06-ballot.md). It keeps the same slot width for
every name, including a blank. The alternative in the [suite discussion](../../spec/README.md#curve-suite)
uses fewer points but has a text-dependent search for a valid x coordinate.

## Trial design

On the same Apple M5 Max as the [shuffle trial](../curve-shuffle/README.md),
use native Lean with one slot, a limit of 48 UTF-8 bytes and 24 points.
Run each case once in the order below. Report elapsed monotonic nanoseconds
separately for encoding and decoding and the count of point selection
retries. The comparison is exact equality of UTF-8 bytes after decoding.
The chosen inputs are already NFC. Normalization by a voter interface and
the timing of encryption and threshold opening are separate questions.

| Input | Required result |
| --- | --- |
| Empty string | 24 points, recovers the empty string |
| `Zoë García 李` with precomposed ë and í | 24 points, recovers the full name |
| 46 ASCII A characters followed by É (U+00C9) | Exactly 48 bytes, 24 points, recovers the full name |
| The same name followed by ASCII X | 49 bytes, refused before producing points |

Each word is an unsigned big-endian integer in 0 through 65,535.
Zero padding fills the unused positions. Encode the word as a scalar
multiple of the suite generator. Each word has a direct mapping, so
point selection always takes zero retries. Decoding concerns public
points after opening. Treat these timings as observations of a research
candidate, with no conclusion about the timing of secret operations.

## Results

One run at `0ab7ccec` on 12 December 2026 used Lean 4.36.0 on macOS arm64.
The [driver](../../../tests/CurveWriteIn.lean) timed each call separately
with the monotonic clock. The four inputs were fixed in that revision
before the measurement. Other jobs ran on the same host.

| Input | UTF-8 bytes | Points | Retries | Encode ns | Decode ns | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Empty | 0 | 24 | 0 | 182,458 | 182,709 | Exact |
| Zoë García 李 | 16 | 24 | 0 | 2,137,458 | 155,464,917 | Exact |
| 46 A characters and É | 48 | 24 | 0 | 5,928,417 | 347,450,917 | Exact |
| The same plus X | 49 | 0 | 0 | 250 | Skipped | Refused |

The [Lean decoder](../../../SafeVote/Format2/CurveWriteIn.lean) uses a
256-entry table for the low byte and up to 256 lookups for the high
byte. It checks the original bytes again after each lookup.
`decodeWord_ok` proves every recovered word re-encodes to the supplied
point. The shared [slot decoder](../../../SafeVote/Format2/WriteInChunks.lean)
checks UTF-8, padding and controls. The tests also check odd slot limits,
missing and extra words, malformed points, a point just beyond the word
range, malformed UTF-8 and data after padding.

## Recommendation

Use fixed words for the first P-384 draft. The existing slot rules carry
over directly and every possible word maps to a point. The cost at this
limit is 24 ciphertexts per slot. Opening the full name in this trial took
about 347 ms. The lookup search depends on the opened word, and the
measured encoding times also vary with the input. The implementation
remains a public diagnostic. Device secrecy and the decision to enable
P-384 write-ins are separate from this comparison.

Use the [proposed domain tag](../../spec/README.md#curve-suite) for
interoperability testing. The [eight vectors](../../../tests/fixtures/p384-hash.json)
publish the message, tag and compressed point for each of the five RFC
examples and each of the three shuffle generators. The
[Lean check](../../../tests/P384Hash.lean) and the independent
[test implementation](../../../tests/p384-shuffle-group.ts) agree on all
eight. The shuffle also checks the [seed convention](../curve-shuffle/README.md#fixed-inputs)
against the complete list of generators.

Run `make curve-write-in-test curve-shuffle-test` for correctness.
The native timing command is `build/curve/CurveWriteIn --measure`.
