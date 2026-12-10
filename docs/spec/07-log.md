# 7. The log

The record is a **tiled Merkle log** with witness-cosigned checkpoints, served
as static files. It replaces the NDJSON hash chain of `sv-box-1`. The
formats are the C2SP transparency-log formats, so off-the-shelf witnesses can
serve and a receipt verifies offline in logarithmic time.

## 7.1 Entries and the Merkle tree

The log's leaves are **log entries** ([§2.4](02-encoding.md)): `[type, version,
critical, id, bodyDigest, public]`. An entry is the uint16-length-prefixed unit
of a C2SP entry bundle — "Entry bundles are sequences of big-endian uint16
length-prefixed log entries" — so an entry MUST be at most 65,535 bytes. The
body itself lives content-addressed at `blob/<hex(bodyDigest)>`; large objects
(ballot parts, mix chunks) are bodies, and only digests and small public fields
are in an entry. Which body types have an entry of their own is the table of
[§2.5](02-encoding.md).

Hashing is RFC 6962: a leaf hash is `SHA-256(0x00 ‖ entry)`, an internal node
`SHA-256(0x01 ‖ left ‖ right)`. The binary profile's Merkle code (`0x00` leaf,
`0x01` node) is reused. Consistency-proof checking is added with a theorem in
the "equal or a named collision" form the framing theorems use.

**The first entries.** The log begins with the key ceremony: the
`ceremony-commit`, `ceremony-share` and `ceremony-final` rows
([§9.2](09-guardians.md)), each signed by a guardian identity key that the
definition declares. The next entry is the `lock` row

```
lock = [definitionDigest, rollHeadDigest, electionCode, signatures]
```

signed by the issuer and the reviewer, both. A verifier recomputes `H_D`, `H_R`
and `H_K` from the definition, the roll head and the ceremony entries
([§3.2](03-context-hashing.md#32-the-context-chain)) and requires `H_K` to
equal `electionCode`. The `lock` row is the one place the reviewer's signature
meets the definition, the roll and the keys: it is on one exact digest of
each. No ballot, amendment or decision may precede it. A log has exactly one
`lock` row.

**Closes are entries.** A [close](08-lifecycle.md) that states the root of the
first `size` entries is itself the entry at index `size`.

## 7.2 Tiles

The tree is stored as tiles (C2SP `tlog-tiles`): a full tile is a subtree of
height 8 — "Full tiles MUST be
exactly 256 hashes wide, or 8,192 bytes" — so 256 leaves per level-0 tile. A
tile is addressed by level L (0..63) and index N; tile n at level l spans
`[n·256^(l+1), (n+1)·256^(l+1))`. Paths:

```
<prefix>/tile/<L>/<N>[.p/<W>]           Merkle tiles  (W is a partial width 1..255)
<prefix>/tile/entries/<N>[.p/<W>]       entry bundles
<prefix>/checkpoint                     the signed checkpoint (mutable)
```

`<N>` is split into 3-digit path elements with all but the last prefixed by `x`
(index 1234067 → `x001/x234/067`). Tiles and bundles are immutable; the
checkpoint is mutable and short-cached. Resources MUST NOT serve redirects.

## 7.3 Checkpoints

A checkpoint (C2SP `tlog-checkpoint@v1.1.0`, over `signed-note@v1.1.0`) is a
signed note whose text is three or more lines: the log **origin** (a URL prefix
of the log, scheme removed, no trailing slash), the **tree size** as ASCII
decimal with no leading zeros, and the **root hash** as canonical RFC 4648
base64. A checkpoint MUST carry at least one signature from the log (the
intake). A signature line is `— <key name> <base64(32-bit key-id ‖ signature)>`;
the key id is `SHA-256(key name ‖ 0x0A ‖ signature-type ‖ public key)[:4]`.

## 7.4 Witness cosignatures

Witnesses cosign a checkpoint after checking a consistency proof from the last
size they signed. `sv2` uses the C2SP timestamped cosignature types: the
signed message for a `cosignature/v1` (Ed25519) cosignature is the newline-joined
lines

```
cosignature/v1
time <unix-decimal>
<origin>
<tree size>
<base64 root hash>
```

and the ML-DSA-44 cosignature signs the `CosignedSubtree` structure under the
12-byte label `"subtree/v1\n\0"` (`cosigner_name`, `timestamp`, `log_origin`,
`start`, `end`, `hash`). The signed-note signature-type bytes are `0x04`
(timestamped Ed25519 cosignature) and `0x06` (timestamped ML-DSA-44
cosignature); `0x01` is Ed25519, `0x02` ECDSA (P-256/384/521). C2SP recommends
ML-DSA-44 "for new deployments".

The witness is a role we control, so its signature is a **hybrid** (§5.2),
realised without inventing a format: the checkpoint carries two C2SP cosignature
lines from each witness — one post-quantum (`0x06`, ML-DSA-44) and one classical
— and the `sv2` verifier requires both to verify for the witness to count
toward the quorum. The quorum (`authorities.witnesses.threshold`) is checked as
`quorum_intersect` and `conflicting_closes` already check the agreement
property. The concrete classical part is PENDING(signature-registry).

## 7.5 Receipts

A **receipt** is an entry, its index, an inclusion proof to a cosigned
checkpoint, and that checkpoint. It verifies offline: recompute the leaf hash
from the entry, follow the inclusion proof to the checkpoint root, check the
log signature and the witness cosignatures. The cosignature timestamps are
independent evidence of the time. The four `sv-box-1` receipt answers become
the richer status set of [chapter 8](08-lifecycle.md).

**`received`: a promise before the entry.** The intake answers a submission it
admits with

```
received = [subject, time, deadline, signature]
```

`subject` is the id of the submitted row (for a ballot, the tracker), `time`
the moment the intake took it, and `deadline` the time by which an entry with
that id will be in a witness-cosigned checkpoint. A `received` is not a log
row and is not logged: it exists so that the voter holds signed evidence
during the interval before a cosigned checkpoint covers the entry, and it is
superseded by the receipt. The intake MUST append every row it has promised
before it asks for the close of voting; a `received` whose subject is not in
the closed log, shown together with the submitted body, is evidence against
the intake ([§11.5](11-cast-as-intended.md)).

**The same row twice.** A row is identified by its id, which does not cover
signature bytes ([§2.4](02-encoding.md)). When a submission has the id of an
entry already in the log — a retry after a lost answer, or the same statement
signed again — the intake appends nothing and returns the receipt of the
existing entry. Two bodies that differ only in signature bytes are one row;
the body the log holds is the one admitted first, and the entry's `bodyDigest`
fixes it.

## 7.6 Static layout

Immutable files any host can mirror; one contest or unit is verifiable by
fetching its partition:

```
definition.cbor   definition.json
roll/head          roll/tile/…
log/checkpoint     log/tile/<L>/<N>    log/tile/entries/<N>
blob/<sha256>                               every body: headers, parts, chunks, rows
exports/results.json    exports/cvr/…    exports/events.json
```

`definition.cbor` is the body whose digest `H_D` binds; it is also at
`blob/<definitionDigest>`. The roll is served as tiles but is not a log
([§5.1](05-roll-credentials.md)).

The C interface gains `open`, `feed` and `finish` entry points beside
`safevote_eval_v1`, so all five bindings verify county-size records
incrementally.

## 7.7 Public rows, private file, retention and pruning

The **public log** holds handles, credential keys, ciphertexts, proofs,
checkpoints and cosignatures, coarse decision codes, tally and ceremony rows.
Names, addresses, signature images and identity evidence stay in the **private
eligibility file** held by the office, with only salted commitments
(`regCommit`, `affidavit-commit.commitment`) in the log.

`policy.retention = [publicUntil, archiveUntil, pruneBodiesAfter]` sets absolute
dates. What `sv2` prunes is **bodies** under `blob/`, never tiles or entry
bundles: an entry holds only an id, a body digest and a few public fields, so
the log stays whole and every inclusion and consistency proof stays valid, and
the entry's `bodyDigest` still fixes what a pruned body was. What is pruned
from public serving stays in the officials' offline archive until
`archiveUntil`; witnesses record, in an `attestation` row, that they verified a
body before it was pruned. The prefix pruning that the C2SP tile log defines
is not used; that specification leaves the question of when to its users
("This document defines *how* to prune a log, but not policies around *when* or
*if* a log may be pruned"), and `sv2` states its own policy through
`retention`.

Differing legal durations are expressed per election by these three dates.
United States law: "Every officer of election shall retain and preserve, for a
period of twenty-two months" from a federal election "all records and papers
which come into his possession relating to any application, registration,
payment of poll tax, or other act requisite to voting" (52 U.S.C. 20701). The
Swiss ordinance: "Following validation and in accordance with a predetermined
and documented process, all data created as part of the electronic ballot that
relate to the individual votes received and that are classified as
confidential must be destroyed." (OEV, Annex, 12.8).
