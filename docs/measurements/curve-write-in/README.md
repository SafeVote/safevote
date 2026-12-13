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
