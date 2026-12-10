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
options. A name-to-column proof cannot establish what a voter saw.

The [session](../assurance.md#one-shot-review-session) returns the signing
input, tracker and a single-use token. Sign the entire input under the
ballot-header context. Never sign just the tracker. Cancel on abandonment
or a failed prefix refresh. Completion needs the current independently
verified pre-close report and the platform signature. Save the resulting
public candidate for exact delivery retry if necessary. Only a subsequent
witnessed record can establish inclusion.

Run `make signed-ballot-test drivers="ChoiceWire AuthenticatedDraft"`.
[Wire tests](../../tests/ChoiceWire.lean) exercise the limits. The
[amendment fixture](../../tests/AuthenticatedDraft.lean) checks that the
same named vote moves columns and reproduces a signed replacement ballot.
The [native test interface](../clients.md#private-format-2-test-sessions) and the [private Wasm worker](../../wasm/README.md#private-format-2-review) use the same session.
