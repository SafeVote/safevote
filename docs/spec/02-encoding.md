# 2. Canonical encoding and rows

## 2.1 The encoding

Everything that is hashed or signed is encoded as **deterministic CBOR**
(RFC 8949). The subset is restricted to four CBOR major types:

| major type | CBOR | use in `sv2` |
| --- | --- | --- |
| 0 | unsigned integer | counts, indices, enumerated booleans |
| 2 | byte string | digests, group elements, scalars, keys, signatures, blobs |
| 3 | text string | internationalised text, identifiers, enumeration tokens |
| 4 | array | every structure |

No negative integer (major 1), map (major 5), tag (major 6), or
simple/float value (major 7, including `false`, `true`, `null`) appears in any
`sv2` object. A decoder MUST refuse an item of any other major type and MUST
refuse an indefinite-length item.

The deterministic rules of RFC 8949 §4.2.1 apply and the verifier enforces them
on input: "Preferred serialization MUST be used" (the shortest-form argument —
"0 to 23 … MUST be expressed in the same byte as the major type", "24 to 255 …
only with an additional uint8_t", and so on), and "Indefinite-length items
MUST NOT appear." Because there are no maps, the map-key-ordering rule of
§4.2.1 and the length-first variant of §4.2.3 do not arise.

Derived conventions:

- A **boolean** is `uint` 0 (false) or 1 (true); the decoder refuses any other
  value where a boolean is expected.
- An **optional** value is an array of zero or one element (`[? T]`), never a
  `null`.
- An **enumeration** is a short ASCII text string drawn from a registry in this
  specification. An unknown value is a refusal unless the surrounding type says
  it is skippable.

## 2.2 Arrays, not maps

`sv2` uses arrays with fixed positional meaning and never CBOR maps. The reason
is the hazard RFC 8949 names for maps: a map "that has duplicate keys may be
well-formed, but it is not valid, and thus it causes indeterminate decoding"
(§3.1), and a CBOR-based protocol "MUST define what to do when a receiving
application sees multiple identical keys" and "MUST NOT specify that changing
the key/value pair order in a map changes the semantics" (§5.6). Positional
arrays have no key-ordering freedom and no duplicate-key case, so the
uniqueness theorem (encoding is a function of value, and the only byte string
that decodes to a value is its encoding) is short to state and to prove. This
is the property the parallel codec work proves in Lean and TypeScript; keeping
to four types and to arrays is what keeps it small.

See the [decision record](15-decisions.md#d2-arrays-not-maps) for the arrays /
maps choice and its evidence.

## 2.3 Identifiers and text

**Identifier tokens** (`token` in [schema.cddl](schema.cddl)) — row types,
enumeration values, element ids in the definition — are 1 to 64 bytes from the
ASCII set `[A-Za-z0-9]` and `-`, `.`, `_`, `:`. They are compared bytewise. No
case folding or Unicode processing is applied to a token.

**Internationalised text** (`i18n`) is a non-empty list of `[BCP 47 tag,
string]` pairs (candidate names, contest titles, oath text). The producer MUST
emit each string in Unicode Normalization Form C (NFC). The verifier does not
normalise: it checks only that each string is well-formed UTF-8, contains no C0
or C1 control character except where a type explicitly allows one, and is
within the declared byte length. This keeps Unicode normalisation tables out of
the zero-dependency Lean verifier; because every binding is over bytes, two
producers that both follow the NFC rule produce the same bytes and the same
hashes. Write-in text opened on the [open path](10-tally.md) is grouped for
adjudication by byte equality, and any further merging is recorded as a canvass
decision, not done silently by the verifier. See the
[decision record](15-decisions.md#d3-text-normalisation).

## 2.4 Rows

Every object in the record is a **row**:

```
row = [type, version, body]
```

- `type` is a token naming the row's kind (`definition`, `ballot-header`,
  `decision`, `mix`, …; the registry is the list of `body-blob` alternatives in
  the schema and the per-chapter definitions).
- `version` is a uint. A new byte layout, a new hash input or a changed status
  meaning for a given `type` takes a new `version` (the rule in
  [CONTRIBUTING.md](../../CONTRIBUTING.md)).
- `body` is the typed body object for that `type` and `version`.

A body is encoded on its own and stored **content-addressed** at
`blob/<hex(sha256(body-bytes))>` ([chapter 7](07-log.md)). The log carries, per
row, a compact **log entry** `[type, version, critical, body-digest, public]`,
where `public` holds the few fields the log can be processed from without
fetching the body (for a ballot: the handle, credential id and revision; for a
decision: the handle and tracker). The Merkle leaf is computed over the log
entry (§7).

### Critical and skippable

Each row carries a `critical` flag. A verifier that does not recognise the
`type` (or its `version`):

- MUST refuse the whole record if the row is **critical** (definition, roll,
  keys, ballot, close, tally, decision, amendment);
- MAY skip the row if it is **skippable** (an export pointer, an annotation, a
  future additive row type), provided skipping it changes no count the verifier
  reports.

The specification states, per row type, whether it is critical. A producer MUST
NOT mark a row skippable if ignoring it could change which ballots count.

## 2.5 Size limits are verifier limits

The format sets no fixed ceiling on the number of contests, options, columns,
roll rows or bytes per row. Those limits live in `policy.limits`
([chapter 4](04-definition-policy.md), `verifier-limits` in the schema) and are
enforced by the verifier:

```
maxContests, maxOptionsPerContest, maxColumns, maxRoll,
maxRowBytes, maxBallotBytes, maxWriteInBytes
```

A record whose definition declares limits a verifier cannot meet is refused by
that verifier with a stated code ([chapter 12](12-verification.md)); the record
is not thereby invalid, it is beyond that verifier's configured bounds. The
ballot-in-parts structure ([chapter 6](06-ballot.md)) and the tiled log
([chapter 7](07-log.md)) keep working memory bounded regardless of total size,
so a county-size record (tens of thousands of ballots, a long general-election
ballot) is handled by streaming, not by raising a single row cap.

## 2.6 Human renderings are never hashed

A JSON rendering MAY be published beside the CBOR for people to read
(`definition.json` beside `definition.cbor`). It is never an input to any hash,
signature or proof. Lean's JSON printer, which the [assurance notes](../assurance.md)
record as opaque to the kernel, is therefore outside everything the bindings
depend on.
