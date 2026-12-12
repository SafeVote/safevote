# 4. Election definition and policy

The definition is one named, versioned body. Like every body it is
content-addressed. Its digest enters the election code through `H_D`
([§3.2](03-context-hashing.md#32-the-context-chain)), and the issuer and the
reviewer sign that code in the `lock` row ([§7.1](07-log.md)); the verifier
enforces what the definition says. How a definition changes before the lock
and after it is in §4.8 to §4.10. The grammar is `definition` in
[schema.cddl](schema.cddl); this chapter gives each field's meaning, limits and
validity rules. Names follow the NIST common data formats (SP 1500-100,
SP 1500-20) so officials' exports load without retyping.

### Import an election catalog for review

Run the offline importer on a single pre-election report from NIST Election Results Reporting v2.

```sh
python3 -IB scripts/import_nist_catalog.py examples/sv2/exchange/pre-election.json
```

The JSON output gives the election scope, reporting units and their parents, ballot-measure contests and options, and each style’s units, contest order and option order. Titles and option names retain their language tags. In the [two-ward example](../../examples/sv2/exchange/pre-election.json), East votes on two measures and sees No first on the library question. West votes only on the parks measure and sees No first on that question. The source digest identifies the exact report used. [Importer](../../scripts/import_nist_catalog.py) · [Expected catalog and refusal cases](../../tests/test_nist_catalog.py)

This profile reads one complete report containing ballot measures with explicit orders and a local-level identifier for each style. The source supplies the ballot title, vote variation, selection names and reporting-unit names. References must resolve within the correct contest or unit catalog. A candidate contest, party-specific ballot or ordered header requires another mapping. The output is a catalog for the organizer’s review. The signed definition also requires SafeVote’s election rules, times, authorities and cryptographic profile. The issuer and reviewer approve the resulting definition.

The example passed the upstream JSON Schema for version 2.0.3. Its SHA-256 is `1c23c6ebc78e8467961b55a308c7a2b75aabeeab5e049ed7fa41257e97b336cb`. The schema file’s SHA-256 is `55c1c6382bf5ba369ae05d58c3f4bab6b487a2e8c01720ee87209b9a85e5d3db`. Independent schema validation and the offline importer’s reference checks can be repeated separately. [NIST schema at the tested revision](https://github.com/usnistgov/ElectionResultsReporting/blob/6f0586c023096e710be46ebadbf4a7f493e74bef/NIST_V2_election_results_reporting.json) · [NIST SP 1500-100 Revision 2](https://pages.nist.gov/ElectionResultsReporting/)

## 4.1 Top level

| field | meaning |
| --- | --- |
| `format` | the constant `"sv2"` |
| `suiteId` | the suite id ([§1.4](01-notation-suites.md)); the record uses exactly this suite |
| `mode` | `"live"` or `"test"`; the value is inside `H_D`, so a test record can never be mistaken for a live one |
| `version` | `[number, previous]`: the number of this version of the definition, from 1, and the digest of the version it replaces (§4.8) |
| `election` | id, name (`i18n`), type, date, `opens`, `closes` (absolute times), external ids |
| `units` | reporting units: id, type, name, `parentIds`, external ids. The order of this list is the unit order of the roll ([§5.1](05-roll-credentials.md)) |
| `parties` | id, name, abbreviation, external ids |
| `candidates` | id, ballot name, `partyIds`, external ids |
| `contests` | one or more contests (§4.2) |
| `styles` | one or more ballot styles (§4.3) |
| `authorities` | issuer, reviewer, intake, witnesses (quorum), canvass (quorum), guardians (§4.4) |
| `policy` | the policy block (§4.5) |
| `externalIds` | external ids for the election as a whole |

Times (`opens`, `closes`, policy dates) are absolute Unix seconds as `uint`.
The voting interval includes `opens` and excludes `closes`, with `opens < closes`.

### Test poll schedules

The [local setup exchange](submission-wire.md#review-and-sign-a-test-election)
has two profiles. Both bind the voting interval in `election` and the two
retention deadlines in `policy.retention` through the locked definition.

| Test profile | Voting interval | Retention pair | Date field |
| --- | --- | --- | --- |
| Manual rehearsal | `[10,20)` | `[30,40]` | `2026-01-01` |
| Scheduled poll | `[opens,closes)` | `[publicUntil,archiveUntil]` | `unspecified` |

The manual values preserve the existing rehearsal bytes. The recording
store recognizes the manual profile by its voting interval and skips clock
checks. Scheduled setup requires
`20 < opens < closes ≤ publicUntil ≤ archiveUntil ≤ 2^53 − 1`. The lower
bound reserves the rehearsal interval and the upper bound keeps every
second exact in the host. No civil date or time zone is inferred.

For a scheduled poll the [ordinary window reader](submission-wire.md#verify-the-admission-window) checks the locked definition. A guarded recorder can also install and separately activate one [co-signed closing-time extension](schedule-amendments.md). It then admits ballots until the revised cutoff and can finish an amended canvass and tally under the original election pins.
A manual poll can include definition amendments only while every version
keeps the manual interval. A credential reissue does not amend a definition.
These limits apply to this recording path independently of the proposed
amendment rules in [§4.10](#410-what-may-change-and-when).

The retention pair declares how long the record should be publicly served
and kept in the archive under [§7.7](07-log.md). Setup checks the order and
binds the values. It schedules no publication, removal or deletion, and the
signed times alone cannot establish that a record remained available.

## 4.2 Contests and options

A `contest` carries its `kind`, `name`, `districtId` (a unit), `variation`
(the SP 1500-100 vote-variation set), `votesAllowed` = L, `numberElected`,
`ranksAllowed`, `optionRange` = R, its `options`, an optional `writeIns`
descriptor, its `ciphertextType` ([§6.3](06-ballot.md)), its `tally` path
(`"sum"` or `"open"`, [chapter 10](10-tally.md)), for an open-path contest its
`mixGroup` and its `shuffle` type, a `countingRule` (id + parameters), optional
`controls` (rules that span contests), and external ids.

**One ciphertext type per contest.** `ciphertextType` is a required field with
no default. The type is named once, in the contest, and never on a ballot, a
part or a column. A contest is the unit that is tallied: the sum path
multiplies the columns of one contest over its counted ballots, and the open
path shuffles the rows of one mix unit, so everything that is combined has one
type, and contests of one mix group name the same type (§4.6, rule 6). An
election may therefore hold contests of different types, which is how a later
type is brought in without a new format. The type decides what ballot secrecy
and the soundness of the count rest on ([chapter 13](13-trust.md)), so it
belongs in what the issuer and the reviewer sign, not in what each device
chooses. The verifier reads the type from the contest and expects exactly that
type's parts in every ciphertext of the contest.

An `option` carries `kind` (`candidate`, `choice`, `write-in`, `party`, `list`,
`list-candidate`, `blank`), `candidateIds`, `endorsementPartyIds`, `name` and
external ids. Where policy or law calls for an explicit abstention
choice, use an option of kind `blank`.
The [test election](../../SafeVote/Format2/TestDefinition.lean) has
only Yes and No columns. Leaving it blank records an undervote.

The encrypted ballot has one column per option **in the definition's canonical
option order**, followed by one column per write-in slot where the contest's
write-in mode is `counter` or `open` ([§6.7](06-ballot.md)). A style may show options in a different
(rotated) order for display, but the encoding never changes. The column bound,
the selection limit, write-in modes and ranked contests are specified in
[chapter 6](06-ballot.md).

`mixGroup` is a token. Open-path contests that share a mix group are shuffled
together as one row per ballot ([§10.2](10-tally.md)); a contest with a mix
group of its own is shuffled alone. A sum-path contest with `counter` write-ins
has a mix group of its own for the write-in text. A contest that has a mix
group names, in `shuffle`, the type of the proof of shuffle of its stages
([§10.2](10-tally.md)); the contests of one group name the same type.

## 4.3 Styles

A `style` lists its `unitIds`, `partyIds` (for a closed primary), `languages`,
and its `content`: for each contest the style contains, the option ids it shows
and their display order. A roll leaf ([chapter 5](05-roll-credentials.md)) names
the voter's style; the intake checks that a ballot's contests are exactly the
contests of that style. `envelope_selected` generalises from "one group per
declared contest" to "one group per contest of the style".

## 4.4 Authorities

| role | entry | signs |
| --- | --- | --- |
| `issuer` | a row key and a record key | with the reviewer: the `lock` row and definition amendments (record keys); roll amendments (row keys) |
| `reviewer` | a row key and a record key | with the issuer, the same rows |
| `intake` | the log's origin and a row key | its line on every checkpoint; `received`, `refusal`, `check-report` |
| `witnesses` | a threshold and, per witness, a name, a row key and a record key | cosignature lines on checkpoints (row keys); the close of voting (record keys) |
| `canvass` | a threshold and, per member, a row key and a record key | decisions and `ballots-row` rows (one row key); the zero report (row keys of the threshold); the close of canvass, counts and exports (record keys of the threshold) |
| `guardians` | a threshold k and one entry per guardian | ceremony rows, readiness, mix and open rows (row key); `ceremony-final` (record key) |

A **row key** and a **record key** are keys of the two classes of the
signature registry ([§5.2](05-roll-credentials.md)). The intake's `origin` is
the origin of the log: the first line of every checkpoint and the key name of
the intake's line ([§7.3](07-log.md)). A witness's `name` is the key name of
its lines.

`guardians` is `[k, entries]`. Each entry is `[index, key, recordKey,
affiliation]`: the guardian's index, its **identity key** — the row key that
signs the rows the guardian produces —, the record key that signs its
`ceremony-final` row, and an affiliation token (a party, an office, an
observer body). The number of guardians n is the number of entries. Every key
that signs anything in the record is declared in this block or, for a voter,
on the roll, so a verifier never takes a key from the row it is checking.

## 4.5 The policy block

One typed place for every rule that differs between jurisdictions. It is part
of the definition and so of what is signed at lock; an unknown enumeration
value is a refusal. Every field is declared and none has a default (§4.12).
Fields (`policy` in the schema):

| field | meaning |
| --- | --- |
| `replacement` | `last-counts`, `reissue` (office-mediated) or `none` ([chapter 8](08-lifecycle.md)) |
| `precedence` | ordered list of channel tokens; earlier wins ([chapter 8](08-lifecycle.md)) |
| `acceptance` | `auto` or `reviewed` (whether a decision is required before a ballot counts, [§8.3](08-lifecycle.md)) |
| `cureDeadline` | optional absolute time by which a cured ballot is accepted |
| `castAsIntended` | the methods offered ([chapter 11](11-cast-as-intended.md)) |
| `check` | the window in seconds and the maximum number of fetches of the second-device check ([§11.2](11-cast-as-intended.md)) |
| `mismatchThreshold` | the number of failed `check-report` rows that starts the documented procedure ([§11.4](11-cast-as-intended.md)) |
| `writeInModes` | which write-in modes are allowed |
| `credentialTypes` | the voter credential types allowed, in order of preference ([chapter 5](05-roll-credentials.md)) |
| `minimumGroupSize` | smallest number of ballots a published subtotal or a shuffled group may cover ([chapter 10](10-tally.md)) |
| `retention` | `publicUntil`, `archiveUntil`: until when the whole record is served to anyone, and until when the office keeps it ([§7.7](07-log.md)) |
| `limits` | the verifier limits of [§2.6](02-encoding.md) |
| `preset` | optional: the digest of the policy preset this block follows (§4.11) |

## 4.6 Validity

A definition is **valid** (the Lean `Definition.Valid` predicate that replaces
the positional match in `Box.election`) when all of the following hold; a
verifier refuses an invalid definition with a stated code
([chapter 12](12-verification.md)):

1. every id (`unit`, `party`, `candidate`, `contest`, `option`, `style`) is
   unique within its list and is a well-formed token;
2. every reference resolves: a contest's `districtId` is a unit; an option's
   `candidateIds`/`endorsementPartyIds` resolve; a style's `unitIds`,
   `partyIds` and `content` ids resolve; a candidate's `partyIds` resolve;
3. per contest: `votesAllowed ≥ 1` and `optionRange ≥ 1`; `numberElected ≥ 1`
   for a contest of kind `candidate` and 0 otherwise; `ranksAllowed = 0` unless
   `variation` is a ranked variation (`rcv`, `borda`), in which case
   `1 ≤ ranksAllowed ≤` the number of options, `optionRange = 1` and
   `votesAllowed = 1`. **No relation is required between `votesAllowed` and
   `numberElected`, nor between `votesAllowed` and the number of options**
   (see below);
4. `writeIns`, when present, names a mode in `policy.writeInModes`. For the
   modes `counter` and `open`, `slots ≥ 1` and
   `1 ≤ maxBytes ≤ limits.maxWriteInBytes`; `open` appears only on an
   open-path contest and `counter` only on a sum-path contest. For the mode
   `registered`, `slots` and `maxBytes` are 0. An option of kind `write-in`
   appears only in a contest whose mode is `registered`. In the first signed
   count profile for this mode, the contest is a candidate contest on the
   integer sum path. Each filed name is an option of kind `write-in` whose
   `candidateIds` contains exactly one candidate from the signed definition.
   The contest declares `[0, "registered", 0]` inside the optional `writeIns`
   field, and the signed policy lists `registered` in `writeInModes`;
5. each `style` has at least one contest, and for every text it shows there is
   a string for each of its `languages`;
6. a contest has a `mixGroup`, and with it a `shuffle`, exactly when its
   `tally` is `"open"` or its write-in mode is `counter`; in the second case
   no other contest names the same group; contests that name the same group
   name the same `ciphertextType` and the same `shuffle`;
7. `authorities.guardians` satisfies `2 ≤ k ≤ n`; the indices are 1 to n in
   ascending order; no affiliation holds k or more entries
   ([chapter 9](09-guardians.md)); each quorum's `threshold` satisfies
   `1 ≤ threshold ≤` member count; no public key and no part of one appears
   twice in `authorities`; the origin and the witness names are distinct,
   non-empty, at most 255 bytes, and hold no space, plus sign or control
   character;
8. `policy` enumeration values are known; `retention` satisfies
   `election.closes ≤ publicUntil ≤ archiveUntil`;
9. every contest's `ciphertextType` is registered in the ciphertext registry
   ([§6.3](06-ballot.md)) and every `shuffle` in the shuffle registry
   ([§10.2](10-tally.md)); a definition on a suite that has no text embedding
   yet ([§1.4](01-notation-suites.md)) has no contest with the write-in mode
   `counter` or `open`; every row key is of a registered type of class
   `row` and every record key of class `record`
   ([§5.2](05-roll-credentials.md)), each has the exact length of its type,
   and its curve part is a point of the curve;
10. `version.previous` is absent exactly when `version.number` is 1.

**Why rule 3 sets no upper relation.** Real contests break each one that could
be written:

- *Limited voting* has fewer votes than seats. The Constitution of
  Pennsylvania, Article IX, section 4: "Three county commissioners shall be
  elected in each county. In the election of these officers each qualified
  elector shall vote for no more than two persons, and the three persons
  receiving the highest number of votes shall be elected." VVSG 2.0 says of the
  N-of-M contest that it "can also be used for limited voting by setting N to
  be less than the number of seats being elected" (1.1.4-J, discussion).
- *Cumulative voting* lets a voter give several votes to one option: the voter
  "may allocate up to a specified number of votes over a list of contest
  choices in any manner they choose. This may result in possibly giving more
  than one vote to a given contest selection" (VVSG 2.0, 1.1.8-I). There
  `optionRange` is above 1 and `votesAllowed` can exceed the number of options.
- *More votes than options* occurs in a plain N-of-M contest when fewer
  candidates file than there are seats: "If N is larger than M, all choices
  listed will be selected" (VVSG 2.0, 1.1.4-J, discussion).

What the encryption needs is not a bound in the definition but the two
quantities [chapter 6](06-ballot.md) derives from it: the column bound, and
whether the limit can be exceeded at all. With c columns and column bound B, a
ballot can hold at most c × B votes; the limit proof is carried exactly when
`votesAllowed < c × B`.

The column layout a verifier uses for a ballot is computed from the ballot's
style and the canonical option order; a verifier MUST NOT accept a ballot whose
column count differs.

## 4.7 Reserved for list systems

So later work on European list systems is additive, the schema already carries:
option kinds `list` and `list-candidate`; a `countingRule` registry with
parameters (divisor methods, quotas, thresholds, tie rules); `optionRange` > 1
with a ballot-level total for cumulation and vote-splitting; `blank` and a
null-vote outcome as distinct; constituencies as units; and multilingual text.
Closed lists are vote-for-one over lists on the sum path followed by an
allocation function on verified totals; open lists add a within-list preference
constraint, proven under encryption, specified when that work is done.

## 4.8 Versions before the lock

Until the lock, a definition changes by being replaced. Each version is a
complete definition body with its own digest. Its `version` field is
`[number, previous]`: `number` counts from 1, and `previous` is the body digest
of the version this one replaces, absent in the first. A version is never
edited in place; one changed byte gives another digest.

**A signature is on one exact version.** The issuer and the reviewer sign the
`lock` row, whose statement names `definitionDigest`
([§7.1](07-log.md)). A review of an earlier version carries nothing over to a
later one, and nothing in the record means "the latest" or "as corrected".

The key ceremony is bound to `H_D` ([§9.2](09-guardians.md)) and so is run on
the version that will be locked. A change after the ceremony and before the
lock needs a new ceremony; otherwise it waits and is made after the lock as an
amendment (§4.9).

**History.** The earlier versions are kept by the office. The locked version
commits to all of them through the chain of `previous` digests, so a history
that is published, or produced on request, can be checked link by link and
cannot be exchanged for another. Whether it is published is the office's
choice or the law's; the format does not require it, because a draft may name
a contest or a person that was never put before voters. A verifier requires
nothing of the history. Where earlier versions are served at `blob/<digest>`,
it follows the chain back from the locked version, requires each body to have
the digest its successor names (`row.body-digest`) and the number one below
its successor's (`definition.history`), and says in its result how far back the
history reaches. An earlier version need not be valid; it has only to decode.

## 4.9 Amendments after the lock

After the lock a definition changes only by a `definition-amend` row in the
log. The row is critical and is signed by the issuer and the reviewer, both —
the two keys that signed the lock:

```
definition-amend = [number, previous, definitionDigest, effects, evidence, signatures]
```

- `number` is 1 for the first amendment of a record and rises by one. It is
  the **state** the amendment creates; state 0 is the locked definition.
- `definitionDigest` is the body digest of the new version, a complete and
  valid definition served at `blob/<definitionDigest>`. `previous` is the
  digest of the version in force until then, and the new version's own
  `version` field names the same digest and the next version number
  (`amend.chain`).
- `effects` says what becomes of parts that were already cast (below).
- `evidence` is optional and is `[kind, reference, digest]`: `kind` is
  `court-order`, `statute`, `official-act` or `correction`; `reference` is a
  citation a person can follow; `digest`, where present, is the SHA-256 of the
  document.

A `definition-amend` follows the `lock` row and precedes the close of canvass.

**The election code does not change.** The code is `H_K`, fixed at the lock
([§3.2](03-context-hashing.md#32-the-context-chain)), and it stays the code of
the record through any number of amendments. The code reaches voters before
voting opens, with their voting papers or their invitation; a second code in
the middle of an election would have to reach every voter by that same route
to be believed, and a voter told to trust a new code by any other route could
be told so by anyone. An amendment is authenticated from the code the voter
already holds: the code fixes the issuer's and the reviewer's keys, both sign
the amendment, and the amendment is an entry of the log the witnesses cosign.
A client that holds the code and a cosigned checkpoint learns of every
amendment and needs nothing from outside the record. What an amendment cannot
change (§4.10) changes only in a new record, with a new lock and a new code
that reaches voters the way the first did.

**States.** Each amendment extends a chain of state digests:

```
H_A(0) = H_K
H_A(m) = H("state", H_A(m − 1), id of the m-th definition-amend row)
```

A ballot header names the state it was made under ([§6.1](06-ballot.md)) and
its context `H_B` is built on `H_A(state)`
([§3.2](03-context-hashing.md#32-the-context-chain)), so every proof of a
ballot is bound to one version of the definition. The intake admits a ballot
only if its `state` is the number of amendments in the log. A ballot built on
an older state is refused with `ballot.state`; the client then fetches the
amendment, shows the voter what changed and builds the ballot again. A
verifier requires of every ballot entry that its `state` equal the number of
`definition-amend` entries before it.

**Which version applies.** Two rules:

1. *Validity follows the ballot's own state.* A ballot's style, contests,
   columns and proofs are checked against the version in force at its `state`.
2. *Counting follows the last state.* The policy that derives the counted set
   ([§8.3](08-lifecycle.md)) and the contests that are tallied are those of
   the last version of the record. The part of a counted ballot for a contest
   **counts** when that last version has the contest, the style of the
   ballot's roll leaf contains it there, and no amendment after the ballot's
   state voids it.

**Effects.** `effects` has one entry `[contestId, effect]` for each contest of
the previous version that the new version changes or drops, in the previous
version's contest order, and no other entry (`amend.contests`):

- `void`: parts of the contest made under an earlier state do not count. It is
  required where the contest is dropped and where its **tally shape** changes:
  its ordered option identities, its write-in descriptor, its ciphertext
  type, `votesAllowed`, `ranksAllowed`, `optionRange`, `variation`, `tally`,
  `mixGroup` or `shuffle`. Parts of different shapes cannot be added or
  shuffled together.
- `count`: earlier parts count together with later ones. It is allowed only
  where the tally shape is unchanged, as for a corrected name or title.

**Draft change — option identity.** Earlier drafts compared only option ids
and their order. Each option now contributes its exact
`[id, kind, candidateIds, endorsementPartyIds]` in canonical contest order.
Both lists retain their order. Reusing an id to assign a column to a different
candidate or to turn a choice into a blank requires `void`. Correcting a
display name alone still permits `count`. This check relies on stable candidate
and party ids. It cannot tell whether an edited name still describes the same
person or organisation.

A contest whose encoded body is the same in both versions has no entry, and its
parts count. A contest that the new version adds has none either: earlier
ballots hold no part for it.

A voter whose part was voided, or who cast before a contest was added, votes
in that contest only with a new ballot: by casting again under `last-counts`,
or after a roll amendment with effect `void-earlier` under `reissue`
([§8.4](08-lifecycle.md)). Under `none` there is no second ballot, and an
office that changes a contest under `none` decides that with the change. The
status a voter is shown for a ballot ([§7.5](07-log.md)) names the contests
for which its part does not count.

The `state` in a header also separates the ballots cast after a change from
those cast before it, which the law can demand. Where a court extends voting,
United States law has the ballots cast under the order "separated and held
apart from other provisional ballots cast by those not affected by the order"
(52 U.S.C. 21082(c)); with an amendment that moves `election.closes`, those
are the ballots of the new state.

## 4.10 What may change, and when

The mechanism is §4.8 and §4.9. Which field may change at which stage is a
table, and its cells are not all settled.

**Never after the lock.** `format`, `suiteId`, `mode`, `election.id`, the ids
and the order of `units`, the set of style ids, and `authorities`. The roll is
ordered by the units and names the styles; the suite and the guardians' keys
are what every ballot is encrypted under; and `authorities` holds the keys
that sign amendments, so an amendment that replaced them would authorise
itself. A verifier refuses an amendment that changes any of these
(`amend.field`). After the close of canvass there is no amendment at all
(`close.order`).

| what changes | before the lock | from the lock to `opens` | while voting is open | from the close of voting to the close of canvass |
| --- | --- | --- | --- | --- |
| the fields named above | new version | never | never | never |
| names, titles and other text, with no id added, dropped or moved | new version | amendment | amendment | never |
| contests and options added, dropped or changed; style content | new version | amendment | amendment; earlier parts are voided as §4.9 requires | never |
| `election.opens` | new version | amendment | never | never |
| `election.closes` | new version | amendment | amendment, to a later time only, with evidence | never |
| policy: `cureDeadline`, `retention` | new version | amendment | amendment | amendment, to a later time only, with evidence |
| every other policy field | new version | amendment | never | never |

PENDING(amendable-fields): the cells of this table are fixed with election
officials and counsel, by jurisdiction where the law differs. Until then a
verifier enforces the first row, the rule that an amendment precedes the close
of canvass and the rules on effects, and lists in its result every field an
amendment changed, with the stage.

## 4.11 Policy presets

A state's rules can be published once, as a `policy-preset` body, and followed
by the elections of its counties:

```
policy-preset = [name, jurisdiction, policy, open]
```

`policy` is a complete policy block whose own `preset` is absent. `open` lists
the names of the policy fields that an election sets for itself — dates and
limits, typically. A preset is content-addressed like every body. It carries
no signature: its publisher makes its digest known, and an election's issuer
and reviewer answer for having followed it.

A definition follows a preset by naming its digest in `policy.preset`; the
body is then part of the record, at `blob/<digest>`. The verifier requires
that every field of the definition's policy, other than `preset` and the
fields the preset lists as open, be equal to the same field of the preset, and
that `open` name only fields of the policy block (`definition.preset`). A
reviewer then reads one digest and the open fields instead of every rule, and
a reader of the record sees that an election follows its state's published
rules or where it does not. A definition without `preset` states every rule
itself.

### Compare a proposed policy offline

An election reviewer can check which rules a county may change before
approving its policy. Obtain the expected preset digest independently.
Run `safevote check-policy-preset test PRESET_SHA256 CLOSE_UNIX_SECONDS`
with the lowercase hexadecimal digest and the proposed closing time in
unsigned decimal seconds. Use canonical decimal digits without leading zeros.

Supply two frames on standard input, first the preset body and then the
proposed policy block. Each frame starts with a four-byte big-endian length
and contains up to 16 MiB of canonical CBOR. The preset name is a token and
the jurisdiction is plain text. Open field names match the spelling and
case in [§4.5](#45-the-policy-block). The baseline carries `[]` in its last
field and the proposal carries `[digest]` with the 32 digest bytes.

The [Lean comparison](../../SafeVote/Format2/PolicyPreset.lean) checks the
digest, validates both policies and applies the election closing time to the
proposed retention dates. It proves that each fixed field has identical
canonical bytes, including the order of any list. Success returns a JSON
object with `name`, `jurisdiction` and `openFields`. A different preset body
returns `refuse row.body-digest`. Changing an otherwise valid fixed field
returns `refuse definition.preset`. See the [command examples](../../tests/test_policy_preset.ts).

### Check a signed election against a preset

A reviewer can check whether the election followed the published rules at
lock and whether the signed count commits to those same rules. Obtain the
definition pin, election code and preset digest independently of the files.
Use 64 lowercase hexadecimal characters for each.

```sh
safevote verify-preset-definition test PIN CODE PRESET_SHA256 < rules.bin
safevote verify-preset-tally test PIN CODE PRESET_SHA256 < tally.bin
```

Each input starts with the four-byte big-endian length of the preset body,
then the exact body bytes. Append one complete witnessed SVD1 record for
the first command or an unamended SVT1 tally for the second. Each part
has a 16 MiB limit. The record takes up the remainder of the input.

Both commands check the preset digest and compare the actual signed policy
against the template. Every adopted version in the rules review must name
the same preset. Each report includes a `preset` object with `digest`,
`name`, `jurisdiction` and `openFields`. The rules report also shows the
digest in the preset row. The ordinary commands lack a separate preset
pin and continue to refuse attached presets with `class.unsupported`.

Run `make verify-definition` to replay these examples.

| Signed evidence | Expected result |
| --- | --- |
| [Town rules](../../tests/test_preset_definition.ts) let the election change the retention dates from 30 and 40 to 50 and 60 | Seven entries through the witnessed lock, with the adopted dates |
| Change the fixed replacement rule from reissue to last-counts, or omit the reference | `definition.preset` |
| Supply a different preset body under the original pin | `row.body-digest` |
| [Final tally](../../tests/test_preset_tally.ts) with the preset immediately after the locked definition in the [fingerprint stream](08-lifecycle.md#81-the-two-closes) | Eleven witnessed entries and one counted Yes ballot |
| Sign the closes over a stream that omits the preset or places it after the roll head | `log.fingerprint` |

This test profile covers one independently pinned template. The hosted
voter flow and amended tallies still require elections without a preset.
[RULE-08](../open-work.md#rule-08) covers adoption of reviewed jurisdictional rules.

## 4.12 Declared choices

Where this specification registers alternatives that trade one property for
another, the choice among them is a field of the definition. The format
decides the rules; the election authority decides which registered values its
election uses. Three rules hold for every such field:

1. **Declared.** The field is required. No value is assumed where a field is
   absent, no implementation supplies one, and a preset (§4.11) is a published
   bundle that a definition names, not a value that applies by itself.
2. **Enforced.** The value is in the definition, the definition is in the
   election code, and so the rules of an election are fixed before the first
   ballot and are the same for everyone who holds the code. Where the record
   can show a departure, a verifier refuses the record.
3. **Stated.** Each registered value has an identifier, a paragraph that
   states its rule, and its row in [§13.7](13-trust.md), which says what each
   property rests on under it, so that two values can be compared from the
   text.

| choice | field | registered values | rule | a departure is |
| --- | --- | --- | --- | --- |
| the group and its hash | `suiteId` | `sv2-int4096-sha256`, `sv2-p384-sha512` | [§1.4](01-notation-suites.md) | refused: every proof is made in the suite |
| the ballot type | contest `ciphertextType` | `dl` | [§6.3](06-ballot.md) | refused (`ballot.shape`) |
| the tally path | contest `tally` | `sum`, `open` | [chapter 10](10-tally.md) | refused (`tally.rows`) |
| the proof of shuffle | contest `shuffle` | `tw-rows` | [§10.2](10-tally.md) | refused (`proof.shuffle`) |
| what is shuffled together | contest `mixGroup` | a token | [§10.2](10-tally.md) | refused (`tally.unit`) |
| write-ins | contest `writeIns`, `policy.writeInModes` | `registered`, `counter`, `open` | [§6.7](06-ballot.md) | refused (`ballot.shape`) |
| how many votes, seats and ranks | contest `variation`, `votesAllowed`, `numberElected`, `ranksAllowed`, `optionRange`, `countingRule` | §4.2, §4.6 | [chapter 6](06-ballot.md) | refused (`proof.selection`, `proof.limit`, `tally.range`) |
| replacement | `policy.replacement` | `last-counts`, `reissue`, `none` | [§8.4](08-lifecycle.md) | refused (`ballot.replacement`, `amend.effect`) |
| acceptance | `policy.acceptance` | `auto`, `reviewed` | [§8.3](08-lifecycle.md) | refused: every tally row is checked against the derived counted set (`tally.group`, `tally.input`) |
| credential types | `policy.credentialTypes` | `voter-hybrid-prf`, `voter-hybrid`, `webauthn-es256` | [§5.3](05-roll-credentials.md) | refused (`credential.type`) |
| the smallest group | `policy.minimumGroupSize` | a number | [§10.5](10-tally.md) | refused (`tally.group`) |
| who holds which key | `authorities` | keys, thresholds, k of n | §4.4 | refused (the signature codes) |
| limits | `policy.limits` | numbers | [§2.6](02-encoding.md) | refused (`limits.exceeded`) |
| precedence between channels | `policy.precedence` | an ordered list of channel tokens | [§8.4](08-lifecycle.md) | visible: the record shows each `not-counted` decision and its reason, not the other channel |
| cast-as-intended | `policy.castAsIntended`, `policy.check`, `policy.mismatchThreshold` | `draft-check`, `second-device` | [chapter 11](11-cast-as-intended.md) | visible to the voter: a method that is not served is a fault the voter can report |
| cure | `policy.cureDeadline` | a time, or none | [§8.2](08-lifecycle.md) | declared only |
| retention | `policy.retention` | two times | [§7.7](07-log.md) | visible: a record that is not served is unverifiable |

The last four rows are choices a verifier cannot fully check from the record,
and the table says so rather than claim more.

### Checking a declared cure deadline

The test profile accepts `[]` for an election with no stated deadline or
`[seconds]` for an unsigned 64-bit Unix time. The voter sees the deadline
in UTC. For a time outside the calendar formatter’s range, the display
preserves the exact decimal seconds. The signed declaration tells voters
when to send a correction. The office records its arrival separately.

Run `make cure-deadline-test` to compare the [native and Wasm checks](../../tests/test_cure_deadline.ts).
Both refuse a substitution under the original pin with `row.body-digest`.
The [signed amendment cases](../../tests/test_cure_amendment.ts) change the
deadline using the interim rules in §4.10. The pre-close definition report
shows the old and new times and path `[11,3,0]`. The [closed rule review](amended-canvass-wire.md#review-the-rules-after-both-closes)
locates the change relative to both signed closes. An amendment after the
close of canvass returns `close.order`.

## 4.13 The rules of an election

Anyone can read the rules of an election. A fixed function gives, from a
definition alone, its **rule list**: the choices the definition makes, as
identifiers and parameters, in a fixed order.

```
rules(definition) = [
  ["suite", suiteId],
  ["mode", mode],
  ["voting", opens, closes],
  ["guardians", k, n],
  ["witnesses", threshold, m],
  ["canvass", threshold, m],
  ["credential-types", credentialTypes],
  ["replacement", replacement],
  ["precedence", precedence],
  ["acceptance", acceptance],
  ["cure-deadline", cureDeadline],
  ["cast-as-intended", castAsIntended],
  ["check", check],
  ["mismatch-threshold", mismatchThreshold],
  ["write-in-modes", writeInModes],
  ["minimum-group-size", minimumGroupSize],
  ["retention", retention],
  ["limits", limits],
  ["preset", preset],
  ["contest", id, variation, votesAllowed, numberElected, ranksAllowed,
              optionRange, ciphertextType, tally, mixGroup, shuffle,
              writeIns, countingRule, controls]        one per contest, in order
]
```

- Each name on the right is the value of that field of the definition,
  encoded as the definition encodes it; an optional field is its list of zero
  or one element. n is the number of guardians and m the number of members of
  the quorum. The list is a value in the encoding of
  [chapter 2](02-encoding.md), so two implementations can compare their lists
  byte for byte.
- The same definition always gives the same list, and nothing chosen is left
  out: every field of §4.12 has its place in it. A field that a later version
  of this specification adds to §4.12 is added to the list in the same change.
- Every interface through which a person votes in, runs or observes an
  election shows the list: every entry, in this order, in plain words. The
  sentences belong to the interface's catalogue. An interface that has no
  sentence for an identifier or a value shows the identifier and says that it
  does not know the rule; it never leaves an entry out.
- Every verifier prints the list in its result, as identifiers and
  parameters, for the version of the definition it verified. For a record
  with amendments (§4.9) it prints the list of the last version and marks
  the entries that differ from the locked one.

The specification fixes the list, the identifiers and the rule that nothing
chosen is left out. It does not fix the sentences. The [test profile coverage](rule-registry-coverage.md) links each supported choice to its voter presentation, assumptions and refusal vectors.

## 4.14 What may be registered

A registry of §4.12 takes a new value only when all four of these hold:

1. **Every step stays checkable by anyone.** Under the value, every
   verification step can still be run by anyone from the public record alone.
   A value under which some body is given only to chosen verifiers, or under
   which a signed statement replaces a check, is not registered.
2. **A stated claim for each property.** The value has its row in
   [§13.7](13-trust.md): what each property of
   [§13.6](13-trust.md) rests on under it, and what it does not rest on.
3. **Verification.** The value has its rule, the content of its verification
   steps, its refusal codes and its test vectors, positive and negative.
4. **Distinguishable in the record.** A record made under the value cannot
   pass as a record made under another: a verifier can tell from the bytes
   which value was run, so that an election cannot run one value while
   declaring another.

A **reserved** identifier names a value that is intended and does not yet meet
these conditions. A definition cannot use it.

In this draft some registered values still have a pending clause: the text of
the shuffle type `tw-rows`, and the tag of the curve suite's hash-to-group.
Such a value meets the third condition only when its clause is closed, and
the format is not stable before then.

## 4.15 What no definition can switch off

These hold in every `sv2` election. No field, preset or amendment changes
them:

1. Every body a verifier needs is served to anyone, and no verifier is given
   more than the public ([§7.7](07-log.md)).
2. A verifier runs every step of [chapter 12](12-verification.md) on the
   record. No field disables a step, a proof or the check of a signature.
3. Only a ballot signed under the current credential of a handle on the roll
   counts, and at most one for each handle ([§8.3](08-lifecycle.md)).
4. The lock and every amendment, of the definition or of the roll, need the
   issuer and the reviewer, both (§4.9, [§5.4](05-roll-credentials.md)).
5. Every signature of an official role is a hybrid, and the rows that fix a
   record carry the three-part type ([§5.2](05-roll-credentials.md)).
6. Opening a total or a ballot needs at least two guardians, and no one
   affiliation holds enough of them ([§9.1](09-guardians.md)).
7. A record has a close of voting signed by its witnesses and a close of
   canvass signed by its canvass. No ballot after the first counts, and
   nothing is opened before the second: every share proof is bound to its
   root ([§8.1](08-lifecycle.md)).
8. A submission is answered with a signed `received` or with a signed
   `refusal` that names its code, and one that gets no answer goes to a
   witness ([§11.5](11-cast-as-intended.md)).
9. A test election cannot pass as a live one: `mode` is in the election code
   (§4.1).
10. No cast-as-intended method shows the selections of a cast ballot: a
    challenged draft is discarded, and the check of a cast ballot shows its
    inclusion only ([§11.3](11-cast-as-intended.md)).
11. The record holds no name, no address and no identity evidence
    ([§7.7](07-log.md)).
12. The rule list of §4.13 is derived from the definition and shown.
