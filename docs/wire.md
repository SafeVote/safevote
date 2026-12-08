# Offline request contract v1

Each call processes one UTF-8 document. Requests use JSON arrays and unescaped strings. Fixed positions make repeated object keys impossible. ASCII space, tab, carriage return and newline can separate tokens. Every string uses only ASCII letters, digits, hyphen, underscore and period. Identifiers contain 1–64 characters. Case matters. Hosts handle localized labels independently of IDs.

The maximum input size is 1,048,576 bytes, nesting depth is 12, and an individual token can contain at most 617 characters. Decimal quantities in requests use strings of ASCII digits with no leading zero unless the value is zero. This preserves group elements across JavaScript, JVM and native callers. Response counts are small JSON integers. Response object order and whitespace carry no meaning.

## Tally

```text
["safevote-1", "tally", manifest, records]
manifest = [electionId, contests]
contest  = [contestId, selectionLimit, optionIds]
record   = [electionId, recordId, disposition, answers]
answer   = [contestId, selectedOptionIds]
```

A manifest contains 1–32 distinct contests, each with 1–64 distinct options. Its selection limit is between one and the number of options. A record supplies exactly one answer per contest in manifest order. An empty selection is an explicit abstention. Selected option IDs must be distinct, belong to the named contest, and fit its limit. The same option ID can appear in different contests.

A batch contains 0–1,024 records for a single manifest. Each opaque record ID must be unique across both dispositions. The host supplies the final disposition, either `cast` or `challenged`. A second submission with the same ID rejects the batch. An error invalidates the entire request. The host must resolve eligibility, re-votes and adjudication before calling the kernel and assign each frozen manifest a unique election ID. Equality of the election ID checks a label supplied by the host. Authenticating the manifest contents and binding source records to it requires separate evidence.

The response includes the election ID, cast and challenged record counts, and every contest and option in manifest order, including options with zero votes. Tied options retain their counts. The result supplies totals only. [Multi-contest example](../examples/tally.json) · [Expected response](../examples/tally.expected.json)

## Helios encrypted product

```json
["safevote-1","helios-product",[["1","1"]],["1","1"]]
```

The third field contains up to 1,024 public ciphertext pairs for a **single selection**. The fourth is the claimed aggregate pair. The example uses the group identity to show the shape. The [upstream ciphertext example](../examples/helios-product.json) uses the first option of the pinned legacy election. The fixture test exercises all three options. Each component must be strictly between zero and the pinned modulus and satisfy the subgroup membership equation. The checker multiplies components modulo the pinned prime. The empty product is the identity pair.

Success returns `{"version":1,"ok":true,"result":{"check":"helios-product","factors":1}}` for the example. This establishes equality for the supplied list. The caller supplies its election, key, selection, disposition and unique-ballot context. Subgroup membership alone gives no proof about encrypted choices. Proofs of ballot well-formedness, complete intake and correct threshold decryption are separate obligations. This operation uses public values only.

## Failure handling

Domain errors return `{"version":1,"ok":false,"error":"invalid-ballot"}` or another code from the table. No partial count is returned. The CLI exits with status 0 for success and 1 for rejection. Native transport failures use the statuses in the [C header](../native/safevote.h).

| Error code | Cause |
| --- | --- |
| `invalid-wire`, `invalid-decimal` | Malformed syntax, wrong tuple or field type, forbidden character or noncanonical decimal |
| `unknown-version`, `unknown-operation` | Unsupported dispatch value in a four-field request |
| `request-limit`, `depth-limit`, `token-limit`, `collection-limit` | A wire resource bound was exceeded |
| `invalid-manifest` | Invalid ID, duplicate contest or option, empty contest list, or invalid selection limit |
| `invalid-disposition`, `invalid-ballot` | Unknown disposition, election mismatch, wrong contests or disallowed selection |
| `duplicate-record` | Repeated record ID within this batch |
| `batch-limit` | Typed Lean entry point exceeded the record or factor cap. The wire decoder detects oversized arrays earlier with `collection-limit`. |
| `invalid-group-element`, `product-mismatch` | A group element failed validation or the aggregate differed |

A future protocol with additional fields or signing requirements needs its own version and canonical encoding. The v1 JSON representation is a local interchange format.
