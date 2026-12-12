import SafeVote.Format2.BallotHeader

/-! The committed ballot relying party. The caller supplies the approved
policy digest and the already authenticated definition value. This module
can be used before reading credentials or replaying the admission history. -/
namespace SafeVote.Format2.WebAuthnPolicy
open Cbor Profile

private def labelOK (s : String) : Bool :=
  let alnum := fun (c : Char) => c.isLower || c.isDigit
  0 < s.utf8ByteSize && s.utf8ByteSize ≤ 63 && alnum s.front && alnum s.back &&
    s.all (fun c => alnum c || c == '-')

def validRp (s : String) : Bool :=
  if s.utf8ByteSize > 253 then false else
    let labels := s.splitOn "."
    labels.length ≥ 2 && labels.all labelOK && labels.getLast!.all Char.isLower

/-- Independently selected ballot RP for the end-to-end test profile. -/
def testRp : String := "vote.example.test"

def policyBytes (rp : String) : Bytes :=
  Cbor.encode (.array [.text "sv2/ballot-rp", .uint 1, .text "webauthn-es256",
    .text rp, .text ("https://" ++ rp)])

def testPin : Digest := ⟨sha (policyBytes testRp), Log.sha_size _⟩

private def family := "urn:safevote:ballot-rp"

def marker (pin : Digest) : String × String :=
  ("other", family ++ ":v1:sha256:" ++ Hash.Sha256.Hex.encode pin.val)

/-- Inspect only the top-level election external IDs. Reserve the entire family,
including unrecognized versions and noncanonical case, so aliases cannot coexist. -/
def externalReferences (externalIds : Value) : List (String × String) := Id.run do
  let .array ids := externalIds | return []
  return ids.filterMap fun v =>
    match v with
    | .array [.text kind, .text s] =>
      if s.trimAscii.toString.toLower.startsWith family then some (kind,s) else none
    | _ => none

def references : Value → List (String × String)
  | .array [_,_,_,_,_,_,_,_,_,_,_,_,externalIds] => externalReferences externalIds
  | _ => []

def testReference (externalIds : Value) : Bool :=
  externalReferences externalIds == [marker testPin]

structure Checked (approved : Digest) (raw : Bytes) where
  rp : String
  valid : validRp rp = true
  canonical : raw = policyBytes rp
  pinned : sha raw = approved.val

/-- The origin is fixed by the canonical policy bytes to exactly https://RP. -/
def read (approved : Digest) (raw : Bytes) : Check (Checked approved raw) := do
  require (raw.size ≤ 1024) "limits.exceeded"
  if pinned : sha raw = approved.val then
    let .ok (.array [_,_,_,.text rp,_]) := Cbor.decode ⟨2,1024⟩ raw | throw "enrollment.policy"
    if valid : validRp rp = true then
      if canonical : raw = policyBytes rp then return ⟨rp,valid,canonical,pinned⟩
  throw "enrollment.policy"

structure AtDefinition (definition : Value) (approved : Digest) (raw : Bytes)
    extends Checked approved raw where
  referenced : references definition = [marker approved]

def atDefinition (definition : Value) (approved : Digest) (raw : Bytes) :
    Check (AtDefinition definition approved raw) := do
  let checked ← read approved raw
  if referenced : references definition = [marker approved] then
    return ⟨checked,referenced⟩
  throw "enrollment.policy"

end SafeVote.Format2.WebAuthnPolicy
