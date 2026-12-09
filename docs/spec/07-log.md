# 7. The log

The record is a **tiled Merkle log** with witness-cosigned checkpoints, served
as static files (H2, H4). It replaces the NDJSON hash chain of `sv-box-1`. The
formats are the C2SP transparency-log formats, so off-the-shelf witnesses can
serve and a receipt verifies offline in logarithmic time.

## 7.1 Entries and the Merkle tree

The log's leaves are **log entries** (§2.4): `[type, version, critical,
body-digest, public]`. An entry is the uint16-length-prefixed unit of a C2SP
entry bundle — "Entry bundles are sequences of big-endian uint16 length-prefixed
log entries" — so an entry MUST be at most 65,535 bytes. The body itself lives
content-addressed at `blob/<hex(sha256(body))>`; large objects (ballot parts,
mix outputs) are bodies, and only their digest and small public fields are in
the entry.

Hashing is RFC 6962: a leaf hash is `SHA-256(0x00 ‖ entry)`, an internal node
`SHA-256(0x01 ‖ left ‖ right)`. The binary profile's Merkle code (`0x00` leaf,
`0x01` node) is reused. Consistency-proof checking is added with a theorem in
the "equal or a named collision" form the framing theorems use.

## 7.2 Tiles

The tree is stored as tiles (C2SP `tlog-tiles`, verified against the current
editor's copy): a full tile is a subtree of height 8 — "Full tiles MUST be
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

A **receipt** is an entry index, an inclusion proof to a cosigned checkpoint,
and that checkpoint. It verifies offline: recompute the leaf hash from the entry,
follow the inclusion proof to the checkpoint root, check the log signature and
the witness cosignatures. The cosignature timestamps are the independent time
evidence the federal design note asks for. A pending submission receives a
signed `received` row ([chapter 11](11-cast-as-intended.md)); the four
`sv-box-1` receipt answers become the richer status set of
[chapter 8](08-lifecycle.md).

## 7.6 Static layout (H4)

Immutable files any host can mirror; one contest or unit is verifiable by
fetching its partition:

```
definition.cbor   definition.json
roll/checkpoint    roll/tile/…
log/checkpoint     log/tile/<L>/<N>    log/tile/entries/<N>
blob/<sha256>                               ballot headers, parts, proofs, bodies
tally/<contest>/sum
tally/<contest>/mix/<stage>/<chunk>    tally/<contest>/ballots/<chunk>    tally/<contest>/count
exports/results.json    exports/cvr/…    exports/events.json
```

The C interface gains `open`, `feed` and `finish` entry points beside
`safevote_eval_v1`, so all five bindings verify county-size records
incrementally.

## 7.7 Public rows, private file, retention and pruning (H5)

The **public log** holds handles, credential keys, ciphertexts, proofs,
checkpoints and cosignatures, coarse decision codes, tally and ceremony rows.
Names, addresses, signature images and identity evidence stay in the **private
eligibility file** held by the office, with only salted commitments
(`regCommit`, `affidavit-commit.commitment`) in the log.

`policy.retention = [publicUntil, archiveUntil, pruneBodiesAfter]` sets absolute
dates. What is pruned from public serving stays in the officials' offline
archive until `archiveUntil`; witnesses record, in an `attestation` row, that
they verified a body before it was pruned. The C2SP tile log defines pruning
that keeps indices and proofs valid and requires a stated policy ("Without a
policy for when pruning is permitted, logs MUST NOT be pruned"); `sv2` supplies
that policy through `retention`. Differing legal durations — 52 U.S.C. 20701's
22 months of retention, OEV Annex 12.8's destruction of vote-level data after
validation — are expressed per election by these three dates.
