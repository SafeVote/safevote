import SafeVote.Format2.DraftChoices
import SafeVote.Format2.AmendmentReview

/-! # Read a synthetic ballot before collecting any marks

The definition parser retains the approved English labels. The style
orders the screen, while the active definition orders ciphertexts. -/
namespace SafeVote.Format2.DraftPresentation
open Profile Cbor
open Lean (Json toJson)

structure Position (c : Definition.Contest) (id : Token) where
  index : Nat
  label : Definition.OptionLabel
  found : c.labels.toArray[index]? = some label
  named : label.id = id

/-- A displayed identifier points to exactly the column marked by a
    named selection, even when its position on screen differs. -/
theorem Position.mark {c id} (p : Position c id) (selected : List Token) :
    (DraftChoices.columns c.canonical selected)[p.index]? =
      some (if id ∈ selected then 1 else 0) := by
  apply DraftChoices.column_at
  have found := p.found
  simp only [List.getElem?_toArray] at found
  simp [Definition.Contest.canonical, found, p.named]

def options (c : Definition.Contest) (order : List Token) : Check (List Json) := do
  let labels := c.labels.toArray
  let mut indices : Std.TreeMap String Nat := {}
  for label in c.labels, i in [:labels.size] do
    indices := indices.insert label.id.val i
  order.mapM fun id => do
    let some index := indices.get? id.val | throw "ballot.option"
    match found : labels[index]? with
    | none => throw "ballot.option"
    | some label =>
      if named : label.id = id then
        let p : Position c id := ⟨index, label, found, named⟩
        return Json.mkObj [("id", toJson id.val), ("canonicalIndex", toJson p.index),
          ("kind", toJson p.label.kind), ("title", toJson p.label.title),
          ("candidateId", toJson (p.label.candidate.map Subtype.val))]
      else throw "ballot.option"

def contests (e : Definition.Election) (s : Definition.Style) : Check (List Json) := do
  let shapes := s.ballot.contests
  s.order.mapM fun id => do
    let some order := s.display.get? id.val | throw "ballot.style"
    let some c := e.contests.find? (fun c => c.shape.id == id) | throw "ballot.style"
    let index := shapes.findIdx (fun shape => shape.id == id)
    let some shape := shapes[index]? | throw "ballot.style"
    return Json.mkObj [("id", toJson id.val), ("canonicalIndex", toJson index),
      ("kind", toJson c.kind), ("variation", toJson c.variation), ("title", toJson c.title),
      ("votesAllowed", toJson (toString shape.votesAllowed)), ("options", toJson (← options c order))]

def render {pin code x handle credential} {v : AdmissionReport.Checked .test pin code x false}
    (a : AuthenticatedDraft.Authorized v handle credential) : Check Bytes := do
  let view := v.timeline.view
  let checkpoint := v.timeline.checkpoint.checkpoint
  let hex := fun b => toJson (Hash.Sha256.Hex.encode b)
  let e := AuthenticatedDraft.current v
  let signer := match a.credential with
    | .hybrid _ => []
    | .platform _ => [("signer", toJson "webauthn-es256"), ("credentialId", hex a.old.current.id.val)]
  let output := (Json.mkObj ((← AmendmentReview.fields v.timeline) ++ signer ++ [("version", toJson 3), ("mode", toJson "test"),
    ("definitionPin", hex pin.val), ("electionCode", hex code.val),
    ("definition", hex view.current.pin.val), ("state", toJson view.ids.length),
    ("stateDigest", hex a.snapshot.binding.amendment.val),
    ("root", hex checkpoint.root), ("size", toJson checkpoint.size),
    ("styleId", toJson a.style.ballot.id.val), ("revision", toJson (toString a.revision)),
    ("title", toJson e.title), ("contests", toJson (← contests e a.style))])).compress.toUTF8
  require (output.size ≤ 16 * 1024 * 1024) "limits.exceeded"
  return output

end SafeVote.Format2.DraftPresentation
