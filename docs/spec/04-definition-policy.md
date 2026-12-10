# 4. Election definition and policy

The definition is one named, versioned body. It replaces the ten positional
fields of `sv-box-1`. It is content-addressed like every body, its digest
enters the election code through `H_D`
([§3.2](03-context-hashing.md#32-the-context-chain)), and the issuer and the
reviewer sign that code in the `lock` row ([§7.1](07-log.md)); the verifier
enforces what the definition says. How a definition changes before the lock
and after it is in §4.8 to §4.10. The grammar is `definition` in
[schema.cddl](schema.cddl); this chapter gives each field's meaning, limits and
validity rules. Names follow the NIST common data formats (SP 1500-100,
SP 1500-20) so officials' exports load without retyping.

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

## 4.2 Contests and options

A `contest` carries its `kind`, `name`, `districtId` (a unit), `variation`
(the SP 1500-100 vote-variation set), `votesAllowed` = L, `numberElected`,
`ranksAllowed`, `optionRange` = R, its `options`, an optional `writeIns`
descriptor, its `ciphertextType` ([§6.3](06-ballot.md)), its `tally` path
(`"sum"` or `"open"`, [chapter 10](10-tally.md)), for an open-path contest its
`mixGroup`, a `countingRule` (id + parameters), optional `controls` (rules that
span contests), and external ids.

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
external ids. The reserved final option of `sv-box-1` ("Leave blank") becomes an
explicit option of kind `blank` where the policy or law wants an abstention
choice; a contest with L = 1 and a `blank` option is today's behaviour.

The encrypted ballot has one column per option **in the definition's canonical
option order**, followed by one column per write-in slot where the contest's
write-in mode is `counter` or `open` ([§6.7](06-ballot.md)). A style may show options in a different
(rotated) order for display, but the encoding never changes. The column bound,
the selection limit, write-in modes and ranked contests are specified in
[chapter 6](06-ballot.md).

`mixGroup` is a token. Open-path contests that share a mix group are shuffled
together as one row per ballot ([§10.2](10-tally.md)); a contest with a mix
group of its own is shuffled alone. A sum-path contest with `counter` write-ins
has a mix group of its own for the write-in text.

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
value is a refusal. Fields (`policy` in the schema):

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
   appears only in a contest whose mode is `registered`;
5. each `style` has at least one contest, and for every text it shows there is
   a string for each of its `languages`;
6. a contest has a `mixGroup` exactly when its `tally` is `"open"` or its
   write-in mode is `counter`; in the second case no other contest names the
   same group; contests that name the same group name the same
   `ciphertextType`;
7. `authorities.guardians` satisfies `2 ≤ k ≤ n`; the indices are 1 to n in
   ascending order; no affiliation holds k or more entries
   ([chapter 9](09-guardians.md)); each quorum's `threshold` satisfies
   `1 ≤ threshold ≤` member count; no public key and no part of one appears
   twice in `authorities`; the origin and the witness names are distinct,
   non-empty, at most 255 bytes, and hold no space, plus sign or control
   character;
8. `policy` enumeration values are known; `retention` satisfies
   `election.closes ≤ publicUntil ≤ archiveUntil`;
9. every contest's `ciphertextType` is in the ciphertext registry
   ([§6.3](06-ballot.md)); every row key is of a registered type of class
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
  its option ids or their order, its write-in descriptor, its ciphertext type,
  `votesAllowed`, `ranksAllowed`, `optionRange`, `variation`, `tally` or
  `mixGroup`. Parts of different shapes cannot be added or shuffled together.
- `count`: earlier parts count together with later ones. It is allowed only
  where the tally shape is unchanged, as for a corrected name or title.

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
