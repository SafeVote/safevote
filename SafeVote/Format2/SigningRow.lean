import SafeVote.Format2.CeremonyCommit
import SafeVote.Format2.CeremonyShare
import SafeVote.Format2.CeremonyFinal
import SafeVote.Format2.SignedBallot
import SafeVote.Format2.RollAmendment
import SafeVote.Format2.Decision
import SafeVote.Format2.DefinitionAmendment
import SafeVote.Format2.CountPath
import SafeVote.Format2.MixRow
import SafeVote.Format2.BallotsRow
import SafeVote.Format2.DefinitionWire

/-! # Synthetic signing requests for version-one log rows

Check the envelope and statement shape before signing. This does not
authorize a key, authenticate a history or validate the statement's claims.
Enrollment and checkpoints use separate protocols. -/
namespace SafeVote.Format2.SigningRow
open Cbor

private structure Row where
  kind : String
  domain : ByteArray
  accepts : List Value → Bool

-- The signed statement omits the last field of the body. Supply only its
-- signature shape to the existing codec. No placeholder enters the message.
private def shape {α : Type} (codec : Codec α) (last : Value) (fields : List Value) : Bool :=
  (codec.dec (.array (fields ++ [last]))).isOk

private def row (role : String) : Option Row :=
  let sig := Value.bytes ByteArray.empty
  let pair := Value.array [sig,sig]
  let member := Value.array [.uint 0,sig]
  let quorum := Value.array [member]
  match role with
  | "ceremony-commit" => some ⟨"row",CeremonyCommit.context,shape CeremonyCommit.codec sig⟩
  | "ceremony-share" => some ⟨"row",CeremonyShare.context,shape CeremonyShare.codec sig⟩
  | "ballot-header" => some ⟨"row",SignedBallot.context,shape BallotHeader.codec sig⟩
  | "roll-amend" => some ⟨"row",RollAmendment.context,shape RollAmendment.codec pair⟩
  | "decision" => some ⟨"row",Decision.context,shape Decision.codec member⟩
  | "mix-row" => some ⟨"row",MixRow.context,shape MixRow.codec sig⟩
  | "open-row" => some ⟨"row",OpenRow.context,shape OpenRow.codec sig⟩
  | "ballots-row" => some ⟨"row",BallotsRow.context,shape BallotsRow.codec member⟩
  | "ceremony-final" => some ⟨"record",CeremonyFinal.context,shape CeremonyFinal.codec sig⟩
  | "lock" => some ⟨"record",ElectionLock.context,shape ElectionLock.codec pair⟩
  | "definition-amend" => some ⟨"record",DefinitionAmendment.context,shape DefinitionAmendment.codec pair⟩
  | "close-row" => some ⟨"record",Close.context,shape Close.codec quorum⟩
  | "count-row" => some ⟨"record",CountRow.context,shape CountPath.codec quorum⟩
  | _ => none

def context (kind role : String) : Option ByteArray := do
  let r ← row role
  guard (kind == r.kind)
  return r.domain

private def domain := "sv2/id".toUTF8.push 0

private def parse (role : String) (input : ByteArray) : Option (ByteArray × List Value) := do
  let r ← row role
  guard (input.size ≤ DefinitionWire.maxBytes)
  guard (input.extract 0 domain.size == domain)
  let raw := input.extract domain.size input.size
  guard (withinNodes raw CountRow.maxNodes 1 0)
  let .ok (.array [.bytes id,.text tag,.uint 1,.array fields]) :=
    Cbor.decode ⟨16,DefinitionWire.maxBytes⟩ raw | none
  guard (tag == role && fields.length ≤ 6 && r.accepts fields)
  return (id,fields)

def valid (role : String) (scope : ByteArray) (input : ByteArray) : Bool :=
  match parse role input with
  | none => false
  | some (id,fields) =>
    id.size == 32 && scope == id &&
      input == domain ++ Cbor.encode (.array [.bytes id,.text role,.uint 1,.array fields])

/-- The supplied scope, requested role and version are in the exact bytes
    accepted for signing, with no trailing data or alternate encoding. -/
theorem valid_scoped {role : String} {scope input : ByteArray}
    (ok : valid role scope input = true) :
    scope.size = 32 ∧ ∃ fields : List Value, input = "sv2/id".toUTF8.push 0 ++
      Cbor.encode (.array [.bytes scope,.text role,.uint 1,.array fields]) := by
  unfold valid at ok
  split at ok
  · cases ok
  · rename_i id fields _
    simp only [Bool.and_eq_true, beq_iff_eq] at ok
    obtain ⟨⟨size, rfl⟩, encoded⟩ := ok
    exact ⟨size, fields, encoded⟩

/-- A device supplies its own election, public handle and hybrid public key.
    Reconstruct the exact signing input from the decoded header. The empty
    signature used for decoding is never part of the signed statement. -/
def validDevice (scope handle key input : ByteArray) : Bool :=
  if hs : scope.size = 32 then
    if hk : key.size = 2049 then
      match parse "ballot-header" input with
      | none => false
      | some (_,fields) =>
        match BallotHeader.codec.dec (.array (fields ++ [.bytes ByteArray.empty])) with
        | .error _ => false
        | .ok header =>
          header.handle.val == handle &&
          header.credentialId.val ==
            Profile.sha (Credential.codec.encode ⟨.of "voter-hybrid",⟨key,hk⟩⟩) &&
          input == BallotHeader.signingInput 1 ⟨scope,hs⟩ header
    else false
  else false

/-- The complete statement binds the device's handle and credential under
    the supplied election. This does not establish eligibility or key validity. -/
theorem validDevice_bound {scope handle key input : ByteArray}
    (ok : validDevice scope handle key input = true) :
    handle.size = 32 ∧ ∃ (hs : scope.size = 32) (hk : key.size = 2049)
        (header : BallotHeader) (fields : List Value),
      BallotHeader.codec.dec (.array (fields ++ [.bytes ByteArray.empty])) = .ok header ∧
      header.handle.val = handle ∧
      header.credentialId.val =
        Profile.sha (Credential.codec.encode ⟨.of "voter-hybrid",⟨key,hk⟩⟩) ∧
      input = BallotHeader.signingInput 1 ⟨scope,hs⟩ header := by
  unfold validDevice at ok
  split at ok <;> try contradiction
  rename_i hs
  split at ok <;> try contradiction
  rename_i hk
  split at ok
  · cases ok
  rename_i _ fields _
  split at ok
  · cases ok
  rename_i header decoded
  simp only [Bool.and_eq_true, beq_iff_eq] at ok
  obtain ⟨⟨bound, credential⟩, encoded⟩ := ok
  exact ⟨bound ▸ header.handle.property, hs, hk, header, fields, decoded, bound,
    credential, encoded⟩

end SafeVote.Format2.SigningRow
