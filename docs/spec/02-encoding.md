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
is the property the Lean codec proves. The TypeScript reference is tested
against it. Limiting the encoding to four types keeps the proof small.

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
hashes. Write-in text opened on the [open path](10-tally.md) is counted by
byte equality; any further merging of names is the canvass's adjudication,
published with the results, and is never done silently by the verifier. See
the [decision record](15-decisions.md#d3-text-normalisation).

## 2.4 Rows

Every object in the record is a **row**:

```
row = [type, version, body]
```

- `type` is a token naming the row's kind; it is the name of the body's rule in
  the [schema](schema.cddl) (`definition`, `ballot-header`, `decision`, …). The
  registry is the table of §2.5.
- `version` is a uint. A new byte layout, a new hash input or a changed status
  meaning for a given `type` takes a new `version` (the rule in
  [CONTRIBUTING.md](../../CONTRIBUTING.md)).
- `body` is the typed body object for that `type` and `version`.

**Body digest.** A body is encoded on its own. Its body digest is the SHA-256
of those bytes, and it is stored **content-addressed** at
`blob/<hex(body digest)>` ([chapter 7](07-log.md)).

**Statement and signatures.** A body of a signed type is an array whose last
element holds its signatures; the **statement** is the array of the elements
before it. A body of an unsigned type is its own statement.

**Row id.** The id of a row is

```
id = H("id", context, type, version, statement)
```

with `H` as in [§3.1](03-context-hashing.md#31-the-hash-function) and `context`
the digest [§3.2](03-context-hashing.md#32-the-context-chain) assigns to the
row's place in the record. The id does not cover signature bytes. Every
signature in a row is made over the bytes the id is the digest of, the row's
signing input ([§5.2](05-roll-credentials.md)). The id of a ballot header is
the **tracker**.

**Identity rests on the statement.** Wherever one signed row refers to another,
it names the other's id, never its body digest. A reference to an unsigned body
(a ballot part, a chunk) is its body digest, which for an unsigned body covers
exactly the statement. Two bodies that differ only in their signature bytes
have the same id and are the same row.

**Log entry.** The log carries, per row, a compact entry

```
log-entry = [type, version, critical, id, bodyDigest, public]
```

where `public` holds the few fields the log can be processed from without
fetching the body (§2.5). Each is copied from the body, and a verifier that
holds the body refuses an entry whose `public` differs (`row.public`) or whose
`id` is not the id of the body (`row.id`). The Merkle leaf is computed over
the entry ([chapter 7](07-log.md)). The entry's `bodyDigest` fixes the body the
log admitted, signature bytes included, so a signature cannot be added or
exchanged after the entry is in a cosigned checkpoint. A log MUST NOT contain
two entries with the same id: the intake does not append a row whose id is
already in the log, and a verifier refuses the second entry
(`row.duplicate`).

### Critical and skippable

Each entry carries a `critical` flag. A verifier that does not recognise the
`type` (or its `version`):

- MUST refuse the whole record if the entry is **critical**;
- MAY skip the entry if it is **skippable**, provided skipping it changes no
  count the verifier reports.

§2.5 states, per type, whether it is critical. A producer MUST NOT mark an
entry skippable if ignoring it could change which ballots count.

## 2.5 Body types

Every body type is in this table. "Entry" says whether a row of the type has a
log entry of its own. A body without an entry is fetched by its body digest,
which a row that has an entry (or the election code) names.

| type | signed by | entry | critical | `public` fields of the entry | named by |
| --- | --- | --- | --- | --- | --- |
| `definition` | — | no | — | — | `H_D`; the `lock` row; a `definition-amend`; a later version |
| `policy-preset` | — | no | — | — | a definition |
| `roll-head` | — | no | — | — | `H_R`; the `lock` row |
| `roll-leaf` | — | no | — | — | the roll tree |
| `credential` | — | no | — | — | a roll leaf or a `roll-amend` |
| `ceremony-commit` | the guardian | yes | yes | `[i]` | |
| `ceremony-share` | the sending guardian | yes | yes | `[from, to]` | |
| `ceremony-final` | the guardian | yes | yes | `[i]` | |
| `lock` | issuer and reviewer | yes | yes | `[electionCode]` | |
| `readiness` | the guardian | yes | no | `[i]` | |
| `zero-report` | the canvass quorum | yes | no | `[size]` | |
| `ballot-header` | the voter's credential | yes | yes | `[handle, credentialId, state, revision]` | |
| `ballot-part` | — | no | — | — | its ballot header |
| `affidavit-commit` | the voter's credential | yes | no | `[handle, tracker]` | |
| `roll-amend` | issuer and reviewer | yes | yes | `[handle, newCredentialId, effect]` | |
| `definition-amend` | issuer and reviewer | yes | yes | `[number, definitionDigest]` | |
| `decision` | a canvass key | yes | yes | `[handle, [? tracker], status]` | |
| `close-row` | its quorum ([§8.1](08-lifecycle.md)) | yes | yes | `[kind, size, root]` | |
| `mix-row` | the mixing guardian | yes | yes | `[unit, stage, mixer]` | |
| `mix-chunk` | — | no | — | — | a `mix-row` |
| `open-row` | the opening guardian | yes | yes | `[unit, guardian]` | |
| `open-chunk` | — | no | — | — | an `open-row` |
| `ballots-row` | a canvass key | yes | yes | `[unit, chunk]` | |
| `count-row` | the canvass quorum | yes | yes | `[contestId, path]` | |
| `export-row` | the canvass quorum | yes | no | `[kind, fileDigest]` | |
| `check-report` | the intake | yes | no | `[subject, outcome]` | |
| `received` | the intake | no | — | — | given to the submitter |
| `refusal` | the intake | no | — | — | given to the submitter |

The frozen inputs — the definition, the roll and its credentials — are not log
entries: they exist before the log does and are fixed by the election code. The
ceremony rows and the `lock` row are the first entries of the log
([§7.1](07-log.md)). A ballot part is a body named by its header's
`partDigest`. `received` and `refusal` are signed answers the intake gives a
submitter ([§7.5](07-log.md), [§11.5](11-cast-as-intended.md)); a `received` is
a promise made before a log entry exists, and it is not itself logged.

## 2.6 Size limits

**Entries.** A log entry is at most 65,535 bytes ([§7.1](07-log.md)).

**Bodies.** A body is fetched and decoded on its own, so its limit is a value
of its type's registry entry and not one constant of the format:

| body type | limit |
| --- | --- |
| `ballot-part`, `mix-chunk`, `open-chunk` | set by the ciphertext type of the contest or the mix unit ([§6.3](06-ballot.md)); 16 MiB for `dl` |
| `definition`, `roll-head`, `ballots-row` | 16 MiB |
| `count-row` | 64 MiB |
| every other type | 1 MiB |

A body above its limit is refused before it is decoded (`row.oversize`). The
values are sized for the registered types *(estimate)*: a part of 50 columns
under `dl` on `sv2-int4096-sha256` is about 60 KiB, a row with ten three-part
signatures about 200 KiB, and a sum-path count of 500 groups and 20 columns
about 17 MiB. A type registered later states its own limit, so that a lattice
ciphertext is not held to a limit chosen for group elements.

**Counts.** The format sets no fixed ceiling on the number of contests,
options, columns or roll rows. Those limits are declared in `policy.limits`
([chapter 4](04-definition-policy.md), `verifier-limits` in the schema):

```
maxContests, maxOptionsPerContest, maxColumns, maxRoll, maxWriteInBytes
```

A record whose definition declares limits a verifier cannot meet is refused by
that verifier with `limits.exceeded` ([chapter 12](12-verification.md)); the
record is not thereby invalid, it is beyond that verifier's configured bounds.
The ballot-in-parts structure ([chapter 6](06-ballot.md)) and the tiled log
([chapter 7](07-log.md)) keep working memory bounded regardless of total size,
so a county-size record (tens of thousands of ballots, a long general-election
ballot) is handled by streaming, not by raising a single cap.

## 2.7 Human renderings are never hashed

A JSON rendering MAY be published beside the CBOR for people to read
(`definition.json` beside `definition.cbor`). It is never an input to any hash,
signature or proof. Lean's JSON printer, which the [assurance notes](../assurance.md)
record as opaque to the kernel, is therefore outside everything the bindings
depend on.

### Reading a compact log entry in a client

The tile and receipt formats both carry a compact entry as a byte string.
`decode-log-entry` reads exactly one such string from standard input, including
its six-field array head and excluding the tile length prefix. The shared
[entry codec](../../SafeVote/Format2/LogEntry.lean) accepts canonical entries up
to 65,535 bytes and depth 16 in this operation. An accepted decode reports `rowType`, `version`
as an unsigned decimal string, `critical` as a boolean, and `id`, `bodyDigest`
and `publicFieldsCbor` as lowercase hex. The last field includes the array
head and preserves extension fields byte for byte. A reader can inspect
an unknown row type. Signature, body and inclusion checks require their
respective verification operations.

| Client input | Shared operation |
| --- | --- |
| Node reads one public tile or receipt entry | `decodeLogEntry(executable, bytes)` invokes the CLI. |
| Browser reads one entry directly or in a worker | `decodeLogEntry(bytes)` returns the same six fields or a refusal. The existing `check` operation also checks a whole CBOR item, a prefix, a token or bounded text, and can return the leaf hash of an entry. |
| Native client reads one entry | `safevote_decode_log_entry_v1` returns owned UTF-8 JSON or `refuse <code>` under the standard C ABI. |
| Swift, Kotlin, Rust and Python application flows submit a complete recorded, tally or draft packet | Their existing operations decode the packet and its typed rows inside Lean. Receipt verification also checks the inclusion path and authenticated checkpoint. Python also exposes the structural entry decode as `decode_log_entry(entry)`. |

The CLI writes one line. The native and browser hosts reject oversized input
before copying it into Lean. Within the limit, a malformed entry gets the
same Lean refusal on each path. The [parity vectors](../../tests/log-entry-vectors.ts)
include an unknown row, an unsigned 64-bit version, nested fields and both
resource boundaries.
