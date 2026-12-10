# 4. Election definition and policy

The definition is one named, versioned body. It replaces the ten positional
fields of `sv-box-1`. It is content-addressed like every body, its digest
enters the election code through `H_D`
([§3.2](03-context-hashing.md#32-the-context-chain)), and the issuer and the
reviewer sign that code in the `lock` row ([§7.1](07-log.md)); the verifier
enforces what the definition says. The grammar is `definition` in
[schema.cddl](schema.cddl); this chapter gives each field's meaning, limits and
validity rules. Names follow the NIST common data formats (SP 1500-100,
SP 1500-20) so officials' exports load without retyping.

## 4.1 Top level

| field | meaning |
| --- | --- |
| `format` | the constant `"sv2"` |
| `suiteId` | the suite id ([§1.4](01-notation-suites.md)); the record uses exactly this suite |
| `mode` | `"live"` or `"test"`; the value is inside `H_D`, so a test record can never be mistaken for a live one |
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
| `issuer` | one key | the `lock` row and roll amendments, with the reviewer |
| `reviewer` | one key | the `lock` row and roll amendments, with the issuer |
| `intake` | one key | checkpoints of the log, `received`, `refusal`, `check-report` |
| `witnesses` | keys and a threshold | cosignatures on checkpoints; the close of voting |
| `canvass` | keys and a threshold | decisions and `ballots-row` rows (one key); the close of canvass, counts and exports (the threshold) |
| `guardians` | a threshold k and one entry per guardian | ceremony rows, readiness, mix and open rows |

`guardians` is `[k, entries]`. Each entry is `[index, key, affiliation]`: the
guardian's index, its **identity key** — the key that signs every row the
guardian produces — and an affiliation token (a party, an office, an observer
body). The number of guardians n is the number of entries. Every key that
signs anything in the record is declared in this block or, for a voter, on the
roll, so a verifier never takes a key from the row it is checking.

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
| `retention` | `publicUntil`, `archiveUntil`, `pruneBodiesAfter` ([chapter 7](07-log.md)) |
| `limits` | the verifier limits of [§2.6](02-encoding.md) |

Named `policy-preset` rows let a state's rules be published and reviewed once
and referenced by later elections.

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
   `1 ≤ threshold ≤` key count; no public key appears twice in `authorities`;
8. `policy` enumeration values are known; `retention` satisfies
   `publicUntil ≤ archiveUntil` and `pruneBodiesAfter ≤ archiveUntil`;
9. every contest's `ciphertextType` is in the ciphertext registry
   ([§6.3](06-ballot.md)), and
   every key in `authorities` has a `sigtype` in the signature registry
   ([§5.2](05-roll-credentials.md)) of the kind its role requires.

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
