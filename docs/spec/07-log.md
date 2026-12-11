# 7. The log

The record is a **tiled Merkle log** with witness-cosigned checkpoints, served
as static files. The
formats are the C2SP transparency-log formats, so standard tools read the
tiles and the checkpoints, and a receipt verifies offline in logarithmic time.

**Running test profile.** The [voter site](../../ui/format2-voter/README.md)
checks a complete witnessed [SVA1 history](admission-wire.md) after casting.
Its saved JSON receipt identifies a ballot for [offline replay](../../ui/receipt/README.md)
against the final signed SVT1 record. The file alone cannot prove inclusion.
The site retries the exact signed bytes after an uncertain result. It does
not issue the `received` promise, provide the standalone proof in §7.5 or
serve the static tree in §7.6.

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
`SHA-256(0x01 ‖ left ‖ right)`. The leaf input after the zero byte MUST be the exact
canonical CBOR encoding of the six fields. The two-byte length belongs only
to the bundle. The [log implementation](../../SafeVote/Log/Merkle.lean)
uses these domain bytes for leaf and internal node hashes.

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

A checkpoint (C2SP `tlog-checkpoint@v1.1.0`, a note of `signed-note@v1.1.0`)
is a signed note whose text is three lines: the log **origin**, which is the
string the definition declares ([§4.4](04-definition-policy.md)); the **tree
size** as ASCII decimal without leading zeros; and the **root hash** as
canonical RFC 4648 base64. A log of this format writes no extension line. The
lines of §7.4 do not cover one, so a verifier ignores any it finds.

A signature line is `— <key name> <base64(key ID ‖ signature)>`. The key ID is
the first four bytes of `SHA-256(key name ‖ 0x0A ‖ type identifier ‖ public
key)`. A checkpoint MUST NOT hold two lines with the same key name and the
same key ID.

## 7.4 The lines that count

The log and every witness sign a checkpoint with their row keys
([§5.2](05-roll-credentials.md)), in a signature type to which the
`signed-note` document assigns no byte. That document reserves `0xff` "for
signature types without an identifier byte assigned by this specification" and
recommends that "this byte be followed by a longer identifier that is unlikely
to collide". The type identifier of `sv2` is

```
0xff ‖ "sv2/subtree/v1/" ‖ sigtype ‖ 0x00            today, sigtype = mldsa65-p384
```

It stands wherever the C2SP documents put the type byte: in the key ID, and in
a verifier key `<name>+<hex key ID>+<base64(type identifier ‖ public key)>`.

A line of this type is a timestamped cosignature of the C2SP kind. After the
key ID come eight bytes of POSIX time, big-endian, and then the signature. The
signed message M is the `CosignedSubtree` structure of `tlog-cosignature`,
byte for byte:

```
"subtree/v1\n\0"              12 bytes
cosigner_name                 one length byte, then 1 to 255 bytes
timestamp                     8 bytes, the time of the line
log_origin                    one length byte, then 1 to 255 bytes
start                         8 bytes, zero
end                           8 bytes, the tree size
hash                          32 bytes, the root
```

signed as §5.2 states with `ctx = "sv2/" ‖ sigtype ‖ "/checkpoint"`. The
structure commits to the signer's name and to the time, which a plain note
signature does not. A line is 3,417 bytes, 4,556 characters of base64; the
`signed-note` document asks verifiers to accept at least 16 signature lines
and reminds them that "post-quantum signatures can be up to nearly 5kB in
size".

- **The log's line.** The intake signs under the origin as its name. A
  checkpoint without a valid line of the log is refused (`log.signature`).
- **A witness's line.** A witness signs under its declared name, after
  checking a consistency proof from the last size it signed. It signs no
  checkpoint that is inconsistent with one it signed before, and none that is
  smaller. A witness counts toward `authorities.witnesses.threshold` when its
  line verifies, and a checkpoint is **cosigned** when the threshold is
  reached (`log.cosignature`). For a threshold t of m witnesses, two cosigned
  checkpoints that disagree need at least 2t − m witnesses to have signed
  both; with t at or below half of m they need none, so a threshold above
  half is what makes the cosignatures an agreement. The Lean log theorems `Log.quorum_intersect` and
  `Log.conflicting_checkpoints` cover any such threshold.

**Lines of the assigned types.** A checkpoint MAY also carry lines of the
types the C2SP documents assign — an Ed25519 signature of the log (`0x01`),
Ed25519 cosignatures (`0x04`), ML-DSA-44 cosignatures (`0x06`) — for outside
witnesses and for standard tools. Their keys are not declared in a definition,
and an `sv2` verifier treats them as the `signed-note` document says:
"Verifiers MUST ignore signatures from unknown keys, even if they share a name
or ID (but not both) with a known key." Such a line, valid or not, changes
nothing an `sv2` verifier concludes and never counts toward the threshold.
For a line whose key name and key ID are those of a declared key the other
half of that rule applies, "If the key name and ID match a known key,
verifiers MUST verify the signature", and where it fails the checkpoint is
refused: the C2SP text says a client SHOULD reject the note, `sv2` says MUST.

**Why not the assigned types alone.** The cosignature document defines two
algorithms, ML-DSA-44 and Ed25519, and says that "ML-DSA-44 SHOULD be used for
new deployments". The first is a single family, at security category 2
(FIPS 204); the second is a 255-bit curve; and a pair of them would still have
a 255-bit curve as its classical half. The witnesses and the log are roles
this specification controls, and its rule for those is a hybrid whose
classical part is not a 255-bit or 256-bit curve
([§13.1](13-trust.md)). The checkpoint document leaves the choice to the
application, "applications MAY use any note signature algorithm based on the
ecosystem they operate in", and the type above is that choice. Its cost is
that a standard witness cannot produce the line that counts; it can add its
own beside it.

## 7.5 Receipts

A **receipt** is an entry, its index, an inclusion proof to a cosigned
checkpoint, and that checkpoint. It verifies offline: recompute the leaf hash
from the entry, follow the inclusion proof to the checkpoint root, check the
log signature and the witness cosignatures. The cosignature timestamps are
evidence of the times claimed by the signers. See
[chapter 8](08-lifecycle.md) for receipt outcomes.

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

The [local publisher and witness](../../publication/README.md#publish-and-witness-a-local-tiled-log) produce the tile, entry-bundle and checkpoint files under `log/`. The witness keeps its last cosigned checkpoint and verifies each extension using a consistency path.

To replay the public entries between two independently authenticated checkpoints of the same log, concatenate the entry bundles from position zero through the newer checkpoint in order and run:

```sh
.lake/build/bin/safevote check-log-prefix-stream OLD_SIZE OLD_ROOT NEW_SIZE NEW_ROOT < entries.bin
```

Supply decimal counts and 32-byte roots in hex. The reader checks the earlier prefix and the entire stream. It consumes two-byte big-endian lengths, one entry of up to 65,535 bytes at a time, and rejects missing or trailing data. The [Lean fold](../../SafeVote/Log/Stream.lean) retains one subtree result per level. Its `roots_exact` theorem establishes both roots against complete RFC tree replay on the same leaves. The [native test](../../tests/test_log_stream.ts) compares the result to a signed example and to the independent reference across a tile boundary. This command takes already trusted heads. Use the record verifier for checkpoint signatures, canonical row bodies, ceremony keys and election rules.

The proposed streaming interface would add `open`, `feed` and `finish`
operations to verify county-size records incrementally. The current
[Format 2 bindings](../clients.md) take bounded packets per operation.
The `_v1` suffix identifies the C ABI revision.

## 7.7 Everything a verifier needs is public

**Served to anyone.** Every tile, every entry bundle, every checkpoint and
every body under `blob/` that a step of [chapter 12](12-verification.md) reads
is served to anyone who asks, without registration, admission or a stated
purpose, from the moment its entry is in a cosigned checkpoint until at least
`policy.retention.publicUntil`. The format has no row, field or policy value
that limits who may fetch a body; no class of verifier is given more than the
public; and no signed statement stands in for a check that a member of the
public can run. A verifier's result rests on bytes it fetched and checked
itself. Where a host withholds a body the record is unverifiable, and a
verifier says so (`row.missing`); it does not accept the record on another's
word. No definition can switch this off ([§4.15](04-definition-policy.md)).

**What is not in the record.** The record holds handles, credential keys,
ciphertexts, proofs, checkpoints, coarse decision codes, tally rows and
ceremony rows. Names, addresses, signature images and identity evidence stay
in the **private eligibility file** held by the office, with only salted
commitments (`regCommit`, `affidavit-commit.commitment`) in the log.

**No secrecy comes from removal.** Whatever is served once can be copied, and
a copy is kept. Taking a body out of serving later protects nothing that was
in it, and this specification claims no secrecy from a retention date or from
a deletion. What a copy of the record discloses, during the election and
after a later break of the encryption, is stated in
[§13.4](13-trust.md#134-what-a-published-ballot-discloses).

**Retention.** `policy.retention = [publicUntil, archiveUntil]`, two absolute
times with `publicUntil ≤ archiveUntil`. Until `publicUntil` the whole record
is served as above. Until `archiveUntil` the office keeps the whole record and
the private file. After `publicUntil` a host may stop serving the record; that
is a matter of storage and of the law on records, not a protection. The prefix
pruning that the C2SP tile log defines is not used.

The two dates express differing legal durations. United States law: "Every
officer of election shall retain and preserve, for a period of twenty-two
months" from a federal election "all records and papers which come into his
possession relating to any application, registration, payment of poll tax, or
other act requisite to voting" (52 U.S.C. 20701). The Swiss ordinance:
"Following validation and in accordance with a predetermined and documented
process, all data created as part of the electronic ballot that relate to the
individual votes received and that are classified as confidential must be
destroyed." (OEV, Annex, 12.8). What an office can destroy under such a rule
is what was never published: the private file and the guardians' shares
([§9.5](09-guardians.md)). A published ciphertext cannot be recalled.
