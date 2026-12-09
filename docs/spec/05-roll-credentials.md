# 5. Roll, credentials and eligibility

## 5.1 The roll

The roll is a Merkle tree ([chapter 7](07-log.md) hashing) over `roll-leaf`
rows, with per-unit subtrees so counts per unit can be read and compared with
registration statistics (E5). Its root and leaf count enter `H_R` (§3.2). A
`roll-leaf` is:

```
[handle, credentialId, styleId, unitId, category, regCommit]
```

- `handle` is a 32-byte random **voter handle**: a stable pseudonym for one roll
  row, independent of any key (E2). Ballots count per handle, not per key, so a
  credential can be replaced without changing who the voter is (§5.4).
- `credentialId` is a 32-byte id of the voter's current credential (§5.3).
- `styleId`, `unitId` are the voter's ballot style and reporting unit (A3).
- `category` is the ballot category token (the SP 1500-100 count types include
  `uocava`, `absentee`, `absentee-mail`).
- `regCommit` is a salted commitment to the voter's registration-record id, so
  an auditor with access to the voter file can sample rows without any
  identifier appearing in the public record (E3, E5).

Handles are the sort key and MUST be distinct; the roll is non-empty; no
authority key appears as a credential.

## 5.2 Signature roles and the no-single-primitive rule

Every signature in `sv2` names a `sigtype` from the signature registry. The
registry covers all roles: **voter**, **issuer**, **reviewer**, **intake/log**,
**witness**, **canvass** and **guardian identity**. The roster's issuer and
reviewer keys are Ed25519 in the running code; in `sv2` they take a
registry type like every other role.

For every role **we control** — officials' roles, record-level signatures and
share transport, and any key type we define ourselves — the default type MUST
be a combination that needs every family in it to fall: a classical signature
and a lattice signature, both of which must verify. For the few long-lived
record-level signatures (definition, roll root, checkpoints and cosignatures,
tally, exports) the type MAY have three parts: a curve, a lattice scheme and a
hash-based scheme. No role we control rests on RSA-2048 alone or on a 256-bit
curve alone; **no RSA signature type remains in `sv2`** (the running code's
RSA-PSS-2048 for every role and RSA-OAEP for share transport are both dropped —
see the [decision record](15-decisions.md#d7-no-rsa)).

PENDING(signature-registry): the concrete algorithm in each part of each role's
default type is fixed by the post-quantum and hybrid study. A `sigkey` is
`[sigtype, pub]` and a `sig` is `[sigtype, value]`; a hybrid type is **one
registry entry** whose `pub` and `value` are the concatenation of its parts in
the order the type fixes, and verification requires every part to verify. A
hybrid is never weaker than its strongest surviving part: it stays secure if
either family holds and is not weaker than the classical part alone if the
lattice part fails.

## 5.3 Voter credential types

A `credential` row binds a `credentialId` to a public key of a registered type:

```
[credentialId, ctype, pub, rpIdHash?]
```

The voter's side has an **exception** to §5.2: a platform credential of the
voter (WebAuthn, a phone's secure hardware) is taken as the platform provides
it. `sv2` does not specify a second key or a co-signature of our own beside a
platform credential, and does not specify a variant of any platform standard. A
platform-signature credential type names its algorithm by its COSE identifier,
so a new platform algorithm is a registry entry, not a format change. The bar on
the voter's side is that nothing require more than a current phone and browser
can do and nothing cost the voter comfort: no extra prompt, no second file or
secret to keep, no wait the voter would notice.

| `ctype` | what signs the tracker | basis | default? |
| --- | --- | --- | --- |
| `voter-hybrid-prf` | a hybrid voting key of our own, generated for the election and kept wrapped behind the voter's passkey via the WebAuthn PRF extension (HKDF-SHA-256 → AES-256-GCM, as [`remote/vault.ts`](../../remote/vault.ts) wraps a key today); user verification and PRF required | our hybrid type (answers both adversaries); the passkey and symmetric wrap protect the key at rest | **yes**, in the browser |
| `voter-hybrid` | the same hybrid voting key, held by a native platform key store without the passkey wrap | our hybrid type | native clients |
| `webauthn-<cose-alg>` | the passkey's own WebAuthn assertion, with the tracker as the challenge | the platform's algorithm (the exception) | no |

`webauthn-es256` is the only concrete `webauthn-*` member today; it rests on
P-256, which the exception permits, and it strengthens by itself when the
platforms ship a post-quantum or larger passkey algorithm — then
`webauthn-<new-alg>` is a new COSE registry entry, nothing in the format
changes. `rpIdHash` (the SHA-256 of the relying-party id) is declared in the
credential for a `webauthn-*` type and checked by the verifier; it is absent for
the two hybrid types, whose passkey, where used, only unlocks the key and is not
itself the voting key.

**The decision.** The default is `voter-hybrid-prf`. Reasoning, recorded in
full in the [decision record](15-decisions.md#d4-voter-credential): the owner's
trust model requires the voter's vote signature to withstand both classical
erosion of today's sizes and discrete-log/factoring becoming easy; only a
hybrid of our own meets that today, and the project already wraps the voter's
key behind the passkey PRF, so making that key a hybrid changes nothing for the
voter (one passkey gesture, no second secret, no noticeable wait; the concrete
hybrid algorithms are PENDING(voter-credential), capped by
PENDING(comfort-thresholds)). The passkey's own signature (`webauthn-es256`)
gives the best comfort and hardware binding but rests on P-256 until the
platforms move and forces the verifier to parse a WebAuthn assertion
(`authenticatorData` and the JSON `clientDataJSON`, reintroducing JSON into the
verified path); it is registered so a jurisdiction may choose it and so platform
upgrades are free, but it is not the default. Choosing it also means the ballot
signature is a passkey signature, which conflicts with the glossary line "A
passkey is never the voting key"; amending that public term is left to the owner
([chapter 15](15-decisions.md#left-to-the-owner)).

PENDING(voter-credential): the concrete hybrid algorithms of `voter-hybrid` and
`voter-hybrid-prf`, and the COSE algorithm set admitted for `webauthn-*`, are
fixed by the post-quantum and hybrid study, which is collecting what FIDO, W3C,
the COSE registry and the platform vendors publish.

## 5.4 Roll amendments

After lock, a credential is replaced by a signed amendment row (E2):

```
roll-amend = [handle, oldCredentialId, newCredential, effect, reason, signatures]
```

signed by issuer and reviewer. `effect` is `void-earlier` (ballots cast under
the old credential are voided) or `keep-earlier`. This makes a lost or stolen
key recoverable after lock and is what makes a device-bound or passkey-held key
practical. `counted_iff_last` is restated per handle and amendment order
([chapter 8](08-lifecycle.md)).

## 5.5 Affidavit and identity evidence

The voter's oath is a signed `affidavit-commit` row `[handle, tracker,
commitment, time]`, where `commitment` is a salted commitment to the identity
evidence. The evidence itself — method (`mdl`, `login.gov-ial2`, `eudi-pid`,
`in-person`, `signature-image`, `id-number`), issuer, digest, time — stays in a
**private eligibility file** held by the election office, never in the public
log (E3, H5). Knowledge-based verification is not used. The eligibility check is
a separate service whose public output is only "this handle is eligible", which
keeps identifying data out of the voting system (VVSG 10.1-A) and erasable under
data-protection law.

## 5.6 Eligibility anyone can check

- A voter gets a Merkle inclusion proof for their own roll leaf.
- Anyone compares per-unit leaf counts with published registration statistics.
- At the canvass close, a signed list of handles with a counted return is
  published (E5), so a person who did not vote remotely can confirm nothing
  counted for them, and participation can be exported to the voter-history
  system to catch a second vote in another channel. Because every ballot carries
  a signature under a listed credential, the intake alone cannot add ballots.
