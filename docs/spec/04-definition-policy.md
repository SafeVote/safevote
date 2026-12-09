# 4. Election definition and policy

The definition is one named, versioned, critical row. It replaces the ten
positional fields of `sv-box-1`. The reviewer signs it with the roll and keys;
the verifier enforces it. The grammar is `definition` in
[schema.cddl](schema.cddl); this chapter gives each field's meaning, limits and
validity rules. Names follow the NIST common data formats (SP 1500-100,
SP 1500-20) so officials' exports load without retyping (A1).

## 4.1 Top level

| field | meaning |
| --- | --- |
| `format` | the constant `"sv2"` |
| `suiteId` | the suite id (§1.4); the record uses exactly this suite |
| `mode` | `"live"` or `"test"`; the value is inside `H_D`, so a test record can never be mistaken for a live one |
| `election` | id, name (`i18n`), type, date, `opens`, `closes` (absolute times), external ids |
| `units` | reporting units: id, type, name, `parentIds`, external ids |
| `parties` | id, name, abbreviation, external ids |
| `candidates` | id, ballot name, `partyIds`, external ids |
| `contests` | one or more contests (§4.2) |
| `styles` | one or more ballot styles (§4.3) |
| `authorities` | issuer, reviewer, intake, witnesses (quorum), canvass (quorum), guardians (n, k) |
| `policy` | the policy block (§4.4) |
| `externalIds` | external ids for the election as a whole |

Times (`opens`, `closes`, policy dates) are absolute Unix seconds as `uint`.

## 4.2 Contests and options

A `contest` carries its `kind`, `name`, `districtId` (a unit), `variation`
(the SP 1500-100 vote-variation set), `votesAllowed` = L, `numberElected`,
`ranksAllowed`, `optionRange` = R, its `options`, an optional `writeIns`
descriptor, its `tally` path (`"sum"` or `"open"`, [chapter 10](10-tally.md)),
a `countingRule` (id + parameters), optional `controls` (rules that span
contests, B4), and external ids.

An `option` carries `kind` (`candidate`, `choice`, `write-in`, `party`, `list`,
`list-candidate`, `blank`), `candidateIds`, `endorsementPartyIds`, `name` and
external ids. The reserved final option of `sv-box-1` ("Leave blank") becomes an
explicit option of kind `blank` where the policy or law wants an abstention
choice; a contest with L = 1 and a `blank` option is today's behaviour.

The encrypted ballot has one column per option **in the definition's canonical
option order**. A style may show options in a different (rotated) order for
display, but the encoding never changes (A3). Selection limits, write-in modes
and ranked contests are specified in [chapter 6](06-ballot.md).

## 4.3 Styles

A `style` lists its `unitIds`, `partyIds` (for a closed primary), `languages`,
and its `content`: for each contest the style contains, the option ids it shows
and their display order. A roll row ([chapter 5](05-roll-credentials.md)) names
the voter's style; the intake checks that a ballot's contests are exactly the
contests of that style. `envelope_selected` generalises from "one group per
declared contest" to "one group per contest of the style".

## 4.4 The policy block

One typed place for every rule that differs between jurisdictions (A4). The
reviewer signs it; an unknown enumeration value is a refusal. Fields
(`policy` in the schema):

| field | meaning |
| --- | --- |
| `replacement` | `last-counts`, `first-counts`, `reissue` (office-mediated) or `none` ([chapter 8](08-lifecycle.md)) |
| `precedence` | ordered list of channel tokens; earlier wins ([chapter 8](08-lifecycle.md)) |
| `acceptance` | `auto` or `reviewed` (whether a human decision is required before counting) |
| `cureDeadline` | optional absolute time by which a cured ballot is accepted |
| `castAsIntended` | the methods offered ([chapter 11](11-cast-as-intended.md)) |
| `writeInModes` | which write-in modes are allowed |
| `credentialTypes` | the voter credential types allowed ([chapter 5](05-roll-credentials.md)) |
| `minimumGroupSize` | smallest anonymity set before units are merged or suppressed ([chapter 10](10-tally.md)) |
| `retention` | `publicUntil`, `archiveUntil`, `pruneBodiesAfter` ([chapter 7](07-log.md)) |
| `limits` | the verifier limits of §2.5 |

Named `policy-preset` rows let a state's rules be published and reviewed once
and referenced by later elections.

## 4.5 Validity

A definition is **valid** (the Lean `Definition.Valid` predicate that replaces
the positional match in `Box.election`) when all of the following hold; a
verifier refuses an invalid definition with a stated code
([chapter 12](12-verification.md)):

1. every id (`unit`, `party`, `candidate`, `contest`, `option`, `style`) is
   unique within its list and is a well-formed token;
2. every reference resolves: a contest's `districtId` is a unit; an option's
   `candidateIds`/`endorsementPartyIds` resolve; a style's `unitIds`,
   `partyIds` and `content` ids resolve; a candidate's `partyIds` resolve;
3. per contest, limits are consistent: `1 ≤ votesAllowed ≤` option count;
   `numberElected ≤ votesAllowed` for a candidate contest; `ranksAllowed = 0`
   unless `variation` is `rcv` (or another ranked variation), and otherwise
   `1 ≤ ranksAllowed ≤` candidate count; `optionRange ≥ 1`;
4. `writeIns`, when present, names a mode in `policy.writeInModes` and
   `slots ≥ 1`;
5. each `style` has at least one contest, and for every text it shows there is
   a string for each of its `languages`;
6. `authorities.guardians` satisfies `2 ≤ k ≤ n` ([chapter 9](09-guardians.md));
   each quorum's `threshold` satisfies `1 ≤ threshold ≤` key count;
7. `policy` enumeration values are known; `retention` satisfies
   `publicUntil ≤ archiveUntil` and `pruneBodiesAfter ≤ archiveUntil`;
8. every key in `authorities` has a `sigtype` in the signature registry and,
   for a role this specification requires to be collision- and
   quantum-cautious, a type that does not rest on a single primitive the trust
   model names ([chapter 13](13-trust.md)).

The column layout a verifier uses for a ballot is computed from the ballot's
style and the canonical option order; a verifier MUST NOT accept a ballot whose
column count differs.

## 4.6 Reserved for list systems (B6)

So later work on European list systems is additive, the schema already carries:
option kinds `list` and `list-candidate`; a `countingRule` registry with
parameters (divisor methods, quotas, thresholds, tie rules); `optionRange` > 1
with a ballot-level total for cumulation and vote-splitting; `blank` and a
null-vote outcome as distinct; constituencies as units; and multilingual text.
Closed lists are vote-for-one over lists on the sum path followed by an
allocation function on verified totals; open lists add a within-list preference
constraint, proven under encryption, specified when that work is done.
