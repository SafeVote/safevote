import SafeVote.Format2.ObserverApproval
import SafeVote.Format2.PacketReader

/-! Continuity across previously authenticated observer approvals. The host
supplies the successful approval's fields, a snapshot of local storage, or the
exact SVJ1 attestation that just passed history verification. Persisting a
remembered choice still requires a successful atomic compare-and-set. -/
namespace SafeVote.Format2.ObserverContinuity
open Profile PacketReader
open Lean (Json toJson)

def maxBytes := 9216

structure Approval where
  fingerprint : String
  identity : String
  source : String
  officeKey : String
  revision : Nat
  previous : String

structure Saved where
  revision : Nat
  fingerprint : String
  officeHash : String

private def hex := Hash.Sha256.Hex.encode

private def validHex (s : String) : Bool :=
  s.utf8ByteSize == 64 && s.all fun c => c.isDigit || ('a' ≤ c && c ≤ 'f')

private def revision? (text : String) : Option Nat := do
  guard (text.utf8ByteSize > 0 && text.utf8ByteSize ≤ 16)
  let n ← text.toNat?
  guard (0 < n && n ≤ 9007199254740991 && toString n == text)
  return n

private def validOffice (s : String) : Bool := Id.run do
  let [kind,encoded] := s.splitOn " " | return false
  let some blob := Log.readBase64 encoded.toUTF8 | return false
  return kind == "ssh-ed25519" && blob.size == 51 &&
    blob.extract 0 19 == word 11 ++ "ssh-ed25519".toUTF8 ++ word 32 &&
    Log.base64 blob == encoded.toUTF8

def savedText (s : Saved) : String :=
  (Json.arr #[toJson s.revision,toJson s.fingerprint,toJson s.officeHash]).compress

def memoryIndex (pin code : Digest) (a : Approval) : String :=
  hex (sha (Json.arr #["SafeVote/observer-approval/v1",toJson (hex pin.val),toJson (hex code.val),
    toJson a.identity,toJson a.source]).compress.toUTF8)

def remember (a : Approval) : Saved :=
  ⟨a.revision,a.fingerprint,hex (sha a.officeKey.toUTF8)⟩

/-- Parse the existing compact persisted tuple. Reject noncanonical text
and malformed digests before comparing revisions or fingerprints. -/
def readSaved (raw : Bytes) : Option Saved := do
  guard (raw.size ≤ 160)
  let text ← String.fromUTF8? raw
  let [n,p,k] := text.splitOn "," | none
  let revision ← revision? (n.drop 1).toString
  let prior := (p.drop 1 |>.dropEnd 1).toString
  let key := (k.drop 1 |>.dropEnd 2).toString
  guard (validHex prior && validHex key)
  let result := ⟨revision,prior,key⟩
  guard (savedText result == text)
  return result

def review (current : Approval) : Option Bytes → String
  | none => "first"
  | some raw =>
    match readSaved raw with
    | none => "storage"
    | some prior =>
      if prior.revision > current.revision then "older"
      else if prior.officeHash != (remember current).officeHash then "conflict"
      else if prior.revision == current.revision then
        if current.fingerprint == prior.fingerprint then "same" else "conflict"
      else if current.revision != prior.revision + 1 then "gap"
      else if current.previous == prior.fingerprint then "next" else "conflict"

def rotation (current : Approval) : Option Approval → String
  | none => "first"
  | some prior =>
    if current.fingerprint == prior.fingerprint then "same"
    else if current.officeKey == prior.officeKey && current.identity == prior.identity &&
        current.source == prior.source && current.revision == prior.revision + 1 &&
        current.previous == prior.fingerprint then "next"
    else "conflict"

/-- A stored successor retains the remembered office key, advances one revision
and names the exact fingerprint of the previous approval. -/
theorem review_next {a : Approval} {raw : Bytes} (ok : review a (some raw) = "next") :
    ∃ old, readSaved raw = some old ∧ old.officeHash = (remember a).officeHash ∧
      a.revision = old.revision + 1 ∧ a.previous = old.fingerprint := by
  cases h : readSaved raw with
  | none => simp [review,h] at ok
  | some old =>
    refine ⟨old,rfl,?_⟩
    simp only [review,h] at ok
    split at ok
    · simp at ok
    split at ok
    · simp at ok
    next sameKey =>
      split at ok
      · split at ok <;> simp at ok
      split at ok
      · simp at ok
      next nextRevision =>
        split at ok
        next linked =>
          simp only [bne, Bool.not_eq_true', Bool.not_eq_false, beq_iff_eq] at sameKey nextRevision linked
          exact ⟨sameKey,nextRevision,linked⟩
        next => simp at ok

/-- Across a signing-session rotation both labels and the office key stay
fixed, while the successor names the previously observed fingerprint. -/
theorem rotation_next {a old : Approval} (ok : rotation a (some old) = "next") :
    a.fingerprint ≠ old.fingerprint ∧ a.officeKey = old.officeKey ∧
      a.identity = old.identity ∧ a.source = old.source ∧
      a.revision = old.revision+1 ∧ a.previous = old.fingerprint := by
  by_cases same : a.fingerprint = old.fingerprint
  · simp [rotation,same] at ok
  simp [rotation,same] at ok
  exact ⟨same,ok⟩

/-- Compare the expected labels with the same attestation metadata read by
the history authenticator. The caller passes its authenticated bytes. -/
def labels (identity source : String) (envelope : Bytes) : Check String := do
  let some m := ObserverHistory.metadata envelope | throw "observer.attestation"
  -- The signed envelope is a flat JSON object. Bound nesting before parsing
  -- so an unrelated input cannot drive a deeply recursive JSON decoder.
  require (envelope.data.count 123 == 1 && envelope.data.count 125 == 1 &&
    !envelope.data.contains 91 && !envelope.data.contains 93) "observer.attestation"
  let some text := String.fromUTF8? envelope | throw "observer.attestation"
  let .ok json := Json.parse text | throw "observer.attestation"
  require (json.compress ++ "\n" == text &&
    (json.getObjValAs? String "format").toOption == some "safevote-observer-history-v1" &&
    (json.getObjValAs? String "identity").toOption == some m.identity &&
    (json.getObjValAs? String "source").toOption == some m.source) "observer.attestation"
  return if m.identity == identity && m.source == source then "match" else "conflict"

/-- A match uses both labels read by the history authenticator from this
same envelope. Authentication of that envelope is the caller's prior step. -/
theorem labels_match {who source : String} {bytes : Bytes} (ok : labels who source bytes = .ok "match") :
    ∃ m, ObserverHistory.metadata bytes = some m ∧ m.identity = who ∧ m.source = source := by
  unfold labels at ok
  split at ok
  next m parsed =>
    obtain ⟨_,_,rest⟩ := Checked.bind_ok.mp ok
    split at rest
    next =>
      split at rest
      next =>
        obtain ⟨_,_,result⟩ := Checked.bind_ok.mp rest
        by_cases same : m.identity = who ∧ m.source = source
        · exact ⟨m,parsed,same⟩
        · simp [same,Checked.pure_ok] at result
      next => cases rest
    next => cases rest
  next => cases ok

private def byte : Reader UInt8 := do
  let c ← get
  let some b := c.input[c.pos]? | throw "invalid-wire"
  set {c with pos := c.pos+1}
  return b

private def textField (limit : Nat) : Reader String := do
  let some s := String.fromUTF8? (← frame limit) | throw "invalid-wire"
  return s

private def readApproval : Reader Approval := do
  let fp ← textField 64
  let who ← textField 255
  let source ← textField 64
  let office ← textField 80
  let some n := revision? (← textField 16) | throw "invalid-wire"
  let prior ← textField 64
  unless validHex fp && ObserverHistory.validName who 255 "@._+-" &&
    ObserverHistory.validName source 64 "._-" && validOffice office &&
    (if n == 1 then prior.isEmpty else validHex prior) do throw "invalid-wire"
  return ⟨fp,who,source,office,n,prior⟩

private def optional {α : Type} (f : Reader α) : Reader (Option α) := do
  match ← byte with
  | 0 => return none
  | 1 => return some (← f)
  | _ => throw "invalid-wire"

private def verdict (code : String) := (Json.mkObj [("check", toJson code)]).compress

private def parse (pin code : Digest) : Reader String := do
  match ← byte with
  | 0 =>
    let a ← readApproval
    return (Json.mkObj [("check","prepared"),("index",toJson (memoryIndex pin code a)),
      ("saved",toJson (savedText (remember a)))]).compress
  | 1 =>
    let a ← readApproval
    return verdict (review a (← optional (frame maxBytes)))
  | 2 =>
    let a ← readApproval
    return verdict (rotation a (← optional readApproval))
  | 3 =>
    let identity ← textField 255
    let source ← textField 64
    let envelope ← frame 8192
    let v ← liftM (m := Reader) (labels identity source envelope)
    return verdict v
  | _ => throw "invalid-wire"

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (input.extract 0 4 == "SVOC".toUTF8) "invalid-wire"
  let (result,c) ← (parse pin code).run {input,pos := 4,remaining := maxBytes}
  require (c.pos == input.size) "invalid-wire"
  return result

@[export safevote_lean_observer_continuity_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok out => out
    | .error why => "refuse " ++ why

end SafeVote.Format2.ObserverContinuity
