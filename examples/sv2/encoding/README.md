# Vectors for the encoding of format 2

[vectors.txt](vectors.txt) holds 478 inputs and the answer a reader of format 2 gives to each. The encoding is deterministic CBOR in four major types: unsigned integers, byte strings, text strings and arrays. [Chapter 2 of the draft](../../../docs/spec/02-encoding.md) defines it. Someone who writes another reader needs this directory and nothing else from the repository.

The [Lean codec](../../../SafeVote/Cbor.lean) and the [TypeScript codec](../../../tests/reference/cbor.ts) give every answer in the file. `make engine-test` fails if either does not.

## The file

A line that starts with `#` is a comment and an empty line means nothing. The other lines come in pairs, a request and then its answer:

```
request   <entry> <depth> <size> <hex>
answer    accept <bytes read> <value>
          refuse <code>
```

- `<entry>` says what the input should be. The table below lists the four entries.
- `<depth>` and `<size>` are the two limits, in decimal.
- `<hex>` is the input in lowercase hexadecimal. The request for the empty input ends after the size.
- `<bytes read>` is the number of bytes the item takes, in decimal. For `prefix` the rest of the input starts there. For the other entries it is the length of the input.
- `<value>` is the item in the notation described below.
- `<code>` says why the input was refused.

| Entry | The input is accepted when |
| --- | --- |
| `item` | it is exactly one item |
| `prefix` | it starts with one item. What follows the item is not looked at. |
| `token` | it is exactly one text string that is a token: 1 to 64 bytes, each an ASCII letter, a digit or one of `-`, `.`, `_` and `:` |
| `text` | it is exactly one text string with no C0 or C1 control character, which means none of U+0000 to U+001F and none of U+0080 to U+009F |

## The limits

`depth` bounds how deeply arrays nest. An item that is not an array has depth 0. An array has depth 1 more than the deepest of its items, so the empty array has depth 1.

`size` bounds the bytes of the item. For `item`, `token` and `text` an input longer than `size` is refused before any of it is read. For `prefix` the reader looks at the first `size` bytes of the input and no further.

The format fixes neither number. A verifier is configured with them. The vectors use 16 and 65536 except where a limit is the subject.

## The value

The value is in one spelling of the diagnostic notation of RFC 8949 section 8, in ASCII.

| Item | Written as | Examples |
| --- | --- | --- |
| Unsigned integer | decimal digits | `0`, `18446744073709551615` |
| Byte string | `h'`, the bytes in lowercase hexadecimal, `'` | `h''`, `h'01ff'` |
| Text string | between double quotes. `\"` is the quotation mark and `\\` the backslash. Every other character from U+0020 to U+007E stands for itself. Any other character is `\uXXXX` for each of its UTF-16 code units, in lowercase hexadecimal, so a character above U+FFFF is two of them. | `""`, `"sv2"`, `"\u00e9"`, `"\ud83d\uddf3"` |
| Array | `[`, the items with `, ` between them, `]` | `[]`, `[1, [2, 3]]` |

## The refusals

The [Lean refusal proofs](../../../SafeVote/Cbor/Refusal.lean) cover whole-item and prefix size checks, malformed length heads, byte-string bounds, UTF-8 validity and the first failed array child after any number of correctly encoded siblings. The array theorem applies to readable windows below 2⁶⁴ bytes. The [native parity test](../../../tests/test_cbor.ts) gives both readers hand-written expected answers for competing faults, including a nested bad child and a valid prefix followed by malformed bytes.

A refused input gets one code. When more than one thing is wrong with it, the code is for the first that a reader meets if it decides in this order.

1. For `item`, `token` and `text`: the input is longer than `size`. The code is `encoding.size`.
2. The reader takes the item from the front of the input and the items of an array one after another. For each item, in this order:
   1. No byte is left: `encoding.truncated`.
   2. The first byte has major type 1, 5, 6 or 7: `encoding.major-type`. Its other five bits are not looked at, so `ff` and `bf` get this code.
   3. The first byte has additional information 28, 29 or 30: `encoding.reserved`. It has 31: `encoding.indefinite`. That includes `1f`.
   4. Bytes of the argument are missing: `encoding.truncated`.
   5. The argument is not in its shortest form: `encoding.not-shortest`.
   6. The item is an array and `depth` arrays are already open around it: `encoding.depth`. This is decided at the head of the array, before any of its items.
   7. The item is a string and fewer bytes are left than its length: `encoding.truncated`.
   8. The item is a text string and its bytes are not well-formed UTF-8: `encoding.bad-utf8`.
3. For `item`, `token` and `text`: bytes are left after the item. The code is `encoding.trailing`.
4. For `token` and `text`: the item is not a text string, which is `schema.type`. Otherwise the text breaks the rule of the entry, which is `encoding.token` or `encoding.control-char`.

For `prefix`, a byte is left only if it is among the first `size` bytes of the input. Where the reader runs out of them in steps 2.1, 2.4 and 2.7, the code is `encoding.size` if the input is longer than `size` and `encoding.truncated` if it is not.

Well-formed UTF-8 is what table 3-7 of the Unicode Standard allows: every character in its shortest form, no surrogate and nothing above U+10FFFF. No entry normalises a text, and U+FEFF is a character like any other. U+007F is not a C0 or C1 control character and passes `text`.

[Chapter 12 of the draft](../../../docs/spec/12-verification.md) names the wire errors and gives their order for a log entry. The generic codec also has internal schema diagnostics such as `schema.type`. The `log-entry` command checks the six fields and reports malformed shapes as `encoding.shape`. On success it prints `accept <bytes read> <leaf hash in lowercase hex> <value>`. [The entry tests](../../../tests/test_entry.ts) check the Lean reader against independent hashes and expected refusals.

## Running the vectors

From the root of the repository, after `make diagnostics`:

```
awk '!/^#/ && NF { if (n++ % 2 == 0) print }' examples/sv2/encoding/vectors.txt | .lake/build/bin/safevote-diagnostics cbor lines
```

prints the 478 answers in the order of the file. `safevote-diagnostics cbor lines` answers one request for each line of its standard input. `safevote-diagnostics cbor <entry> <depth> <size>` answers for one input, which it reads as raw bytes from its standard input, and exits with status 0 if it accepted.

`make engine-test` runs [the test](../../../tests/test_cbor.ts) that requires each recorded answer of both codecs. It then puts further inputs and a seeded [fuzz campaign](../../../tests/fuzz_cbor.ts) to both and requires the same answer from each.

## Regenerating the vectors

After `make diagnostics`, run these commands from the repository root. They work offline and leave the published answers untouched.

```sh
tmp=$(mktemp -d)
node tests/cbor/generate.ts > "$tmp/vectors.txt"
cmp "$tmp/vectors.txt" examples/sv2/encoding/vectors.txt
```

The [generator](../../../tests/cbor/generate.ts) starts from [303 synthetic inputs](../../../tests/cbor/synthetic.ts) and the [RFC examples](../../../tests/cbor/rfc8949.txt). It uses the test-only TypeScript encoder for values, literal bytes for malformed encodings and explicit limits for boundary cases. It asks native Lean and the TypeScript oracle to agree on every answer before printing the file. The ordinary [codec test](../../../tests/test_cbor.ts) checks the regenerated bytes against the checked-in file and puts each recorded request to both readers.

To check the RFC inputs independently, save the exact text edition identified below as `rfc8949.txt`. With the same temporary directory, run

```sh
node tests/cbor/generate.ts --extract-rfc rfc8949.txt > "$tmp/rfc8949.txt"
cmp "$tmp/rfc8949.txt" tests/cbor/rfc8949.txt
```

Extraction checks the full document’s SHA-256 before joining wrapped cells in table 6 and grouping the hexadecimal examples under their Appendix F.1 headings. The excerpt retains the notice and source order. It contains no SafeVote answers.

## What the vectors leave out

- No accepted vector has a string of 65,536 bytes or more, or an array of that many items, because one such line would be longer than the rest of the file. The four-byte and eight-byte forms of a length therefore occur in integers and in refusals only. The test puts a byte string, a text and an array of that size to both codecs. The eight-byte form of a length begins at 4,294,967,296 bytes, and no test reads a string that long.
- These are vectors for the encoding alone. The rows of format 2 and their fields get vectors of their own when they are built, as [chapter 14 of the draft](../../../docs/spec/14-test-vectors.md) plans.

## Examples from RFC 8949

The last two sections of the file take their inputs from RFC 8949. Everything before them is synthetic and was written for this project.

| Provenance | Value |
| --- | --- |
| Document | C. Bormann and P. Hoffman, *Concise Binary Object Representation (CBOR)*, RFC 8949, STD 94, December 2020 |
| Parts used | Appendix A, table 6: the encoding and the diagnostic notation of all 81 rows. Appendix F.1: all 94 examples and the headings of their groups. |
| Retrieved | 2026-12-09 from <https://www.rfc-editor.org/rfc/rfc8949.txt> |
| SHA-256 of the text | `f1164a5b31a39350ad46abe29b83575eb933ca6c45366989c118b6b1058a214a` |
| Errata | One on that day, [8589](https://www.rfc-editor.org/errata/eid8589), on section 5.6.1. It concerns neither appendix. |
| Terms | Copyright (c) 2020 IETF Trust and the persons identified as the document authors. The IETF Trust's [list of Code Components](https://trustee.ietf.org/documents/trust-legal-provisions/code-components-list-3/) names tables of values and CBOR, and we take these examples to be such components. Section 4.c of the Trust's [Legal Provisions](https://trustee.ietf.org/license-info) licenses Code Components under the Revised BSD License. The RFC's own notice calls it the Simplified BSD License, a name the Trust corrected on September 21, 2021 without changing the license. The notification of section 6.d and the attribution that section 4.d asks for stand at the head of both sections of the file. |
| Expected result | The RFC gives the notation of every row of table 6. The 24 rows that use only the four types are accepted with exactly that notation. The other 57 are refused, 49 as `encoding.major-type` and 8 as `encoding.indefinite`. The RFC calls every example of Appendix F.1 not well-formed, and all 94 are refused. Which code a refused example gets is this project's answer and not the RFC's. |
