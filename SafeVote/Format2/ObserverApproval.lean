import SafeVote.Format2.ObserverHistory
import SafeVote.Format2.ObserverNotice

/-! # An election office's approval of an observer code

Reconstruct the signed statement and full handout from bounded public
fields. The caller supplies a separate fingerprint of the current file.
An authentic old handout alone cannot establish freshness. -/

namespace SafeVote.Format2.ObserverApproval
open Profile
open Lean (Json toJson)

def envelopeLimit := 8192
def maxBytes := 32 + envelopeLimit

structure Approval where
  identity : String
  source : String
  observer : Bytes
  office : Bytes
  revision : Nat
  previous : String
  armor : String

private def hex (b : Bytes) := Hash.Sha256.Hex.encode b
def keyText (key : Bytes) : String :=
  "ssh-ed25519 " ++ String.fromUTF8! (Log.base64
    (word 11 ++ "ssh-ed25519".toUTF8 ++ word 32 ++ key))

def keyBytes (s : String) : Option Bytes := do
  let [_, encoded] := s.splitOn " " | none
  guard (encoded.utf8ByteSize == 68)
  let blob ← Log.readBase64 encoded.toUTF8
  guard (blob.size == 51)
  let key := blob.extract 19 51
  guard (s == keyText key)
  return key

def digestText (s : String) : Bool :=
  s.utf8ByteSize == 64 && (Hash.Sha256.Hex.decode? s).any fun d => hex d == s

def validSubject (identity source : String) : Bool :=
  ObserverHistory.validName identity 255 "@._+-" && ObserverHistory.validName source 64 "._-"

def validLink (revision : Nat) (previous : String) : Bool :=
  0 < revision && revision ≤ Log.maxNumber &&
  (if revision == 1 then previous.isEmpty else digestText previous)

/-- No field contains a comma. The embedded notice has seven leaves.
    Read only candidates here and compare the full canonical bytes below. -/
private def leaf (s : String) : Option String :=
  ((s.replace "\\\"" "\"").splitOn "\"")[3]?

private def parse (raw : Bytes) : Option Approval := do
  guard (raw.data.count 44 == 11 || raw.data.count 44 == 12)
  let text ← String.fromUTF8? raw
  let _ :: _ :: _ :: _ :: who :: _ :: _ :: whereFrom :: observer :: office :: rest :=
    text.splitOn "," | none
  let identity ← leaf who
  let source ← leaf whereFrom
  guard (validSubject identity source)
  let observer ← keyBytes (← leaf observer)
  let office ← keyBytes (← leaf office)
  guard (observer != office)
  let (previous, number, signature) ← match rest with
    | [n, sig] => some ("", n, sig)
    | [prev, n, sig] => do
      let digest ← leaf prev
      some (digest, n, sig)
    | _ => none
  let [_, digits] := number.splitOn ":" | none
  guard (digits.utf8ByteSize ≤ 16)
  let revision ← digits.toNat?
  guard (validLink revision previous)
  let armor := (← leaf signature).replace "\\n" "\n"
  return ⟨identity, source, observer, office, revision, previous, armor⟩

def observerCode (a : Approval) : String :=
  hex (ObserverSignature.trustCode a.identity.toUTF8 a.source.toUTF8 a.observer)

private def json (fields : List (String × Json)) := (Json.mkObj fields).compress ++ "\n"

def canonical (pin code : Digest) (a : Approval) : Bytes × Bytes :=
  let notice := ObserverNotice.text pin code a.identity a.source (observerCode a)
  let fields := [("format", toJson "safevote-observer-authorization-v1"),
    ("notice", toJson notice), ("observerKey", toJson (keyText a.observer)),
    ("officeKey", toJson (keyText a.office)), ("revision", toJson a.revision)] ++
    (if a.revision == 1 then [] else [("previousSha256", toJson a.previous)])
  ((json fields).toUTF8, (json (("signature", toJson a.armor) :: fields)).toUTF8)

/-- The embedded notice, chain link, keys and signature text must reproduce
    the entire received envelope, including the final LF. -/
def reconstruct (pin code : Digest) (raw : Bytes) : Check Approval := do
  require (raw.size > 0 && raw.size ≤ envelopeLimit) "invalid-wire"
  let some a := parse raw | throw "observer.attestation"
  require (raw == (canonical pin code a).2) "observer.attestation"
  return a

theorem reconstruct_ok {pin code : Digest} {raw : Bytes} {a : Approval}
    (ok : reconstruct pin code raw = .ok a) : raw = (canonical pin code a).2 := by
  unfold reconstruct at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  · obtain ⟨_, exactBytes, last⟩ := Checked.bind_ok.mp ok
    rw [← Checked.pure_ok.mp last]
    exact eq_of_beq (Checked.require_ok.mp exactBytes)
  · cases ok

def authenticate (pin code : Digest) (expected raw : Bytes) : Check Approval := do
  require (raw.size > 0 && raw.size ≤ envelopeLimit) "invalid-wire"
  require (sha raw == expected) "observer.identity"
  let a ← reconstruct pin code raw
  let signer ← ObserverSignature.verifyFor .approval (canonical pin code a).1 a.armor.toUTF8
  require (signer == a.office) "observer.signature"
  return a

theorem authenticate_ok {pin code : Digest} {expected raw : Bytes} {a : Approval}
    (ok : authenticate pin code expected raw = .ok a) :
    sha raw = expected ∧ raw = (canonical pin code a).2 ∧
    ObserverSignature.verifyFor .approval (canonical pin code a).1 a.armor.toUTF8 = .ok a.office := by
  unfold authenticate at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨record, valid, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨signer, verified, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, same, last⟩ := Checked.bind_ok.mp ok
  rw [← Checked.pure_ok.mp last]
  rw [eq_of_beq (Checked.require_ok.mp same)] at verified
  exact ⟨eq_of_beq (Checked.require_ok.mp pinned), reconstruct_ok valid, verified⟩

def report (expected : Bytes) (a : Approval) : String :=
  (Json.mkObj [("check", toJson "observer-approval"), ("fingerprint", toJson (hex expected)),
    ("identity", toJson a.identity),
    ("source", toJson a.source), ("observerCode", toJson (observerCode a)),
    ("revision", toJson a.revision), ("officeKey", toJson (keyText a.office)),
    ("previous", toJson a.previous)]).compress

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (input.size > 32) "invalid-wire"
  let a ← authenticate pin code (input.extract 0 32) (input.extract 32 input.size)
  return report (input.extract 0 32) a

theorem check_ok {mode : UInt32} {definition election input : Bytes} {reply : String}
    (ok : check mode definition election input = .ok reply) :
    mode = 0 ∧ ∃ pin code a,
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      sha (input.extract 32 input.size) = input.extract 0 32 ∧
      input.extract 32 input.size = (canonical pin code a).2 ∧
      reply = report (input.extract 0 32) a ∧
      ∃ signature, signature.size = 64 ∧
        a.armor.toUTF8 = ObserverSignature.encodeFor .approval a.office signature ∧
        Sig.Ed25519.verify a.office
          (ObserverSignature.signedDataFor .approval (canonical pin code a).1) signature = true := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, first, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, second, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨a, valid, last⟩ := Checked.bind_ok.mp ok
  obtain ⟨pinned, exactBytes, signed⟩ := authenticate_ok valid
  exact ⟨eq_of_beq (Checked.require_ok.mp test), pin, code, a, first, second,
    pinned, exactBytes, (Checked.pure_ok.mp last).symm, (ObserverSignature.verifyFor_ok signed).2⟩

@[export safevote_lean_observer_approval_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else
    match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

end SafeVote.Format2.ObserverApproval
