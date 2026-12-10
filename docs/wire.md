# Offline request contract v1

Run `make reference-cli` for the historical [box operations](#public-remote-ballot-box) below. For the four historical research examples, run `make archive-cli` and pipe a fixture into the [test driver](../tests/ArchivedMain.lean) at `.lake/build/bin/safevote-archive` with no command arguments. Neither reader is shipped with the Format 2 poll. The [public client bindings](clients.md) accept Format 2 records only. The `v1` in this document names the JSON contract, independently of the C ABI revision.

A single request is one UTF-8 document on stdin. Requests use JSON arrays and unescaped strings. Fixed positions make repeated object keys impossible. ASCII space, tab, carriage return and newline can separate tokens. Every string uses only ASCII letters, digits, hyphen, underscore and period. Identifiers contain 1–64 characters. Case matters. Hosts handle localized labels independently of IDs.

For a single request the maximum input size is 1,048,576 bytes, nesting depth is 12, and an individual token can contain at most 617 characters. Decimal quantities in requests use strings of ASCII digits with no leading zero unless the value is zero. This preserves group elements across JavaScript, JVM and native callers. Response counts are small JSON integers. Response object order and whitespace carry no meaning.

## Public remote ballot box

For `box-config`, `box-envelope` and `box-receipt`, pipe a single request into `.lake/build/bin/safevote-reference` with no command arguments. A successful receipt check verifies admission.

For a [streaming check](box-wire.md#interfaces-and-claims), run `.lake/build/bin/safevote-reference MODE PIN` with an independently obtained election fingerprint. Use `inspect` for a board before close, `aggregate` for a closed board or `recount` for a complete result. Each compact JSON row on stdin ends in LF, including the last. The 1,048,576-byte limit applies to each row before LF. The complete stream can be larger.

To check whether a return counted, use `recount-with-receipt` and send the private ticket as the first line on stdin, followed by the complete public record. Keep the ticket out of command arguments. Check the returned `receipt` field even when the recount succeeds. See the [sample commands](remote-box.md#recount-the-format-1-sample).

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

The response includes the election ID, cast and challenged record counts, and every contest and option in manifest order, including options with zero votes. Tied options retain their counts. The result supplies totals only. [Multi-contest example](../tests/fixtures/tally.json) · [Expected response](../tests/fixtures/tally.expected.json)

## Helios encrypted product

```json
["safevote-1","helios-product",[["1","1"]],["1","1"]]
```

The third field contains up to 1,024 public ciphertext pairs for a **single selection**. The fourth is the claimed aggregate pair. The example uses the group identity to show the shape. The [upstream ciphertext example](../examples/helios-product.json) uses the first option of the pinned legacy election. The fixture test exercises all three options. Each component must be strictly between zero and the pinned modulus and satisfy the subgroup membership equation. The checker multiplies components modulo the pinned prime. The empty product is the identity pair.

Success returns `{"version":1,"ok":true,"result":{"check":"helios-product","factors":1}}` for the example. This establishes equality for the supplied list. The caller supplies its election, key, selection, disposition and unique-ballot context. Subgroup membership alone gives no proof about encrypted choices. Proofs of ballot well-formedness, complete intake and correct threshold decryption are separate obligations. This operation uses public values only.

## ElectionGuard 2.1.0 context

```text
["safevote-1", "eg-context",
 ["2.1.0", [pChunks, qHex, gChunks], guardians, quorum, manifestChunks],
 [parameterHashHex, baseHashHex]]
```

Supply the parameters and claims from the record being examined. The version in the tuple is the ElectionGuard design version. This tuple is SafeVote’s local byte interface. Read the manifest file as bytes, including any trailing newline. Hex-encode those bytes without parsing or reserializing them. A chunk array contains lowercase hex strings of 256 decoded bytes each, with 1–256 bytes in the final chunk. The empty byte string is `[]`. Each of `p` and `g` occupies 512 bytes, each digest and `q` occupies 32. The prototype supports up to 65,536 manifest bytes. Guardian count and quorum are canonical decimal strings satisfying `1 ≤ quorum ≤ guardians < 2³¹`.

Success returns `check = "eg-context"`, `profile = "2.1.0"`, and the checked lowercase `parameterHash` and `baseHash`. This verifies consistency with the submitted bytes and the fixed group. A client identifying a real election needs an independently authenticated context. Even an empty byte string can have a correct digest. The check makes no assertion about a manifest’s contents, a joint key or a ballot. The fixture includes UTF-8 and a trailing newline. Python’s standard-library HMAC reproduces both expected digests in the tests. [Fixture](../examples/eg-context.json) · [Expected response](../examples/eg-context.expected.json) · [Specification §5.5.1](../references/protocols/electionguard-2.1.pdf)

## Remote ballot replacement model

```json
["safevote-1","remote-last-authorized-model","demo-epoch",[
  ["demo-epoch","credential-a","ballot-first"],
  ["demo-epoch","credential-b","ballot-other"],
  ["demo-epoch","credential-a","ballot-replacement"]
]]
```

Supply a frozen, oldest-first sequence of up to 1,024 already-authorized submissions, each with an election ID, election-scoped credential handle and ballot ID. All three follow the v1 identifier grammar. A replay or ballot ID shared across credentials rejects the entire input. Repeated credentials with distinct ballot IDs are valid replacements. The example returns the effective IDs `["ballot-other","ballot-replacement"]` in final submission order and a superseded count of one. Empty input yields an empty list and zero. This private reference model trusts the authorization and order supplied by the caller. Use synthetic handles for tests. Publishing a real credential-to-ballot history could link votes or expose revoting. A public remote verifier will need separate privacy-preserving evidence for the selection of the final set. [Fixture](../examples/remote-last-authorized.json) · [Expected response](../examples/remote-last-authorized.expected.json) · [Lean model](../SafeVote/Remote.lean)

## Failure handling

Domain errors return `{"version":1,"ok":false,"error":"invalid-ballot"}` or another code from the table. No partial count is returned. The CLI exits with status 0 for success and 1 for rejection.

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
| `invalid-hex`, `invalid-chunk` | Invalid lowercase hex or fixed width, or a noncanonical chunk length |
| `unsupported-eg-version`, `nonstandard-group`, `invalid-quorum` | ElectionGuard design, standard group or guardian constraints failed |
| `parameter-hash-mismatch`, `base-hash-mismatch` | The claimed digest differs from the recomputed value |
| `manifest-limit` | Typed context check exceeded the manifest byte limit. The wire decoder bounds the chunk count first. |
| `invalid-remote-id`, `election-mismatch` | Invalid handle or a submission belongs to another election |

A future protocol with additional fields or signing requirements needs its own version and canonical encoding. The v1 JSON representation is a local interchange format.
