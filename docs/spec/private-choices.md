# Named choices for private ballot review

This is an in-memory contract for synthetic Format 2 integer ballots.
It is separate from the public election record. The bytes reveal voter
choices. Never put them in a URL, command line, public evidence packet,
telemetry, diagnostic output or retry queue.

## Why name the options?

A style may display “No” above “Yes” while the active definition encrypts
“Yes” first. An amendment can reverse the encryption order without moving
either button. A client that sends “second button” could change the vote.
The device supplies identifiers. Lean looks up their columns in the
authenticated definition.

## Ballot presentation

Before asking for choices, pass the independently trusted definition pin
and election code, voter handle, current credential and pre-close SVA1
evidence to [present](../clients.md#private-format-2-test-sessions).
It needs no seed, signing key or marks. It verifies the supplied prefix
and checks that the account could submit its next revision there. A
refusal gives no partial ballot. This neither reserves a slot nor proves
that the prefix is the newest one.

The successful result is UTF-8 JSON, at most 16 MiB. It is local view
data. It can reveal the voter’s style, next revision and, for a platform
credential, which credential the voter uses. Keep it on the voter’s device
and out of receipts, logs and public evidence.

| Fields | Meaning |
| --- | --- |
| `version`, `mode` | Number 3 and string `test`. No live mode. |
| `rules` | The checked current definition’s complete [§4.13 list](04-definition-policy.md#413-the-rules-of-an-election) in order. Arrays and text retain their structure. Unsigned parameters are decimal strings preserving the full 64-bit value. |
| `definitionPin`, `electionCode`, `definition` | Original pin, election code and effective definition digest. All digests use 64 lowercase hex digits. |
| `lockedVersion`, `amendments`, `ruleChanges` | The same chronological edits, signed contest effects and differences from the lock that anyone can reproduce from the [public rules report](definition-wire.md). |
| `root`, `size`, `state`, `stateDigest` | Checkpoint root and numeric size, amendment count and amendment digest. Decode the digest to 32 bytes for the choices packet. |
| `styleId`, `revision`, `title`, `contests` | Assigned style, next revision as decimal text, election title and contests in display order. |
| `signer`, `credentialId` | Present together only for a current platform credential. The signer is `"webauthn-es256"`. The ID is the 64 lowercase hex digits of the SHA-256 digest of the canonical credential body. Hybrid credentials keep their original version 3 JSON and omit both fields. |
| Contest | `id`, `title`, `kind`, `variation`, `votesAllowed` as decimal text, `canonicalIndex` and `options` in display order. |
| Option | `id`, `title`, `kind`, `candidateId` (null for choice or blank), and `canonicalIndex`. |

The presentation omits the voter handle, credential body and authenticator’s
WebAuthn `rawId`. A platform assignment supplies `rawId` privately to select
the passkey. Use the presentation’s `credentialId` to check the assignment’s
credential body. [Lean presentation](../../SafeVote/Format2/DraftPresentation.lean)

Before taking a mark, compare the original definition pin and election code
with the assignment and show the rules of the effective definition. Preserve
contest rules in definition order even when the voter's style displays fewer
contests or uses another order. If a catalogue lacks a sentence for a rule
or a value, show the unfamiliar entry and stop before preparing a ballot.

Render labels as plain text. Keep the displayed order. Use zero-based
contest indices to arrange the named rows for submission. Option indices
describe encryption columns for inspection only. Send option IDs. Keep
the original pins, account, style and state with the selection. If the
view changes, discard stale selections and request a fresh review.
Preparation verifies the supplied evidence again. A client must compare
any newly fetched view with the displayed one before reusing information.

## Checking a later history

Pass the two complete SVA1 packets in order to
[refreshDraft](../../wasm/draft-worker.ts) with the original pins,
handle and credential. [Lean](../../SafeVote/Format2/DraftRefresh.lean)
verifies both histories and authorizations. It requires identical lock
bytes and checkpoint origin, and every old entry in exactly its old
position with identical bytes. A rollback or conflicting history fails
with `log.consistency` if both accounts were otherwise authorized.
An occupied slot or superseded credential fails authorization.

Success returns the presentation for the second packet. Equal histories
are allowed. This check cannot establish that a source supplied the latest
history. Obtain that evidence independently. Discard the prior draft and
clear answers on change. Stop on any failed check. Never silently accept
a different credential.

### Explicit credential replacement

`checkReissue` takes the original account, a later SVA1 history and the
proposed replacement credential body. Lean authorizes the same handle
under both histories. It checks the full prefix, requires at least one
additional entry and requires different authenticated credential IDs.
Success includes the new presentation. An ordinary refresh never switches
credentials. The caller must retire the old review, clear selections and
require explicit confirmation before starting again with the new account.
Neither this check nor a public credential demonstrates possession of a key.

The synthetic fixture is generated with
`node tests/generate-views.ts --practice-reissue`. Its seven base64 lines
are the definition pin, election code, handle, old and new public credential
bodies, then the two admission packets. They cover the lock and a reissue
before any ballot. No signing key is written.

## Interactive selection

A host that has displayed the presentation can call
[beginSelection](../../wasm/draft-worker.ts) without a CBOR encoder.
Give it the same pins, account, credential and evidence, the **original
presentation bytes**, a new 32-byte seed and one pair of contest ID and
selected option IDs for each contest **in display order**. Explicitly
skipping a contest sends its ID with an empty list. Keep every input
in memory only.

The [native bindings](../clients.md#private-session-bindings) accept the
same envelope as bytes. The host hashes the original presentation and
writes the JSON in memory. In the browser, the worker receives a snapshot
of the inputs and uses WebCrypto to hash the presentation.
The private `draft_select` entry takes the same fields as `draft_begin`,
with a compact UTF-8 JSON array in place of the choice packet.

```text
["sv2/select/1","<64 lowercase SHA-256 hex digits>",[["library",[]],["city",["yes"]]]]
```

The in-memory bridge accepts at most 160 KiB. Only arrays and unescaped
ASCII strings are allowed, with no whitespace. The reader bounds nesting,
string lengths and counts before JSON parsing. [Lean](../../SafeVote/Format2/DraftSelection.lean)
rechecks authorization and renders the active presentation. A different
digest yields `ballot.state`. Missing, repeated or reordered contest rows
yield `ballot.style`. Lean moves the whole named rows into definition
order and supplies the authenticated style and state for the canonical
packet below. Both paths use the same option checks, sealing and
single-use review. The [checked mapping](../assurance.md#preparing-against-a-witnessed-prefix)
links the parsed display-order request to the mark supplied to preparation.
The [signing request proof](../../SafeVote/Format2/PreparedStatement.lean)
also identifies the resulting part digest in the unsigned header and
the encoded encryption of the bit using its derived column nonce.
The host must discard stale selections on any change
of account or presentation. This hash does not prove what the user saw.

## Input

Obtain an [authorization](../assurance.md#preparing-against-a-witnessed-prefix)
from the checked test election. Freeze its amendment digest and style
when showing the ballot. Encode the following array with the Format 2
canonical CBOR codec. The example uses array notation for readability.

```text
["sv2/private-choices/1", amendmentDigest, styleId,
  [["city", ["yes"]], ["library", []]]]
```

- `amendmentDigest` is the exact 32-byte state digest from the authorization.
  At state zero this is the election code. Never silently update the digest
  on an old selection when a new definition arrives.
- Style, contest and option identifiers are 1–64 byte protocol tokens.
  Send every applicable contest once in **definition order**, filtered
  by the authorized style. An empty list explicitly selects no options.
  A blank option is an ordinary named option when defined.
- Name each selected option once. The order of selected names within
  one contest is immaterial to the marks. Unknown options, duplicates,
  excess selections, missing or extra contests and mismatched state or
  style are refused. The supported profile has binary marks and no
  encrypted write-in text.
- The [reader](../../SafeVote/Format2/ChoiceWire.lean) allows 1–256
  contests, 0–1,024 selections per contest, 2,048 selected identifiers
  overall and at most 160 KiB. The authenticated election can impose
  tighter limits. Extra bytes and noncanonical encodings fail.

## Session

Call [DraftChoices.beginReview](../../SafeVote/Format2/DraftChoices.lean)
with the authorization, a fresh 32-byte seed and these bytes. The host
must separately confirm that the screen faithfully represents the signed
options. The [checked correspondence](../../SafeVote/Format2/PresentedMarks.lean)
reaches the marks supplied to preparation. It cannot establish what
a voter saw.

The [session](../assurance.md#one-shot-review-session) returns the signing
input, its 32-byte SHA-256 tracker and a single-use token. The authenticated
credential selects the signing procedure.

- A hybrid device signs the entire input under `sv2/mldsa65-p384/ballot-header` and returns its 3,405-byte composite signature.
- A platform voter requests a user-verified WebAuthn assertion at `https://vote.example.test` using the tracker bytes as the challenge. Return the canonical CBOR array of the original authenticator data, client data JSON and DER signature as three byte strings. Lean checks the assertion against the current credential and reviewed tracker. [Platform verifier](../../SafeVote/Format2/WebAuthnPreview.lean)

Cancel on abandonment or a failed prefix refresh. Completion needs the current
independently verified pre-close report and the signature or assertion, up to
4,213 bytes at the transport boundary. Save the resulting
public candidate for exact delivery retry if necessary. Only a subsequent
witnessed record can establish inclusion.

Run `make signed-ballot-test drivers="ChoiceWire AuthenticatedDraft"`.
[Wire tests](../../tests/ChoiceWire.lean) exercise the limits. The
[amendment fixture](../../tests/AuthenticatedDraft.lean) checks that the
same named vote moves columns and reproduces a signed replacement ballot.
The [native test interface](../clients.md#private-format-2-test-sessions) and the [private Wasm worker](../../wasm/README.md#private-format-2-review) use the same session.
