import SafeVote.Format2.DraftPresentation

/-! # Interactive selection against an authenticated test presentation

A local host sends only the digest of the exact presentation and named
rows in display order. The active election chooses the order for sealing.
Do not expose this private input in any public command or record. -/
namespace SafeVote.Format2.DraftSelection
open Profile Cbor
open Lean (Json)

structure Request where
  view : String
  rows : List ChoiceWire.Contest

/-- Bound the JSON parser before calling it. Only arrays and short ASCII
    strings are needed. No escapes, numbers, objects or trailing whitespace.
    Maximum shape is two outer arrays and two arrays per contest. -/
private def envelope (raw : Bytes) : Bool := Id.run do
  let mut depth := 0
  let mut arrays := 0
  let mut quoted := false
  let mut width := 0
  let mut strings := 0
  for b in raw.data do
    if b == 34 then
      quoted := !quoted
      if quoted then
        width := 0
        strings := strings + 1
        if strings > 2306 then return false
    else if quoted then
      width := width + 1
      if width > 64 || !(tokenByte b || b == 47) then return false
    else if b == 91 then
      depth := depth + 1
      arrays := arrays + 1
      if depth > 4 || arrays > 514 then return false
    else if b == 93 then
      if depth == 0 then return false
      depth := depth - 1
    else if b != 44 then return false
  return !quoted && depth == 0

private def token : Json → Check Token
  | .str s => if h : isToken s then .ok ⟨s,h⟩ else .error "invalid-wire"
  | _ => .error "invalid-wire"

private def row : Json → Check ChoiceWire.Contest
  | .arr #[name, .arr selections] => do
    require (selections.size ≤ 1024) "limits.exceeded"
    let id ← token name
    let ids ← selections.toList.mapM token
    if h : ids.length ≤ 1024 then return ⟨id, ⟨ids, Nat.zero_le _, h⟩⟩
    else throw "limits.exceeded"
  | _ => .error "invalid-wire"

def read (raw : Bytes) : Check Request := do
  require (raw.size ≤ ChoiceWire.maxBytes) "limits.exceeded"
  require (envelope raw) "invalid-wire"
  let some text := String.fromUTF8? raw | throw "invalid-wire"
  let .ok (.arr #[.str "sv2/select/1", .str view, .arr rows]) := Json.parse text
    | throw "invalid-wire"
  require (view.utf8ByteSize == 64 && !rows.isEmpty && rows.size ≤ 256) "invalid-wire"
  return ⟨view, ← rows.toList.mapM row⟩

/-- Keep every named row intact when moving from style order to the
    corresponding contest in the ballot prover. -/
def reorder (rows : List ChoiceWire.Contest) (shapes : List ContestShape) :
    Check (List ChoiceWire.Contest) :=
  shapes.mapM fun shape => do
    let some row := rows.find? (fun r => r.contestId == shape.id) | throw "ballot.style"
    return row

/-- Each canonical row is exactly the named row looked up in the original
    input, including its entire selection list and any explicit abstention. -/
theorem reorder_at {rows ordered : List ChoiceWire.Contest} {shapes : List ContestShape}
    (ok : reorder rows shapes = .ok ordered) {i : Nat} {shape : ContestShape}
    (present : shapes[i]? = some shape) :
    ∃ r, ordered[i]? = some r ∧ rows.find? (fun x => x.contestId == shape.id) = some r ∧
      r.contestId = shape.id := by
  induction shapes generalizing ordered i with
  | nil => simp at present
  | cons head tail ih =>
    unfold reorder at ok
    rw [List.mapM_cons] at ok
    cases found : rows.find? (fun x => x.contestId == head.id) with
    | none => rw [found] at ok; cases ok
    | some r =>
      cases rest : reorder rows tail with
      | error e =>
        unfold reorder at rest
        rw [found, rest] at ok; cases ok
      | ok more =>
        have read := rest
        unfold reorder at read
        rw [found, read] at ok
        change Except.ok (r :: more) = Except.ok ordered at ok
        injection ok with ok
        subst ordered
        cases i with
        | zero =>
          simp at present
          subst shape
          exact ⟨r, rfl, found, eq_of_beq (List.find?_some
            (p := fun x : ChoiceWire.Contest => x.contestId == head.id) found)⟩
        | succ j => exact ih rest (i := j) present

def encode (style : Definition.Style) (amendment : Digest) (rows : List ChoiceWire.Contest) :
    Check Bytes := do
  require (rows.map ChoiceWire.Contest.contestId == style.order) "ballot.style"
  let ordered ← reorder rows style.ballot.contests
  if h : 1 ≤ ordered.length ∧ ordered.length ≤ 256 then
    let input : ChoiceWire.Input := ⟨amendment, style.ballot.id, ⟨ordered, h⟩⟩
    require (input.count ≤ 2048) "limits.exceeded"
    return ChoiceWire.codec.encode input
  else throw "limits.exceeded"

variable {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}

def packet (a : AuthenticatedDraft.Authorized v handle credential) (request : Request) :
    Check Bytes := do
  let current ← DraftPresentation.render a
  require (request.view == Hash.Sha256.Hex.encode (sha current)) "ballot.state"
  encode a.style a.snapshot.binding.amendment request.rows

end SafeVote.Format2.DraftSelection
